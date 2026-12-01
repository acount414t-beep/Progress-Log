import type { MapGroup } from '../db/types';
import { normKey } from '../lib/ids';

export interface XY { x: number; y: number }
export interface ScreenPoint extends XY { itemId: string }
export interface Outline { group: MapGroup; hull: XY[]; holes: XY[][]; top: XY; label: boolean }

function distToSeg(p: XY, a: XY, b: XY) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInPoly(p: XY, hull: XY[]) {
  let inside = false;
  for (let i = 0, j = hull.length - 1; i < hull.length; j = i++) {
    const a = hull[i], b = hull[j];
    const dy = b.y - a.y;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (dy || 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

function graphPath(adj: number[][], start: number, end: number) {
  const prev = new Array(adj.length).fill(-1);
  const q = [start];
  prev[start] = start;
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    if (u === end) break;
    adj[u].forEach((v) => { if (prev[v] < 0) { prev[v] = u; q.push(v); } });
  }
  if (prev[end] < 0) return null;
  const path = [end];
  for (let u = end; u !== start; u = prev[u]) path.push(prev[u]);
  return path.reverse();
}

interface Edge { i: number; j: number; r: number; d?: number; local?: boolean }

/**
 * Curved outline around member points only. It shrinks toward nearby outsiders
 * and pinches between them so the dashed line cannot look like it encloses a
 * point that is not in the group.
 */
export function paddedOutline(members: XY[], outsiders: XY[], pad: number): { hull: XY[]; holes: XY[][] }[] {
  if (!members.length) return [];
  const radii = members.map((p) => {
    let r = pad;
    outsiders.forEach((o) => {
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (d > 1e-6) r = Math.min(r, Math.max(pad * 0.28, d * 0.42));
    });
    return r;
  });
  const near = members.map((p, i) => members.map((q, j) => ({ j, d: Math.hypot(q.x - p.x, q.y - p.y) })).filter((o) => o.j !== i).sort((a, b) => a.d - b.d));
  const nn = near.map((list) => (list[0] ? list[0].d : pad));
  const candidates: Edge[] = [];
  const seen = new Set<string>();
  members.forEach((_, i) => {
    near[i].slice(0, 3).forEach(({ j, d }) => {
      const key = i < j ? i + ':' + j : j + ':' + i;
      if (seen.has(key)) return;
      seen.add(key);
      let minOut = Infinity;
      outsiders.forEach((o) => { minOut = Math.min(minOut, distToSeg(o, members[i], members[j])); });
      const corridor = Math.min(radii[i], radii[j]);
      if (!outsiders.length || minOut > corridor + Math.max(2, corridor * 0.25)) {
        candidates.push({ i, j, r: corridor, d, local: d <= 1.75 * Math.max(nn[i], nn[j]) });
      }
    });
  });
  candidates.sort((a, b) => (a.d || 0) - (b.d || 0));
  const parent = members.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const adj: number[][] = members.map(() => []);
  const edges: Edge[] = [];
  const addEdge = (e: Edge) => { edges.push(e); adj[e.i].push(e.j); adj[e.j].push(e.i); };
  candidates.forEach((e) => {
    const a = find(e.i), b = find(e.j);
    if (a !== b) { parent[a] = b; addEdge(e); return; }
    if (!e.local) return;
    const path = graphPath(adj, e.i, e.j);
    if (!path || path.length < 2) return;
    const poly = path.map((i) => members[i]);
    if (outsiders.some((o) => pointInPoly(o, poly))) return;
    addEdge(e);
  });
  const comps = new Map<number, number[]>();
  members.forEach((_, i) => {
    const r = find(i);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r)!.push(i);
  });
  const ringAround = (c: XY, r: number) => {
    const ring: XY[] = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ring.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r });
    }
    return ring;
  };

  const contour = (pts: XY[], rs: number[], eds: Edge[]): { hull: XY[]; holes: XY[][] } => {
    if (pts.length === 1) return { hull: ringAround(pts[0], rs[0]), holes: [] };
    const inAt = (x: number, y: number) => {
      for (let i = 0; i < pts.length; i++) if (Math.hypot(x - pts[i].x, y - pts[i].y) <= rs[i]) return true;
      return eds.some((e) => distToSeg({ x, y }, pts[e.i], pts[e.j]) <= e.r);
    };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pts.forEach((p, i) => {
      minX = Math.min(minX, p.x - rs[i]); minY = Math.min(minY, p.y - rs[i]);
      maxX = Math.max(maxX, p.x + rs[i]); maxY = Math.max(maxY, p.y + rs[i]);
    });
    // Grid step: fine enough for smooth curves, but never more than ~120k cells (memory/time cap).
    const cell = Math.max(3, pad / 6, Math.sqrt(((maxX - minX) * (maxY - minY)) / 120000));
    minX -= cell * 2; minY -= cell * 2; maxX += cell * 2; maxY += cell * 2;
    const cols = Math.max(2, Math.ceil((maxX - minX) / cell));
    const rows = Math.max(2, Math.ceil((maxY - minY) / cell));
    const grid = Array.from({ length: rows + 1 }, (_, r) => Array.from({ length: cols + 1 }, (_, c) => inAt(minX + c * cell, minY + r * cell)));
    const segs: [XY, XY][] = [];
    const pt = (c: number, r: number, s: string): XY => {
      if (s === 'N') return { x: minX + (c + 0.5) * cell, y: minY + r * cell };
      if (s === 'E') return { x: minX + (c + 1) * cell, y: minY + (r + 0.5) * cell };
      if (s === 'S') return { x: minX + (c + 0.5) * cell, y: minY + (r + 1) * cell };
      return { x: minX + c * cell, y: minY + (r + 0.5) * cell };
    };
    const pair = (c: number, r: number, a: string, b: string) => segs.push([pt(c, r, a), pt(c, r, b)]);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const code = (grid[r][c] ? 8 : 0) | (grid[r][c + 1] ? 4 : 0) | (grid[r + 1][c + 1] ? 2 : 0) | (grid[r + 1][c] ? 1 : 0);
        if (code === 1 || code === 14) pair(c, r, 'W', 'S');
        else if (code === 2 || code === 13) pair(c, r, 'E', 'S');
        else if (code === 3 || code === 12) pair(c, r, 'W', 'E');
        else if (code === 4 || code === 11) pair(c, r, 'N', 'E');
        else if (code === 6 || code === 9) pair(c, r, 'N', 'S');
        else if (code === 7 || code === 8) pair(c, r, 'N', 'W');
        else if (code === 5) { pair(c, r, 'W', 'N'); pair(c, r, 'S', 'E'); }
        else if (code === 10) { pair(c, r, 'N', 'E'); pair(c, r, 'W', 'S'); }
      }
    }
    if (!segs.length) return { hull: ringAround(pts[0], rs[0]), holes: [] };
    const key = (p: XY) => p.x.toFixed(2) + ',' + p.y.toFixed(2);
    const pos = new Map<string, XY>();
    const adjK = new Map<string, string[]>();
    segs.forEach(([a, b]) => {
      const ka = key(a), kb = key(b);
      pos.set(ka, a); pos.set(kb, b);
      if (!adjK.has(ka)) adjK.set(ka, []);
      if (!adjK.has(kb)) adjK.set(kb, []);
      adjK.get(ka)!.push(kb);
      adjK.get(kb)!.push(ka);
    });
    const used = new Set<string>();
    const edgeKey = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a);
    const walk = (startK: string) => {
      const hull: XY[] = [];
      let cur = startK;
      let prev: string | null = null;
      for (let n = 0; n < segs.length + 2; n++) {
        hull.push(pos.get(cur)!);
        const nxts = adjK.get(cur) || [];
        let next: string | null = null;
        for (const k of nxts) {
          const e = edgeKey(cur, k);
          if (used.has(e) || (k === prev && nxts.length > 1)) continue;
          next = k;
          used.add(e);
          break;
        }
        if (!next || next === startK) break;
        prev = cur;
        cur = next;
      }
      return hull;
    };
    const unusedFrom = (k: string) => (adjK.get(k) || []).some((n) => !used.has(edgeKey(k, n)));
    const loops: XY[][] = [];
    for (;;) {
      let startK: string | null = null, sx = Infinity, sy = Infinity;
      pos.forEach((p, k) => {
        if (!unusedFrom(k)) return;
        if (p.x < sx - 1e-6 || (Math.abs(p.x - sx) < 1e-6 && p.y < sy)) { sx = p.x; sy = p.y; startK = k; }
      });
      if (!startK) break;
      const loop = walk(startK);
      if (loop.length >= 3) loops.push(loop);
      else break;
    }
    const smooth = (hull: XY[]) => {
      let p = hull;
      for (let round = 0; round < 2; round++) {
        const next: XY[] = [];
        for (let i = 0; i < p.length; i++) {
          const a = p[i], b = p[(i + 1) % p.length];
          next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
          next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
        }
        p = next;
      }
      return p;
    };
    const simplify = (p: XY[]) => {
      if (p.length <= 160) return p;
      const step = Math.ceil(p.length / 140);
      return p.filter((_, i) => i % step === 0);
    };
    if (!loops.length) return { hull: ringAround(pts[0], rs[0]), holes: [] };
    const area = (h: XY[]) => {
      let s = 0;
      for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; s += a.x * b.y - b.x * a.y; }
      return Math.abs(s);
    };
    loops.sort((a, b) => area(b) - area(a));
    return {
      hull: simplify(smooth(loops[0])),
      // A hole is only kept when it shows that a non-member point sits inside the outline.
      holes: loops.slice(1).filter((h) => pointInPoly(h[0], loops[0]) && outsiders.some((o) => pointInPoly(o, h))).map((h) => simplify(smooth(h))),
    };
  };

  return [...comps.values()].map((idx) => {
    const pts = idx.map((i) => members[i]);
    const rs = idx.map((i) => radii[i]);
    const remap = new Map(idx.map((old, neu) => [old, neu] as const));
    const local = edges.filter((e) => remap.has(e.i) && remap.has(e.j)).map((e) => ({ i: remap.get(e.i)!, j: remap.get(e.j)!, r: e.r }));
    return contour(pts, rs, local);
  }).filter((o) => o.hull.length >= 3);
}

