import type { ColumnRecord, DayKey, NoteRecord, PhotoRecord } from '../db/types';
import { db } from '../db/db';
import type { SiteData } from '../state/siteData';
import { columnRigLabel, columnsUseRigs, installationDurationMs, waterCutLabel, waterCutResult } from '../domain/columns';
import { NOTE_KINDS, noteSummary, weatherVisLabel, weatherWindLabel } from '../domain/notes';
import type { PointStatus } from '../domain/map';
import { fmtClock, fmtDate, fmtElapsed, localDay } from '../lib/format';
import { normKey } from '../lib/ids';

export type ExportData = SiteData;

export const siteLabel = (d: ExportData) => d.site?.name || 'Site';

export function filterDay<T>(items: T[], day: DayKey | null | undefined, get: (t: T) => string | null | undefined) {
  return day ? items.filter((i) => localDay(get(i)) === day) : items.slice();
}

export function columnHeader(d: ExportData) {
  const rig = columnsUseRigs(d.site, d.columns);
  return ['Date', `${d.noun} ID`, ...(rig ? ['Rig'] : []), 'Depth', 'Strokes/ Buckets', 'Working Pad Elevation', 'Operator', 'Installation Start', 'Installation End', 'Installation Duration', 'Water Cut', 'Notes', 'Photos'];
}
export function columnRow(d: ExportData, e: ColumnRecord) {
  const rig = columnsUseRigs(d.site, d.columns);
  const ms = installationDurationMs(e);
  return [
    fmtDate(e.createdAt), e.itemId, ...(rig ? [columnRigLabel(d.site, e)] : []), e.depth || '', e.strokes ?? '', e.elevation || '', e.operator || '',
    e.installationStart ? fmtClock(e.installationStart) : '', e.installationEnd ? fmtClock(e.installationEnd) : '',
    ms ? fmtElapsed(ms) : '', waterCutLabel(e.waterCut), e.notes || '', (e.photoIds || []).length || '',
  ];
}

/** Everything the Notes tab shows. Weather columns are blank for other note types. */
export const NOTE_HEADER = [
  'Date', 'Time', 'Type', 'Litres', 'Fuel Type', 'Equipment', 'Material', 'Quantity', 'Unit',
  'High °C', 'Low °C', 'Sky', 'Wind', 'Precip', 'Precip mm', 'Visibility', 'Warnings',
  'Note', 'On Dashboard', 'Photos',
];
export function noteRow(n: NoteRecord) {
  const wx = n.kind === 'weather';
  return [
    fmtDate(n.createdAt), fmtClock(n.createdAt), NOTE_KINDS[n.kind] || 'Note',
    n.kind === 'fuel' ? n.litres : '', n.kind === 'fuel' ? n.fuelType || '' : '', n.kind === 'fuel' ? n.equipment || '' : '',
    n.kind === 'material' ? n.material || '' : '', n.kind === 'material' ? n.quantity : '', n.kind === 'material' ? n.unit || '' : '',
    wx && n.tempHigh != null ? n.tempHigh : '', wx && n.tempLow != null ? n.tempLow : '', wx ? n.sky || '' : '',
    wx ? weatherWindLabel(n) : '', wx ? n.precip || 'None' : '', wx && n.precipMm != null ? n.precipMm : '',
    wx ? weatherVisLabel(n) : '', wx ? (n.warnings?.length ? n.warnings.join(', ') : 'None') : '',
    n.text || '', n.pinned ? 'Yes' : '', n.photoIds.length || '',
  ];
}
export const noteDetails = (n: NoteRecord) => noteSummary(n) || '—';

/** A heading plus the photos under it, for PDF and Excel photo sections. */
export interface PhotoGroup { label: string; photoIds: string[] }
export const noteGroups = (notes: NoteRecord[]): PhotoGroup[] => notes.filter((n) => n.photoIds.length).map((n) => ({
  label: `${NOTE_KINDS[n.kind] || 'Note'}  ${fmtDate(n.createdAt)} ${fmtClock(n.createdAt)}${n.text ? ' — ' + n.text : ''}`, photoIds: n.photoIds,
}));
export const columnGroups = (cols: ColumnRecord[], noun: string): PhotoGroup[] => cols.filter((c) => (c.photoIds || []).length).map((c) => ({
  label: `${noun} ${c.itemId}  ${fmtDate(c.installationStart || c.createdAt)}${c.depth ? ' — depth ' + c.depth : ''}${c.notes ? ' — ' + c.notes : ''}`, photoIds: c.photoIds,
}));

export async function photosFor(items: { photoIds?: string[] }[]): Promise<Map<string, PhotoRecord>> {
  const ids = items.flatMap((n) => n.photoIds || []);
  const list = await db.photos.bulkGet(ids);
  return new Map(list.filter((p): p is PhotoRecord => !!p).map((p) => [p.id, p]));
}

export const blobBytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

/** Status of a point for an export limited to one day (records from that day only). */
export function statusForDay(d: ExportData, itemId: string, day: DayKey | null): PointStatus {
  if (!day) return d.model.status(itemId);
  const match = d.columns.find((c) => normKey(c.itemId) === normKey(itemId) && localDay(c.recordDate || c.createdAt) === day);
  if (!match) return 'none';
  if (match.waterCut && localDay(match.waterCut.at) === day) {
    const r = waterCutResult(match.waterCut);
    return r === 'failed' ? 'failed' : r === 'na' ? 'na' : 'confirmed';
  }
  return 'poured';
}
