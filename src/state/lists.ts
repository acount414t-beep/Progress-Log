import { addMaterials, addOperators, getMaterials, getOperators } from '../db/repo';
import type { Material } from '../db/types';
import { normKey, normName } from '../lib/ids';
import { useMeta } from './session';
import { toast } from './ui';

export const useOperators = () => useMeta('operators', [] as string[]);
export const useMaterials = () => useMeta('materials', [] as Material[]);

export async function addOperator(name: string, silent = false) {
  const n = normName(name);
  if (!n) { if (!silent) toast('Type an operator name first'); return false; }
  if ((await getOperators()).some((o) => normKey(o) === normKey(n))) {
    if (!silent) toast(`${n} is already on the list`);
    return true;
  }
  await addOperators([n]);
  if (!silent) toast('Added operator ' + n);
  return true;
}

export async function addMaterial(name: string, unit: string, silent = false) {
  const n = normName(name);
  if (!n) { if (!silent) toast('Type a material name first'); return false; }
  const existing = (await getMaterials()).find((m) => normKey(m.name) === normKey(n));
  if (existing) { if (!silent) toast(`${existing.name} is already on the list`); return true; }
  await addMaterials([{ name: n, unit: unit || 't' }]);
  if (!silent) toast('Added material ' + n);
  return true;
}
