import type { DayKey } from '../db/types';
import { columnRigLabel, columnWorkDay, columnsUseRigs, installationDurationMs, waterCutLabel } from '../domain/columns';
import { dashboardSnapshot, DASH_TESTS, testCountOn } from '../domain/dashboard';
import { STATUS_COLOR, completionDayAsOf, type PointStatus } from '../domain/map';
import { noteSummary, weatherPrecipLabel, weatherVisLabel, weatherWindLabel } from '../domain/notes';
import { spanMs, truckDay, truckSizeLabel } from '../domain/trucks';
import { EXPORT_DISCLAIMER } from '../lib/csv';
import { fileStamp, fmtClock, fmtElapsed, formatDay, localDay } from '../lib/format';
import { saveFile } from '../platform/files';
import { toast, withBusy } from '../state/ui';
import { columnGroups, noteGroups, photosFor, siteLabel, type ExportData } from './common';
import { pdfLegend, pdfMap, projectPoints, type DrawPoint } from './mapDraw';
import { drawPhotos } from './pdfExports';

const TODAY_COLOR = '#D9480F';
const EARLIER_COLOR = '#2B8A3E';

/** What happened on one day, gathered for the report (pure, for tests). */
export function dailyContent(d: ExportData, day: DayKey) {
  const columns = d.columns.filter((c) => columnWorkDay(c) === day)
    .sort((a, b) => new Date(a.installationStart || a.createdAt).getTime() - new Date(b.installationStart || b.createdAt).getTime());
  const cuts = d.columns.filter((c) => c.waterCut && localDay(c.waterCut.at) === day);
  const trucks = d.trucks.filter((t) => truckDay(t) === day).sort((a, b) => (a.arrival || '').localeCompare(b.arrival || ''));
  const dayNotes = d.notes.filter((n) => localDay(n.createdAt) === day).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    columns, cuts, trucks,
    weather: dayNotes.find((n) => n.kind === 'weather') || null,
    fuel: dayNotes.filter((n) => n.kind === 'fuel'),
    material: dayNotes.filter((n) => n.kind === 'material'),
    notes: dayNotes.filter((n) => n.kind === 'note'),
    tests: DASH_TESTS.map((t) => ({ label: t.label, n: testCountOn(d.state.testCounts, t.key, day) })),
  };
}

