import { create } from 'zustand';
import { updateSiteState, writeSiteState } from '../../db/repo';
import type { ColumnDraft, MapGroup, Site, SitePlan, TimerState } from '../../db/types';
import type { MapView } from '../../domain/map';
import { newId, normKey } from '../../lib/ids';
import { siteRigs } from '../../domain/columns';
import { goTab, toast, useUi } from '../../state/ui';

/** The views in the drop-down, in order. By day is the default. */
export const MAP_VIEWS: { view: MapView; label: string }[] = [
  { view: 'day', label: 'By day' },
  { view: 'status', label: 'Status: water cuts' },
  { view: 'builds', label: 'Status: builds (target vs depth)' },
  { view: 'elevation', label: 'By elevation' },
  { view: 'remaining', label: 'Remaining after water cut' },
  { view: 'rig', label: 'By rig' },
];

interface MapUi {
  view: MapView;
  /** Order-of-production arrows, on any view. */
  showOrder: boolean;
  /** By day: completion days picked in the legend (others are faded). */
  highlightDays: string[];
  /** Building or editing a production group: selected IDs are lower-case. */
  groupBuild: { id: string | null; name: string; kind: 'standard' | 'phase'; selected: Set<string> } | null;
  /** Log Multiple: points tapped on the map, in tap order. */
  multiLog: { ids: string[] } | null;
  /** Hand-added point waiting for a tap on the map. */
  placingId: string | null;
  /** Point form: null closed, '' adding, otherwise editing that ID. */
  pointForm: string | null;
  /** Survey plot detail box. */
  detailId: string | null;
  unplacedOpen: boolean;
}

export const useMapUi = create<MapUi>(() => ({
  view: 'day', showOrder: false, highlightDays: [],
  groupBuild: null, multiLog: null, placingId: null, pointForm: null, detailId: null, unplacedOpen: true,
}));

export const resolvedView = (s: Pick<MapUi, 'view'>): MapView => s.view;
export const orderActive = (s: Pick<MapUi, 'showOrder'>) => s.showOrder;

/** Item IDs (lower-case) on the highlighted days, or null when nothing is highlighted. */
export function highlightedIds(s: Pick<MapUi, 'view' | 'highlightDays'>, completionDay: (id: string) => string, ids: string[]) {
  if (s.view !== 'day' || !s.highlightDays.length) return null;
  const days = new Set(s.highlightDays);
  return new Set(ids.filter((id) => days.has(completionDay(id))).map(normKey));
}

export const savePlan = (siteId: string, plan: SitePlan) => writeSiteState(siteId, 'sitePlan', plan);
export const saveGroups = (siteId: string, groups: MapGroup[]) => writeSiteState(siteId, 'mapGroups', groups);

/** Put a point in a group by name (or none), creating the group if needed. */
/** Put a point in the named standard group (or phase), taking it out of any other group of that kind. Empty name = none. */
export async function applyPointGroup(siteId: string, itemId: string, oldId: string | null, groupName: string, kind: 'standard' | 'phase' = 'standard') {
  const ids = new Set([normKey(itemId), normKey(oldId || itemId)]);
  const same = (g: MapGroup) => (kind === 'phase') === (g.kind === 'phase');
  await updateSiteState(siteId, 'mapGroups', (groups) => {
    const next = groups
      .map((g) => (same(g) ? { ...g, itemIds: g.itemIds.filter((c) => !ids.has(normKey(c))) } : g))
      .filter((g, i) => !same(g) || g.itemIds.length || !groups[i].itemIds.length);
    const name = groupName.trim();
    if (name) {
      const existing = next.find((g) => same(g) && normKey(g.name) === normKey(name));
      if (existing) existing.itemIds.push(itemId);
      else next.push({ id: newId('grp'), name, itemIds: [itemId], createdAt: new Date().toISOString(), ...(kind === 'phase' ? { kind: 'phase' as const } : {}) });
    }
    return next;
  });
}

/** Show or hide a phase on the maps (this site). */
export async function setPhaseVisible(siteId: string, phaseId: string, visible: boolean) {
  await updateSiteState(siteId, 'hiddenPhases', (h) => (visible ? h.filter((x) => x !== phaseId) : [...h.filter((x) => x !== phaseId), phaseId]));
}

let loadSeq = 0;
/** Send an ID from the map into the Production form (or the best free rig card). */
export function selectIntoProduction(itemId: string, site: Site | null, timers: Record<string, TimerState>, drafts: Record<string, ColumnDraft>) {
  const rigs = siteRigs(site);
  let formKey = '';
  let rigName = '';
  if (rigs.length) {
    const emptyId = (id: string) => !String(drafts[id]?.itemId || '').trim();
    const running = (id: string) => !!(timers[id]?.start && !timers[id]?.stopAt);
    const rig = rigs.find((r) => running(r.id) && emptyId(r.id)) || rigs.find((r) => emptyId(r.id)) || rigs[0];
    formKey = rig.id;
    rigName = rig.name;
    if (site) void updateSiteState(site.id, 'collapsedRigs', (l) => l.filter((x) => x !== rig.id));
  }
  useUi.setState({ loadIntoProduction: { itemId, formKey, nonce: ++loadSeq } });
  useMapUi.setState({ detailId: null });
  goTab('columns');
  setTimeout(() => {
    const el = document.getElementById(formKey ? `rig-id-${formKey}` : 'main-item-id');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 120);
  toast(`${itemId} loaded into Production — ${rigName || 'Details'}`);
}

/** Start Log Multiple (from the Map or Production tab): tap points on the map, then log them all at once. */
export function startMultiLog() {
  useMapUi.setState({ multiLog: { ids: [] }, groupBuild: null, pointForm: null, placingId: null, detailId: null });
}
