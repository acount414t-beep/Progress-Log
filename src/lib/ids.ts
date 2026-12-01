export function newId(prefix: string) {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

export const nowIso = () => new Date().toISOString();

/** Case- and space-insensitive key for IDs and names. */
export function normKey(value: unknown) {
  return String(value ?? '').trim().toLowerCase();
}

/** Trim and collapse inner spaces. */
export function normName(value: unknown) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}
