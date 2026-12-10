// Voice and video calls (1:1 and groups) over LiveKit, and voice chat in games (the same call, joined quietly).
//   cl/<room>   { id, by, byName, video, at, joined: { uid: { name, at } }, ended,
//                 ring: [uid…] (a 1:1 call ringing them), answered, declined }   the chat's current call
// A 1:1 call rings the other person: an incoming-call push (their app shows a ringing screen; the Android app rings with
// a call notification even when closed). Answering, declining, or the caller hanging up stops the ringing everywhere.
// Each person in the call checks in every 20 s; someone not heard from for 60 s counts as gone, and the call ends
// (with a note in the chat) when the last person leaves.
import crypto from 'node:crypto';
import { clean, json } from './core.mjs';
import { postMessage } from './messages.mjs';
import { liveView } from './ai.mjs';
import { getVapid, notifyUser, sendFcmToUser } from './push.mjs';

const RING_MS = 45_000;                  // a 1:1 call rings this long
// ring (or stop ringing) one person's phones: the web app / browser via web push, the Android app via a data-only FCM
// message its call service turns into a ringing call notification
async function ringPush(store, uid, data, push) {
  const job = (async () => {
    const vapid = await getVapid(store, push?.vapidEnv);
    await Promise.all([
      notifyUser(store, uid, { ...data, title: data.type === 'call' ? data.byName : 'Call', body: data.type === 'call' ? `Incoming ${data.video === '1' ? 'video' : 'voice'} call` : 'Call ended', url: `/#/call/${data.room}?id=${data.id}` }, { vapid, sender: push?.pushSender, siteOrigin: push?.origin }),
      sendFcmToUser(store, uid, { data, dataOnly: true }).catch(() => 0),
    ]);
  })().catch(() => {});
  if (push?.waitUntil) push.waitUntil(job); else await job;
}

const GONE_MS = 60_000;
const alive = (c, now) => Object.entries(c?.joined || {}).filter(([, p]) => now - p.at < GONE_MS);
const fmtDur = ms => { const m = Math.round(ms / 60_000); return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

// What a chat's poll shows about its call (or null)
// (and an AI assistant call going on in it: { ai: { by, byName, for, forName, said, at, thinking } })
export async function callView(store, room, now = Date.now()) {
  const [c, a] = await Promise.all([store.get(`cl/${room}`), store.get(`al/${room}`)]);     // read together (one batch)
  const ai = liveView(a, now);
  const people = c && !c.ended ? alive(c, now) : [];
  // a call that was just declined: the caller's app ends it at once (and says so)
  if (c?.ended && c.declined && now - c.ended < 60_000) return ai ? { ai, declined: c.id } : { declined: c.id };
  if (!c || c.ended || (!people.length && now - c.at > GONE_MS)) return ai ? { ai } : null;
  const ringing = c.ring?.length && !c.answered && now - c.at < RING_MS ? c.ring : undefined;
  const call = { id: c.id, video: !!c.video, by: c.by, byName: c.byName, at: c.at, answered: c.answered || null, ring: ringing, game: !!c.game, people: people.map(([uid, p]) => ({ uid, name: p.name })) };
  return ai ? { ...call, ai } : call;
}

async function endCall(store, room, group, user, c, push, now) {
  c.ended = now; await store.set(`cl/${room}`, c);
  const kind = c.video ? 'video' : 'voice';
  if (c.ring?.length && !c.answered) for (const uid of c.ring) await ringPush(store, uid, { type: 'call-stop', room, id: c.id }, push);   // stop their ringing
  if (c.game) return;
  const text = c.declined ? `${c.declinedName || 'They'} declined the ${kind} call` : c.ring?.length && !c.answered ? `Missed ${kind} call` : `${c.video ? 'Video' : 'Voice'} call ended · ${fmtDur(now - (c.answered || c.at))}`;
  await postMessage(store, { room, group, user, text, sys: 'call' }, push);
}

export async function callRoute(action, { store, body, room, group, user, push, livekit }) {
  const now = Date.now(), me = user.uid, k = `cl/${room}`;
  if (!livekit?.url || !livekit?.apiKey || !livekit?.apiSecret) return json({ error: 'Calls aren’t set up on this server', code: 'no_calls' }, 501);
  let c = await store.get(k);
  const live = c && !c.ended && (alive(c, now).length || now - c.at < GONE_MS) ? c : null;

  if (action === 'start') {               // start a call, or join the one already going
    if (!live) {
      c = { id: crypto.randomBytes(6).toString('hex'), by: me, byName: user.name, video: body.video === true, game: body.game === true, at: now, joined: {} };
      const peer = group?.dm && !c.game ? group.members.find(u => u !== me) : null;
      if (peer) c.ring = [peer];
      await store.set(k, c);
      // a 1:1 call rings the other person; a group call tells everyone (a notification, like a message); a game's voice chat starts quietly
      if (peer) {
        await postMessage(store, { room, group, user, text: `${user.name} is calling…`, sys: 'call', ref: c.id }, push);
        const u = await store.get(`u/${me}`);
        await ringPush(store, peer, { type: 'call', room, id: c.id, byName: user.name, byUid: me, photo: u?.photo || '', video: c.video ? '1' : '' }, push);
      } else if (!c.game) await postMessage(store, { room, group, user, text: `${user.name} started a ${c.video ? 'video' : 'voice'} call — tap to join`, sys: 'call', ref: c.id, notify: true }, push);
    } else c = live;
    c.joined[me] = { name: user.name, at: now }; await store.set(k, c);
    return json({ call: await callView(store, room, now), ...token(livekit, room, c.id, user) });
  }
  if (action === 'join') {
    if (!live) return json({ error: 'This call has ended', code: 'ended' }, 410);
    c.joined[me] = { name: user.name, at: now };
    if (c.ring?.includes(me) && !c.answered) { c.answered = now; await store.set(k, c); await ringPush(store, me, { type: 'call-stop', room, id: c.id }, push); }   // stop your other phones ringing
    else await store.set(k, c);
    return json({ call: await callView(store, room, now), ...token(livekit, room, c.id, user) });
  }
  if (action === 'decline') {             // the person being rung says no: the call ends for the caller at once
    if (!live || live.id !== body.id || !c.ring?.includes(me) || c.answered) return json({ ok: true });
    c.declined = now; c.declinedName = user.name;
    await endCall(store, room, group, user, c, push, now);
    return json({ ok: true });
  }
  if (action === 'state') return json({ call: await callView(store, room, now) });     // is it still ringing? (the ringing screen asks)
  if (action === 'ping') {                // still here
    if (!live || live.id !== body.id) return json({ ended: true });
    c.joined[me] = { name: user.name, at: now }; await store.set(k, c);
    return json({ call: await callView(store, room, now) });
  }
  if (action === 'leave') {
    if (!live || live.id !== body.id) return json({ ok: true });
    delete c.joined[me];
    if (!alive(c, now).length) await endCall(store, room, group, user, c, push, now); else await store.set(k, c);
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

// A LiveKit pass for this chat's call: microphone and camera, valid for 4 hours
function token(livekit, room, id, user) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url'), t = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const claims = b64({ iss: livekit.apiKey, sub: user.uid, name: clean(user.name, 40), nbf: t - 10, exp: t + 4 * 3600,
    video: { room: `call-${room}-${id}`, roomJoin: true, canSubscribe: true, canPublish: true, canPublishData: false, canPublishSources: ['microphone', 'camera'] } });
  const sig = crypto.createHmac('sha256', livekit.apiSecret).update(`${head}.${claims}`).digest('base64url');
  return { url: livekit.url, token: `${head}.${claims}.${sig}` };
}
