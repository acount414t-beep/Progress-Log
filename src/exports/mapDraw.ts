import type { jsPDF } from 'jspdf';
import type { MapGroup, MapPoint, MapMode } from '../db/types';
import type { LegendEntry, OrderChain, PointStatus } from '../domain/map';
import { groupOutlines } from '../domain/outline';
import { hexToRgb } from '../lib/colors';

export interface DrawPoint { itemId: string; x: number; y: number; color: string; status: PointStatus; lines: string[]; mark: boolean }
export interface Plotted extends DrawPoint { sx: number; sy: number }
export interface Frame { x: number; y: number; w: number; h: number }

/** GPS points are spread east-west by cos(latitude) so the plan keeps a uniform scale. */
export function projectPoints(points: MapPoint[], mode: MapMode) {
  const meanLat = mode === 'gps' && points.length ? points.reduce((s, p) => s + (p.lat || 0), 0) / points.length : 0;
  const k = Math.cos((meanLat * Math.PI) / 180) || 1;
  return points.map((p) => ({ itemId: p.itemId, x: mode === 'gps' ? (p.lng || 0) * k : p.x || 0, y: mode === 'gps' ? p.lat || 0 : p.y || 0 }));
}

export function layoutPoints(points: DrawPoint[], frame: Frame, pad: number) {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const rawX = maxX - minX, rawY = maxY - minY;
  const spanX = rawX || 1, spanY = rawY || 1;
  const scale = Math.min((frame.w - pad * 2) / spanX, (frame.h - pad * 2) / spanY);
  const drawW = spanX * scale, drawH = spanY * scale;
  const offX = frame.x + (frame.w - drawW) / 2, offY = frame.y + (frame.h - drawH) / 2;
  const plotted: Plotted[] = points.map((p) => ({
    ...p,
    sx: rawX ? offX + (p.x - minX) * scale : frame.x + frame.w / 2,
    sy: rawY ? offY + drawH - (p.y - minY) * scale : frame.y + frame.h / 2,
  }));
  let nearest = Infinity;
  for (let i = 0; i < plotted.length; i++) {
    for (let j = i + 1; j < plotted.length; j++) {
      const d = Math.hypot(plotted[j].sx - plotted[i].sx, plotted[j].sy - plotted[i].sy);
      if (d > 0.001 && d < nearest) nearest = d;
    }
  }
  return { plotted, nearest };
}

const rgb = (c: string | number[]) => (Array.isArray(c) ? (c as [number, number, number]) : hexToRgb(c));
const markChar = (s: PointStatus) => (s === 'failed' ? '!' : s === 'na' ? '—' : s === 'confirmed' ? '×' : '');

/** Legend dots across the top of a PDF page; returns the y below it. */
export function pdfLegend(doc: jsPDF, entries: LegendEntry[], x0: number, y0: number, maxX: number) {
  let x = x0, y = y0;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  entries.forEach((e) => {
    const w = doc.getTextWidth(e.label) + 9;
    if (x + w > maxX) { x = x0; y += 5; }
    doc.setFillColor(...rgb(e.color));
    doc.setDrawColor(28, 30, 27);
    doc.circle(x, y, 1.6, 'FD');
    if (e.mark) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(5); doc.setTextColor(255);
      doc.text(e.mark === '✕' ? '×' : e.mark, x, y + 0.6, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5);
    }
    doc.setTextColor(70);
    doc.text(e.label, x + 3.2, y + 0.8);
    x += w;
  });
  return y;
}

