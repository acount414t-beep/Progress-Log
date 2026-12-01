import { describe, expect, it } from 'vitest';
import type { MapGroup, SitePlan } from '../db/types';
import { createMapModel, withHiddenPhases } from './map';
import { parseSitePlanCsv } from './csvImports';
import { rowsToPlan } from '../features/map/PointsTable';

const plan: SitePlan = {
  mode: 'survey', unplaced: [{ itemId: 'C-9', elevation: null, depth: null, target: null, manual: true }],
  points: ['C-1', 'C-2', 'C-3', 'C-4'].map((id, i) => ({ itemId: id, x: i * 2, y: 0, elevation: null, depth: null, target: null })),
};
const groups: MapGroup[] = [
  { id: 'gA', name: 'Block A', itemIds: ['C-1', 'C-2', 'C-3'], createdAt: '' },
  { id: 'p1', name: 'Phase 1', itemIds: ['C-1', 'C-2'], createdAt: '', kind: 'phase' },
  { id: 'p2', name: 'Phase 2', itemIds: ['C-3', 'C-4', 'C-9'], createdAt: '', kind: 'phase' },
];
const model = (p = plan, g = groups) => createMapModel({ site: null, columns: [], plan: p, groups: g, currentElevation: null, depthUnit: 'm' });

describe('phases', () => {
  it('a point can be in a standard group and a phase', () => {
    const m = model();
    expect(m.groupOf('C-1')?.name).toBe('Block A');
    expect(m.phaseOf('C-1')?.name).toBe('Phase 1');
    expect(m.groupOf('C-4')).toBeNull();
    expect(m.standardGroups.map((g) => g.id)).toEqual(['gA']);
    expect(m.phases.map((g) => g.id)).toEqual(['p1', 'p2']);
  });

  it('hiding a phase removes its points and outline from the map, keeps standard groups', () => {
    const v = withHiddenPhases(plan, groups, ['p2']);
    expect(v.plan.points.map((p) => p.itemId)).toEqual(['C-1', 'C-2']);
    expect(v.plan.unplaced).toEqual([]); // C-9 is in Phase 2
    expect(v.groups.map((g) => g.id)).toEqual(['gA', 'p1']);
    expect(model(v.plan, v.groups).placed.map((p) => p.itemId)).toEqual(['C-1', 'C-2']);
    // nothing hidden → same objects back
    expect(withHiddenPhases(plan, groups, []).plan).toBe(plan);
    // unknown / stale ids are ignored
    expect(withHiddenPhases(plan, groups, ['gone']).plan).toBe(plan);
  });

  it('CSV Phase column creates phases alongside groups', () => {
    const p = parseSitePlanCsv('ID,Northing,Easting,Group,Phase\nA,0,0,Block A,Phase 1\nB,0,2,Block A,Phase 2\nC,0,4,,Phase 2');
    expect(p.groups).toEqual([{ name: 'Block A', itemIds: ['A', 'B'] }]);
    expect(p.phases).toEqual([{ name: 'Phase 1', itemIds: ['A'] }, { name: 'Phase 2', itemIds: ['B', 'C'] }]);
    expect(parseSitePlanCsv('ID,Northing,Easting\nA,0,0').phases).toBeNull();
  });

  it('point table keeps phase ids (so hidden phases stay hidden) and still works without a phase column', () => {
    const rows = ['C-1', 'C-2', 'C-3', 'C-4'].map((id, i) => ({ orig: plan.points[i], id, a: '0', b: String(i * 2), elev: '', target: '', depth: '', group: i < 3 ? 'Block A' : '', phase: i < 2 ? 'Phase 1' : 'Phase 2' }));
    const res = rowsToPlan(rows, 'survey', groups);
    if ('error' in res) throw new Error(res.error);
    expect(res.groups.map((g) => `${g.id}:${g.kind ?? 'std'}:${g.itemIds.join(',')}`)).toEqual(['gA:std:C-1,C-2,C-3', 'p1:phase:C-1,C-2', 'p2:phase:C-3,C-4']);
    const old = rowsToPlan(rows.map(({ phase: _p, ...r }) => r), 'survey', groups);
    if ('error' in old) throw new Error(old.error);
    expect(old.groups.filter((g) => g.kind === 'phase').map((g) => g.id)).toEqual(['p1', 'p2']);
  });
});
