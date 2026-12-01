import type { ColumnRecord, DayKey, MapGroup, MapPoint, Site, SitePlan } from '../db/types';
import { distinctPalette, rigColorAt, NO_RIG_COLOR } from '../lib/colors';
import { formatDay, localDay } from '../lib/format';
import { normKey } from '../lib/ids';
import { depthMetres, elevationKey, formatElevation, formatMetres, parseNumberLoose } from '../lib/numbers';
import { columnRigLabel, columnWorkDay, columnsById, columnsUseRigs, rigLabels, uniqueCompleted, waterCutResult } from './columns';

export type PointStatus = 'none' | 'poured' | 'confirmed' | 'failed' | 'na';
export type MapView = 'status' | 'builds' | 'day' | 'elevation' | 'remaining' | 'rig';
export type BuildBand = 'none' | 'short' | 'mid' | 'ok';

export const STATUS_COLOR: Record<PointStatus, string> = { none: '#8A887C', poured: '#2B8A3E', confirmed: '#2B8A3E', failed: '#C92A2A', na: '#1971C2' };
export const STATUS_LABEL: Record<PointStatus, string> = {
  none: 'Not started', poured: 'Poured — cut pending', confirmed: 'Cut confirmed', failed: 'Water cut failed', na: 'Water cut N/A',
};
export const BUILD_COLOR: Record<BuildBand, string> = { none: '#8A887C', short: '#C92A2A', mid: '#E6C200', ok: '#2B8A3E' };
export const BUILD_LABEL: Record<BuildBand, string> = {
  none: 'Not built / no target', short: '0–69% of target', mid: '70–89% of target', ok: '90%+ of target',
};
export const ORDER_LINE_COLOR = '#1C1E1B';
export const ORDER_NO_RIG_COLOR = '#8A887C';

export const MAP_VIEW_DESCRIPTIONS: Record<MapView, string> = {
  status: 'Shows the status of each column: incomplete, complete, and water cut / not cut.',
  builds: 'Compares Production depth to the CSV target. Red 0–69%, yellow 70–89%, green 90%+.',
  day: 'Colour codes columns by completion date. Turn on Order of Production to show the build order (one line per rig on rig sites).',
  elevation: 'Colour codes columns by their water cut elevation.',
  remaining: 'Colour codes columns by how much column remains after the water cut.',
  rig: "Colour codes columns by the rig that built them. Turn on Order of Production to show each rig's build order.",
};

export interface PointVisual {
  status: PointStatus;
  color: string;
  label: string;
  /** Draw the ✕ / ! / — mark inside the dot. */
  cutMark: boolean;
}

export interface LegendEntry { label: string; color: string; mark?: string }

export interface OrderChain { label: string; color: string; points: MapPoint[] }

export interface MapInput {
  site: Site | null;
  columns: ColumnRecord[];
  plan: SitePlan;
  groups: MapGroup[];
  currentElevation: number | null;
  depthUnit: 'm' | 'ft';
  noun?: string;
}

export function isPlaced(plan: SitePlan, p: MapPoint) {
  return plan.mode === 'survey'
    ? Number.isFinite(p.x) && Number.isFinite(p.y)
    : Number.isFinite(p.lat) && Number.isFinite(p.lng);
}

/** Remaining column length (m): depth − (current pad elevation − point elevation). */
export function pointRemaining(point: MapPoint | null | undefined, current: number | null) {
  if (!point || current === null) return null;
  const elevation = parseNumberLoose(point.elevation);
  if (elevation === null || typeof point.depth !== 'number') return null;
  return point.depth - (current - elevation);
}

export function uniqueElevations(points: MapPoint[]) {
  const seen = new Map<number, number>();
  points.forEach((p) => {
    const v = parseNumberLoose(p.elevation);
    if (v === null) return;
    const k = elevationKey(v);
    if (!seen.has(k)) seen.set(k, v);
  });
  return [...seen.values()].sort((a, b) => b - a);
}

