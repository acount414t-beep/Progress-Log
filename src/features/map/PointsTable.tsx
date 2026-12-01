import { useMemo, useState } from 'react';
import type { ControlPoint, MapGroup, MapMode, MapPoint } from '../../db/types';
import { toCsv, withDisclaimer } from '../../lib/csv';
import { fileStamp, plural } from '../../lib/format';
import { newId, normKey } from '../../lib/ids';
import { depthValue, parseNumberLoose } from '../../lib/numbers';
import { naturalCollator } from '../../domain/columns';
import { saveFile } from '../../platform/files';
import { useSiteData } from '../../state/siteData';
import { confirmDialog, toast } from '../../state/ui';
import { Card } from '../../ui/Card';
import { saveGroups, savePlan, useMapUi } from './mapState';

interface Row { key: string; orig: MapPoint | null; id: string; a: string; b: string; elev: string; target: string; depth: string; group: string; phase?: string }
const num = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '' : String(v));

/** Pure: turn edited rows back into points and groups (for tests too). */
export function rowsToPlan(rows: Omit<Row, 'key'>[], mode: MapMode, oldGroups: MapGroup[]):
  { error: string } | { points: MapPoint[]; unplaced: MapPoint[]; groups: MapGroup[] } {
  const survey = mode === 'survey';
  const seen = new Set<string>();
  const points: MapPoint[] = [], unplaced: MapPoint[] = [];
  const members = new Map<string, { name: string; ids: string[] }>();
  const phaseMembers = new Map<string, { name: string; ids: string[] }>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const line = `Row ${i + 1}`;
    const id = r.id.trim();
    if (!id) return { error: `${line}: enter an ID (or delete the row).` };
    if (seen.has(normKey(id))) return { error: `${line}: ${id} is listed twice.` };
    seen.add(normKey(id));
    const n = (text: string, label: string, parse: (v: string) => number | null) => {
      if (!text.trim()) return { v: null as number | null };
      const v = parse(text.trim());
      return v === null || !Number.isFinite(v) ? { error: `${line} (${id}): ${label} must be a number.` } : { v };
    };
    const a = n(r.a, survey ? 'Northing' : 'Latitude', Number), b = n(r.b, survey ? 'Easting' : 'Longitude', Number);
    const elev = n(r.elev, 'Elevation', parseNumberLoose), target = n(r.target, 'Target', depthValue), depth = n(r.depth, 'Depth', depthValue);
    for (const x of [a, b, elev, target, depth]) if ('error' in x) return { error: x.error! };
    if ((a.v === null) !== (b.v === null)) return { error: `${line} (${id}): enter both ${survey ? 'Northing and Easting' : 'Latitude and Longitude'}, or leave both blank.` };
    if (!survey && a.v !== null && (a.v! < -90 || a.v! > 90 || b.v! < -180 || b.v! > 180)) return { error: `${line} (${id}): Latitude must be −90 to 90 and Longitude −180 to 180.` };
    const p: MapPoint = { itemId: id, elevation: elev.v ?? null, depth: depth.v ?? null, target: target.v ?? null };
    if (!r.orig || r.orig.manual) p.manual = true;
    if (a.v !== null) {
      if (survey) { p.y = a.v!; p.x = b.v!; } else { p.lat = a.v!; p.lng = b.v!; }
      points.push(p);
    } else unplaced.push({ ...p, manual: true });
    const add = (map: typeof members, name: string) => {
      if (!name) return;
      if (!map.has(normKey(name))) map.set(normKey(name), { name, ids: [] });
      map.get(normKey(name))!.ids.push(id);
    };
    add(members, r.group.trim());
    add(phaseMembers, (r.phase || '').trim());
  }
  const now = new Date().toISOString();
  const build = (map: typeof members, phase: boolean): MapGroup[] => [...map.values()].map((m) => {
    const old = oldGroups.find((g) => (g.kind === 'phase') === phase && normKey(g.name) === normKey(m.name));
    return old ? { ...old, name: m.name, itemIds: m.ids } : { id: newId('grp'), name: m.name, itemIds: m.ids, createdAt: now, ...(phase ? { kind: 'phase' as const } : {}) };
  });
  // Rows without a phase column (older callers) keep the existing phases untouched.
  const hasPhaseCol = rows.some((r) => r.phase !== undefined);
  const phases = hasPhaseCol ? build(phaseMembers, true) : oldGroups.filter((g) => g.kind === 'phase');
  return { points, unplaced, groups: [...build(members, false), ...phases] };
}

