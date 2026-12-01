// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { ProgressDb } from './db';

it('v3 drops saved map tiles and tile settings, keeps everything else', async () => {
  const old = new Dexie('upgrade-test');
  old.version(2).stores({
    sites: 'id, name', columns: 'id, siteId, [siteId+itemId]', trucks: 'id, siteId', notes: 'id, siteId',
    photos: 'id, siteId, noteId, columnId', siteState: '[siteId+key], siteId', meta: 'key', tiles: 'key, savedAt',
  });
  await old.table('sites').put({ id: 's1', name: 'Job' });
  await old.table('meta').bulkPut([{ key: 'tileUrl', value: 'https://x/{z}/{x}/{y}.png' }, { key: 'tileOffline', value: true }, { key: 'operators', value: ['A'] }]);
  await old.table('tiles').put({ key: 'k', blob: 'b', savedAt: 1 });
  old.close();

  const db = new ProgressDb('upgrade-test');
  await db.open();
  expect(db.verno).toBe(3);
  expect(db.tables.map((t) => t.name)).not.toContain('tiles');
  expect(await db.meta.get('tileUrl')).toBeUndefined();
  expect(await db.meta.get('tileOffline')).toBeUndefined();
  expect((await db.meta.get('operators'))?.value).toEqual(['A']);
  expect((await db.sites.get('s1'))?.name).toBe('Job');
  db.close();
});
