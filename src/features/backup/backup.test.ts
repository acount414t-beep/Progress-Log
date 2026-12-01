// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { ProgressDb, db, setMeta, useDatabase } from '../../db/db';
import { addColumn, makeSite, putSite, saveNote } from '../../db/repo';
import { addJobAsNew, bundleToZip, collectBundle, readBackupFile, restoreEverything } from './backup';
import { convertColumnLogBackup } from './columnLog';

// jsdom's File lacks arrayBuffer() in some versions; Node's does not.
function fileFrom(bytes: Uint8Array | string, name: string) {
  return new (globalThis.File)([bytes as BlobPart], name) as File;
}

const tinyJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

const columnLogBackup = {
  app: 'column-log', format: 1, kind: 'all', exportedAt: '2026-11-20T00:00:00Z', activeSiteId: 'sA',
  sites: [{ id: 'sA', name: 'Job 24-110', createdAt: '2026-10-01T00:00:00Z', totals: { columns: '50' }, multiRig: true, rigs: [{ id: 'r1', name: 'Rig 1' }] }],
  records: {
    'site:sA:column:1700-abc': JSON.stringify({ columnId: 'C-1', depth: '8.5', strokes: 30, elevation: '100', operator: 'J. Reyes', notes: '', durationMs: 600000, pourStart: '2026-11-01T17:00:00Z', pourStop: '2026-11-01T17:10:00Z', recordDate: '2026-11-01T17:10:00Z', createdAt: '2026-11-01T17:10:00Z', rigId: 'r1', rigName: 'Rig 1' }),
    'site:sA:watercut:column:1700-abc': JSON.stringify({ status: 'failed', notes: 'El 98', confirmedAt: '2026-11-02T00:00:00Z' }),
    'site:sA:truck:1': JSON.stringify({ truckId: 'Mix 4', arrival: '2026-11-01T16:00:00Z', departure: '2026-11-01T16:40:00Z', strokes: 12, size: 10, sizeUnit: 'm3', notes: '', createdAt: '2026-11-01T16:00:00Z' }),
    'site:sA:note:1': JSON.stringify({ kind: 'note', text: 'Hello', pinned: true, createdAt: '2026-11-01T18:00:00Z', photos: [{ id: 'ph-1', dataUrl: tinyJpeg, width: 1, height: 1, takenAt: '2026-11-01T18:00:00Z', stamped: true, name: 'camera.jpg' }] }),
    'site:sA:note:2': JSON.stringify({ kind: 'weather', temp: 12, tempLow: 4, sky: 'Clear', createdAt: '2026-11-01T15:00:00Z' }),
    'site:sA:sitePlan': JSON.stringify({ mode: 'survey', points: [{ columnId: 'C-1', x: 1, y: 2, elevation: 100, depth: 9, target: 9 }], unplaced: [] }),
    'site:sA:mapGroups': JSON.stringify({ groups: [{ id: 'g1', name: 'North', columnIds: ['C-1'], createdAt: '' }] }),
    'site:sA:testCounts': JSON.stringify({ slt: { '2026-11-01': 2 }, cpt: {} }),
    'site:sA:rigTimer:r1': JSON.stringify({ timerStart: 1700000000000, timerStopAt: null }),
  },
  meta: { 'meta:operators': JSON.stringify({ operators: ['J. Reyes'] }), 'meta:materials': JSON.stringify({ materials: [{ name: 'Clear stone', unit: 't' }] }) },
};

beforeEach(async () => {
  const fresh = new ProgressDb('test-' + Math.random());
  useDatabase(fresh);
  await fresh.open();
});

describe('Column Log import', () => {
  it('converts every kind of record', () => {
    const b = convertColumnLogBackup(columnLogBackup);
    expect(b.sites[0]).toMatchObject({ id: 'sA', name: 'Job 24-110', multiRig: true });
    expect(b.columns[0]).toMatchObject({ itemId: 'C-1', strokes: 30, installationStart: '2026-11-01T17:00:00Z', rigName: 'Rig 1' });
    expect(b.columns[0].waterCut).toMatchObject({ status: 'failed', notes: 'El 98' });
    expect(b.trucks[0].truckId).toBe('Mix 4');
    expect(b.notes.find((n) => n.kind === 'weather')!.tempHigh).toBe(12);
    expect(b.photos).toHaveLength(1);
    expect(b.notes.find((n) => n.kind === 'note')!.photoIds).toEqual([b.photos[0].id]);
    const plan = b.siteState.find((r) => r.key === 'sitePlan')!.value as { mode: string; points: { itemId: string }[] };
    expect(plan.mode).toBe('survey');
    expect(plan.points[0].itemId).toBe('C-1');
    expect(b.siteState.find((r) => r.key === 'timers')!.value).toEqual({ r1: { start: 1700000000000, stopAt: null } });
    expect(b.operators).toEqual(['J. Reyes']);
  });
});

describe('zip backups', () => {
  it('round-trips a job with full-size photos', async () => {
    const site = makeSite('Test job');
    await putSite(site);
    await addColumn(site.id, { itemId: 'X1', depth: '5', strokes: 3, elevation: '', operator: '', notes: '', installationStart: null, installationEnd: null, durationMs: null }, [{ id: 'pho_c1', isNew: true, full: new Blob([new Uint8Array([9, 9])], { type: 'image/jpeg' }), preview: new Blob([new Uint8Array([9])], { type: 'image/jpeg' }), width: 3000, height: 2000, takenAt: '', stamped: true, name: 'c.jpg' }]);
    const full = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' });
    await saveNote(site.id, { kind: 'note', text: 'with photo' }, [{ id: 'pho_1', isNew: true, full, preview: full, width: 3000, height: 2000, takenAt: '', stamped: false, name: 'a.jpg' }]);
    await setMeta('operators', ['A']);

    const zip = await bundleToZip(await collectBundle(null));
    const back = await readBackupFile(fileFrom(zip, 'backup.zip'));
    expect(back.columns).toHaveLength(1);
    expect(back.photos).toHaveLength(2);
    expect(back.photos.find((p) => p.noteId)!.width).toBe(3000);
    expect(new Uint8Array(await back.photos.find((p) => p.noteId)!.full.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));

    await restoreEverything(back);
    expect(await db.columns.count()).toBe(1);
    const added = await addJobAsNew(back, site.id, await db.sites.toArray());
    expect(added.name).toBe('Test job (2)');
    expect(await db.columns.count()).toBe(2);
    expect(await db.photos.count()).toBe(4);
    const newCol = (await db.columns.where('siteId').equals(added.id).toArray())[0];
    expect(newCol.photoIds).toHaveLength(1);
    expect((await db.photos.get(newCol.photoIds[0]))!.columnId).toBe(newCol.id);
    const newNote = (await db.notes.where('siteId').equals(added.id).toArray())[0];
    expect(await db.photos.get(newNote.photoIds[0])).toBeTruthy();
  });

  it('reads a Column Log backup file', async () => {
    const b = await readBackupFile(fileFrom(JSON.stringify(columnLogBackup), 'old.json'));
    expect(b.source).toBe('column-log');
    await restoreEverything(b);
    expect(await db.columns.count()).toBe(1);
    expect(await db.photos.count()).toBe(1);
  });
});
