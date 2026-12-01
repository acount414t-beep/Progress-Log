import { saveFile } from '../platform/files';
import { withBusy, toast } from '../state/ui';
import { FUEL_TYPES, MATERIAL_UNITS, NOTE_KINDS, WX_PRECIP, WX_SKY, WX_VIS_LEVELS, WX_WARNINGS, WX_WIND_LEVELS } from '../domain/notes';

/*
 * Blank-but-guided Excel templates for every upload in the app. Sheet 1 is the template (headings
 * in row 1, a few example rows); sheet 2 explains each column. Upload the .xlsx directly, or save
 * it as CSV. Rows with any cell starting "EXAMPLE" are skipped on upload (see readUploadText).
 */

interface Col { name: string; need: string; what: string; width?: number; list?: string[] }
export interface Template { key: string; title: string; file: string; intro: string; cols: Col[]; examples: (string | number)[][]; tips?: string[] }

const W = WX_WARNINGS.join(', ');

export const TEMPLATES: Template[] = [
  {
    key: 'site', title: 'Site coordinates (Map tab)', file: 'template-site-coordinates.xlsx',
    intro: 'Survey points for the Map tab. Northing/Easting places every point on the site plot. Fill in Latitude/Longitude on two or more rows (ideally the four corners) to also show the grid on the street map; leave them blank on all other rows.',
    cols: [
      { name: 'ID', need: 'Yes', what: 'Point / column ID, e.g. C-101. Must be unique.', width: 17 },
      { name: 'Northing', need: 'Yes', what: 'Survey northing (metres or feet — any grid).', width: 14 },
      { name: 'Easting', need: 'Yes', what: 'Survey easting, same grid and units as Northing.', width: 14 },
      { name: 'Latitude', need: 'Corners only', what: 'Decimal degrees (e.g. 49.2567009). Only on control rows such as the site corners.', width: 14 },
      { name: 'Longitude', need: 'Corners only', what: 'Decimal degrees, negative west of Greenwich (e.g. -123.1236843).', width: 14 },
      { name: 'Type', need: 'No', what: 'ref = a reference point only (e.g. a property corner): used to place the grid, not a site point. Leave blank for normal points.', width: 9, list: ['ref'] },
      { name: 'Elevation', need: 'No', what: 'Ground / pad elevation, for the Elevations tab and the By Elevation map.', width: 11 },
      { name: 'Target', need: 'No', what: 'Target depth, for the Builds map view.', width: 9 },
      { name: 'Depth', need: 'No', what: 'Design depth, for the linear-metre total on the dashboard.', width: 9 },
      { name: 'Group', need: 'No', what: 'Production group name; points with the same name become one group.', width: 14 },
      { name: 'Phase', need: 'No', what: 'Construction phase (e.g. Phase 1). Phases can be shown or hidden on the maps. A point can have a Group and a Phase.', width: 11 },
    ],
    examples: [
      ['EXAMPLE-C1', 5456000, 491000, 49.2567009, -123.1236843, '', 101.2, 8, 8, 'Block A', 'Phase 1'],
      ['EXAMPLE-C2', 5456000, 491010, '', '', '', 101.3, 8, 8, 'Block A', 'Phase 1'],
      ['EXAMPLE-C5', 5456000, 491040, 49.2567015, -123.1231346, '', 101.5, 8, 8, 'Block B', 'Phase 2'],
      ['EXAMPLE-C16', 5456030, 491000, 49.2569708, -123.1236850, '', 101.0, 9, 9, 'Block A', 'Phase 1'],
      ['EXAMPLE-C20', 5456030, 491040, 49.2569713, -123.1231353, '', 101.4, 9, 9, 'Block B', 'Phase 2'],
      ['EXAMPLE-PROP1', 5455995, 490995, 49.2566559, -123.1237529, 'ref', '', '', '', '', ''],
    ],
    tips: [
      'Two Lat/Lng rows are enough to place the grid; with three or more the app also checks them and shows how far each one is off.',
      'Corner accuracy decides overlay accuracy: surveyed corners ≈ centimetres, Google Earth / phone GPS ≈ a few metres.',
      'Uploading replaces the whole site map.',
    ],
  },
  {
    key: 'columns', title: 'Completed columns (Production tab)', file: 'template-completed-columns.xlsx',
    intro: 'Columns already built, to add to the Production log (e.g. from paper records). Column IDs that are already logged are skipped.',
    cols: [
      { name: 'Column ID', need: 'Yes', what: 'Must match the IDs on the map to show as built.', width: 14 },
      { name: 'Date', need: 'Yes', what: 'Date built, e.g. 2026-11-24.', width: 12 },
      { name: 'Rig', need: 'No', what: 'Rig name exactly as set up under Rigs (tap the Active site name at the top).', width: 10 },
      { name: 'Depth', need: 'No', what: 'Built depth.', width: 8 },
      { name: 'Strokes', need: 'No', what: 'Strokes / buckets (whole number).', width: 9 },
      { name: 'Pad Elevation', need: 'No', what: 'Working pad elevation.', width: 13 },
      { name: 'Operator', need: 'No', what: 'Operator name; new names are added to the operator list.', width: 16 },
      { name: 'Installation Start', need: 'No', what: 'Start time, 24-hour, e.g. 08:15.', width: 17 },
      { name: 'Installation End', need: 'No', what: 'End time, e.g. 08:52. Past midnight is handled.', width: 16 },
      { name: 'Water Cut', need: 'No', what: 'Completed, Failed or N/A. Blank = not done yet.', width: 11, list: ['Completed', 'Failed', 'N/A'] },
      { name: 'Notes', need: 'No', what: 'Anything else.', width: 30 },
    ],
    examples: [
      ['EXAMPLE-C101', '2026-11-24', 'Rig 1', 8.2, 14, 101.2, 'Jane Smith', '08:15', '08:52', 'Completed', ''],
      ['EXAMPLE-C102', '2026-11-24', 'Rig 1', 8.0, 13, 101.3, 'Jane Smith', '09:05', '09:40', '', 'Hit cobbles at 3 m'],
    ],
  },
  {
    key: 'notes', title: 'Notes (Notes tab)', file: 'template-notes.xlsx',
    intro: 'Notes, fuel, material and weather entries. Fill in only the columns for that row’s Type; leave the rest blank. Entries that already exist are skipped.',
    cols: [
      { name: 'Date', need: 'Yes', what: 'e.g. 2026-11-24.', width: 12 },
      { name: 'Time', need: 'No', what: '24-hour, e.g. 14:30.', width: 8 },
      { name: 'Type', need: 'Yes', what: Object.values(NOTE_KINDS).join(', ') + '.', width: 10, list: Object.values(NOTE_KINDS) },
      { name: 'Litres', need: 'Fuel', what: 'Litres of fuel.', width: 8 },
      { name: 'Fuel Type', need: 'Fuel', what: FUEL_TYPES.join(', ') + '.', width: 10, list: FUEL_TYPES },
      { name: 'Equipment', need: 'No', what: 'Fuel: what was filled, e.g. Rig 1 or LDR-4.', width: 12 },
      { name: 'Material', need: 'Material', what: 'Material name, e.g. Crushed gravel.', width: 16 },
      { name: 'Quantity', need: 'Material', what: 'Amount received.', width: 9 },
      { name: 'Unit', need: 'Material', what: MATERIAL_UNITS.join(', ') + '.', width: 7, list: MATERIAL_UNITS },
      { name: 'High °C', need: 'No', what: 'Weather: high temperature.', width: 8 },
      { name: 'Low °C', need: 'No', what: 'Weather: low temperature.', width: 8 },
      { name: 'Sky', need: 'No', what: 'Weather: ' + WX_SKY.join(', ') + '.', width: 13, list: WX_SKY },
      { name: 'Wind', need: 'No', what: 'Weather: ' + WX_WIND_LEVELS.join(', ') + ', or a speed in km/h.', width: 15, list: WX_WIND_LEVELS },
      { name: 'Precip', need: 'No', what: 'Weather: ' + WX_PRECIP.join(', ') + '.', width: 8, list: WX_PRECIP },
      { name: 'Precip mm', need: 'No', what: 'Weather: precipitation amount.', width: 10 },
      { name: 'Visibility', need: 'No', what: 'Weather: ' + WX_VIS_LEVELS.join(', ') + ', or km.', width: 10, list: WX_VIS_LEVELS },
      { name: 'Warnings', need: 'No', what: `Weather: any of ${W}, separated by commas, or None.`, width: 16 },
      { name: 'Note', need: 'Note', what: 'The note text (required for Type = Note, optional otherwise).', width: 36 },
      { name: 'On Dashboard', need: 'No', what: 'Yes to pin it to the dashboard.', width: 13, list: ['Yes', 'No'] },
    ],
    examples: [
      ['2026-11-24', '07:30', 'Weather', '', '', '', '', '', '', 7, -1, 'Overcast', 'Low', 'Rain', 4, 'Med', 'None', 'EXAMPLE — weather entry', ''],
      ['2026-11-24', '10:15', 'Fuel', 220, 'Diesel', 'Rig 1', '', '', '', '', '', '', '', '', '', '', '', 'EXAMPLE — fuel entry', ''],
      ['2026-11-24', '11:00', 'Material', '', '', '', 'Crushed gravel', 30, 't', '', '', '', '', '', '', '', '', 'EXAMPLE — material entry', ''],
      ['2026-11-24', '15:45', 'Note', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'EXAMPLE — Inspector on site, approved Block A', 'Yes'],
    ],
  },
  {
    key: 'trucks', title: 'Concrete / grout trucks (Trucks tab)', file: 'template-trucks.xlsx',
    intro: 'Delivered trucks. Trucks already in the log (same Truck ID and arrival time) are skipped.',
    cols: [
      { name: 'Truck ID', need: 'Yes', what: 'Truck / ticket number.', width: 11 },
      { name: 'Date', need: 'Yes', what: 'e.g. 2026-11-24.', width: 12 },
      { name: 'Size', need: 'No', what: 'Load size, e.g. 10.', width: 7 },
      { name: 'Size Unit', need: 'No', what: 'm3 or t (blank = m3).', width: 10, list: ['m3', 't'] },
      { name: 'Arrival', need: 'Yes', what: '24-hour time, e.g. 07:40.', width: 9 },
      { name: 'Departure', need: 'No', what: 'e.g. 08:25.', width: 10 },
      { name: 'Pump Start', need: 'No', what: 'e.g. 07:55.', width: 11 },
      { name: 'Pump End', need: 'No', what: 'e.g. 08:20.', width: 10 },
      { name: 'Strokes', need: 'No', what: 'Pump strokes.', width: 8 },
      { name: 'Notes', need: 'No', what: 'Anything else.', width: 30 },
    ],
    examples: [
      ['EXAMPLE-4512', '2026-11-24', 10, 'm3', '07:40', '08:25', '07:55', '08:20', 120, ''],
      ['EXAMPLE-4519', '2026-11-24', 9, 'm3', '08:30', '09:10', '08:40', '09:05', 108, 'Slump 120 mm'],
    ],
  },
  {
    key: 'operators', title: 'Operators (☰ Operators & Materials)', file: 'template-operators.xlsx',
    intro: 'Operator names for the Production drop-down. One name per row; names already on the list are skipped.',
    cols: [{ name: 'Operator', need: 'Yes', what: 'Full name as it should appear.', width: 24 }],
    examples: [['EXAMPLE Jane Smith'], ['EXAMPLE Raj Patel']],
  },
  {
    key: 'materials', title: 'Materials (☰ Operators & Materials)', file: 'template-materials.xlsx',
    intro: 'Materials for the Notes tab material entries. One per row; materials already on the list are skipped.',
    cols: [
      { name: 'Material', need: 'Yes', what: 'Material name.', width: 24 },
      { name: 'Unit', need: 'No', what: MATERIAL_UNITS.join(', ') + ' (blank = t).', width: 8, list: MATERIAL_UNITS },
    ],
    examples: [['EXAMPLE Crushed gravel', 't'], ['EXAMPLE Clear stone', 'm³']],
  },
];

