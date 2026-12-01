import { useState } from 'react';
import { addColumnsBatch, deleteColumnsWithPhotos, type ColumnInput } from '../../db/repo';
import { siteRigs } from '../../domain/columns';
import { localDay } from '../../lib/format';
import { normKey } from '../../lib/ids';
import { addOperator, useOperators } from '../../state/lists';
import { useSiteData } from '../../state/siteData';
import { toast } from '../../state/ui';
import { Combo } from '../../ui/Combo';
import { useMapUi } from './mapState';

/**
 * Log Multiple: when production moves too fast to log every detail, tap the finished points on the
 * map and log them all with just a date, rig and operator. Everything else stays blank (it can be
 * edited later); they count as built everywhere but are left out of build-time averages and the
 * order-of-production arrows.
 */
export function MultiLogPanel() {
  const ml = useMapUi((s) => s.multiLog);
  const { siteId, site, columns, noun, nouns } = useSiteData();
  const operators = useOperators();
  const rigs = siteRigs(site);
  const today = localDay(new Date().toISOString());
  const lastBy = (rigId: string | null) => [...columns].filter((c) => !rigId || c.rigId === rigId)
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))[0];
  const [day, setDay] = useState(today);
  const [rigId, setRigId] = useState<string>(() => rigs[0]?.id || '');
  const [operator, setOperator] = useState(() => lastBy(rigs[0]?.id || null)?.operator || '');
  const [saving, setSaving] = useState(false);
  if (!ml) return null;
  const n = ml.ids.length;
  const one = noun.toLowerCase(), many = nouns.toLowerCase();

  const save = async () => {
    if (!n) { toast(`Tap the finished ${many} on the map first`); return; }
    if (!day) { toast('Choose the date they were built'); return; }
    if (rigs.length && !rigId) { toast('Choose a rig'); return; }
    // Don't double-log anything that was logged since it was tapped.
    const logged = new Set(columns.map((c) => normKey(c.itemId)));
    const ids = ml.ids.filter((id) => !logged.has(normKey(id)));
    if (!ids.length) { toast(`Those ${many} are already logged`); return; }
    setSaving(true);
    try {
      const rig = rigs.find((r) => r.id === rigId) || null;
      // Today: now. Another day: midday, so the column lands on that day in every view.
      const when = day === today ? new Date().toISOString() : new Date(`${day}T12:00:00`).toISOString();
      const op = operator.trim();
      const inputs: ColumnInput[] = ids.map((itemId) => ({
        itemId, depth: '', strokes: null, elevation: '', operator: op, notes: '',
        installationStart: null, installationEnd: null, durationMs: null,
        recordDate: when, createdAt: when, quick: true,
        ...(rig ? { rigId: rig.id, rigName: rig.name } : {}),
      }));
      const recs = await addColumnsBatch(siteId, inputs);
      if (op) await addOperator(op, true);
      useMapUi.setState({ multiLog: null });
      const skipped = n - ids.length;
      toast(`Logged ${recs.length} ${recs.length === 1 ? one : many}${skipped ? ` (${skipped} already logged)` : ''}`,
        { label: 'Undo', run: () => { void deleteColumnsWithPhotos(recs); } });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="group-builder multi-log" role="region" aria-label="Log multiple">
      <div className="group-builder-title">Log Multiple {nouns}</div>
      <div className="csv-hint" style={{ marginTop: 0 }}>
        Tap each finished {one} on the map (tap again to remove). Logged {many} can't be picked. Only the date{rigs.length ? ', rig' : ''} and operator are saved —
        add details later by editing any of them.
      </div>
      <div className="group-builder-count">{n} {n === 1 ? one : many} selected</div>
      {n > 0 && (
        <div className="multi-chips">
          {ml.ids.map((id) => (
            <button type="button" key={id} className="multi-chip" aria-label={`Remove ${id}`}
              onClick={() => useMapUi.setState({ multiLog: { ids: ml.ids.filter((x) => x !== id) } })}>{id} ✕</button>
          ))}
        </div>
      )}
      <div className={rigs.length ? 'row2' : ''}>
        <div className="field"><label>Date built</label>
          <input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} /></div>
        {rigs.length > 0 && (
          <div className="field"><label>Rig</label>
            <select value={rigId} onChange={(e) => { setRigId(e.target.value); const last = lastBy(e.target.value); if (last?.operator) setOperator(last.operator); }}>
              {rigs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></div>
        )}
      </div>
      <div className="field"><label>Operator</label>
        <Combo noun="operator" placeholder="e.g. J. Reyes" value={operator} items={operators.map((name) => ({ name }))}
          onChange={setOperator} onAdd={(v) => addOperator(v)} /></div>
      <div className="multi-actions">
        <button type="button" className="btn btn-save" disabled={saving || !n} onClick={() => void save()}>
          ✓ Log {n || ''} {n === 1 ? one : many}
        </button>
        {n > 0 && <button type="button" className="btn btn-ghost" onClick={() => useMapUi.setState({ multiLog: { ids: [] } })}>Clear</button>}
        <button type="button" className="btn btn-ghost" onClick={() => useMapUi.setState({ multiLog: null })}>Cancel</button>
      </div>
    </div>
  );
}
