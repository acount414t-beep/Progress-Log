import { describe, expect, it } from 'vitest';
import type { ColumnRecord, SitePlan } from '../db/types';
import { createMapModel } from './map';

const plan: SitePlan = { mode: 'survey', unplaced: [], points: ['C-1', 'C-2', 'C-3'].map((id, i) => ({ itemId: id, x: i, y: 0, elevation: null, depth: null, target: null })) };
const col = (itemId: string, extra: Partial<ColumnRecord>): ColumnRecord => ({
  id: itemId, siteId: 's', itemId, depth: '', strokes: null, elevation: '', operator: '', notes: '', installationStart: null, installationEnd: null,
  durationMs: null, recordDate: '2026-12-01T18:00:00.000Z', createdAt: '2026-12-01T18:00:00.000Z', updatedAt: '', waterCut: null, photoIds: [], ...extra,
});
const model = (columns: ColumnRecord[]) => createMapModel({ site: null, columns, plan, groups: [], currentElevation: null, depthUnit: 'm' });

describe('Log Multiple columns', () => {
  it('count as built but stay out of the order-of-production arrows until they get a start time', () => {
    const cols = [
      col('C-1', { installationStart: '2026-12-01T16:00:00.000Z', installationEnd: '2026-12-01T16:30:00.000Z' }),
      col('C-2', { quick: true }),
      col('C-3', { quick: true, installationStart: '2026-12-01T17:00:00.000Z' }),
    ];
    const m = model(cols);
    expect(['C-1', 'C-2', 'C-3'].map((id) => m.status(id) !== 'none')).toEqual([true, true, true]);
    expect(m.productionOrder().map((p) => p.itemId)).toEqual(['C-1', 'C-3']);
  });
});
