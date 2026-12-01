import { useMemo, useState } from 'react';
import type { MapPoint, SitePlan } from '../../db/types';
import { parseSitePlanCsv } from '../../domain/csvImports';
import { MAP_VIEW_DESCRIPTIONS, isPlaced, type MapView } from '../../domain/map';
import { readUploadText } from '../../lib/sheetFile';
import { formatDay, plural } from '../../lib/format';
import { newId, normKey } from '../../lib/ids';
import { depthValue, formatElevation, parseNumberLoose } from '../../lib/numbers';
import { UPLOAD_ACCEPT, pickFile } from '../../platform/files';
import { useSiteData } from '../../state/siteData';
import { alertDialog, confirmDialog, requestExport, toast } from '../../state/ui';
import { Card, ExportButtons, Status } from '../../ui/Card';
import { LeafletMap } from './LeafletMap';
import { PointsTable } from './PointsTable';
import { goTab } from '../../state/ui';
import { updateSiteState } from '../../db/repo';
import { georefSummary } from '../../domain/georef';
import { SurveyPlot } from './SurveyPlot';
import { MultiLogPanel } from './MultiLog';
import { applyPointGroup, setPhaseVisible, startMultiLog, highlightedIds, MAP_VIEWS, orderActive, resolvedView, saveGroups, savePlan, selectIntoProduction, useMapUi } from './mapState';

function Legend() {
  const { mapModel: model } = useSiteData();
  const ui = useMapUi();
  const view = resolvedView(ui);
  const { entries, message } = model.legend(view);
  const chains = orderActive(ui) ? model.orderChains() : [];
  const picked = new Set(ui.highlightDays);
  const dayCounts = new Map<string, number>();
  if (view === 'day') model.placed.forEach((p) => { const d = model.completionDay(p.itemId); if (d) dayCounts.set(d, (dayCounts.get(d) || 0) + 1); });
  const toggleDay = (day: string) => useMapUi.setState({ highlightDays: picked.has(day) ? ui.highlightDays.filter((d) => d !== day) : [...ui.highlightDays, day] });
  return (
    <div className="legend">
      <div className="legend-desc">{MAP_VIEW_DESCRIPTIONS[view]}{view === 'day' && dayCounts.size > 0 ? ' Tap a date to highlight its columns.' : ''}</div>
      {message && <span>{message}</span>}
      {view === 'day' ? (
        <>
          <span><i className="dot" style={{ background: entries[0]?.color }} />Not completed</span>
          {[...model.dayPalette].map(([day, color]) => (
            <button type="button" key={day} className={`legend-day${picked.has(day) ? ' active' : ''}${picked.size && !picked.has(day) ? ' dim' : ''}`}
              aria-pressed={picked.has(day)} onClick={() => toggleDay(day)}>
              <i className="dot" style={{ background: color }} />{formatDay(day)} <small>({dayCounts.get(day) || 0})</small>
            </button>
          ))}
          {picked.size > 0 && <button type="button" className="legend-day legend-clear" onClick={() => useMapUi.setState({ highlightDays: [] })}>Show all</button>}
        </>
      ) : entries.map((e) => (
        <span key={e.label}><i className="dot" style={{ background: e.color }} />{e.label}</span>
      ))}
      {orderActive(ui) && (!model.usesRigs
        ? <span>→ Order of production ({chains[0]?.points.length || 0})</span>
        : chains.length ? chains.map((c) => <span key={c.label}><i className="order-swatch" style={{ background: c.color }} />{c.label} order ({c.points.length})</span>)
          : <span>→ Order of production (none yet)</span>)}
    </div>
  );
}

