import { parseCsvRows, readFileText, toCsv } from './csv';

/** Rows of text from a .csv or .xlsx file (first sheet). */
export async function readTableFile(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name) || file.type.includes('spreadsheetml')) {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const clean = await withoutComments(new Uint8Array(await file.arrayBuffer()));
    await wb.xlsx.load(clean.buffer.slice(clean.byteOffset, clean.byteOffset + clean.byteLength) as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('That workbook has no sheets.');
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const out: string[] = [];
      row.eachCell({ includeEmpty: true }, (c, col) => { out[col - 1] = cellText(c.value); });
      rows.push(Array.from(out, (v) => v ?? ''));
    });
    return rows;
  }
  return parseCsvRows(await readFileText(file));
}

/** Template example rows: any cell starting with the word EXAMPLE. */
export const isExampleRow = (row: string[]) => row.some((c) => /^EXAMPLE\b/i.test((c || '').trim()));

/** Drop template EXAMPLE rows; if that leaves nothing to import, say so plainly. */
export function dropExampleRows(rows: string[][]): string[][] {
  const kept = rows.filter((r) => !isExampleRow(r));
  const hasData = kept.slice(1).some((r) => r.some((c) => (c || '').trim()));
  if (kept.length < rows.length && !hasData) {
    throw new Error('This file only has the template’s EXAMPLE rows. Add your own rows (or take “EXAMPLE” off the sample rows) and upload it again.');
  }
  return kept;
}

/**
 * An uploaded .csv or .xlsx (e.g. a downloaded template) as CSV text for the importers,
 * with template EXAMPLE rows removed.
 */
export async function readUploadText(file: File): Promise<string> {
  if (!/\.xlsx$/i.test(file.name) && !file.type.includes('spreadsheetml')) {
    const text = await readFileText(file);
    const rows = parseCsvRows(text);
    return rows.some(isExampleRow) ? toCsv(dropExampleRows(rows)) : text;
  }
  return toCsv(dropExampleRows(await readTableFile(file)));
}

/**
 * Cell notes/comments aren't needed for uploads, and Excel, Google Sheets and LibreOffice store them
 * differently — the Excel reader can choke on some of those layouts. Strip them before reading.
 */
async function withoutComments(bytes: Uint8Array): Promise<Uint8Array> {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { return bytes; }
  const isNotePart = (name: string) => /(^|\/)comments[^/]*\.xml$|\.vml$|(^|\/)threadedComments\/|(^|\/)persons\//i.test(name);
  if (!Object.keys(files).some(isNotePart)) return bytes;
  const out: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) {
    if (isNotePart(name)) continue;
    if (/\.rels$/i.test(name)) {
      out[name] = strToU8(strFromU8(data).replace(/<Relationship\b[^>]*Type="[^"]*\/(comments|vmlDrawing|threadedComment|person)"[^>]*\/>/gi, ''));
    } else if (/^xl\/worksheets\/[^/]+\.xml$/i.test(name)) {
      out[name] = strToU8(strFromU8(data).replace(/<legacyDrawing\b[^>]*\/>/gi, ''));
    } else if (name === '[Content_Types].xml') {
      out[name] = strToU8(strFromU8(data).replace(/<Override\b[^>]*PartName="[^"]*(comments[^"]*\.xml|\.vml|threadedComments[^"]*|persons[^"]*)"[^>]*\/>/gi, ''));
    } else out[name] = data;
  }
  return zipSync(out);
}

const pad = (n: number) => String(n).padStart(2, '0');

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    // Excel stores a time-only cell as a date on 30 Dec 1899.
    if (v.getUTCFullYear() < 1901) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
    const hasTime = v.getUTCHours() || v.getUTCMinutes();
    return hasTime
      ? `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`
      : `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  }
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((t) => t.text).join('');
    if (o.result !== undefined) return cellText(o.result);
    if (o.text !== undefined) return String(o.text);
  }
  return String(v).trim();
}
