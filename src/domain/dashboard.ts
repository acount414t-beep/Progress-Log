import type { ColumnRecord, DashSettings, DayKey, MapGroup, NoteRecord, Site, SitePlan, TestCounts, TruckRecord } from '../db/types';
import { formatDay, localDay, todayDay } from '../lib/format';
import { normKey } from '../lib/ids';
import { depthMetres, fmtQty } from '../lib/numbers';
import { columnRigLabel, columnWorkDay, columnsUseRigs, installationDurationMs, rigLabels, uniqueCompleted } from './columns';
import { createMapModel } from './map';
import { deliveredTotals, truckAverages, truckDay, type Delivered, type TruckAverages } from './trucks';

export const DASH_TARGET_COUNT = 3;
export const DASH_TESTS = [
  { key: 'slt' as const, label: 'SLTs' },
  { key: 'cpt' as const, label: 'CPTs/DCPTs' },
];

export const defaultDashSettings = (): DashSettings => ({ depthUnit: 'm', targets: Array(DASH_TARGET_COUNT).fill('') });
export const emptyTestCounts = (): TestCounts => ({ slt: {}, cpt: {} });

export function siteTotals(site: Site | null | undefined) {
  const saved = (site && site.totals) || {};
  const out: Record<'metres' | 'columns' | 'slts' | 'cpts' | 'strokes', number | null> = { metres: null, columns: null, slts: null, cpts: null, strokes: null };
  (Object.keys(out) as (keyof typeof out)[]).forEach((k) => {
    const n = parseFloat(String(saved[k] ?? ''));
    out[k] = n > 0 ? n : null;
  });
  return out;
}

export function testCountOn(counts: TestCounts, key: 'slt' | 'cpt', day: DayKey) {
  return counts[key][day] || 0;
}
export function testCountToDate(counts: TestCounts, key: 'slt' | 'cpt', asOf?: DayKey) {
  return Object.entries(counts[key]).filter(([d]) => !asOf || d <= asOf).reduce((s, [, n]) => s + (n || 0), 0);
}

export function avgInstallation(list: ColumnRecord[]) {
  const d = list.map(installationDurationMs).filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms > 0);
  return { ms: d.length ? d.reduce((a, b) => a + b, 0) / d.length : null, n: d.length };
}

export const rateUnit = (nouns = 'Columns') => (nouns === 'Columns' ? 'cols/day' : `${nouns.toLowerCase()}/day`);

export function formatWorkDays(remaining: number | null, rate: number, nouns = 'Columns') {
  if (remaining === null) return { days: '—', note: 'Set a total' };
  if (remaining === 0) return { days: 'Done', note: `All ${nouns.toLowerCase()} complete` };
  if (!(rate > 0)) return { days: '—', note: 'Needs a rate' };
  return { days: String(Math.ceil(remaining / rate)), note: `${remaining} remaining` };
}

export interface DashInput {
  site: Site | null;
  columns: ColumnRecord[];
  trucks: TruckRecord[];
  notes: NoteRecord[];
  plan: SitePlan;
  groups: MapGroup[];
  testCounts: TestCounts;
  settings: DashSettings;
  currentElevation: number | null;
  /** Blank or a future day means today. */
  asOf?: DayKey;
  /** Plural name of work items on this site ("Columns" by default). */
  nouns?: string;
}

export interface DashRow { label: string; today: string; toDate: string; total: string; remaining: string; remainingDone: boolean }

