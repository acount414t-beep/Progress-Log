import type { jsPDF as JsPdf } from 'jspdf';
import type { DayKey, PhotoRecord } from '../db/types';
import { completionDayAsOf, STATUS_COLOR, STATUS_LABEL, MAP_VIEW_DESCRIPTIONS, type MapView, type PointStatus } from '../domain/map';
import { NOTE_KINDS } from '../domain/notes';
import { distinctPalette } from '../lib/colors';
import { EXPORT_DISCLAIMER } from '../lib/csv';
import { exportRangeLabel, fileStamp, fmtClock, fmtDate, fmtElapsed, formatDay, localDay } from '../lib/format';
import { formatElevation } from '../lib/numbers';
import { saveFile } from '../platform/files';
import { fmtAmount } from '../domain/trucks';
import { toast, withBusy } from '../state/ui';
import { blobBytes, columnGroups, columnHeader, columnRow, filterDay, noteDetails, noteGroups, photosFor, siteLabel, statusForDay, type ExportData, type PhotoGroup } from './common';
import { CUT_HEADER, TRUCK_HEADER, cutRow, truckRow } from './csvExports';
import { pdfLegend, pdfMap, projectPoints, type DrawPoint } from './mapDraw';
import type { DashSnapshot } from '../domain/dashboard';

export type Paper = 'letter' | 'legal' | 'tabloid' | 'archd';
const PAPER: Record<Paper, string | [number, number]> = { letter: 'letter', legal: 'legal', tabloid: 'tabloid', archd: [609.6, 914.4] };

async function libs() {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return { jsPDF, autoTable };
}
const lastY = (doc: JsPdf) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
const TABLE = { styles: { fontSize: 8, cellPadding: 2.4 }, headStyles: { fillColor: [28, 30, 27] as [number, number, number] } };

async function savePdf(doc: JsPdf, name: string) {
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'italic'); doc.setFontSize(7); doc.setTextColor(90);
    doc.text(EXPORT_DISCLAIMER, w / 2, 6, { align: 'center' });
    doc.text(EXPORT_DISCLAIMER, w / 2, h - 5, { align: 'center' });
  }
  await saveFile(name, new Uint8Array(doc.output('arraybuffer')), 'application/pdf');
}

function header(doc: JsPdf, title: string, sub: string) {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(28, 30, 27);
  doc.text(title, 14, 14);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60);
  doc.text(sub, 14, 20);
}
const recordsLine = (day: DayKey | null) => `Records: ${exportRangeLabel(day)} • Exported ${new Date().toLocaleString()}`;

export async function columnsPdf(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.columns, day, (e) => e.recordDate || e.createdAt);
  if (!items.length) { toast(`No ${d.nouns.toLowerCase()} for that export range`); return; }
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ orientation: 'landscape' });
  header(doc, `Production Log — ${siteLabel(d)}`, recordsLine(day));
  autoTable(doc, { startY: 25, head: [columnHeader(d)], body: items.map((e) => columnRow(d, e)) as never, ...TABLE, styles: { fontSize: 7.5, cellPadding: 2.1 } });
  if (items.some((c) => (c.photoIds || []).length)) await drawPhotos(doc, columnGroups(items, d.noun), lastY(doc) + 8, await photosFor(items), `${d.noun} photos`);
  await savePdf(doc, `production-log-${fileStamp(siteLabel(d), day)}.pdf`);
}

export async function trucksPdf(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.trucks, day, (e) => e.arrival || e.recordDate || e.createdAt);
  if (!items.length) { toast('No trucks for that export range'); return; }
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ orientation: 'landscape' });
  header(doc, `Truck Log — ${siteLabel(d)}`, recordsLine(day));
  autoTable(doc, { startY: 25, head: [TRUCK_HEADER], body: items.map(truckRow) as never, ...TABLE });
  await savePdf(doc, `truck-log-${fileStamp(siteLabel(d), day)}.pdf`);
}

export async function cutsPdf(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.columns, day, (e) => e.recordDate || e.createdAt);
  if (!items.length) { toast('No water-cut records for that export range'); return; }
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ orientation: 'landscape' });
  header(doc, `Water Cut Log — ${siteLabel(d)}`, recordsLine(day));
  autoTable(doc, { startY: 25, head: [CUT_HEADER(d.noun)], body: items.map(cutRow) as never, ...TABLE });
  await savePdf(doc, `water-cut-log-${fileStamp(siteLabel(d), day)}.pdf`);
}

