import { useEffect, useRef, useState } from 'react';
import { db } from '../../db/db';
import { deleteNote, restoreNote, saveNote, setNotePinned, writeSiteState, type DraftPhoto } from '../../db/repo';
import type { NoteKind, NoteRecord } from '../../db/types';
import {
  FUEL_TYPES, MATERIAL_UNITS, NOTE_KINDS, WEATHER_SNOOZE_MS, WX_PRECIP, WX_SKY, WX_VIS_LEVELS, WX_WARNINGS, WX_WIND_LEVELS,
  noteKindOf, todaysWeather, weatherPrecipLabel, weatherVisLabel, weatherWindLabel,
} from '../../domain/notes';
import { fmtClock, fmtDate } from '../../lib/format';
import { parseFloatOrNull } from '../../lib/numbers';
import { addMaterial, useMaterials } from '../../state/lists';
import { useSiteData } from '../../state/siteData';
import { confirmDialog, requestExport, toast } from '../../state/ui';
import { Card, ExportButtons, Status } from '../../ui/Card';
import { Combo } from '../../ui/Combo';
import { PhotoPicker, StoredThumbs } from './photos';
import { useNotesImportStatus } from './importNotes';

/* ---------------- weather ---------------- */
interface WxForm { high: string; low: string; sky: string; wind: string; precip: string; vis: string; warnings: string[]; text: string }
const emptyWx = (): WxForm => ({ high: '', low: '', sky: '', wind: 'N/A', precip: 'None', vis: '', warnings: [], text: '' });
const wxFrom = (n: NoteRecord): WxForm => ({
  high: n.tempHigh != null ? String(n.tempHigh) : '', low: n.tempLow != null ? String(n.tempLow) : '', sky: n.sky || '',
  wind: WX_WIND_LEVELS.includes(String(n.wind)) ? String(n.wind) : 'N/A', precip: n.precip || 'None',
  vis: WX_VIS_LEVELS.includes(String(n.visibility)) ? String(n.visibility) : '', warnings: n.warnings || [], text: n.text || '',
});

function WeatherCard({ editing, onDone }: { editing: NoteRecord | null; onDone: () => void }) {
  const { siteId, notes, state } = useSiteData();
  const [f, setF] = useState<WxForm>(() => (editing ? wxFrom(editing) : emptyWx()));
  const [, force] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { setF(editing ? wxFrom(editing) : emptyWx()); if (editing) card.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [editing]);
  // Re-check when a snooze runs out.
  const until = state.weatherSnoozeUntil || 0;
  useEffect(() => {
    const wait = until - Date.now();
    if (wait <= 0) return;
    const t = setTimeout(() => force((x) => x + 1), wait + 50);
    return () => clearTimeout(t);
  }, [until]);

  const due = !todaysWeather(notes) && Date.now() >= until;
  if (!editing && !due) return null;
  const set = (p: Partial<WxForm>) => setF({ ...f, ...p });

  const save = async () => {
    const high = parseFloatOrNull(f.high);
    const low = parseFloatOrNull(f.low);
    if (high === null) { toast('Enter the high temperature'); return; }
    if (low === null) { toast('Enter the low temperature'); return; }
    if (high < low) { toast('High cannot be below low'); return; }
    if (!f.sky) { toast('Select a sky condition'); return; }
    if (!editing && todaysWeather(notes)) { toast('Today already has a weather report'); return; }
    await saveNote(siteId, {
      kind: 'weather', text: f.text.trim(), tempHigh: high, tempLow: low, sky: f.sky, wind: f.wind, windDir: undefined,
      precip: f.precip || 'None', visibility: f.vis, warnings: f.warnings,
    }, [], editing);
    await writeSiteState(siteId, 'weatherSnoozeUntil', 0);
    toast(editing ? 'Weather updated' : 'Weather saved');
    setF(emptyWx());
    onDone();
  };
  const skip = async () => {
    await writeSiteState(siteId, 'weatherSnoozeUntil', Date.now() + WEATHER_SNOOZE_MS);
    toast('Weather snoozed for 20 minutes');
  };

  return (
    <div className="card" ref={card}>
      <div className="card-title">
        <span className="ttl"><span className="chip" />{editing ? 'Editing Weather' : 'Daily Weather'}</span>
        {editing && <button type="button" className="discard-btn" onClick={onDone}>Cancel</button>}
      </div>
      <div className="csv-hint" style={{ marginTop: 0 }}>First note of the day for this job. High, low, and sky are required. Skip snoozes this for 20 minutes.</div>
      <div className="row2">
        <div className="field"><label>High (°C)</label><input type="number" inputMode="decimal" placeholder="e.g. 18" value={f.high} onChange={(e) => set({ high: e.target.value })} /></div>
        <div className="field"><label>Low (°C)</label><input type="number" inputMode="decimal" placeholder="e.g. 6" value={f.low} onChange={(e) => set({ low: e.target.value })} /></div>
      </div>
      <div className="row2">
        <div className="field"><label>Sky Condition</label>
          <select value={f.sky} onChange={(e) => set({ sky: e.target.value })}><option value="">Select…</option>{WX_SKY.map((x) => <option key={x}>{x}</option>)}</select></div>
        <div className="field"><label>Wind</label>
          <select value={f.wind} onChange={(e) => set({ wind: e.target.value })}>{WX_WIND_LEVELS.map((x) => <option key={x}>{x}</option>)}</select></div>
      </div>
      <div className="row2">
        <div className="field"><label>Precipitation</label>
          <select value={f.precip} onChange={(e) => set({ precip: e.target.value })}>{WX_PRECIP.map((x) => <option key={x}>{x}</option>)}</select></div>
        <div className="field"><label>Visibility</label>
          <select value={f.vis} onChange={(e) => set({ vis: e.target.value })}><option value="">Select…</option>{WX_VIS_LEVELS.map((x) => <option key={x}>{x}</option>)}</select></div>
      </div>
      <div className="field"><label>Warnings</label>
        <div className="wx-warnings">
          {WX_WARNINGS.map((w) => (
            <label className="wx-check" key={w}><input type="checkbox" checked={f.warnings.includes(w)}
              onChange={(e) => set({ warnings: e.target.checked ? [...f.warnings, w] : f.warnings.filter((x) => x !== w) })} /> {w}</label>
          ))}
        </div>
      </div>
      <div className="field"><label>Note (optional)</label><textarea placeholder="Anything else about the weather..." value={f.text} onChange={(e) => set({ text: e.target.value })} /></div>
      <button type="button" className="btn btn-save" onClick={() => void save()}>{editing ? 'Update Weather' : 'Save Weather'}</button>
      {!editing && <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={() => void skip()}>Skip — remind in 20 min</button>}
    </div>
  );
}

