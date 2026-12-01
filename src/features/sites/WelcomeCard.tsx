import { useLiveQuery } from 'dexie-react-hooks';
import { db, setMeta } from '../../db/db';
import { deleteSiteEverything } from '../../db/repo';
import type { Site } from '../../db/types';
import { desktop, pickFile } from '../../platform/files';
import { useMeta } from '../../state/session';
import { toast } from '../../state/ui';
import { Card } from '../../ui/Card';
import { addJobFromFile, importColumnLogFromComputer, restoreFromFile } from '../backup/actions';
import { switchSite } from './SitesPanel';

/** First-run card on an empty device: bring jobs across from Column Log or a backup. */
export function WelcomeCard({ sites }: { sites: Site[] }) {
  const dismissed = useMeta('welcomeDismissed', false);
  const empty = useLiveQuery(async () => (await db.columns.count()) + (await db.notes.count()) + (await db.trucks.count()) === 0, []);
  if (dismissed || !empty || sites.length > 1) return null;

  const run = async (fn: () => Promise<string | null>) => {
    try {
      const placeholder = sites.length === 1 ? sites[0] : null;
      const id = await fn();
      if (id) {
        await switchSite(id);
        await setMeta('welcomeDismissed', true);
        // The empty starter site is no longer needed once a real job is here.
        if (placeholder && placeholder.id !== id && (await db.sites.get(placeholder.id))) {
          const used = (await db.columns.where('siteId').equals(placeholder.id).count()) + (await db.notes.where('siteId').equals(placeholder.id).count()) + (await db.trucks.where('siteId').equals(placeholder.id).count());
          if (!used) await deleteSiteEverything(placeholder.id);
        }
      }
    } catch (e) {
      toast((e as Error).message || 'That did not work.');
    }
  };
  return (
    <Card title="Welcome to Progress Logs" className="welcome-card">
      <p className="csv-hint" style={{ marginTop: 0 }}>
        Coming from Column Log? Bring your jobs across first. In Column Log, use Sites › Backup all jobs, then choose that file here.
        Photos, water cuts, the map, groups and timers all come with it.
      </p>
      <div className="welcome-actions">
        {desktop() && <button type="button" className="btn btn-save btn-sm" onClick={() => void run(() => importColumnLogFromComputer(sites))}>Import from Column Log on this computer</button>}
        <button type="button" className={`btn btn-sm ${desktop() ? 'btn-ghost' : 'btn-save'}`} onClick={() => void run(async () => {
          const f = await pickFile('.zip,.json,application/zip,application/json');
          if (!f) return null;
          return /\.zip$/i.test(f.name) ? restoreFromFile(f, sites) : addJobFromFile(f, sites);
        })}>Choose a backup file</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setMeta('welcomeDismissed', true)}>Start a new job instead</button>
      </div>
    </Card>
  );
}
