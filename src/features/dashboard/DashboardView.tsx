import { useMemo, useState } from 'react';
import { create } from 'zustand';
import { updateSiteState } from '../../db/repo';
import { DASH_TESTS, dashboardSnapshot, rateUnit, testCountOn } from '../../domain/dashboard';
import { NOTE_KINDS, noteSummary } from '../../domain/notes';
import { fmtClock, fmtDate, fmtElapsed, todayDay } from '../../lib/format';
import { useSiteData } from '../../state/siteData';
import { openSites, requestExport } from '../../state/ui';
import { Card, ExportButtons } from '../../ui/Card';
import { useDebouncedCallback } from '../../ui/hooks';
import { fmtAmount } from '../../domain/trucks';
import { StoredThumbs } from '../notes/photos';
import { exportJobExcel } from '../../exports/excel';

/** Blank = today, so the dashboard rolls over at midnight. */
export const useDashAsOf = create<{ asOf: string }>(() => ({ asOf: '' }));

export function useSnapshot() {
  const d = useSiteData();
  const asOf = useDashAsOf((s) => s.asOf);
  return useMemo(() => dashboardSnapshot({
    site: d.site, columns: d.columns, trucks: d.trucks, notes: d.notes, plan: d.state.sitePlan, groups: d.state.mapGroups,
    testCounts: d.state.testCounts, settings: d.state.dashSettings, currentElevation: d.currentElevation, asOf, nouns: d.nouns,
  }), [d, asOf]);
}

function Cell({ v, n, unit, fmt }: { v: number | null; n: number; unit: string; fmt: (x: number) => string }) {
  return v === null ? <div className="dash-val dash-muted">—</div> : <div className="dash-val">{fmt(v)}<small>{n} {unit}{n === 1 ? '' : 's'}</small></div>;
}

