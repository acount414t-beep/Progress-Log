export const EXPORT_DISCLAIMER = 'Field notes — unverified. Subject to error; secondary check required before use.';

export function isDisclaimerText(text: unknown) {
  const t = String(text || '').trim().replace(/^"+|"+$/g, '').replace(/\s+/g, ' ');
  return t === EXPORT_DISCLAIMER || /^field notes\s*[—–-]\s*unverified/i.test(t);
}

export function isDisclaimerRow(row: string[] | string) {
  const cells = Array.isArray(row) ? row : [row];
  const filled = cells.map((c) => String(c || '').trim()).filter(Boolean);
  if (!filled.length) return false;
  return filled.every(isDisclaimerText) || isDisclaimerText(filled.join(' '));
}

export function csvEscape(v: unknown) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(rows: unknown[][]) {
  return rows.map((r) => r.map(csvEscape).join(',')).join('\n');
}

/** Disclaimer line above and below, like every Column Log export. */
export function withDisclaimer(csv: string) {
  const line = csvEscape(EXPORT_DISCLAIMER);
  const body = String(csv || '').replace(/^﻿/, '').replace(/\s+$/, '');
  return line + '\n' + body + '\n' + line + '\n';
}

/** Full CSV parser: quoted cells, embedded commas/newlines, BOM, blank rows and disclaimer rows dropped. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(cell.trim()); cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows.filter((r) => !isDisclaimerRow(r));
}

export function normalizeHeader(h: unknown) {
  return String(h || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Exact alias match first (in alias order), then the first header containing any alias. */
export function findHeader(headers: string[], aliases: string[], skip: number[] = []): number {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const idx = normalized.findIndex((h, i) => h === alias && !skip.includes(i));
    if (idx !== -1) return idx;
  }
  return normalized.findIndex((h, i) => !skip.includes(i) && aliases.some((a) => h.includes(a)));
}

export function readFileText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('The file could not be read as text.')));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsText(file, 'UTF-8');
  });
}

/** Date-only values are local calendar days (noon), not UTC midnight. */
export function parseImportDate(value: string | undefined): Date {
  if (value) {
    const raw = String(value).trim();
    const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (ymd) return new Date(+ymd[1], +ymd[2] - 1, +ymd[3], 12, 0, 0);
    const parsed = new Date(raw);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
}

export function parseImportDateTime(dayValue: string | undefined, timeValue: string | undefined): Date | null {
  if (!timeValue) return null;
  const direct = new Date(timeValue);
  if (!isNaN(direct.getTime()) && /[-/T]/.test(timeValue)) return direct;
  const match = String(timeValue).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return null;
  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  const second = parseInt(match[3] || '0', 10);
  const period = (match[4] || '').toUpperCase();
  if (period === 'PM' && hour < 12) hour += 12;
  if (period === 'AM' && hour === 12) hour = 0;
  const day = parseImportDate(dayValue);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, second);
}