/** Outlines for every group, in the same coordinate space as the points given. */
export function groupOutlines(groups: MapGroup[], screenPoints: ScreenPoint[], pad: number): Outline[] {
  const byId = new Map(screenPoints.map((p) => [normKey(p.itemId), p] as const));
  return groups.flatMap((group) => {
    const memberIds = new Set(group.itemIds.map(normKey));
    const pts = group.itemIds.map((c) => byId.get(normKey(c))).filter((p): p is ScreenPoint => !!p);
    if (!pts.length) return [];
    const outsiders = screenPoints.filter((p) => !memberIds.has(normKey(p.itemId)));
    const outlines: Outline[] = paddedOutline(pts, outsiders, pad).map((o) => {
      const top = o.hull.reduce((best, p) => (p.y < best.y ? p : best), o.hull[0]);
      const minX = Math.min(...o.hull.map((p) => p.x));
      const maxX = Math.max(...o.hull.map((p) => p.x));
      return { group, hull: o.hull, holes: o.holes, top: { x: (minX + maxX) / 2, y: top.y }, label: false };
    });
    if (outlines.length) outlines.reduce((best, o) => (o.top.y < best.top.y ? o : best)).label = true;
    return outlines;
  });
}

export const ringPath = (pts: XY[]) => pts.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(2) + ',' + p.y.toFixed(2)).join(' ') + ' Z';

