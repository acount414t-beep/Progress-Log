import { describe, expect, it } from 'vitest';
import type { ControlPoint } from '../db/types';
import { parseSitePlanCsv } from './csvImports';
import { fitGeoref, geoPlan } from './georef';
import { UTM_CORNERS, UTM_ROWS } from './georef.fixture';

/** Metres between two Lat/Lngs (equirectangular — fine at site scale). */
const dist = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const k = Math.PI / 180, R = 6371000;
  return Math.hypot((a.lat - b.lat) * k * R, (a.lng - b.lng) * k * R * Math.cos(((a.lat + b.lat) / 2) * k));
};

/** A made-up site grid: rotated, shifted and scaled from a local plane around Vancouver. */
function synthetic(rotDeg: number, scale: number) {
  const lat0 = 49.25, lng0 = -123.1, k = Math.PI / 180;
  const a = 6378137, e2 = 0.00669437999014, sn = Math.sin(lat0 * k), w = Math.sqrt(1 - e2 * sn * sn);
  const M = (a * (1 - e2)) / (w * w * w), N = a / w; // WGS84 radii, as a real survey would see it
  const th = rotDeg * k;
  return (x: number, y: number) => {
    // grid → metres east/north (grid north turned rotDeg clockwise from true north)
    const e = scale * (x * Math.cos(th) + y * Math.sin(th));
    const n = scale * (-x * Math.sin(th) + y * Math.cos(th));
    return { lat: lat0 + n / (M * k), lng: lng0 + e / (N * k * Math.cos(lat0 * k)) };
  };
}
const corner = (id: string, x: number, y: number, f: (x: number, y: number) => { lat: number; lng: number }, ref = false): ControlPoint =>
  ({ id, x, y, ...f(x, y), ref });

describe('street-map overlay fit', () => {
  it('places interior points of a real UTM grid within centimetres using only its 4 corners', () => {
    const data = { rows: UTM_ROWS, corners: UTM_CORNERS };
    const cp = data.rows.filter((r) => data.corners.includes(r.id)).map((r) => ({ id: r.id, x: r.e, y: r.n, lat: r.lat, lng: r.lng, ref: false }));
    const res = fitGeoref(cp);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const worst = Math.max(...data.rows.map((r) => dist(res.geo.toLatLng(r.e, r.n), r)));
    expect(worst).toBeLessThan(0.05);
    expect(res.geo.maxError).toBeLessThan(0.05);
    expect(res.geo.scale).toBeCloseTo(1 / 0.9996, 3); // UTM grid is 0.9996 of ground distance
  });

  it('handles a rotated local grid in feet', () => {
    const f = synthetic(23.5, 0.3048);
    const res = fitGeoref([corner('A', 0, 0, f), corner('B', 1000, 0, f), corner('C', 1000, 600, f), corner('D', 0, 600, f)]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.geo.maxError).toBeLessThan(0.01);
    expect(res.geo.scale).toBeCloseTo(0.3048, 4);
    expect(res.geo.rotation).toBeCloseTo(23.5, 2);
    expect(dist(res.geo.toLatLng(420, 310), f(420, 310))).toBeLessThan(0.01);
    const back = res.geo.toGrid(f(420, 310).lat, f(420, 310).lng);
    expect(back.x).toBeCloseTo(420, 2);
    expect(back.y).toBeCloseTo(310, 2);
  });

  it('flags a corner with a wrong Lat/Lng', () => {
    const f = synthetic(5, 1);
    const bad = corner('D', 0, 200, f);
    bad.lat += 30 / 111000; // 30 m off
    const res = fitGeoref([corner('A', 0, 0, f), corner('B', 300, 0, f), corner('C', 300, 200, f), bad]);
    if (!res.ok) throw new Error(res.reason);
    const worst = res.geo.residuals.reduce((a, b) => (b.error > a.error ? b : a));
    expect(worst.id).toBe('D');
    expect(res.geo.maxError).toBeGreaterThan(10);
  });

  it('notices Northing and Easting swapped', () => {
    const f = synthetic(10, 1);
    const sw = (id: string, x: number, y: number) => ({ ...corner(id, x, y, f), x: y, y: x });
    const res = fitGeoref([sw('A', 0, 0), sw('B', 300, 0), sw('C', 300, 200), sw('D', 0, 200)]);
    if (!res.ok) throw new Error(res.reason);
    expect(res.geo.swappedHint).toBe(true);
  });

  it('needs two separate points', () => {
    const f = synthetic(0, 1);
    expect(fitGeoref([corner('A', 0, 0, f)]).ok).toBe(false);
    expect(fitGeoref([corner('A', 5, 5, f), corner('B', 5, 5, f)]).ok).toBe(false);
    const two = fitGeoref([corner('A', 0, 0, f), corner('B', 100, 50, f)]);
    expect(two.ok && two.geo.maxError < 0.001).toBe(true);
  });
});