/** Same columns as the upload format, so it can be edited elsewhere and uploaded again (control points included). */
export function planCsv(mode: MapMode, points: MapPoint[], groupOf: (id: string) => string, control: ControlPoint[] = [], phaseOf?: (id: string) => string) {
  const survey = mode === 'survey';
  const cp = survey ? control : [];
  const ph = phaseOf && points.some((p) => phaseOf(p.itemId)) ? phaseOf : null;
  const phH = ph ? ['Phase'] : [];
  const phV = (id: string) => (ph ? [ph(id)] : []);
  if (!cp.length) {
    return toCsv([
      ['ID', survey ? 'Northing' : 'Latitude', survey ? 'Easting' : 'Longitude', 'Elevation', 'Target', 'Depth', 'Group', ...phH],
      ...points.map((p) => [p.itemId, num(survey ? p.y : p.lat), num(survey ? p.x : p.lng), num(p.elevation), num(p.target), num(p.depth), groupOf(p.itemId), ...phV(p.itemId)]),
    ]);
  }
  const ll = new Map(cp.filter((c) => !c.ref).map((c) => [normKey(c.id), c] as const));
  return toCsv([
    ['ID', 'Northing', 'Easting', 'Latitude', 'Longitude', 'Type', 'Elevation', 'Target', 'Depth', 'Group', ...phH],
    ...points.map((p) => {
      const c = ll.get(normKey(p.itemId));
      return [p.itemId, num(p.y), num(p.x), c ? String(c.lat) : '', c ? String(c.lng) : '', '', num(p.elevation), num(p.target), num(p.depth), groupOf(p.itemId), ...phV(p.itemId)];
    }),
    ...cp.filter((c) => c.ref).map((c) => [c.id, String(c.y), String(c.x), String(c.lat), String(c.lng), 'ref', '', '', '', '', ...(ph ? [''] : [])]),
  ]);
}