/* ---------------- note form ---------------- */
interface NoteForm { kind: NoteKind; text: string; litres: string; fuelType: string; equipment: string; material: string; quantity: string; unit: string }
const emptyNote = (): NoteForm => ({ kind: 'note', text: '', litres: '', fuelType: 'Diesel', equipment: '', material: '', quantity: '', unit: 't' });

function NoteFormCard({ editing, onDone }: { editing: NoteRecord | null; onDone: () => void }) {
  const { siteId } = useSiteData();
  const materials = useMaterials();
  const [f, setF] = useState<NoteForm>(emptyNote);
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) { setF(emptyNote()); setPhotos([]); return; }
    setF({
      kind: editing.kind, text: editing.text || '', litres: editing.litres != null ? String(editing.litres) : '', fuelType: editing.fuelType || 'Diesel',
      equipment: editing.equipment || '', material: editing.material || '', quantity: editing.quantity != null ? String(editing.quantity) : '', unit: editing.unit || 't',
    });
    void db.photos.bulkGet(editing.photoIds).then((list) => setPhotos(list.filter(Boolean).map((p) => ({
      id: p!.id, isNew: false, width: p!.width, height: p!.height, takenAt: p!.takenAt, stamped: p!.stamped, name: p!.name,
    }))));
    card.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [editing]);
  const set = (p: Partial<NoteForm>) => setF({ ...f, ...p });
  const label = NOTE_KINDS[f.kind];
  const unitOptions = MATERIAL_UNITS.includes(f.unit) ? MATERIAL_UNITS : [...MATERIAL_UNITS, f.unit];

  const save = async () => {
    const text = f.text.trim();
    let fields: Parameters<typeof saveNote>[1] = { kind: f.kind, text };
    if (f.kind === 'note' && !text && !photos.length) { toast('Type a note or add a photo'); return; }
    if (f.kind === 'fuel') {
      const litres = parseFloat(f.litres);
      if (!Number.isFinite(litres) || litres <= 0) { toast('Enter litres of fuel'); return; }
      fields = { ...fields, litres, fuelType: f.fuelType, equipment: f.equipment.trim() };
    }
    if (f.kind === 'material') {
      const quantity = parseFloat(f.quantity);
      if (!f.material.trim()) { toast('Enter the material type'); return; }
      if (!Number.isFinite(quantity) || quantity <= 0) { toast('Enter a quantity'); return; }
      fields = { ...fields, material: f.material.trim(), quantity, unit: f.unit };
    }
    await saveNote(siteId, fields, f.kind === 'note' ? photos : [], editing);
    if (f.kind === 'material') await addMaterial(f.material, f.unit, true);
    toast(`${label} ${editing ? 'updated' : 'saved'}`);
    setF(emptyNote());
    setPhotos([]);
    onDone();
  };

  return (
    <div className="card" ref={card}>
      <div className="card-title">
        <span className="ttl"><span className="chip" />{editing ? `Editing ${NOTE_KINDS[editing.kind]}` : 'Daily Note'}</span>
        {editing && <button type="button" className="discard-btn" onClick={onDone}>Cancel</button>}
      </div>
      <div className="note-kinds">
        {(['note', 'fuel', 'material'] as NoteKind[]).map((k) => (
          <button key={k} type="button" className={`note-kind${f.kind === k ? ' active' : ''}`} onClick={() => set({ kind: k })}>{k === 'fuel' ? '⛽ Fuel' : NOTE_KINDS[k]}</button>
        ))}
      </div>
      {f.kind === 'fuel' && (
        <>
          <div className="row2">
            <div className="field"><label>Litres</label><input type="number" inputMode="decimal" placeholder="e.g. 250" value={f.litres} onChange={(e) => set({ litres: e.target.value })} /></div>
            <div className="field"><label>Fuel Type</label>
              <select value={f.fuelType} onChange={(e) => set({ fuelType: e.target.value })}>{FUEL_TYPES.map((x) => <option key={x}>{x}</option>)}</select></div>
          </div>
          <div className="field"><label>Equipment / Unit</label><input type="text" placeholder="e.g. Rig 2, Loader" value={f.equipment} onChange={(e) => set({ equipment: e.target.value })} /></div>
        </>
      )}
      {f.kind === 'material' && (
        <>
          <div className="field"><label>Material Type</label>
            <div className="material-combo">
              <Combo noun="material" placeholder={'e.g. 3/4" clear stone'} value={f.material} items={materials}
                onChange={(v) => set({ material: v })}
                onPick={(m) => setF((cur) => ({ ...cur, material: m.name, unit: m.unit || cur.unit }))}
                onAdd={(n) => addMaterial(n, f.unit)} />
            </div>
          </div>
          <div className="row2">
            <div className="field"><label>Quantity</label><input type="number" inputMode="decimal" placeholder="e.g. 32" value={f.quantity} onChange={(e) => set({ quantity: e.target.value })} /></div>
            <div className="field"><label>Unit</label>
              <select value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{unitOptions.map((u) => <option key={u}>{u}</option>)}</select></div>
          </div>
        </>
      )}
      <div className="field"><label>{f.kind === 'note' ? 'Note' : 'Note (optional)'}</label>
        <textarea placeholder={f.kind === 'note' ? 'What happened today...' : 'Anything worth adding...'} value={f.text} onChange={(e) => set({ text: e.target.value })} /></div>
      {f.kind === 'note' && <PhotoPicker photos={photos} setPhotos={setPhotos} />}
      <button type="button" className="btn btn-save" onClick={() => void save()}>{editing ? 'Update' : 'Save'} {label}</button>
    </div>
  );
}

