import type { ColumnRecord, ControlPoint, MapMode, MapPoint, Material, NoteKind, NoteRecord, Rig, WaterCut } from '../db/types';
import { findHeader, normalizeHeader, parseCsvRows, parseImportDate, parseImportDateTime } from '../lib/csv';
import { localDay } from '../lib/format';
import { normKey, normName } from '../lib/ids';
import { depthValue, parseNumberLoose } from '../lib/numbers';
import { FUEL_TYPES, noteMatchKey, WX_PRECIP, WX_SKY, WX_VIS_LEVELS, WX_WARNINGS, WX_WIND_LEVELS } from './notes';

/* ---------------- site plan ---------------- */
const ID_KEYS = ['id', 'columnid', 'column', 'name', 'col', 'columnname', 'pileid', 'pile'];
const LAT_KEYS = ['lat', 'latitude', 'y'];
const LNG_KEYS = ['lng', 'lon', 'long', 'longitude', 'x'];
const NORTHING_KEYS = ['northing', 'norths', 'north'];
const EASTING_KEYS = ['easting', 'easts', 'east'];
const ELEV_KEYS = ['elevation', 'elev', 'groundelevation', 'padelevation', 'reducedlevel', 'rl'];
const DEPTH_KEYS = ['depth', 'columndepth', 'designdepth'];
const TARGET_KEYS = ['target', 'targetdepth'];
const GROUP_KEYS = ['group', 'groupname', 'productiongroup'];
const TYPE_KEYS = ['type', 'pointtype', 'role', 'control'];
const PHASE_KEYS = ['phase', 'phasename', 'constructionphase', 'stage'];
/** Type values that mark a reference-only control point (not one of the site's points). */
const isRefType = (v: string) => /^(ref|reference|refonly|referenceonly|control|controlonly|corner|cp)$/.test(normalizeHeader(v));

export interface ParsedPlan {
  mode: MapMode;
  points: MapPoint[];
  /** Rows with an ID but both coordinates blank. */
  unplaced: MapPoint[];
  /** null when the CSV has no Group column. */
  groups: { name: string; itemIds: string[] }[] | null;
  /** null when the CSV has no Phase column. */
  phases: { name: string; itemIds: string[] }[] | null;
  /** Survey CSVs with Lat/Lng too: rows that have both, for the street-map overlay. */
  control: ControlPoint[];
}

/**
 * GPS (Lat/Lng) or survey (Northing/Easting) points. When a CSV has both, it's a survey plan and
 * the rows with both filled in are control points for the street-map overlay (Type = ref marks a
 * reference-only point that isn't one of the site's points).
 * Survey coordinates have no datum, so they are drawn on a scaled local plot.
 * Map CSV depths are always metres.
 */
