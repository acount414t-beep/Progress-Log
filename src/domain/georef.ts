import type { ControlPoint, MapPoint, SitePlan } from '../db/types';

/*
 * Street-map overlay for survey (Northing/Easting) sites.
 *
 * Control points have both grid coordinates and Lat/Lng. We fit a 2D similarity transform
 * (shift + rotation + one scale) from the grid to a local metric plane around the control
 * points (WGS84 radii at their mean latitude), then turn the result back into Lat/Lng.
 * Over a construction site (a few km) the flat-plane error is millimetres, far below
 * GPS error. Scale is fitted, so the grid can be metres or feet, UTM or a local site grid.
 */

const A = 6378137; // WGS84
const E2 = 0.00669437999014;
const RAD = Math.PI / 180;

export interface ControlResidual { id: string; ref: boolean; error: number }

export interface Georef {
  /** Grid (x = easting, y = northing) → Lat/Lng. */
  toLatLng: (x: number, y: number) => { lat: number; lng: number };
  /** Lat/Lng → grid, for placing a point by tapping the street map. */
  toGrid: (lat: number, lng: number) => { x: number; y: number };
  residuals: ControlResidual[];
  /** Largest distance (m) between a control point's Lat/Lng and where the fit puts it. */
  maxError: number;
  rms: number;
  /** Ground metres per grid unit (≈1 for metres, ≈0.3048 for feet). */
  scale: number;
  /** Grid north relative to true north, degrees (clockwise positive). */
  rotation: number;
  /** Set when a mirror-image fit (Northing/Easting swapped) matches far better. */
  swappedHint: boolean;
  count: number;
}

export type GeorefResult = { ok: true; geo: Georef } | { ok: false; reason: string };

function plane(lat0: number) {
  const s = Math.sin(lat0 * RAD);
  const w = Math.sqrt(1 - E2 * s * s);
  const m = (A * (1 - E2)) / (w * w * w); // metres per radian of latitude
  const n = (A / w) * Math.cos(lat0 * RAD); // metres per radian of longitude
  return { m, n };
}

function fit(cp: ControlPoint[], swap: boolean) {
  const gx = (c: ControlPoint) => (swap ? c.y : c.x);
  const gy = (c: ControlPoint) => (swap ? c.x : c.y);
  const lat0 = cp.reduce((s, c) => s + c.lat, 0) / cp.length;
  const lng0 = cp.reduce((s, c) => s + c.lng, 0) / cp.length;
  const { m, n } = plane(lat0);
  const toE = (lng: number) => (lng - lng0) * RAD * n;
  const toN = (lat: number) => (lat - lat0) * RAD * m;
  const xm = cp.reduce((s, c) => s + gx(c), 0) / cp.length;
  const ym = cp.reduce((s, c) => s + gy(c), 0) / cp.length;
  let sxx = 0, sa = 0, sb = 0;
  cp.forEach((c) => {
    const X = gx(c) - xm, Y = gy(c) - ym, U = toE(c.lng), V = toN(c.lat);
    sxx += X * X + Y * Y;
    sa += X * U + Y * V;
    sb += X * V - Y * U;
  });
  if (sxx < 1e-9) return null;
  const a = sa / sxx, b = sb / sxx;
  const s2 = a * a + b * b;
  if (s2 < 1e-18) return null;
  const fwd = (x: number, y: number) => {
    const X = x - xm, Y = y - ym;
    return { e: a * X - b * Y, n: b * X + a * Y };
  };
  const residuals = cp.map((c) => {
    const p = fwd(gx(c), gy(c));
    return { id: c.id, ref: c.ref, error: Math.hypot(p.e - toE(c.lng), p.n - toN(c.lat)) };
  });
  return {
    residuals,
    toLatLng: (x: number, y: number) => {
      const p = fwd(x, y);
      return { lat: lat0 + p.n / m / RAD, lng: lng0 + p.e / n / RAD };
    },
    toGrid: (lat: number, lng: number) => {
      const U = toE(lng), V = toN(lat);
      return { x: xm + (a * U + b * V) / s2, y: ym + (-b * U + a * V) / s2 };
    },
    scale: Math.sqrt(s2),
    // a = s·cos θ, b = s·sin θ rotate grid → true (counter-clockwise); report grid north clockwise from true north.
    rotation: -Math.atan2(b, a) / RAD,
  };
}

export function fitGeoref(control: ControlPoint[] | undefined): GeorefResult {
  const cp = (control || []).filter((c) => [c.x, c.y, c.lat, c.lng].every(Number.isFinite));
  if (cp.length < 2) return { ok: false, reason: cp.length ? 'Only 1 control point — at least 2 rows need both Northing/Easting and Lat/Lng.' : 'No control points.' };
  const f = fit(cp, false);
  if (!f) return { ok: false, reason: 'The control points are all in the same place, so they can\'t position the grid.' };
  const errs = f.residuals.map((r) => r.error);
  const maxError = Math.max(...errs);
  const rms = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
  let swappedHint = false;
  if (cp.length >= 3 && maxError > 2) {
    const g = fit(cp, true);
    if (g && Math.max(...g.residuals.map((r) => r.error)) < maxError / 5) swappedHint = true;
  }
  return {
    ok: true,
    geo: { toLatLng: f.toLatLng, toGrid: f.toGrid, residuals: f.residuals, maxError, rms, scale: f.scale, rotation: f.rotation, swappedHint, count: cp.length },
  };
}

/** The survey plan with every point given a Lat/Lng, for drawing on the street map. */
export function geoPlan(plan: SitePlan, geo: Georef): SitePlan {
  const add = (p: MapPoint): MapPoint => (Number.isFinite(p.x) && Number.isFinite(p.y) ? { ...p, ...geo.toLatLng(p.x!, p.y!) } : p);
  return { ...plan, mode: 'gps', points: plan.points.map(add), unplaced: plan.unplaced };
}

/** One line for the Site Plan card. */
export function georefSummary(geo: Georef) {
  const fmt = (m: number) => (m < 0.1 ? `${Math.round(m * 1000)} mm` : m < 10 ? `${m.toFixed(2)} m` : `${Math.round(m)} m`);
  const worst = geo.residuals.reduce((a, b) => (b.error > a.error ? b : a));
  const unit = Math.abs(geo.scale - 0.3048) < 0.01 ? ' (grid looks like feet)' : '';
  if (geo.count === 2) return `Street-map overlay from 2 control points. With only 2 there's no way to check the fit; a 3rd or 4th corner would show if one is off. Grid rotated ${geo.rotation.toFixed(2)}°, scale ${geo.scale.toFixed(4)}${unit}.`;
  return `Street-map overlay from ${geo.count} control points: they land within ${fmt(geo.maxError)} of their Lat/Lng (worst ${worst.id}, average ${fmt(geo.rms)}). Grid rotated ${geo.rotation.toFixed(2)}°, scale ${geo.scale.toFixed(4)}${unit}.`
    + (geo.swappedHint ? ' The fit is much better with Northing and Easting swapped — check those column headings.' : '');
}
