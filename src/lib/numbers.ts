/** First number in a string like "El. 105.3" or "24.5 ft"; null if none. */
export function parseNumberLoose(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const match = String(raw).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = parseFloat(match[0]);
  return Number.isFinite(value) ? value : null;
}

/** Depths are lengths; some imports store them negative ("-13.01"), so use the magnitude. */
export function depthValue(depth: unknown): number | null {
  const v = parseNumberLoose(depth);
  return v === null ? null : Math.abs(v);
}

/**
 * Depth in metres. Text that says ft/feet/' is feet; text that says m is
 * metres; plain numbers use the site's chosen unit.
 */
export function depthMetres(depth: unknown, unitlessUnit: 'm' | 'ft' = 'm'): number {
  const value = depthValue(depth);
  if (value === null) return 0;
  const text = String(depth).toLowerCase();
  const saysFeet = /ft|feet|foot|'/.test(text);
  const saysMetres = /\bm\b|metre|meter|\dm/.test(text);
  const isFeet = saysFeet || (!saysMetres && unitlessUnit === 'ft');
  return isFeet ? value * 0.3048 : value;
}

export const elevationKey = (value: number) => Math.round(value * 1000);

export function formatElevation(value: number | null | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return '';
  return String(Number(Number(value).toFixed(3)));
}

export function formatElevationDelta(value: number) {
  const rounded = Number(Number(value).toFixed(3));
  if (!Number.isFinite(rounded) || rounded === 0) return '0';
  return (rounded > 0 ? '+' : '') + String(rounded);
}

export const formatMetres = (value: number) => `${formatElevation(value)} m`;

export function fmtQty(n: number) {
  if (!Number.isFinite(n) || n === 0) return '0';
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

export function parseIntOrNull(text: unknown): number | null {
  const s = String(text ?? '').trim();
  if (s === '') return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

export function parseFloatOrNull(text: unknown): number | null {
  const s = String(text ?? '').trim();
  if (s === '') return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}
