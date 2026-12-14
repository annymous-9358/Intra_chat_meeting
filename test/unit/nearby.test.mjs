// People nearby: opt-in, mutual friend suggestions from location; rough distance only; drop off when apart.
import { handle } from '../../lib/chat.mjs';
import { cleanNearby } from '../../lib/nearby.mjs';
import { ok, memStore } from '../helpers.mjs';
const { m, store } = memStore();
const hdr = u => ({ authorization: 'Bearer ' + u.token, 'x-chat-device': (u.uid + 'a'.repeat(40)).slice(0, 32).replace(/[^a-f0-9]/g, 'b') });
const call = async (route, body = {}, u) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: u ? hdr(u) : {}, body: JSON.stringify(body) }), store, {}); return [r.status, await r.json()]; };
const signup = async (username, name) => { const [, d] = await call('auth/signup', { username, name, password: 'quiet-river-42' }); return { token: d.token, uid: d.user.uid, name }; };
const A = await signup('asha', 'Asha'), B = await signup('bilal', 'Bilal'), C = await signup('chen', 'Chen'), D = await signup('dev', 'Dev');
const here = { lat: 28.6139, lng: 77.2090, acc: 30 };
const near = { lat: 28.6239, lng: 77.2190, acc: 30 };   // ~1.4 km
const far = { lat: 28.75, lng: 77.40, acc: 30 };        // ~24 km
let d;
[, d] = await call('friends/nearby', { loc: here }, A); ok(d.on === false && !d.people.length, 'off by default');
for (const u of [A, B, C]) await call('friends/nearby-set', { on: true }, u);
await call('friends/nearby', { loc: near }, B); await call('friends/nearby', { loc: far }, C);
await call('friends/nearby', { loc: near }, D);   // D never turned it on
[, d] = await call('friends/nearby', { loc: here }, A);
ok(d.people.length === 1 && d.people[0].uid === B.uid, 'only people nearby who turned it on are suggested');
ok(d.people[0].dist === '1 km away' && !('lat' in d.people[0]) && !JSON.stringify(d).includes('28.62'), 'only a rough distance is shared, never coordinates');
// moving apart drops them; coming back brings them back
await call('friends/nearby', { loc: far }, B); [, d] = await call('friends/nearby', { loc: here }, A); ok(!d.people.length, 'moved apart → no longer suggested');
await call('friends/nearby', { loc: near }, B); [, d] = await call('friends/nearby', { loc: here }, A); ok(d.people.length === 1, 'back nearby → suggested again');
// a request sent stays in Sent requests, not suggestions
await call('friends/request', { uid: B.uid }, A); [, d] = await call('friends/nearby', { loc: here }, A); ok(!d.people.length, 'after a request they leave suggestions');
[, d] = await call('friends/list', {}, A); ok(d.outgoing.some(x => x.uid === B.uid), '…and stay under sent requests even when apart');
await call('friends/remove', { uid: B.uid }, A);
// not interested
await call('friends/nearby-hide', { uid: B.uid }, A); [, d] = await call('friends/nearby', { loc: here }, A); ok(!d.people.length, '“not interested” hides them');
// turning off hides you from others too
await call('friends/nearby', { loc: near }, C); [, d] = await call('friends/nearby', { loc: here }, B); ok(d.people.some(x => x.uid === C.uid), 'C nearby for B');
await call('friends/nearby-set', { on: false }, C); [, d] = await call('friends/nearby', { loc: here }, B); ok(!d.people.some(x => x.uid === C.uid), 'turning off hides you');
ok(![...m.keys()].some(k => k.startsWith('nl/') && k.endsWith(C.uid)), '…and forgets your position');
// stale positions stop counting and are cleaned up
const k = [...m.keys()].find(x => x.startsWith('nl/') && x.endsWith(B.uid)); const v = m.get(k); v.at -= 7 * 3600_000; m.set(k, v);
[, d] = await call('friends/nearby', {}, A); ok(!d.people.some(x => x.uid === B.uid), 'a position older than 6 h no longer counts');
v.at -= 24 * 3600_000; m.set(k, v); await cleanNearby(store); ok(!m.has(k), 'old positions are deleted');
