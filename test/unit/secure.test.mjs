// View-once media and screenshot blocking
import { ok } from '../helpers.mjs';
import { handle } from '../../lib/chat.mjs';
const m = new Map(), files = new Map(); const sent = [];
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => structuredClone(m.get(k) ?? null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); },
  setFile: async (k, d, t) => { files.set(k, { data: d, type: t }); }, getFile: async k => files.get(k) || null, delFile: async k => { files.delete(k); } };
const opts = { pushSender: async (sub, payload) => sent.push(JSON.parse(payload)) };
const call = async (route, body = {}, u) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: { authorization: 'Bearer ' + u.token, 'x-chat-device': 'd'.repeat(32) }, body: JSON.stringify(body) }), store, opts); return [r.status, await r.json()]; };
const signup = async (un, name) => { const r = await handle(new Request('https://x/api/auth/signup', { method: 'POST', body: JSON.stringify({ username: un, name, password: 'quiet-river-42' }) }), store, opts); const d = await r.json(); return { token: d.token, uid: d.user.uid }; };
const A = await signup('sca', 'Kunik'), B = await signup('scb', 'Sejal'), C = await signup('scc', 'Chin');
await call('push/subscribe', { room: 'general', subscription: { endpoint: 'https://push.example/b', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } } }, B);
await call('friends/request', { room: 'general', uid: B.uid }, A); await call('friends/respond', { room: 'general', uid: A.uid, accept: true }, B);
const [, dm] = await call('friends/dm', { room: 'general', uid: B.uid }, A); const room = dm.room;
const id = 'e'.repeat(24), url = '/api/file/' + id; files.set('f/' + id, { data: Buffer.from('img'), type: 'image/png' });
let s, d;

// view once
[s, d] = await call('send', { room, once: true, gif: { url, w: 600, h: 400 } }, A);
const key = d.message.key;
ok(s === 200 && d.message.once.kind === 'photo' && !d.message.gif && !JSON.stringify(d.message).includes(id), 'a view-once photo is sent without its address');
[, d] = await call('poll', { room }, B);
const got = d.messages.find(x => x.key === key);
ok(got?.once?.kind === 'photo' && !JSON.stringify(d).includes(id) && d.rooms.find(r => r.room === room).last.text === 'View-once photo', 'Sejal sees “View-once photo”, nothing she could open without asking');
ok(sent.some(x => x.body === 'View-once photo'), 'the notification says “View-once photo”');
[s, d] = await call('once/open', { room, key }, A); ok(s === 403, 'the sender can’t open it');
[s, d] = await call('once/open', { room, key }, B); ok(s === 200 && d.gif.url === url && d.edit.opened[B.uid], 'Sejal opens it once');
[s, d] = await call('once/open', { room, key }, B); ok(s === 410 && d.code === 'opened', 'a second time: refused');
[, d] = await call('poll', { room }, A); ok(d.edits?.[key]?.opened?.[B.uid], 'Kunik sees it was opened');
[s, d] = await call('once/done', { room, key }, B); ok(d.deleted === true && !files.has('f/' + id) && !m.has('ov/' + key), 'once everyone has opened it, the file is deleted');
[s] = await call('send', { room, once: true, text: 'secret' }, A); ok(s === 400, 'only photos and video messages can be view once');
[s, d] = await call('send', { room, once: true, vnote: { url: '/api/file/' + 'f'.repeat(24), dur: 4 } }, A); ok(s === 200 && d.message.once.kind === 'video' && !d.message.vnote, 'round video messages can be view once too');
[s] = await call('once/open', { room, key: d.message.key }, C); ok(s === 403 || s === 404, 'someone outside the chat can’t open it');

// screenshot blocking
[s, d] = await call('secure', { room, on: true }, B); ok(s === 200 && d.secure === true, 'either person in a 1:1 chat can block screenshots');
[, d] = await call('poll', { room }, A);
ok(d.group?.secure === true && d.messages.some(x => x.sys === 'secure' && /Sejal turned on screenshot blocking/.test(x.text)), 'both see it’s on, with a note in the chat');
[s] = await call('secure', { room: 'general', on: true }, A); ok(s === 400, 'not in #general');
[s, d] = await call('secure', { room, on: false }, A); ok(d.secure === false, 'and turn it off');