function PointForm() {
  const { siteId, model, noun } = useSiteData();
  const editId = useMapUi((s) => s.pointForm);
  const plan = model.plan;
  const survey = plan.mode === 'survey';
  const editing = editId ? model.point(editId) : null;
  const [f, setF] = useState(() => ({
    id: editing?.itemId || '',
    a: editing ? String((survey ? editing.y : editing.lat) ?? '') : '',
    b: editing ? String((survey ? editing.x : editing.lng) ?? '') : '',
    elev: editing?.elevation != null ? String(editing.elevation) : '',
    target: editing?.target != null ? String(editing.target) : '',
    depth: editing?.depth != null ? String(editing.depth) : '',
    group: editing ? model.groupOf(editing.itemId)?.name || '' : '',
    phase: editing ? model.phaseOf(editing.itemId)?.name || '' : '',
  }));
  if (editId === null) return null;
  const close = () => useMapUi.setState({ pointForm: null });
  const num = (raw: string, label: string, parse: (v: string) => number | null): { v: number | null } | null => {
    if (!raw.trim()) return { v: null };
    const v = parse(raw.trim());
    if (v === null || !Number.isFinite(v)) { toast(`${label} must be a number`); return null; }
    return { v };
  };
  const save = async () => {
    const itemId = f.id.trim();
    if (!itemId) { toast(`Enter a ${noun} ID`); return; }
    const clash = model.point(itemId);
    if (clash && clash !== editing) {
      if (clash.manual) { if (await confirmDialog(`${clash.itemId} is already on the map. Edit that point instead?`, { ok: 'Edit it' })) useMapUi.setState({ pointForm: clash.itemId }); }
      else await alertDialog(`${clash.itemId} is already on the map from the CSV, so it can't be added again.`);
      return;
    }
    const a = num(f.a, survey ? 'Northing' : 'Latitude', Number); if (!a) return;
    const b = num(f.b, survey ? 'Easting' : 'Longitude', Number); if (!b) return;
    if ((a.v === null) !== (b.v === null)) { toast(`Enter both ${survey ? 'Northing and Easting' : 'Latitude and Longitude'}, or leave both blank`); return; }
    if (!survey && a.v !== null && (a.v < -90 || a.v > 90 || b.v! < -180 || b.v! > 180)) { toast('Latitude must be −90 to 90 and Longitude −180 to 180'); return; }
    const elev = num(f.elev, 'Elevation', parseNumberLoose); if (!elev) return;
    const target = num(f.target, 'Target', depthValue); if (!target) return;
    const depth = num(f.depth, 'Depth', depthValue); if (!depth) return;
    const point: MapPoint = { itemId, elevation: elev.v, depth: depth.v, target: target.v, manual: true };
    if (a.v !== null) { if (survey) { point.x = b.v!; point.y = a.v; } else { point.lat = a.v; point.lng = b.v!; } }
    const next: SitePlan = {
      ...plan,
      points: plan.points.filter((p) => p !== editing).concat(a.v !== null ? [point] : []),
      unplaced: plan.unplaced.filter((p) => p !== editing).concat(a.v === null ? [point] : []),
    };
    await savePlan(siteId, next);
    await applyPointGroup(siteId, itemId, editing ? editing.itemId : null, f.group);
    await applyPointGroup(siteId, itemId, editing ? editing.itemId : null, f.phase, 'phase');
    close();
    if (a.v === null) useMapUi.setState({ unplacedOpen: true });
    toast(`${editing ? 'Updated' : 'Added'} ${itemId}${a.v === null ? ' — no coordinates yet' : ''}`);
  };
  const keys = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } else if (e.key === 'Escape') close(); };
  return (
    <div className="group-builder">
      <div className="group-builder-title">{editing ? `Edit Point ${editing.itemId}` : 'Add Point'}</div>
      <div className="field"><label>{noun} ID</label><input type="text" autoFocus placeholder="e.g. C-101" value={f.id} onKeyDown={keys} onChange={(e) => setF({ ...f, id: e.target.value })} /></div>
      <div className="row2">
        <div className="field"><label>{survey ? 'Northing' : 'Latitude'}</label><input type="text" inputMode="decimal" placeholder="Optional" value={f.a} onKeyDown={keys} onChange={(e) => setF({ ...f, a: e.target.value })} /></div>
        <div className="field"><label>{survey ? 'Easting' : 'Longitude'}</label><input type="text" inputMode="decimal" placeholder="Optional" value={f.b} onKeyDown={keys} onChange={(e) => setF({ ...f, b: e.target.value })} /></div>
      </div>
      <div className="row2">
        <div className="field"><label>Elevation</label><input type="text" inputMode="decimal" value={f.elev} onKeyDown={keys} onChange={(e) => setF({ ...f, elev: e.target.value })} /></div>
        <div className="field"><label>Group</label>
          <input type="text" list="pointGroupOptions" placeholder="None" value={f.group} onKeyDown={keys} onChange={(e) => setF({ ...f, group: e.target.value })} />
          <datalist id="pointGroupOptions">{model.standardGroups.map((g) => <option key={g.id} value={g.name} />)}</datalist></div>
      </div>
      <div className="field"><label>Phase</label>
        <input type="text" list="pointPhaseOptions" placeholder="None" value={f.phase} onKeyDown={keys} onChange={(e) => setF({ ...f, phase: e.target.value })} />
        <datalist id="pointPhaseOptions">{model.phases.map((g) => <option key={g.id} value={g.name} />)}</datalist></div>
      <div className="row2">
        <div className="field"><label>Target (m)</label><input type="text" inputMode="decimal" value={f.target} onKeyDown={keys} onChange={(e) => setF({ ...f, target: e.target.value })} /></div>
        <div className="field"><label>Depth (m)</label><input type="text" inputMode="decimal" value={f.depth} onKeyDown={keys} onChange={(e) => setF({ ...f, depth: e.target.value })} /></div>
      </div>
      <div className="group-builder-count">Leave the coordinates blank to list the point in the corner of the map, then tap Place to put it on the map.</div>
      <div className="row2">
        <button type="button" className="btn btn-save" onClick={() => void save()}>Save Point</button>
        <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
      </div>
      {editing && <button type="button" className="btn btn-ghost btn-sm map-point-delete" onClick={() => void deletePoint(siteId, plan, editing)}>Delete Point</button>}
    </div>
  );
}

