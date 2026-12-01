import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from 'fflate';
import { db, getMeta, setMeta } from '../../db/db';
import type { ColumnRecord, NoteRecord, PhotoRecord, Site, SiteStateRow, TruckRecord } from '../../db/types';
import { newId, normKey } from '../../lib/ids';
import { todayDay, slug } from '../../lib/format';
import { addMaterials, addOperators } from '../../db/repo';
import { BACKUP_APP, BACKUP_FORMAT, MANIFEST_NAME, type BackupBundle } from './bundle';
import { convertColumnLogBackup, convertColumnLogStore } from './columnLog';

type PhotoMeta = Omit<PhotoRecord, 'full' | 'preview'> & { fullFile: string; previewFile: string };

interface Manifest {
  app: typeof BACKUP_APP;
  format: number;
  kind: 'all' | 'site';
  exportedAt: string;
  activeSiteId: string | null;
  sites: Site[];
  columns: ColumnRecord[];
  trucks: TruckRecord[];
  notes: NoteRecord[];
  photos: PhotoMeta[];
  siteState: SiteStateRow[];
  meta: { operators: string[]; materials: { name: string; unit: string }[]; columnSort?: string };
}

/** Collect one site, or every site, from the database. */
export async function collectBundle(siteId: string | null): Promise<BackupBundle> {
  const sites = siteId ? (await db.sites.bulkGet([siteId])).filter((s): s is Site => !!s) : await db.sites.toArray();
  const ids = sites.map((s) => s.id);
  return {
    source: 'progress-logs',
    kind: siteId ? 'site' : 'all',
    exportedAt: new Date().toISOString(),
    activeSiteId: siteId || (await getMeta('activeSiteId')) || null,
    sites,
    columns: await db.columns.where('siteId').anyOf(ids).toArray(),
    trucks: await db.trucks.where('siteId').anyOf(ids).toArray(),
    notes: await db.notes.where('siteId').anyOf(ids).toArray(),
    photos: await db.photos.where('siteId').anyOf(ids).toArray(),
    siteState: await db.siteState.where('siteId').anyOf(ids).toArray(),
    operators: (await getMeta('operators')) || [],
    materials: (await getMeta('materials')) || [],
    columnSort: (await getMeta('columnSort')) || undefined,
  };
}

/** Zip: the data as JSON plus every photo as a real .jpg (full size and preview). */
export async function bundleToZip(b: BackupBundle): Promise<Uint8Array> {
  const files: Zippable = {};
  const photos: PhotoMeta[] = [];
  for (const p of b.photos) {
    const fullFile = `photos/${p.id}.jpg`;
    const previewFile = `photos/${p.id}.preview.jpg`;
    files[fullFile] = [new Uint8Array(await p.full.arrayBuffer()), { level: 0 }];
    files[previewFile] = [new Uint8Array(await p.preview.arrayBuffer()), { level: 0 }];
    const { full: _f, preview: _p, ...rest } = p;
    photos.push({ ...rest, fullFile, previewFile });
  }
  const manifest: Manifest = {
    app: BACKUP_APP, format: BACKUP_FORMAT, kind: b.kind, exportedAt: b.exportedAt || new Date().toISOString(),
    activeSiteId: b.activeSiteId, sites: b.sites, columns: b.columns, trucks: b.trucks, notes: b.notes,
    photos, siteState: b.siteState, meta: { operators: b.operators, materials: b.materials, columnSort: b.columnSort },
  };
  files[MANIFEST_NAME] = [strToU8(JSON.stringify(manifest)), { level: 6 }];
  return zipSync(files);
}

export function backupFileName(kind: 'all' | 'site', siteName?: string) {
  return `progress-logs-backup-${kind === 'site' ? slug(siteName || 'site') : 'all-jobs'}-${todayDay()}.zip`;
}

function zipToBundle(bytes: Uint8Array): BackupBundle {
  let entries: Record<string, Uint8Array>;
  try { entries = unzipSync(bytes); } catch { throw new Error('That zip file could not be opened.'); }
  const raw = entries[MANIFEST_NAME];
  if (!raw) throw new Error('That zip is not a Progress Logs backup.');
  const m = JSON.parse(strFromU8(raw)) as Manifest;
  if (m.app !== BACKUP_APP) throw new Error('That zip is not a Progress Logs backup.');
  if (Number(m.format) > BACKUP_FORMAT) throw new Error('That backup is from a newer version of Progress Logs. Update the app first.');
  const photos: PhotoRecord[] = [];
  for (const p of m.photos || []) {
    const full = entries[p.fullFile];
    if (!full) continue;
    const prev = entries[p.previewFile] || full;
    const { fullFile: _a, previewFile: _b, ...rest } = p;
    photos.push({ ...rest, full: new Blob([full as BlobPart], { type: 'image/jpeg' }), preview: new Blob([prev as BlobPart], { type: 'image/jpeg' }) });
  }
  return {
    source: 'progress-logs', kind: m.kind, exportedAt: m.exportedAt, activeSiteId: m.activeSiteId,
    sites: m.sites || [], columns: (m.columns || []).map((c) => ({ ...c, photoIds: c.photoIds || [] })), trucks: m.trucks || [], notes: m.notes || [], photos,
    siteState: m.siteState || [], operators: m.meta?.operators || [], materials: m.meta?.materials || [], columnSort: m.meta?.columnSort,
  };
}

