// Reads data from Column Log (the previous app): its JSON backups, and on
// Windows its column-log.json data file. Nothing here writes to Column Log.
import type {
  ColumnDraft, ColumnRecord, MapGroup, MapPoint, Material, NoteKind, NoteRecord, PhotoRecord, Site, SitePlan,
  SiteStateRow, TimerState, TruckRecord, WaterCut,
} from '../../db/types';
import { dataUrlToBlob } from '../../lib/photos';
import type { BackupBundle } from './bundle';

type Raw = Record<string, unknown>;
const str = (v: unknown) => (v == null ? '' : String(v));
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const parse = (v: unknown): Raw | null => {
  if (typeof v !== 'string') return v && typeof v === 'object' ? (v as Raw) : null;
  try { return JSON.parse(v) as Raw; } catch { return null; }
};

/** Stable new ids derived from the old keys, so importing twice is recognisable. */
const idFrom = (prefix: string, oldKey: string) => `${prefix}_cl_${oldKey.replace(/[^a-zA-Z0-9]/g, '').slice(-24)}`;

function convertSite(s: Raw): Site {
  const now = new Date().toISOString();
  return {
    id: str(s.id),
    name: str(s.name) || 'Site',
    createdAt: str(s.createdAt) || now,
    updatedAt: now,
    totals: (s.totals as Site['totals']) || {},
    multiRig: !!s.multiRig,
    rigs: Array.isArray(s.rigs) ? (s.rigs as Raw[]).map((r) => ({ id: str(r.id), name: str(r.name) })) : [],
    itemNoun: 'Column',
  };
}

function convertWaterCut(raw: Raw | null): WaterCut | null {
  if (!raw) return null;
  const status = raw.status === 'failed' ? 'failed' : raw.status === 'na' ? 'na' : 'completed';
  return { status, notes: str(raw.notes ?? raw.elevation), at: str(raw.confirmedAt) || new Date().toISOString() };
}

function convertPoint(p: Raw): MapPoint {
  const out: MapPoint = {
    itemId: str(p.columnId ?? p.itemId),
    elevation: numOrNull(p.elevation),
    depth: numOrNull(p.depth),
    target: numOrNull(p.target),
  };
  if (p.manual) out.manual = true;
  if (numOrNull(p.lat) !== null) out.lat = Number(p.lat);
  if (numOrNull(p.lng) !== null) out.lng = Number(p.lng);
  if (numOrNull(p.x) !== null) out.x = Number(p.x);
  if (numOrNull(p.y) !== null) out.y = Number(p.y);
  return out;
}

const timerFrom = (raw: Raw | null): TimerState | null =>
  raw && raw.timerStart ? { start: Number(raw.timerStart), stopAt: raw.timerStopAt ? Number(raw.timerStopAt) : null } : null;
const draftFrom = (raw: Raw | null): ColumnDraft | null =>
  raw ? { itemId: str(raw.columnId), depth: str(raw.depth), strokes: str(raw.strokes), elevation: str(raw.elevation), operator: str(raw.operator), notes: str(raw.notes) } : null;

/**
 * records: Column Log's flat key → JSON-string store (from a backup's
 * `records`, or the whole column-log.json file).
 */