export function parseSitePlanCsv(text: string): ParsedPlan {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one data row.');
  const headers = rows[0];
  const idIdx = findHeader(headers, ID_KEYS);
  if (idIdx === -1) throw new Error('Could not find an ID column in the header row.');
  const latIdx = findHeader(headers, LAT_KEYS);
  const lngIdx = findHeader(headers, LNG_KEYS);
  const northIdx = findHeader(headers, NORTHING_KEYS);
  const eastIdx = findHeader(headers, EASTING_KEYS);
  const elevIdx = findHeader(headers, ELEV_KEYS);
  const targetIdx = findHeader(headers, TARGET_KEYS);
  const depthIdx = findHeader(headers, DEPTH_KEYS, targetIdx === -1 ? [] : [targetIdx]);
  const groupIdx = findHeader(headers, GROUP_KEYS);
  const phaseIdx = findHeader(headers, PHASE_KEYS);
  const typeIdx = findHeader(headers, TYPE_KEYS);

  let mode: MapMode | null = null;
  const hasGps = latIdx !== -1 && lngIdx !== -1, hasGrid = northIdx !== -1 && eastIdx !== -1;
  if (hasGrid) mode = 'survey';
  else if (hasGps) mode = 'gps';
  if (!mode) throw new Error('Could not find Lat/Lng or Northing/Easting columns in the header row.');

  const points: MapPoint[] = [];
  const unplaced: MapPoint[] = [];
  const control: ControlPoint[] = [];
  const byGroup = new Map<string, { name: string; itemIds: string[] }>();
  const byPhase = new Map<string, { name: string; itemIds: string[] }>();
  const phased = new Set<string>();
  const grouped = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const itemId = (row[idIdx] || '').trim();
    if (!itemId) continue;
    const base = {
      itemId,
      elevation: elevIdx === -1 ? null : parseNumberLoose(row[elevIdx]),
      depth: depthIdx === -1 ? null : depthValue(row[depthIdx]),
      target: targetIdx === -1 ? null : depthValue(row[targetIdx]),
    };
    if (mode === 'survey' && hasGps) {
      const north = parseFloat(row[northIdx]), east = parseFloat(row[eastIdx]);
      const lat = parseFloat(row[latIdx]), lng = parseFloat(row[lngIdx]);
      const ref = typeIdx !== -1 && isRefType(row[typeIdx] || '');
      if ([north, east, lat, lng].every(Number.isFinite) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        control.push({ id: itemId, x: east, y: north, lat, lng, ref });
      }
      if (ref) continue; // reference only: not drawn as a site point
    }
    const aText = (row[mode === 'gps' ? latIdx : northIdx] || '').trim();
    const bText = (row[mode === 'gps' ? lngIdx : eastIdx] || '').trim();
    if (!aText && !bText) {
      unplaced.push({ ...base, manual: true });
    } else if (mode === 'gps') {
      const lat = parseFloat(row[latIdx]);
      const lng = parseFloat(row[lngIdx]);
      if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
      points.push({ ...base, lat, lng });
    } else {
      const north = parseFloat(row[northIdx]);
      const east = parseFloat(row[eastIdx]);
      if (isNaN(north) || isNaN(east)) continue;
      points.push({ ...base, x: east, y: north });
    }
    const phaseName = phaseIdx === -1 ? '' : (row[phaseIdx] || '').trim();
    if (phaseName && !phased.has(normKey(itemId))) {
      phased.add(normKey(itemId));
      const pk = phaseName.toLowerCase();
      if (!byPhase.has(pk)) byPhase.set(pk, { name: phaseName, itemIds: [] });
      byPhase.get(pk)!.itemIds.push(itemId);
    }
    if (groupIdx === -1) continue;
    const groupName = (row[groupIdx] || '').trim();
    if (!groupName || grouped.has(normKey(itemId))) continue;
    grouped.add(normKey(itemId));
    const key = groupName.toLowerCase();
    if (!byGroup.has(key)) byGroup.set(key, { name: groupName, itemIds: [] });
    byGroup.get(key)!.itemIds.push(itemId);
  }
  if (!points.length && !unplaced.length) throw new Error(mode === 'gps' ? 'No valid latitude/longitude rows found.' : 'No valid northing/easting rows found.');
  return { mode, points, unplaced, groups: groupIdx === -1 ? null : [...byGroup.values()], phases: phaseIdx === -1 ? null : [...byPhase.values()], control };
}

/* ---------------- completed columns ---------------- */
export interface ColumnImportPlan {
  records: Omit<ColumnRecord, 'id' | 'siteId'>[];
  duplicates: number;
  operators: string[];
}

