// The D1 store: same results as before, and reads made together go to D1 as one batch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { d1Adapter } from '../../lib/stores/d1.mjs';

// a D1 stand-in over SQLite (prepare / bind / first / all / run / batch)
function fakeD1() {
  const sql = new DatabaseSync(':memory:'), log = { calls: 0, batches: [] };
  const stmt = (q, args = []) => ({ q, bind: (...a) => stmt(q, a), all: async () => ({ results: sql.prepare(q).all(...args) }), run: async () => { sql.prepare(q).run(...args); return {}; } });
  return { log, prepare: q => stmt(q), batch: async list => { log.batches.push(list.length); const out = []; for (const s of list) out.push(s.q.startsWith('SELECT') ? await s.all() : await s.run()); return out; } };
}

test('d1 store: get / set / del / list / entries / countAfter', async () => {
  const db = fakeD1(), store = d1Adapter(db);
  assert.equal(await store.get('a/1'), null);
  for (let i = 1; i <= 5; i++) await store.set(`m/r/${i}`, { i });
  await store.set('m/r2/1', { other: true });
  assert.deepEqual(await store.get('m/r/3'), { i: 3 });
  assert.deepEqual(await store.list('m/r/'), ['m/r/1', 'm/r/2', 'm/r/3', 'm/r/4', 'm/r/5']);
  assert.deepEqual((await store.entries('m/r/', { last: 2 })).map(([k]) => k), ['m/r/4', 'm/r/5']);
  assert.deepEqual((await store.entries('m/r/', { after: 'm/r/3' })).map(([, v]) => v.i), [4, 5]);
  assert.equal(await store.countAfter('m/r/', 'm/r/2', 99), 3);
  assert.equal(await store.countAfter('m/r/', '', 99), 5, 'nothing read yet: every message counts');
  assert.equal(await store.countAfter('m/r/', '', 2), 2, 'stops at the cap');
  await store.del('m/r/1');
  assert.equal(await store.get('m/r/1'), null);
});

test('d1 store: reads made at the same moment go as one batch', async () => {
  const db = fakeD1(), store = d1Adapter(db);
  await Promise.all([store.set('k/1', 1), store.set('k/2', 2), store.set('p/x', 'x')]);
  db.log.batches.length = 0;
  let calls = 0; const s2 = d1Adapter(db, null, { onQuery: () => calls++ });
  const [a, b, missing, e] = await Promise.all([s2.get('k/1'), s2.get('k/2'), s2.get('k/9'), s2.entries('p/')]);
  assert.deepEqual([a, b, missing, e], [1, 2, null, [['p/x', 'x']]]);
  assert.equal(calls, 1, 'one call to D1');
  assert.deepEqual(db.log.batches, [4]);
  assert.equal(await s2.get('k/2'), 2, 'a read on its own still works');
});

test('d1 store: a failed batch rejects every read in it', async () => {
  const db = fakeD1(), store = d1Adapter(db);
  await store.set('k/1', 1);
  db.batch = async () => { throw new Error('D1 down'); };
  const r = await Promise.allSettled([store.get('k/1'), store.get('k/2')]);
  assert.deepEqual(r.map(x => x.status), ['rejected', 'rejected']);
});