/** Points, labels, group outlines and order arrows inside a frame on a PDF page (mm). */
export function pdfMap(doc: jsPDF, points: DrawPoint[], frame: Frame, groups: MapGroup[], chains: OrderChain[]) {
  doc.setFillColor(237, 234, 226);
  doc.setDrawColor(207, 201, 184);
  doc.roundedRect(frame.x, frame.y, frame.w, frame.h, 2, 2, 'FD');
  if (!points.length) return;
  const { plotted, nearest: n0 } = layoutPoints(points, frame, 13);
  const nearest = Number.isFinite(n0) ? n0 : 8;
  // Exact fitted positions: dense plans get smaller symbols, never moved points.
  const r = Math.max(0.3, Math.min(2.5, nearest * 0.32));
  const font = Math.max(6, Math.min(8, nearest * 0.85));
  const hasLines = plotted.some((p) => p.lines.length);
  const depthFont = hasLines ? Math.max(5.5, font * 0.92) : 0;
  const ptMm = 0.352777;
  const gap = Math.max(0.6, r * 0.35);

  const outlines = groupOutlines(groups.filter((g) => g.kind !== 'phase'), // phases have no outline
    plotted.map((p) => ({ itemId: p.itemId, x: p.sx, y: p.sy })), r + gap + font * 0.3528 + 0.8);
  if (outlines.length) {
    doc.setDrawColor(28, 30, 27); doc.setLineWidth(0.35); doc.setLineDashPattern([1.8, 1.2], 0);
    outlines.forEach((o) => {
      [o.hull, ...o.holes].forEach((ring) => {
        for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; doc.line(a.x, a.y, b.x, b.y); }
      });
    });
    doc.setLineDashPattern([], 0);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
    outlines.forEach((o) => {
      if (!o.label) return;
      doc.setTextColor(28, 30, 27);
      doc.text(o.group.name, o.top.x, o.top.y - 1.2, { align: 'center' });
    });
  }

  if (chains.length) {
    const pos = new Map(plotted.map((p) => [p.itemId, p] as const));
    const inset = r + 0.6;
    const head = Math.max(0.9, Math.min(1.8, r * 0.8));
    doc.setLineWidth(0.25);
    chains.forEach((c) => {
      const order = c.points.map((p) => pos.get(p.itemId)).filter((p): p is Plotted => !!p);
      doc.setDrawColor(...hexToRgb(c.color));
      doc.setFillColor(...hexToRgb(c.color));
      for (let i = 0; i < order.length - 1; i++) {
        const a = order[i], b = order[i + 1];
        const dx = b.sx - a.sx, dy = b.sy - a.sy, len = Math.hypot(dx, dy);
        if (len <= inset * 2 + head) continue;
        const ux = dx / len, uy = dy / len;
        const x2 = b.sx - ux * inset, y2 = b.sy - uy * inset;
        const bx = x2 - ux * head, by = y2 - uy * head;
        doc.line(a.sx + ux * inset, a.sy + uy * inset, bx, by);
        doc.triangle(x2, y2, bx - uy * head * 0.5, by + ux * head * 0.5, bx + uy * head * 0.5, by - ux * head * 0.5, 'F');
      }
    });
  }

  plotted.forEach((p) => {
    doc.setFillColor(...hexToRgb(p.color));
    doc.setDrawColor(28, 30, 27);
    doc.setLineWidth(Math.max(0.12, r * 0.16));
    doc.circle(p.sx, p.sy, r, 'FD');
    const m = p.mark ? markChar(p.status) : '';
    if (m) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(Math.max(2.5, Math.min(7, r * 4.5)));
      doc.setTextColor(255);
      doc.text(m, p.sx, p.sy + r * 0.36, { align: 'center' });
    }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(font); doc.setTextColor(28, 30, 27);
    doc.text(String(p.itemId), p.sx, p.sy - r - gap, { align: 'center' });
    if (p.lines.length) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(depthFont); doc.setTextColor(70);
      const cap = depthFont * ptMm * 0.72, lineH = depthFont * ptMm * 1.15;
      p.lines.forEach((line, i) => doc.text(String(line), p.sx, p.sy + r + gap + cap + i * lineH, { align: 'center' }));
    }
  });
}

