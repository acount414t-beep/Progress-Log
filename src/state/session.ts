import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { MetaMap, Site } from '../db/types';

/** Values from the meta table, kept live. */
export function useMeta<K extends keyof MetaMap>(key: K, fallback: MetaMap[K]): MetaMap[K] {
  const row = useLiveQuery(() => db.meta.get(key), [key]);
  return row ? (row.value as MetaMap[K]) : fallback;
}

export function useSites(): Site[] | undefined {
  return useLiveQuery(() => db.sites.toArray().then((list) => list.sort((a, b) => a.createdAt.localeCompare(b.createdAt))), []);
}

export const nounOf = (site: Site | null | undefined) => (site?.itemNoun || 'Column').trim() || 'Column';
export const nounPlural = (noun: string) => (/(s|x|ch|sh)$/i.test(noun) ? noun + 'es' : noun + 's');