/** Typical distance between neighbouring points (median nearest-neighbour), or null with < 2 distinct points. */
export function typicalSpacing(points: XY[]): number | null {
  if (points.length < 2) return null;
  const nn: number[] = [];
  for (let i = 0; i < points.length; i++) {
    let best = Infinity;
    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
      if (d > 1e-9 && d < best) best = d;
    }
    if (best < Infinity) nn.push(best);
  }
  if (!nn.length) return null;
  nn.sort((a, b) => a - b);
  return nn[Math.floor(nn.length / 2)];
}

/**
 * Group outlines traced relative to the spacing between points instead of screen pixels, so the
 * shape is the same at every zoom (it just scales with the map) and dense sites still get one
 * outline per group rather than a ring around each point. Coordinates in = coordinates out.
 */
export function groupOutlinesBySpacing(groups: MapGroup[], points: ScreenPoint[]): Outline[] {
  if (!groups.length || !points.length) return [];
  const UNIT = 40; // trace as if neighbours were 40 px apart
  const s = typicalSpacing(points) ?? UNIT;
  const k = UNIT / s;
  const scaled = points.map((p) => ({ itemId: p.itemId, x: p.x * k, y: p.y * k }));
  const un = (p: XY) => ({ x: p.x / k, y: p.y / k });
  return groupOutlines(groups, scaled, UNIT * 0.75).map((o) => ({ ...o, hull: o.hull.map(un), holes: o.holes.map((h) => h.map(un)), top: un(o.top) }));
}
