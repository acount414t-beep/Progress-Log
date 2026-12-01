import { siteRigs } from '../../domain/columns';
import { todayStrip } from '../../domain/dashboard';
import { fmtElapsed } from '../../lib/format';
import { useSiteData } from '../../state/siteData';
import { ColumnFormCard } from './forms';
import { EditColumnCard } from './EditColumnCard';
import { LoggedColumns } from './LoggedColumns';

export function ProductionView({ active }: { active: boolean }) {
  const { ready, site, columns, nouns } = useSiteData();
  if (!ready) return null;
  const rigs = siteRigs(site);
  const strip = todayStrip(columns);
  return (
    <div data-active={active}>
      <div className="summary">
        <div className="stat"><div className="n">{strip.count}</div><div className="l">{nouns} Today</div></div>
        <div className="stat"><div className="n">{strip.strokes}</div><div className="l">Strokes/ Buckets Today</div></div>
        <div className="stat"><div className="n">{strip.avgMs ? fmtElapsed(strip.avgMs) : '—'}</div><div className="l">Avg Installation</div></div>
      </div>
      {rigs.length
        ? rigs.map((r, i) => <ColumnFormCard key={r.id} rig={r} index={i} total={rigs.length} />)
        : <ColumnFormCard rig={null} />}
      <EditColumnCard />
      <LoggedColumns />
    </div>
  );
}
