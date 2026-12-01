import type { NoteKind, NoteRecord } from '../db/types';
import { localDay, todayDay } from '../lib/format';

export const NOTE_KINDS: Record<NoteKind, string> = { note: 'Note', fuel: 'Fuel', material: 'Material', weather: 'Weather' };
export const FUEL_TYPES = ['Diesel', 'Gas', 'DEF'];
export const MATERIAL_UNITS = ['t', 'm³', 'loads'];
export const WX_WARNINGS = ['UV', 'Smoke', 'Storms', 'Floods', 'Fire'];
export const WX_WIND_LEVELS = ['N/A', 'Low', 'Med', 'High', 'Shutdown (50km)'];
export const WX_VIS_LEVELS = ['Low', 'Med', 'Clear'];
export const WX_SKY = ['Clear', 'Partly cloudy', 'Overcast', 'Fog'];
export const WX_PRECIP = ['None', 'Rain', 'Snow', 'Mix'];
export const NOTE_PHOTO_MAX = 8;
export const WEATHER_SNOOZE_MS = 20 * 60 * 1000;

export const noteKindOf = (n: NoteRecord): NoteKind => (NOTE_KINDS[n.kind] ? n.kind : 'note');

export function weatherTempLabel(n: NoteRecord) {
  const high = n.tempHigh ?? null;
  const low = n.tempLow ?? null;
  if (high != null && low != null) return `H ${high}°C / L ${low}°C`;
  if (high != null) return `H ${high}°C`;
  if (low != null) return `L ${low}°C`;
  return '';
}

/** Wind strength only (wind direction is no longer recorded or shown; older notes may still store it). */
export function weatherWindLabel(n: NoteRecord) {
  if (n.wind == null || n.wind === '') return '';
  if (WX_WIND_LEVELS.includes(String(n.wind))) return String(n.wind);
  return `${n.wind} km/h`;
}

export function weatherVisLabel(n: NoteRecord) {
  if (n.visibility == null || n.visibility === '') return '';
  return WX_VIS_LEVELS.includes(String(n.visibility)) ? String(n.visibility) : `${n.visibility} km`;
}

export function weatherPrecipLabel(n: NoteRecord) {
  if (!n.precip || n.precip === 'None') return '';
  return n.precipMm != null ? `${n.precip} ${n.precipMm} mm` : n.precip;
}

/** One-line description of fuel, material and weather entries. */
export function noteSummary(n: NoteRecord) {
  if (n.kind === 'fuel') return `${n.litres} L ${n.fuelType || ''}${n.equipment ? ' — ' + n.equipment : ''}`.trim();
  if (n.kind === 'material') return `${n.quantity} ${n.unit || ''} ${n.material || ''}`.replace(/\s+/g, ' ').trim();
  if (n.kind === 'weather') {
    const bits: string[] = [];
    const temp = weatherTempLabel(n);
    const wind = weatherWindLabel(n);
    const precip = weatherPrecipLabel(n);
    const vis = weatherVisLabel(n);
    if (temp) bits.push(temp);
    if (n.sky) bits.push(n.sky);
    if (wind && wind !== 'N/A') bits.push(wind);
    if (precip) bits.push(precip);
    if (vis) bits.push(vis);
    if (n.warnings && n.warnings.length) bits.push(n.warnings.join(', '));
    return bits.join(' · ');
  }
  return '';
}

export function todaysWeather(notes: NoteRecord[]) {
  const today = todayDay();
  return notes.find((n) => n.kind === 'weather' && localDay(n.createdAt) === today) || null;
}

/** Used to skip rows already in the log when importing a notes CSV. */
export function noteMatchKey(n: Pick<NoteRecord, 'kind' | 'createdAt' | 'text'> & Partial<NoteRecord>) {
  const d = new Date(n.createdAt);
  return [n.kind, localDay(n.createdAt), d.getHours(), d.getMinutes(), noteSummary(n as NoteRecord), (n.text || '').trim()].join('|');
}
