import { useMemo, useState } from 'react';
import { db, setMeta } from '../../db/db';
import { addOperators, deleteColumnsWithPhotos, putColumns, restoreColumns, updateColumn } from '../../db/repo';
import { StoredThumbs } from '../notes/photos';
import type { ColumnRecord, WaterCutStatus } from '../../db/types';
import {
  COLUMN_SORTS, columnRigLabel, columnWorkDay, columnsUseRigs, installationDurationMs, rigLabels, siteRigs, sortColumns,
  tallyGroups, waterCutClass, waterCutLabel, waterCutResult, type ColumnSort,
} from '../../domain/columns';
import { planColumnImport } from '../../domain/csvImports';
import { readUploadText } from '../../lib/sheetFile';
import { fmtClock, fmtDate, fmtElapsed, formatDayLabel, plural, todayDay } from '../../lib/format';
import { nowIso } from '../../lib/ids';
import { UPLOAD_ACCEPT, pickFile } from '../../platform/files';
import { useMeta } from '../../state/session';
import { useSiteData } from '../../state/siteData';
import { confirmDialog, requestExport, toast } from '../../state/ui';
import { Card, ExportButtons, Status } from '../../ui/Card';
import { editColumn, useColumnEdit } from './EditColumnCard';

const RIG_NONE = '__none__';
const SORT_LABELS: Record<ColumnSort, string> = {
  'date-desc': 'Date completed (newest first)', 'date-asc': 'Date completed (oldest first)',
  'id-asc': 'ID (low to high)', 'id-desc': 'ID (high to low)', 'id-alpha': 'ID (alphabetical A–Z)',
  'depth-desc': 'Depth (deepest first)', 'depth-asc': 'Depth (shallowest first)',
};
type BulkField = 'operator' | 'elevation' | 'depth' | 'strokes' | 'notes';
const BULK_FIELDS: Record<BulkField, string> = { operator: 'Operator', elevation: 'Working Pad Elevation', depth: 'Depth', strokes: 'Strokes/ Buckets', notes: 'Notes' };

function Tally({ n }: { n: number | null }) {
  const groups = tallyGroups(n);
  if (!groups.length) return null;
  return (
    <div className="tally">
      {groups.map((count, g) => (
        <div className="tally-group" key={g}>
          {Array.from({ length: Math.min(count, 4) }, (_, i) => <div className="tline" key={i} />)}
          {count === 5 && <div className="tslash" />}
        </div>
      ))}
    </div>
  );
}

async function recordCut(rec: ColumnRecord, status: WaterCutStatus, notes: string, noun: string) {
  if (waterCutResult(rec.waterCut) === status) {
    const label = status === 'failed' ? 'Failed' : status === 'na' ? 'N/A' : 'Completed';
    if (!(await confirmDialog(`Clear the ${label} water cut on ${rec.itemId || `this ${noun.toLowerCase()}`}? It will go back to Not completed.`, { ok: 'Clear' }))) return;
    await updateColumn(rec, { waterCut: null }, false);
    toast('Water cut cleared');
    return;
  }
  await updateColumn(rec, { waterCut: { status, notes: notes.trim(), at: nowIso() } }, false);
  toast(status === 'failed' ? 'Water cut marked failed' : status === 'na' ? 'Water cut marked N/A' : 'Water cut completed');
}

