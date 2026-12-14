// How much work one chat poll does on the D1 store: queries made and CPU used (a D1 stand-in over node:sqlite).
// node test/perf/poll-cost.mjs
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../../lib/chat.mjs';
import { d1Adapter } from '../../lib/stores/d1.mjs';

const sql = new DatabaseSync(':memory:');
let queries = 0, calls = 0; const seen = new Map(); globalThis.__seen = seen;
const note = (q, a) => { if (!globalThis.__track) return; const key = q.split(' ')[0] + ' ' + (q.includes('LIMIT') ? 'last ' : q.includes('k > ?1') ? 'after ' : q.includes('k >= ?1') ? 'prefix ' : '') + String(a[0]).replace(/[a-f0-9]{24}/g, 'ID').replace(/\/\d{13}.*/, '/TS').replace(/d-[a-f0-9]+/, 'd-X').replace(/grp-\d/, 'grp-N'); seen.set(key, (seen.get(key) || 0) + 1); };
const stmt = (q, args = []) => ({
  bind: (...a) => stmt(q, a),
  first: async () => { queries++; note(q, args); return sql.prepare(q).get(...args) ?? null; },
  all: async () => { queries++; note(q, args); return { results: sql.prepare(q).all(...args) }; },
  run: async () => { queries++; note(q, args); sql.prepare(q).run(...args); return {}; },
});
const db = { prepare: q => stmt(q), batch: async list => { const out = []; for (const s of list) out.push(await s.all()); queries -= list.length - 1; return out; } };
const store = d1Adapter(db, null, { onQuery: () => calls++ });

const call = async (path, body, token) => (await handle(new Request('http://x/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), 'x-chat-device': 'dev12345678' }, body: JSON.stringify(body) }), store, { maxWaitMs: 1, checkMs: 1 })).json();

const users = [];
for (let i = 0; i < 6; i++) users.push(await call('auth/signup', { username: 'perf' + i, name: 'Perf ' + i, password: 'quiet-river-42' }));
const me = users[0], dms = [];
for (let i = 1; i < 6; i++) {
  await call('friends/request', { uid: users[i].user.uid }, me.token);
  await call('friends/respond', { uid: me.user.uid, accept: true }, users[i].token);
  dms.push((await call('friends/dm', { uid: users[i].user.uid }, me.token)).room);
}
console.log('dms', dms.filter(Boolean).length);
for (let g = 0; g < 4; g++) await call('group/create', { room: 'grp-' + g, title: 'G' + g, type: 'open' }, me.token);
const rooms = ['general', 'grp-0', 'grp-1', 'grp-2', 'grp-3', ...dms.filter(Boolean)];
for (const r of rooms) for (let i = 0; i < 60; i++) await call('send', { room: r, text: 'hello ' + i }, (r.startsWith('d-') ? (i % 2 ? me : users[1 + dms.indexOf(r)]) : users[i % 6]).token);

const reads = Object.fromEntries(rooms.map(r => [r, '']));
const first = await call('poll', { room: 'general', wait: 0 }, me.token);
const run = async (label, body) => {
  queries = 0; calls = 0; const c0 = process.cpuUsage(); const t0 = performance.now();
  for (let i = 0; i < 20; i++) await call('poll', body, me.token);
  const c = process.cpuUsage(c0);
  console.log(`${label}: ${(calls / 20).toFixed(1)} calls to D1 (${(queries / 20).toFixed(1)} counted as queries), ${((c.user + c.system) / 20 / 1000).toFixed(2)} ms CPU per poll`);
};
await run('poll (new chat open)', { room: 'general', wait: 0, reads });
await run('poll (up to date)', { room: 'general', wait: 0, since: first.messages.at(-1)?.key, version: first.version, reads });
globalThis.__track = true; seen.clear();
await call('poll', { room: 'general', wait: 0, since: first.messages.at(-1)?.key, version: first.version, reads }, me.token);
console.log([...seen].sort((a, b) => b[1] - a[1]).map(([k, n]) => n + '  ' + k).join('\n'));
