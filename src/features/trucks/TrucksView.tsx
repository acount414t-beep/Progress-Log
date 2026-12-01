import { db } from '../../db/db';
import { saveTruck, updateSiteState } from '../../db/repo';
import type { TruckDraft, TruckRecord, TruckSizeUnit } from '../../db/types';
import { deliveredTotals, fmtAmount, spanMs, truckDay, truckSizeLabel } from '../../domain/trucks';
import { todayDay } from '../../lib/format';
import { datetimeLocalValue, fmtClock, fmtDate, fmtElapsed, fromDatetimeLocal } from '../../lib/format';
import { newId } from '../../lib/ids';
import { parseIntOrNull } from '../../lib/numbers';
import { useState } from 'react';
import { useSiteData } from '../../state/siteData';
import { useDebouncedCallback } from '../../ui/hooks';
import { confirmDialog, requestExport, toast } from '../../state/ui';
import { Card, ExportButtons, Status } from '../../ui/Card';
import { useTruckImportStatus } from './importTrucks';

type TimeField = 'arrival' | 'departure' | 'pumpStart' | 'pumpEnd';
const TIME_LABELS: Record<TimeField, string> = { arrival: 'Arrival', departure: 'Departure', pumpStart: 'Pump Start', pumpEnd: 'Pump End' };

function DraftCard({ draft, persistDraft, remove }: { draft: TruckDraft; persistDraft: (d: TruckDraft) => void; remove: () => void }) {
  const { siteId, trucks } = useSiteData();
  const [d, setD] = useState(draft);
  const persist = useDebouncedCallback(persistDraft, 250);
  const update = (p: Partial<TruckDraft>) => {
    setD((cur) => {
      const next = { ...cur, ...p };
      persist(next);
      return next;
    });
  };
  const editing = !!d.editId;
  const needId = () => { if (!d.truckId.trim()) { toast('Enter a truck ID first'); return true; } return false; };
  const mark = (f: TimeField) => {
    if (f === 'arrival' && needId()) return;
    if (f === 'departure' && !d.arrival) { toast('Mark arrival first'); return; }
    if (f === 'pumpStart' && needId()) return;
    if (f === 'pumpEnd' && !d.pumpStart) { toast('Start pumping first'); return; }
    update({ [f]: new Date().toISOString() });
  };
  const save = async () => {
    if (!d.truckId.trim()) { toast('Enter a truck ID first'); return; }
    if (!d.arrival) { toast('Mark arrival first'); return; }
    if (d.departure && new Date(d.departure) < new Date(d.arrival)) { toast('Departure cannot be before arrival'); return; }
    if (d.pumpEnd && !d.pumpStart) { toast('Set pump start before pump end'); return; }
    if (d.pumpStart && d.pumpEnd && new Date(d.pumpEnd) < new Date(d.pumpStart)) { toast('Pump end cannot be before pump start'); return; }
    const sizeText = String(d.size ?? '').trim();
    const size = sizeText === '' ? null : parseFloat(sizeText);
    if (size !== null && !(size >= 0)) { toast('Truck size must be a positive number'); return; }
    const original = editing ? trucks.find((t) => t.id === d.editId) || null : null;
    await saveTruck(siteId, {
      truckId: d.truckId.trim(), arrival: d.arrival, departure: d.departure, pumpStart: d.pumpStart, pumpEnd: d.pumpEnd,
      strokes: parseIntOrNull(d.strokes), size, sizeUnit: d.sizeUnit === 't' ? 't' : 'm3', notes: d.notes.trim(),
    }, original);
    remove();
    toast(editing ? 'Truck entry updated' : 'Truck entry saved');
  };
  const btn = (f: TimeField, cls: string, idle: string, done: (v: string) => string, disabledWhen: boolean) => (
    <button type="button" className={`btn ${cls} btn-sm${!editing && disabledWhen ? ' btn-disabled' : ''}`} disabled={!editing && disabledWhen} onClick={() => mark(f)}>
      {d[f] ? done(fmtClock(d[f])) : idle}
    </button>
  );
  return (
    <div className="draft-card">
      <div className="draft-top">
        <span className="draft-label">{editing ? 'Editing Truck Entry' : 'On Site — Draft'}</span>
        <button type="button" className="discard-btn" onClick={async () => {
          if (!editing && (d.arrival || d.truckId) && !(await confirmDialog('Discard this truck? Its times will be lost.', { ok: 'Discard', danger: true }))) return;
          remove();
        }}>{editing ? 'Cancel' : 'Discard'}</button>
      </div>
      <div className="field"><label>Truck ID / Company</label>
        <input type="text" placeholder="e.g. Mix Co #4" value={d.truckId} onChange={(e) => update({ truckId: e.target.value })} /></div>
      <div className="draft-row2">
        {btn('arrival', 'btn-ghost', 'Mark Arrived', (t) => `Arrived ${t}`, !!d.arrival)}
        {btn('departure', 'btn-ghost', 'Mark Departed', (t) => `Departed ${t}`, !!d.departure)}
      </div>
      <div className="draft-row2">
        {btn('pumpStart', 'btn-start', '▶ Start Pumping', (t) => `▶ ${t}`, !!d.pumpStart)}
        {btn('pumpEnd', 'btn-stop', '■ Stop Pumping', (t) => `■ ${t}`, !!d.pumpEnd || !d.pumpStart)}
      </div>
      {editing && (
        <>
          <div className="edit-clear-row">
            {(Object.keys(TIME_LABELS) as TimeField[]).filter((f) => d[f]).map((f) => (
              <button key={f} type="button" className="clear-link" onClick={() => update({ [f]: null })}>Clear {TIME_LABELS[f]}</button>
            ))}
          </div>
          <div className="tracked-time-editor">
            <div className="tracked-time-title">Modify Tracked Times</div>
            <div className="tracked-time-grid">
              {(Object.keys(TIME_LABELS) as TimeField[]).map((f) => (
                <div className="field" key={f}><label>{TIME_LABELS[f]}</label>
                  <input type="datetime-local" step={60} value={datetimeLocalValue(d[f])} onChange={(e) => update({ [f]: fromDatetimeLocal(e.target.value) })} /></div>
              ))}
            </div>
          </div>
        </>
      )}
      <div className="field"><label>Truck Size</label>
        <div className="truck-size-row">
          <input type="number" inputMode="decimal" min="0" step="any" placeholder="e.g. 10" value={d.size} onChange={(e) => update({ size: e.target.value })} />
          <select aria-label="Truck size unit" value={d.sizeUnit} onChange={(e) => update({ sizeUnit: e.target.value as TruckSizeUnit })}>
            <option value="m3">m³ (cubic metres)</option>
            <option value="t">t (tonnes)</option>
          </select>
        </div>
      </div>
      <div className="field"><label>Strokes This Truck</label>
        <input type="number" inputMode="numeric" placeholder="e.g. 42" value={d.strokes} onChange={(e) => update({ strokes: e.target.value })} /></div>
      <div className="field"><label>Notes</label>
        <input type="text" placeholder="Optional" value={d.notes} onChange={(e) => update({ notes: e.target.value })} /></div>
      <button type="button" className="btn btn-save" onClick={() => void save()}>{editing ? 'Update Truck Entry' : 'Save Truck Entry'}</button>
    </div>
  );
}