export function createMapModel(input: MapInput) {
  const { site, columns, plan, groups, currentElevation, depthUnit } = input;
  const byId = columnsById(columns);
  const placed = plan.points;
  const allPoints = plan.points.concat(plan.unplaced);
  const pointById = new Map(allPoints.map((p) => [normKey(p.itemId), p] as const));
  const labels = rigLabels(site, columns);
  const usesRigs = columnsUseRigs(site, columns);

  const entry = (id: string) => byId.get(normKey(id)) || null;
  const point = (id: string) => pointById.get(normKey(id)) || null;

  function statusOf(e: ColumnRecord | null): PointStatus {
    if (!e) return 'none';
    const r = waterCutResult(e.waterCut);
    return r === 'failed' ? 'failed' : r === 'na' ? 'na' : r === 'completed' ? 'confirmed' : 'poured';
  }
  const status = (id: string) => statusOf(entry(id));

  function buildBandOf(id: string, e: ColumnRecord | null): BuildBand {
    const p = point(id);
    const target = p && p.target != null ? Number(p.target) : null;
    if (target === null || !Number.isFinite(target) || target <= 0) return 'none';
    if (!e || e.depth == null || String(e.depth).trim() === '') return 'none';
    const built = depthMetres(e.depth, depthUnit);
    if (!Number.isFinite(built) || built < 0) return 'none';
    const ratio = built / target;
    return ratio < 0.7 ? 'short' : ratio < 0.9 ? 'mid' : 'ok';
  }

  function buildRatio(id: string) {
    const p = point(id);
    const target = p && p.target != null ? Number(p.target) : null;
    if (target === null || !Number.isFinite(target) || target <= 0) return null;
    const e = entry(id);
    if (!e || e.depth == null || String(e.depth).trim() === '') return null;
    const built = depthMetres(e.depth, depthUnit);
    return Number.isFinite(built) && built >= 0 ? built / target : null;
  }

  const targetText = (id: string) => {
    const p = point(id);
    return p && p.target != null ? formatElevation(p.target) : '';
  };
  const recordedDepth = (id: string) => {
    const e = entry(id);
    return e && e.depth != null ? String(e.depth).trim() : '';
  };
  const completionDay = (id: string): DayKey => {
    const e = entry(id);
    return e ? localDay(e.installationStart || e.recordDate || e.createdAt) : '';
  };
  const elevation = (id: string) => {
    const p = point(id);
    return p ? parseNumberLoose(p.elevation) : null;
  };
  const remaining = (id: string) => pointRemaining(point(id), currentElevation);

  function buildLabel(id: string) {
    const target = targetText(id);
    const built = recordedDepth(id);
    const ratio = buildRatio(id);
    if (ratio == null) {
      if (!target) return built ? `${built} — no target` : BUILD_LABEL.none;
      return `Target ${target} — not built`;
    }
    return `Target ${target} · Built ${built} · ${Math.round(ratio * 100)}%`;
  }

  // Palettes
  const dayPalette = distinctPalette([...new Set(placed.map((p) => completionDay(p.itemId)).filter(Boolean))].sort());
  const elevations = uniqueElevations(placed);
  const elevColors = distinctPalette(elevations.map(elevationKey));
  const elevationPalette = new Map(elevations.map((v) => [elevationKey(v), { value: v, color: elevColors.get(elevationKey(v))! }]));
  const remainingValues = (() => {
    const seen = new Map<number, number>();
    placed.forEach((p) => {
      const v = pointRemaining(p, currentElevation);
      if (v !== null && !seen.has(elevationKey(v))) seen.set(elevationKey(v), v);
    });
    return [...seen.values()].sort((a, b) => b - a);
  })();
  const remColors = distinctPalette(remainingValues.map(elevationKey));
  const remainingPalette = new Map(remainingValues.map((v) => [elevationKey(v), { value: v, color: remColors.get(elevationKey(v))! }]));

  const rigColor = (label: string) => (label ? rigColorAt(labels.indexOf(label)) : NO_RIG_COLOR);

  function color(id: string, view: MapView): string {
    switch (view) {
      case 'day': {
        const d = completionDay(id);
        return d ? dayPalette.get(d) || STATUS_COLOR.none : STATUS_COLOR.none;
      }
      case 'elevation': {
        const v = elevation(id);
        const hit = v === null ? null : elevationPalette.get(elevationKey(v));
        return hit ? hit.color : STATUS_COLOR.none;
      }
      case 'remaining': {
        const v = remaining(id);
        const hit = v === null ? null : remainingPalette.get(elevationKey(v));
        return hit ? hit.color : STATUS_COLOR.none;
      }
      case 'builds':
        return BUILD_COLOR[buildBandOf(id, entry(id))];
      case 'rig': {
        const e = entry(id);
        if (!e) return STATUS_COLOR.none;
        const label = columnRigLabel(site, e);
        return label ? rigColor(label) : NO_RIG_COLOR;
      }
      default:
        return STATUS_COLOR[status(id)];
    }
  }

  function visual(id: string, view: MapView): PointVisual {
    const s = status(id);
    const c = color(id, view);
    switch (view) {
      case 'day': {
        const d = completionDay(id);
        return { status: s, color: c, cutMark: true, label: d ? `Completed ${formatDay(d)} — ${STATUS_LABEL[s]}` : 'Not completed' };
      }
      case 'remaining': {
        const v = remaining(id);
        return { status: s, color: c, cutMark: true, label: v === null ? `No depth or elevation — ${STATUS_LABEL[s]}` : `Remaining ${formatMetres(v)} — ${STATUS_LABEL[s]}` };
      }
      case 'elevation': {
        const v = elevation(id);
        return { status: s, color: c, cutMark: true, label: v === null ? `No elevation — ${STATUS_LABEL[s]}` : `Elev. ${formatElevation(v)} — ${STATUS_LABEL[s]}` };
      }
      case 'rig': {
        const e = entry(id);
        return { status: s, color: c, cutMark: true, label: e ? `${columnRigLabel(site, e) || 'No rig'} — ${STATUS_LABEL[s]}` : STATUS_LABEL.none };
      }
      case 'builds':
        return { status: s, color: c, cutMark: false, label: buildLabel(id) };
      default:
        return { status: s, color: c, cutMark: true, label: STATUS_LABEL[s] };
    }
  }

  /** Text lines under a point. */
  function subLines(id: string, view: MapView): string[] {
    if (view === 'status' || view === 'builds') {
      const t = targetText(id);
      if (!t) return [];
      const b = recordedDepth(id);
      return b ? [t, b] : [t];
    }
    if (view === 'day') { const d = recordedDepth(id); return d ? [d] : []; }
    if (view === 'elevation') { const v = elevation(id); return v === null ? [] : [formatElevation(v)]; }
    if (view === 'remaining') { const v = remaining(id); return v === null ? [] : [formatMetres(v)]; }
    return [];
  }

  function buildSummary(asOf?: DayKey) {
    const counts: Record<BuildBand, number> = { none: 0, short: 0, mid: 0, ok: 0 };
    const asOfById = new Map<string, ColumnRecord>();
    if (asOf) uniqueCompleted(columns, asOf).forEach((e) => asOfById.set(normKey(e.itemId), e));
    allPoints.forEach((p) => {
      const e = asOf ? asOfById.get(normKey(p.itemId)) || null : entry(p.itemId);
      counts[buildBandOf(p.itemId, e)]++;
    });
    const total = allPoints.length;
    return {
      total,
      rows: (['none', 'short', 'mid', 'ok'] as BuildBand[]).map((band) => ({
        band, label: BUILD_LABEL[band], color: BUILD_COLOR[band], n: counts[band], total,
        pct: total ? Math.round((counts[band] / total) * 100) : 0,
      })),
    };
  }

  const hasTargets = allPoints.some((p) => Number.isFinite(Number(p.target)) && Number(p.target) > 0);

  function productionOrder(): MapPoint[] {
    return placed
      .map((p) => {
        const e = entry(p.itemId);
        // Batch-logged columns (Log Multiple) have no build time, so they're left out of the arrows until one is added.
        const time = e && !(e.quick && !e.installationStart) ? new Date(e.installationStart || e.recordDate || e.createdAt).getTime() : NaN;
        return { p, time };
      })
      .filter((x) => Number.isFinite(x.time))
      .sort((a, b) => a.time - b.time || String(a.p.itemId).localeCompare(String(b.p.itemId), undefined, { numeric: true }))
      .map((x) => x.p);
  }

  /** On rig sites, one chain per rig in the rig's colour plus a gray chain for columns with no rig. */
  function orderChains(): OrderChain[] {
    const order = productionOrder();
    if (!usesRigs) return order.length ? [{ label: '', color: ORDER_LINE_COLOR, points: order }] : [];
    const byRig = new Map<string, MapPoint[]>(labels.map((l) => [l, []]));
    const none: MapPoint[] = [];
    order.forEach((p) => {
      const label = columnRigLabel(site, entry(p.itemId));
      if (!label) { none.push(p); return; }
      if (!byRig.has(label)) byRig.set(label, []);
      byRig.get(label)!.push(p);
    });
    const chains = [...byRig].filter(([, pts]) => pts.length).map(([label, pts]) => ({ label, color: rigColor(label), points: pts }));
    if (none.length) chains.push({ label: 'No rig', color: ORDER_NO_RIG_COLOR, points: none });
    return chains;
  }

  function legend(view: MapView, asOf?: DayKey): { entries: LegendEntry[]; message?: string } {
    const gray = STATUS_COLOR.none;
    switch (view) {
      case 'day':
        return { entries: [{ label: 'Not completed', color: gray }, ...[...dayPalette].map(([d, c]) => ({ label: formatDay(d), color: c }))] };
      case 'remaining': {
        if (currentElevation === null) return { entries: [], message: 'Enter a Current Elevation on the Elevations tab to colour by remaining.' };
        if (!remainingPalette.size) return { entries: [], message: 'Remaining needs Elevation and Depth columns in the map CSV.' };
        const entries = [...remainingPalette.values()].map(({ value, color: c }) => ({ label: formatMetres(value), color: c }));
        if (placed.some((p) => pointRemaining(p, currentElevation) === null)) entries.push({ label: 'No depth/elevation', color: gray });
        return { entries, message: `Remaining (m) at pad ${formatElevation(currentElevation)}:` };
      }
      case 'elevation': {
        if (!elevationPalette.size) return { entries: [], message: 'No elevations in the map CSV — add an Elevation column.' };
        const entries = [...elevationPalette.values()].map(({ value, color: c }) => ({ label: formatElevation(value), color: c }));
        if (placed.some((p) => parseNumberLoose(p.elevation) === null)) entries.push({ label: 'No elevation', color: gray });
        return { entries };
      }
      case 'rig': {
        const entries: LegendEntry[] = [{ label: 'Not built', color: gray }, ...labels.map((l) => ({ label: l, color: rigColor(l) }))];
        if (placed.some((p) => { const e = entry(p.itemId); return e && !columnRigLabel(site, e); })) entries.push({ label: 'No rig', color: NO_RIG_COLOR });
        return { entries };
      }
      case 'builds':
        return { entries: buildSummary(asOf).rows.map((r) => ({ label: `${r.label}  ${r.n}/${r.total} (${r.pct}%)`, color: r.color })) };
      default:
        return {
          entries: [
            { label: 'Not started', color: gray },
            { label: 'Poured', color: STATUS_COLOR.poured },
            { label: 'Cut confirmed', color: STATUS_COLOR.confirmed, mark: '✕' },
            { label: 'Cut failed', color: STATUS_COLOR.failed, mark: '!' },
            { label: 'Cut N/A', color: STATUS_COLOR.na, mark: '—' },
          ],
        };
    }
  }

  const findIn = (list: MapGroup[], id: string) => {
    const k = normKey(id);
    return list.find((g) => g.itemIds.some((c) => normKey(c) === k)) || null;
  };
  const standard = groups.filter((g) => !isPhase(g));
  const phases = groups.filter(isPhase);
  /** The point's standard production group. */
  const groupOf = (id: string) => findIn(standard, id);
  /** The point's phase. */
  const phaseOf = (id: string) => findIn(phases, id);

  return {
    plan, placed, allPoints, groups, usesRigs, labels,
    entry, point, status, visual, color, subLines, buildLabel, buildSummary, hasTargets,
    completionDay, elevation, remaining, recordedDepth, targetText,
    dayPalette, elevationPalette, remainingPalette, rigColor,
    productionOrder, orderChains, legend, groupOf, phaseOf, standardGroups: standard, phases,
    csvDepthTotal: () => allPoints.reduce((s, p) => s + (typeof p.depth === 'number' ? p.depth : 0), 0),
  };
}

