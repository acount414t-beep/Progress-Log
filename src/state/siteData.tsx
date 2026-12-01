import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { SITE_STATE_DEFAULTS } from '../db/repo';
import type { ColumnRecord, NoteRecord, Site, SiteStateKey, SiteStateMap, TruckRecord } from '../db/types';
import { createMapModel, withHiddenPhases, type MapModel } from '../domain/map';
import { fitGeoref, geoPlan, type GeorefResult } from '../domain/georef';
import { newestFirst } from '../domain/columns';
import { parseNumberLoose } from '../lib/numbers';
import { nounOf, nounPlural } from './session';

export interface SiteData {
  ready: boolean;
  siteId: string;
  site: Site | null;
  noun: string;
  nouns: string;
  /** Newest first. */
  columns: ColumnRecord[];
  trucks: TruckRecord[];
  notes: NoteRecord[];
  state: SiteStateMap;
  currentElevation: number | null;
  model: MapModel;
  /** Survey sites with control points: the street-map fit (or why there isn't one). */
  georef: GeorefResult | null;
  /** The same map with Lat/Lng worked out for every point, when the fit is usable. */
  geoModel: MapModel | null;
  /** What the maps draw: like model/geoModel but without points in phases that are switched off. */
  mapModel: MapModel;
  geoMapModel: MapModel | null;
}

const Ctx = createContext<SiteData | null>(null);

function defaults(): SiteStateMap {
  const out = {} as SiteStateMap;
  (Object.keys(SITE_STATE_DEFAULTS) as SiteStateKey[]).forEach((k) => {
    (out as unknown as Record<string, unknown>)[k] = SITE_STATE_DEFAULTS[k]();
  });
  return out;
}

export function SiteDataProvider({ siteId, children }: { siteId: string; children: ReactNode }) {
  const site = useLiveQuery(() => db.sites.get(siteId), [siteId]);
  const columns = useLiveQuery(() => db.columns.where('siteId').equals(siteId).toArray(), [siteId]);
  const trucks = useLiveQuery(() => db.trucks.where('siteId').equals(siteId).toArray(), [siteId]);
  const notes = useLiveQuery(() => db.notes.where('siteId').equals(siteId).toArray(), [siteId]);
  const stateRows = useLiveQuery(() => db.siteState.where('siteId').equals(siteId).toArray(), [siteId]);

  const value = useMemo<SiteData>(() => {
    const state = defaults();
    (stateRows || []).forEach((r) => { (state as unknown as Record<string, unknown>)[r.key] = r.value; });
    const cols = newestFirst((columns || []).map((c) => (c.photoIds ? c : { ...c, photoIds: [] })));
    const currentElevation = parseNumberLoose(state.currentElevation);
    const noun = nounOf(site);
    const mapInput = {
      site: site || null, columns: cols, plan: state.sitePlan, groups: state.mapGroups,
      currentElevation, depthUnit: state.dashSettings.depthUnit,
    };
    const plan = state.sitePlan;
    const georef = plan.mode === 'survey' && plan.control?.length ? fitGeoref(plan.control) : null;
    const model = createMapModel(mapInput);
    const geoModel = georef?.ok ? createMapModel({ ...mapInput, plan: geoPlan(plan, georef.geo) }) : null;
    const vis = withHiddenPhases(plan, state.mapGroups, state.hiddenPhases);
    const filtered = vis.plan !== plan;
    return {
      ready: site !== undefined && !!columns && !!trucks && !!notes && !!stateRows,
      siteId,
      site: site || null,
      noun,
      nouns: nounPlural(noun),
      columns: cols,
      trucks: newestFirst(trucks || []),
      notes: newestFirst(notes || []),
      state,
      currentElevation,
      model,
      georef,
      geoModel,
      mapModel: filtered ? createMapModel({ ...mapInput, plan: vis.plan, groups: vis.groups }) : model,
      geoMapModel: !georef?.ok ? null : filtered ? createMapModel({ ...mapInput, plan: geoPlan(vis.plan, georef.geo), groups: vis.groups }) : geoModel,
    };
  }, [siteId, site, columns, trucks, notes, stateRows]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSiteData() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSiteData outside SiteDataProvider');
  return v;
}