/** Accepts a Progress Logs .zip backup, or a Column Log .json backup / data file. */
export async function readBackupFile(file: File): Promise<BackupBundle> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) return zipToBundle(bytes);
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('That file is not a backup Progress Logs can read.'); }
  if (payload && payload.app === 'column-log') return convertColumnLogBackup(payload);
  if (payload && typeof payload['meta:sites'] === 'string') return convertColumnLogStore(payload);
  throw new Error('That file is not a Progress Logs or Column Log backup.');
}

async function writeBundle(b: BackupBundle) {
  await db.transaction('rw', [db.sites, db.columns, db.trucks, db.notes, db.photos, db.siteState], async () => {
    if (b.sites.length) await db.sites.bulkPut(b.sites);
    if (b.columns.length) await db.columns.bulkPut(b.columns);
    if (b.trucks.length) await db.trucks.bulkPut(b.trucks);
    if (b.notes.length) await db.notes.bulkPut(b.notes);
    if (b.photos.length) await db.photos.bulkPut(b.photos);
    if (b.siteState.length) await db.siteState.bulkPut(b.siteState);
  });
}

async function mergeLists(b: BackupBundle) {
  if (b.operators.length) await addOperators(b.operators);
  if (b.materials.length) await addMaterials(b.materials);
}

async function clearSite(siteId: string) {
  await db.transaction('rw', [db.columns, db.trucks, db.notes, db.photos, db.siteState], async () => {
    await db.columns.where('siteId').equals(siteId).delete();
    await db.trucks.where('siteId').equals(siteId).delete();
    await db.notes.where('siteId').equals(siteId).delete();
    await db.photos.where('siteId').equals(siteId).delete();
    await db.siteState.where('siteId').equals(siteId).delete();
  });
}

/** Replace every job on this device with the backup. */
export async function restoreEverything(b: BackupBundle) {
  if (!b.sites.length) throw new Error('That backup has no jobs.');
  await db.transaction('rw', [db.sites, db.columns, db.trucks, db.notes, db.photos, db.siteState], async () => {
    await Promise.all([db.sites.clear(), db.columns.clear(), db.trucks.clear(), db.notes.clear(), db.photos.clear(), db.siteState.clear()]);
  });
  await writeBundle(b);
  await setMeta('operators', []);
  await setMeta('materials', []);
  await mergeLists(b);
  if (b.columnSort) await setMeta('columnSort', b.columnSort);
  const active = b.activeSiteId && b.sites.some((s) => s.id === b.activeSiteId) ? b.activeSiteId : b.sites[0].id;
  await setMeta('activeSiteId', active);
  return active;
}

export function uniqueName(name: string, taken: string[]) {
  const base = (name || 'Restored site').trim() || 'Restored site';
  const set = new Set(taken.map(normKey));
  if (!set.has(normKey(base))) return base;
  let n = 2;
  while (set.has(normKey(`${base} (${n})`))) n++;
  return `${base} (${n})`;
}

/** Restore one job: replaces the job with the same id on this device, or adds it. */
export async function restoreOneSite(b: BackupBundle, existingSites: Site[]) {
  const site = b.sites[0];
  if (!site) throw new Error('That backup has no job.');
  const others = existingSites.filter((s) => s.id !== site.id).map((s) => s.name);
  const next = { ...site, name: uniqueName(site.name, others) };
  await clearSite(site.id);
  await writeBundle({ ...b, sites: [next] });
  await mergeLists(b);
  return next;
}

/** Add one job as a brand-new job (new ids everywhere), never replacing anything. */
export async function addJobAsNew(b: BackupBundle, siteId: string, existingSites: Site[]) {
  const src = b.sites.find((s) => s.id === siteId);
  if (!src) throw new Error('That job is not in the backup.');
  const newSiteId = newId('site');
  const site: Site = { ...src, id: newSiteId, name: uniqueName(src.name, existingSites.map((s) => s.name)), updatedAt: new Date().toISOString() };
  const photoIdMap = new Map<string, string>();
  const noteIdMap = new Map<string, string>();
  const notes = b.notes.filter((n) => n.siteId === siteId).map((n) => {
    const id = newId('note');
    noteIdMap.set(n.id, id);
    const photoIds = n.photoIds.map((pid) => { const np = newId('pho'); photoIdMap.set(pid, np); return np; });
    return { ...n, id, siteId: newSiteId, photoIds };
  });
  const colIdMap = new Map<string, string>();
  const columns = b.columns.filter((c) => c.siteId === siteId).map((c) => {
    const id = newId('col');
    colIdMap.set(c.id, id);
    const photoIds = (c.photoIds || []).map((pid) => { const np = newId('pho'); photoIdMap.set(pid, np); return np; });
    return { ...c, id, siteId: newSiteId, photoIds };
  });
  const photos = b.photos.filter((p) => p.siteId === siteId && photoIdMap.has(p.id)).map((p) => ({
    ...p, id: photoIdMap.get(p.id)!, siteId: newSiteId,
    noteId: p.noteId ? noteIdMap.get(p.noteId) || null : null,
    columnId: p.columnId ? colIdMap.get(p.columnId) || null : null,
  }));
  await writeBundle({
    ...b, kind: 'site', sites: [site],
    columns,
    trucks: b.trucks.filter((t) => t.siteId === siteId).map((t) => ({ ...t, id: newId('trk'), siteId: newSiteId })),
    notes, photos,
    siteState: b.siteState.filter((r) => r.siteId === siteId).map((r) => ({ ...r, siteId: newSiteId })),
  });
  await mergeLists(b);
  return site;
}

export function bundleSummary(b: BackupBundle) {
  return {
    jobs: b.sites.length,
    columns: b.columns.length,
    trucks: b.trucks.length,
    notes: b.notes.length,
    photos: b.photos.length,
  };
}