export function planColumnImport(text: string, existing: ColumnRecord[], rigs: Rig[]): ColumnImportPlan {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one completed column.');
  const h = rows[0];
  const idx = {
    id: findHeader(h, ['columnid', 'itemid', 'column', 'pileid', 'pile', 'id']),
    date: findHeader(h, ['recorddate', 'installationdate', 'date']),
    depth: findHeader(h, ['columndepth', 'depth']),
    strokes: findHeader(h, ['strokesbuckets', 'strokes', 'stroke']),
    buckets: findHeader(h, ['buckets', 'bucket']),
    elevation: findHeader(h, ['workingpadelevation', 'padelevation', 'elevation', 'elev']),
    operator: findHeader(h, ['operator', 'installer']),
    start: findHeader(h, ['installationstart', 'installstart', 'pourstart', 'drillstart']),
    end: findHeader(h, ['installationend', 'installend', 'pourstop', 'pourend', 'drillend']),
    waterCut: findHeader(h, ['watercutstatus', 'watercut']),
    notes: findHeader(h, ['notes', 'note', 'comments', 'comment']),
  };
  if (idx.id === -1) throw new Error('Could not find a Column ID header.');
  const rigIdx = h.findIndex((x) => normalizeHeader(x) === 'rig');
  const cell = (row: string[], i: number) => (i >= 0 ? (row[i] || '').trim() : '');

  const existingIds = new Set(existing.map((e) => normKey(e.itemId)));
  const seen = new Set<string>();
  let duplicates = 0;
  const records: ColumnImportPlan['records'] = [];
  const operators: string[] = [];
  const importedAt = new Date().toISOString();

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const itemId = cell(row, idx.id);
    if (!itemId) continue;
    const k = normKey(itemId);
    if (existingIds.has(k) || seen.has(k)) { duplicates++; continue; }
    seen.add(k);
    const dateValue = cell(row, idx.date);
    const baseDate = parseImportDate(dateValue);
    const start = idx.start >= 0 ? parseImportDateTime(dateValue, row[idx.start]) : null;
    let end = idx.end >= 0 ? parseImportDateTime(dateValue, row[idx.end]) : null;
    if (start && end && end < start) end = new Date(end.getTime() + 24 * 3600 * 1000);
    const createdAt = (start || baseDate).toISOString();
    const strokesText = cell(row, idx.strokes);
    const bucketsText = idx.buckets >= 0 && idx.buckets !== idx.strokes ? cell(row, idx.buckets) : '';
    const countText = strokesText !== '' ? strokesText : bucketsText;
    const strokes = countText !== '' && !isNaN(parseInt(countText, 10)) ? parseInt(countText, 10) : null;

    let waterCut: WaterCut | null = null;
    const cutText = cell(row, idx.waterCut).toLowerCase();
    if (['completed', 'confirmed', 'failed', 'n/a', 'na'].includes(cutText)) {
      waterCut = {
        status: cutText === 'failed' ? 'failed' : cutText === 'n/a' || cutText === 'na' ? 'na' : 'completed',
        notes: 'Imported from completed-column CSV',
        at: createdAt,
      };
    }
    const rec: ColumnImportPlan['records'][number] = {
      itemId,
      depth: cell(row, idx.depth),
      strokes,
      elevation: cell(row, idx.elevation),
      operator: cell(row, idx.operator),
      notes: cell(row, idx.notes),
      installationStart: start ? start.toISOString() : null,
      installationEnd: end ? end.toISOString() : null,
      durationMs: start && end ? end.getTime() - start.getTime() : null,
      recordDate: createdAt,
      createdAt,
      updatedAt: importedAt,
      importedAt,
      waterCut,
      photoIds: [],
    };
    const rigName = rigIdx >= 0 ? cell(row, rigIdx) : '';
    if (rigName) {
      const rig = rigs.find((x) => x.name.toLowerCase() === rigName.toLowerCase());
      if (rig) { rec.rigId = rig.id; rec.rigName = rig.name; } else rec.rigName = rigName;
    }
    records.push(rec);
    if (rec.operator) operators.push(rec.operator);
  }
  if (!records.length) throw new Error(duplicates ? 'Every Column ID in this CSV already exists.' : 'No completed columns were found.');
  return { records, duplicates, operators };
}

/* ---------------- notes ---------------- */
export interface NoteImportPlan {
  notes: Omit<NoteRecord, 'id' | 'siteId'>[];
  skipped: string;
}

