import { db, setMeta } from '../../db/db';
import type { Site } from '../../db/types';
import { plural } from '../../lib/format';
import { desktop, saveFile } from '../../platform/files';
import { alertDialog, chooseDialog, confirmDialog, toast, withBusy } from '../../state/ui';
import { addJobAsNew, backupFileName, bundleSummary, bundleToZip, collectBundle, readBackupFile, restoreEverything, restoreOneSite } from './backup';
import type { BackupBundle } from './bundle';
import { convertColumnLogStore } from './columnLog';

function describe(b: BackupBundle) {
  const s = bundleSummary(b);
  return [
    plural(s.jobs, 'job'), plural(s.columns, 'column'), plural(s.trucks, 'truck'), plural(s.notes, 'note'), plural(s.photos, 'photo'),
  ].join(' · ');
}

export async function backupAll() {
  const b = await withBusy('Preparing backup…', () => collectBundle(null));
  const zip = await withBusy('Packing photos…', () => bundleToZip(b));
  const res = await saveFile(backupFileName('all'), zip, 'application/zip');
  if (res.saved) {
    await setMeta('lastBackupAt', new Date().toISOString());
    toast(`Backup saved — ${describe(b)}`);
  }
}

export async function backupSite(site: Site) {
  const b = await withBusy(`Preparing ${site.name}…`, () => collectBundle(site.id));
  const zip = await withBusy('Packing photos…', () => bundleToZip(b));
  const res = await saveFile(backupFileName('site', site.name), zip, 'application/zip');
  if (res.saved) toast(`Saved backup of ${site.name}`);
}

/** Restore: replaces data. A whole-device backup replaces every job; a one-job backup replaces that job. */
export async function restoreFromFile(file: File, sites: Site[]): Promise<string | null> {
  const b = await withBusy(`Reading ${file.name}…`, () => readBackupFile(file));
  const from = b.source === 'column-log' ? 'Column Log backup' : 'backup';
  if (b.kind === 'all') {
    const ok = await confirmDialog(
      `Replace every job on this device with the ${from}?\n\n${describe(b)}\n\nThis cannot be undone. Make a backup first if you are unsure.`,
      { title: 'Restore all jobs', ok: 'Replace everything', danger: true });
    if (!ok) return null;
    const active = await withBusy('Restoring…', () => restoreEverything(b));
    toast('Backup restored');
    return active;
  }
  const site = b.sites[0];
  const existing = sites.find((s) => s.id === site.id);
  const ok = await confirmDialog(
    existing
      ? `Replace "${existing.name}" with the ${from} of "${site.name}"?\n\n${describe(b)}\n\nThis cannot be undone.`
      : `Add "${site.name}" from the ${from}?\n\n${describe(b)}`,
    { title: 'Restore job', ok: existing ? 'Replace job' : 'Add job', danger: !!existing });
  if (!ok) return null;
  const saved = await withBusy('Restoring…', () => restoreOneSite(b, sites));
  toast('Job restored');
  return saved.id;
}

/** Add one job from any backup as a new job; never replaces anything. */
export async function addJobFromBundle(b: BackupBundle, sites: Site[]): Promise<string | null> {
  if (!b.sites.length) throw new Error('That backup has no jobs.');
  let pick = b.sites[0];
  if (b.sites.length > 1) {
    const i = await chooseDialog('Choose a job to add', b.sites.map((s) => ({
      label: s.name,
      detail: `${plural(b.columns.filter((c) => c.siteId === s.id).length, 'column')} · ${plural(b.photos.filter((p) => p.siteId === s.id).length, 'photo')}`,
    })), 'This file has more than one job. Your other jobs stay as they are.');
    if (i === null) return null;
    pick = b.sites[i];
  } else {
    const ok = await confirmDialog(`Add "${pick.name}" as a new job on this device? Your other jobs stay as they are.`, { title: 'Add job', ok: 'Add job' });
    if (!ok) return null;
  }
  const site = await withBusy('Adding job…', () => addJobAsNew(b, pick.id, sites));
  toast(`Added ${site.name}`);
  return site.id;
}

export async function addJobFromFile(file: File, sites: Site[]) {
  const b = await withBusy(`Reading ${file.name}…`, () => readBackupFile(file));
  return addJobFromBundle(b, sites);
}

/** Windows only: bring jobs across from Column Log's data file on this computer. */
export async function importColumnLogFromComputer(sites: Site[]): Promise<string | null> {
  const d = desktop();
  if (!d) return null;
  const res = await d.readColumnLog();
  if (!res.found || !res.text) {
    await alertDialog(res.error ? `Could not read Column Log's data: ${res.error}` : 'Column Log data was not found on this computer. In Column Log, use Backup all jobs, then choose that file here with Add job from file.', 'Import from Column Log');
    return null;
  }
  let store: Record<string, unknown>;
  try { store = JSON.parse(res.text); } catch { throw new Error('Column Log’s data file could not be read.'); }
  const b = convertColumnLogStore(store);
  return addJobFromBundle(b, sites);
}

export async function isDeviceEmpty() {
  return (await db.columns.count()) === 0 && (await db.notes.count()) === 0 && (await db.trucks.count()) === 0;
}
