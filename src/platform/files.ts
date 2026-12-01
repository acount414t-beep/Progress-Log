import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

interface DesktopBridge {
  isDesktop: true;
  saveFile(name: string, bytes: Uint8Array, filters: { name: string; extensions: string[] }[]): Promise<{ canceled: boolean; filePath?: string }>;
  showInFolder(path: string): Promise<void>;
  readColumnLog(): Promise<{ found: boolean; path?: string; text?: string; error?: string }>;
  chooseBackupFolder(): Promise<string | null>;
  writeAutoBackup(folder: string, name: string, bytes: Uint8Array): Promise<string>;
  toggleFullscreen(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  onFullscreen(cb: (on: boolean) => void): void;
}

/** Java bridge in the hand-built Android app (android-shell/). Every call returns JSON {ok, v | msg}. */
interface AndroidBridge {
  version(): string;
  fileBegin(name: string): string;
  fileAppend(token: string, base64: string): string;
  fileFinish(token: string, mime: string, share: boolean): string;
  // automatic backups (1.0.9+)
  backupFolderPick?(): string;
  backupFolderCheck?(uri: string): string;
  backupFolderRelease?(uri: string): string;
  backupWriteStart?(token: string, uri: string, name: string, keep: number): string;
  backupWriteStatus?(job: string): string;
}

declare global {
  interface Window {
    progressLogsDesktop?: DesktopBridge; AndroidBridge?: AndroidBridge;
    __plFolderPicked?: (r: { uri: string; label: string } | { error: string } | null) => void;
  }
}

const androidBridge = (): AndroidBridge | null => (typeof window !== 'undefined' && window.AndroidBridge) || null;

function bridgeCall<T>(raw: string): T {
  const r = JSON.parse(raw) as { ok: boolean; v?: T; msg?: string };
  if (!r.ok) throw new Error(r.msg || 'Android error');
  return r.v as T;
}

/* ---------- Android: automatic backups to a picked folder ---------- */
export const androidBackups = () => { const b = androidBridge(); return b && b.backupFolderPick ? b : null; };

/** Opens Android's folder picker. Resolves with the folder, or null if cancelled. */
export function androidPickBackupFolder(): Promise<{ uri: string; label: string } | null> {
  const b = androidBackups();
  if (!b) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    window.__plFolderPicked = (r) => {
      window.__plFolderPicked = undefined;
      if (r && 'error' in r) reject(new Error(r.error)); else resolve(r);
    };
    bridgeCall(b.backupFolderPick!());
  });
}

/** The folder's current label, or throws if it can't be reached. */
export const androidCheckBackupFolder = (uri: string) => bridgeCall<string>(androidBackups()!.backupFolderCheck!(uri));
export const androidReleaseBackupFolder = (uri: string) => { try { bridgeCall(androidBackups()!.backupFolderRelease!(uri)); } catch { /* ignore */ } };

/** Stages the zip, then copies it into the folder on a worker thread (keeps the newest `keep`). */
export async function androidWriteBackup(uri: string, name: string, bytes: Uint8Array, keep: number): Promise<string> {
  const b = androidBackups()!;
  const token = bridgeCall<string>(b.fileBegin(name));
  const CHUNK = 3 * 1024 * 1024;
  for (let off = 0; off < bytes.length; off += CHUNK) {
    bridgeCall(b.fileAppend(token, bytesToBase64(bytes.subarray(off, Math.min(bytes.length, off + CHUNK)))));
    await new Promise((r) => setTimeout(r, 0));
  }
  const job = bridgeCall<string>(b.backupWriteStart!(token, uri, name, keep));
  for (;;) {
    await new Promise((r) => setTimeout(r, 400));
    const st = JSON.parse(bridgeCall<string>(b.backupWriteStatus!(job))) as { state: string; msg?: string; where?: string };
    if (st.state === 'done') return st.where || '';
    if (st.state !== 'running') throw new Error(st.msg || 'Could not write to the backup folder.');
  }
}

export const desktop = (): DesktopBridge | null => (typeof window !== 'undefined' && window.progressLogsDesktop) || null;
export const isAndroid = () => !!androidBridge() || Capacitor.getPlatform() === 'android';
export const isNative = () => !!androidBridge() || Capacitor.isNativePlatform();

export type SaveResult = { saved: boolean; where?: string };

function filtersFor(name: string) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const labels: Record<string, string> = { csv: 'CSV', pdf: 'PDF', xlsx: 'Excel', zip: 'ZIP', json: 'JSON' };
  return labels[ext] ? [{ name: labels[ext], extensions: [ext] }] : [{ name: 'All files', extensions: ['*'] }];
}