function TruckEntry({ e, onEdit }: { e: TruckRecord; onEdit: () => void }) {
  const onSite = e.arrival && !e.departure;
  const site = spanMs(e.arrival, e.departure);
  const pump = spanMs(e.pumpStart, e.pumpEnd);
  const remove = async () => {
    if (!(await confirmDialog(`Delete truck ${e.truckId}?`, { ok: 'Delete', danger: true }))) return;
    await db.trucks.delete(e.id);
    toast('Truck deleted', { label: 'Undo', run: () => { void db.trucks.put(e); } });
  };
  return (
    <div className="entry">
      <button type="button" className="del-btn" aria-label="Delete" onClick={() => void remove()}>✕</button>
      <button type="button" className="edit-btn" aria-label="Edit truck and tracked times" onClick={onEdit}>✎</button>
      <div className="entry-top">
        <div className="entry-id">{e.truckId}</div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <span className={`truck-status ${onSite ? 'status-on' : 'status-off'}`}>{onSite ? 'On Site' : 'Departed'}</span>
          <div className="entry-time">{fmtDate(e.createdAt)}</div>
        </div>
      </div>
      <div className="entry-grid">
        <div><span>Arrived</span>{e.arrival ? fmtClock(e.arrival) : '—'}</div>
        <div><span>Departed</span>{e.departure ? fmtClock(e.departure) : '—'}</div>
        <div><span>On Site</span>{site !== null ? fmtElapsed(site) : '—'}</div>
      </div>
      <div className="entry-grid">
        <div><span>Pump Start</span>{e.pumpStart ? fmtClock(e.pumpStart) : '—'}</div>
        <div><span>Pump End</span>{e.pumpEnd ? fmtClock(e.pumpEnd) : '—'}</div>
        <div><span>Pump Time</span>{pump !== null ? fmtElapsed(pump) : '—'}</div>
      </div>
      <div className="entry-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div><span>Size</span>{truckSizeLabel(e) || '—'}</div>
        <div><span>Strokes</span>{e.strokes ?? '—'}</div>
      </div>
      {e.notes && <div className="entry-notes">"{e.notes}"</div>}
      {e.editedAt && <div className="entry-notes" style={{ fontStyle: 'normal' }}>Edited {fmtDate(e.editedAt)} {fmtClock(e.editedAt)}</div>}
    </div>
  );
}