async function deletePoint(siteId: string, plan: SitePlan, pt: MapPoint) {
  if (!pt.manual) { toast('Only points added by hand can be deleted'); return; }
  if (!(await confirmDialog(`Delete point ${pt.itemId} from the map? Logged records are not changed.`, { ok: 'Delete', danger: true }))) return;
  await savePlan(siteId, { ...plan, points: plan.points.filter((p) => p !== pt), unplaced: plan.unplaced.filter((p) => p !== pt) });
  await applyPointGroup(siteId, pt.itemId, null, '');
  const s = useMapUi.getState();
  useMapUi.setState({ pointForm: s.pointForm === pt.itemId ? null : s.pointForm, placingId: s.placingId === pt.itemId ? null : s.placingId, detailId: null });
  toast(`Deleted ${pt.itemId}`, { label: 'Undo', run: () => { void savePlan(siteId, plan); } });
}

function GroupBuilder() {
  const { siteId, model } = useSiteData();
  const gb = useMapUi((s) => s.groupBuild);
  if (!gb) return null;
  const n = gb.selected.size;
  const save = async () => {
    const name = gb.name.trim();
    const phase = gb.kind === 'phase';
    const what = phase ? 'phase' : 'group';
    if (!name) { toast(`Enter a ${what} name`); return; }
    if (model.groups.some((g) => g.id !== gb.id && normKey(g.name) === normKey(name))) { toast('A group or phase with that name already exists'); return; }
    if (!n) { toast('Tap at least one point on the map'); return; }
    const ids = model.placed.filter((p) => gb.selected.has(normKey(p.itemId))).map((p) => p.itemId);
    const onMap = new Set(ids.map(normKey));
    const existing = gb.id ? model.groups.find((g) => g.id === gb.id) : null;
    (existing ? existing.itemIds : []).forEach((c) => { if (gb.selected.has(normKey(c)) && !onMap.has(normKey(c))) ids.push(c); });
    const taken = new Set(ids.map(normKey));
    const kindOf = (isP: boolean) => (isP ? { kind: 'phase' as const } : {});
    // One phase and one standard group per point: take these points out of other groups of the same type.
    const next = (existing
      ? model.groups.map((g) => (g.id === existing.id ? { id: g.id, name, itemIds: ids, createdAt: g.createdAt, ...kindOf(phase) } : g))
      : [...model.groups, { id: newId('grp'), name, itemIds: ids, createdAt: new Date().toISOString(), ...kindOf(phase) }])
      .map((g) => (g.name !== name && (g.kind === 'phase') === phase ? { ...g, itemIds: g.itemIds.filter((c) => !taken.has(normKey(c))) } : g))
      .filter((g) => g.itemIds.length);
    await saveGroups(siteId, next);
    useMapUi.setState({ groupBuild: null });
    toast(`${existing ? 'Updated' : 'Created'} ${what} ${name}`);
  };
  return (
    <div className="group-builder">
      <div className="group-builder-title">{gb.id ? `Edit ${gb.kind === 'phase' ? 'Phase' : 'Group'}` : 'Make Group'}</div>
      <div className="field"><label>Type</label>
        <div className="seg-toggle seg-wide" role="group" aria-label="Group type">
          <button type="button" className={gb.kind !== 'phase' ? 'active' : ''} aria-pressed={gb.kind !== 'phase'} onClick={() => useMapUi.setState({ groupBuild: { ...gb, kind: 'standard' } })}>Standard group</button>
          <button type="button" className={gb.kind === 'phase' ? 'active' : ''} aria-pressed={gb.kind === 'phase'} onClick={() => useMapUi.setState({ groupBuild: { ...gb, kind: 'phase' } })}>Phase</button>
        </div>
        <div className="csv-hint" style={{ marginTop: 4 }}>{gb.kind === 'phase'
          ? 'A phase can be switched on or off on the maps (eye button in the list below). A column can be in one phase and one standard group.'
          : 'A production group: outlined on the maps with its own progress on the dashboard.'}</div>
      </div>
      <div className="field"><label>{gb.kind === 'phase' ? 'Phase name' : 'Group name'}</label>
        <input type="text" placeholder={gb.kind === 'phase' ? 'e.g. Phase 1' : 'e.g. Grid A – North'} value={gb.name} onChange={(e) => useMapUi.setState({ groupBuild: { ...gb, name: e.target.value } })} /></div>
      <div className="group-builder-count">{plural(n, 'point')} selected — tap points on the map to add or remove</div>
      <div className="row2">
        <button type="button" className="btn btn-save" onClick={() => void save()}>Save {gb.kind === 'phase' ? 'Phase' : 'Group'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => useMapUi.setState({ groupBuild: null })}>Cancel</button>
      </div>
    </div>
  );
}

