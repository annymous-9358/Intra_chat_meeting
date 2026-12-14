// 1:1 calls ring: the other person gets an incoming-call push (not a message notification); answering, declining or the
// caller hanging up stops it; the chat says "Missed" / "declined" / "ended · duration" (timed from the answer)
import { ok } from '../helpers.mjs';
import { handle } from '../../lib/chat.mjs';
const m = new Map(); const sent = [];
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => structuredClone(m.get(k) ?? null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); }, setFile: async () => {}, getFile: async () => null, delFile: async () => {} };
const opts = { livekit: { url: 'wss://lk.example', apiKey: 'k', apiSecret: 's'.repeat(32) }, pushSender: async (sub, payload) => sent.push({ to: sub.endpoint.split('/').pop(), ...JSON.parse(payload) }) };
const call = async (route, body = {}, u) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: { authorization: 'Bearer ' + u.token, 'x-chat-device': 'r'.repeat(0) + 'b'.repeat(32) }, body: JSON.stringify(body) }), store, opts); return [r.status, await r.json()]; };
const signup = async (un, name) => { const r = await handle(new Request('https://x/api/auth/signup', { method: 'POST', body: JSON.stringify({ username: un, name, password: 'quiet-river-42' }) }), store, opts); const d = await r.json(); return { token: d.token, uid: d.user.uid }; };
const A = await signup('cra', 'Kunik'), B = await signup('crb', 'Sejal');
await call('push/subscribe', { room: 'general', subscription: { endpoint: 'https://push.example/sejal', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } } }, B);
await call('friends/request', { room: 'general', uid: B.uid }, A); await call('friends/respond', { room: 'general', uid: A.uid, accept: true }, B);
const [, dm] = await call('friends/dm', { room: 'general', uid: B.uid }, A); const room = dm.room;
const msgs = async u => (await call('poll', { room }, u))[1];

// rings, then answered
sent.length = 0;
let [s, d] = await call('call/start', { room, video: false }, A); const id1 = d.call.id;
const ring = sent.find(x => x.to === 'sejal' && x.type === 'call');
ok(s === 200 && ring && ring.byName === 'Kunik' && ring.id === id1 && ring.room === room && /Incoming voice call/.test(ring.body), 'Sejal’s phone rings with an incoming-call push (who, voice/video)');
ok(!sent.some(x => x.to === 'sejal' && x.type !== 'call'), 'not a message notification');
let p = await msgs(B);
ok(p.call?.ring?.includes(B.uid) && !p.call.answered && p.messages.some(x => x.sys === 'call' && /Kunik is calling/.test(x.text)), 'her chat shows it’s ringing her');
sent.length = 0;
[s] = await call('call/join', { room }, B);
p = await msgs(A);
ok(s === 200 && p.call.answered && !p.call.ring && sent.some(x => x.to === 'sejal' && x.type === 'call-stop'), 'answering stops the ringing (on her other phones too)');
await call('call/leave', { room, id: id1 }, B); await call('call/leave', { room, id: id1 }, A);
p = await msgs(A); ok(p.messages.some(x => x.sys === 'call' && /Voice call ended/.test(x.text)), 'then the call ends normally');

// rings, then declined
[, d] = await call('call/start', { room, video: true }, A); const id2 = d.call.id;
[s] = await call('call/decline', { room, id: id2 }, A); p = await msgs(A); ok(p.call?.ring, 'the caller can’t “decline” their own call');
sent.length = 0;
[s] = await call('call/decline', { room, id: id2 }, B);
p = await msgs(A);
ok(s === 200 && p.call?.declined === id2 && p.messages.some(x => /Sejal declined the video call/.test(x.text || '')), 'declining ends it for Kunik at once, with a note');
ok(sent.some(x => x.to === 'sejal' && x.type === 'call-stop'), 'and stops her ringing');

// rings, caller gives up: missed
[, d] = await call('call/start', { room, video: false }, A); const id3 = d.call.id;
sent.length = 0;
await call('call/leave', { room, id: id3 }, A);
p = await msgs(B);
ok(p.messages.some(x => x.text === 'Missed voice call') && sent.some(x => x.to === 'sejal' && x.type === 'call-stop'), 'if nobody answers: “Missed voice call”, and her phone stops ringing');
[, d] = await call('call/state', { room }, B); ok(!d.call || !d.call.id, 'the ringing screen can check the call is over');