async function toBytes(data: Blob | Uint8Array | ArrayBuffer | string): Promise<Uint8Array> {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(await data.arrayBuffer());
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(binary);
}

/** Write to the phone in 3 MB pieces (a multiple of 3 so each piece is valid base64 on its own). */
async function writeNativeChunked(path: string, bytes: Uint8Array, directory: Directory) {
  const CHUNK = 3 * 1024 * 1024;
  for (let off = 0; off < bytes.length || off === 0; off += CHUNK) {
    const data = bytesToBase64(bytes.subarray(off, Math.min(bytes.length, off + CHUNK)));
    if (off === 0) await Filesystem.writeFile({ path, data, directory, recursive: true });
    else await Filesystem.appendFile({ path, data, directory });
    if (bytes.length === 0) break;
  }
  return (await Filesystem.getUri({ path, directory })).uri;
}

export async function saveFile(filename: string, data: Blob | Uint8Array | ArrayBuffer | string, mime: string): Promise<SaveResult> {
  const d = desktop();
  if (d) {
    const res = await d.saveFile(filename, await toBytes(data), filtersFor(filename));
    return res.canceled ? { saved: false } : { saved: true, where: res.filePath };
  }
  const ab = androidBridge();
  if (ab) {
    const bytes = await toBytes(data);
    const token = bridgeCall<string>(ab.fileBegin(filename));
    const CHUNK = 3 * 1024 * 1024; // multiple of 3, so every piece is valid base64 on its own
    for (let off = 0; off < bytes.length; off += CHUNK) {
      bridgeCall(ab.fileAppend(token, bytesToBase64(bytes.subarray(off, Math.min(bytes.length, off + CHUNK)))));
      await new Promise((r) => setTimeout(r, 0)); // let the screen update between pieces
    }
    const where = bridgeCall<string>(ab.fileFinish(token, mime, true));
    return { saved: true, where };
  }
  if (isNative()) {
    const bytes = await toBytes(data);
    let uri: string;
    try {
      uri = await writeNativeChunked(`Progress Logs/${filename}`, bytes, Directory.Documents);
    } catch {
      uri = await writeNativeChunked(filename, bytes, Directory.Cache);
    }
    try {
      await Share.share({ title: filename, url: uri, dialogTitle: `Save or share ${filename}` });
    } catch {
      /* share sheet dismissed — the file is still saved */
    }
    return { saved: true, where: uri };
  }
  const blob = data instanceof Blob ? data : new Blob([await toBytes(data) as BlobPart], { type: mime });
  // Phones/tablets in a browser (the PWA on iPhone/iPad): the share sheet has "Save to Files", Mail, Drive…
  // A plain download is unreliable in an iOS Home-Screen app.
  if (await shareFile(blob, filename, mime)) return { saved: true };
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { saved: true };
}

/** Opens a file picker and resolves with the chosen file (or null). */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let done = false;
    input.addEventListener('change', () => {
      done = true;
      resolve(input.files && input.files[0] ? input.files[0] : null);
      input.remove();
    });
    // Some WebViews never fire change on cancel; resolve null when focus returns with nothing picked.
    window.addEventListener('focus', () => setTimeout(() => { if (!done) { resolve(null); input.remove(); } }, 800), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

export const CSV_ACCEPT = '.csv,text/csv,text/comma-separated-values,application/csv,application/vnd.ms-excel,text/plain';
/** Uploads that also take an Excel file (e.g. a filled-in template). */
export const UPLOAD_ACCEPT = CSV_ACCEPT + ',.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Web Share with a file, on touch devices. Returns false when not available (falls back to a download). */
async function shareFile(blob: Blob, filename: string, mime: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.canShare || !window.matchMedia?.('(pointer: coarse)').matches) return false;
  const file = new File([blob], filename, { type: mime || blob.type || 'application/octet-stream' });
  if (!navigator.canShare({ files: [file] })) return false;
  const go = () => navigator.share({ files: [file], title: filename });
  try {
    await go();
    return true;
  } catch (e) {
    const name = (e as Error).name;
    if (name === 'AbortError') return true; // closed the share sheet
    if (name !== 'NotAllowedError') return false;
    // Making the file took too long for Safari's "user tapped" window: ask for one more tap.
    const { confirmDialog } = await import('../state/ui');
    if (!(await confirmDialog(`${filename} is ready.`, { title: 'Export ready', ok: 'Save / Share', cancel: 'Cancel' }))) return true;
    try { await go(); } catch (e2) { if ((e2 as Error).name !== 'AbortError') return false; }
    return true;
  }
}
