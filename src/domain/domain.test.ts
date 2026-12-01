import { describe, expect, it } from 'vitest';
import type { ColumnRecord, SitePlan, Site, TruckRecord } from '../db/types';
import { parseSitePlanCsv, planColumnImport, planNotesImport } from './csvImports';
import { createMapModel } from './map';
import { dashboardSnapshot, defaultDashSettings, emptyTestCounts, formatWorkDays } from './dashboard';
import { sortColumns, uniqueCompleted, installationDurationMs, tallyGroups } from './columns';
import { truckAverages } from './trucks';
import { depthMetres, depthValue, parseNumberLoose } from '../lib/numbers';
import { parseCsvRows, withDisclaimer } from '../lib/csv';
import { groupOutlines } from './outline';
import { localDay } from '../lib/format';

const site: Site = { id: 's1', name: 'North Pad', createdAt: '', updatedAt: '', totals: {}, multiRig: false, rigs: [] };

function col(itemId: string, depth: string, day: string, extra: Partial<ColumnRecord> = {}): ColumnRecord {
  const t = `${day}T10:00:00`;
  const iso = new Date(t).toISOString();
  return {
    id: 'c-' + itemId + day, siteId: 's1', itemId, depth, strokes: 10, elevation: '', operator: '', notes: '',
    installationStart: iso, installationEnd: new Date(new Date(t).getTime() + 30 * 60000).toISOString(), durationMs: null,
    recordDate: iso, createdAt: iso, updatedAt: iso, waterCut: null, photoIds: [], ...extra,
  };
}

describe('numbers', () => {
  it('reads loose numbers and depths', () => {
    expect(parseNumberLoose('El. 105.3')).toBe(105.3);
    expect(depthValue('-13.01')).toBe(13.01);
    expect(depthMetres('10 ft')).toBeCloseTo(3.048);
    expect(depthMetres('10', 'ft')).toBeCloseTo(3.048);
    expect(depthMetres('10m', 'ft')).toBe(10);
  });
});

describe('csv', () => {
  it('parses quotes, newlines and drops the disclaimer', () => {
    const rows = parseCsvRows(withDisclaimer('A,B\n"x, y","line1\nline2"\n'));
    expect(rows).toEqual([['A', 'B'], ['x, y', 'line1\nline2']]);
  });
});

describe('site plan CSV', () => {
  it('reads GPS points with groups, depth and target', () => {
    const plan = parseSitePlanCsv('ID,Lat,Lng,Elevation,Target Depth,Depth,Group\nC1,49.1,-123.1,100.5,8,7.5,A\nC2,49.2,-123.2,,9,,A\nC3,49.3,-123.3,101,,,\n');
    expect(plan.mode).toBe('gps');
    expect(plan.points).toHaveLength(3);
    expect(plan.points[0]).toMatchObject({ itemId: 'C1', elevation: 100.5, target: 8, depth: 7.5 });
    expect(plan.groups).toEqual([{ name: 'A', itemIds: ['C1', 'C2'] }]);
  });
  it('reads survey points', () => {
    const plan = parseSitePlanCsv('Pile,Northing,Easting\nP1,5000,300\nP2,5010,310\n');
    expect(plan.mode).toBe('survey');
    expect(plan.points[1]).toMatchObject({ itemId: 'P2', x: 310, y: 5010 });
  });
  it('rejects a CSV with no coordinates', () => {
    expect(() => parseSitePlanCsv('ID,Foo\nA,1\n')).toThrow(/Lat\/Lng/);
  });
});

describe('columns', () => {
  it('sorts by natural ID and keeps the newest record per ID', () => {
    const list = [col('C-10', '5', '2026-11-01'), col('C-2', '6', '2026-11-02'), col('C-2', '7', '2026-11-03')];
    expect(sortColumns(list, 'id-asc').map((c) => c.itemId)).toEqual(['C-2', 'C-2', 'C-10']);
    const uniq = uniqueCompleted(list);
    expect(uniq).toHaveLength(2);
    expect(uniq.find((c) => c.itemId === 'C-2')!.depth).toBe('7');
    expect(uniqueCompleted(list, '2026-11-02').find((c) => c.itemId === 'C-2')!.depth).toBe('6');
  });
  it('works out durations and tallies', () => {
    expect(installationDurationMs(col('A', '1', '2026-11-01'))).toBe(30 * 60000);
    expect(tallyGroups(12)).toEqual([5, 5, 2]);
  });
});

