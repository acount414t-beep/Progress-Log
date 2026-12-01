import { useState } from 'react';
import { writeSiteState } from '../../db/repo';
import { uniqueElevations } from '../../domain/map';
import { formatElevation, formatElevationDelta, parseNumberLoose } from '../../lib/numbers';
import { useSiteData } from '../../state/siteData';
import { Card } from '../../ui/Card';
import { useDebouncedCallback } from '../../ui/hooks';

export function ElevationsView() {
  const { ready, siteId, state, model } = useSiteData();
  const [value, setValue] = useState(state.currentElevation);
  const persist = useDebouncedCallback((v: string) => void writeSiteState(siteId, 'currentElevation', v.trim()), 250);
  if (!ready) return null;
  const current = parseNumberLoose(value);
  const elevations = uniqueElevations(model.allPoints);
  return (
    <>
      <Card title="Current Elevation">
        <div className="field" style={{ marginBottom: 0 }}>
          <label>Current Elevation</label>
          <input type="text" inputMode="decimal" placeholder="e.g. 105.3" value={value} onChange={(e) => { setValue(e.target.value); persist(e.target.value); }} />
        </div>
        <div className="csv-hint">Point elevations come from the map CSV only. Duplicates are listed once. Difference is Current − Point. Entering a current elevation unlocks Remaining under By Elevation on the Map (Depth − Difference).</div>
      </Card>
      <Card title="Point Elevations">
        {elevations.length > 0 && <div className="elev-head"><span>Point Elev.</span><span>Difference</span></div>}
        {elevations.length ? elevations.map((v) => {
          const delta = current === null ? null : current - v;
          const cls = delta === null ? 'empty' : delta > 0 ? 'pos' : delta < 0 ? 'neg' : 'zero';
          return (
            <div className="elev-row" key={v}>
              <span className="elev-value">{formatElevation(v)}</span>
              <span className={`elev-diff ${cls}`}>{delta === null ? '—' : formatElevationDelta(delta)}</span>
            </div>
          );
        }) : <div className="empty">No point elevations yet. Upload a site CSV on the Map tab that includes an Elevation column.</div>}
      </Card>
    </>
  );
}