function ColumnEntry({ e, open, onToggle, selectMode, selected, onSelect }: {
  e: ColumnRecord; open: boolean; onToggle: () => void; selectMode: boolean; selected: boolean; onSelect: (v: boolean) => void;
}) {
  const { site, noun } = useSiteData();
  const [cutNotes, setCutNotes] = useState<string | null>(null);
  const rig = columnRigLabel(site, e);
  const multi = siteRigs(site).length > 0;
  const ms = installationDurationMs(e);
  const times = e.installationStart && e.installationEnd ? `${fmtClock(e.installationStart)} → ${fmtClock(e.installationEnd)}` : fmtClock(e.createdAt);
  const result = waterCutResult(e.waterCut);
  const notesValue = cutNotes ?? e.waterCut?.notes ?? '';

  const remove = async () => {
    if (!(await confirmDialog(`Delete ${e.itemId || `this ${noun.toLowerCase()}`}?`, { ok: 'Delete', danger: true }))) return;
    const saved = await deleteColumnsWithPhotos([e]);
    if (useColumnEdit.getState().record?.id === e.id) useColumnEdit.setState({ record: null });
    toast(`Deleted ${e.itemId}`, { label: 'Undo', run: () => { void restoreColumns(saved); } });
  };

  return (
    <div className={`entry column-entry${open ? ' open' : ''}${selected ? ' selected' : ''}`}>
      <div className="column-row-wrap">
        {selectMode && (
          <label className="column-select" title={`Select ${e.itemId}`}>
            <input type="checkbox" checked={selected} onChange={(ev) => onSelect(ev.target.checked)} />
          </label>
        )}
        <button type="button" className="column-row" aria-expanded={open} onClick={onToggle}>
          <span className="column-row-id">{e.itemId}</span>
          {rig && <span className="column-row-rig" title={rig}>{rig}</span>}
          <span className="column-row-depth">{e.depth || '—'}{(e.photoIds || []).length > 0 && <span className="row-photo-count" title={`${e.photoIds.length} photo(s)`}> 📷{e.photoIds.length}</span>}</span>
          <span className={`truck-status ${waterCutClass(e.waterCut)}`}>{result === 'pending' ? 'Pending' : waterCutLabel(e.waterCut)}</span>
          <span className="column-row-arrow" aria-hidden="true">▾</span>
        </button>
      </div>
      {open && (
        <div className="column-details" style={{ display: 'block' }}>
          <div className="entry-time" style={{ textAlign: 'left', marginBottom: 8 }}>{fmtDate(e.createdAt)} · Installation: {times} · {ms ? fmtElapsed(ms) : '—'}</div>
          <div className="entry-grid">
            <div><span>Depth</span>{e.depth || '—'}</div>
            <div><span>Strokes/ Buckets</span>{e.strokes ?? '—'}</div>
            <div><span>Pad Elev.</span>{e.elevation || '—'}</div>
          </div>
          <div className="entry-grid" style={{ gridTemplateColumns: rig || multi ? '1fr 1fr' : '1fr' }}>
            <div><span>Operator</span>{e.operator || '—'}</div>
            {(rig || multi) && <div><span>Rig</span>{rig || 'No rig'}</div>}
          </div>
          <Tally n={e.strokes} />
          {e.notes && <div className="entry-notes">"{e.notes}"</div>}
          <StoredThumbs ids={e.photoIds || []} />
          {e.editedAt && <div className="entry-notes" style={{ fontStyle: 'normal' }}>Edited {fmtDate(e.editedAt)} {fmtClock(e.editedAt)}</div>}
          <div className="column-water-cut">
            <div className="column-water-cut-title">
              <span>Water Cut</span>
              <span className={`truck-status ${waterCutClass(e.waterCut)}`}>{waterCutLabel(e.waterCut)}</span>
            </div>
            <div className="field">
              <label>Water Cut Notes (elev, fails, other)</label>
              <input type="text" placeholder="e.g. El. 98.6, failed test, obstruction" value={notesValue} onChange={(ev) => setCutNotes(ev.target.value)} />
            </div>
            <div className="water-cut-actions">
              {(['completed', 'failed', 'na'] as WaterCutStatus[]).map((s) => (
                <button key={s} type="button"
                  className={`btn btn-sm ${s === 'completed' ? 'btn-save' : s === 'failed' ? 'btn-stop' : 'btn-ghost'}${result === s ? ' selected' : ''}`}
                  onClick={() => void recordCut(e, s, notesValue, noun).then(() => setCutNotes(null))}>
                  {s === 'completed' ? 'Completed' : s === 'failed' ? 'Failed' : 'N/A'}
                </button>
              ))}
            </div>
            {e.waterCut && <div className="entry-notes" style={{ fontStyle: 'normal' }}>Updated {fmtDate(e.waterCut.at)} {fmtClock(e.waterCut.at)}</div>}
          </div>
          <div className="column-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => editColumn(e)}>✎ Edit</button>
            <button type="button" className="btn btn-ghost btn-sm column-delete" onClick={() => void remove()}>✕ Delete</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function LoggedColumns() {
  const { site, siteId, columns, noun, nouns } = useSiteData();
  const savedSort = useMeta('columnSort', 'date-desc');
  const sort: ColumnSort = (COLUMN_SORTS as readonly string[]).includes(savedSort) ? (savedSort as ColumnSort) : 'date-desc';
  const [rigFilter, setRigFilter] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [dayOpen, setDayOpen] = useState<Map<string, boolean>>(new Map());
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkField, setBulkField] = useState<BulkField>('operator');
  const [bulkMode, setBulkMode] = useState<'replace' | 'append'>('replace');
  const [bulkValue, setBulkValue] = useState('');
  const [importStatus, setImportStatus] = useState({ text: '', err: false });

  const showRigs = columnsUseRigs(site, columns);
  const labels = rigLabels(site, columns);
  const anyNone = columns.some((e) => !columnRigLabel(site, e));
  const filter = rigFilter && rigFilter !== RIG_NONE && !labels.includes(rigFilter) ? '' : showRigs ? rigFilter : '';
  const visible = useMemo(() => (!filter ? columns : columns.filter((e) => (filter === RIG_NONE ? !columnRigLabel(site, e) : columnRigLabel(site, e) === filter))), [columns, filter, site]);
  const chosen = visible.filter((v) => selected.has(v.id));
  const count = chosen.length;

  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const select = (id: string, v: boolean) => setSelected((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });

  const entry = (e: ColumnRecord) => (
    <ColumnEntry key={e.id} e={e} open={expanded.has(e.id)} onToggle={() => toggle(e.id)} selectMode={selectMode} selected={selected.has(e.id)} onSelect={(v) => select(e.id, v)} />
  );

  let list: React.ReactNode;
  if (!columns.length) list = <div className="empty">No {nouns.toLowerCase()} logged yet. Start the timer above to begin.</div>;
  else if (!visible.length) list = <div className="empty">No {nouns.toLowerCase()} logged for this rig yet.</div>;
  else if (sort !== 'date-desc' && sort !== 'date-asc') list = sortColumns(visible, sort).map(entry);
  else {
    const byDay = new Map<string, ColumnRecord[]>();
    visible.forEach((e) => { const d = columnWorkDay(e) || ''; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d)!.push(e); });
    const days = [...byDay.keys()].sort((a, b) => (!a ? 1 : !b ? -1 : sort === 'date-asc' ? a.localeCompare(b) : b.localeCompare(a)));
    list = days.map((day) => {
      const open = dayOpen.has(day) ? dayOpen.get(day)! : day === todayDay();
      const group = sortColumns(byDay.get(day)!, sort);
      return (
        <div className={`column-day${open ? ' open' : ''}`} key={day}>
          <button type="button" className="column-day-toggle" aria-expanded={open} onClick={() => setDayOpen((m) => new Map(m).set(day, !open))}>
            <span className="column-day-name">{formatDayLabel(day)}</span>
            <span className="column-day-count">{plural(group.length, noun.toLowerCase())}</span>
            <span className="column-row-arrow" aria-hidden="true">▾</span>
          </button>
          {open && <div className="column-day-list" style={{ display: 'block' }}>{group.map(entry)}</div>}
        </div>
      );
    });
  }

  const bulkCut = async (status: WaterCutStatus | 'pending') => {
    if (!count) return;
    const label = status === 'pending' ? 'Pending (clears the water cut)' : ({ completed: 'Completed', failed: 'Failed', na: 'N/A' } as const)[status];
    if (!(await confirmDialog(`Set water cut to ${label} on ${plural(count, noun.toLowerCase())}?`, { ok: 'Apply' }))) return;
    const at = nowIso();
    await putColumns(chosen.map((c) => ({ ...c, updatedAt: at, waterCut: status === 'pending' ? null : { status, notes: c.waterCut?.notes || '', at } })));
    toast(`Water cut updated on ${plural(count, noun.toLowerCase())}`, { label: 'Undo', run: () => { void putColumns(chosen); } });
  };
  const bulkApply = async () => {
    if (!count) return;
    const raw = bulkValue.trim();
    const append = bulkMode === 'append' && bulkField !== 'strokes';
    if (bulkField === 'strokes' && raw !== '' && isNaN(parseInt(raw, 10))) { toast('Strokes/ Buckets must be a number'); return; }
    if (append && raw === '') { toast('Enter something to add'); return; }
    const label = BULK_FIELDS[bulkField];
    const msg = append ? `Add ", ${raw}" to ${label} on ${plural(count, noun.toLowerCase())}? Existing text is kept.`
      : raw === '' ? `Clear ${label} on ${plural(count, noun.toLowerCase())}?` : `Set ${label} to "${raw}" on ${plural(count, noun.toLowerCase())}?`;
    if (!(await confirmDialog(msg, { ok: 'Apply' }))) return;
    const at = nowIso();
    const next = chosen.map((c) => {
      const out: ColumnRecord = { ...c, updatedAt: at, editedAt: at };
      if (bulkField === 'strokes') out.strokes = raw === '' ? null : parseInt(raw, 10);
      else if (append) { const ex = String(c[bulkField] ?? '').trim(); out[bulkField] = ex ? `${ex}, ${raw}` : raw; }
      else out[bulkField] = raw;
      return out;
    });
    await putColumns(next);
    if (bulkField === 'operator' && raw) await addOperators([raw]);
    setBulkValue('');
    toast(`${label} updated on ${plural(count, noun.toLowerCase())}`, { label: 'Undo', run: () => { void putColumns(chosen); } });
  };
  const bulkDelete = async () => {
    if (!count) return;
    if (!(await confirmDialog(`Delete ${plural(count, noun.toLowerCase())}? This also removes their water cut records.`, { ok: 'Delete', danger: true }))) return;
    const saved = await deleteColumnsWithPhotos(chosen);
    setSelected(new Set());
    toast(`Deleted ${plural(saved.columns.length, noun.toLowerCase())}`, { label: 'Undo', run: () => { void restoreColumns(saved); } });
  };

  const importCsv = async () => {
    const file = await pickFile(UPLOAD_ACCEPT);
    if (!file) return;
    setImportStatus({ text: `Reading ${file.name}...`, err: false });
    try {
      const plan = planColumnImport(await readUploadText(file), columns, siteRigs(site));
      const msg = `Import ${plural(plan.records.length, `completed ${noun.toLowerCase()}`)} into ${site?.name}?${plan.duplicates ? ` ${plan.duplicates} duplicate${plan.duplicates === 1 ? ' was' : 's were'} skipped.` : ''}`;
      if (!(await confirmDialog(msg, { ok: 'Import' }))) { setImportStatus({ text: 'Import cancelled.', err: false }); return; }
      const now = Date.now();
      await db.columns.bulkPut(plan.records.map((r, i) => ({ ...r, id: `col_imp${now.toString(36)}${i}`, siteId })));
      if (plan.operators.length) await addOperators(plan.operators);
      setImportStatus({ text: `Imported ${plural(plan.records.length, noun.toLowerCase())}.${plan.duplicates ? ` Skipped ${plural(plan.duplicates, 'duplicate')}.` : ''}`, err: false });
      toast(`${plural(plan.records.length, noun.toLowerCase())} imported`);
    } catch (e) {
      setImportStatus({ text: (e as Error).message || 'Could not import that CSV.', err: true });
    }
  };

  return (
    <Card title={`Logged ${nouns}`} right={<ExportButtons items={[
      { label: 'Import CSV / Excel', onClick: () => void importCsv() },
      { label: 'CSV', onClick: () => requestExport({ type: 'columns', format: 'csv' }) },
      { label: 'PDF', onClick: () => requestExport({ type: 'columns', format: 'pdf' }) },
    ]} />}>
      <Status text={importStatus.text} error={importStatus.err} />
      <div className="column-sort">
        <label htmlFor="columnSort">Sort by</label>
        <select id="columnSort" value={sort} onChange={(e) => void setMeta('columnSort', e.target.value)}>
          {COLUMN_SORTS.map((s) => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
        </select>
        <button type="button" className={`btn btn-ghost btn-sm column-select-toggle${selectMode ? ' selected' : ''}`} onClick={() => { setSelectMode(!selectMode); setSelected(new Set()); }}>
          {selectMode ? 'Done' : 'Select'}
        </button>
      </div>
      {showRigs && (
        <div className="column-sort">
          <label htmlFor="rigFilter">Rig</label>
          <select id="rigFilter" value={filter} onChange={(e) => setRigFilter(e.target.value)}>
            <option value="">All rigs</option>
            {labels.map((l) => <option key={l} value={l}>{l}</option>)}
            {anyNone && <option value={RIG_NONE}>No rig</option>}
          </select>
        </div>
      )}
      {selectMode && (
        <div className="bulk-bar">
          <div className="bulk-bar-head">
            <label className="bulk-select-all">
              <input type="checkbox" checked={visible.length > 0 && count === visible.length}
                ref={(el) => { if (el) el.indeterminate = count > 0 && count < visible.length; }}
                onChange={(e) => setSelected(e.target.checked ? new Set(visible.map((v) => v.id)) : new Set())} /> Select all
            </label>
            <span className="bulk-count">{count} of {visible.length} selected</span>
          </div>
          <fieldset className={`bulk-actions${count ? '' : ' disabled'}`} disabled={!count} style={{ border: 'none', padding: 0, margin: 0 }}>
            <div className="bulk-label">Water cut</div>
            <div className="bulk-cut-row">
              <button type="button" className="btn btn-save btn-sm" onClick={() => void bulkCut('completed')}>Completed</button>
              <button type="button" className="btn btn-stop btn-sm" onClick={() => void bulkCut('failed')}>Failed</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void bulkCut('na')}>N/A</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void bulkCut('pending')}>Pending</button>
            </div>
            <div className="bulk-label">Change field</div>
            <div className="bulk-field-row">
              <select aria-label="Field to change" value={bulkField} onChange={(e) => { const f = e.target.value as BulkField; setBulkField(f); if (f === 'strokes') setBulkMode('replace'); }}>
                {(Object.keys(BULK_FIELDS) as BulkField[]).map((f) => <option key={f} value={f}>{BULK_FIELDS[f]}</option>)}
              </select>
              <select aria-label="How to change it" value={bulkMode} onChange={(e) => setBulkMode(e.target.value as 'replace' | 'append')}>
                <option value="replace">Replace</option>
                <option value="append" disabled={bulkField === 'strokes'}>Add to end</option>
              </select>
            </div>
            <div className="bulk-field-row bulk-value-row">
              <input type={bulkField === 'strokes' ? 'number' : 'text'} placeholder={bulkMode === 'append' ? 'Added after a comma' : 'Blank clears'} value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void bulkApply()}>Apply</button>
            </div>
            <button type="button" className="btn btn-stop btn-sm bulk-delete" onClick={() => void bulkDelete()}>✕ Delete Selected</button>
          </fieldset>
        </div>
      )}
      <div>{list}</div>
      <div className="inline-export-section">
        <span>Water Cut Report</span>
        <ExportButtons items={[
          { label: 'CSV', onClick: () => requestExport({ type: 'cuts', format: 'csv' }) },
          { label: 'PDF', onClick: () => requestExport({ type: 'cuts', format: 'pdf' }) },
        ]} />
      </div>
    </Card>
  );
}