export function convertColumnLogRecords(siteList: Raw[], records: Record<string, unknown>, meta: Record<string, unknown>, activeSiteId: string | null, kind: 'all' | 'site'): BackupBundle {
  const sites = siteList.filter((s) => s && s.id && s.name).map(convertSite);
  const bundle: BackupBundle = {
    source: 'column-log', kind, activeSiteId, sites,
    columns: [], trucks: [], notes: [], photos: [], siteState: [], operators: [], materials: [],
  };
  const now = new Date().toISOString();
  const state = (siteId: string, key: SiteStateRow['key'], value: unknown) =>
    bundle.siteState.push({ siteId, key, value, updatedAt: now } as SiteStateRow);

  for (const site of sites) {
    const prefix = `site:${site.id}:`;
    const local: Record<string, unknown> = {};
    Object.keys(records).forEach((k) => { if (k.startsWith(prefix)) local[k.slice(prefix.length)] = records[k]; });

    const timers: Record<string, TimerState> = {};
    const drafts: Record<string, ColumnDraft> = {};

    for (const [key, value] of Object.entries(local)) {
      const raw = parse(value);
      if (!raw && !key.startsWith('currentElevation')) continue;
      if (key.startsWith('column:')) {
        const r = raw!;
        const start = str(r.drillStart || r.pourStart) || null;
        const end = str(r.drillEnd || r.pourStop) || null;
        const rec: ColumnRecord = {
          id: idFrom('col', key), siteId: site.id,
          itemId: str(r.columnId),
          depth: str(r.depth),
          strokes: numOrNull(r.strokes ?? r.buckets),
          elevation: str(r.elevation),
          operator: str(r.operator),
          notes: str(r.notes),
          installationStart: start,
          installationEnd: end,
          durationMs: numOrNull(r.durationMs),
          recordDate: str(r.recordDate || r.createdAt) || now,
          createdAt: str(r.createdAt) || now,
          updatedAt: str(r.editedAt || r.createdAt) || now,
          waterCut: convertWaterCut(parse(local['watercut:' + key])),
          photoIds: [],
        };
        if (r.editedAt) rec.editedAt = str(r.editedAt);
        if (r.importedAt) rec.importedAt = str(r.importedAt);
        if (r.rigId) rec.rigId = str(r.rigId);
        if (r.rigName) rec.rigName = str(r.rigName);
        bundle.columns.push(rec);
      } else if (key.startsWith('truck:')) {
        const r = raw!;
        const rec: TruckRecord = {
          id: idFrom('trk', key), siteId: site.id,
          truckId: str(r.truckId),
          arrival: str(r.arrival) || null, departure: str(r.departure) || null,
          pumpStart: str(r.pumpStart) || null, pumpEnd: str(r.pumpEnd) || null,
          strokes: numOrNull(r.strokes),
          size: numOrNull(r.size),
          sizeUnit: r.sizeUnit === 't' ? 't' : 'm3',
          notes: str(r.notes),
          recordDate: str(r.recordDate || r.createdAt) || now,
          createdAt: str(r.createdAt) || now,
          updatedAt: str(r.editedAt || r.createdAt) || now,
        };
        if (r.editedAt) rec.editedAt = str(r.editedAt);
        bundle.trucks.push(rec);
      } else if (key.startsWith('note:')) {
        const r = raw!;
        const noteId = idFrom('note', key);
        const kind: NoteKind = (['note', 'fuel', 'material', 'weather'] as NoteKind[]).includes(r.kind as NoteKind) ? (r.kind as NoteKind) : 'note';
        const photoIds: string[] = [];
        (Array.isArray(r.photos) ? (r.photos as Raw[]) : []).forEach((p, i) => {
          const dataUrl = str(p.dataUrl);
          if (!dataUrl.startsWith('data:')) return;
          const blob = dataUrlToBlob(dataUrl);
          const id = `${noteId}_p${i}`;
          photoIds.push(id);
          // Column Log only kept a 1280 px copy, so it doubles as the preview.
          const photo: PhotoRecord = {
            id, siteId: site.id, noteId, full: blob, preview: blob,
            width: numOrNull(p.width) || 1280, height: numOrNull(p.height) || 960,
            takenAt: str(p.takenAt || r.createdAt) || now, stamped: !!p.stamped, name: str(p.name) || 'photo.jpg',
          };
          bundle.photos.push(photo);
        });
        const rec: NoteRecord = {
          id: noteId, siteId: site.id, kind, text: str(r.text), pinned: !!r.pinned,
          createdAt: str(r.createdAt) || now, updatedAt: str(r.editedAt || r.createdAt) || now, photoIds,
        };
        if (r.editedAt) rec.editedAt = str(r.editedAt);
        if (r.importedAt) rec.importedAt = str(r.importedAt);
        if (kind === 'fuel') Object.assign(rec, { litres: numOrNull(r.litres) ?? 0, fuelType: str(r.fuelType) || 'Diesel', equipment: str(r.equipment) });
        if (kind === 'material') Object.assign(rec, { material: str(r.material), quantity: numOrNull(r.quantity) ?? 0, unit: str(r.unit) || 't' });
        if (kind === 'weather') {
          Object.assign(rec, {
            tempHigh: numOrNull(r.tempHigh ?? r.temp), tempLow: numOrNull(r.tempLow), sky: str(r.sky),
            wind: str(r.wind) || 'N/A', windDir: str(r.windDir), precip: str(r.precip) || 'None',
            precipMm: numOrNull(r.precipMm), visibility: str(r.visibility),
            warnings: Array.isArray(r.warnings) ? (r.warnings as unknown[]).map(str) : [],
          });
        }
        bundle.notes.push(rec);
      } else if (key === 'sitePlan') {
        const r = raw!;
        const plan: SitePlan = {
          mode: r.mode === 'survey' ? 'survey' : 'gps',
          points: Array.isArray(r.points) ? (r.points as Raw[]).map(convertPoint) : [],
          unplaced: Array.isArray(r.unplaced) ? (r.unplaced as Raw[]).map(convertPoint) : [],
        };
        state(site.id, 'sitePlan', plan);
      } else if (key === 'mapGroups') {
        const groups: MapGroup[] = (Array.isArray(raw!.groups) ? (raw!.groups as Raw[]) : [])
          .filter((g) => g && g.id && g.name && Array.isArray(g.columnIds))
          .map((g) => ({ id: str(g.id), name: str(g.name), itemIds: (g.columnIds as unknown[]).map(str), createdAt: str(g.createdAt) || now }));
        state(site.id, 'mapGroups', groups);
      } else if (key === 'testCounts') {
        state(site.id, 'testCounts', { slt: (raw!.slt as Record<string, number>) || {}, cpt: (raw!.cpt as Record<string, number>) || {} });
      } else if (key === 'dashboardSettings') {
        const targets = Array.isArray(raw!.targets) ? (raw!.targets as unknown[]).map(str) : [];
        while (targets.length < 3) targets.push('');
        state(site.id, 'dashSettings', { depthUnit: raw!.depthUnit === 'ft' ? 'ft' : 'm', targets: targets.slice(0, 3) });
        // Very old builds kept the planned column total here.
        const legacyTotal = parseInt(str(raw!.total), 10);
        if (legacyTotal > 0 && !(site.totals && site.totals.columns)) site.totals = { ...site.totals, columns: String(legacyTotal) };
      } else if (key === 'currentElevation') {
        state(site.id, 'currentElevation', raw ? str(raw.value) : '');
      } else if (key === 'weatherSnoozeUntil') {
        const until = Number(raw!.until);
        if (Number.isFinite(until)) state(site.id, 'weatherSnoozeUntil', until);
      } else if (key === 'activeTimer') {
        const t = timerFrom(raw); if (t) timers[''] = t;
      } else if (key.startsWith('rigTimer:')) {
        const t = timerFrom(raw); if (t) timers[key.slice('rigTimer:'.length)] = t;
      } else if (key === 'columnDraft') {
        const d = draftFrom(raw); if (d) drafts[''] = d;
      } else if (key.startsWith('rigDraft:')) {
        const d = draftFrom(raw); if (d) drafts[key.slice('rigDraft:'.length)] = d;
      }
    }
    if (Object.keys(timers).length) state(site.id, 'timers', timers);
    if (Object.keys(drafts).length) state(site.id, 'drafts', drafts);
  }

  const opMeta = parse(meta['meta:operators']);
  const ops = opMeta ? (Array.isArray(opMeta.operators) ? opMeta.operators : Array.isArray(opMeta) ? opMeta : []) : [];
  bundle.operators = (ops as unknown[]).map(str).filter(Boolean);
  const matMeta = parse(meta['meta:materials']);
  const mats = matMeta ? (Array.isArray(matMeta.materials) ? matMeta.materials : Array.isArray(matMeta) ? matMeta : []) : [];
  bundle.materials = (mats as unknown[]).map((m): Material => (typeof m === 'string' ? { name: m, unit: 't' } : { name: str((m as Raw).name), unit: str((m as Raw).unit) || 't' })).filter((m) => m.name);
  const sort = meta['meta:columnSort'];
  if (typeof sort === 'string') { try { bundle.columnSort = JSON.parse(sort); } catch { /* ignore */ } }
  return bundle;
}