function UnplacedBox() {
  const { siteId, site, model, state } = useSiteData();
  const { placingId, unplacedOpen } = useMapUi();
  const list = model.plan.unplaced;
  if (!list.length) return null;
  return (
    <div className="unplaced-box">
      <button type="button" className="unplaced-head" aria-expanded={unplacedOpen} onClick={() => useMapUi.setState({ unplacedOpen: !unplacedOpen })}>
        No coordinates ({list.length}) <span>{unplacedOpen ? '▾' : '▸'}</span>
      </button>
      {unplacedOpen && (
        <div className="unplaced-list">
          {list.map((p) => {
            const meta = [p.target != null ? `T ${formatElevation(p.target)}` : '', p.depth != null ? `D ${formatElevation(p.depth)}` : ''].filter(Boolean).join(' · ');
            return (
              <div className={`unplaced-row${placingId === p.itemId ? ' placing' : ''}`} key={p.itemId}>
                <div className="unplaced-id">{p.itemId}{meta && <span>{meta}</span>}</div>
                <div className="unplaced-actions">
                  <button type="button" onClick={() => useMapUi.setState({ placingId: p.itemId, groupBuild: null, pointForm: null, detailId: null })}>Place</button>
                  <button type="button" onClick={() => useMapUi.setState({ pointForm: p.itemId, groupBuild: null })}>Edit</button>
                  <button type="button" onClick={() => selectIntoProduction(p.itemId, site, state.timers, state.drafts)}>Select</button>
                  <button type="button" className="unplaced-delete" aria-label={`Delete ${p.itemId}`} onClick={() => void deletePoint(siteId, model.plan, p)}>✕</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SitePlanCard() {
  const { siteId, model, georef } = useSiteData();
  const [showFit, setShowFit] = useState(false);
  const [withGroups, setWithGroups] = useState(true);
  const [status, setStatus] = useState({ text: '', err: false });
  const n = model.allPoints.length;
  const upload = async () => {
    const file = await pickFile(UPLOAD_ACCEPT);
    if (!file) return;
    setStatus({ text: `Reading ${file.name}...`, err: false });
    try {
      const parsed = parseSitePlanCsv(await readUploadText(file));
      const manual = model.allPoints.filter((p) => p.manual).length;
      if (manual && !(await confirmDialog(`Uploading replaces the whole map, including ${plural(manual, 'point')} added by hand. Continue?`, { ok: 'Replace map', danger: true }))) { setStatus({ text: 'Upload cancelled.', err: false }); return; }
      const before = { plan: model.plan, groups: model.groups };
      await savePlan(siteId, { mode: parsed.mode, points: parsed.points, unplaced: parsed.unplaced, ...(parsed.control.length ? { control: parsed.control } : {}) });
      let groupNote = '';
      // A Group column replaces the standard groups; a Phase column replaces the phases. A missing column keeps what's there.
      const newGroups = withGroups && parsed.groups && parsed.groups.length ? parsed.groups : null;
      const newPhases = withGroups && parsed.phases && parsed.phases.length ? parsed.phases : null;
      if (newGroups || newPhases) {
        const now = new Date().toISOString();
        const make = (list: { name: string; itemIds: string[] }[], phase: boolean) => list.map((g) => {
          const old = model.groups.find((x) => (x.kind === 'phase') === phase && normKey(x.name) === normKey(g.name));
          return { id: old?.id || newId('grp'), name: g.name, itemIds: g.itemIds, createdAt: old?.createdAt || now, ...(phase ? { kind: 'phase' as const } : {}) };
        });
        await saveGroups(siteId, [
          ...(newGroups ? make(newGroups, false) : model.groups.filter((g) => g.kind !== 'phase')),
          ...(newPhases ? make(newPhases, true) : model.groups.filter((g) => g.kind === 'phase')),
        ]);
        groupNote = [newGroups ? ` ${plural(newGroups.length, 'group')} from the Group column.` : '', newPhases ? ` ${plural(newPhases.length, 'phase')} from the Phase column.` : ''].join('');
      }
      useMapUi.setState({ groupBuild: null, pointForm: null, placingId: null, detailId: null });
      const depthCount = parsed.points.filter((p) => p.depth !== null).length;
      const depthTotal = parsed.points.reduce((s, p) => s + (p.depth || 0), 0);
      const targetCount = parsed.points.filter((p) => p.target !== null).length;
      setStatus({
        text: `Loaded ${plural(parsed.points.length, 'location')} (${parsed.mode === 'survey' ? 'survey coordinates — local plot' : 'GPS'}).${parsed.unplaced.length ? ` ${parsed.unplaced.length} without coordinates.` : ''}`
          + (depthCount ? ` ${depthCount} with depth (m), ${formatElevation(depthTotal)} m total.` : '')
          + (targetCount ? ` ${targetCount} with target depth.` : '') + groupNote
          + (parsed.control.length ? ` ${plural(parsed.control.length, 'control point')} with Lat/Lng${parsed.control.some((c) => c.ref) ? ` (${parsed.control.filter((c) => c.ref).length} reference only)` : ''}.` : ''),
        err: false,
      });
      toast('Site plan uploaded', { label: 'Undo', run: () => { void savePlan(siteId, before.plan); void saveGroups(siteId, before.groups); } });
    } catch (e) {
      setStatus({ text: (e as Error).message || 'Could not read that CSV.', err: true });
      toast('Upload failed');
    }
  };
  const clear = async () => {
    if (!(await confirmDialog(`Clear site plan (${plural(n, 'point')})?`, { ok: 'Clear', danger: true }))) return;
    const before = model.plan;
    await savePlan(siteId, { mode: 'gps', points: [], unplaced: [] });
    useMapUi.setState({ groupBuild: null, pointForm: null, placingId: null, detailId: null });
    setStatus({ text: '', err: false });
    toast('Site plan cleared', { label: 'Undo', run: () => { void savePlan(siteId, before); } });
  };
  return (
    <Card title="Site Plan">
      <div className="field">
        <label>Upload Coordinates (CSV or Excel)</label>
        <button type="button" className="btn btn-ghost" onClick={() => void upload()}>Choose CSV or Excel file</button>
        <label className="wx-check" style={{ marginTop: 8 }}><input type="checkbox" checked={withGroups} onChange={(e) => setWithGroups(e.target.checked)} /> Create groups and phases from Group / Phase columns</label>
      </div>
      <div className="csv-hint">
        Supports GPS points (ID, Lat, Lng) shown on a real map, or survey points (ID, Northing, Easting) shown on a local site plot.
        Include an Elevation column to populate unique values on the Elevations tab, and a Depth column (metres) for the dashboard linear-metre total.
        A Target or Target Depth column shows that design depth under each point on the Status map; once logged, the built depth from Production sits under the target.
        A Group column makes one production group for each shared name (points with a blank group stay ungrouped).
        Survey coordinates are plotted on a scaled site diagram. To also see them on the street map, add Lat and Lng columns and fill them in on two or more rows,
        ideally the four corners; the app works out how the grid sits on the map from those rows, so nothing else needs converting.
        Corners that aren't site points (e.g. property corners) can be added as extra rows with a Type column set to <b>ref</b>.
      </div>
      <Status text={status.text || (n ? `${plural(n, 'location')} on the map (${model.plan.mode === 'survey' ? 'survey coordinates — local plot' : 'GPS'}).` : '')} error={status.err} />
      {georef && (
        <div className={`georef-box${georef.ok ? '' : ' bad'}`}>
          {georef.ok ? (
            <>
              <div>{georefSummary(georef.geo)}</div>
              {georef.geo.count > 2 && (
                <button type="button" className="link-btn" onClick={() => setShowFit(!showFit)}>{showFit ? 'Hide' : 'Show'} each control point</button>
              )}
              {showFit && (
                <table className="georef-table">
                  <thead><tr><th>Point</th><th>Off by</th></tr></thead>
                  <tbody>
                    {georef.geo.residuals.map((r) => (
                      <tr key={r.id} className={r.error === georef.geo.maxError && georef.geo.count > 2 ? 'worst' : ''}>
                        <td>{r.id}{r.ref ? ' (ref)' : ''}</td>
                        <td>{r.error < 0.1 ? `${Math.round(r.error * 1000)} mm` : `${r.error.toFixed(2)} m`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : <div>Street-map overlay not available: {georef.reason}</div>}
        </div>
      )}
      {n > 0 && <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => void clear()}>Clear Site Plan</button>}
    </Card>
  );
}

/** The map itself with its view drop-down, Order and zoom: in the Map card, or in the side panel on wide screens. */
export function MapStage({ visible, side = false }: { visible: boolean; side?: boolean }) {
  // mapModel/geoMapModel leave out phases that are switched off; fullModel is the whole plan (for saving).
  const { siteId, site, model: fullModel, mapModel: plotModel, geoMapModel: geoModel, georef, state, noun, columns } = useSiteData();
  // Survey site with a usable control fit: the user can flip between the exact plot and the street map.
  const overlay = !!geoModel && state.geoOverlay;
  const model = overlay ? geoModel! : plotModel;
  const geo = georef?.ok ? georef.geo : null;
  const ui = useMapUi();
  const [fitNonce, setFitNonce] = useState(0);
  const [zoomCmd, setZoomCmd] = useState<{ dir: 1 | -1; nonce: number } | null>(null);
  const [hidden, setHidden] = useState(false);
  const view = resolvedView(ui);
  const select = (id: string) => selectIntoProduction(id, site, state.timers, state.drafts);
  // Log Multiple: tap to add/remove; points already logged can't be picked.
  const loggedIds = useMemo(() => new Set(columns.map((c) => normKey(c.itemId))), [columns]);
  const toggleMultiPoint = (id: string) => {
    const ml = useMapUi.getState().multiLog;
    if (!ml) return;
    const k = normKey(id);
    if (ml.ids.some((x) => normKey(x) === k)) { useMapUi.setState({ multiLog: { ids: ml.ids.filter((x) => normKey(x) !== k) } }); return; }
    if (loggedIds.has(k)) { toast(`${id} is already logged`); return; }
    useMapUi.setState({ multiLog: { ids: [...ml.ids, id] } });
  };
  const multiSel = useMemo(() => (ui.multiLog ? new Set(ui.multiLog.ids.map(normKey)) : null), [ui.multiLog]);
  const selecting = ui.groupBuild?.selected || multiSel;
  const tapPoint = (id: string) => (ui.multiLog ? toggleMultiPoint(id) : ui.groupBuild ? toggleGroupPoint(id) : useMapUi.setState({ detailId: id }));

  const toggleGroupPoint = (id: string) => {
    const gb = useMapUi.getState().groupBuild;
    if (!gb) return;
    const k = normKey(id);
    const sel = new Set(gb.selected);
    if (sel.has(k)) sel.delete(k);
    else {
      const other = gb.kind === 'phase' ? fullModel.phaseOf(id) : fullModel.groupOf(id);
      if (other && other.id !== gb.id) { toast(`${id} is already in ${gb.kind === 'phase' ? 'phase' : 'group'} ${other.name}`); return; }
      sel.add(k);
    }
    useMapUi.setState({ groupBuild: { ...gb, selected: sel } });
  };
  const place = async (coords: Partial<MapPoint>) => {
    const pt = model.plan.unplaced.find((p) => p.itemId === ui.placingId);
    useMapUi.setState({ placingId: null });
    if (!pt) return;
    // On the street-map overlay a tap gives Lat/Lng; the plan stores grid coordinates.
    const c = overlay && geo && coords.lat !== undefined && coords.lng !== undefined ? geo.toGrid(coords.lat, coords.lng) : coords;
    const plan = fullModel.plan;
    const placed = { ...pt, ...c };
    if (!isPlaced(plan, placed)) return;
    await savePlan(siteId, { ...plan, unplaced: plan.unplaced.filter((p) => p !== pt), points: [...plan.points, placed] });
    toast(`Placed ${placed.itemId}`);
  };
  const highlight = highlightedIds(ui, model.completionDay, model.placed.map((p) => p.itemId));
  const detail = ui.detailId ? model.point(ui.detailId) : null;
  const survey = model.plan.mode === 'survey';
  const hint = (survey
    ? `Local site plot from survey coordinates${geoModel ? '' : ' (not geo-referenced)'}. Pinch/scroll or use the buttons to zoom, drag to pan.`
    : overlay ? `Survey grid laid over the street map from ${geo!.count} control points — positions are as accurate as their Lat/Lng. Pinch/scroll or use the buttons to zoom, drag to pan.`
    : 'Pinch/scroll or use the buttons to zoom, drag to pan.')
    + ` Tap a point, then tap "Select" to load it into the Production tab.`
    + (hidden ? ' Some IDs are hidden where points are close together — zoom in to reveal them.' : '');

  return (
    <>
      <div className="map-controls">
        <div className="map-view-row">
          <select className="map-view-select" aria-label="Map view" value={view}
            onChange={(e) => useMapUi.setState({ view: e.target.value as MapView })}>
            {MAP_VIEWS.filter((v) => v.view !== 'rig' || model.usesRigs).map((v) => <option key={v.view} value={v.view}>{v.label}</option>)}
          </select>
          <button type="button" className={`btn btn-ghost btn-sm map-order-toggle${ui.showOrder ? ' active' : ''}`} aria-pressed={ui.showOrder}
            onClick={() => useMapUi.setState({ showOrder: !ui.showOrder })}>↝ Order: {ui.showOrder ? 'On' : 'Off'}</button>
          {geoModel && (
            <div className="seg-toggle" role="group" aria-label="Map background">
              <button type="button" className={!overlay ? 'active' : ''} aria-pressed={!overlay} onClick={() => void updateSiteState(siteId, 'geoOverlay', () => false)}>Site plot</button>
              <button type="button" className={overlay ? 'active' : ''} aria-pressed={overlay} onClick={() => void updateSiteState(siteId, 'geoOverlay', () => true)}>Street map</button>
            </div>
          )}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setZoomCmd({ dir: -1, nonce: Date.now() })}>− Zoom Out</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setZoomCmd({ dir: 1, nonce: Date.now() })}>+ Zoom In</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFitNonce(Date.now())}>⤢ Fit All</button>
      </div>
      {ui.placingId && (
        <div className="map-place-banner">
          <span>Tap the map where {ui.placingId} goes</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => useMapUi.setState({ placingId: null })}>Cancel</button>
        </div>
      )}
      {side && ui.groupBuild && <div className="map-place-banner"><span>Making a group — tap points on the map, then save on the Map tab.</span></div>}
      <div className={`map-stage${ui.placingId ? ' placing' : ''}`}>
        {survey ? (
          model.placed.length > 0 && (
            <div id="localPlotWrap">
              <SurveyPlot model={model} view={view} order={orderActive(ui)} highlight={highlight} groupSelected={selecting} placing={!!ui.placingId} resetNonce={fitNonce} zoomCmd={zoomCmd} onHiddenLabels={setHidden}
                pixelSize={side} markerScale={side ? 0.85 : 1}
                onTap={tapPoint}
                onPlace={(x, y) => void place({ x, y })} />
              {detail && (
                <div id="pointDetail">
                  <div className="plot-detail-box">
                    <div className="popup-id">{detail.itemId}</div>
                    <div className="popup-status">{model.visual(detail.itemId, view).label}</div>
                    <button type="button" className="popup-select-btn" onClick={() => select(detail.itemId)}>✓ Select This {noun}</button>
                    {detail.manual && <button type="button" className="popup-edit-btn" onClick={() => { useMapUi.setState({ pointForm: detail.itemId, detailId: null }); if (side) goTab('map'); }}>✎ Edit Point</button>}
                    <button type="button" className="popup-edit-btn" onClick={() => useMapUi.setState({ detailId: null })}>Close</button>
                  </div>
                </div>
              )}
            </div>
          )
        ) : (
          <LeafletMap model={model} view={view} order={orderActive(ui)} highlight={highlight} groupSelected={selecting} noun={noun}
            placing={!!ui.placingId} fitNonce={fitNonce} zoomCmd={zoomCmd} visible={visible} onHiddenLabels={setHidden}
            onPointTap={(p) => tapPoint(p.itemId)} onSelect={select}
            onEditPoint={(id) => { useMapUi.setState({ pointForm: id }); if (side) goTab('map'); }} onPlace={(lat, lng) => void place({ lat, lng })}
            refs={overlay ? fullModel.plan.control?.filter((c) => c.ref).map((c) => ({ id: c.id, lat: c.lat, lng: c.lng })) : undefined} />
        )}
        <UnplacedBox />
      </div>
      <div className="map-hint">{hint}</div>
    </>
  );
}

/** Wide screens: the map sits to the right of the app on every tab. */
export function SideMap() {
  const { ready, model } = useSiteData();
  if (!ready) return null;
  const hasPoints = model.placed.length > 0 || model.plan.unplaced.length > 0;
  return (
    <aside className="side-map" aria-label="Map">
      {hasPoints ? <MapStage visible side /> : (
        <div className="side-map-empty">
          <div className="empty">No site map yet. Upload a coordinates CSV on the Map tab and it will show here.</div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTab('map')}>Go to the Map tab</button>
        </div>
      )}
    </aside>
  );
}

export function MapView({ active, wide }: { active: boolean; wide: boolean }) {
  const { ready, siteId, model, noun, state } = useSiteData();
  const ui = useMapUi();
  if (!ready) return null;
  const hasPoints = model.placed.length > 0 || model.plan.unplaced.length > 0;

  const mapCard = hasPoints && (
    <Card title={`${noun} Locations`} right={<ExportButtons items={[
      { label: 'Map PDF', onClick: () => requestExport({ type: 'map', format: 'pdf' }) },
      { label: 'Point List', onClick: () => requestExport({ type: 'maplist', format: 'pdf' }) },
    ]} />}>
      <Legend />
      {wide
        ? <div className="csv-hint">The map is on the right. Change the view and zoom there; tap dates above to highlight them.</div>
        : <MapStage visible={active} />}
      <div className="map-tools-below">
        {!ui.multiLog && <button type="button" className="btn btn-ghost btn-sm" onClick={() => startMultiLog()}>✓ Log Multiple</button>}
        {!ui.groupBuild && <button type="button" className="btn btn-ghost btn-sm" onClick={() => useMapUi.setState({ groupBuild: { id: null, name: '', kind: 'standard', selected: new Set() }, multiLog: null, pointForm: null, placingId: null, detailId: null })}>+ Make Group</button>}
        {ui.pointForm === null && <button type="button" className="btn btn-ghost btn-sm" onClick={() => useMapUi.setState({ pointForm: '', groupBuild: null, multiLog: null, placingId: null })}>+ Add Point</button>}
      </div>
      <MultiLogPanel />
      <GroupBuilder />
      {ui.pointForm !== null && <PointForm key={ui.pointForm || 'new'} />}
      {model.groups.length > 0 && (
        <div id="mapGroupList">
          {([['phase', 'Phases'], ['standard', 'Production Groups']] as const).map(([kind, title]) => {
            const list = model.groups.filter((g) => (g.kind === 'phase') === (kind === 'phase'));
            if (!list.length) return null;
            return (
              <div key={kind} className="group-list-section">
                <div className="group-list-title">{title}</div>
                {kind === 'phase' && <div className="csv-hint" style={{ margin: '0 0 6px' }}>Tap the eye to show or hide a phase on the maps and map exports.</div>}
                {list.map((g) => {
                  const shown = !state.hiddenPhases.includes(g.id);
                  return (
                    <div className={`group-row${kind === 'phase' && !shown ? ' phase-off' : ''}`} key={g.id}>
                      {kind === 'phase' && (
                        <button type="button" className={`eye-btn${shown ? ' on' : ''}`} aria-pressed={shown} aria-label={`${shown ? 'Hide' : 'Show'} ${g.name} on the maps`}
                          title={shown ? 'Shown on the maps — tap to hide' : 'Hidden on the maps — tap to show'} onClick={() => void setPhaseVisible(siteId, g.id, !shown)}>
                          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                            <path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12Z" fill="none" stroke="currentColor" strokeWidth="2" />
                            <circle cx="12" cy="12" r="3.5" fill={shown ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
                            {!shown && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />}
                          </svg>
                        </button>
                      )}
                      <div className="group-row-name">{g.name}<small>{plural(g.itemIds.length, noun.toLowerCase())}{kind === 'phase' && !shown ? ' · hidden' : ''}</small></div>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => useMapUi.setState({ groupBuild: { id: g.id, name: g.name, kind: g.kind === 'phase' ? 'phase' : 'standard', selected: new Set(g.itemIds.map(normKey)) }, pointForm: null, placingId: null })}>Edit</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
                        if (!(await confirmDialog(`Delete ${kind === 'phase' ? 'phase' : 'group'} "${g.name}"? The ${noun.toLowerCase()}s themselves are not changed.`, { ok: 'Delete', danger: true }))) return;
                        const before = model.groups;
                        await saveGroups(siteId, model.groups.filter((x) => x.id !== g.id));
                        if (kind === 'phase') await setPhaseVisible(siteId, g.id, true);
                        if (useMapUi.getState().groupBuild?.id === g.id) useMapUi.setState({ groupBuild: null });
                        toast(`${kind === 'phase' ? 'Phase' : 'Group'} deleted`, { label: 'Undo', run: () => { void saveGroups(siteId, before); } });
                      }}>Delete</button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );

  // Same tree shape either way, so the upload card keeps its status message.
  return <>{mapCard || null}<SitePlanCard /><PointsTable /></>;
}
