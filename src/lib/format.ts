import type { DayKey } from '../db/types';

export const pad = (n: number) => n.toString().padStart(2, '0');

export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function fmtClock(iso: string | number | Date | null | undefined): string {
  if (iso == null) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(iso: string | number | Date | null | undefined): string {
  if (iso == null) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export function fmtDateTime(iso: string | null | undefined) {
  return iso ? `${fmtDate(iso)} ${fmtClock(iso)}` : '';
}

/** Local calendar day (YYYY-MM-DD) of a timestamp. */
export function localDay(iso: string | number | Date | null | undefined): DayKey {
  if (iso == null || iso === '') return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayDay(): DayKey {
  return localDay(new Date());
}

/** Noon on a local day, so formatting never slips a day across time zones. */
export function dayToDate(day: DayKey): Date {
  return new Date(`${day}T12:00:00`);
}

export function formatDay(day: DayKey, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) {
  return dayToDate(day).toLocaleDateString([], opts);
}

export function formatDayLabel(day: DayKey): string {
  if (!day) return 'No date';
  const pretty = formatDay(day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return day === todayDay() ? `Today · ${pretty}` : pretty;
}

/** Value for <input type="datetime-local">. */
export function datetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocal(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function plural(n: number, singular: string, pluralWord = singular + 's') {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

export function slug(text: string, fallback = 'site') {
  return (text || fallback).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || fallback;
}

/** "<site>-<date>" used in exported file names. */
export function fileStamp(siteName: string, day?: DayKey | null) {
  return `${slug(siteName)}-${day || todayDay()}`;
}

export function exportRangeLabel(day?: DayKey | null) {
  return day ? formatDay(day) : 'All records';
}
