import { useEffect, useRef, useState } from 'react';
import { normKey, normName } from '../lib/ids';
import { toast } from '../state/ui';

export interface ComboItem { name: string; unit?: string }

/**
 * Text input with a pick-list (operators, materials). Typing filters the
 * list; "Add …" puts a new name on the master list.
 */
export function Combo({ value, onChange, items, onAdd, onPick, placeholder, noun, id }: {
  value: string;
  onChange: (v: string) => void;
  items: ComboItem[];
  onAdd: (name: string) => Promise<boolean>;
  onPick?: (item: ComboItem) => void;
  placeholder?: string;
  noun: string;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent | TouchEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('touchstart', onDoc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('touchstart', onDoc); };
  }, [open]);

  const typed = normName(value);
  const q = normKey(typed);
  const matches = q ? items.filter((i) => normKey(i.name).includes(q)) : items;
  const exact = !!q && items.some((i) => normKey(i.name) === q);

  return (
    <div className="operator-combo" ref={wrap}>
      <input
        ref={input}
        id={id}
        type="text"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onFocus={() => setOpen(true)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
      />
      <button type="button" className="operator-toggle" aria-label={`Show ${noun}s`}
        onClick={() => { if (open) setOpen(false); else { input.current?.focus(); setOpen(true); } }}>▾</button>
      {open && (
        <div className="operator-menu" onMouseDown={(e) => e.preventDefault()}>
          {matches.length
            ? matches.map((m) => (
              <button key={m.name} type="button" className="operator-opt" onClick={() => {
                onChange(m.name);
                onPick?.(m);
                setOpen(false);
              }}>
                {m.name}{m.unit && <small> {m.unit}</small>}
              </button>
            ))
            : <div className="operator-empty">No matching {noun}s</div>}
          <button type="button" className="operator-opt add" onClick={async () => {
            if (!typed) { toast(`Type ${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun} name first`); input.current?.focus(); return; }
            if (await onAdd(typed)) { onChange(typed); setOpen(false); }
          }}>{typed && !exact ? `Add “${typed}”` : `+ Add ${noun}`}</button>
        </div>
      )}
    </div>
  );
}