export async function dailyReportPdf(d: ExportData, day: DayKey) {
  const c = dailyContent(d, day);
  const empty = !c.columns.length && !c.trucks.length && !c.notes.length && !c.fuel.length && !c.material.length && !c.weather && !c.cuts.length;
  if (empty) { toast(`Nothing was logged on ${formatDay(day)}`); return; }
  await withBusy('Building daily report…', async () => {
    const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    const W = doc.internal.pageSize.getWidth();
    const M = 14;
    let y = 0;
    const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
    const table = (head: string[], body: unknown[][], extra: object = {}) => {
      autoTable(doc, {
        startY: y, head: [head], body: body as never, margin: { left: M, right: M },
        styles: { fontSize: 8, cellPadding: 1.8 }, headStyles: { fillColor: [28, 30, 27] }, ...extra,
      });
      y = lastY() + 6;
    };
    const section = (title: string) => {
      if (y > doc.internal.pageSize.getHeight() - 30) { doc.addPage(); y = 16; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(28, 30, 27);
      doc.setFillColor(217, 72, 15); doc.circle(M + 1, y - 1.2, 1, 'F');
      doc.text(title.toUpperCase(), M + 4, y);
      y += 3;
    };
    const noun = d.noun, nouns = d.nouns;

    // Header
    doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(28, 30, 27);
    doc.text('Daily Report', M, 18);
    doc.setFontSize(11);
    doc.text(siteLabel(d), M, 25);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60);
    doc.text(formatDay(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), W - M, 18, { align: 'right' });
    doc.setFontSize(7.5);
    doc.text(`Exported ${new Date().toLocaleString()}`, W - M, 25, { align: 'right' });

    // Progress to date
    const snap = dashboardSnapshot({
      site: d.site, columns: d.columns, trucks: d.trucks, notes: d.notes, plan: d.state.sitePlan, groups: d.state.mapGroups,
      testCounts: d.state.testCounts, settings: d.state.dashSettings, currentElevation: d.currentElevation, asOf: day, nouns,
    });
    y = 33;
    doc.setFillColor(226, 222, 212); doc.roundedRect(M, y, W - 2 * M, 4, 1, 1, 'F');
    if (snap.pct > 0) { doc.setFillColor(43, 138, 62); doc.roundedRect(M, y, Math.max(2, ((W - 2 * M) * snap.pct) / 100), 4, 1, 1, 'F'); }
    doc.setFontSize(8.5); doc.setTextColor(60);
    doc.text(snap.progressText, M, y + 9);
    y += 16;
    section('Production summary');
    table(['', 'This day', 'To date', 'Total', 'Remaining'], snap.rows.map((r) => [r.label, r.today, r.toDate, r.total, r.remaining]), { columnStyles: { 0: { fontStyle: 'bold' } } });
    if (snap.rigs) table(['Rig', 'This day', 'To date', 'Metres to date'], snap.rigs.map((r) => [r.label, r.today, r.toDate, r.metres]), { columnStyles: { 0: { fontStyle: 'bold' } } });

    if (c.weather) {
      const w = c.weather;
      section('Weather');
      table(['High', 'Low', 'Sky', 'Wind', 'Precip', 'Visibility', 'Warnings'], [[
        w.tempHigh != null ? `${w.tempHigh}°C` : '—', w.tempLow != null ? `${w.tempLow}°C` : '—', w.sky || '—',
        weatherWindLabel(w) || '—', weatherPrecipLabel(w) || 'None', weatherVisLabel(w) || '—', (w.warnings || []).join(', ') || 'None',
      ]]);
      if (w.text) { doc.setFontSize(8); doc.setTextColor(60); doc.text(w.text, M, y - 2, { maxWidth: W - 2 * M }); y += 4; }
    }

    section(`${nouns} installed (${c.columns.length})`);
    const rigCol = columnsUseRigs(d.site, d.columns);
    if (c.columns.length) {
      table([`${noun} ID`, ...(rigCol ? ['Rig'] : []), 'Depth', 'Strokes', 'Operator', 'Start', 'End', 'Time', 'Water cut', 'Notes'],
        c.columns.map((e) => {
          const ms = installationDurationMs(e);
          return [e.itemId, ...(rigCol ? [columnRigLabel(d.site, e)] : []), e.depth || '', e.strokes ?? '', e.operator || '',
            e.installationStart ? fmtClock(e.installationStart) : '', e.installationEnd ? fmtClock(e.installationEnd) : '',
            ms ? fmtElapsed(ms) : '', waterCutLabel(e.waterCut), e.notes || ''];
        }), { styles: { fontSize: 7.5, cellPadding: 1.6 } });
    } else { doc.setFontSize(8.5); doc.setTextColor(90); doc.text(`No ${nouns.toLowerCase()} installed.`, M, y + 2); y += 8; }

    if (c.cuts.length) {
      section(`Water cuts recorded (${c.cuts.length})`);
      table([`${noun} ID`, 'Result', 'Time', 'Notes'], c.cuts.map((e) => [e.itemId, waterCutLabel(e.waterCut), fmtClock(e.waterCut!.at), e.waterCut!.notes || '']));
    }
    if (c.trucks.length) {
      section(`Trucks (${c.trucks.length})`);
      table(['Truck', 'Size', 'Arrived', 'Departed', 'On site', 'Pump time', 'Strokes', 'Notes'], c.trucks.map((t) => {
        const site = spanMs(t.arrival, t.departure), pump = spanMs(t.pumpStart, t.pumpEnd);
        return [t.truckId, truckSizeLabel(t), t.arrival ? fmtClock(t.arrival) : '', t.departure ? fmtClock(t.departure) : '',
          site !== null ? fmtElapsed(site) : '', pump !== null ? fmtElapsed(pump) : '', t.strokes ?? '', t.notes || ''];
      }));
    }
    if (c.fuel.length || c.material.length) {
      section('Fuel and material');
      table(['Time', 'Type', 'Details', 'Note'], [...c.fuel, ...c.material].map((n) => [fmtClock(n.createdAt), n.kind === 'fuel' ? 'Fuel' : 'Material', noteSummary(n), n.text || '']));
    }
    if (c.tests.some((t) => t.n)) {
      section('Tests');
      table(['Test', 'Count'], c.tests.map((t) => [t.label, String(t.n)]));
    }
    if (c.notes.length) {
      section('Notes');
      table(['Time', 'Note', 'Photos'], c.notes.map((n) => [fmtClock(n.createdAt), n.text || '', n.photoIds.length || '']), { columnStyles: { 0: { cellWidth: 20 }, 2: { cellWidth: 16 } } });
    }

    // Map: this day's work in orange, earlier work in green. (Phases switched off on the Map tab are left out.)
    const model = d.mapModel;
    if (model.placed.length) {
      doc.addPage('letter', 'l');
      const PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(28, 30, 27);
      doc.text(`Site map — ${formatDay(day)}`, 12, 14);
      const asOf = completionDayAsOf(d.columns, day);
      const status = (id: string): PointStatus => {
        const e = asOf.entry(id);
        if (!e) return 'none';
        if (e.waterCut && localDay(e.waterCut.at) <= day) return e.waterCut.status === 'failed' ? 'failed' : e.waterCut.status === 'na' ? 'na' : 'confirmed';
        return 'poured';
      };
      const pts: DrawPoint[] = projectPoints(model.placed, model.plan.mode).map((p) => {
        const built = asOf.day(p.itemId);
        const e = asOf.entry(p.itemId);
        return { ...p, status: status(p.itemId), mark: true, lines: built === day && e?.depth ? [String(e.depth)] : [],
          color: built === day ? TODAY_COLOR : built ? EARLIER_COLOR : STATUS_COLOR.none };
      });
      const chains = model.orderChains().map((ch) => ({ ...ch, points: ch.points.filter((p) => model.completionDay(p.itemId) === day) })).filter((ch) => ch.points.length > 1);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90);
      doc.text(`${model.plan.mode === 'survey' ? 'Survey-coordinate plan' : 'GPS coordinate plan'} • Arrows show the order this day's ${nouns.toLowerCase()} were built • Depth shown under this day's ${nouns.toLowerCase()}`, 12, 20);
      pdfLegend(doc, [
        { label: `Built ${formatDay(day, { month: 'short', day: 'numeric' })}`, color: TODAY_COLOR },
        { label: 'Built earlier', color: EARLIER_COLOR },
        { label: 'Not built yet', color: STATUS_COLOR.none },
        { label: 'Cut confirmed', color: '#46483F', mark: '✕' }, { label: 'Cut failed', color: '#46483F', mark: '!' },
      ], 12, 27, PW - 12);
      pdfMap(doc, pts, { x: 12, y: 33, w: PW - 24, h: PH - 45 }, model.groups, chains);
    }

    // Photos from this day.
    const photoCols = c.columns.filter((e) => (e.photoIds || []).length);
    const photoNotes = c.notes.filter((n) => n.photoIds.length);
    if (photoCols.length || photoNotes.length) {
      doc.addPage('letter', 'p');
      const photos = await photosFor([...photoCols, ...photoNotes]);
      await drawPhotos(doc, [...columnGroups(photoCols, noun), ...noteGroups(photoNotes)], 18, photos, `Photos — ${formatDay(day)}`);
    }

    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'italic'); doc.setFontSize(7); doc.setTextColor(90);
      doc.text(EXPORT_DISCLAIMER, w / 2, 6, { align: 'center' });
      doc.text(`${EXPORT_DISCLAIMER}   ·   Page ${i} of ${pages}`, w / 2, h - 5, { align: 'center' });
    }
    await saveFile(`daily-report-${fileStamp(siteLabel(d), day)}.pdf`, new Uint8Array(doc.output('arraybuffer')), 'application/pdf');
  });
}
