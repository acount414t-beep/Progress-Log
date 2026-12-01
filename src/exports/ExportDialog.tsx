import { useEffect, useState } from 'react';
import { todayDay } from '../lib/format';
import { useSiteData } from '../state/siteData';
import { useUi } from '../state/ui';
import { columnsCsv, cutsCsv, notesCsv, trucksCsv } from './csvExports';
import { columnsPdf, cutsPdf, dashboardPdf, mapPdf, notesPdf, pointListPdf, trucksPdf, type Paper } from './pdfExports';
import { importNotesCsv } from '../features/notes/importNotes';
import { dailyReportPdf } from './dailyReport';
import { exportTrucksExcel } from './excel';
import { importTrucksFile } from '../features/trucks/importTrucks';
import { orderActive, resolvedView, useMapUi } from '../features/map/mapState';
import { useSnapshot } from '../features/dashboard/DashboardView';

/** Range picker (all records or one day) and paper size, then runs the export. */
export function ExportDialog() {
  const req = useUi((s) => s.exportRequest);
  const data = useSiteData();
  const snap = useSnapshot();
  const [range, setRange] = useState<'all' | 'day'>('all');
  const [day, setDay] = useState(todayDay());
  const [paper, setPaper] = useState<Paper>('legal');
  useEffect(() => { if (req) { setRange(req.type === 'daily' ? 'day' : 'all'); setDay(todayDay()); } }, [req]);
  if (!req) return null;
  const close = () => useUi.setState({ exportRequest: null });
  const importing = req.format === 'import';
  const daily = req.type === 'daily';
  const showRange = req.type !== 'dashboard' && !daily;
  const showPaper = req.format === 'pdf' && (req.type === 'map' || req.type === 'dashboard');

  const go = async () => {
    const selected = range === 'day' ? day : null;
    if (range === 'day' && !day) return;
    close();
    const ui = useMapUi.getState();
    try {
      switch (`${req.type}:${req.format}`) {
        case 'columns:csv': return await columnsCsv(data, selected);
        case 'columns:pdf': return await columnsPdf(data, selected);
        case 'trucks:csv': return await trucksCsv(data, selected);
        case 'trucks:pdf': return await trucksPdf(data, selected);
        case 'trucks:xlsx': return await exportTrucksExcel(data, selected);
        case 'trucks:import': return await importTrucksFile(data.siteId, data.site?.name || 'this site', data.trucks, selected);
        case 'cuts:csv': return await cutsCsv(data, selected);
        case 'cuts:pdf': return await cutsPdf(data, selected);
        case 'notes:csv': return await notesCsv(data, selected);
        case 'notes:pdf': return await notesPdf(data, selected);
        case 'notes:import': return await importNotesCsv(data.siteId, data.site?.name || 'this site', data.notes, selected);
        case 'map:pdf': return await mapPdf(data, selected, paper, resolvedView(ui), orderActive(ui), ui.highlightDays);
        case 'maplist:pdf': return await pointListPdf(data, selected);
        case 'dashboard:pdf': return await dashboardPdf(data, snap, paper);
        case 'daily:pdf': return await dailyReportPdf(data, day);
      }
    } catch (e) {
      console.error('export failed', e);
      useUi.setState({ busy: null });
      const { toast } = await import('../state/ui');
      toast('Could not create that file');
    }
  };

  return (
    <div className="site-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="site-panel" role="dialog" aria-label="Export records">
        <div className="card-title"><span className="ttl"><span className="chip" />{importing ? (req.type === 'trucks' ? 'Upload Trucks' : 'Import Notes') : daily ? 'Daily Report' : req.type === 'dashboard' ? 'Export Dashboard' : 'Export Records'}</span></div>
        {showRange && (
          <div className="field">
            <label>{importing ? 'Rows to import' : 'Records to include'}</label>
            <select value={range} onChange={(e) => setRange(e.target.value as 'all' | 'day')}>
              <option value="all">All records</option>
              <option value="day">Specific day</option>
            </select>
          </div>
        )}
        {daily && (
          <>
            <p className="csv-hint" style={{ marginTop: 0 }}>One PDF for a day: progress, weather, everything installed, water cuts, trucks, fuel and material, tests, notes, that day's map and photos.</p>
            <div className="field"><label>Day</label><input type="date" max={todayDay()} value={day} onChange={(e) => setDay(e.target.value)} /></div>
          </>
        )}
        {showRange && range === 'day' && (
          <div className="field"><label>Select day</label><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>
        )}
        {showPaper && (
          <div className="field">
            <label>Map paper size</label>
            <select value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
              <option value="letter">Letter (8.5 × 11)</option>
              <option value="legal">Legal (8.5 × 14)</option>
              <option value="tabloid">Tabloid (11 × 17)</option>
              <option value="archd">Arch D (24 × 36)</option>
            </select>
          </div>
        )}
        <button type="button" className="btn btn-save" onClick={() => void go()}>{importing ? 'Choose CSV or Excel file' : 'Export'}</button>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