export function planNotesImport(text: string, existing: NoteRecord[], onlyDay: string | null): NoteImportPlan {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one note.');
  const h = rows[0];
  const fuelTypeIdx = findHeader(h, ['fueltype']);
  const idx = {
    date: findHeader(h, ['date']),
    time: findHeader(h, ['time']),
    type: findHeader(h, ['type', 'kind']),
    litres: findHeader(h, ['litres', 'liters']),
    fuelType: fuelTypeIdx,
    equipment: findHeader(h, ['equipment', 'unitnumber']),
    material: findHeader(h, ['material']),
    quantity: findHeader(h, ['quantity', 'qty']),
    unit: findHeader(h, ['unit'], fuelTypeIdx === -1 ? [] : [fuelTypeIdx]),
    note: findHeader(h, ['note', 'notes', 'comment', 'comments']),
    pinned: findHeader(h, ['ondashboard', 'dashboard', 'pinned']),
    high: findHeader(h, ['highc', 'high', 'temphigh', 'hightemp']),
    low: findHeader(h, ['lowc', 'low', 'templow', 'lowtemp']),
    sky: findHeader(h, ['sky', 'skycondition']),
    wind: findHeader(h, ['wind', 'windkmh']),
    precip: findHeader(h, ['precip', 'precipitation']),
    precipMm: findHeader(h, ['precipmm', 'precipitationmm']),
    vis: findHeader(h, ['visibility', 'vis']),
    warnings: findHeader(h, ['warnings', 'warning']),
  };
  if (idx.date === -1) throw new Error('Could not find a Date header.');
  const cell = (row: string[], i: number) => (i >= 0 ? (row[i] || '').trim() : '');
  const existingKeys = new Set(existing.map(noteMatchKey));
  const notes: NoteImportPlan['notes'] = [];
  let duplicates = 0, invalid = 0, otherDays = 0;
  const importedAt = new Date().toISOString();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const dateText = cell(row, idx.date);
    if (!dateText) { invalid++; continue; }
    const when = parseImportDateTime(dateText, cell(row, idx.time)) || parseImportDate(dateText);
    const t = cell(row, idx.type).toLowerCase();
    const kind: NoteKind = t.startsWith('fuel') ? 'fuel' : t.startsWith('mat') ? 'material' : t.startsWith('weather') ? 'weather' : 'note';
    const note: NoteImportPlan['notes'][number] = {
      kind, text: cell(row, idx.note), createdAt: when.toISOString(), updatedAt: importedAt, importedAt,
      pinned: /^(yes|y|true|1)$/i.test(cell(row, idx.pinned)), photoIds: [],
    };
    if (kind === 'fuel') {
      const litres = parseFloat(cell(row, idx.litres));
      if (!Number.isFinite(litres) || litres <= 0) { invalid++; continue; }
      const ft = cell(row, idx.fuelType);
      Object.assign(note, { litres, fuelType: FUEL_TYPES.find((x) => x.toLowerCase() === ft.toLowerCase()) || ft || 'Diesel', equipment: cell(row, idx.equipment) });
    } else if (kind === 'material') {
      const quantity = parseFloat(cell(row, idx.quantity));
      const material = cell(row, idx.material);
      if (!material || !Number.isFinite(quantity) || quantity <= 0) { invalid++; continue; }
      Object.assign(note, { material, quantity, unit: cell(row, idx.unit) || 't' });
    } else if (kind === 'weather') {
      const num = (i: number) => { const v = parseFloat(cell(row, i)); return Number.isFinite(v) ? v : null; };
      const pick = (list: string[], v: string) => list.find((x) => x.toLowerCase() === v.toLowerCase());
      const windText = cell(row, idx.wind), visText = cell(row, idx.vis), precipText = cell(row, idx.precip);
      const warn = cell(row, idx.warnings);
      Object.assign(note, {
        tempHigh: num(idx.high), tempLow: num(idx.low),
        sky: pick(WX_SKY, cell(row, idx.sky)) || cell(row, idx.sky),
        wind: pick(WX_WIND_LEVELS, windText) || (Number.isFinite(parseFloat(windText)) ? String(parseFloat(windText)) : 'N/A'),
        precip: pick(WX_PRECIP, precipText) || 'None',
        precipMm: num(idx.precipMm),
        visibility: pick(WX_VIS_LEVELS, visText) || (Number.isFinite(parseFloat(visText)) ? String(parseFloat(visText)) : ''),
        warnings: !warn || /^none$/i.test(warn) ? [] : warn.split(/\s*[,;]\s*/).map((w) => pick(WX_WARNINGS, w) || w).filter(Boolean),
      });
    } else if (!note.text) { invalid++; continue; }
    if (onlyDay && localDay(note.createdAt) !== onlyDay) { otherDays++; continue; }
    const k = noteMatchKey(note);
    if (existingKeys.has(k)) { duplicates++; continue; }
    existingKeys.add(k);
    notes.push(note);
  }
  const skipped = [
    duplicates ? `${duplicates} already in the log` : '',
    invalid ? `${invalid} incomplete` : '',
    otherDays ? `${otherDays} from other days` : '',
  ].filter(Boolean).join(', ');
  if (!notes.length) throw new Error(`No new notes to import${skipped ? ` (skipped: ${skipped})` : ''}.`);
  return { notes, skipped };
}

/* ---------------- master lists ---------------- */
export function parseOperatorsCsv(text: string): string[] {
  const rows = parseCsvRows(text);
  if (!rows.length) throw new Error('CSV is empty.');
  const first = rows[0].map(normalizeHeader);
  const start = first.some((h) => ['operator', 'operators', 'name', 'names'].includes(h)) ? 1 : 0;
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = start; i < rows.length; i++) {
    const name = normName(rows[i][0]);
    if (!name || seen.has(normKey(name))) continue;
    seen.add(normKey(name));
    out.push(name);
  }
  if (!out.length) throw new Error('No operator names were found.');
  return out;
}

export function parseMaterialsCsv(text: string): Material[] {
  const rows = parseCsvRows(text);
  if (!rows.length) throw new Error('CSV is empty.');
  const first = rows[0].map(normalizeHeader);
  const start = first.some((h) => ['material', 'materials', 'name', 'type'].includes(h)) ? 1 : 0;
  const seen = new Set<string>();
  const out: Material[] = [];
  for (let i = start; i < rows.length; i++) {
    const name = normName(rows[i][0]);
    const unit = (rows[i][1] || 't').trim() || 't';
    if (!name || seen.has(normKey(name))) continue;
    seen.add(normKey(name));
    out.push({ name, unit });
  }
  if (!out.length) throw new Error('No material names were found.');
  return out;
}

