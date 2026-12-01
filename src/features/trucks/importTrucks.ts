import { create } from 'zustand';
import { db } from '../../db/db';
import type { TruckRecord } from '../../db/types';
import { planTruckImport } from '../../domain/csvImports';
import { truckDay } from '../../domain/trucks';
import { plural } from '../../lib/format';
import { newId } from '../../lib/ids';
import { dropExampleRows, readTableFile } from '../../lib/sheetFile';
import { UPLOAD_ACCEPT, pickFile } from '../../platform/files';
import { confirmDialog, toast } from '../../state/ui';

const useStatus = create<{ text: string; err: boolean }>(() => ({ text: '', err: false }));
export const useTruckImportStatus = () => useStatus();

export async function importTrucksFile(siteId: string, siteName: string, existing: TruckRecord[], onlyDay: string | null) {
  const file = await pickFile(UPLOAD_ACCEPT);
  if (!file) return;
  useStatus.setState({ text: `Reading ${file.name}...`, err: false });
  try {
    const plan = planTruckImport(dropExampleRows(await readTableFile(file)), existing);
    const list = onlyDay ? plan.trucks.filter((t) => truckDay(t as TruckRecord) === onlyDay) : plan.trucks;
    const otherDays = plan.trucks.length - list.length;
    const skipped = [
      plan.duplicates ? `${plan.duplicates} already in the log` : '',
      plan.invalid ? `${plan.invalid} with no arrival time` : '',
      otherDays ? `${otherDays} from other days` : '',
    ].filter(Boolean).join(', ');
    if (!list.length) throw new Error(`No new trucks to upload${skipped ? ` (skipped: ${skipped})` : ''}.`);
    if (!(await confirmDialog(`Add ${plural(list.length, 'truck')} to ${siteName}?${skipped ? `\n\nSkipped: ${skipped}.` : ''}`, { ok: 'Add trucks' }))) {
      useStatus.setState({ text: 'Upload cancelled.', err: false });
      return;
    }
    const recs = list.map((t) => ({ ...t, id: newId('trk'), siteId }));
    await db.trucks.bulkPut(recs);
    useStatus.setState({ text: `Added ${plural(recs.length, 'truck')}.${skipped ? ` Skipped: ${skipped}.` : ''}`, err: false });
    toast(`${plural(recs.length, 'truck')} added`, { label: 'Undo', run: () => { void db.trucks.bulkDelete(recs.map((r) => r.id)); } });
  } catch (e) {
    useStatus.setState({ text: (e as Error).message || 'Could not read that file.', err: true });
    toast('Truck upload failed');
  }
}
