// Round video messages ("video notes"): a recorded clip up to a minute, shown as a round bubble
import { ok } from '../helpers.mjs';
import { handle } from '../../lib/chat.mjs';
const m = new Map(); const sent = [];
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => structuredClone(m.get(k) ?? null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); }, setFile: async () => {}, getFile: async () => null, delFile: async () => {} };
const opts = { pushSender: async (sub, payload) => sent.push(JSON.parse(payload)) };
const call = async (route, body = {}, u) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: { authorization: 'Bearer ' + u.token, 'x-chat-device': 'c'.repeat(32) }, body: JSON.stringify(body) }), store, opts); return [r.status, await r.json()]; };
const signup = async (un, name) => { const r = await handle(new Request('https://x/api/auth/signup', { method: 'POST', body: JSON.stringify({ username: un, name, password: 'quiet-river-42' }) }), store, opts); const d = await r.json(); return { token: d.token, uid: d.user.uid }; };
const A = await signup('vna', 'Kunik'), B = await signup('vnb', 'Sejal');
await call('push/subscribe', { room: 'general', subscription: { endpoint: 'https://push.example/b', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } } }, B);
await call('friends/request', { room: 'general', uid: B.uid }, A); await call('friends/respond', { room: 'general', uid: A.uid, accept: true }, B);
const [, dm] = await call('friends/dm', { room: 'general', uid: B.uid }, A);
const url = '/api/file/' + 'f'.repeat(24);
let [s, d] = await call('send', { room: dm.room, vnote: { url, dur: 12.34 } }, A);
ok(s === 200 && d.message.vnote.url === url && d.message.vnote.dur === 12.3 && !d.message.text, 'a video message sends on its own');
[, d] = await call('poll', { room: dm.room }, B);
ok(d.messages.some(x => x.vnote?.url === url) && d.rooms.find(r => r.room === dm.room)?.last?.text === 'Video message', 'Sejal gets it; the chat list says “Video message”');
ok(sent.some(x => x.body === 'Video message'), 'the notification says “Video message”');
[s] = await call('send', { room: dm.room, vnote: { url: 'https://evil.example/v.mp4', dur: 5 } }, A); ok(s === 400, 'only clips uploaded here');
[, d] = await call('send', { room: dm.room, vnote: { url, dur: 600 } }, A); ok(d.message.vnote.dur === 60, 'at most a minute');
// a normal video (camera / gallery), with a caption; and a photo shows as "Photo" in the list
[s, d] = await call('send', { room: dm.room, text: 'Look!', video: { url, w: 720, h: 1280, dur: 9.94 } }, A);
ok(s === 200 && d.message.video.w === 720 && d.message.video.dur === 9.9 && d.message.text === 'Look!', 'a video sends with its size, length and a caption');
[s, d] = await call('send', { room: dm.room, video: { url, w: 720, h: 1280, dur: 5 }, once: true }, A); ok(s === 200 && d.message.once.kind === 'video' && !d.message.video, 'videos can be view once');
await call('send', { room: dm.room, gif: { url, w: 600, h: 400 } }, A);
[, d] = await call('poll', { room: dm.room }, B); ok(d.rooms.find(r => r.room === dm.room)?.last?.text === 'Photo', 'a photo shows as “Photo” in the chat list');
// deleting a video message removes it (and its file) for everyone
{
  const k = (await call('send', { room: dm.room, vnote: { url, dur: 3 } }, A))[1].message.key;
  const [sd] = await call('delete', { room: dm.room, key: k }, A);
  const [, pd] = await call('poll', { room: dm.room }, B);
  const got = pd.messages.find(x => x.key === k);
  ok(sd === 200 && got?.deleted && !got.vnote && pd.edits?.[k]?.deleted, 'a deleted video message keeps no video (for the sender and the other person)');
}
