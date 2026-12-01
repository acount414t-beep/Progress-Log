// All writes go through here, so every record gets ids and timestamps the same way.
import { db, getMeta, getSiteState, setMeta, setSiteState } from './db';
import type {
  ColumnRecord, Material, MetaMap, NoteRecord, PhotoRecord, Site, SitePlan, SiteStateKey, SiteStateMap, TruckRecord,
} from './types';
import { newId, normKey, normName, nowIso } from '../lib/ids';
import { defaultDashSettings, emptyTestCounts } from '../domain/dashboard';

export const emptyPlan = (): SitePlan => ({ mode: 'gps', points: [], unplaced: [] });

export const SITE_STATE_DEFAULTS: { [K in SiteStateKey]: () => SiteStateMap[K] } = {
  sitePlan: emptyPlan,
  mapGroups: () => [],
  testCounts: emptyTestCounts,
  dashSettings: defaultDashSettings,
  currentElevation: () => '',
  weatherSnoozeUntil: () => 0,
  timers: () => ({}),
  drafts: () => ({}),
  truckDrafts: () => [],
  collapsedRigs: () => [],
  geoOverlay: () => false,
  hiddenPhases: () => [],
};

export async function readSiteState<K extends SiteStateKey>(siteId: string, key: K): Promise<SiteStateMap[K]> {
  const v = await getSiteState(siteId, key);
  return v === undefined ? SITE_STATE_DEFAULTS[key]() : v;
}
export const writeSiteState = setSiteState;

/** Read-modify-write in one transaction, so two forms saving at once don't overwrite each other. */
export async function updateSiteState<K extends SiteStateKey>(siteId: string, key: K, fn: (current: SiteStateMap[K]) => SiteStateMap[K]) {
  await db.transaction('rw', db.siteState, async () => {
    const row = await db.siteState.get([siteId, key]);
    const current = row ? (row.value as SiteStateMap[K]) : SITE_STATE_DEFAULTS[key]();
    await db.siteState.put({ siteId, key, value: fn(current), updatedAt: nowIso() } as never);
  });
}

/* ---------------- sites ---------------- */
export function makeSite(name: string, extra: Partial<Site> = {}): Site {
  const now = nowIso();
  return { id: newId('site'), name, createdAt: now, updatedAt: now, totals: {}, multiRig: false, rigs: [], itemNoun: 'Column', ...extra };
}
export async function putSite(site: Site) {
  await db.sites.put({ ...site, updatedAt: nowIso() });
}
export async function deleteSiteEverything(siteId: string) {
  await db.transaction('rw', [db.sites, db.columns, db.trucks, db.notes, db.photos, db.siteState], async () => {
    await db.columns.where('siteId').equals(siteId).delete();
    await db.trucks.where('siteId').equals(siteId).delete();
    await db.notes.where('siteId').equals(siteId).delete();
    await db.photos.where('siteId').equals(siteId).delete();
    await db.siteState.where('siteId').equals(siteId).delete();
    await db.sites.delete(siteId);
  });
}

/* ---------------- columns ---------------- */
export type ColumnInput = Omit<ColumnRecord, 'id' | 'siteId' | 'createdAt' | 'updatedAt' | 'recordDate' | 'waterCut' | 'photoIds'> &
  Partial<Pick<ColumnRecord, 'createdAt' | 'recordDate' | 'waterCut'>>;

function photoRows(siteId: string, owner: { noteId?: string; columnId?: string }, photos: DraftPhoto[]): PhotoRecord[] {
  return photos.filter((p) => p.isNew && p.full && p.preview).map((p) => ({
    id: p.id, siteId, noteId: owner.noteId || null, columnId: owner.columnId || null, full: p.full!, preview: p.preview!,
    width: p.width, height: p.height, takenAt: p.takenAt, stamped: p.stamped, name: p.name,
  }));
}