export function dashboardSnapshot(input: DashInput) {
  const { site, columns, trucks, notes, plan, groups, testCounts, settings } = input;
  const nouns = input.nouns || 'Columns';
  const today = todayDay();
  const asOf = input.asOf && input.asOf < today ? input.asOf : today;
  const isToday = asOf === today;
  const dayHeading = isToday ? 'Today' : formatDay(asOf, { month: 'short', day: 'numeric' });
  const unit = settings.depthUnit;
  const model = createMapModel({ site, columns, plan, groups, currentElevation: input.currentElevation, depthUnit: unit });

  const completed = uniqueCompleted(columns, asOf);
  const todays = completed.filter((e) => columnWorkDay(e) === asOf);
  const sum = (list: ColumnRecord[], fn: (e: ColumnRecord) => number | null) => list.reduce((s, e) => s + (fn(e) || 0), 0);
  const totals = siteTotals(site);
  const pointsTotal = model.allPoints.length;
  const total = totals.columns && totals.columns > 0 ? Math.round(totals.columns) : pointsTotal;
  const doneCount = completed.length;
  const remaining = total > 0 ? Math.max(0, total - doneCount) : null;
  const pct = total > 0 ? Math.min(100, (doneCount / total) * 100) : 0;
  const csvMetres = model.csvDepthTotal();
  const metres = (n: number) => n.toFixed(1);
  const whole = (n: number) => String(Math.round(n));
  const strokes = (e: ColumnRecord) => e.strokes;

  const raw = [
    { label: nouns, today: todays.length, toDate: doneCount, total: total > 0 ? total : null, fmt: whole },
    { label: 'Linear metres', today: sum(todays, (e) => depthMetres(e.depth, unit)), toDate: sum(completed, (e) => depthMetres(e.depth, unit)), total: totals.metres ?? (csvMetres > 0 ? csvMetres : null), fmt: metres },
    { label: 'Strokes/ Buckets', today: sum(todays, strokes), toDate: sum(completed, strokes), total: totals.strokes, fmt: whole },
    ...DASH_TESTS.map(({ key, label }) => ({ label, today: testCountOn(testCounts, key, asOf), toDate: testCountToDate(testCounts, key, asOf), total: totals[`${key}s` as 'slts' | 'cpts'], fmt: whole })),
  ];
  const rows: DashRow[] = raw.map((r) => {
    const left = r.total === null ? null : Math.max(0, r.total - r.toDate);
    return { label: r.label, today: r.fmt(r.today), toDate: r.fmt(r.toDate), total: r.total === null ? '—' : r.fmt(r.total), remaining: left === null ? '—' : r.fmt(left), remainingDone: left === 0 };
  });

  const workDays = new Set(completed.map(columnWorkDay).filter(Boolean)).size;
  const avgRate = workDays ? doneCount / workDays : 0;

  const rowFor = (g: MapGroup): DashRow => {
    const ids = new Set(g.itemIds.map(normKey));
    const done = completed.filter((e) => ids.has(normKey(e.itemId)));
    const left = Math.max(0, ids.size - done.length);
    return {
      label: g.name, today: String(done.filter((e) => columnWorkDay(e) === asOf).length), toDate: String(done.length),
      total: String(ids.size), remaining: String(left), remainingDone: left === 0,
    };
  };
  const groupRows: DashRow[] = groups.filter((g) => g.kind !== 'phase').map(rowFor);
  const phaseRows: DashRow[] = groups.filter((g) => g.kind === 'phase').map(rowFor);

  let rigRows: { label: string; today: string; toDate: string; metres: string; avgBuild: { ms: number | null; n: number } }[] | null = null;
  if (columnsUseRigs(site, columns)) {
    const by = new Map<string, ColumnRecord[]>(rigLabels(site, columns).map((l) => [l, []]));
    const none: ColumnRecord[] = [];
    completed.forEach((e) => {
      const l = columnRigLabel(site, e);
      if (!l) { none.push(e); return; }
      if (!by.has(l)) by.set(l, []);
      by.get(l)!.push(e);
    });
    const list = [...by].map(([label, items]) => ({ label, items }));
    if (none.length) list.push({ label: 'No rig', items: none });
    rigRows = list.map(({ label, items }) => ({
      label,
      today: String(items.filter((e) => columnWorkDay(e) === asOf).length),
      toDate: String(items.length),
      metres: items.reduce((s, e) => s + depthMetres(e.depth, unit), 0).toFixed(1),
      avgBuild: avgInstallation(items),
    }));
  }

  const fuelOrder = ['Diesel', 'Gas', 'DEF'];
  const fuelMap = new Map<string, { label: string; today: number; toDate: number }>();
  const matMap = new Map<string, { label: string; today: number; toDate: number }>();
  notes.forEach((n) => {
    const day = localDay(n.createdAt);
    if (!day || day > asOf) return;
    if (n.kind === 'fuel') {
      const litres = typeof n.litres === 'number' && Number.isFinite(n.litres) ? n.litres : 0;
      const type = n.fuelType || 'Diesel';
      const row = fuelMap.get(type) || { label: type, today: 0, toDate: 0 };
      row.toDate += litres;
      if (day === asOf) row.today += litres;
      fuelMap.set(type, row);
    } else if (n.kind === 'material') {
      const name = (n.material || '').trim();
      if (!name) return;
      const u = n.unit || '';
      const qty = typeof n.quantity === 'number' && Number.isFinite(n.quantity) ? n.quantity : 0;
      const key = `${normKey(name)}|${u}`;
      const row = matMap.get(key) || { label: `${name}${u ? ' (' + u + ')' : ''}`, today: 0, toDate: 0 };
      row.toDate += qty;
      if (day === asOf) row.today += qty;
      matMap.set(key, row);
    }
  });
  const fuel = [...fuelMap.values()].filter((r) => r.toDate > 0)
    .sort((a, b) => (fuelOrder.indexOf(a.label) + 1 || 99) - (fuelOrder.indexOf(b.label) + 1 || 99) || a.label.localeCompare(b.label))
    .map((r) => ({ label: r.label, today: `${fmtQty(r.today)} L`, toDate: `${fmtQty(r.toDate)} L` }));
  const material = [...matMap.values()].filter((r) => r.toDate > 0)
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
    .map((r) => ({ label: r.label, today: fmtQty(r.today), toDate: fmtQty(r.toDate) }));

  const trucksToDate = trucks.filter((t) => truckDay(t) <= asOf);
  const trucksToday = trucksToDate.filter((t) => truckDay(t) === asOf);
  const truck: { today: TruckAverages; toDate: TruckAverages; deliveredToday: Delivered; deliveredToDate: Delivered } | null = trucksToDate.length
    ? { today: truckAverages(trucksToday), toDate: truckAverages(trucksToDate), deliveredToday: deliveredTotals(trucksToday), deliveredToDate: deliveredTotals(trucksToDate) }
    : null;

  const buildTime = (() => {
    const toDate = avgInstallation(completed);
    return toDate.n ? { today: avgInstallation(todays), toDate } : null;
  })();

  const fromCsv: string[] = [];
  if (!(totals.columns && totals.columns > 0) && plan.points.length) fromCsv.push(`${nouns.toLowerCase()} (${pointsTotal} points)`);
  if (totals.metres === null && csvMetres > 0) fromCsv.push(`linear metres (${csvMetres.toFixed(1)} m of depths)`);
  const hint = fromCsv.length
    ? `Map CSV sets the total for ${fromCsv.join(' and ')}. Other totals come from Site Setup, which overrides the CSV.`
    : plan.points.length || (totals.columns && totals.columns > 0)
      ? 'Totals come from Site Setup.'
      : 'Set totals in Site Setup or upload a map CSV to see what is remaining.';

  const projections = [
    { title: 'Average to date', rate: avgRate, rateText: workDays ? `${avgRate.toFixed(1)} ${rateUnit(nouns).replace('/', ' / ')} · ${workDays} day${workDays === 1 ? '' : 's'}` : 'No completed days yet', ...formatWorkDays(remaining, avgRate, nouns) },
    ...settings.targets.map((t, i) => {
      const rate = parseFloat(t);
      return { title: `Target ${i + 1}`, rate, rateText: Number.isFinite(rate) && rate > 0 ? `${rate} ${rateUnit(nouns)}` : '—', ...formatWorkDays(remaining, rate, nouns) };
    }),
  ];

  return {
    asOf, isToday, dayHeading, total, doneCount, remaining, pct, avgRate, workDays,
    progressText: total > 0 ? `${doneCount} of ${total} complete · ${pct.toFixed(pct >= 10 ? 0 : 1)}%` : 'Upload a map CSV or set totals in Site Setup',
    rows, groups: groupRows, phases: phaseRows, rigs: rigRows, fuel, material, truck, buildTime,
    builds: model.hasTargets ? model.buildSummary(asOf) : null,
    projections, hint,
    pinned: notes.filter((n) => n.pinned),
  };
}

export type DashSnapshot = ReturnType<typeof dashboardSnapshot>;

/** "Today" strip on the Production tab. */
export function todayStrip(columns: ColumnRecord[]) {
  const today = todayDay();
  const list = columns.filter((c) => localDay(c.createdAt) === today);
  const strokes = list.reduce((s, c) => s + (c.strokes || 0), 0);
  const d = list.map(installationDurationMs).filter((x): x is number => !!x);
  return { count: list.length, strokes, avgMs: d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0 };
}
