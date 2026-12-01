import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { MapPoint } from '../../db/types';
import type { MapModel, MapView, PointVisual } from '../../domain/map';
import { groupOutlinesBySpacing } from '../../domain/outline';
import { normKey } from '../../lib/ids';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function markerIcon(v: PointVisual, lines: string[], selected: boolean, lit = false) {
  const mark = !v.cutMark ? ''
    : v.status === 'confirmed' ? '<span class="marker-x">✕</span>'
      : v.status === 'failed' ? '<span class="marker-failed">!</span>'
        : v.status === 'na' ? '<span class="marker-na">—</span>' : '';
  const depth = lines.length ? `<span class="marker-depth">${lines.map((l) => `<span class="marker-depth-line">${esc(l)}</span>`).join('')}</span>` : '';
  return L.divIcon({
    className: 'custom-marker',
    html: `<div class="marker-hit"><div class="marker-dot${selected ? ' group-selected' : ''}${lit ? ' day-highlight' : ''}" style="background:${v.color};">${mark}</div>${depth}</div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
}

export interface LeafletProps {
  model: MapModel;
  view: MapView;
  order: boolean;
  /** By day: IDs on the picked days; everything else is faded. */
  highlight: Set<string> | null;
  groupSelected: Set<string> | null;
  placing: boolean;
  fitNonce: number;
  zoomCmd: { dir: 1 | -1; nonce: number } | null;
  onPointTap: (p: MapPoint) => void;
  onSelect: (itemId: string) => void;
  onEditPoint: (itemId: string) => void;
  onPlace: (lat: number, lng: number) => void;
  onHiddenLabels: (any: boolean) => void;
  visible: boolean;
  noun: string;
  /** Reference-only control points (street-map overlay of a survey site). */
  refs?: { id: string; lat: number; lng: number }[];
}

export function LeafletMap(props: LeafletProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ markers: L.LayerGroup; order: L.LayerGroup; groups: L.LayerGroup } | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const fitted = useRef(false);

  // Labels are only measured once the map has settled (during a zoom animation they all sit in one spot).
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleDeclutter = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => requestAnimationFrame(declutter), 150);
  };
  const declutter = () => {
    const tips = Array.from(el.current?.querySelectorAll<HTMLElement>('.leaflet-tooltip.marker-id-label') || []);
    const kept: { l: number; r: number; t: number; b: number }[] = [];
    let any = false;
    tips.forEach((t) => {
      t.style.visibility = '';
      const r = t.getBoundingClientRect();
      const box = { l: r.left - 2, r: r.right + 2, t: r.top - 2, b: r.bottom + 2 };
      if (kept.some((k) => !(box.l > k.r || box.r < k.l || box.t > k.b || box.b < k.t))) { t.style.visibility = 'hidden'; any = true; }
      else kept.push(box);
    });
    latest.current.onHiddenLabels(any);
  };
  const scaleMarkers = () => {
    if (!map.current || !el.current) return;
    const zoom = map.current.getZoom();
    const scale = Math.min(1.2, Math.max(1, 1 + (zoom - 17) * 0.04));
    const label = Math.min(22, Math.max(11.5, 11.5 + (zoom - 17) * 1.5));
    el.current.querySelectorAll<HTMLElement>('.marker-dot').forEach((d) => { d.style.transform = `scale(${scale})`; });
    el.current.querySelectorAll<HTMLElement>('.leaflet-tooltip.marker-id-label').forEach((d) => { d.style.fontSize = `${label}px`; });
    el.current.querySelectorAll<HTMLElement>('.marker-depth').forEach((d) => { d.style.fontSize = `${Math.max(8, label * 0.82)}px`; });
  };
  /*
   * Group outlines are traced once per model, relative to the spacing between points (not screen
   * pixels), then scale with the map. Tracing at the live zoom used to make the work 4× bigger per
   * zoom step (phones ran out of memory), and at low zoom dense groups fell apart into point rings.
   */
  const outlineCache = useRef<{ model: MapModel | null; rings: L.LatLng[][][]; labels: { at: L.LatLng; name: string }[] }>({ model: null, rings: [], labels: [] });
  const drawGroups = () => {
    const m = map.current;
    const lg = layers.current?.groups;
    const { model } = latest.current;
    if (!m || !lg) return;
    lg.clearLayers();
    if (!model.groups.length) return;
    const Z = 20; // fixed projection zoom: plenty of precision, and the result doesn't depend on the view
    if (outlineCache.current.model !== model) {
      const screen = model.placed.map((p) => { const pt = m.project(L.latLng(p.lat!, p.lng!), Z); return { itemId: p.itemId, x: pt.x, y: pt.y }; });
      const outs = groupOutlinesBySpacing(model.groups.filter((g) => g.kind !== 'phase'), screen); // phases have no outline
      outlineCache.current = {
        model,
        rings: outs.map((o) => [o.hull, ...o.holes].map((ring) => ring.map((p) => m.unproject(L.point(p.x, p.y), Z)))),
        labels: outs.filter((o) => o.label).map((o) => ({ at: m.unproject(L.point(o.top.x, o.top.y), Z), name: o.group.name })),
      };
    }
    const cached = outlineCache.current;
    cached.rings.forEach((rings) => {
      L.polygon(rings, { color: '#1C1E1B', weight: 2, dashArray: '7 5', fillColor: '#1C1E1B', fillOpacity: 0.05, fillRule: 'evenodd', interactive: false }).addTo(lg);
    });
    cached.labels.forEach((l) => {
      L.marker(l.at, {
        icon: L.divIcon({ className: 'group-label-icon', html: `<span>${esc(l.name)}</span>`, iconSize: [0, 0], iconAnchor: [0, 0] }),
        interactive: false, keyboard: false, zIndexOffset: -2000,
      }).addTo(lg);
    });
  };

  // Create the map once.
  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { maxZoom: 22, zoomControl: false, scrollWheelZoom: true, touchZoom: true, dragging: true, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 120, bounceAtZoomLimits: false });
    layers.current = { groups: L.layerGroup().addTo(m), order: L.layerGroup().addTo(m), markers: L.layerGroup().addTo(m) };
    m.on('click', (e: L.LeafletMouseEvent) => { if (latest.current.placing) latest.current.onPlace(e.latlng.lat, e.latlng.lng); });
    m.on('zoomend', () => { scaleMarkers(); scheduleDeclutter(); drawGroups(); });
    m.on('moveend', scheduleDeclutter);
    map.current = m;
    return () => { if (settle.current) clearTimeout(settle.current); m.remove(); map.current = null; layers.current = null; fitted.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Base map: OpenStreetMap, loaded live (its tile policy doesn't allow saving tiles offline).
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const layer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxNativeZoom: 19, maxZoom: 22, attribution: '&copy; OpenStreetMap contributors',
    });
    layer.addTo(m);
    layer.bringToBack();
    return () => { layer.remove(); };
  }, []);

  // Reference points (e.g. property corners used to place a survey grid).
  const refKey = (props.refs || []).map((r) => `${r.id}|${r.lat}|${r.lng}`).join(',');
  useEffect(() => {
    const m = map.current;
    if (!m || !props.refs?.length) return;
    const lg = L.layerGroup().addTo(m);
    props.refs.forEach((r) => {
      L.marker([r.lat, r.lng], {
        icon: L.divIcon({ className: 'ref-marker', html: '<div class="ref-diamond"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }),
        interactive: false, keyboard: false, zIndexOffset: -500,
      }).bindTooltip(esc(r.id), { permanent: true, direction: 'right', offset: [8, 0], className: 'ref-label' }).addTo(lg);
    });
    return () => { lg.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey]);

  // Markers, order arrows and group outlines.
  useEffect(() => {
    const m = map.current;
    const lay = layers.current;
    if (!m || !lay) return;
    const { model, view, order, groupSelected, highlight } = props;
    lay.markers.clearLayers();
    lay.order.clearLayers();
    model.placed.forEach((p) => {
      const v = model.visual(p.itemId, view);
      const selected = !!groupSelected && groupSelected.has(normKey(p.itemId));
      const lit = !!highlight && highlight.has(normKey(p.itemId));
      const faded = !!highlight && !lit && !selected;
      const marker = L.marker([p.lat!, p.lng!], {
        icon: markerIcon(v, model.subLines(p.itemId, view), selected, lit),
        opacity: faded ? 0.22 : 1,
        zIndexOffset: lit ? 1000 : 0,
      });
      marker.bindTooltip(esc(p.itemId), { permanent: true, direction: 'top', offset: [0, -12], className: 'marker-id-label' });
      if (groupSelected) {
        marker.on('click', () => latest.current.onPointTap(p));
      } else {
        const box = document.createElement('div');
        box.innerHTML = `<div class="popup-id">${esc(p.itemId)}</div><div class="popup-status">${esc(v.label)}</div>`;
        const sel = document.createElement('button');
        sel.className = 'popup-select-btn';
        sel.textContent = `✓ Select This ${latest.current.noun}`;
        sel.onclick = () => { m.closePopup(); latest.current.onSelect(p.itemId); };
        box.appendChild(sel);
        if (p.manual) {
          const ed = document.createElement('button');
          ed.className = 'popup-edit-btn';
          ed.textContent = '✎ Edit Point';
          ed.onclick = () => { m.closePopup(); latest.current.onEditPoint(p.itemId); };
          box.appendChild(ed);
        }
        marker.bindPopup(box);
      }
      marker.addTo(lay.markers);
    });
    if (order) {
      const crs = m.options.crs!;
      model.orderChains().forEach((chain) => {
        const pts = chain.points;
        for (let i = 0; i < pts.length - 1; i++) {
          const a = L.latLng(pts[i].lat!, pts[i].lng!), b = L.latLng(pts[i + 1].lat!, pts[i + 1].lng!);
          L.polyline([a, b], { color: chain.color, weight: 2, opacity: 0.75, interactive: false }).addTo(lay.order);
          const pa = crs.latLngToPoint(a, 20), pb = crs.latLngToPoint(b, 20);
          if (pa.distanceTo(pb) < 1) continue;
          const deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
          const mid = L.latLng(a.lat + (b.lat - a.lat) * 0.6, a.lng + (b.lng - a.lng) * 0.6);
          L.marker(mid, {
            icon: L.divIcon({ className: 'order-arrow', html: `<div style="transform:rotate(${deg}deg);color:${chain.color};">➤</div>`, iconSize: [14, 14], iconAnchor: [7, 7] }),
            interactive: false, keyboard: false, zIndexOffset: -1000,
          }).addTo(lay.order);
        }
      });
    }
    if (!fitted.current && model.placed.length) { fit(); fitted.current = true; }
    drawGroups();
    const t = setTimeout(() => { m.invalidateSize(); scaleMarkers(); scheduleDeclutter(); drawGroups(); }, 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.model, props.view, props.order, props.groupSelected, props.highlight ? [...props.highlight].sort().join('|') : '']);

  const fit = () => {
    const m = map.current;
    const pts = latest.current.model.placed;
    if (!m || !pts.length) return;
    const bounds = pts.map((p) => [p.lat!, p.lng!] as [number, number]);
    if (bounds.length === 1) m.setView(bounds[0], 18);
    else m.fitBounds(bounds, { padding: [24, 24] });
  };
  useEffect(() => { if (props.fitNonce) fit(); }, [props.fitNonce]);
  useEffect(() => {
    if (!props.zoomCmd || !map.current) return;
    if (props.zoomCmd.dir > 0) map.current.zoomIn(1); else map.current.zoomOut(1);
  }, [props.zoomCmd]);
  // The tab was hidden: Leaflet needs its size recomputed when shown.
  useEffect(() => {
    if (!props.visible || !map.current) return;
    const t = setTimeout(() => { map.current?.invalidateSize(); scheduleDeclutter(); }, 80);
    return () => clearTimeout(t);
  }, [props.visible]);

  return <div id="mapContainer" ref={el} />;
}
