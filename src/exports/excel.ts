import type { Workbook, Worksheet } from 'exceljs';
import type { PhotoRecord } from '../db/types';
import { dashboardSnapshot } from '../domain/dashboard';
import { MAP_VIEW_DESCRIPTIONS, uniqueElevations, type MapView } from '../domain/map';
import { NOTE_KINDS } from '../domain/notes';
import { EXPORT_DISCLAIMER } from '../lib/csv';
import { exportRangeLabel, fileStamp, fmtClock, fmtDate, fmtElapsed } from '../lib/format';
import { formatElevation, formatElevationDelta } from '../lib/numbers';
import { saveFile } from '../platform/files';
import { fmtAmount, truckDay } from '../domain/trucks';
import { useMapUi } from '../features/map/mapState';
import { toast, withBusy } from '../state/ui';
import { blobBytes, columnGroups, columnHeader, columnRow, NOTE_HEADER, noteDetails, noteGroups, noteRow, photosFor, siteLabel, type ExportData, type PhotoGroup } from './common';
import { TRUCK_HEADER, truckRow } from './csvExports';
import { canvasMap, projectPoints, type DrawPoint } from './mapDraw';

type Row = unknown[] | { header: string[] };
const H = (header: string[]): Row => ({ header });
const blank: unknown[] = [];
/** Photos are embedded at full size and shown this wide on the sheet (Excel's "Reset size" shows the original). */
const PHOTO_SHOWN_W = 640;
const ROW_PX = 20;

function disclaimer(ws: Worksheet, cols: number) {
  const row = ws.addRow([EXPORT_DISCLAIMER]);
  row.font = { italic: true, size: 10, color: { argb: 'FF5A5A5A' } };
  if (cols > 1) { try { ws.mergeCells(row.number, 1, row.number, cols); } catch { /* already merged */ } }
}

function sheet(wb: Workbook, name: string, title: string, rows: Row[], widths: number[], footer = true) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.columns = widths.map((width) => ({ width }));
  disclaimer(ws, widths.length);
  ws.addRow([]);
  ws.addRow([title]).font = { bold: true, size: 14 };
  ws.addRow([]);
  rows.forEach((r) => {
    if (r && !Array.isArray(r) && 'header' in r) {
      const row = ws.addRow(r.header);
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1C1E1B' } }; });
    } else ws.addRow(r as unknown[]);
  });
  if (footer) { ws.addRow([]); disclaimer(ws, widths.length); }
  return ws;
}

export async function appendPhotos(wb: Workbook, ws: Worksheet, groups: PhotoGroup[], photos: Map<string, PhotoRecord>, title = 'Note photos') {
  const items = groups.filter((n) => n.photoIds.some((id) => photos.has(id)));
  if (!items.length) return;
  ws.addRow([]);
  ws.addRow([`${title} (full size — right-click a photo › Size and Properties › Reset to see it at full resolution)`]).font = { bold: true, size: 12 };
  for (const n of items) {
    ws.addRow([n.label]).font = { italic: true };
    for (const id of n.photoIds) {
      const p = photos.get(id);
      if (!p) continue;
      const imageId = wb.addImage({ buffer: (await blobBytes(p.full)) as never, extension: 'jpeg' });
      const scale = Math.min(1, PHOTO_SHOWN_W / (p.width || PHOTO_SHOWN_W));
      const w = Math.round((p.width || PHOTO_SHOWN_W) * scale), h = Math.round((p.height || 480) * scale);
      ws.addImage(imageId, { tl: { col: 0, row: ws.rowCount }, ext: { width: w, height: h } });
      for (let i = 0; i < Math.ceil(h / ROW_PX) + 1; i++) ws.addRow([]);
    }
  }
}

const truckCell = (v: number | null, n: number, fmt: (x: number) => string) => (v === null ? '—' : `${fmt(v)} (${n} truck${n === 1 ? '' : 's'})`);
const buildCell = (r: { ms: number | null; n: number } | null) => (!r || r.ms == null ? '—' : `${fmtElapsed(r.ms)} (${r.n})`);

