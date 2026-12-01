import { useState } from 'react';
import { setMaterials, setOperators, addMaterials, addOperators } from '../../db/repo';
import type { Material } from '../../db/types';
import { MATERIAL_UNITS } from '../../domain/notes';
import { parseMaterialsCsv, parseOperatorsCsv } from '../../domain/csvImports';
import { toCsv, withDisclaimer } from '../../lib/csv';
import { readUploadText } from '../../lib/sheetFile';
import { normKey, normName } from '../../lib/ids';
import { plural } from '../../lib/format';
import { UPLOAD_ACCEPT, pickFile, saveFile } from '../../platform/files';
import { addMaterial, addOperator, useMaterials, useOperators } from '../../state/lists';
import { confirmDialog, toast, useUi } from '../../state/ui';
import { Status } from '../../ui/Card';

function UnitSelect({ value, onChange }: { value: string; onChange: (u: string) => void }) {
  const units = MATERIAL_UNITS.includes(value) || !value ? MATERIAL_UNITS : [...MATERIAL_UNITS, value];
  return (
    <select value={value || 't'} onChange={(e) => onChange(e.target.value)}>
      {units.map((u) => <option key={u} value={u}>{u}</option>)}
    </select>
  );
}

function ListEditor({ kind, items, save }: {
  kind: 'operator' | 'material';
  items: Material[];
  save: (next: Material[]) => Promise<unknown>;
}) {
  const units = kind === 'material';
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('t');
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editUnit, setEditUnit] = useState('t');

  const add = async () => {
    const ok = kind === 'material' ? await addMaterial(newName, newUnit) : await addOperator(newName);
    if (ok) setNewName('');
  };
  const saveEdit = async (i: number) => {
    const name = normName(editName);
    if (!name) { toast(`Type a ${kind} name`); return; }
    if (items.some((it, j) => j !== i && normKey(it.name) === normKey(name))) { toast(`${name} is already on the list`); return; }
    const old = items[i];
    const next = items.map((it, j) => (j === i ? { name, unit: units ? editUnit : '' } : it));
    await save(next);
    setEditing(null);
    toast(old.name === name ? `Updated ${name}` : `Renamed ${old.name} to ${name}`);
  };
  const remove = async (i: number) => {
    const item = items[i];
    const ok = await confirmDialog(`Remove "${item.name}" from the ${kind} list?\n\nRecords already logged keep this name.`, { ok: 'Remove', danger: true });
    if (!ok) return;
    await save(items.filter((_, j) => j !== i));
    toast(`Removed ${kind} ${item.name}`, { label: 'Undo', run: () => { void save(items); } });
  };

  return (
    <div className="list-editor">
      <div className="list-add">
        <input type="text" placeholder={`Add ${kind}`} autoComplete="off" value={newName}
          onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
        {units && <UnitSelect value={newUnit} onChange={setNewUnit} />}
        <button type="button" className="export-btn" onClick={() => void add()}>Add</button>
      </div>
      {items.length > 0 && (
        <div className="list-rows">
          {items.map((item, i) => i === editing ? (
            <div className="list-row editing" key={item.name}>
              <input type="text" autoFocus value={editName} onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void saveEdit(i); } else if (e.key === 'Escape') setEditing(null); }} />
              {units && <UnitSelect value={editUnit} onChange={setEditUnit} />}
              <button type="button" className="export-btn" onClick={() => void saveEdit(i)}>Save</button>
              <button type="button" className="export-btn" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          ) : (
            <div className="list-row" key={item.name}>
              <span className="list-name">{item.name}{units && <small> {item.unit}</small>}</span>
              <button type="button" className="export-btn" onClick={() => { setEditing(i); setEditName(item.name); setEditUnit(item.unit || 't'); }}>Edit</button>
              <button type="button" className="export-btn list-delete" onClick={() => void remove(i)}>Delete</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ListsPanel() {
  const open = useUi((s) => s.listsOpen);
  const operators = useOperators();
  const materials = useMaterials();
  const [opStatus, setOpStatus] = useState({ text: '', err: false });
  const [matStatus, setMatStatus] = useState({ text: '', err: false });
  if (!open) return null;
  const close = () => useUi.setState({ listsOpen: false });

  const importOps = async () => {
    const file = await pickFile(UPLOAD_ACCEPT);
    if (!file) return;
    try {
      const incoming = parseOperatorsCsv(await readUploadText(file));
      const have = new Set(operators.map(normKey));
      const fresh = incoming.filter((n) => !have.has(normKey(n)));
      const dupes = incoming.length - fresh.length;
      if (!fresh.length) throw new Error(`Every name in this CSV is already on the list (${dupes}).`);
      if (!(await confirmDialog(`Add ${plural(fresh.length, 'operator')} to the master list?${dupes ? `\n\n${dupes} already listed.` : ''}`, { ok: 'Add' }))) { setOpStatus({ text: 'Import cancelled.', err: false }); return; }
      const added = await addOperators(fresh);
      setOpStatus({ text: `Added ${plural(added, 'operator')}.${dupes ? ` Skipped ${dupes} already listed.` : ''}`, err: false });
    } catch (e) {
      setOpStatus({ text: (e as Error).message || 'Could not import that CSV.', err: true });
    }
  };
  const importMats = async () => {
    const file = await pickFile(UPLOAD_ACCEPT);
    if (!file) return;
    try {
      const incoming = parseMaterialsCsv(await readUploadText(file));
      const have = new Set(materials.map((m) => normKey(m.name)));
      const fresh = incoming.filter((m) => !have.has(normKey(m.name)));
      const dupes = incoming.length - fresh.length;
      if (!fresh.length) throw new Error(`Every name in this CSV is already on the list (${dupes}).`);
      if (!(await confirmDialog(`Add ${plural(fresh.length, 'material')} to the master list?${dupes ? `\n\n${dupes} already listed.` : ''}`, { ok: 'Add' }))) { setMatStatus({ text: 'Import cancelled.', err: false }); return; }
      const added = await addMaterials(fresh);
      setMatStatus({ text: `Added ${plural(added, 'material')}.${dupes ? ` Skipped ${dupes} already listed.` : ''}`, err: false });
    } catch (e) {
      setMatStatus({ text: (e as Error).message || 'Could not import that CSV.', err: true });
    }
  };

  return (
    <div className="site-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="site-panel lists-panel" role="dialog" aria-label="Operators and materials">
        <div className="card-title"><span className="ttl"><span className="chip" />Operators &amp; Materials</span></div>
        <div className="operator-master">
          <div className="site-setup-title">Operators</div>
          <p className="csv-hint" style={{ marginTop: 0 }}>Master list for every job. Add, rename or delete names below, upload or download a CSV, or add a name from the Operator field while logging.</p>
          <span className="export-row" style={{ marginBottom: 8 }}>
            <button type="button" className="export-btn" onClick={() => void importOps()}>Upload CSV / Excel</button>
            <button type="button" className="export-btn" onClick={() => void saveFile('operators.csv', withDisclaimer(toCsv([['Operator'], ...operators.map((n) => [n])])), 'text/csv')}>Download CSV</button>
          </span>
          <Status text={opStatus.text} error={opStatus.err} />
          <div className="csv-hint">{operators.length ? `${plural(operators.length, 'operator')} on the master list` : 'No operators yet — upload a CSV or add one while logging.'}</div>
          <ListEditor kind="operator" items={operators.map((name) => ({ name, unit: '' }))} save={(next) => setOperators(next.map((m) => m.name))} />
        </div>
        <div className="operator-master">
          <div className="site-setup-title">Materials</div>
          <p className="csv-hint" style={{ marginTop: 0 }}>Master list for every job. Each name has a usual unit that fills in when you pick it.</p>
          <span className="export-row" style={{ marginBottom: 8 }}>
            <button type="button" className="export-btn" onClick={() => void importMats()}>Upload CSV / Excel</button>
            <button type="button" className="export-btn" onClick={() => void saveFile('materials.csv', withDisclaimer(toCsv([['Material', 'Unit'], ...materials.map((m) => [m.name, m.unit])])), 'text/csv')}>Download CSV</button>
          </span>
          <Status text={matStatus.text} error={matStatus.err} />
          <div className="csv-hint">{materials.length ? `${plural(materials.length, 'material')} on the master list` : 'No materials yet — upload a CSV or add one while logging.'}</div>
          <ListEditor kind="material" items={materials} save={setMaterials} />
        </div>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={close}>Close</button>
      </div>
    </div>
  );
}