export type MapModel = ReturnType<typeof createMapModel>;

/** Work day of the latest record for a point, for "as of" exports. */
export function completionDayAsOf(columns: ColumnRecord[], asOf: DayKey) {
  const byId = new Map(uniqueCompleted(columns, asOf).map((e) => [normKey(e.itemId), e] as const));
  return {
    entry: (id: string) => byId.get(normKey(id)) || null,
    day: (id: string) => { const e = byId.get(normKey(id)); return e ? columnWorkDay(e) : ''; },
  };
}

/* ---------------- phases ---------------- */
export const isPhase = (g: MapGroup) => g.kind === 'phase';

/**
 * What the maps show with some phases switched off: points in a hidden phase (and the hidden
 * phase outlines) are left out. Standard groups stay, outlined around their visible points.
 */
export function withHiddenPhases(plan: SitePlan, groups: MapGroup[], hidden: string[]): { plan: SitePlan; groups: MapGroup[] } {
  const off = new Set(hidden);
  const hiddenPhases = groups.filter((g) => isPhase(g) && off.has(g.id));
  if (!hiddenPhases.length) return { plan, groups };
  const gone = new Set(hiddenPhases.flatMap((g) => g.itemIds.map(normKey)));
  const keep = (p: MapPoint) => !gone.has(normKey(p.itemId));
  return {
    plan: { ...plan, points: plan.points.filter(keep), unplaced: plan.unplaced.filter(keep) },
    groups: groups.filter((g) => !(isPhase(g) && off.has(g.id))),
  };
}