export async function exportJobExcel(d: ExportData) {
  try {
    await withBusy('Building Excel workbook…', async () => {
      const ExcelJS = (await import('exceljs')).default;
      const snap = dashboardSnapshot({
        site: d.site, columns: d.columns, trucks: d.trucks, notes: d.notes, plan: d.state.sitePlan, groups: d.state.mapGroups,
        testCounts: d.state.testCounts, settings: d.state.dashSettings, currentElevation: d.currentElevation, nouns: d.nouns,
      });
      const site = siteLabel(d);
      const h = snap.dayHeading;
      const dash: Row[] = [
        [`As of ${exportRangeLabel(snap.asOf)} (today)`], [snap.progressText], blank,
        H(['', h, 'To Date', 'Total', 'Remaining']), ...snap.rows.map((r) => [r.label, r.today, r.toDate, r.total, r.remaining]),
      ];
      if (snap.buildTime) dash.push(blank, H(['Average Build Time', h, 'To Date']), ['Avg build time', buildCell(snap.buildTime.today), buildCell(snap.buildTime.toDate)]);
      if (snap.rigs) { dash.push(blank, H(['Production by Rig', h, 'To Date', 'Linear metres', 'Avg build time (to date)'])); snap.rigs.forEach((r) => dash.push([r.label, r.today, r.toDate, r.metres, buildCell(r.avgBuild)])); }
      if (snap.builds) { dash.push(blank, H(['Target vs Depth', 'Points', 'Share'])); snap.builds.rows.forEach((r) => dash.push([r.label, `${r.n}/${r.total}`, `${r.pct}%`])); }
      if (snap.phases.length) { dash.push(blank, H(['Phase', h, 'To Date', 'Total', 'Remaining'])); snap.phases.forEach((g) => dash.push([g.label, g.today, g.toDate, g.total, g.remaining])); }
      if (snap.groups.length) { dash.push(blank, H(['Production Groups', h, 'To Date', 'Total', 'Remaining'])); snap.groups.forEach((g) => dash.push([g.label, g.today, g.toDate, g.total, g.remaining])); }
      if (snap.truck) {
        const t = snap.truck.today, a = snap.truck.toDate, one = (v: number) => v.toFixed(1);
        dash.push(blank, H(['Truck Averages', h, 'To Date']), ['Trucks', String(t.count), String(a.count)],
          ...(snap.truck.deliveredToDate.m3N ? [['Delivered (m³)', fmtAmount(snap.truck.deliveredToday.m3), fmtAmount(snap.truck.deliveredToDate.m3)]] : []),
        ...(snap.truck.deliveredToDate.tN ? [['Delivered (t)', fmtAmount(snap.truck.deliveredToday.t), fmtAmount(snap.truck.deliveredToDate.t)]] : []),
          ['Avg strokes', truckCell(t.strokes, t.strokesN, one), truckCell(a.strokes, a.strokesN, one)],
          ['Avg time on site', truckCell(t.onSite, t.onSiteN, fmtElapsed), truckCell(a.onSite, a.onSiteN, fmtElapsed)],
          ['Avg pump time', truckCell(t.pump, t.pumpN, fmtElapsed), truckCell(a.pump, a.pumpN, fmtElapsed)]);
      }
      if (snap.fuel.length) { dash.push(blank, H(['Fuel', h, 'To Date'])); snap.fuel.forEach((r) => dash.push([r.label, r.today, r.toDate])); }
      if (snap.material.length) { dash.push(blank, H(['Material', h, 'To Date'])); snap.material.forEach((r) => dash.push([r.label, r.today, r.toDate])); }
      dash.push(blank, H(['Projected Completion', 'Rate', 'Work days', 'Note']), ...snap.projections.map((p) => [p.title, p.rateText, p.days, p.note]));
      if (snap.pinned.length) {
        dash.push(blank, H(['Dashboard Notes', 'Date', 'Details', 'Note']));
        snap.pinned.forEach((n) => dash.push([NOTE_KINDS[n.kind] || 'Note', `${fmtDate(n.createdAt)} ${fmtClock(n.createdAt)}`, noteDetails(n), n.text || '']));
      }
      dash.push(blank, [snap.hint]);

      const photos = await photosFor([...d.notes, ...d.columns]);
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Progress Logs';
      const dashHasPhotos = snap.pinned.some((n) => n.photoIds.length);
      const dashWs = sheet(wb, 'Dashboard', `${site} — Dashboard`, dash, [28, 24, 16, 16, 42], !dashHasPhotos);
      if (dashHasPhotos) { await appendPhotos(wb, dashWs, noteGroups(snap.pinned), photos); dashWs.addRow([]); disclaimer(dashWs, 5); }

      const notesHavePhotos = d.notes.some((n) => n.photoIds.length);
      const notesWs = sheet(wb, 'Notes', `${site} — All notes (newest first)`, d.notes.length ? [H(NOTE_HEADER), ...d.notes.map(noteRow)] : [['No notes logged yet']],
        [16, 12, 12, 10, 12, 16, 22, 12, 10, 10, 10, 14, 16, 10, 10, 12, 18, 40, 14, 10], !notesHavePhotos);
      if (notesHavePhotos) { await appendPhotos(wb, notesWs, noteGroups(d.notes), photos); notesWs.addRow([]); disclaimer(notesWs, NOTE_HEADER.length); }

      const colHead = columnHeader(d);
      const colsHavePhotos = d.columns.some((c) => (c.photoIds || []).length);
      const prodWs = sheet(wb, 'Production', `${site} — All ${d.nouns.toLowerCase()} (newest first)`,
        d.columns.length ? [H(colHead), ...d.columns.map((e) => columnRow(d, e))] : [[`No ${d.nouns.toLowerCase()} logged yet`]],
        colHead.map((c) => (c === 'Notes' ? 30 : c === 'Photos' ? 9 : c.length > 14 ? 20 : 14)), !colsHavePhotos);
      if (colsHavePhotos) { await appendPhotos(wb, prodWs, columnGroups(d.columns, d.noun), photos, `${d.noun} photos`); prodWs.addRow([]); disclaimer(prodWs, colHead.length); }

      const { model } = d;
      if (!model.placed.length) {
        sheet(wb, 'Map', `${site} — Site map`, [['No site map uploaded']], [20]);
      } else {
        const showOrder = useMapUi.getState().showOrder;
        const views: { view: MapView; title: string; order?: boolean; missing?: string }[] = [
          { view: 'day', title: 'By Day' },
          { view: 'status', title: 'Status' },
          { view: 'builds', title: 'Builds' },
          { view: 'elevation', title: 'By Elevation' },
          { view: 'remaining', title: 'By Remaining', missing: d.currentElevation === null ? 'Enter a Current Elevation on the Elevations tab to include this view.' : '' },
          ...(model.usesRigs ? [{ view: 'rig' as MapView, title: 'By Rig' }] : []),
        ];
        const pic = d.mapModel; // map pictures leave out phases switched off on the Map tab; the coordinates sheet lists everything
        const proj = projectPoints(pic.placed, pic.plan.mode);
        for (const v0 of views) {
          // Order of production follows the Map tab's toggle, on every view.
          const v = { ...v0, order: showOrder, title: v0.title + (showOrder ? ' — order of production on' : '') };
          const ws = sheet(wb, `Map — ${v0.title}`, `${site} — ${v.title}`, [], [20], false);
          ws.pageSetup = { paperSize: 3 as never, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, verticalCentered: true, margins: { left: 0.35, right: 0.35, top: 0.35, bottom: 0.35, header: 0.2, footer: 0.2 } };
          ws.addRow([MAP_VIEW_DESCRIPTIONS[v.view]]).font = { italic: true, color: { argb: 'FF46483F' } };
          if (v.missing) ws.addRow([v.missing]);
          else {
            const pts: DrawPoint[] = proj.map((p) => ({ ...p, status: pic.status(p.itemId), color: pic.color(p.itemId, v.view), lines: pic.subLines(p.itemId, v.view), mark: v.view !== 'builds' }));
            const img = canvasMap(pts, pic.legend(v.view).entries, MAP_VIEW_DESCRIPTIONS[v.view], pic.groups, v.order ? pic.orderChains() : [],
              v.order ? `→ Arrows show order of production${pic.usesRigs ? ' — one line per rig, in the rig colour (gray = no rig)' : ''}` : '');
            const id = wb.addImage({ base64: img.dataUrl, extension: 'png' });
            const shownW = 17 * 96, shownH = 11 * 96;
            ws.addImage(id, { tl: { col: 0, row: ws.rowCount }, ext: { width: shownW, height: shownH } });
            for (let i = 0; i < Math.ceil(shownH / ROW_PX) + 2; i++) ws.addRow([]);
          }
          ws.addRow([]);
          disclaimer(ws, 1);
        }
        const gps = model.plan.mode === 'gps';
        const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '' : Number(v));
        sheet(wb, 'Map Coordinates', `${site} — Map coordinates (${gps ? 'GPS' : 'survey'})`, [
          H([`${d.noun} ID`, ...(gps ? ['Latitude', 'Longitude'] : ['Northing', 'Easting']), 'Elevation', 'Group', 'Target', 'Depth', 'Built Depth']),
          ...model.allPoints.map((p) => [p.itemId, ...(gps ? [num(p.lat), num(p.lng)] : [num(p.y), num(p.x)]), num(p.elevation), model.groupOf(p.itemId)?.name || '', num(p.target), num(p.depth), model.recordedDepth(p.itemId)]),
        ], [16, 16, 16, 12, 18, 10, 10, 14]);
      }

      sheet(wb, 'Trucks', `${site} — All trucks (newest first)`, d.trucks.length ? [H(TRUCK_HEADER), ...d.trucks.map(truckRow)] : [['No trucks logged yet']],
        [14, 14, 10, 12, 12, 12, 14, 12, 12, 12, 10, 30]);
      const elevs = uniqueElevations(model.allPoints).slice().sort((a, b) => a - b);
      const cur = d.currentElevation;
      sheet(wb, 'Elevations', `${site} — Point elevations (smallest first)`, [
        ['Current Elevation', cur === null ? '—' : formatElevation(cur)], blank, H(['Point Elevation', 'Difference']),
        ...(elevs.length ? elevs.map((v) => [formatElevation(v), cur === null ? '—' : formatElevationDelta(cur - v)]) : [['No point elevations yet']]),
      ], [20, 16]);

      const buffer = await wb.xlsx.writeBuffer();
      await saveFile(`job-${fileStamp(site)}.xlsx`, new Uint8Array(buffer as ArrayBuffer), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    });
  } catch (e) {
    console.error('Excel export failed', e);
    toast('Could not create the Excel file');
  }
}

/** Trucks only, as an Excel workbook that can be edited and uploaded again. */
export async function exportTrucksExcel(d: ExportData, day: string | null) {
  const items = day ? d.trucks.filter((t) => truckDay(t) === day) : d.trucks;
  if (!items.length) { toast('No trucks for that export range'); return; }
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Progress Logs';
  sheet(wb, 'Trucks', `${siteLabel(d)} — Trucks${day ? ' — ' + exportRangeLabel(day) : ''}`, [H(TRUCK_HEADER), ...items.map(truckRow)], [14, 16, 10, 10, 12, 12, 14, 12, 12, 12, 10, 30]);
  const buffer = await wb.xlsx.writeBuffer();
  await saveFile(`truck-log-${fileStamp(siteLabel(d), day)}.xlsx`, new Uint8Array(buffer as ArrayBuffer), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
