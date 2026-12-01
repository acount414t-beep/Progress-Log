import type { ColumnRecord, DayKey, Site, WaterCut, WaterCutStatus } from '../db/types';
import { localDay } from '../lib/format';
import { depthValue } from '../lib/numbers';
import { normKey } from '../lib/ids';

export function installationDurationMs(e: Pick<ColumnRecord, 'installationStart' | 'installationEnd' | 'durationMs'>): number | null {
  if (e.installationStart && e.installationEnd) {
    const ms = new Date(e.installationEnd).getTime() - new Date(e.installationStart).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return e.durationMs || null;
}

/** Day a column counts toward: installation start, else its record date. */
export function columnWorkDay(e: ColumnRecord): DayKey {
  return localDay(e.installationStart || e.recordDate || e.createdAt);
}

export function columnCompletedTime(e: ColumnRecord) {
  const t = new Date(e.installationEnd || e.installationStart || e.recordDate || e.createdAt).getTime();
  return isNaN(t) ? 0 : t;
}

export type WaterCutResult = WaterCutStatus | 'pending';
export function waterCutResult(cut: WaterCut | null | undefined): WaterCutResult {
  return cut ? cut.status : 'pending';
}
export function waterCutLabel(cut: WaterCut | null | undefined) {
  const r = waterCutResult(cut);
  return r === 'failed' ? 'Failed' : r === 'na' ? 'N/A' : r === 'completed' ? 'Completed' : 'Not completed';
}
export function waterCutClass(cut: WaterCut | null | undefined) {
  const r = waterCutResult(cut);
  return r === 'completed' ? 'status-on' : r === 'failed' ? 'status-failed' : r === 'na' ? 'status-na' : 'status-off';
}

/** Current rig name (so renames show everywhere); removed rigs keep the name saved on the column. */
export function columnRigLabel(site: Site | null | undefined, e: Pick<ColumnRecord, 'rigId' | 'rigName'> | null | undefined) {
  if (!e || (!e.rigId && !e.rigName)) return '';
  const rig = e.rigId && site ? site.rigs.find((r) => r.id === e.rigId) : null;
  return (rig && rig.name) || e.rigName || '';
}

export function siteRigs(site: Site | null | undefined) {
  return site && site.multiRig ? site.rigs : [];
}

/** Current rigs first, then rig names found only on saved columns. */
export function rigLabels(site: Site | null | undefined, columns: ColumnRecord[]) {
  const labels = siteRigs(site).map((r) => r.name);
  const extra = new Set<string>();
  columns.forEach((e) => {
    const label = columnRigLabel(site, e);
    if (label && !labels.includes(label)) extra.add(label);
  });
  return [...labels, ...[...extra].sort(naturalCollator.compare)];
}

export function columnsUseRigs(site: Site | null | undefined, columns: ColumnRecord[]) {
  return siteRigs(site).length > 0 || columns.some((e) => columnRigLabel(site, e));
}

export const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const alphaCollator = new Intl.Collator(undefined, { numeric: false, sensitivity: 'base' });

export const COLUMN_SORTS = ['date-desc', 'date-asc', 'id-asc', 'id-desc', 'id-alpha', 'depth-desc', 'depth-asc'] as const;
export type ColumnSort = (typeof COLUMN_SORTS)[number];

function compareNullable(a: number | null, b: number | null, dir: number) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

export function sortColumns(items: ColumnRecord[], sort: ColumnSort) {
  const list = [...items];
  const byDate = (a: ColumnRecord, b: ColumnRecord) => columnCompletedTime(b) - columnCompletedTime(a);
  const id = (e: ColumnRecord) => (e.itemId || '').trim();
  switch (sort) {
    case 'date-asc': return list.sort((a, b) => -byDate(a, b));
    case 'id-asc': return list.sort((a, b) => naturalCollator.compare(id(a), id(b)) || byDate(a, b));
    case 'id-desc': return list.sort((a, b) => naturalCollator.compare(id(b), id(a)) || byDate(a, b));
    case 'id-alpha': return list.sort((a, b) => alphaCollator.compare(id(a), id(b)) || byDate(a, b));
    case 'depth-desc':
    case 'depth-asc': {
      const dir = sort === 'depth-desc' ? -1 : 1;
      return list.sort((a, b) => compareNullable(depthValue(a.depth), depthValue(b.depth), dir) || byDate(a, b));
    }
    default: return list.sort(byDate);
  }
}

/** First record per item ID (newest first input → newest wins), optionally only up to a day. */
export function uniqueCompleted(columns: ColumnRecord[], asOf?: DayKey) {
  const seen = new Map<string, ColumnRecord>();
  newestFirst(columns).forEach((e) => {
    if (asOf && columnWorkDay(e) > asOf) return;
    const id = normKey(e.itemId);
    if (id && !seen.has(id)) seen.set(id, e);
  });
  return [...seen.values()];
}

export function newestFirst<T extends { createdAt: string }>(items: T[]) {
  return [...items].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** Latest column per item ID, for map lookups. */
export function columnsById(columns: ColumnRecord[]) {
  const map = new Map<string, ColumnRecord>();
  newestFirst(columns).forEach((c) => {
    const k = normKey(c.itemId);
    if (k && !map.has(k)) map.set(k, c);
  });
  return map;
}

/** Tally marks shown under strokes (up to 40). */
export function tallyGroups(n: number | null | undefined): number[] {
  if (!n || n <= 0 || n > 40) return [];
  const groups: number[] = [];
  let left = n;
  while (left > 0) {
    groups.push(Math.min(5, left));
    left -= 5;
  }
  return groups;
}