describe('map model', () => {
  const plan: SitePlan = {
    mode: 'gps', unplaced: [],
    points: [
      { itemId: 'C1', lat: 1, lng: 1, elevation: 100, depth: 10, target: 10 },
      { itemId: 'C2', lat: 1, lng: 2, elevation: 101, depth: 10, target: 10 },
      { itemId: 'C3', lat: 1, lng: 3, elevation: null, depth: null, target: null },
    ],
  };
  const columns = [col('c1', '9.5', '2026-11-01'), col('C2', '6', '2026-11-02', { waterCut: { status: 'failed', notes: '', at: '' } })];
  const m = createMapModel({ site, columns, plan, groups: [], currentElevation: 102, depthUnit: 'm' });
  it('matches IDs case-insensitively and works out status', () => {
    expect(m.status('C1')).toBe('poured');
    expect(m.status('C2')).toBe('failed');
    expect(m.status('C3')).toBe('none');
  });
  it('bands builds against the target', () => {
    const s = m.buildSummary();
    expect(s.rows.find((r) => r.band === 'ok')!.n).toBe(1);
    expect(s.rows.find((r) => r.band === 'short')!.n).toBe(1);
    expect(s.rows.find((r) => r.band === 'none')!.n).toBe(1);
  });
  it('computes remaining length', () => {
    expect(m.remaining('C1')).toBe(8);
    expect(m.subLines('C1', 'remaining')).toEqual(['8 m']);
  });
  it('orders production by start time', () => {
    expect(m.productionOrder().map((p) => p.itemId)).toEqual(['C1', 'C2']);
  });
});

describe('dashboard', () => {
  it('summarises progress and projections', () => {
    const columns = [col('A', '10', '2026-11-01'), col('B', '10', '2026-11-01'), col('C', '10', '2026-11-02')];
    const snap = dashboardSnapshot({
      site: { ...site, totals: { columns: '10' } }, columns, trucks: [], notes: [],
      plan: { mode: 'gps', points: [], unplaced: [] }, groups: [], testCounts: emptyTestCounts(), settings: defaultDashSettings(),
      currentElevation: null, asOf: '2026-11-02',
    });
    expect(snap.total).toBe(10);
    expect(snap.doneCount).toBe(3);
    expect(snap.remaining).toBe(7);
    expect(snap.rows[0]).toMatchObject({ today: '1', toDate: '3', remaining: '7' });
    expect(snap.rows[1].toDate).toBe('30.0');
    expect(snap.avgRate).toBe(1.5);
    expect(snap.projections[0].days).toBe('5');
  });
  it('formats work days', () => {
    expect(formatWorkDays(null, 1).days).toBe('—');
    expect(formatWorkDays(0, 1).days).toBe('Done');
    expect(formatWorkDays(5, 2).days).toBe('3');
  });
});

describe('trucks', () => {
  it('averages only trucks with times', () => {
    const t = (a: string | null, d: string | null): TruckRecord => ({
      id: 't', siteId: 's1', truckId: 'T', arrival: a, departure: d, pumpStart: null, pumpEnd: null, strokes: 4, size: null, sizeUnit: 'm3', notes: '', recordDate: '', createdAt: '', updatedAt: '',
    });
    const avg = truckAverages([t('2026-11-01T10:00:00Z', '2026-11-01T10:30:00Z'), t('2026-11-01T11:00:00Z', null)]);
    expect(avg.onSite).toBe(30 * 60000);
    expect(avg.onSiteN).toBe(1);
    expect(avg.strokes).toBe(4);
  });
});

describe('imports', () => {
  it('imports completed columns and skips duplicates', () => {
    const plan = planColumnImport('Date,Column ID,Depth,Installation Start,Installation End,Water Cut\n2026-11-01,A1,5,23:30,00:15,Completed\n2026-11-01,A1,5,,,\n', [], []);
    expect(plan.records).toHaveLength(1);
    expect(plan.duplicates).toBe(1);
    expect(plan.records[0].durationMs).toBe(45 * 60000);
    expect(plan.records[0].waterCut!.status).toBe('completed');
    expect(localDay(plan.records[0].createdAt)).toBe('2026-11-01');
  });
  it('imports notes of each kind', () => {
    const csv = 'Date,Time,Type,Litres,Fuel Type,Equipment,Material,Quantity,Unit,Note\n2026-11-01,08:00,Fuel,250,diesel,Rig 2,,,,\n2026-11-01,09:00,Material,,,,Stone,32,t,\n2026-11-01,10:00,Note,,,,,,,Hello\n';
    const plan = planNotesImport(csv, [], null);
    expect(plan.notes.map((n) => n.kind)).toEqual(['fuel', 'material', 'note']);
    expect(plan.notes[0].fuelType).toBe('Diesel');
  });
});

