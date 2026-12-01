import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getMeta, setMeta } from '../../db/db';
import { localDay, todayDay } from '../../lib/format';
import { androidBackups, androidCheckBackupFolder, androidWriteBackup, desktop } from '../../platform/files';
import { useMeta } from '../../state/session';
import { toast } from '../../state/ui';
import { Card } from '../../ui/Card';
import { backupAll } from './actions';
import { bundleToZip, collectBundle } from './backup';

export const DEFAULT_REMINDER_DAYS = 7;
const DAY_MS = 24 * 3600 * 1000;

export function daysSince(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.floor((now - t) / DAY_MS) : null;
}

/** Whether the reminder should show (pure, for tests). */
export function reminderDue(opts: { days: number; lastBackupAt: string | null; snoozeUntil: number; hasData: boolean; now?: number }) {
  const now = opts.now ?? Date.now();
  if (!opts.days || !opts.hasData || now < (opts.snoozeUntil || 0)) return false;
  const since = daysSince(opts.lastBackupAt, now);
  return since === null || since >= opts.days;
}

/** Banner at the top of the app when a full backup is overdue. */
export function BackupReminder() {
  const days = useMeta('backupReminderDays', DEFAULT_REMINDER_DAYS);
  const last = useMeta('lastBackupAt', null);
  const snooze = useMeta('backupReminderSnoozeUntil', 0);
  const auto = useMeta('autoBackupFolder', '');
  const hasData = useLiveQuery(async () => (await db.columns.count()) + (await db.notes.count()) + (await db.trucks.count()) > 0, []);
  if (!hasData || !reminderDue({ days, lastBackupAt: last, snoozeUntil: snooze, hasData: !!hasData })) return null;
  const since = daysSince(last);
  return (
    <Card title="Time for a backup" className="backup-reminder">
      <p className="csv-hint" style={{ marginTop: 0 }}>
        {since === null ? 'There is no full backup of this device yet.' : `The last full backup was ${since} day${since === 1 ? '' : 's'} ago.`}
        {' '}A backup is one .zip with every job and every photo — keep it off this device (email, cloud drive, USB).
        {auto ? ' Automatic backups are on but have not run recently — check the backup folder is still available.' : ''}
      </p>
      <div className="welcome-actions">
        <button type="button" className="btn btn-save btn-sm" onClick={() => void backupAll().catch((e) => toast((e as Error).message))}>Back up all jobs now</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setMeta('backupReminderSnoozeUntil', Date.now() + DAY_MS)}>Remind me tomorrow</button>
      </div>
    </Card>
  );
}

let running = false;
const KEEP = 10;
const LEAVE_GAP_MS = 2 * 3600 * 1000; // a "leaving the app" backup at most every 2 hours
const CHANGE_KEY = 'pl:lastDataChangeAt';

/** Remember when anything was last saved, so a backup on leaving only runs if there's something new. */
let hooked = false;
function trackChanges() {
  if (hooked) return;
  hooked = true;
  const mark = () => { try { localStorage.setItem(CHANGE_KEY, String(Date.now())); } catch { /* storage off */ } };
  for (const t of [db.sites, db.columns, db.trucks, db.notes, db.photos, db.siteState]) {
    t.hook('creating', mark);
    t.hook('updating', mark);
    t.hook('deleting', mark);
  }
}
const lastChangeAt = () => { try { return Number(localStorage.getItem(CHANGE_KEY)) || 0; } catch { return 0; } };

/** Automatic backups are possible on this device (Windows app, or the Android app 1.0.9+). */
export const autoBackupSupported = () => !!desktop() || !!androidBackups();

/**
 * Write a backup of every job to the chosen folder (Windows: a folder path; Android: a folder picked
 * with the system picker). 'daily' = first time each day; 'leave' = leaving the app with new work
 * since the last backup; 'now' = the user asked.
 */
export async function runAutoBackupIfDue(reason: 'daily' | 'leave' | 'now' = 'daily') {
  const d = desktop(), a = androidBackups();
  if ((!d && !a) || running) return;
  const folder = await getMeta('autoBackupFolder');
  if (!folder) return;
  const last = await getMeta('lastAutoBackupAt');
  const lastMs = last ? new Date(last).getTime() : 0;
  if (reason === 'daily' && last && localDay(last) === todayDay()) return;
  if (reason === 'leave' && (lastChangeAt() <= lastMs || Date.now() - lastMs < LEAVE_GAP_MS)) return;
  running = true;
  try {
    if (reason !== 'now' && (await db.columns.count()) + (await db.notes.count()) + (await db.trucks.count()) === 0) return;
    if (a) androidCheckBackupFolder(folder); // fail fast (before zipping) if the drive/app isn't there
    const zip = await bundleToZip(await collectBundle(null));
    const stamp = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const name = `progress-logs-auto-${todayDay()}-${p2(stamp.getHours())}${p2(stamp.getMinutes())}${p2(stamp.getSeconds())}.zip`;
    if (d) await d.writeAutoBackup(folder, name, zip);
    else {
      const where = await androidWriteBackup(folder, name, zip, KEEP);
      if (where) await setMeta('autoBackupLabel', where);
    }
    const now = new Date().toISOString();
    await setMeta('lastAutoBackupAt', now);
    await setMeta('lastBackupAt', now);
    await setMeta('autoBackupError', null);
    if (reason !== 'leave') toast('Automatic backup saved');
  } catch (e) {
    console.error('auto backup failed', e);
    const msg = (e as Error).message || 'The backup folder could not be reached.';
    await setMeta('autoBackupError', { msg, at: new Date().toISOString() });
    if (reason !== 'leave') toast('Automatic backup failed — it will try again. See Backup in the Sites panel.');
  } finally {
    running = false;
  }
}

/** Checks on start-up, every hour while open, and (Android) when the app is opened again or left. */
export function useAutoBackup() {
  useEffect(() => {
    if (!autoBackupSupported()) return;
    trackChanges();
    const first = setTimeout(() => void runAutoBackupIfDue('daily'), 8000);
    const hourly = setInterval(() => void runAutoBackupIfDue('daily'), 3600 * 1000);
    const onShow = () => void runAutoBackupIfDue('daily');
    const onHide = () => void runAutoBackupIfDue('leave');
    const onVis = () => (document.visibilityState === 'hidden' ? onHide() : onShow());
    window.addEventListener('pl-app-visible', onShow);
    window.addEventListener('pl-app-hidden', onHide);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearTimeout(first); clearInterval(hourly);
      window.removeEventListener('pl-app-visible', onShow);
      window.removeEventListener('pl-app-hidden', onHide);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
}