export async function addColumn(siteId: string, input: ColumnInput, photos: DraftPhoto[] = []): Promise<ColumnRecord> {
  const now = nowIso();
  const id = newId('col');
  const rec: ColumnRecord = { waterCut: null, recordDate: now, createdAt: now, ...input, photoIds: photos.map((p) => p.id), id, siteId, updatedAt: now };
  await db.transaction('rw', [db.columns, db.photos], async () => {
    const rows = photoRows(siteId, { columnId: id }, photos);
    if (rows.length) await db.photos.bulkPut(rows);
    await db.columns.put(rec);
  });
  return rec;
}

/** Log several columns in one go (Log Multiple). All saved together or none. */
export async function addColumnsBatch(siteId: string, inputs: ColumnInput[]): Promise<ColumnRecord[]> {
  const now = nowIso();
  const recs: ColumnRecord[] = inputs.map((input) => ({ waterCut: null, recordDate: now, createdAt: now, ...input, photoIds: [], id: newId('col'), siteId, updatedAt: now }));
  await db.columns.bulkPut(recs);
  return recs;
}

/** Update a column and its photo list (new photos saved, removed ones deleted). */
export async function updateColumnWithPhotos(rec: ColumnRecord, changes: Partial<ColumnRecord>, photos: DraftPhoto[]) {
  const now = nowIso();
  const photoIds = photos.map((p) => p.id);
  const next: ColumnRecord = { ...rec, ...changes, photoIds, updatedAt: now, editedAt: now };
  await db.transaction('rw', [db.columns, db.photos], async () => {
    const rows = photoRows(rec.siteId, { columnId: rec.id }, photos);
    if (rows.length) await db.photos.bulkPut(rows);
    const removed = (rec.photoIds || []).filter((id) => !photoIds.includes(id));
    if (removed.length) await db.photos.bulkDelete(removed);
    await db.columns.put(next);
  });
  return next;
}

/** Delete columns and their photos; returns what is needed to undo it. */
export async function deleteColumnsWithPhotos(recs: ColumnRecord[]) {
  const ids = recs.flatMap((r) => r.photoIds || []);
  const photos = (await db.photos.bulkGet(ids)).filter((p): p is PhotoRecord => !!p);
  await db.transaction('rw', [db.columns, db.photos], async () => {
    if (ids.length) await db.photos.bulkDelete(ids);
    await db.columns.bulkDelete(recs.map((r) => r.id));
  });
  return { columns: recs, photos };
}
export async function restoreColumns(saved: { columns: ColumnRecord[]; photos: PhotoRecord[] }) {
  await db.transaction('rw', [db.columns, db.photos], async () => {
    if (saved.photos.length) await db.photos.bulkPut(saved.photos);
    await db.columns.bulkPut(saved.columns);
  });
}
export async function updateColumn(rec: ColumnRecord, changes: Partial<ColumnRecord>, markEdited = true) {
  const now = nowIso();
  const next = { ...rec, ...changes, updatedAt: now, ...(markEdited ? { editedAt: now } : {}) };
  await db.columns.put(next);
  return next;
}
export async function putColumns(recs: ColumnRecord[]) {
  await db.columns.bulkPut(recs);
}
export async function deleteColumns(ids: string[]) {
  await db.columns.bulkDelete(ids);
}

/* ---------------- trucks ---------------- */
export async function saveTruck(siteId: string, input: Omit<TruckRecord, 'id' | 'siteId' | 'createdAt' | 'updatedAt' | 'recordDate'>, existing?: TruckRecord | null) {
  const now = nowIso();
  const rec: TruckRecord = existing
    ? { ...existing, ...input, updatedAt: now, editedAt: now }
    : { ...input, id: newId('trk'), siteId, recordDate: now, createdAt: now, updatedAt: now };
  await db.trucks.put(rec);
  return rec;
}

/* ---------------- notes + photos ---------------- */
export interface DraftPhoto {
  /** Existing photo id, or a new id for a photo not saved yet. */
  id: string;
  isNew: boolean;
  full?: Blob;
  preview?: Blob;
  width: number;
  height: number;
  takenAt: string;
  stamped: boolean;
  name: string;
}

