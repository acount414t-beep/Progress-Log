import type { ColumnRecord, Material, NoteRecord, PhotoRecord, Site, SiteStateRow, TruckRecord } from '../../db/types';

/** Everything in one backup, whatever file it came from. */
export interface BackupBundle {
  source: 'progress-logs' | 'column-log';
  kind: 'all' | 'site';
  exportedAt?: string;
  activeSiteId: string | null;
  sites: Site[];
  columns: ColumnRecord[];
  trucks: TruckRecord[];
  notes: NoteRecord[];
  photos: PhotoRecord[];
  siteState: SiteStateRow[];
  operators: string[];
  materials: Material[];
  columnSort?: string;
}

export const BACKUP_APP = 'progress-logs';
export const BACKUP_FORMAT = 1;
export const MANIFEST_NAME = 'progress-logs-backup.json';

export function bundleForSite(b: BackupBundle, siteId: string): BackupBundle {
  return {
    ...b,
    kind: 'site',
    activeSiteId: siteId,
    sites: b.sites.filter((s) => s.id === siteId),
    columns: b.columns.filter((r) => r.siteId === siteId),
    trucks: b.trucks.filter((r) => r.siteId === siteId),
    notes: b.notes.filter((r) => r.siteId === siteId),
    photos: b.photos.filter((r) => r.siteId === siteId),
    siteState: b.siteState.filter((r) => r.siteId === siteId),
  };
}