/* ---------------- log ---------------- */
export function NoteDetails({ n }: { n: NoteRecord }) {
  if (n.kind === 'fuel') return (
    <div className="entry-grid"><div><span>Litres</span>{n.litres}</div><div><span>Type</span>{n.fuelType || '—'}</div><div><span>Equipment</span>{n.equipment || '—'}</div></div>
  );
  if (n.kind === 'material') return (
    <div className="entry-grid" style={{ gridTemplateColumns: '2fr 1fr' }}><div><span>Material</span>{n.material || '—'}</div><div><span>Quantity</span>{`${n.quantity} ${n.unit || ''}`}</div></div>
  );
  if (n.kind === 'weather') return (
    <>
      <div className="entry-grid">
        <div><span>High</span>{n.tempHigh != null ? `${n.tempHigh}°C` : '—'}</div>
        <div><span>Low</span>{n.tempLow != null ? `${n.tempLow}°C` : '—'}</div>
        <div><span>Sky</span>{n.sky || '—'}</div>
      </div>
      <div className="entry-grid">
        <div><span>Wind</span>{weatherWindLabel(n) || '—'}</div>
        <div><span>Precip</span>{weatherPrecipLabel(n) || 'None'}</div>
        <div><span>Visibility</span>{weatherVisLabel(n) || '—'}</div>
      </div>
      <div className="entry-grid" style={{ gridTemplateColumns: '1fr' }}><div><span>Warnings</span>{n.warnings && n.warnings.length ? n.warnings.join(', ') : 'None'}</div></div>
    </>
  );
  return null;
}

