// A waiting poll wakes at once when someone in the same server instance changes the chat, without reading the store
// over and over; changes made elsewhere are still found by the slower store checks.
import { ok } from '../helpers.mjs';
import { handle } from '../../lib/chat.mjs';
const m = new Map(); let vReads = 0;
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => { if (k.startsWith('v/')) vReads++; return structuredClone(m.get(k) ?? null); }, set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); }, setFile: async () => {}, getFile: async () => null, delFile: async () => {} };
const opts = { maxWaitMs: 10_000, checkMs: 1_000, slowCheckMs: 3_000 };
const hdr = u => ({ authorization: 'Bearer ' + u.token, 'x-chat-device': (u.uid + 'a'.repeat(40)).slice(0, 32).replace(/[^a-f0-9]/g, 'b') });
const call = async (route, body, u) => (await handle(new Request('https://x/api/' + route, { method: 'POST', headers: hdr(u), body: JSON.stringify(body) }), store, opts)).json();
const signup = async un => { const d = await (await handle(new Request('https://x/api/auth/signup', { method: 'POST', body: JSON.stringify({ username: un, name: un, password: 'quiet-river-42' }) }), store, opts)).json(); return { token: d.token, uid: d.user.uid }; };
const A = await signup('alice'), B = await signup('bobby');
await call('send', { room: 'general', text: 'hi' }, A);
const first = await call('poll', { room: 'general' }, B);

// Bob waits; Alice sends 300 ms later (same instance): Bob's poll returns right away with the message
vReads = 0; let t0 = Date.now();
const waiting = call('poll', { room: 'general', wait: 10_000, version: first.version, since: first.messages.at(-1).key }, B);
setTimeout(() => call('send', { room: 'general', text: 'are you there?' }, A), 300);
let d = await waiting, took = Date.now() - t0;
ok(took < 900 && d.messages.some(x => x.text === 'are you there?'), `the waiting poll woke at once with the new message (${took} ms)`);
ok(vReads <= 2, `without checking the store over and over (${vReads} version reads)`);

// a change made in another instance (straight into the store): found by the next check, about a second later
t0 = Date.now();
const w2 = call('poll', { room: 'general', wait: 10_000, version: d.version, since: d.messages.at(-1).key }, B);
setTimeout(() => m.set('v/general', { v: 'elsewhere' }), 200);
d = await w2; took = Date.now() - t0;
ok(d.version === 'elsewhere' && took >= 900 && took < 2_000, `a change from another instance is found by the next check (${took} ms)`);

// nothing happens: about 6 checks over 10 s (every second for 2 s, then every 3 s)
vReads = 0; t0 = Date.now();
d = await call('poll', { room: 'general', wait: 10_000, version: d.version, since: d.messages.at(-1).key }, B);
ok(Date.now() - t0 >= 9_900 && vReads <= 6, `a quiet wait checks only a few times (${vReads} version reads in ${Date.now() - t0} ms)`);
