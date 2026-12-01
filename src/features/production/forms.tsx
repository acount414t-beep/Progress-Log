import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import type { DraftPhoto } from '../../db/repo';
import { PhotoPicker } from '../notes/photos';
import { addColumn, updateSiteState } from '../../db/repo';
import type { ColumnDraft, Rig, TimerState } from '../../db/types';
import { fmtClock, fmtElapsed } from '../../lib/format';
import { parseIntOrNull } from '../../lib/numbers';
import { addOperator, useOperators } from '../../state/lists';
import { useSiteData } from '../../state/siteData';
import { confirmDialog, toast, useUi } from '../../state/ui';
import { Combo } from '../../ui/Combo';
import { useDebouncedCallback, useNow } from '../../ui/hooks';

export const emptyDraft = (): ColumnDraft => ({ itemId: '', depth: '', strokes: '', elevation: '', operator: '', notes: '' });
const draftHasWork = (d: ColumnDraft) => (['itemId', 'depth', 'strokes', 'elevation', 'notes'] as const).some((k) => String(d[k] || '').trim() !== '');

/** Timer + draft for one form ('' = single-rig Column Details, otherwise a rig id). */
function useColumnForm(formKey: string) {
  const { siteId, state } = useSiteData();
  const saved = state.drafts[formKey];
  const [draft, setDraftState] = useState<ColumnDraft>(() => ({ ...emptyDraft(), ...(saved || {}) }));
  const timer: TimerState = state.timers[formKey] || { start: null, stopAt: null };

  // Map → Production: load an ID into this form.
  const load = useUi((s) => s.loadIntoProduction);
  const lastLoad = useRef(load?.nonce);
  useEffect(() => {
    if (!load || load.nonce === lastLoad.current) return;
    lastLoad.current = load.nonce;
    if (load.formKey !== formKey) return;
    setDraftState((d) => ({ ...d, itemId: load.itemId }));
    persist({ ...draft, itemId: load.itemId });
  }, [load]);

  const persist = useDebouncedCallback((d: ColumnDraft) => {
    void updateSiteState(siteId, 'drafts', (m) => {
      const next = { ...m };
      if (draftHasWork(d) || d.operator) next[formKey] = d; else delete next[formKey];
      return next;
    });
  }, 300);
  const setDraft = (patch: Partial<ColumnDraft>) => {
    setDraftState((d) => {
      const next = { ...d, ...patch };
      persist(next);
      return next;
    });
  };
  const setTimer = (t: TimerState) => updateSiteState(siteId, 'timers', (m) => {
    const next = { ...m };
    if (t.start) next[formKey] = t; else delete next[formKey];
    return next;
  });
  return { draft, setDraft, setDraftState, persist, timer, setTimer };
}

function TimerGauge({ timer, onStart, onStop, onReset }: { timer: TimerState; onStart: () => void; onStop: () => void; onReset: () => void }) {
  const running = !!(timer.start && !timer.stopAt);
  const stopped = !!(timer.start && timer.stopAt);
  const now = useNow(running);
  const ms = running ? now - timer.start! : stopped ? timer.stopAt! - timer.start! : 0;
  return (
    <>
      <div className="gauge-row">
        <div className={`gauge${running ? ' running' : ''}`}>
          <div className="t">{fmtElapsed(ms)}</div>
          <div className="lbl">{running ? 'Installing' : stopped ? 'Stopped' : 'Ready'}</div>
        </div>
        <div className="gauge-actions">
          {!running && <button type="button" className="btn btn-start" onClick={onStart}>▶ {stopped ? 'Restart' : 'Start'}</button>}
          {running && <button type="button" className="btn btn-stop" onClick={onStop}>■ Stop</button>}
          {stopped && <button type="button" className="btn btn-ghost" onClick={onReset}>↺ Reset</button>}
        </div>
      </div>
      {stopped && <div className="duration-pill">⏱ {fmtClock(timer.start!)} → {fmtClock(timer.stopAt!)} · {fmtElapsed(ms)}</div>}
    </>
  );
}

