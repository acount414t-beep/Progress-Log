import { useEffect, useState } from 'react';
import { db, setMeta } from '../../db/db';
import { deleteSiteEverything, makeSite, putSite, readSiteState, writeSiteState } from '../../db/repo';
import type { Rig, Site, SiteTotals } from '../../db/types';
import { newId, normKey } from '../../lib/ids';
import { fmtClock, fmtDate, plural } from '../../lib/format';
import { androidPickBackupFolder, androidReleaseBackupFolder, desktop, pickFile } from '../../platform/files';
import { downloadTemplate, TEMPLATES } from '../../exports/templates';
import { useMeta, nounOf } from '../../state/session';
import { confirmDialog, toast, useUi } from '../../state/ui';
import { collectBundle, restoreOneSite } from '../backup/backup';
import { addJobFromFile, backupAll, backupSite, importColumnLogFromComputer, restoreFromFile } from '../backup/actions';
import { Status } from '../../ui/Card';
import { autoBackupSupported, DEFAULT_REMINDER_DAYS, runAutoBackupIfDue } from '../backup/reminder';

export const MAX_RIGS = 8;
const NOUN_SUGGESTIONS = ['Column', 'Pile', 'Anchor', 'Soil nail', 'Pier', 'Micropile'];
const TOTAL_FIELDS: { key: keyof SiteTotals; label: string; numeric: 'decimal' | 'numeric'; placeholder?: string }[] = [
  { key: 'metres', label: 'Linear metres', numeric: 'decimal', placeholder: '0' },
  { key: 'columns', label: 'Columns', numeric: 'numeric', placeholder: 'From map CSV' },
  { key: 'slts', label: 'SLTs', numeric: 'numeric', placeholder: '0' },
  { key: 'cpts', label: 'CPTs/DCPTs', numeric: 'numeric', placeholder: '0' },
  { key: 'strokes', label: 'Strokes/ Buckets', numeric: 'numeric', placeholder: '0' },
];

export async function switchSite(id: string) {
  await setMeta('activeSiteId', id);
}

