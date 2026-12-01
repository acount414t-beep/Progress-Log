import type { TruckRecord } from '../db/types';
import { localDay } from '../lib/format';

export const TRUCK_SIZE_UNITS = { m3: 'm³', t: 't' } as const;

export function truckSizeLabel(e: Pick<TruckRecord, 'size' | 'sizeUnit'>) {
  if (typeof e.size !== 'number' || !Number.isFinite(e.size)) return '';
  return `${Number(e.size.toFixed(2))} ${TRUCK_SIZE_UNITS[e.sizeUnit] || TRUCK_SIZE_UNITS.m3}`;
}

export function spanMs(start: string | null | undefined, end: string | null | undefined): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export const truckDay = (t: TruckRecord) => localDay(t.arrival || t.recordDate || t.createdAt);

/** Total delivered by logged trucks, per unit (only trucks with a size count). */
export interface Delivered { m3: number; t: number; m3N: number; tN: number }
export function deliveredTotals(trucks: TruckRecord[]): Delivered {
  const out: Delivered = { m3: 0, t: 0, m3N: 0, tN: 0 };
  trucks.forEach((tr) => {
    if (typeof tr.size !== 'number' || !Number.isFinite(tr.size)) return;
    if (tr.sizeUnit === 't') { out.t += tr.size; out.tN++; } else { out.m3 += tr.size; out.m3N++; }
  });
  return out;
}
export const fmtAmount = (v: number) => String(Math.round(v * 100) / 100);

export interface TruckAverages {
  count: number;
  strokes: number | null; strokesN: number;
  onSite: number | null; onSiteN: number;
  pump: number | null; pumpN: number;
}

export function truckAverages(trucks: TruckRecord[]): TruckAverages {
  const avg = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const strokes = trucks.map((t) => t.strokes).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  const onSite = trucks.map((t) => spanMs(t.arrival, t.departure)).filter((n): n is number => n !== null);
  const pump = trucks.map((t) => spanMs(t.pumpStart, t.pumpEnd)).filter((n): n is number => n !== null);
  return {
    count: trucks.length,
    strokes: avg(strokes), strokesN: strokes.length,
    onSite: avg(onSite), onSiteN: onSite.length,
    pump: avg(pump), pumpN: pump.length,
  };
}