const DARK = 'FF1C1E1B', ORANGE = 'FFD9480F', PALE = 'FFF6F3EC', EX = 'FFFFF4E5';

export async function buildTemplate(t: Template): Promise<Uint8Array> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Progress Logs';
  const ws = wb.addWorksheet('Template', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = t.cols.map((c) => ({ header: c.name, key: c.name, width: Math.max(c.width || 12, c.name.length + 3) }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DARK } };
  head.height = 20;
  t.cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.note = `${c.need === 'Yes' ? 'Required. ' : c.need === 'No' ? '' : `Needed for: ${c.need}. `}${c.what}`;
    if (c.need === 'Yes') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ORANGE } };
  });
  t.examples.forEach((r) => {
    const row = ws.addRow(r);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EX } };
      cell.font = { italic: true, color: { argb: 'FF7A5A2E' } };
    });
  });
  // Drop-downs for columns with a fixed set of values (typing something else still works).
  t.cols.forEach((c, i) => {
    if (!c.list) return;
    const col = ws.getColumn(i + 1);
    for (let r = 2; r <= 500; r++) {
      ws.getCell(r, col.number).dataValidation = {
        type: 'list', allowBlank: true, showErrorMessage: false, formulae: [`"${c.list.join(',')}"`],
      };
    }
  });

  const g = wb.addWorksheet('How to fill in');
  g.columns = [{ width: 20 }, { width: 14 }, { width: 90 }];
  const title = g.addRow([t.title]);
  title.font = { bold: true, size: 14 };
  g.addRow([t.intro]).getCell(1).alignment = { wrapText: true, vertical: 'top' };
  g.mergeCells(2, 1, 2, 3);
  g.getRow(2).height = 48;
  g.addRow([]);
  const steps = [
    'How to use this template',
    '1. Fill in the Template sheet: one row per entry, headings stay in row 1.',
    '2. The shaded EXAMPLE rows show the format. Delete them or leave them — any row with a cell starting "EXAMPLE" is skipped on upload.',
    '3. Upload this .xlsx file in the app as-is (or File → Save As → CSV if you prefer). Columns can be in any order; extra columns are ignored.',
    '4. Orange headings are required. Hover a heading in Excel to see what goes in it.',
  ];
  steps.forEach((s, i) => { const r = g.addRow([s]); g.mergeCells(r.number, 1, r.number, 3); if (!i) r.font = { bold: true }; });
  g.addRow([]);
  const hr = g.addRow(['Column', 'Required', 'What to enter']);
  hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DARK } }; });
  t.cols.forEach((c, i) => {
    const r = g.addRow([c.name, c.need, c.what + (c.list ? `  (drop-down: ${c.list.join(', ')})` : '')]);
    r.getCell(3).alignment = { wrapText: true, vertical: 'top' };
    if (i % 2) r.eachCell((x) => { x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALE } }; });
    if (c.need === 'Yes') r.getCell(2).font = { bold: true, color: { argb: ORANGE } };
  });
  if (t.tips?.length) {
    g.addRow([]);
    g.addRow(['Tips']).font = { bold: true };
    t.tips.forEach((s) => { const r = g.addRow(['• ' + s]); g.mergeCells(r.number, 1, r.number, 3); r.getCell(1).alignment = { wrapText: true }; });
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export async function downloadTemplate(t: Template) {
  try {
    const bytes = await withBusy('Making template…', () => buildTemplate(t));
    await saveFile(t.file, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  } catch (e) {
    toast((e as Error).message || 'Could not make the template.');
  }
}