/* ---------------- trucks ---------------- */
export interface TruckImportPlan {
  trucks: Omit<import('../db/types').TruckRecord, 'id' | 'siteId'>[];
  duplicates: number;
  invalid: number;
}

/** Key used to spot a truck that is already logged: ID + arrival to the minute. */
export const truckMatchKey = (truckId: string, arrival: string | null) =>
  `${normKey(truckId)}|${arrival ? new Date(arrival).toISOString().slice(0, 16) : ''}`;

function parseSize(sizeText: string, unitText: string) {
  const size = parseNumberLoose(sizeText);
  // Unit from the unit column, else whatever follows the number ("10 m³", "30 t").
  const word = (unitText || sizeText.replace(/[-\d.,]/g, '')).trim().toLowerCase().split(/[\s(]/)[0];
  const unit: 'm3' | 't' = /^(t|tonnes?|tons?)$/.test(word) ? 't' : 'm3';
  return { size: size === null ? null : Math.abs(size), unit };
}

/**
 * Rows from a CSV or Excel sheet (title and disclaimer rows above the header are fine).
 * Times can be clock times with a Date column, or full date-times.
 */
export function planTruckImport(rows: string[][], existing: { truckId: string; arrival: string | null }[]): TruckImportPlan {
  const headerAt = rows.findIndex((r) => r.some((c) => ['truckid', 'truck', 'truckidcompany'].includes(normalizeHeader(c))));
  if (headerAt === -1) throw new Error('Could not find a Truck ID header.');
  const h = rows[headerAt];
  const idx = {
    id: findHeader(h, ['truckid', 'truckidcompany', 'truck']),
    date: findHeader(h, ['date']),
    size: findHeader(h, ['size', 'trucksize', 'volume', 'load']),
    unit: findHeader(h, ['sizeunit', 'unit']),
    arrival: findHeader(h, ['arrival', 'arrived', 'arrive']),
    departure: findHeader(h, ['departure', 'departed', 'depart']),
    pumpStart: findHeader(h, ['pumpstart', 'startpumping']),
    pumpEnd: findHeader(h, ['pumpend', 'stoppumping', 'pumpstop']),
    strokes: findHeader(h, ['strokes', 'stroke']),
    notes: findHeader(h, ['notes', 'note', 'comments', 'comment']),
  };
  const cell = (row: string[], i: number) => (i >= 0 ? String(row[i] ?? '').trim() : '');
  const have = new Set(existing.map((t) => truckMatchKey(t.truckId, t.arrival)));
  const now = new Date().toISOString();
  const trucks: TruckImportPlan['trucks'] = [];
  let duplicates = 0, invalid = 0;
  for (let r = headerAt + 1; r < rows.length; r++) {
    const row = rows[r];
    const truckId = cell(row, idx.id);
    if (!truckId) continue;
    const dateText = cell(row, idx.date);
    const when = (i: number) => {
      const t = cell(row, i);
      if (!t) return null;
      const d = parseImportDateTime(dateText, t);
      return d ? d.toISOString() : null;
    };
    const arrival = when(idx.arrival);
    if (!arrival) { invalid++; continue; }
    const fixAfter = (iso: string | null, base: string | null) =>
      iso && base && new Date(iso) < new Date(base) ? new Date(new Date(iso).getTime() + 24 * 3600 * 1000).toISOString() : iso;
    const departure = fixAfter(when(idx.departure), arrival);
    const pumpStart = fixAfter(when(idx.pumpStart), arrival);
    const pumpEnd = fixAfter(when(idx.pumpEnd), pumpStart || arrival);
    const k = truckMatchKey(truckId, arrival);
    if (have.has(k)) { duplicates++; continue; }
    have.add(k);
    const { size, unit } = parseSize(cell(row, idx.size), cell(row, idx.unit));
    const strokes = parseInt(cell(row, idx.strokes), 10);
    trucks.push({
      truckId, arrival, departure, pumpStart, pumpEnd,
      strokes: Number.isFinite(strokes) ? strokes : null, size, sizeUnit: unit, notes: cell(row, idx.notes),
      recordDate: arrival, createdAt: arrival, updatedAt: now,
    });
  }
  if (!trucks.length) throw new Error(duplicates ? 'Every truck in this file is already in the log.' : 'No trucks with an ID and arrival time were found.');
  return { trucks, duplicates, invalid };
}
