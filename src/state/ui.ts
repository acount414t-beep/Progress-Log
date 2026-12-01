import { create } from 'zustand';

export type Tab = 'dashboard' | 'notes' | 'columns' | 'map' | 'trucks' | 'elevations';

interface ToastState { id: number; msg: string; action?: { label: string; run: () => void } }

export interface DialogOption { label: string; detail?: string }
export type Dialog =
  | { kind: 'confirm'; title?: string; message: string; ok: string; cancel: string; danger?: boolean; resolve: (v: boolean) => void }
  | { kind: 'alert'; title?: string; message: string; resolve: (v: true) => void }
  | { kind: 'choose'; title: string; message?: string; options: DialogOption[]; resolve: (v: number | null) => void };

export type ExportRequest = { type: 'columns' | 'trucks' | 'cuts' | 'map' | 'maplist' | 'dashboard' | 'notes' | 'daily'; format: 'csv' | 'pdf' | 'xlsx' | 'import' };

interface UiState {
  tab: Tab;
  setTab: (t: Tab) => void;
  toast: ToastState | null;
  dialogs: Dialog[];
  sitesOpen: boolean;
  setupSiteId: string | null;
  listsOpen: boolean;
  exportRequest: ExportRequest | null;
  busy: string | null;
  /** Set when the map asks Production to load an ID into a form. */
  loadIntoProduction: { itemId: string; formKey: string; nonce: number } | null;
}

export const useUi = create<UiState>((set) => ({
  tab: 'columns',
  setTab: (tab) => set({ tab }),
  toast: null,
  dialogs: [],
  sitesOpen: false,
  setupSiteId: null,
  listsOpen: false,
  exportRequest: null,
  busy: null,
  loadIntoProduction: null,
}));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
let toastSeq = 0;

/** Short message at the bottom. With an action (e.g. Undo) it stays a little longer. */
export function toast(msg: string, action?: { label: string; run: () => void }) {
  clearTimeout(toastTimer);
  const id = ++toastSeq;
  useUi.setState({ toast: { id, msg, action } });
  toastTimer = setTimeout(() => {
    if (useUi.getState().toast?.id === id) useUi.setState({ toast: null });
  }, action ? 6000 : 2200);
}
export function dismissToast() {
  useUi.setState({ toast: null });
}

function push(d: Dialog) {
  useUi.setState((s) => ({ dialogs: [...s.dialogs, d] }));
}
export function closeDialog(d: Dialog) {
  useUi.setState((s) => ({ dialogs: s.dialogs.filter((x) => x !== d) }));
}

export function confirmDialog(message: string, opts: { title?: string; ok?: string; cancel?: string; danger?: boolean } = {}) {
  return new Promise<boolean>((resolve) =>
    push({ kind: 'confirm', message, title: opts.title, ok: opts.ok || 'OK', cancel: opts.cancel || 'Cancel', danger: opts.danger, resolve }));
}
export function alertDialog(message: string, title?: string) {
  return new Promise<true>((resolve) => push({ kind: 'alert', message, title, resolve }));
}
export function chooseDialog(title: string, options: DialogOption[], message?: string) {
  return new Promise<number | null>((resolve) => push({ kind: 'choose', title, message, options, resolve }));
}

/** Show a "working…" overlay while a long task runs. */
export async function withBusy<T>(label: string, fn: () => Promise<T>): Promise<T> {
  useUi.setState({ busy: label });
  // Let the overlay paint before heavy work starts.
  await new Promise((r) => setTimeout(r, 30));
  try {
    return await fn();
  } finally {
    useUi.setState({ busy: null });
  }
}

export function openSites(setupSiteId: string | null = null) {
  useUi.setState({ sitesOpen: true, setupSiteId });
}
export function requestExport(r: ExportRequest) {
  useUi.setState({ exportRequest: r });
}
export function goTab(tab: Tab) {
  useUi.setState({ tab });
  window.scrollTo({ top: 0 });
}
