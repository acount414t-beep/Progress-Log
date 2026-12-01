// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildTemplate, TEMPLATES } from './templates';
import { isExampleRow, readTableFile, readUploadText } from '../lib/sheetFile';
import { toCsv } from '../lib/csv';
import { parseMaterialsCsv, parseOperatorsCsv, parseSitePlanCsv, planColumnImport, planNotesImport, planTruckImport } from '../domain/csvImports';
import { fitGeoref } from '../domain/georef';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const tpl = (key: string) => TEMPLATES.find((t) => t.key === key)!;
async function templateFile(key: string) {
  const t = tpl(key);
  return new File([(await buildTemplate(t)) as Uint8Array<ArrayBuffer>], t.file, { type: XLSX });
}
/** The template's rows as a user would fill them in: example rows with the EXAMPLE marker removed. */
async function filledIn(key: string) {
  const rows = await readTableFile(await templateFile(key));
  return rows.map((r) => r.map((c) => c.replace(/^EXAMPLE( — |-| )/, '')));
}

describe('upload templates', () => {
  it('every template has its headings in row 1 and the guide sheet', async () => {
    for (const t of TEMPLATES) {
      const rows = await readTableFile(await templateFile(t.key));
      expect(rows[0]).toEqual(t.cols.map((c) => c.name));
      expect(rows.length - 1).toBe(t.examples.length);
      expect(rows.slice(1).every(isExampleRow)).toBe(true);
    }
  });

  it('an untouched template is refused with a clear message (examples are never imported)', async () => {
    for (const t of TEMPLATES) {
      await expect(readUploadText(await templateFile(t.key))).rejects.toThrow(/only has the template’s EXAMPLE rows/);
    }
  });

  it('example rows mixed with real rows: only the real rows come through', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTemplate(tpl('operators'))).buffer as ArrayBuffer);
    wb.worksheets[0].addRow(['Sam Lee']);
    const file = new File([new Uint8Array(await wb.xlsx.writeBuffer())], 'ops.xlsx', { type: XLSX });
    expect(parseOperatorsCsv(await readUploadText(file))).toEqual(['Sam Lee']);
  });

  it('site coordinates: example rows parse as a survey plan with a working street-map fit', async () => {
    const p = parseSitePlanCsv(toCsv(await filledIn('site')));
    expect(p.mode).toBe('survey');
    expect(p.points.length).toBe(5);
    expect(p.control.length).toBe(5);
    expect(p.control.filter((c) => c.ref).map((c) => c.id)).toEqual(['PROP1']);
    expect(p.groups?.map((g) => g.name).sort()).toEqual(['Block A', 'Block B']);
    expect(p.phases?.map((g) => `${g.name}:${g.itemIds.length}`).sort()).toEqual(['Phase 1:3', 'Phase 2:2']);
    const fit = fitGeoref(p.control);
    expect(fit.ok && fit.geo.maxError < 0.05).toBe(true);
  });

  it('completed columns, notes, trucks, operators and materials examples all import', async () => {
    const cols = planColumnImport(toCsv(await filledIn('columns')), [], [{ id: 'r1', name: 'Rig 1' } as never]);
    expect(cols.records.map((r) => [r.itemId, r.rigName, r.strokes, r.waterCut?.status ?? null, r.durationMs])).toEqual([
      ['C101', 'Rig 1', 14, 'completed', 37 * 60000], ['C102', 'Rig 1', 13, null, 35 * 60000],
    ]);
    const notes = planNotesImport(toCsv(await filledIn('notes')), [], null);
    expect(notes.notes.map((n) => n.kind)).toEqual(['weather', 'fuel', 'material', 'note']);
    expect(notes.notes[0]).toMatchObject({ tempHigh: 7, tempLow: -1, sky: 'Overcast', wind: 'Low', precip: 'Rain', precipMm: 4, visibility: 'Med', warnings: [] });
    expect(notes.notes[1]).toMatchObject({ litres: 220, fuelType: 'Diesel', equipment: 'Rig 1' });
    expect(notes.notes[2]).toMatchObject({ material: 'Crushed gravel', quantity: 30, unit: 't' });
    expect(notes.notes[3]).toMatchObject({ pinned: true });
    const trucks = planTruckImport(await filledIn('trucks'), []);
    expect(trucks.trucks.map((t) => [t.truckId, t.size, t.sizeUnit])).toEqual([['4512', 10, 'm3'], ['4519', 9, 'm3']]);
    expect(parseOperatorsCsv(toCsv(await filledIn('operators')))).toEqual(['Jane Smith', 'Raj Patel']);
    expect(parseMaterialsCsv(toCsv(await filledIn('materials')))).toEqual([{ name: 'Crushed gravel', unit: 't' }, { name: 'Clear stone', unit: 'm³' }]);
  });
});

describe('Excel files re-saved by other programs', () => {
  it('reads a template after another app re-saved it with its notes (comments)', async () => {
    // @ts-ignore -- node built-in; this test file runs in the node environment
    const { readFileSync } = await import('node:fs');
    // Saved by openpyxl, which puts notes in xl/comments/comment1.xml — a layout ExcelJS can't read.
    const f = new URL('./__fixtures__/resaved-site-template.xlsx', import.meta.url);
    const rows = await readTableFile(new File([readFileSync(f)], 'filled-site.xlsx', { type: XLSX }));
    expect(rows[0][0]).toBe('ID');
    expect(parseSitePlanCsv(toCsv(rows)).points.length).toBe(5);
  });
});