export function DraftFields({ draft, setDraft, noun, idInputId }: {
  draft: ColumnDraft; setDraft: (p: Partial<ColumnDraft>) => void; noun: string; idInputId?: string;
}) {
  const operators = useOperators();
  return (
    <>
      <div className="field">
        <label>{noun} ID</label>
        <input type="text" id={idInputId} placeholder="e.g. C-14" value={draft.itemId} onChange={(e) => setDraft({ itemId: e.target.value })} />
      </div>
      <div className="row2">
        <div className="field"><label>Depth</label>
          <input type="text" placeholder="e.g. 24.5 ft" value={draft.depth} onChange={(e) => setDraft({ depth: e.target.value })} /></div>
        <div className="field"><label>Strokes/ Buckets</label>
          <input type="number" inputMode="numeric" placeholder="e.g. 38" value={draft.strokes} onChange={(e) => setDraft({ strokes: e.target.value })} /></div>
      </div>
      <div className="row2">
        <div className="field"><label>Working Pad Elevation</label>
          <input type="text" placeholder="e.g. El. 105.3" value={draft.elevation} onChange={(e) => setDraft({ elevation: e.target.value })} /></div>
        <div className="field"><label>Operator</label>
          <Combo noun="operator" placeholder="e.g. J. Reyes" value={draft.operator} items={operators.map((name) => ({ name }))}
            onChange={(v) => setDraft({ operator: v })} onAdd={(n) => addOperator(n)} /></div>
      </div>
      <div className="field"><label>Notes</label>
        <textarea placeholder="Anything worth flagging..." value={draft.notes} onChange={(e) => setDraft({ notes: e.target.value })} /></div>
    </>
  );
}

/**
 * Photos for a column not saved yet. They go straight into the database under a
 * draft key, so closing the app does not lose them; saving the column claims them.
 */
function useDraftPhotos(siteId: string, formKey: string) {
  const draftKey = `draft:${siteId}:${formKey || 'main'}`;
  const stored = useLiveQuery(() => db.photos.where('columnId').equals(draftKey).toArray(), [draftKey]) || [];
  const photos: DraftPhoto[] = stored
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt))
    .map((p) => ({ id: p.id, isNew: false, width: p.width, height: p.height, takenAt: p.takenAt, stamped: p.stamped, name: p.name }));
  const setPhotos = (fn: (p: DraftPhoto[]) => DraftPhoto[]) => {
    const next = fn(photos);
    const added = next.filter((p) => p.isNew && p.full && p.preview);
    const removed = photos.filter((p) => !next.some((n) => n.id === p.id)).map((p) => p.id);
    void db.transaction('rw', db.photos, async () => {
      if (added.length) {
        await db.photos.bulkPut(added.map((p) => ({
          id: p.id, siteId, noteId: null, columnId: draftKey, full: p.full!, preview: p.preview!,
          width: p.width, height: p.height, takenAt: p.takenAt, stamped: p.stamped, name: p.name,
        })));
      }
      if (removed.length) await db.photos.bulkDelete(removed);
    });
  };
  const claim = (columnId: string) => db.photos.where('columnId').equals(draftKey).modify({ columnId });
  return { photos, setPhotos, claim };
}

/** A minimised rig card: name, status, timer and the ID being worked on. Tap to open. */
function CollapsedRig({ name, timer, itemId, photos, onExpand }: { name: string; timer: TimerState; itemId: string; photos: number; onExpand: () => void }) {
  const running = !!(timer.start && !timer.stopAt);
  const stopped = !!(timer.start && timer.stopAt);
  const now = useNow(running);
  const ms = running ? now - timer.start! : stopped ? timer.stopAt! - timer.start! : 0;
  return (
    <button type="button" className={`card rig-card rig-collapsed${running ? ' rig-running' : ''}`} aria-expanded={false} onClick={onExpand}>
      <span className="rig-collapsed-name"><span className="chip" />{name}</span>
      <span className={`truck-status ${running ? 'status-on' : stopped ? 'status-na' : 'status-off'}`}>{running ? 'Installing' : stopped ? 'Stopped' : 'Ready'}</span>
      <span className="rig-collapsed-time">{running || stopped ? fmtElapsed(ms) : '—'}</span>
      <span className="rig-collapsed-id">{itemId.trim() || 'No ID'}{photos ? ` · 📷${photos}` : ''}</span>
      <span className="column-row-arrow" aria-hidden="true">▾</span>
    </button>
  );
}