function NoteEntry({ n, onEdit }: { n: NoteRecord; onEdit: () => void }) {
  const remove = async () => {
    if (!(await confirmDialog(`Delete this ${NOTE_KINDS[n.kind].toLowerCase()} from ${fmtDate(n.createdAt)}?`, { ok: 'Delete', danger: true }))) return;
    const saved = await deleteNote(n);
    toast('Entry deleted', { label: 'Undo', run: () => { void restoreNote(saved); } });
  };
  return (
    <div className="entry note-entry">
      <button type="button" className="del-btn" aria-label="Delete" onClick={() => void remove()}>✕</button>
      <button type="button" className="edit-btn" aria-label="Edit" onClick={onEdit}>✎</button>
      <div className="entry-top">
        <div>
          <div className="entry-id">{n.kind === 'fuel' ? '⛽ ' : ''}{NOTE_KINDS[n.kind] || 'Note'}</div>
          <div className="entry-time">{fmtDate(n.createdAt)} {fmtClock(n.createdAt)}</div>
        </div>
      </div>
      <NoteDetails n={n} />
      {n.text && <div className="note-text">{n.text}</div>}
      <StoredThumbs ids={n.photoIds} />
      {n.editedAt && <div className="entry-notes" style={{ fontStyle: 'normal' }}>Edited {fmtDate(n.editedAt)} {fmtClock(n.editedAt)}</div>}
      <button type="button" className={`note-pin${n.pinned ? ' active' : ''}`} onClick={() => void setNotePinned(n, !n.pinned).then(() => toast(n.pinned ? 'Removed from Dashboard' : 'Added to Dashboard'))}>
        {n.pinned ? '✓ On Dashboard' : '+ Add to Dashboard'}
      </button>
    </div>
  );
}

const FILTERS = ['all', 'note', 'fuel', 'material', 'weather'] as const;
const EMPTY: Record<(typeof FILTERS)[number], string> = {
  all: 'No notes logged yet.', note: 'No notes in the log.', fuel: 'No fuel entries in the log.', material: 'No material entries in the log.', weather: 'No weather entries in the log.',
};

export function NotesView() {
  const { ready, notes } = useSiteData();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [editing, setEditing] = useState<NoteRecord | null>(null);
  const importStatus = useNotesImportStatus();
  if (!ready) return null;
  const items = filter === 'all' ? notes : notes.filter((n) => noteKindOf(n) === filter);
  const wxEditing = editing && editing.kind === 'weather' ? editing : null;
  const noteEditing = editing && editing.kind !== 'weather' ? editing : null;
  return (
    <>
      <WeatherCard editing={wxEditing} onDone={() => setEditing(null)} />
      <NoteFormCard editing={noteEditing} onDone={() => setEditing(null)} />
      <Card title="Notes Log" right={<ExportButtons items={[
        { label: 'Import CSV / Excel', onClick: () => requestExport({ type: 'notes', format: 'import' }) },
        { label: 'CSV', onClick: () => requestExport({ type: 'notes', format: 'csv' }) },
        { label: 'PDF', onClick: () => requestExport({ type: 'notes', format: 'pdf' }) },
      ]} />}>
        <Status text={importStatus.text} error={importStatus.err} />
        <div className="note-filters">
          {FILTERS.map((k) => (
            <button key={k} type="button" className={`note-filter${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>
              {k === 'all' ? 'All' : k === 'note' ? 'Notes' : NOTE_KINDS[k]}
            </button>
          ))}
        </div>
        {items.length ? items.map((n) => <NoteEntry key={n.id} n={n} onEdit={() => setEditing(n)} />) : <div className="empty">{EMPTY[filter]}</div>}
      </Card>
    </>
  );
}