/** One map view as a PNG (tabloid landscape at 150 dpi) for the Excel workbook. */
export function canvasMap(points: DrawPoint[], legend: LegendEntry[], description: string, groups: MapGroup[], chains: OrderChain[], orderNote: string) {
  const W = 17 * 150, H = 11 * 150;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'middle';
  ctx.font = '24px Helvetica, Arial, sans-serif'; ctx.fillStyle = '#1C1E1B';
  ctx.fillText(description, 40, 34);
  ctx.font = '22px Helvetica, Arial, sans-serif';
  let lx = 40, ly = 80;
  legend.forEach((e) => {
    const w = ctx.measureText(e.label).width + 52;
    if (lx + w > W - 40) { lx = 40; ly += 38; }
    ctx.beginPath(); ctx.arc(lx + 12, ly, 11, 0, Math.PI * 2);
    ctx.fillStyle = e.color; ctx.fill();
    ctx.strokeStyle = '#1C1E1B'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#46483F'; ctx.fillText(e.label, lx + 32, ly);
    lx += w;
  });
  if (orderNote) { ly += 38; ctx.fillStyle = '#46483F'; ctx.fillText(orderNote, 40, ly); }
  const frame = { x: 30, y: ly + 34, w: W - 60, h: H - ly - 64 };
  ctx.fillStyle = '#EDEAE2'; ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
  const { plotted, nearest: n0 } = layoutPoints(points, frame, 70);
  const nearest = Number.isFinite(n0) && n0 > 0.5 ? n0 : 60;
  const r = Math.max(4, Math.min(14, nearest * 0.3));
  const font = Math.max(12, Math.min(22, nearest * 0.42));
  const gap = Math.max(2, r * 0.35);

  const outlines = groupOutlines(groups.filter((g) => g.kind !== 'phase'), // phases have no outline
    plotted.map((p) => ({ itemId: p.itemId, x: p.sx, y: p.sy })), r + gap + font * 1.7);
  ctx.setLineDash([14, 9]); ctx.strokeStyle = '#1C1E1B'; ctx.lineWidth = 3;
  outlines.forEach((o) => {
    ctx.beginPath();
    [o.hull, ...o.holes].forEach((ring) => { ring.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); });
    ctx.fillStyle = 'rgba(28,30,27,0.05)'; ctx.fill('evenodd'); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.font = `bold ${Math.max(18, font + 2)}px Helvetica, Arial, sans-serif`;
  outlines.forEach((o) => {
    if (!o.label) return;
    ctx.lineWidth = 5; ctx.strokeStyle = '#FFFFFF'; ctx.strokeText(o.group.name, o.top.x, o.top.y - 12);
    ctx.fillStyle = '#1C1E1B'; ctx.fillText(o.group.name, o.top.x, o.top.y - 12);
  });
  if (chains.length) {
    const pos = new Map(plotted.map((p) => [p.itemId, p] as const));
    const inset = r + 3, head = Math.max(8, r * 0.9);
    ctx.lineWidth = 2.5; ctx.globalAlpha = 0.8;
    chains.forEach((c) => {
      const order = c.points.map((p) => pos.get(p.itemId)).filter((p): p is Plotted => !!p);
      ctx.strokeStyle = c.color; ctx.fillStyle = c.color;
      for (let i = 0; i < order.length - 1; i++) {
        const a = order[i], b = order[i + 1];
        const dx = b.sx - a.sx, dy = b.sy - a.sy, len = Math.hypot(dx, dy);
        if (len <= inset * 2 + head) continue;
        const ux = dx / len, uy = dy / len;
        const x2 = b.sx - ux * inset, y2 = b.sy - uy * inset, bx = x2 - ux * head, by = y2 - uy * head;
        ctx.beginPath(); ctx.moveTo(a.sx + ux * inset, a.sy + uy * inset); ctx.lineTo(bx, by); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(bx - uy * head * 0.5, by + ux * head * 0.5); ctx.lineTo(bx + uy * head * 0.5, by - ux * head * 0.5); ctx.closePath(); ctx.fill();
      }
    });
    ctx.globalAlpha = 1;
  }
  plotted.forEach((p) => {
    ctx.beginPath(); ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
    ctx.fillStyle = p.color; ctx.fill();
    ctx.strokeStyle = '#1C1E1B'; ctx.lineWidth = Math.max(1.5, r * 0.16); ctx.stroke();
    const m = p.mark ? markChar(p.status) : '';
    if (m) { ctx.font = `bold ${Math.max(8, r * 1.3)}px Helvetica, Arial, sans-serif`; ctx.fillStyle = '#FFFFFF'; ctx.fillText(m, p.sx, p.sy + 1); }
  });
  ctx.lineJoin = 'round';
  plotted.forEach((p) => {
    ctx.textBaseline = 'bottom';
    ctx.font = `bold ${font}px Helvetica, Arial, sans-serif`;
    ctx.lineWidth = 4; ctx.strokeStyle = '#FFFFFF';
    ctx.strokeText(String(p.itemId), p.sx, p.sy - r - gap);
    ctx.fillStyle = '#1C1E1B'; ctx.fillText(String(p.itemId), p.sx, p.sy - r - gap);
    if (p.lines.length) {
      ctx.textBaseline = 'top';
      ctx.font = `${font * 0.92}px Helvetica, Arial, sans-serif`;
      p.lines.forEach((line, i) => {
        const y = p.sy + r + gap + i * font * 0.95;
        ctx.strokeText(line, p.sx, y);
        ctx.fillStyle = '#46483F'; ctx.fillText(line, p.sx, y);
      });
    }
  });
  return { dataUrl: canvas.toDataURL('image/png'), width: W, height: H };
}
