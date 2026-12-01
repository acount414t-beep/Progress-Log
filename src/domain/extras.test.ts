import { describe, expect, it } from 'vitest';
import { reminderDue } from '../features/backup/reminder';
import { dailyContent } from '../exports/dailyReport';
import type { ExportData } from '../exports/common';
import type { ColumnRecord } from '../db/types';

describe('backup reminder', () => {
  const now = new Date('2026-11-26T12:00:00Z').getTime();
  it('shows when overdue or never backed up, not when snoozed or off', () => {
    expect(reminderDue({ days: 7, lastBackupAt: null, snoozeUntil: 0, hasData: true, now })).toBe(true);
    expect(reminderDue({ days: 7, lastBackupAt: '2026-11-25T12:00:00Z', snoozeUntil: 0, hasData: true, now })).toBe(false);
    expect(reminderDue({ days: 7, lastBackupAt: '2026-11-18T12:00:00Z', snoozeUntil: 0, hasData: true, now })).toBe(true);
    expect(reminderDue({ days: 7, lastBackupAt: null, snoozeUntil: now + 1000, hasData: true, now })).toBe(false);
    expect(reminderDue({ days: 0, lastBackupAt: null, snoozeUntil: 0, hasData: true, now })).toBe(false);
    expect(reminderDue({ days: 7, lastBackupAt: null, snoozeUntil: 0, hasData: false, now })).toBe(false);
  });
});

describe('daily report content', () => {
  const col = (itemId: string, iso: string, cutAt?: string): ColumnRecord => ({
    id: itemId, siteId: 's', itemId, depth: '5', strokes: 1, elevation: '', operator: '', notes: '', installationStart: iso, installationEnd: iso,
    durationMs: null, recordDate: iso, createdAt: iso, updatedAt: iso, photoIds: [], waterCut: cutAt ? { status: 'completed', notes: '', at: cutAt } : null,
  });
  it('picks only that day', () => {
    const d = {
      columns: [col('A', '2026-11-20T18:00:00'), col('B', '2026-11-21T18:00:00', '2026-11-20T19:00:00')],
      trucks: [], notes: [{ id: 'n', siteId: 's', kind: 'note', text: 'x', pinned: false, createdAt: '2026-11-20T10:00:00', updatedAt: '', photoIds: [] }],
      state: { testCounts: { slt: { '2026-11-20': 2 }, cpt: {} } },
    } as unknown as ExportData;
    const c = dailyContent(d, '2026-11-20');
    expect(c.columns.map((x) => x.itemId)).toEqual(['A']);
    expect(c.cuts.map((x) => x.itemId)).toEqual(['B']);
    expect(c.notes).toHaveLength(1);
    expect(c.tests[0].n).toBe(2);
  });
});
