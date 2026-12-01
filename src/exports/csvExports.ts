import { zipSync, strToU8, type Zippable } from 'fflate';
import type { DayKey } from '../db/types';
import { waterCutLabel } from '../domain/columns';
import { truckSizeLabel, TRUCK_SIZE_UNITS, spanMs } from '../domain/trucks';
import { toCsv, withDisclaimer } from '../lib/csv';
import { fileStamp, fmtClock, fmtDate, fmtElapsed, localDay, pad } from '../lib/format';
import { saveFile } from '../platform/files';
import { toast, withBusy } from '../state/ui';
import { blobBytes, columnHeader, columnRow, filterDay, NOTE_HEADER, noteRow, photosFor, siteLabel, type ExportData } from './common';

const csvOut = (rows: unknown[][]) => withDisclaimer(toCsv(rows));

export async function columnsCsv(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.columns, day, (e) => e.recordDate || e.createdAt);
  if (!items.length) { toast(`No ${d.nouns.toLowerCase()} for that export range`); return; }
  await saveFile(`production-log-${fileStamp(siteLabel(d), day)}.csv`, csvOut([columnHeader(d), ...items.map((e) => columnRow(d, e))]), 'text/csv');
}

export const TRUCK_HEADER = ['Date', 'Truck ID', 'Size', 'Size Unit', 'Arrival', 'Departure', 'Time On Site', 'Pump Start', 'Pump End', 'Pump Time', 'Strokes', 'Notes'];
export function truckRow(e: ExportData['trucks'][number]) {
  const site = spanMs(e.arrival, e.departure);
  const pump = spanMs(e.pumpStart, e.pumpEnd);
  return [
    fmtDate(e.createdAt), e.truckId, e.size ?? '', truckSizeLabel(e) ? TRUCK_SIZE_UNITS[e.sizeUnit] || TRUCK_SIZE_UNITS.m3 : '',
    e.arrival ? fmtClock(e.arrival) : '', e.departure ? fmtClock(e.departure) : '', site !== null ? fmtElapsed(site) : '',
    e.pumpStart ? fmtClock(e.pumpStart) : '', e.pumpEnd ? fmtClock(e.pumpEnd) : '', pump !== null ? fmtElapsed(pump) : '',
    e.strokes ?? '', e.notes || '',
  ];
}

export async function trucksCsv(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.trucks, day, (e) => e.arrival || e.recordDate || e.createdAt);
  if (!items.length) { toast('No trucks for that export range'); return; }
  await saveFile(`truck-log-${fileStamp(siteLabel(d), day)}.csv`, csvOut([TRUCK_HEADER, ...items.map(truckRow)]), 'text/csv');
}

export const CUT_HEADER = (noun: string) => ['Date', `${noun} ID`, 'Depth', 'Working Pad Elevation', 'Status', 'Water Cut Notes', 'Recorded Date', 'Recorded Time'];
export function cutRow(c: ExportData['columns'][number]) {
  return [fmtDate(c.createdAt), c.itemId, c.depth, c.elevation, waterCutLabel(c.waterCut), c.waterCut?.notes || '', c.waterCut ? fmtDate(c.waterCut.at) : '', c.waterCut ? fmtClock(c.waterCut.at) : ''];
}

export async function cutsCsv(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.columns, day, (e) => e.recordDate || e.createdAt);
  if (!items.length) { toast('No water-cut records for that export range'); return; }
  await saveFile(`water-cut-log-${fileStamp(siteLabel(d), day)}.csv`, csvOut([CUT_HEADER(d.noun), ...items.map(cutRow)]), 'text/csv');
}

/** Notes CSV; when there are photos, a zip with the CSV plus every photo at full size. */
export async function notesCsv(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.notes, day, (n) => n.createdAt);
  if (!items.length) { toast('No notes for that export range'); return; }
  const name = `daily-notes-${fileStamp(siteLabel(d), day)}`;
  const csv = csvOut([NOTE_HEADER, ...items.map(noteRow)]);
  if (!items.some((n) => n.photoIds.length)) { await saveFile(`${name}.csv`, csv, 'text/csv'); return; }
  const zip = await withBusy('Packing photos…', async () => {
    const photos = await photosFor(items);
    const files: Zippable = { [`${name}.csv`]: strToU8(csv) };
    const used = new Set<string>();
    for (const n of items) {
      const t = new Date(n.createdAt);
      for (let i = 0; i < n.photoIds.length; i++) {
        const p = photos.get(n.photoIds[i]);
        if (!p) continue;
        const base = `${localDay(n.createdAt) || 'note'}-${pad(t.getHours())}${pad(t.getMinutes())}-${i + 1}`;
        let file = `photos/${base}.jpg`;
        for (let extra = 2; used.has(file); extra++) file = `photos/${base}-${extra}.jpg`;
        used.add(file);
        files[file] = [await blobBytes(p.full), { level: 0 }];
      }
    }
    return zipSync(files);
  });
  await saveFile(`${name}.zip`, zip, 'application/zip');
}
