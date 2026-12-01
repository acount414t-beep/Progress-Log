import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MapModel, MapView } from '../../domain/map';
import { groupOutlinesBySpacing, ringPath } from '../../domain/outline';
import { normKey } from '../../lib/ids';

// Width is fixed at 600 units; the height follows the box on screen so a tall map has no empty bands.
const BASE_W = 600, PAD = 44;

function metrics(zoom: number, scale = 1) {
  const growth = Math.min(1.4, 1 + Math.log2(Math.max(1, zoom)) * 0.11);
  const labelSize = Math.min(25, 11.5 * (1 + Math.log2(Math.max(1, zoom)) * 0.24));
  return { dot: 8.5 * growth * scale, hit: 28 * growth, gap: (6 + 8.5 * growth) * scale, cross: 8 * growth * scale, label: labelSize };
}

export interface SurveyProps {
  model: MapModel;
  view: MapView;
  order: boolean;
  highlight: Set<string> | null;
  groupSelected: Set<string> | null;
  placing: boolean;
  resetNonce: number;
  zoomCmd: { dir: 1 | -1; nonce: number } | null;
  onTap: (itemId: string) => void;
  onPlace: (x: number, y: number) => void;
  onHiddenLabels: (any: boolean) => void;
  /**
   * Side panel: draw in screen pixels so dots and labels keep their normal size and a
   * bigger panel gives more room between points instead of bigger dots.
   */
  pixelSize?: boolean;
  markerScale?: number;
}

