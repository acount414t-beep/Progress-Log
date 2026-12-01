import { useEffect, useState } from 'react';
import { db, getMeta, requestPersistentStorage, setMeta } from './db/db';
import { makeSite, putSite } from './db/repo';
import { desktop } from './platform/files';
import { useMeta, useSites } from './state/session';
import { SiteDataProvider } from './state/siteData';
import { goTab, openSites, useUi, type Tab } from './state/ui';
import { Overlays } from './ui/Overlays';
import { SitesPanel } from './features/sites/SitesPanel';
import { ListsPanel } from './features/lists/ListsPanel';
import { ProductionView } from './features/production/ProductionView';
import { TrucksView } from './features/trucks/TrucksView';
import { NotesView } from './features/notes/NotesView';
import { MapView, SideMap } from './features/map/MapView';
import { useWide } from './ui/useWide';
import { ElevationsView } from './features/elevations/ElevationsView';
import { DashboardView } from './features/dashboard/DashboardView';
import { ExportDialog } from './exports/ExportDialog';
import { WelcomeCard } from './features/sites/WelcomeCard';
import { InstallHint, UpdateBanner } from './platform/pwa';
import { BackupReminder, useAutoBackup } from './features/backup/reminder';

const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'notes', label: 'Notes' },
  { id: 'columns', label: 'Production' },
  { id: 'map', label: 'Map' },
  { id: 'trucks', label: 'Trucks' },
  { id: 'elevations', label: 'Elevations' },
];

function FullscreenButton() {
  const d = desktop();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!d) return;
    d.onFullscreen(setOn);
    d.isFullscreen().then(setOn).catch(() => {});
  }, [d]);
  if (!d) return null;
  return <button type="button" className="fullscreen-btn" onClick={() => void d.toggleFullscreen().then(setOn)}>{on ? 'Exit full screen' : 'Full screen'}</button>;
}

/** Makes sure there is always a site and a valid active site. */
async function ensureSite() {
  await requestPersistentStorage();
  const sites = await db.sites.toArray();
  let active = await getMeta('activeSiteId');
  if (!sites.length) {
    const s = makeSite('Site 1');
    await putSite(s);
    await setMeta('activeSiteId', s.id);
    return;
  }
  if (!active || !sites.some((s) => s.id === active)) {
    active = sites.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0].id;
    await setMeta('activeSiteId', active);
  }
}

export function App() {
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState('');
  const sites = useSites();
  const activeSiteId = useMeta('activeSiteId', null);
  const compact = useMeta('compactView', false);
  const tab = useUi((s) => s.tab);
  useAutoBackup();
  const wide = useWide();
  useEffect(() => { document.body.classList.toggle('wide-layout', wide); }, [wide]);

  useEffect(() => {
    ensureSite().then(() => setBooted(true)).catch((e) => setBootError(String(e?.message || e)));
  }, []);
  useEffect(() => {
    // A site deleted elsewhere (or a restore) can leave the active id stale.
    if (booted && sites && activeSiteId && !sites.some((s) => s.id === activeSiteId)) void ensureSite();
  }, [booted, sites, activeSiteId]);
  useEffect(() => { document.body.classList.toggle('compact-view', !!compact); }, [compact]);

  if (bootError) {
    return <div className="wrap"><div className="card"><div className="card-title"><span className="ttl"><span className="chip" />Storage problem</span></div>
      <p className="csv-hint">Progress Logs could not open its storage on this device: {bootError}</p></div></div>;
  }
  const site = sites && activeSiteId ? sites.find((s) => s.id === activeSiteId) : undefined;
  const dateText = new Date().toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

  const ready = !!(site && booted);
  const left = (
    <div className="app-left">
      <header>
        <div className="brand">
          <span className="eyebrow">Site Record</span>
          <h1>Progress Logs</h1>
        </div>
        <div className="header-tools">
          <FullscreenButton />
          <div className="date-badge">{dateText}</div>
        </div>
      </header>

      <div className="site-bar">
        <button type="button" className="site-switch" onClick={() => openSites()}>
          <span className="site-switch-label">Active site</span>
          <span className="site-switch-name">{site ? site.name : '—'}</span>
        </button>
        <button type="button" className="site-menu-btn" aria-label="Operators and materials" onClick={() => useUi.setState({ listsOpen: true })}>
          <i /><i /><i />
        </button>
      </div>

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <div key={t.id} role="tab" aria-selected={tab === t.id} className={`tab${tab === t.id ? ' active' : ''}`} onClick={() => goTab(t.id)}>{t.label}</div>
        ))}
      </div>

      <div className="wrap">
        {ready && (
          <>
            <InstallHint />
            <WelcomeCard sites={sites || []} />
            <BackupReminder />
            <div className={`view${tab === 'dashboard' ? ' active' : ''}`}>{tab === 'dashboard' && <DashboardView />}</div>
            <div className={`view${tab === 'notes' ? ' active' : ''}`}>{tab === 'notes' && <NotesView />}</div>
            <div className={`view${tab === 'columns' ? ' active' : ''}`}><ProductionView active={tab === 'columns'} /></div>
            <div className={`view${tab === 'map' ? ' active' : ''}`}><MapView active={tab === 'map'} wide={wide} /></div>
            <div className={`view${tab === 'trucks' ? ' active' : ''}`}><TrucksView /></div>
            <div className={`view${tab === 'elevations' ? ' active' : ''}`}>{tab === 'elevations' && <ElevationsView />}</div>
            <ExportDialog />
          </>
        )}
        <UpdateBanner />
        <div className="sync-note">Saved on this device only, per site. GPS map tiles need internet; everything else works offline.</div>
      </div>
    </div>
  );
  const layout = <div className={wide ? 'app-columns' : ''}>{left}{wide && ready && <SideMap />}</div>;

  return (
    <>
      {ready ? <SiteDataProvider key={site!.id} siteId={site!.id}>{layout}</SiteDataProvider> : layout}

      {sites && activeSiteId && <SitesPanel sites={sites} activeSiteId={activeSiteId} />}
      <ListsPanel />
      <Overlays />
    </>
  );
}
