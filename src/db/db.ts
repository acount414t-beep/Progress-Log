import Dexie, { type Table } from 'dexie';
import type {
  ColumnRecord, MetaKey, MetaMap, NoteRecord, PhotoRecord, Site,
  SiteStateKey, SiteStateMap, SiteStateRow, TruckRecord,
} from './types';

/**
 * One database for the whole app, on every platform (Windows and Android
 * both use the WebView's IndexedDB, which has no small size cap).
 * Photos are binary Blobs in their own table, so loading a site never
 * touches photo bytes unless a photo is actually shown.
 *
 * To change the shape of stored data, add a new `this.version(n)` block
 * with an `.upgrade()` — never edit an existing version.
 */
export class ProgressDb extends Dexie {
  sites!: Table<Site, string>;
  columns!: Table<ColumnRecord, string>;
  trucks!: Table<TruckRecord, string>;
  notes!: Table<NoteRecord, string>;
  photos!: Table<PhotoRecord, string>;
  siteState!: Table<SiteStateRow, [string, string]>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor(name = 'progress-logs') {
    super(name);
    this.version(1).stores({
      sites: 'id, name',
      columns: 'id, siteId, [siteId+itemId]',
      trucks: 'id, siteId',
      notes: 'id, siteId',
      photos: 'id, siteId, noteId',
      siteState: '[siteId+key], siteId',
      meta: 'key',
    });
    // v2: photos on columns, and cached map tiles for offline use.
    this.version(2).stores({
      photos: 'id, siteId, noteId, columnId',
      tiles: 'key, savedAt',
    }).upgrade(async (tx) => {
      await tx.table('columns').toCollection().modify((c: { photoIds?: string[] }) => { if (!Array.isArray(c.photoIds)) c.photoIds = []; });
    });
    // v3: the offline map tile feature was removed — drop saved tiles and their settings.
    this.version(3).stores({ tiles: null }).upgrade(async (tx) => {
      await tx.table('meta').bulkDelete(['tileUrl', 'tileAttribution', 'tileOffline']);
    });
  }
}

export let db = new ProgressDb();

/** Tests swap in a fresh database. */
export function useDatabase(next: ProgressDb) {
  db = next;
}

export async function getMeta<K extends MetaKey>(key: K): Promise<MetaMap[K] | undefined> {
  const row = await db.meta.get(key);
  return row ? (row.value as MetaMap[K]) : undefined;
}
export async function setMeta<K extends MetaKey>(key: K, value: MetaMap[K]) {
  await db.meta.put({ key, value });
}

export async function getSiteState<K extends SiteStateKey>(siteId: string, key: K): Promise<SiteStateMap[K] | undefined> {
  const row = await db.siteState.get([siteId, key]);
  return row ? (row.value as SiteStateMap[K]) : undefined;
}
export async function setSiteState<K extends SiteStateKey>(siteId: string, key: K, value: SiteStateMap[K]) {
  await db.siteState.put({ siteId, key, value, updatedAt: new Date().toISOString() } as SiteStateRow);
}
export async function deleteSiteState(siteId: string, key: SiteStateKey) {
  await db.siteState.delete([siteId, key]);
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch {
    /* not supported */
  }
}
