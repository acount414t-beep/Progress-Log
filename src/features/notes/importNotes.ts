import { create } from 'zustand';
import { db } from '../../db/db';
import { addMaterials } from '../../db/repo';
import type { NoteRecord } from '../../db/types';
import { planNotesImport } from '../../domain/csvImports';
import { readUploadText } from '../../lib/sheetFile';
import { plural } from '../../lib/format';
import { newId } from '../../lib/ids';
import { UPLOAD_ACCEPT, pickFile } from '../../platform/files';
import { confirmDialog, toast } from '../../state/ui';

const useStatus = create<{ text: string; err: boolean }>(() => ({ text: '', err: false }));
export const useNotesImportStatus = () => useStatus();

/** Import notes from a CSV, optionally only rows from one day. */
export async function importNotesCsv(siteId: string, siteName: string, existing: NoteRecord[], onlyDay: string | null) {
  const file = await pickFile(UPLOAD_ACCEPT);
  if (!file) return;
  useStatus.setState({ text: `Reading ${file.name}...`, err: false });
  try {
    const plan = planNotesImport(await readUploadText(file), existing, onlyDay);
    if (!(await confirmDialog(`Import ${plural(plan.notes.length, 'note')} into ${siteName}?${plan.skipped ? `\n\nSkipped: ${plan.skipped}.` : ''}`, { ok: 'Import' }))) {
      useStatus.setState({ text: 'Import cancelled.', err: false });
      return;
    }
    await db.notes.bulkPut(plan.notes.map((n) => ({ ...n, id: newId('note'), siteId })));
    const mats = plan.notes.filter((n) => n.kind === 'material' && n.material).map((n) => ({ name: n.material!, unit: n.unit || 't' }));
    if (mats.length) await addMaterials(mats);
    useStatus.setState({ text: `Imported ${plural(plan.notes.length, 'note')}.${plan.skipped ? ` Skipped: ${plan.skipped}.` : ''}`, err: false });
    toast(`${plural(plan.notes.length, 'note')} imported`);
  } catch (e) {
    useStatus.setState({ text: (e as Error).message || 'Could not import that CSV.', err: true });
    toast('Notes import failed');
  }
}