describe('group outlines', () => {
  it('draws one outline around grouped points', () => {
    const pts = [{ itemId: 'A', x: 0, y: 0 }, { itemId: 'B', x: 40, y: 0 }, { itemId: 'C', x: 200, y: 0 }];
    const out = groupOutlines([{ id: 'g', name: 'G', itemIds: ['A', 'B'], createdAt: '' }], pts, 20);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe(true);
    expect(out[0].hull.length).toBeGreaterThan(3);
  });
});

describe('group outline holes', () => {
  it('drops empty holes but keeps one around an outsider', () => {
    const ring = [] as { itemId: string; x: number; y: number }[];
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ring.push({ itemId: 'm' + i, x: 200 + Math.cos(a) * 80, y: 200 + Math.sin(a) * 80 }); }
    const g = { id: 'g', name: 'G', itemIds: ring.map((p) => p.itemId), createdAt: '' };
    expect(groupOutlines([g], ring, 20)[0].holes).toHaveLength(0);
    const withOutsider = groupOutlines([g], [...ring, { itemId: 'out', x: 200, y: 200 }], 20)[0];
    expect(withOutsider.holes.length).toBeGreaterThan(0);
  });
});

import { deliveredTotals } from './trucks';
describe('truck tally', () => {
  it('adds m³ and tonnes separately and ignores trucks with no size', () => {
    const t = (size: number | null, sizeUnit: 'm3' | 't') => ({ size, sizeUnit } as unknown as TruckRecord);
    expect(deliveredTotals([t(10, 'm3'), t(8.5, 'm3'), t(30, 't'), t(null, 'm3')])).toEqual({ m3: 18.5, t: 30, m3N: 2, tN: 1 });
  });
});

import { planTruckImport } from './csvImports';
describe('truck import', () => {
  it('reads an exported truck CSV, handles units and overnight times, skips duplicates', () => {
    const rows = [
      ['Field notes — unverified. Subject to error; secondary check required before use.'],
      ['Date', 'Truck ID', 'Size', 'Size Unit', 'Arrival', 'Departure', 'Time On Site', 'Pump Start', 'Pump End', 'Pump Time', 'Strokes', 'Notes'],
      ['2026-11-21', 'Mix #1', '10', 'm³', '23:40', '00:20', '', '23:45', '00:10', '', '40', 'late'],
      ['2026-11-21', 'Agg #2', '30 t', '', '09:00', '09:30', '', '', '', '', '', ''],
      ['2026-11-21', 'Mix #3', '', '', '', '', '', '', '', '', '', ''],
    ];
    const existing = [{ truckId: 'agg #2', arrival: new Date(2026, 10, 21, 9, 0).toISOString() }];
    const plan = planTruckImport(rows, existing);
    expect(plan.trucks).toHaveLength(1);
    expect(plan.duplicates).toBe(1);
    expect(plan.invalid).toBe(1);
    const t = plan.trucks[0];
    expect(t).toMatchObject({ truckId: 'Mix #1', size: 10, sizeUnit: 'm3', strokes: 40, notes: 'late' });
    expect(new Date(t.departure!).getTime() - new Date(t.arrival!).getTime()).toBe(40 * 60000);
    const plan2 = planTruckImport(rows, []);
    expect(plan2.trucks[1]).toMatchObject({ size: 30, sizeUnit: 't' });
  });
});

import { rowsToPlan } from '../features/map/PointsTable';
describe('map point table', () => {
  const row = (id: string, a: string, b: string, group = '') => ({ orig: null, id, a, b, elev: '', target: '9', depth: '', group });
  it('builds points, unplaced points and groups, keeping group ids by name', () => {
    const res = rowsToPlan([row('A', '1', '2', 'North'), row('B', '', '', 'North'), row('C', '3', '4')], 'survey', [{ id: 'g-old', name: 'north', itemIds: [], createdAt: '' }]);
    if ('error' in res) throw new Error(res.error);
    expect(res.points.map((p) => [p.itemId, p.y, p.x])).toEqual([['A', 1, 2], ['C', 3, 4]]);
    expect(res.unplaced.map((p) => p.itemId)).toEqual(['B']);
    expect(res.groups).toEqual([expect.objectContaining({ id: 'g-old', name: 'North', itemIds: ['A', 'B'] })]);
  });
  it('rejects duplicates, half coordinates and bad numbers', () => {
    expect(rowsToPlan([row('A', '1', '2'), row('a', '1', '2')], 'gps', [])).toHaveProperty('error');
    expect(rowsToPlan([row('A', '1', '')], 'gps', [])).toHaveProperty('error');
    expect(rowsToPlan([row('A', '95', '2')], 'gps', [])).toHaveProperty('error');
    expect(rowsToPlan([{ ...row('A', '1', '2'), elev: 'abc' }], 'gps', [])).toHaveProperty('error');
  });
});