/** Photo previews under a table, several across, new pages as needed. */
export async function drawPhotos(doc: JsPdf, groups: PhotoGroup[], startY: number, photos: Map<string, PhotoRecord>, title = 'Photos') {
  const items = groups.filter((n) => n.photoIds.some((id) => photos.has(id)));
  if (!items.length) return startY;
  const bottom = () => doc.internal.pageSize.getHeight() - 12;
  const need = (y: number, h: number) => (y + h <= bottom() ? y : (doc.addPage(), 16));
  const margin = 14, maxW = 68, maxH = 50;
  let y = need(startY, 10);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(28, 30, 27);
  doc.text(title, margin, y);
  y += 6;
  for (const n of items) {
    y = need(y, 10);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(28, 30, 27);
    doc.text(n.label.slice(0, 140), margin, y);
    y += 4;
    let x = margin, rowH = 0;
    for (const id of n.photoIds) {
      const p = photos.get(id);
      if (!p) continue;
      const scale = Math.min(maxW / (p.width || 1280), maxH / (p.height || 960));
      const w = Math.max(24, (p.width || 1280) * scale), h = Math.max(18, (p.height || 960) * scale);
      if (x + w > doc.internal.pageSize.getWidth() - margin) { x = margin; y += rowH + 4; rowH = 0; }
      const ny = need(y, h + 3);
      if (ny !== y) { y = ny; x = margin; rowH = 0; }
      try { doc.addImage(await blobBytes(p.preview), 'JPEG', x, y, w, h); } catch { /* skip unreadable photo */ }
      x += w + 4;
      rowH = Math.max(rowH, h);
    }
    y += rowH + 5;
  }
  return y;
}

export async function notesPdf(d: ExportData, day: DayKey | null) {
  const items = filterDay(d.notes, day, (n) => n.createdAt);
  if (!items.length) { toast('No notes for that export range'); return; }
  await withBusy('Building PDF…', async () => {
    const { jsPDF, autoTable } = await libs();
    const doc = new jsPDF({ orientation: 'landscape' });
    header(doc, `Daily Notes — ${siteLabel(d)}`, recordsLine(day));
    autoTable(doc, {
      startY: 25, head: [['Date', 'Time', 'Type', 'Details', 'Note']],
      body: items.map((n) => [fmtDate(n.createdAt), fmtClock(n.createdAt), NOTE_KINDS[n.kind] || 'Note', noteDetails(n), n.text || '']),
      ...TABLE, columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 20 }, 2: { cellWidth: 22, fontStyle: 'bold' }, 3: { cellWidth: 70 } },
    });
    await drawPhotos(doc, noteGroups(items), lastY(doc) + 8, await photosFor(items));
    await savePdf(doc, `daily-notes-${fileStamp(siteLabel(d), day)}.pdf`);
  });
}

function viewTitle(v: MapView, d: ExportData) {
  return v === 'day' ? 'Coloured by completion day'
    : v === 'remaining' ? `Coloured by remaining depth (m) at pad ${formatElevation(d.currentElevation)}`
      : v === 'elevation' ? 'Coloured by elevation' : v === 'rig' ? 'Coloured by rig' : v === 'builds' ? 'Coloured by build vs target' : 'Coloured by status';
}

export async function mapPdf(d: ExportData, day: DayKey | null, paper: Paper, view: MapView, order: boolean, highlightDays: string[] = []) {
  const model = d.mapModel; // phases switched off on the Map tab are left out
  if (!model.placed.length) { toast(d.model.placed.length ? 'Every phase is switched off — show one on the Map tab to export the map' : 'No site map to export'); return; }
  const { jsPDF } = await libs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: PAPER[paper] });
  const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
  const proj = projectPoints(model.placed, model.plan.mode);
  const points: DrawPoint[] = proj.map((p) => {
    const status = statusForDay(d, p.itemId, day);
    let color = model.color(p.itemId, view);
    if (view === 'day') { const cd = model.completionDay(p.itemId); if (day && cd !== day) color = STATUS_COLOR.none; }
    if (view === 'status') color = STATUS_COLOR[status];
    // Dates picked in the By day legend: everything else is printed pale.
    if (view === 'day' && highlightDays.length && !highlightDays.includes(model.completionDay(p.itemId))) {
      return { ...p, status, color: '#DDD9CC', lines: [], mark: false };
    }
    return { ...p, status, color, lines: model.subLines(p.itemId, view), mark: view !== 'builds' };
  });
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(28, 30, 27);
  doc.text(`${d.noun} Site Map — ${siteLabel(d)}`, 12, 14);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90);
  const chains = order ? model.orderChains().map((c) => ({ ...c, points: c.points.filter((p) => !day || model.completionDay(p.itemId) === day) })) : [];
  doc.text(`${model.plan.mode === 'survey' ? 'Survey-coordinate plan' : 'GPS coordinate plan'} • ${viewTitle(view, d)}${order ? ` • Arrows show order of production${model.usesRigs ? ' (one line per rig, rig colour; gray = no rig)' : ''}` : ''} • Uniform coordinate scale • ${recordsLine(day)}`, 12, 20, { maxWidth: pageW - 24 });
  if (model.plan.mode === 'gps') doc.text('Base map tiles are not embedded; point positions and coordinates are preserved.', 12, 25);
  let legend = model.legend(view).entries;
  if (view === 'day' && day) legend = legend.filter((e, i) => i === 0 || e.label === formatDay(day));
  if (view === 'day' && highlightDays.length) legend = [...legend.filter((e) => highlightDays.some((h) => formatDay(h) === e.label)), { label: 'Other days / not built', color: '#DDD9CC' }];
  pdfLegend(doc, legend, 12, 30, pageW - 12);
  pdfMap(doc, points, { x: 12, y: 51, w: pageW - 24, h: pageH - 63 }, model.groups, chains);
  await savePdf(doc, `site-map-${fileStamp(siteLabel(d), day)}.pdf`);
}