/** Column Details (single rig) or one rig card. */
export function ColumnFormCard({ rig, index, total }: { rig: Rig | null; index?: number; total?: number }) {
  const { siteId, noun, state } = useSiteData();
  const formKey = rig ? rig.id : '';
  const { draft, setDraft, setDraftState, persist, timer, setTimer } = useColumnForm(formKey);
  const { photos, setPhotos, claim } = useDraftPhotos(siteId, formKey);
  const running = !!(timer.start && !timer.stopAt);

  const start = () => void setTimer({ start: Date.now(), stopAt: null });
  const stop = () => { if (running) void setTimer({ start: timer.start, stopAt: Date.now() }); };
  const reset = async () => {
    if (await confirmDialog(`Reset ${rig ? `${rig.name}'s` : 'the'} installation timer? The current time will be cleared.`, { ok: 'Reset', danger: true })) void setTimer({ start: null, stopAt: null });
  };

  const save = async () => {
    const itemId = draft.itemId.trim();
    if (!itemId) { toast(`Enter a ${noun} ID first`); return; }
    const summary = [
      ...(rig ? [`Rig: ${rig.name}`] : []),
      `${noun} ID: ${itemId}`,
      `Depth: ${draft.depth.trim() || '—'}`,
      `Strokes/ Buckets: ${draft.strokes || '—'}`,
      ...(photos.length ? [`Photos: ${photos.length}`] : []),
      ...(running ? ['The installation timer will be stopped.'] : []),
    ].join('\n');
    if (!(await confirmDialog(`Save this ${noun.toLowerCase()}?\n\n${summary}`, { ok: 'Save' }))) return;
    const stopAt = running ? Date.now() : timer.stopAt;
    const startIso = timer.start ? new Date(timer.start).toISOString() : null;
    const endIso = stopAt ? new Date(stopAt).toISOString() : null;
    const rec = await addColumn(siteId, {
      itemId,
      depth: draft.depth.trim(),
      strokes: parseIntOrNull(draft.strokes),
      elevation: draft.elevation.trim(),
      operator: draft.operator.trim(),
      notes: draft.notes.trim(),
      installationStart: startIso,
      installationEnd: endIso,
      durationMs: timer.start && stopAt ? stopAt - timer.start : null,
      ...(rig ? { rigId: rig.id, rigName: rig.name } : {}),
    }, photos);
    await claim(rec.id);
    if (draft.operator.trim()) await addOperator(draft.operator, true);
    // Keep the operator for the next column; clear the rest.
    const next = { ...emptyDraft(), operator: draft.operator };
    setDraftState(next);
    persist(next);
    await setTimer({ start: null, stopAt: null });
    toast(rig ? `${noun} saved — ${rig.name}` : `${noun} saved`);
  };

  if (rig) {
    const collapsed = state.collapsedRigs.includes(rig.id);
    const toggle = () => void updateSiteState(siteId, 'collapsedRigs', (l) => (l.includes(rig.id) ? l.filter((x) => x !== rig.id) : [...l, rig.id]));
    if (collapsed) {
      return <CollapsedRig name={rig.name} timer={timer} itemId={draft.itemId} photos={photos.length} onExpand={toggle} />;
    }
    return (
      <div className={`card rig-card${running ? ' rig-running' : ''}`}>
        <div className="card-title">
          <span className="ttl"><span className="chip" />{rig.name}</span>
          <span className="rig-card-tools">
            <span className="rig-count">Rig {(index ?? 0) + 1} of {total}</span>
            <button type="button" className="rig-collapse" aria-label={`Minimise ${rig.name}`} title="Minimise" onClick={toggle}>▴</button>
          </span>
        </div>
        <TimerGauge timer={timer} onStart={start} onStop={stop} onReset={() => void reset()} />
        <DraftFields draft={draft} setDraft={setDraft} noun={noun} idInputId={`rig-id-${rig.id}`} />
        <PhotoPicker photos={photos} setPhotos={setPhotos} />
        <button type="button" className="btn btn-save" onClick={() => void save()}>Save {noun} — {rig.name}</button>
      </div>
    );
  }
  return (
    <>
      <div className="card">
        <div className="card-title"><span className="ttl"><span className="chip" />Installation Timer</span></div>
        <TimerGauge timer={timer} onStart={start} onStop={stop} onReset={() => void reset()} />
      </div>
      <div className="card">
        <div className="card-title"><span className="ttl"><span className="chip" />{noun} Details</span></div>
        <DraftFields draft={draft} setDraft={setDraft} noun={noun} idInputId="main-item-id" />
        <PhotoPicker photos={photos} setPhotos={setPhotos} />
        <button type="button" className="btn btn-save" onClick={() => void save()}>Save {noun}</button>
      </div>
    </>
  );
}