describe('CSV with Northing/Easting and Lat/Lng', () => {
  const csv = [
    'ID,Northing,Easting,Lat,Lng,Type,Depth',
    'C-1,5000,2000,49.25,-123.1,,8',
    'C-2,5000,2100,,,,8',
    'C-3,5050,2100,49.25045,-123.09862,,8',
    'PROP-1,4990,1990,49.24991,-123.10014,ref,',
    'C-4,,,,,,',
  ].join('\n');
  it('stays a survey plan, keeps corners as control points, and leaves ref rows off the map', () => {
    const p = parseSitePlanCsv(csv);
    expect(p.mode).toBe('survey');
    expect(p.points.map((x) => x.itemId)).toEqual(['C-1', 'C-2', 'C-3']);
    expect(p.unplaced.map((x) => x.itemId)).toEqual(['C-4']);
    expect(p.control.map((c) => `${c.id}:${c.ref}`)).toEqual(['C-1:false', 'C-3:false', 'PROP-1:true']);
    const fit = fitGeoref(p.control);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    const g = geoPlan({ mode: p.mode, points: p.points, unplaced: p.unplaced, control: p.control }, fit.geo);
    expect(g.mode).toBe('gps');
    expect(g.points.every((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng))).toBe(true);
    expect(g.points[0].x).toBe(2000); // grid kept
  });
  it('a plain Lat/Lng CSV is still GPS', () => {
    expect(parseSitePlanCsv('ID,Lat,Lng\nA,49.2,-123.1').mode).toBe('gps');
  });
});

describe('point table CSV round trip', () => {
  it('keeps control points and reference rows when downloaded and uploaded again', async () => {
    const { planCsv } = await import('../features/map/PointsTable');
    const p = parseSitePlanCsv('ID,Northing,Easting,Lat,Lng,Type\nC-1,5000,2000,49.25,-123.1,\nC-2,5000,2100,,,\nP-1,4990,1990,49.2499,-123.1001,ref');
    const again = parseSitePlanCsv(planCsv('survey', p.points, () => '', p.control));
    expect(again.points.map((x) => x.itemId)).toEqual(['C-1', 'C-2']);
    expect(again.control).toEqual(p.control);
  });
});

describe('notes export includes weather details', () => {
  it('weather columns export and import back', async () => {
    const { NOTE_HEADER, noteRow } = await import('../exports/common');
    const { planNotesImport } = await import('./csvImports');
    const { toCsv } = await import('../lib/csv');
    const wx = {
      id: 'w1', siteId: 's', kind: 'weather' as const, text: 'Afternoon showers', pinned: false, createdAt: '2026-11-24T16:30:00.000Z', updatedAt: '2026-11-24T16:30:00.000Z',
      photoIds: [], tempHigh: 7, tempLow: -1, sky: 'Overcast', wind: 'High', windDir: 'SW', precip: 'Rain', precipMm: 4, visibility: 'Med', warnings: ['Storms', 'UV'],
    };
    const row = noteRow(wx);
    const at = (h: string) => row[NOTE_HEADER.indexOf(h)];
    expect([at('High °C'), at('Low °C'), at('Sky'), at('Wind'), at('Precip'), at('Precip mm'), at('Visibility'), at('Warnings')])
      .toEqual([7, -1, 'Overcast', 'High', 'Rain', 4, 'Med', 'Storms, UV']);
    expect(row.join('|')).not.toContain('SW'); // wind direction no longer shown
    const plan = planNotesImport(toCsv([NOTE_HEADER, row.map(String)]), [], null);
    const back = plan.notes[0];
    expect([back.kind, back.tempHigh, back.tempLow, back.sky, back.wind, back.precip, back.precipMm, back.visibility, back.warnings, back.text])
      .toEqual(['weather', 7, -1, 'Overcast', 'High', 'Rain', 4, 'Med', ['Storms', 'UV'], 'Afternoon showers']);
  });
});
