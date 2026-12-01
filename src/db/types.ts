// Progress Logs data model. Every record has an id, the site it belongs to,
// and createdAt/updatedAt so a sync service could be added later without
// reshaping the data.

export type ISO = string; // ISO-8601 timestamp
export type DayKey = string; // local calendar day, YYYY-MM-DD

export interface Rig {
  id: string;
  name: string;
}

export interface SiteTotals {
  metres?: string;
  columns?: string;
  slts?: string;
  cpts?: string;
  strokes?: string;
}

export interface Site {
  id: string;
  name: string;
  createdAt: ISO;
  updatedAt: ISO;
  totals: SiteTotals;
  multiRig: boolean;
  rigs: Rig[];
  /** What a work item is called on this site ("Column" by default). */
  itemNoun?: string;
}

export type WaterCutStatus = 'completed' | 'failed' | 'na';

export interface WaterCut {
  status: WaterCutStatus;
  notes: string;
  at: ISO;
}

/** One installed work item (a column by default). */
export interface ColumnRecord {
  id: string;
  siteId: string;
  /** The ID written on the drawings, e.g. "C-14". */
  itemId: string;
  depth: string;
  strokes: number | null;
  elevation: string;
  operator: string;
  notes: string;
  installationStart: ISO | null;
  installationEnd: ISO | null;
  /** Kept when only a duration is known (older imports). */
  durationMs: number | null;
  recordDate: ISO;
  createdAt: ISO;
  updatedAt: ISO;
  editedAt?: ISO;
  importedAt?: ISO;
  rigId?: string;
  rigName?: string;
  waterCut: WaterCut | null;
  /** Photos taken with this record (added in database version 2). */
  photoIds: string[];
  /** Logged with "Log Multiple" (date/rig/operator only). Not shown; keeps it out of the order-of-production arrows until it has a start time. */
  quick?: true;
}

export type TruckSizeUnit = 'm3' | 't';

export interface TruckRecord {
  id: string;
  siteId: string;
  truckId: string;
  arrival: ISO | null;
  departure: ISO | null;
  pumpStart: ISO | null;
  pumpEnd: ISO | null;
  strokes: number | null;
  size: number | null;
  sizeUnit: TruckSizeUnit;
  notes: string;
  recordDate: ISO;
  createdAt: ISO;
  updatedAt: ISO;
  editedAt?: ISO;
}

export type NoteKind = 'note' | 'fuel' | 'material' | 'weather';

export interface NoteRecord {
  id: string;
  siteId: string;
  kind: NoteKind;
  text: string;
  pinned: boolean;
  createdAt: ISO;
  updatedAt: ISO;
  editedAt?: ISO;
  importedAt?: ISO;
  photoIds: string[];
  // fuel
  litres?: number;
  fuelType?: string;
  equipment?: string;
  // material
  material?: string;
  quantity?: number;
  unit?: string;
  // weather
  tempHigh?: number | null;
  tempLow?: number | null;
  sky?: string;
  wind?: string;
  windDir?: string;
  precip?: string;
  precipMm?: number | null;
  visibility?: string;
  warnings?: string[];
}

export interface PhotoRecord {
  id: string;
  siteId: string;
  noteId: string | null;
  /** Set when the photo belongs to a logged column instead of a note. */
  columnId?: string | null;
  /** Up to 3000 px on the long edge — used for backups and Excel. */
  full: Blob;
  /** About 800 px — used on screen and in PDFs. */
  preview: Blob;
  width: number;
  height: number;
  takenAt: ISO;
  stamped: boolean;
  name: string;
}

export type MapMode = 'gps' | 'survey';

export interface MapPoint {
  itemId: string;
  lat?: number;
  lng?: number;
  /** Survey easting. */
  x?: number;
  /** Survey northing. */
  y?: number;
  elevation: number | null;
  depth: number | null;
  target: number | null;
  /** Added by hand (only these can be edited or deleted). */
  manual?: boolean;
}

export interface SitePlan {
  mode: MapMode;
  points: MapPoint[];
  /** Hand-added points with no coordinates yet. */
  unplaced: MapPoint[];
  /**
   * Survey sites only: rows that also have Lat/Lng, used to lay the grid over the street map.
   * `ref` = a reference point only (e.g. a property corner), not one of the site's points.
   */
  control?: ControlPoint[];
}

export interface ControlPoint {
  id: string;
  /** Easting. */
  x: number;
  /** Northing. */
  y: number;
  lat: number;
  lng: number;
  ref: boolean;
}

export interface MapGroup {
  id: string;
  name: string;
  itemIds: string[];
  createdAt: ISO;
  /** 'phase' = a construction phase that can be shown/hidden on the maps. Absent = standard production group. */
  kind?: 'phase';
}

export interface TestCounts {
  slt: Record<DayKey, number>;
  cpt: Record<DayKey, number>;
}

export interface DashSettings {
  depthUnit: 'm' | 'ft';
  targets: string[];
}

export interface TimerState {
  start: number | null;
  stopAt: number | null;
}

export interface ColumnDraft {
  itemId: string;
  depth: string;
  strokes: string;
  elevation: string;
  operator: string;
  notes: string;
}

/** Per-site values stored by key in the siteState table. */
export interface SiteStateMap {
  sitePlan: SitePlan;
  mapGroups: MapGroup[];
  testCounts: TestCounts;
  dashSettings: DashSettings;
  currentElevation: string;
  weatherSnoozeUntil: number;
  /** Key '' is the single-rig form; otherwise a rig id. */
  timers: Record<string, TimerState>;
  drafts: Record<string, ColumnDraft>;
  /** Trucks on site that are not saved yet. */
  truckDrafts: TruckDraft[];
  /** Rig cards minimised on the Production tab (this device). */
  collapsedRigs: string[];
  /** Survey site with control points: show it on the street map instead of the site plot. */
  geoOverlay: boolean;
  /** Phase group ids switched off on the maps (and map exports). */
  hiddenPhases: string[];
}

export interface TruckDraft {
  localId: string;
  editId?: string;
  truckId: string;
  arrival: ISO | null;
  departure: ISO | null;
  pumpStart: ISO | null;
  pumpEnd: ISO | null;
  strokes: string;
  size: string;
  sizeUnit: TruckSizeUnit;
  notes: string;
}
export type SiteStateKey = keyof SiteStateMap;

export interface SiteStateRow<K extends SiteStateKey = SiteStateKey> {
  siteId: string;
  key: K;
  value: SiteStateMap[K];
  updatedAt: ISO;
}

export interface Material {
  name: string;
  unit: string;
}

export interface MetaMap {
  activeSiteId: string | null;
  operators: string[];
  materials: Material[];
  compactView: boolean;
  columnSort: string;
  lastBackupAt: ISO | null;
  welcomeDismissed: boolean;
  /** Remind after this many days without a full backup; 0 = off. */
  backupReminderDays: number;
  backupReminderSnoozeUntil: number;
  /** Windows only: folder for automatic daily backups ('' = off). */
  autoBackupFolder: string;
  lastAutoBackupAt: ISO | null;
  /** Android: display name of the picked backup folder (autoBackupFolder holds its content URI). */
  autoBackupLabel: string;
  /** Last automatic backup problem, shown until the next one succeeds. */
  autoBackupError: { msg: string; at: ISO } | null;
  schemaNote: string;
}
export type MetaKey = keyof MetaMap;

/** A cached map tile (key "z/x/y"). */