export async function pointListPdf(d: ExportData, day: DayKey | null) {
  const { model } = d;
  if (!model.placed.length) { toast('No site map to export'); return; }
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'legal' });
  header(doc, `Map Point List — ${siteLabel(d)}`, recordsLine(day));
  const gps = model.plan.mode === 'gps';
  autoTable(doc, {
    startY: 25,
    head: [[`${d.noun} ID`, gps ? 'Latitude' : 'Northing', gps ? 'Longitude' : 'Easting', 'Completion Day', 'Status']],
    body: model.placed.slice().sort((a, b) => a.itemId.localeCompare(b.itemId, undefined, { numeric: true })).map((p) => {
      const cd = model.completionDay(p.itemId);
      return [p.itemId, gps ? p.lat : p.y, gps ? p.lng : p.x, cd ? formatDay(cd) : '', STATUS_LABEL[statusForDay(d, p.itemId, day)]];
    }) as never,
    ...TABLE, styles: { fontSize: 8, cellPadding: 2.5 },
  });
  await savePdf(doc, `site-map-point-list-${fileStamp(siteLabel(d), day)}.pdf`);
}

const truckCell = (v: number | null, n: number, fmt: (x: number) => string) => (v === null ? '—' : `${fmt(v)} (${n} truck${n === 1 ? '' : 's'})`);
const buildCell = (r: { ms: number | null; n: number } | null, noun: string) => (!r || r.ms == null ? '—' : `${fmtElapsed(r.ms)} (${r.n} ${noun}${r.n === 1 ? '' : 's'})`);