/** A Column Log backup file (.json with app: "column-log"). */
export function convertColumnLogBackup(payload: Raw): BackupBundle {
  if (!payload || payload.app !== 'column-log') throw new Error('That file is not a Column Log backup.');
  if (Number(payload.format) !== 1) throw new Error('That Column Log backup is from a version this app does not know.');
  const records = (payload.records as Record<string, unknown>) || {};
  const meta = (payload.meta as Record<string, unknown>) || {};
  if (payload.kind === 'all') {
    return convertColumnLogRecords((payload.sites as Raw[]) || [], records, meta, str(payload.activeSiteId) || null, 'all');
  }
  if (payload.kind === 'site') {
    const site = payload.site as Raw;
    if (!site || !site.id) throw new Error('That backup has no job.');
    return convertColumnLogRecords([site], records, meta, str(site.id), 'site');
  }
  throw new Error('That backup file is missing a job or all-jobs mark.');
}

/** Column Log's whole Windows data file (column-log.json). */
export function convertColumnLogStore(store: Record<string, unknown>): BackupBundle {
  const sitesRaw = parse(store['meta:sites']);
  const sites = Array.isArray(sitesRaw) ? (sitesRaw as unknown as Raw[]) : [];
  if (!sites.length) throw new Error('No jobs were found in the Column Log data.');
  let active: string | null = null;
  try { active = JSON.parse(str(store['meta:activeSiteId'])); } catch { /* none */ }
  return convertColumnLogRecords(sites, store, store, active, 'all');
}