export function DashboardView() {
  const siteData = useSiteData();
  const { ready, siteId, state, nouns, noun } = siteData;
  const asOf = useDashAsOf((s) => s.asOf);
  const snap = useSnapshot();
  const [targets, setTargets] = useState(state.dashSettings.targets);
  const saveTargets = useDebouncedCallback((t: string[]) => void updateSiteState(siteId, 'dashSettings', (s) => ({ ...s, targets: t })), 250);
  if (!ready) return null;
  const today = todayDay();
  const head = snap.dayHeading;
  const adjust = (key: 'slt' | 'cpt', delta: number) => void updateSiteState(siteId, 'testCounts', (c) => {
    const day = todayDay();
    const next = { ...c, [key]: { ...c[key] } };
    const v = Math.max(0, (next[key][day] || 0) + delta);
    if (v) next[key][day] = v; else delete next[key][day];
    return next;
  });

  return (
    <>
      <Card title="Progress" right={<ExportButtons items={[
        { label: 'Daily Report', onClick: () => requestExport({ type: 'daily', format: 'pdf' }) },
        { label: 'Export Excel', onClick: () => void exportJobExcel(siteData) },
        { label: 'Export PDF', onClick: () => requestExport({ type: 'dashboard', format: 'pdf' }) },
      ]} />}>
        <div className={`dash-asof${snap.isToday ? '' : ' past'}`}>
          <label htmlFor="dashAsOf">As of</label>
          <input type="date" id="dashAsOf" max={today} value={snap.asOf} onChange={(e) => useDashAsOf.setState({ asOf: e.target.value && e.target.value < today ? e.target.value : '' })} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => useDashAsOf.setState({ asOf: '' })}>Today</button>
        </div>
        <div className="dash-total">
          <div><div className="dash-big">{snap.total > 0 ? snap.total : '—'}</div><div className="dash-label">Total {nouns}</div></div>
          <div className="dash-progress-wrap">
            <div className="dash-progress"><div className="dash-progress-bar" style={{ width: `${snap.pct}%` }} /></div>
            <div className="dash-label">{snap.progressText}</div>
          </div>
        </div>
        <div className="dash-table">
          <div className="dash-head" /><div className="dash-head">{head}</div><div className="dash-head">To Date</div><div className="dash-head">Total</div><div className="dash-head">Remaining</div>
          {snap.rows.map((r) => [
            <div className="dash-row-label" key={r.label + 'l'}>{r.label}</div>,
            <div className="dash-val" key={r.label + 't'}>{r.today}</div>,
            <div className="dash-val" key={r.label + 'd'}>{r.toDate}</div>,
            <div className="dash-val dash-muted" key={r.label + 'o'}>{r.total}</div>,
            <div className={`dash-val dash-remaining${r.remainingDone ? ' done' : ''}`} key={r.label + 'r'}>{r.remaining}</div>,
          ])}
        </div>
        <div className="csv-hint">{snap.hint}</div>
      </Card>

      {snap.buildTime && (
        <Card title="Average Build Time">
          <div className="dash-table dash-table-3">
            <div className="dash-head" /><div className="dash-head">{head}</div><div className="dash-head">To Date</div>
            <div className="dash-row-label">Avg build time</div>
            <Cell v={snap.buildTime.today.ms} n={snap.buildTime.today.n} unit={noun.toLowerCase()} fmt={fmtElapsed} />
            <Cell v={snap.buildTime.toDate.ms} n={snap.buildTime.toDate.n} unit={noun.toLowerCase()} fmt={fmtElapsed} />
          </div>
          <div className="csv-hint">Mean installation time from the timer (Stop − Start). Records without a recorded duration are left out. Follows the As of date.</div>
        </Card>
      )}

      {snap.rigs && (
        <Card title="Production by Rig">
          <div className="dash-table">
            <div className="dash-head" /><div className="dash-head">{head}</div><div className="dash-head">To Date</div><div className="dash-head">Metres</div><div className="dash-head">Avg Build</div>
            {snap.rigs.map((r) => [
              <div className="dash-row-label" key={r.label + 'l'}>{r.label}</div>,
              <div className="dash-val" key={r.label + 't'}>{r.today}</div>,
              <div className="dash-val" key={r.label + 'd'}>{r.toDate}</div>,
              <div className="dash-val" key={r.label + 'm'}>{r.metres}</div>,
              <div className="dash-val" key={r.label + 'a'}>{r.avgBuild.ms == null ? '—' : fmtElapsed(r.avgBuild.ms)}</div>,
            ])}
          </div>
          <div className="csv-hint">{nouns}, linear metres to date and average build time to date for each rig. Follows the As of date.</div>
        </Card>
      )}

      {snap.builds && (
        <Card title="Target vs Depth">
          <div className="dash-table dash-table-3" id="dashBuildTable">
            <div className="dash-head">Band</div><div className="dash-head">Points</div><div className="dash-head">Share</div>
            {snap.builds.rows.map((r) => [
              <div className="dash-row-label" key={r.band + 'l'}><i className="dot" style={{ background: r.color }} />{r.label}</div>,
              <div className="dash-val" key={r.band + 'n'}>{r.n}/{r.total}</div>,
              <div className="dash-val" key={r.band + 'p'}>{r.pct}%</div>,
            ])}
          </div>
          <div className="csv-hint">Production depth versus the map CSV target. Same colour bands as Status → Builds. Gray is not built yet or has no target. Follows the As of date.</div>
        </Card>
      )}

      {([['phases', 'Phases', 'Built inside each phase. Phases switched off on the Map are still counted here.'] as const,
        ['groups', 'Production Groups', `${nouns} built inside each group drawn on the Map. Edit groups on the Map tab.`] as const]).map(([key, title, hint]) => {
        const rows = snap[key];
        if (!rows.length) return null;
        return (
          <Card title={title} key={key}>
            <div className="dash-table">
              <div className="dash-head">{nouns}</div><div className="dash-head">{head}</div><div className="dash-head">To Date</div><div className="dash-head">Total</div><div className="dash-head">Remaining</div>
              {rows.map((r) => [
                <div className="dash-row-label" key={r.label + 'l'}>{r.label}</div>,
                <div className="dash-val" key={r.label + 't'}>{r.today}</div>,
                <div className="dash-val" key={r.label + 'd'}>{r.toDate}</div>,
                <div className="dash-val dash-muted" key={r.label + 'o'}>{r.total}</div>,
                <div className={`dash-val dash-remaining${r.remainingDone ? ' done' : ''}`} key={r.label + 'r'}>{r.remaining}</div>,
              ])}
            </div>
            <div className="csv-hint">{hint}</div>
          </Card>
        );
      })}

      {snap.pinned.length > 0 && (
        <Card title="Notes">
          {snap.pinned.map((n) => {
            const summary = noteSummary(n);
            return (
              <div className="dash-note" key={n.id}>
                <div className="dash-note-head">{NOTE_KINDS[n.kind] || 'Note'} • {fmtDate(n.createdAt)} {fmtClock(n.createdAt)}</div>
                {summary && <div className="note-text" style={{ fontWeight: 600 }}>{summary}</div>}
                {n.text && <div className="note-text">{n.text}</div>}
                <StoredThumbs ids={n.photoIds} />
              </div>
            );
          })}
          <div className="csv-hint">Notes added to the Dashboard from the Notes tab.</div>
        </Card>
      )}

      <Card title="Tests Logged Today">
        <div className="dash-tests">
          {DASH_TESTS.map(({ key, label }) => (
            <div className="dash-test" key={key}>
              <div className="dash-test-label">{label}</div>
              <div className="dash-stepper">
                <button type="button" className="dash-step" aria-label={`Remove one ${label}`} onClick={() => adjust(key, -1)}>−</button>
                <span className="dash-step-val">{testCountOn(state.testCounts, key, today)}</span>
                <button type="button" className="dash-step" aria-label={`Add one ${label}`} onClick={() => adjust(key, 1)}>+</button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {snap.fuel.length > 0 && (
        <Card title="Fuel">
          <div className="dash-table dash-table-3">
            <div className="dash-head" /><div className="dash-head">{head}</div><div className="dash-head">To Date</div>
            {snap.fuel.map((r) => [<div className="dash-row-label" key={r.label + 'l'}>{r.label}</div>, <div className="dash-val" key={r.label + 't'}>{r.today}</div>, <div className="dash-val" key={r.label + 'd'}>{r.toDate}</div>])}
          </div>
          <div className="csv-hint">Litres logged on the Notes tab, added by fuel type. Follows the As of date.</div>
        </Card>
      )}
      {snap.material.length > 0 && (
        <Card title="Material">
          <div className="dash-table dash-table-3">
            <div className="dash-head" /><div className="dash-head">{head}</div><div className="dash-head">To Date</div>
            {snap.material.map((r) => [<div className="dash-row-label" key={r.label + 'l'}>{r.label}</div>, <div className="dash-val" key={r.label + 't'}>{r.today}</div>, <div className="dash-val" key={r.label + 'd'}>{r.toDate}</div>])}
          </div>
          <div className="csv-hint">Quantities logged on the Notes tab, added by material and unit. Follows the As of date.</div>
        </Card>
      )}

      {snap.truck && (
        <Card title="Truck Averages">
          <div className="dash-table dash-table-3">
            <div className="dash-head" /><div className="dash-head">{head}</div><div className="dash-head">To Date</div>
            <div className="dash-row-label">Trucks</div><div className="dash-val">{snap.truck.today.count}</div><div className="dash-val">{snap.truck.toDate.count}</div>
            {snap.truck.deliveredToDate.m3N > 0 && <>
              <div className="dash-row-label">Delivered (m³)</div>
              <div className="dash-val">{fmtAmount(snap.truck.deliveredToday.m3)}</div>
              <div className="dash-val">{fmtAmount(snap.truck.deliveredToDate.m3)}</div>
            </>}
            {snap.truck.deliveredToDate.tN > 0 && <>
              <div className="dash-row-label">Delivered (t)</div>
              <div className="dash-val">{fmtAmount(snap.truck.deliveredToday.t)}</div>
              <div className="dash-val">{fmtAmount(snap.truck.deliveredToDate.t)}</div>
            </>}
            <div className="dash-row-label">Avg strokes</div>
            <Cell v={snap.truck.today.strokes} n={snap.truck.today.strokesN} unit="truck" fmt={(v) => v.toFixed(1)} />
            <Cell v={snap.truck.toDate.strokes} n={snap.truck.toDate.strokesN} unit="truck" fmt={(v) => v.toFixed(1)} />
            <div className="dash-row-label">Avg time on site</div>
            <Cell v={snap.truck.today.onSite} n={snap.truck.today.onSiteN} unit="truck" fmt={fmtElapsed} />
            <Cell v={snap.truck.toDate.onSite} n={snap.truck.toDate.onSiteN} unit="truck" fmt={fmtElapsed} />
            <div className="dash-row-label">Avg pump time</div>
            <Cell v={snap.truck.today.pump} n={snap.truck.today.pumpN} unit="truck" fmt={fmtElapsed} />
            <Cell v={snap.truck.toDate.pump} n={snap.truck.toDate.pumpN} unit="truck" fmt={fmtElapsed} />
          </div>
          <div className="csv-hint">Delivered adds up the size of every logged truck. Time on site is Departure − Arrival. Pump time is Stop − Start pumping. Averages only count trucks with those times recorded.</div>
        </Card>
      )}

      <Card title="Projected Completion">
        <div className="dash-projections">
          {snap.projections.map((p, i) => (
            <div className="dash-proj" key={p.title}>
              <div className="dash-proj-title">{p.title}</div>
              {i === 0 ? <div className="dash-proj-rate">{p.rateText}</div> : (
                <div className="dash-proj-rate">
                  <input type="number" inputMode="decimal" min="0" step="any" placeholder="0" aria-label={`${p.title} per day`} value={targets[i - 1] ?? ''}
                    onChange={(e) => { const t = [...targets]; t[i - 1] = e.target.value; setTargets(t); saveTargets(t); }} />
                  <span>{rateUnit(nouns)}</span>
                </div>
              )}
              <div className="dash-proj-days">{p.days === '—' || p.days === 'Done' ? p.days : <>{p.days}<small>work day{p.days === '1' ? '' : 's'}</small></>}</div>
              <div className="dash-proj-remaining">{p.note}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Dashboard Settings">
        <div className="field">
          <label>Depths without units are in</label>
          <select value={state.dashSettings.depthUnit} onChange={(e) => void updateSiteState(siteId, 'dashSettings', (s) => ({ ...s, depthUnit: e.target.value === 'ft' ? 'ft' : 'm' }))}>
            <option value="m">Metres</option>
            <option value="ft">Feet</option>
          </select>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%' }} onClick={() => openSites(siteId)}>Edit Site Totals</button>
        {asOf && <div className="csv-hint">Showing figures as of a past day. Tap Today to return to live figures.</div>}
      </Card>
    </>
  );
}
