import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { updateColumnWithPhotos, type DraftPhoto } from '../../db/repo';
import { db } from '../../db/db';
import { PhotoPicker } from '../notes/photos';
import type { ColumnDraft, ColumnRecord } from '../../db/types';
import { columnRigLabel, siteRigs } from '../../domain/columns';
import { datetimeLocalValue, fromDatetimeLocal } from '../../lib/format';
import { parseIntOrNull } from '../../lib/numbers';
import { addOperator } from '../../state/lists';
import { useSiteData } from '../../state/siteData';
import { confirmDialog, goTab, toast } from '../../state/ui';
import { DraftFields } from './forms';

export const useColumnEdit = create<{ record: ColumnRecord | null }>(() => ({ record: null }));
export function editColumn(rec: ColumnRecord) {
  const cur = useColumnEdit.getState().record;
  goTab('columns');
  if (cur && cur.id === rec.id) { toast(`Already editing ${rec.itemId}`); return; }
  useColumnEdit.setState({ record: rec });
  toast(`Editing ${rec.itemId}`);
}

const KEEP = '__keep__';

export function EditColumnCard() {
  const rec = useColumnEdit((s) => s.record);
  const { site, noun, columns } = useSiteData();
  const card = useRef<HTMLDivElement>(null);
  const [draft, setDraftState] = useState<ColumnDraft | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [rig, setRig] = useState('');
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);

  useEffect(() => {
    if (!rec) { setDraftState(null); return; }
    setDraftState({
      itemId: rec.itemId, depth: rec.depth, strokes: rec.strokes == null ? '' : String(rec.strokes),
      elevation: rec.elevation, operator: rec.operator, notes: rec.notes,
    });
    void db.photos.bulkGet(rec.photoIds || []).then((list) => setPhotos(list.filter(Boolean).map((p) => ({
      id: p!.id, isNew: false, width: p!.width, height: p!.height, takenAt: p!.takenAt, stamped: p!.stamped, name: p!.name,
    }))));
    setStart(rec.installationStart);
    setEnd(rec.installationEnd);
    const rigs = siteRigs(site);
    setRig(rigs.some((r) => r.id === rec.rigId) ? rec.rigId! : rec.rigId || rec.rigName ? KEEP : '');
    setTimeout(() => card.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    // Only reload when a different record is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec?.id]);

  // If the record is deleted elsewhere, close the editor.
  useEffect(() => {
    if (rec && !columns.some((c) => c.id === rec.id)) useColumnEdit.setState({ record: null });
  }, [columns, rec]);

  if (!rec || !draft) return null;
  const rigs = siteRigs(site);
  const label = columnRigLabel(site, rec);
  const showRig = rigs.length > 0 || !!label;
  const close = () => useColumnEdit.setState({ record: null });

  const save = async () => {
    const itemId = draft.itemId.trim();
    if (!itemId) { toast(`Enter a ${noun} ID first`); return; }
    if (end && !start) { toast('Set installation start before installation end'); return; }
    if (start && end && new Date(end) < new Date(start)) { toast('Installation end cannot be before installation start'); return; }
    if (!(await confirmDialog(`Update this ${noun.toLowerCase()}?\n\n${noun} ID: ${itemId}\nDepth: ${draft.depth.trim() || '—'}\nStrokes/ Buckets: ${draft.strokes || '—'}`, { ok: 'Update' }))) return;
    const rigFields: Partial<ColumnRecord> =
      !showRig || rig === KEEP ? { rigId: rec.rigId, rigName: rec.rigName }
        : rig ? { rigId: rig, rigName: rigs.find((r) => r.id === rig)?.name }
          : { rigId: undefined, rigName: undefined };
    const latest = columns.find((c) => c.id === rec.id) || rec;
    await updateColumnWithPhotos(latest, {
      itemId, depth: draft.depth.trim(), strokes: parseIntOrNull(draft.strokes), elevation: draft.elevation.trim(),
      operator: draft.operator.trim(), notes: draft.notes.trim(),
      installationStart: start, installationEnd: end,
      durationMs: start && end ? new Date(end).getTime() - new Date(start).getTime() : start || end ? null : latest.durationMs,
      ...rigFields,
    }, photos);
    if (draft.operator.trim()) await addOperator(draft.operator, true);
    toast(`${noun} updated`);
    close();
  };

  return (
    <div className="card edit-column-card" ref={card}>
      <div className="card-title">
        <span className="ttl"><span className="chip" />Editing {noun}</span>
        <button type="button" className="discard-btn" onClick={close}>Cancel</button>
      </div>
      <div className="csv-hint" style={{ marginTop: 0 }}>{noun} Details above is kept as-is while you edit this saved record.</div>
      <div className="tracked-time-editor">
        <div className="tracked-time-title">Modify Installation Time</div>
        <div className="tracked-time-grid">
          <div className="field"><label>Installation Start</label>
            <input type="datetime-local" step={60} value={datetimeLocalValue(start)} onChange={(e) => setStart(fromDatetimeLocal(e.target.value))} /></div>
          <div className="field"><label>Installation End</label>
            <input type="datetime-local" step={60} value={datetimeLocalValue(end)} onChange={(e) => setEnd(fromDatetimeLocal(e.target.value))} /></div>
        </div>
        <div className="edit-clear-row" style={{ margin: '9px 0 0' }}>
          {start && <button type="button" className="clear-link" onClick={() => setStart(null)}>Clear Start</button>}
          {end && <button type="button" className="clear-link" onClick={() => setEnd(null)}>Clear End</button>}
        </div>
      </div>
      {showRig && (
        <div className="field"><label>Rig</label>
          <select value={rig} onChange={(e) => setRig(e.target.value)}>
            <option value="">No rig</option>
            {rigs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            {label && !rigs.some((r) => r.id === rec.rigId) && <option value={KEEP}>{label}{rigs.length ? ' (removed)' : ''}</option>}
          </select>
        </div>
      )}
      <DraftFields draft={draft} setDraft={(p) => setDraftState({ ...draft, ...p })} noun={noun} />
      <PhotoPicker photos={photos} setPhotos={setPhotos} />
      <button type="button" className="btn btn-save" onClick={() => void save()}>Update {noun}</button>
    </div>
  );
}