export function SurveyPlot(props: SurveyProps) {
  const { model, view, order, groupSelected, highlight } = props;
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: BASE_W, h: 420, ppu: 1 });
  const W = size.w, H = size.h;
  const CX = W / 2, CY = H / 2;
  const pixelSize = !!props.pixelSize;
  useEffect(() => {
    const el = svg.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return;
      if (pixelSize) setSize({ w: Math.round(r.width), h: Math.round(r.height), ppu: 1 });
      else setSize({ w: BASE_W, h: Math.round(Math.max(300, Math.min(1600, (BASE_W * r.height) / r.width))), ppu: r.width / BASE_W });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pixelSize]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const view_ = useRef({ zoom: 1, pan: { x: 0, y: 0 } });
  view_.current = { zoom, pan };

  // Fit survey coordinates into the 600×420 box (north up).
  const fit = useMemo(() => {
    const pts = model.placed;
    const xs = pts.map((p) => p.x!), ys = pts.map((p) => p.y!);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = maxX - minX || 1, spanY = maxY - minY || 1;
    const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
    const offX = (W - spanX * scale) / 2, offY = (H - spanY * scale) / 2;
    return {
      minX, minY, scale, offX, offY,
      base: pts.map((p) => ({ itemId: p.itemId, bx: offX + (p.x! - minX) * scale, by: H - offY - (p.y! - minY) * scale })),
    };
  }, [model.placed, W, H]);

  useEffect(() => { setZoom(1); setPan({ x: 0, y: 0 }); }, [props.resetNonce]);

  /*
   * Smooth gestures: while a finger, the wheel or a zoom animation is moving the map, the drawing is
   * moved as one layer (an SVG transform on <g>), so nothing is re-rendered per frame. When the
   * gesture ends the new zoom/pan is committed once: dots, labels and outlines are redrawn crisp.
   */
  const bgLayer = useRef<SVGGElement>(null);
  const ptLayer = useRef<SVGGElement>(null);
  const screenRef = useRef(new Map<string, { x: number; y: number }>());
  const live = useRef<{ zoom: number; pan: { x: number; y: number } } | null>(null);
  const frame = useRef(0);
  const anim = useRef(0);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cur = () => live.current || view_.current;
  const paint = () => {
    frame.current = 0;
    const g = bgLayer.current, pts = ptLayer.current, l = live.current;
    if (!g || !pts || !l) return;
    const { zoom: z0, pan: p0 } = view_.current;
    const k = l.zoom / z0;
    // Outlines and order lines scale as one layer; points keep their size and just move.
    g.setAttribute('transform', `translate(${CX + l.pan.x} ${CY + l.pan.y}) scale(${k}) translate(${-(CX + p0.x)} ${-(CY + p0.y)})`);
    const at = screenRef.current;
    for (const el of Array.from(pts.children)) {
      const sp = at.get(el.getAttribute('data-id') || '');
      if (!sp) continue;
      const nx = (sp.x - CX - p0.x) * k + CX + l.pan.x, ny = (sp.y - CY - p0.y) * k + CY + l.pan.y;
      el.setAttribute('transform', `translate(${nx - sp.x} ${ny - sp.y})`);
    }
  };
  const setLive = (zoom: number, pan: { x: number; y: number }) => {
    live.current = { zoom, pan };
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  };
  const commit = () => {
    const l = live.current;
    if (!l) return;
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
    setZoom(l.zoom);
    setPan(l.pan);
  };
  // Drop the temporary transform in the same paint as the committed redraw (no flicker).
  useLayoutEffect(() => {
    live.current = null;
    bgLayer.current?.removeAttribute('transform');
    ptLayer.current?.querySelectorAll(':scope > g[transform]').forEach((el) => el.removeAttribute('transform'));
  }, [zoom, pan]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); cancelAnimationFrame(anim.current); }, []);

  const clampZoom = (z: number) => Math.min(32, Math.max(0.6, z));
  /** Zoom by `factor` around the point (fx, fy) in viewBox units. Returns the new view without applying it. */
  const zoomedView = (from: { zoom: number; pan: { x: number; y: number } }, factor: number, fx = CX, fy = CY) => {
    const next = clampZoom(from.zoom * factor);
    const f = next / from.zoom;
    return { zoom: next, pan: { x: fx - CX + (CX + from.pan.x - fx) * f, y: fy - CY + (CY + from.pan.y - fy) * f } };
  };
  /** Animated zoom for the +/− buttons and the mouse wheel. */
  const animateZoom = (factor: number, fx = CX, fy = CY) => {
    cancelAnimationFrame(anim.current);
    const start = cur();
    const target = zoomedView(start, factor, fx, fy);
    const t0 = performance.now(), dur = 200;
    const step = (t: number) => {
      const e = Math.min(1, (t - t0) / dur), ease = 1 - Math.pow(1 - e, 3);
      // Interpolate zoom geometrically so the focus point stays put the whole way.
      const z = start.zoom * Math.pow(target.zoom / start.zoom, ease);
      const v = zoomedView(start, z / start.zoom, fx, fy);
      setLive(v.zoom, v.pan);
      if (e < 1) anim.current = requestAnimationFrame(step);
      else { anim.current = 0; if (!drag.current) commit(); }
    };
    anim.current = requestAnimationFrame(step);
  };
  useEffect(() => {
    if (props.zoomCmd) animateZoom(props.zoomCmd.dir > 0 ? 1.3 : 1 / 1.3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.zoomCmd]);
  // Wheel zoom needs a non-passive listener so the page doesn't scroll too.
  const wheelRef = useRef((_e: WheelEvent) => {});
  wheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    cancelAnimationFrame(anim.current);
    const r = svg.current!.getBoundingClientRect();
    const v = zoomedView(cur(), Math.pow(1.0018, -e.deltaY), (e.clientX - r.left) * (W / r.width), (e.clientY - r.top) * (H / r.height));
    setLive(v.zoom, v.pan);
    if (wheelTimer.current) clearTimeout(wheelTimer.current);
    wheelTimer.current = setTimeout(() => { if (!drag.current) commit(); }, 140);
  };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const m = metrics(zoom, props.markerScale ?? 1);
  const screen = fit.base.map((p) => ({ itemId: p.itemId, x: (p.bx - CX) * zoom + CX + pan.x, y: (p.by - CY) * zoom + CY + pan.y }));
  const pos = new Map(screen.map((s) => [s.itemId, s] as const));
  screenRef.current = pos;

  // Point IDs always show: size them to fit the spacing between points (never below ~9.5 px on screen).
  const spacing0 = useMemo(() => {
    const b = fit.base;
    if (b.length < 2) return Infinity;
    const nn: number[] = [];
    for (let i = 0; i < b.length; i++) {
      let best = Infinity;
      for (let j = 0; j < b.length; j++) if (i !== j) best = Math.min(best, Math.hypot(b[i].bx - b[j].bx, b[i].by - b[j].by));
      if (best > 0.01) nn.push(best);
    }
    nn.sort((a, c) => a - c);
    return nn.length ? nn[Math.floor(nn.length * 0.25)] : Infinity; // a tight-but-typical spacing
  }, [fit]);
  const idChars = useMemo(() => {
    const ls = model.placed.map((p) => p.itemId.length).sort((a, c) => a - c);
    return Math.max(3, ls.length ? ls[Math.floor(ls.length * 0.9)] : 4);
  }, [model.placed]);
  const minFont = 9.5 / (size.ppu || 1);
  const idFont = Math.max(minFont, Math.min(m.label, (spacing0 * zoom * 0.9) / (idChars * 0.62)));
  // Traced once per layout (relative to point spacing), then moved/scaled with zoom and pan.
  const baseOutlines = useMemo(() => groupOutlinesBySpacing(model.groups.filter((g) => g.kind !== 'phase'), // phases have no outline
    fit.base.map((b) => ({ itemId: b.itemId, x: b.bx, y: b.by }))), [model.groups, fit]);
  const outlines = useMemo(() => {
    const t = (p: { x: number; y: number }) => ({ x: (p.x - CX) * zoom + CX + pan.x, y: (p.y - CY) * zoom + CY + pan.y });
    return baseOutlines.map((o) => ({ ...o, hull: o.hull.map(t), holes: o.holes.map((h) => h.map(t)), top: t(o.top) }));
  }, [baseOutlines, zoom, pan.x, pan.y, CX, CY]);

  // Hide labels that would sit on top of another label or another point.
  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    const pad = m.dot + 3;
    const points = screen.map((p) => ({ id: p.itemId, x: p.x - pad, y: p.y - pad, w: pad * 2, h: pad * 2 }));
    type Box = { x: number; y: number; w: number; h: number };
    const kept: Box[] = [];
    let any = false;
    const boxOf = (t: SVGTextElement) => { const b = t.getBBox(); return { x: b.x - 1.5, y: b.y - 1, w: b.width + 3, h: b.height + 2 }; };
    const overlaps = (a: Box) => (k: Box) => !(a.x > k.x + k.w || a.x + a.w < k.x || a.y > k.y + k.h || a.y + a.h < k.y);
    // IDs: shown unless they'd sit right on top of another ID.
    el.querySelectorAll<SVGTextElement>('text.pt-label').forEach((t) => {
      t.style.display = '';
      const box = boxOf(t);
      if (kept.some(overlaps(box))) { t.style.display = 'none'; any = true; } else kept.push(box);
    });
    // Depths: only where there's room, so they appear as you zoom in.
    el.querySelectorAll<SVGTextElement>('text.pt-depth').forEach((t) => {
      t.style.display = '';
      const box = boxOf(t);
      const own = t.parentElement?.getAttribute('data-id') || '';
      const hit = overlaps(box);
      if (kept.some(hit) || points.some((p) => p.id !== own && hit(p))) { t.style.display = 'none'; any = true; }
      else kept.push(box);
    });
    props.onHiddenLabels(any);
  });

  // Pointer handling: drag to pan, pinch to zoom, tap to pick (done by hand because pointer capture swallows clicks).
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ start: { x: number; y: number }; pan: { x: number; y: number }; moved: boolean; pinching: boolean; lastPinch: { d: number; cx: number; cy: number } | null } | null>(null);
  /** Restart a one-finger drag from where the map is now (used after a pinch ends with a finger still down). */
  const dragFrom = (x: number, y: number, moved: boolean) => {
    drag.current = { start: { x, y }, pan: { ...cur().pan }, moved, pinching: false, lastPinch: null };
  };
  const local = (clientX: number, clientY: number) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (clientX - r.left) * (W / r.width), y: (clientY - r.top) * (H / r.height), sx: W / r.width, sy: H / r.height };
  };
  const pinch = () => {
    const [a, b] = [...pointers.current.values()];
    return { d: Math.hypot(b.x - a.x, b.y - a.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };
  const tap = (clientX: number, clientY: number) => {
    const p = local(clientX, clientY);
    if (props.placing) {
      const { zoom: z, pan: pn } = view_.current;
      const bx = (p.x - CX - pn.x) / z + CX;
      const by = (p.y - CY - pn.y) / z + CY;
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      props.onPlace(r3(fit.minX + (bx - fit.offX) / fit.scale), r3(fit.minY + (H - fit.offY - by) / fit.scale));
      return;
    }
    let best: string | null = null, bestD = Infinity;
    screen.forEach((s) => { const d = Math.hypot(s.x - p.x, s.y - p.y); if (d < bestD) { bestD = d; best = s.itemId; } });
    if (best && bestD <= m.hit) props.onTap(best);
  };

  const markText = (s: string) => (s === 'confirmed' ? '✕' : s === 'failed' ? '!' : s === 'na' ? '—' : '');
  const depthFont = Math.max(minFont * 0.95, Math.min(m.label, idFont * 1.05) * 0.85);

  return (
    <svg id="localPlot" ref={svg} textRendering="geometricPrecision" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet"
      onPointerDown={(e) => {
        cancelAnimationFrame(anim.current);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* ignore */ }
        if (pointers.current.size >= 2) { drag.current = { start: { x: 0, y: 0 }, pan: { ...cur().pan }, moved: true, pinching: true, lastPinch: pinch() }; return; }
        dragFrom(e.clientX, e.clientY, false);
      }}
      onPointerMove={(e) => {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const d = drag.current;
        if (!d) return;
        if (d.pinching && pointers.current.size >= 2) {
          const next = pinch();
          if (d.lastPinch && d.lastPinch.d > 0) {
            // Move with the fingers' midpoint, then zoom around it — one update per event.
            const l = local(next.cx, next.cy);
            const lp = local(d.lastPinch.cx, d.lastPinch.cy);
            const c = cur();
            const moved = { zoom: c.zoom, pan: { x: c.pan.x + (l.x - lp.x), y: c.pan.y + (l.y - lp.y) } };
            const v = zoomedView(moved, next.d / d.lastPinch.d, l.x, l.y);
            setLive(v.zoom, v.pan);
          }
          d.lastPinch = next;
          return;
        }
        const dx = e.clientX - d.start.x, dy = e.clientY - d.start.y;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
        if (d.moved) {
          const l = local(0, 0);
          setLive(cur().zoom, { x: d.pan.x + dx * l.sx, y: d.pan.y + dy * l.sy });
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.delete(e.pointerId);
        if (d && !d.moved && !d.pinching && !pointers.current.size) tap(e.clientX, e.clientY);
        if (pointers.current.size === 1) {
          const [rest] = [...pointers.current.values()];
          dragFrom(rest.x, rest.y, true); // keep panning with the finger that's left, no jump
        } else if (!pointers.current.size) {
          drag.current = null;
          commit();
        }
      }}
      onPointerCancel={(e) => {
        pointers.current.delete(e.pointerId);
        if (!pointers.current.size) { drag.current = null; commit(); }
      }}
    >
      <g ref={bgLayer}>
      {outlines.map((o, i) => (
        <g className="group-outline" pointerEvents="none" key={o.group.id + i}>
          <path fillRule="evenodd" d={ringPath(o.hull) + o.holes.map(ringPath).join('')} fill="rgba(28,30,27,0.05)" stroke="#1C1E1B" strokeWidth={2} strokeDasharray="7 5" strokeLinejoin="round" />
          {o.label && <text x={o.top.x} y={o.top.y - 5} textAnchor="middle" fontSize={Math.max(11, m.label)} fontWeight={700} fontFamily="'Oswald', sans-serif" fill="#1C1E1B" stroke="#fff" strokeWidth={3} paintOrder="stroke">{o.group.name}</text>}
        </g>
      ))}
      {order && (
        <>
          <defs>
            {model.orderChains().map((c, ci) => (
              <marker key={ci} id={`orderArrow${ci}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={c.color} /></marker>
            ))}
          </defs>
          <g pointerEvents="none">
            {model.orderChains().flatMap((c, ci) => {
              const pts = c.points.map((p) => pos.get(p.itemId)).filter((p): p is { itemId: string; x: number; y: number } => !!p);
              const inset = m.dot + 3;
              return pts.slice(0, -1).map((a, i) => {
                const b = pts[i + 1];
                const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
                if (len <= inset * 2) return null;
                const ux = dx / len, uy = dy / len;
                return <line key={`${ci}-${i}`} x1={a.x + ux * inset} y1={a.y + uy * inset} x2={b.x - ux * inset} y2={b.y - uy * inset} stroke={c.color} strokeWidth={1.6} strokeOpacity={0.75} markerEnd={`url(#orderArrow${ci})`} />;
              });
            })}
          </g>
        </>
      )}
      </g>
      <g ref={ptLayer}>
      {screen.map((s) => {
        const v = model.visual(s.itemId, view);
        const lines = model.subLines(s.itemId, view);
        const mark = v.cutMark ? markText(v.status) : '';
        const sel = groupSelected && groupSelected.has(normKey(s.itemId));
        const lit = !!highlight && highlight.has(normKey(s.itemId));
        const faded = !!highlight && !lit && !sel;
        return (
          <g className="plot-point" data-id={s.itemId} key={s.itemId} style={{ cursor: 'pointer' }} opacity={faded ? 0.22 : 1}>
            {lit && <circle cx={s.x} cy={s.y} r={m.dot + 4} fill="none" stroke="#1C1E1B" strokeWidth={3} />}
            <circle cx={s.x} cy={s.y} r={m.hit} fill="transparent" />
            {sel && <circle cx={s.x} cy={s.y} r={m.dot + 4.5} fill="none" stroke="#E8590C" strokeWidth={3.5} />}
            <circle cx={s.x} cy={s.y} r={m.dot} fill={v.color} stroke="#1C1E1B" strokeWidth={1.5} />
            {mark && <text x={s.x} y={s.y + m.cross * 0.36} textAnchor="middle" fontSize={m.cross} fontWeight={900} fill="#fff">{mark}</text>}
            <text className="pt-label" x={s.x} y={s.y - m.gap} textAnchor="middle" fontSize={idFont} fontWeight={600} fontFamily="'IBM Plex Mono', monospace" fill="#1C1E1B">{s.itemId}</text>
            {lines.map((line, i) => (
              <text key={i} className="pt-depth" x={s.x} y={s.y + m.gap + depthFont * 0.35 + i * depthFont * 1.15} textAnchor="middle" fontSize={depthFont} fontWeight={500} fontFamily="'IBM Plex Mono', monospace" fill="#4A4D46">{line}</text>
            ))}
          </g>
        );
      })}
      </g>
    </svg>
  );
}