export async function saveNote(
  siteId: string,
  fields: Omit<NoteRecord, 'id' | 'siteId' | 'createdAt' | 'updatedAt' | 'photoIds' | 'pinned'> & { pinned?: boolean },
  photos: DraftPhoto[],
  existing?: NoteRecord | null,
) {
  const now = nowIso();
  const id = existing ? existing.id : newId('note');
  const photoIds = photos.map((p) => p.id);
  const rec: NoteRecord = existing
    ? { ...existing, ...fields, pinned: fields.pinned ?? existing.pinned, photoIds, updatedAt: now, editedAt: now }
    : { ...fields, pinned: fields.pinned ?? false, id, siteId, photoIds, createdAt: now, updatedAt: now };
  await db.transaction('rw', [db.notes, db.photos], async () => {
    const newRows = photoRows(siteId, { noteId: id }, photos);
    if (newRows.length) await db.photos.bulkPut(newRows);
    if (existing) {
      const removed = existing.photoIds.filter((pid) => !photoIds.includes(pid));
      if (removed.length) await db.photos.bulkDelete(removed);
    }
    await db.notes.put(rec);
  });
  return rec;
}

export async function setNotePinned(note: NoteRecord, pinned: boolean) {
  await db.notes.put({ ...note, pinned, updatedAt: nowIso() });
}

/** Removes a note and its photos; returns what is needed to undo it. */
export async function deleteNote(note: NoteRecord) {
  const photos = await db.photos.bulkGet(note.photoIds);
  await db.transaction('rw', [db.notes, db.photos], async () => {
    await db.photos.bulkDelete(note.photoIds);
    await db.notes.delete(note.id);
  });
  return { note, photos: photos.filter((p): p is PhotoRecord => !!p) };
}
export async function restoreNote(saved: { note: NoteRecord; photos: PhotoRecord[] }) {
  await db.transaction('rw', [db.notes, db.photos], async () => {
    if (saved.photos.length) await db.photos.bulkPut(saved.photos);
    await db.notes.put(saved.note);
  });
}

/* ---------------- master lists ---------------- */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

export async function getOperators(): Promise<string[]> {
  return (await getMeta('operators')) || [];
}
export async function setOperators(list: string[]) {
  const seen = new Set<string>();
  const clean: string[] = [];
  list.forEach((n) => {
    const name = normName(n);
    if (name && !seen.has(normKey(name))) { seen.add(normKey(name)); clean.push(name); }
  });
  clean.sort(byName);
  await setMeta('operators', clean);
  return clean;
}
/** Adds names not already listed; returns how many were added. */
export async function addOperators(names: string[]) {
  const current = await getOperators();
  const have = new Set(current.map(normKey));
  const fresh = names.map(normName).filter((n) => n && !have.has(normKey(n)));
  if (!fresh.length) return 0;
  await setOperators([...current, ...fresh]);
  return new Set(fresh.map(normKey)).size;
}

export async function getMaterials(): Promise<Material[]> {
  return (await getMeta('materials')) || [];
}
export async function setMaterials(list: Material[]) {
  const seen = new Set<string>();
  const clean: Material[] = [];
  list.forEach((m) => {
    const name = normName(m.name);
    if (name && !seen.has(normKey(name))) { seen.add(normKey(name)); clean.push({ name, unit: String(m.unit || 't').trim() || 't' }); }
  });
  clean.sort((a, b) => byName(a.name, b.name));
  await setMeta('materials', clean);
  return clean;
}
export async function addMaterials(items: Material[]) {
  const current = await getMaterials();
  const have = new Set(current.map((m) => normKey(m.name)));
  const fresh = items.filter((m) => normName(m.name) && !have.has(normKey(m.name)));
  if (!fresh.length) return 0;
  await setMaterials([...current, ...fresh]);
  return fresh.length;
}

export async function getMetaOr<K extends keyof MetaMap>(key: K, fallback: MetaMap[K]): Promise<MetaMap[K]> {
  const v = await getMeta(key);
  return v === undefined ? fallback : v;
}