export function PointsTable() {
  const { siteId, site, model, noun } = useSiteData();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [mode, setMode] = useState<MapMode>(model.plan.mode);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'id' | 'none'>('id');
  const survey = (rows ? mode : model.plan.mode) === 'survey';
  const all = model.allPoints;

  const start = () => {
    const list = all.map((p): Row => ({
      key: newId('r'), orig: p, id: p.itemId,
      a: num(model.plan.mode === 'survey' ? p.y : p.lat), b: num(model.plan.mode === 'survey' ? p.x : p.lng),
      elev: num(p.elevation), target: num(p.target), depth: num(p.depth), group: model.groupOf(p.itemId)?.name || '',
      phase: model.phaseOf(p.itemId)?.name || '',
    }));
    if (sort === 'id') list.sort((x, y) => naturalCollator.compare(x.id, y.id));
    setMode(model.plan.mode);
    setRows(list);
    useMapUi.setState({ pointForm: null, groupBuild: null, placingId: null });
  };
  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs!.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const shown = useMemo(() => {
    if (!rows) return [];
    const q = normKey(filter);
    return q ? rows.filter((r) => normKey(r.id).includes(q) || normKey(r.group).includes(q) || normKey(r.phase || '').includes(q)) : rows;
  }, [rows, filter]);

  const save = async () => {
    if (!rows) return;
    const res = rowsToPlan(rows, mode, model.groups);
    if ('error' in res) { toast(res.error); return; }
    const added = rows.filter((r) => !r.orig).length;
    const removed = all.length - rows.filter((r) => r.orig).length;
    const parts = [`${plural(res.points.length + res.unplaced.length, 'point')} on the map`, added ? `${added} added` : '', removed ? `${removed} deleted` : '', res.unplaced.length ? `${res.unplaced.length} without coordinates` : ''].filter(Boolean);
    if (!(await confirmDialog(`Save the point table?\n\n${parts.join(' · ')}\n\nLogged ${noun.toLowerCase()}s are not changed.`, { ok: 'Save points' }))) return;
    const before = { plan: model.plan, groups: model.groups };
    // Control points (street-map overlay) aren't edited here; keep them for survey plans.
    await savePlan(siteId, { mode, points: res.points, unplaced: res.unplaced, ...(mode === 'survey' && model.plan.control ? { control: model.plan.control } : {}) });
    await saveGroups(siteId, res.groups);
    setRows(null);
    toast('Map points saved', { label: 'Undo', run: () => { void savePlan(siteId, before.plan); void saveGroups(siteId, before.groups); } });
  };
  const discard = async () => {
    if (await confirmDialog('Discard your changes to the point table?', { ok: 'Discard', danger: true })) setRows(null);
  };
  const download = () => {
    const pts = rows ? null : all;
    if (!pts || !pts.length) return;
    void saveFile(`map-points-${fileStamp(site?.name || 'site')}.csv`, withDisclaimer(planCsv(model.plan.mode, pts, (id) => model.groupOf(id)?.name || '', model.plan.control, (id) => model.phaseOf(id)?.name || '')), 'text/csv');
  };

  if (!rows) {
    return (
      <Card title="Map Points" right={all.length ? <span className="export-row"><button type="button" className="export-btn" onClick={download}>Download CSV</button></span> : undefined}>
        <p className="csv-hint" style={{ marginTop: 0 }}>
          {all.length
            ? `${plural(all.length, 'point')} (${model.plan.mode === 'survey' ? 'survey' : 'GPS'}). Edit IDs, coordinates, elevation, target, depth and group in a table, add or delete points, then download the result as a CSV in the same format as the upload.`
            : 'No map yet. Start a table to type points in by hand, or upload a CSV above.'}
        </p>
        <div className="row2">
          {!all.length && (
            <div className="field"><label>Coordinates</label>
              <select value={mode} onChange={(e) => setMode(e.target.value as MapMode)}>
                <option value="gps">GPS (latitude / longitude)</option>
                <option value="survey">Survey (northing / easting)</option>
              </select></div>
          )}
          {all.length > 0 && (
            <div className="field"><label>Order</label>
              <select value={sort} onChange={(e) => setSort(e.target.value as 'id' | 'none')}>
                <option value="id">By ID</option>
                <option value="none">As uploaded</option>
              </select></div>
          )}
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => { if (all.length) start(); else { setRows([]); } }}>{all.length ? 'Edit points in a table' : 'Start a point table'}</button>
      </Card>
    );
  }

  return (
    <Card title="Editing Map Points" right={<button type="button" className="discard-btn" onClick={() => void discard()}>Cancel</button>}>
      <div className="field"><label>Find</label><input type="text" placeholder="ID, group or phase" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
      <div className="csv-hint" style={{ marginTop: 0 }}>{plural(rows.length, 'point')}{filter ? ` · showing ${shown.length}` : ''}. Leave both coordinates blank to list a point without placing it. Depth and Target are metres.</div>
      <div className="points-table-wrap">
        <table className="points-table">
          <thead><tr>
            <th>ID</th><th>{survey ? 'Northing' : 'Latitude'}</th><th>{survey ? 'Easting' : 'Longitude'}</th><th>Elev.</th><th>Target</th><th>Depth</th><th>Group</th><th>Phase</th><th />
          </tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} className={r.orig ? '' : 'new-row'}>
                <td><input value={r.id} onChange={(e) => set(r.key, { id: e.target.value })} aria-label="ID" /></td>
                <td><input inputMode="decimal" value={r.a} onChange={(e) => set(r.key, { a: e.target.value })} aria-label={survey ? 'Northing' : 'Latitude'} /></td>
                <td><input inputMode="decimal" value={r.b} onChange={(e) => set(r.key, { b: e.target.value })} aria-label={survey ? 'Easting' : 'Longitude'} /></td>
                <td><input inputMode="decimal" value={r.elev} onChange={(e) => set(r.key, { elev: e.target.value })} aria-label="Elevation" /></td>
                <td><input inputMode="decimal" value={r.target} onChange={(e) => set(r.key, { target: e.target.value })} aria-label="Target" /></td>
                <td><input inputMode="decimal" value={r.depth} onChange={(e) => set(r.key, { depth: e.target.value })} aria-label="Depth" /></td>
                <td><input value={r.group} list="tableGroupOptions" onChange={(e) => set(r.key, { group: e.target.value })} aria-label="Group" /></td>
                <td><input value={r.phase || ''} list="tablePhaseOptions" onChange={(e) => set(r.key, { phase: e.target.value })} aria-label="Phase" /></td>
                <td><button type="button" className="row-delete" aria-label={`Delete ${r.id}`} onClick={() => setRows((rs) => rs!.filter((x) => x.key !== r.key))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <datalist id="tableGroupOptions">{[...new Set(rows.map((r) => r.group.trim()).filter(Boolean))].map((g) => <option key={g} value={g} />)}</datalist>
        <datalist id="tablePhaseOptions">{[...new Set(rows.map((r) => (r.phase || '').trim()).filter(Boolean))].map((g) => <option key={g} value={g} />)}</datalist>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%', margin: '8px 0' }}
        onClick={() => { setFilter(''); setRows((rs) => [...rs!, { key: newId('r'), orig: null, id: '', a: '', b: '', elev: '', target: '', depth: '', group: '', phase: '' }]); }}>+ Add row</button>
      <div className="row2">
        <button type="button" className="btn btn-save" onClick={() => void save()}>Save Points</button>
        <button type="button" className="btn btn-ghost" onClick={() => void discard()}>Cancel</button>
      </div>
    </Card>
  );
}