function SiteSetup({ site, sites, onDone }: { site: Site; sites: Site[]; onDone: () => void }) {
  const [name, setName] = useState(site.name);
  const [noun, setNoun] = useState(nounOf(site));
  const [totals, setTotals] = useState<SiteTotals>({ ...site.totals });
  const [multi, setMulti] = useState(site.multiRig);
  const [count, setCount] = useState(String(Math.max(2, Math.min(MAX_RIGS, site.rigs.length || 2))));
  const [rigs, setRigs] = useState<Rig[]>(() => site.rigs.map((r) => ({ ...r })));
  const n = Math.max(2, Math.min(MAX_RIGS, parseInt(count, 10) || 2));
  useEffect(() => {
    setRigs((cur) => {
      if (cur.length >= n) return cur;
      const next = [...cur];
      while (next.length < n) next.push({ id: newId('rig'), name: '' });
      return next;
    });
  }, [n]);

  const save = async () => {
    const clean = name.trim();
    if (!clean) { toast('Name cannot be empty'); return; }
    if (sites.some((s) => s.id !== site.id && normKey(s.name) === normKey(clean))) { toast('A site with that name already exists'); return; }
    for (const f of TOTAL_FIELDS) {
      const raw = String(totals[f.key] ?? '').trim();
      if (raw !== '' && !(parseFloat(raw) >= 0)) { toast('Totals must be positive numbers'); return; }
    }
    const nextRigs = multi ? rigs.slice(0, n).map((r, i) => ({ id: r.id, name: r.name.trim() || `Rig ${i + 1}` })) : site.rigs;
    if (multi) {
      const names = nextRigs.map((r) => normKey(r.name));
      if (new Set(names).size !== names.length) { toast('Rig names must be different'); return; }
    }
    const kept = new Set(multi ? nextRigs.map((r) => r.id) : []);
    const dropped = (site.multiRig ? site.rigs : []).filter((r) => !kept.has(r.id));
    const timers = await readSiteState(site.id, 'timers');
    const drafts = await readSiteState(site.id, 'drafts');
    const busy = dropped.filter((r) => (timers[r.id] && timers[r.id].start) || (drafts[r.id] && Object.entries(drafts[r.id]).some(([k, v]) => k !== 'operator' && String(v).trim())));
    if (busy.length && !(await confirmDialog(`${busy.map((r) => r.name).join(', ')} ${busy.length === 1 ? 'has' : 'have'} a timer or column in progress. ${multi ? 'Removing the rig' : 'Turning off multi rig'} clears it. Continue?`, { ok: 'Continue', danger: true }))) return;

    const renamed = new Map<string, string>();
    nextRigs.forEach((r) => {
      const old = site.rigs.find((o) => o.id === r.id);
      if (old && old.name !== r.name) renamed.set(r.id, r.name);
    });
    const cleanTotals: SiteTotals = {};
    TOTAL_FIELDS.forEach((f) => { cleanTotals[f.key] = String(totals[f.key] ?? '').trim(); });
    await putSite({ ...site, name: clean, itemNoun: noun.trim() || 'Column', totals: cleanTotals, multiRig: multi, rigs: nextRigs });
    if (dropped.length) {
      dropped.forEach((r) => { delete timers[r.id]; delete drafts[r.id]; });
      await writeSiteState(site.id, 'timers', timers);
      await writeSiteState(site.id, 'drafts', drafts);
    }
    if (renamed.size) {
      const cols = await db.columns.where('siteId').equals(site.id).toArray();
      const changed = cols.filter((c) => c.rigId && renamed.has(c.rigId)).map((c) => ({ ...c, rigName: renamed.get(c.rigId!)! }));
      if (changed.length) await db.columns.bulkPut(changed);
    }
    toast('Site setup saved');
    onDone();
  };

  return (
    <div className="site-setup">
      <div className="site-setup-title">Site Setup — {site.name}</div>
      <div className="field"><label>Site name</label><input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
      <div className="field">
        <label>Work items are called</label>
        <input type="text" list="nounOptions" value={noun} onChange={(e) => setNoun(e.target.value)} placeholder="Column" />
        <datalist id="nounOptions">{NOUN_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist>
      </div>
      <div className="site-setup-title">Totals</div>
      <div className="row2">
        {TOTAL_FIELDS.slice(0, 2).map((f) => (
          <div className="field" key={f.key}><label>{f.key === 'columns' ? `${noun || 'Column'}s` : f.label}</label>
            <input type="number" inputMode={f.numeric} min="0" step="any" placeholder={f.placeholder} value={totals[f.key] ?? ''} onChange={(e) => setTotals({ ...totals, [f.key]: e.target.value })} /></div>
        ))}
      </div>
      <div className="row2">
        {TOTAL_FIELDS.slice(2, 4).map((f) => (
          <div className="field" key={f.key}><label>{f.label}</label>
            <input type="number" inputMode={f.numeric} min="0" step="any" placeholder={f.placeholder} value={totals[f.key] ?? ''} onChange={(e) => setTotals({ ...totals, [f.key]: e.target.value })} /></div>
        ))}
      </div>
      <div className="field"><label>Strokes/ Buckets</label>
        <input type="number" inputMode="numeric" min="0" placeholder="0" value={totals.strokes ?? ''} onChange={(e) => setTotals({ ...totals, strokes: e.target.value })} /></div>
      <div className="site-setup-title">Rigs</div>
      <label className="setup-check"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Multi rig site</label>
      {multi && (
        <div>
          <div className="field"><label>Number of rigs (2–{MAX_RIGS})</label>
            <input type="number" inputMode="numeric" min={2} max={MAX_RIGS} value={count} onChange={(e) => setCount(e.target.value)} onBlur={() => setCount(String(n))} /></div>
          <div className="setup-rig-names">
            {rigs.slice(0, n).map((r, i) => (
              <div className="field" key={r.id}><label>Rig {i + 1} name</label>
                <input type="text" placeholder={`Rig ${i + 1}`} value={r.name} onChange={(e) => setRigs(rigs.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)))} /></div>
            ))}
          </div>
        </div>
      )}
      <div className="site-setup-actions">
        <button type="button" className="btn btn-save btn-sm" onClick={() => void save()}>Save Setup</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

export function SitesPanel({ sites, activeSiteId }: { sites: Site[]; activeSiteId: string }) {
  const open = useUi((s) => s.sitesOpen);
  const setupId = useUi((s) => s.setupSiteId);
  const compact = useMeta('compactView', false);
  const lastBackupAt = useMeta('lastBackupAt', null);
  const reminderDays = useMeta('backupReminderDays', DEFAULT_REMINDER_DAYS);
  const autoFolder = useMeta('autoBackupFolder', '');
  const lastAuto = useMeta('lastAutoBackupAt', null);
  const autoLabel = useMeta('autoBackupLabel', '');
  const autoError = useMeta('autoBackupError', null);
  const [newName, setNewName] = useState('');
  const [status, setStatus] = useState({ text: '', err: false });
  if (!open) return null;
  const close = () => useUi.setState({ sitesOpen: false, setupSiteId: null });
  const setup = setupId ? sites.find((s) => s.id === setupId) || null : null;

  const run = async (fn: () => Promise<string | null | void>) => {
    setStatus({ text: '', err: false });
    try {
      const id = await fn();
      if (typeof id === 'string') await switchSite(id);
    } catch (e) {
      const msg = (e as Error).message || 'That did not work.';
      setStatus({ text: msg, err: true });
      toast(msg);
    }
  };

  const addSite = async () => {
    const name = newName.trim();
    if (!name) { toast('Enter a site name'); return; }
    if (sites.some((s) => normKey(s.name) === normKey(name))) { toast('A site with that name already exists'); return; }
    const site = makeSite(name);
    await putSite(site);
    await switchSite(site.id);
    setNewName('');
    useUi.setState({ setupSiteId: site.id });
    toast(`Site added: ${name} — enter its totals`);
  };

  const deleteSite = async (site: Site) => {
    if (sites.length < 2) { toast('Keep at least one site'); return; }
    if (!(await confirmDialog(`Delete "${site.name}" and all of its logs and photos?`, { title: 'Delete site', ok: 'Delete', danger: true }))) return;
    const saved = await collectBundle(site.id);
    await deleteSiteEverything(site.id);
    if (site.id === activeSiteId) await switchSite(sites.find((s) => s.id !== site.id)!.id);
    toast(`Deleted ${site.name}`, {
      label: 'Undo',
      run: () => { void restoreOneSite(saved, sites.filter((s) => s.id !== site.id)).then(() => toast(`Restored ${site.name}`)); },
    });
  };

  return (
    <div className="site-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="site-panel" role="dialog" aria-label="Sites">
        <div className="card-title"><span className="ttl"><span className="chip" />Sites</span></div>
        <p className="csv-hint" style={{ marginTop: 0 }}>Each site has its own production log, trucks, notes, map, and timers. Switching sites does not mix logs.</p>
        {sites.map((s) => {
          const active = s.id === activeSiteId;
          return (
            <div className={`site-row${active ? ' active' : ''}`} key={s.id}>
              <button type="button" className="site-row-main" onClick={() => { void switchSite(s.id); if (!active) { close(); toast('Switched to ' + s.name); } }}>
                <div className="site-row-name">{s.name}</div>
                <div className="site-row-meta">{active ? 'Active now' : 'Tap to switch'}</div>
              </button>
              <div className="site-row-actions">
                <button type="button" className="site-icon-btn" onClick={() => useUi.setState({ setupSiteId: s.id })}>Setup</button>
                <button type="button" className="site-icon-btn" onClick={() => void run(() => backupSite(s))}>Backup</button>
                <button type="button" className="site-icon-btn danger" disabled={sites.length < 2} onClick={() => void deleteSite(s)}>Delete</button>
              </div>
            </div>
          );
        })}
        {setup && <SiteSetup key={setup.id} site={setup} sites={sites} onDone={() => useUi.setState({ setupSiteId: null })} />}

        <div className="field" style={{ marginTop: 12 }}>
          <label>New site name</label>
          <input type="text" placeholder="e.g. Job 24-110 / North Pad" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void addSite(); }} />
        </div>
        <button type="button" className="btn btn-save" onClick={() => void addSite()}>Add Site</button>

        <div className="operator-master">
          <div className="site-setup-title">Backup</div>
          <p className="csv-hint" style={{ marginTop: 0 }}>
            A backup is one .zip with every record and every photo at full size. Restore replaces data on this device; Add job keeps your other jobs and adds one from the file. Column Log backups (.json) can be used too.
          </p>
          <div className="csv-hint">{lastBackupAt ? `Last full backup: ${fmtDate(lastBackupAt)}` : 'No full backup made on this device yet.'}</div>
          <span className="export-row" style={{ margin: '6px 0 8px', flexWrap: 'wrap' }}>
            <button type="button" className="export-btn" onClick={() => void run(backupAll)}>Backup all jobs</button>
            <button type="button" className="export-btn" onClick={() => void run(async () => { const f = await pickFile('.zip,.json,application/zip,application/json'); return f ? restoreFromFile(f, sites) : null; })}>Restore from file</button>
            <button type="button" className="export-btn" onClick={() => void run(async () => { const f = await pickFile('.zip,.json,application/zip,application/json'); return f ? addJobFromFile(f, sites) : null; })}>Add job from file</button>
            {desktop() && <button type="button" className="export-btn" onClick={() => void run(() => importColumnLogFromComputer(sites))}>Import from Column Log</button>}
          </span>
          <Status text={status.text} error={status.err} />
          <div className="field" style={{ marginTop: 10 }}>
            <label>Remind me to back up after</label>
            <select value={reminderDays} onChange={(e) => void setMeta('backupReminderDays', Number(e.target.value))}>
              <option value={0}>Never (reminder off)</option>
              <option value={1}>1 day</option>
              <option value={3}>3 days</option>
              <option value={7}>7 days</option>
              <option value={14}>14 days</option>
            </select>
          </div>
          {autoBackupSupported() && (
            <div className="auto-backup">
              <div className="site-setup-title" style={{ marginTop: 6 }}>Automatic backups ({desktop() ? 'this computer' : 'this phone'})</div>
              <p className="csv-hint" style={{ marginTop: 0 }}>
                {desktop()
                  ? 'Once a day, a backup of every job is saved to a folder you choose — a synced folder such as OneDrive or Google Drive keeps a copy off this computer. The newest 10 are kept.'
                  : 'A backup of every job (photos included) is saved to a folder you choose: the first time you open the app each day, and when you leave it after logging something new (at most every 2 hours). The newest 10 are kept. Phone storage, an SD card or a USB drive all work; cloud apps such as Google Drive or OneDrive appear only if they allow picking a folder.'}
              </p>
              {autoFolder
                ? <div className="csv-hint">Saving to <b>{desktop() ? autoFolder : autoLabel || 'the chosen folder'}</b>{lastAuto ? ` · last ${fmtDate(lastAuto)} ${fmtClock(lastAuto)}` : ' · not run yet'}</div>
                : <div className="csv-hint">Off.</div>}
              {autoFolder && autoError && (
                <div className="csv-hint auto-backup-error">⚠ Last try ({fmtDate(autoError.at)} {fmtClock(autoError.at)}) failed: {autoError.msg} It will try again next time — reconnect the drive or choose the folder again.</div>
              )}
              <span className="export-row" style={{ margin: '6px 0', flexWrap: 'wrap' }}>
                <button type="button" className="export-btn" onClick={() => void run(async () => {
                  if (desktop()) {
                    const folder = await desktop()!.chooseBackupFolder();
                    if (!folder) return null;
                    await setMeta('autoBackupFolder', folder);
                  } else {
                    const picked = await androidPickBackupFolder();
                    if (!picked) return null;
                    if (autoFolder && autoFolder !== picked.uri) androidReleaseBackupFolder(autoFolder);
                    await setMeta('autoBackupFolder', picked.uri);
                    await setMeta('autoBackupLabel', picked.label);
                  }
                  await setMeta('autoBackupError', null);
                  await runAutoBackupIfDue('now');
                  return null;
                })}>{autoFolder ? 'Change folder' : 'Choose folder'}</button>
                {autoFolder && <button type="button" className="export-btn" onClick={() => void run(async () => { await runAutoBackupIfDue('now'); return null; })}>Back up now</button>}
                {autoFolder && <button type="button" className="export-btn" onClick={() => void run(async () => {
                  if (!desktop()) androidReleaseBackupFolder(autoFolder);
                  await setMeta('autoBackupFolder', '');
                  await setMeta('autoBackupLabel', '');
                  await setMeta('autoBackupError', null);
                  return null;
                })}>Turn off</button>}
              </span>
            </div>
          )}
        </div>

        <div className="operator-master">
          <div className="site-setup-title">Upload templates</div>
          <div className="csv-hint">Excel templates for every upload, with example rows and a sheet explaining each column. Fill one in and upload it straight back; rows starting with EXAMPLE are skipped.</div>
          <div className="template-list">
            {TEMPLATES.map((t) => (
              <button type="button" key={t.key} className="export-btn" onClick={() => void downloadTemplate(t)}>⤓ {t.title}</button>
            ))}
          </div>
        </div>

        <div className="operator-master">
          <div className="site-setup-title">Display</div>
          <label className="setup-check"><input type="checkbox" checked={!!compact} onChange={(e) => void setMeta('compactView', e.target.checked)} /> Compact view</label>
          <p className="csv-hint" style={{ marginTop: 0 }}>Packs the app tighter still. Saved on this device.</p>
        </div>
        <p className="csv-hint">{plural(sites.length, 'site')} on this device.</p>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={close}>Close</button>
      </div>
    </div>
  );
}