export async function dashboardPdf(d: ExportData, snap: DashSnapshot, paper: Paper) {
  await withBusy('Building PDF…', async () => {
    const { jsPDF, autoTable } = await libs();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'legal' });
    const noun = d.noun.toLowerCase();
    const dashHeader = () => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(28, 30, 27);
      doc.text(`Dashboard — ${siteLabel(d)}`, 12, 14);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90);
      doc.text(`As of ${exportRangeLabel(snap.asOf)} • Exported ${new Date().toLocaleString()}`, 12, 20);
    };
    dashHeader();
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(28, 30, 27);
    doc.text(snap.total > 0 ? String(snap.total) : '—', 12, 30);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90);
    doc.text(`Total ${d.nouns}`, 12, 35);
    doc.text(snap.progressText, 40, 34);
    const barW = doc.internal.pageSize.getWidth() - 52;
    doc.setFillColor(226, 222, 212); doc.roundedRect(40, 26, barW, 4, 1, 1, 'F');
    if (snap.pct > 0) { doc.setFillColor(43, 138, 62); doc.roundedRect(40, 26, Math.max(2, (barW * snap.pct) / 100), 4, 1, 1, 'F'); }
    const table = (head: string[], body: unknown[][], extra: object = {}) => {
      autoTable(doc, { startY: tableY, head: [head], body: body as never, ...TABLE, columnStyles: { 0: { fontStyle: 'bold' } }, ...extra });
      tableY = lastY(doc) + 8;
    };
    let tableY = 40;
    const h = snap.dayHeading;
    table(['', h, 'To Date', 'Total', 'Remaining'], snap.rows.map((r) => [r.label, r.today, r.toDate, r.total, r.remaining]));
    if (snap.buildTime) table(['Average Build Time', h, 'To Date'], [['Avg build time', buildCell(snap.buildTime.today, noun), buildCell(snap.buildTime.toDate, noun)]]);
    if (snap.rigs) table(['Production by Rig', h, 'To Date', 'Linear metres', 'Avg build time (to date)'], snap.rigs.map((r) => [r.label, r.today, r.toDate, r.metres, buildCell(r.avgBuild, noun)]));
    if (snap.builds) table(['Target vs Depth', 'Points', 'Share'], snap.builds.rows.map((r) => [r.label, `${r.n}/${r.total}`, `${r.pct}%`]));
    if (snap.phases.length) table(['Phase', h, 'To Date', 'Total', 'Remaining'], snap.phases.map((r) => [r.label, r.today, r.toDate, r.total, r.remaining]));
    if (snap.groups.length) table(['Production Group', h, 'To Date', 'Total', 'Remaining'], snap.groups.map((r) => [r.label, r.today, r.toDate, r.total, r.remaining]));
    if (snap.truck) {
      const t = snap.truck.today, a = snap.truck.toDate, one = (v: number) => v.toFixed(1);
      table(['Truck Averages', h, 'To Date'], [
        ['Trucks', String(t.count), String(a.count)],
          ...(snap.truck.deliveredToDate.m3N ? [['Delivered (m³)', fmtAmount(snap.truck.deliveredToday.m3), fmtAmount(snap.truck.deliveredToDate.m3)]] : []),
        ...(snap.truck.deliveredToDate.tN ? [['Delivered (t)', fmtAmount(snap.truck.deliveredToday.t), fmtAmount(snap.truck.deliveredToDate.t)]] : []),
        ['Avg strokes', truckCell(t.strokes, t.strokesN, one), truckCell(a.strokes, a.strokesN, one)],
        ['Avg time on site', truckCell(t.onSite, t.onSiteN, fmtElapsed), truckCell(a.onSite, a.onSiteN, fmtElapsed)],
        ['Avg pump time', truckCell(t.pump, t.pumpN, fmtElapsed), truckCell(a.pump, a.pumpN, fmtElapsed)],
      ]);
    }
    if (snap.fuel.length) table(['Fuel', h, 'To Date'], snap.fuel.map((r) => [r.label, r.today, r.toDate]));
    if (snap.material.length) table(['Material', h, 'To Date'], snap.material.map((r) => [r.label, r.today, r.toDate]));
    table(['Projected Completion', 'Rate', 'Work days', 'Note'], snap.projections.map((p) => [p.title, p.rateText, p.days, p.note]));
    if (snap.pinned.length) {
      table(['Dashboard Notes', 'Date', 'Details', 'Note'], snap.pinned.map((n) => [NOTE_KINDS[n.kind] || 'Note', `${fmtDate(n.createdAt)} ${fmtClock(n.createdAt)}`, noteDetails(n), n.text || '']),
        { columnStyles: { 0: { fontStyle: 'bold', cellWidth: 34 }, 1: { cellWidth: 40 }, 2: { cellWidth: 70 } } });
      tableY = await drawPhotos(doc, noteGroups(snap.pinned), tableY, await photosFor(snap.pinned));
    }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(90);
    doc.text(snap.hint, 12, Math.min(tableY + 2, doc.internal.pageSize.getHeight() - 10), { maxWidth: doc.internal.pageSize.getWidth() - 24 });

    // Second page: By Day map up to the As-of date.
    doc.addPage(PAPER[paper] as never, 'l');
    dashHeader();
    const model = d.mapModel; // phases switched off on the Map tab are left out
    if (!model.placed.length) {
      doc.setFontSize(10); doc.text('No site map uploaded — By Day view is not available for this job.', 12, 32);
    } else {
      const asOf = completionDayAsOf(d.columns, snap.asOf);
      const days = [...new Set(model.placed.map((p) => asOf.day(p.itemId)).filter(Boolean))].sort();
      const palette = distinctPalette(days);
      const status = (id: string): PointStatus => {
        const e = asOf.entry(id);
        if (!e) return 'none';
        if (e.waterCut && localDay(e.waterCut.at) <= snap.asOf) return e.waterCut.status === 'failed' ? 'failed' : e.waterCut.status === 'na' ? 'na' : 'confirmed';
        return 'poured';
      };
      const pts: DrawPoint[] = projectPoints(model.placed, model.plan.mode).map((p) => {
        const day = asOf.day(p.itemId);
        const e = asOf.entry(p.itemId);
        return { ...p, status: status(p.itemId), color: day ? palette.get(day)! : STATUS_COLOR.none, lines: e && e.depth ? [String(e.depth).trim()] : [], mark: true };
      });
      const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
      doc.setFontSize(8); doc.setTextColor(90);
      doc.text(`${model.plan.mode === 'survey' ? 'Survey-coordinate plan' : 'GPS coordinate plan'} • ${MAP_VIEW_DESCRIPTIONS.day.split('.')[0]} up to ${exportRangeLabel(snap.asOf)} • Uniform coordinate scale`, 12, 25);
      pdfLegend(doc, [{ label: 'Not completed', color: STATUS_COLOR.none }, ...days.map((x) => ({ label: formatDay(x), color: palette.get(x)! }))], 12, 31, pageW - 12);
      pdfMap(doc, pts, { x: 12, y: 51, w: pageW - 24, h: pageH - 63 }, model.groups, []);
    }
    await savePdf(doc, `dashboard-${fileStamp(siteLabel(d), snap.asOf)}.pdf`);
  });
}