function DeliveredCard({ trucks }: { trucks: TruckRecord[] }) {
  if (!trucks.length) return null;
  const today = todayDay();
  const day = deliveredTotals(trucks.filter((t) => truckDay(t) === today));
  const all = deliveredTotals(trucks);
  const todayCount = trucks.filter((t) => truckDay(t) === today).length;
  const units = [
    ...(all.m3N ? [{ label: 'm³ delivered', today: day.m3, all: all.m3 }] : []),
    ...(all.tN ? [{ label: 't delivered', today: day.t, all: all.t }] : []),
  ];
  return (
    <Card title="Delivered">
      <div className="dash-table dash-table-3">
        <div className="dash-head" /><div className="dash-head">Today</div><div className="dash-head">To Date</div>
        <div className="dash-row-label">Trucks</div><div className="dash-val">{todayCount}</div><div className="dash-val">{trucks.length}</div>
        {units.map((u) => [
          <div className="dash-row-label" key={u.label + 'l'}>{u.label}</div>,
          <div className="dash-val" key={u.label + 't'}>{fmtAmount(u.today)}</div>,
          <div className="dash-val" key={u.label + 'a'}>{fmtAmount(u.all)}</div>,
        ])}
      </div>
      {!units.length && <div className="csv-hint">Enter a Truck Size on each truck to tally m³ and tonnes delivered.</div>}
      {all.m3N + all.tN < trucks.length && units.length > 0 && <div className="csv-hint">{trucks.length - all.m3N - all.tN} logged truck{trucks.length - all.m3N - all.tN === 1 ? ' has' : 's have'} no size and {trucks.length - all.m3N - all.tN === 1 ? 'is' : 'are'} not in the totals.</div>}
    </Card>
  );
}

export function TrucksView() {
  const { ready, siteId, trucks, state } = useSiteData();
  const importStatus = useTruckImportStatus();
  if (!ready) return null;
  const drafts = state.truckDrafts;
  const write = (fn: (list: TruckDraft[]) => TruckDraft[]) => updateSiteState(siteId, 'truckDrafts', fn);

  const add = () => {
    const lastUnit = trucks.find((t) => t.sizeUnit)?.sizeUnit || 'm3';
    void write((l) => [...l, { localId: newId('d'), truckId: '', arrival: null, departure: null, pumpStart: null, pumpEnd: null, strokes: '', size: '', sizeUnit: lastUnit, notes: '' }]);
  };
  const edit = (e: TruckRecord) => {
    if (drafts.some((d) => d.editId === e.id)) { toast('Already editing this truck'); return; }
    void write((l) => [...l, {
      localId: newId('d'), editId: e.id, truckId: e.truckId, arrival: e.arrival, departure: e.departure, pumpStart: e.pumpStart, pumpEnd: e.pumpEnd,
      strokes: e.strokes == null ? '' : String(e.strokes), size: e.size == null ? '' : String(e.size), sizeUnit: e.sizeUnit, notes: e.notes,
    }]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast(`Editing ${e.truckId}`);
  };
  return (
    <>
      <button type="button" className="btn btn-add" onClick={add}>+ Add Truck</button>
      {drafts.map((d) => (
        <DraftCard key={d.localId} draft={d}
          persistDraft={(next) => void write((l) => l.map((x) => (x.localId === next.localId ? next : x)))}
          remove={() => void write((l) => l.filter((x) => x.localId !== d.localId))} />
      ))}
      <DeliveredCard trucks={trucks} />
      <Card title="Truck Log" right={<ExportButtons items={[
        { label: 'Upload', onClick: () => requestExport({ type: 'trucks', format: 'import' }) },
        { label: 'CSV', onClick: () => requestExport({ type: 'trucks', format: 'csv' }) },
        { label: 'Excel', onClick: () => requestExport({ type: 'trucks', format: 'xlsx' }) },
        { label: 'PDF', onClick: () => requestExport({ type: 'trucks', format: 'pdf' }) },
      ]} />}>
        <Status text={importStatus.text} error={importStatus.err} />
        {!trucks.length && <div className="csv-hint">Upload a CSV or Excel file with Truck ID, Date and Arrival columns (Size, Size Unit, Departure, Pump Start, Pump End, Strokes and Notes are optional). A file downloaded here can be edited and uploaded again; trucks already in the log are skipped.</div>}
        {trucks.length ? trucks.map((t) => <TruckEntry key={t.id} e={t} onEdit={() => edit(t)} />) : <div className="empty">No trucks logged yet.</div>}
      </Card>
    </>
  );
}
