// Friends and 1:1 chats route.
import crypto from 'node:crypto';
import { getVapid, notifyUser } from './push.mjs';
import { ID, USERNAME, activeStatus } from './accounts.mjs';
import { clean, json } from './core.mjs';
import { lastSeenOf, openDm } from './messages.mjs';
import { nearbyRoute } from './nearby.mjs';

export async function friendsRoute(action, { store, body, user, vapidEnv, waitUntil, pushSender, origin, userEvent }) {
  const me = user.uid;
  const poke = (...uids) => { try { userEvent?.(uids, { k: 'friends' }); } catch {} };     // live chat lists / friends tabs
  const rel = async other => (await store.get(`fr/${me}/${other}`))?.state || null;
  const card = async (uid, state) => { const u = await store.get(`u/${uid}`); return u && { uid, name: u.name, username: u.username, photo: u.photo || null, status: activeStatus(u.status), state, lastSeen: await lastSeenOf(store, uid) }; };
  const ping = (uid, title, text, url) => {           // push a friend notification to all of that person's devices
    const job = getVapid(store, vapidEnv).then(vapid => notifyUser(store, uid, { type: 'friend', title, body: text, url }, { vapid, sender: pushSender, siteOrigin: origin }));
    if (waitUntil) waitUntil(job); else return job;
  };
  const target = async () => {
    const uid = typeof body.uid === 'string' && ID.test(body.uid) ? body.uid : null;
    if (uid) return uid !== me && (await store.get(`u/${uid}`)) ? uid : null;
    const un = clean(body.username, 21).toLowerCase().replace(/^@/, '');
    const ref = USERNAME.test(un) && await store.get(`un/${un}`);
    return ref && ref.uid !== me ? ref.uid : null;
  };
  const now = Date.now();

  if (action === 'list') {
    const keys = await store.list(`fr/${me}/`);
    const all = (await Promise.all(keys.map(async k => { const r = await store.get(k); return r && card(r.uid, r.state); }))).filter(Boolean);
    const by = st => all.filter(x => x.state === st).sort((a, b) => a.name.localeCompare(b.name));
    return json({ friends: by('friends'), incoming: by('in'), outgoing: by('out') });
  }
  if (action === 'search') {
    const q = clean(body.q, 20).toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_.]/g, '');
    if (q.length < 2) return json({ users: [] });
    const keys = (await store.list(`un/${q}`)).slice(0, 15);
    const users = (await Promise.all(keys.map(async k => { const ref = await store.get(k); return ref && ref.uid !== me ? card(ref.uid, await rel(ref.uid)) : null; }))).filter(Boolean);
    return json({ users });
  }
  // Invite friends: your own link (anyone who opens it and signs in becomes your friend). "reset" makes a new one.
  if (action === 'invite') {
    let code = user.invite;
    if (body.reset || !code || (await store.get(`ivc/${code}`))?.uid !== me) {
      if (code) await store.del(`ivc/${code}`);
      code = crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8);
      user.invite = code;
      await Promise.all([store.set(`ivc/${code}`, { uid: me, at: now }), store.set(`u/${me}`, user)]);
    }
    const n = (await store.get(`ivn/${me}`))?.n || 0;
    return json({ code, url: `${origin}/#/f/${code}`, joined: n });
  }
  if (action === 'invite-accept') {
    const code = String(body.code || ''); const ref = /^[A-Za-z0-9]{8}$/.test(code) && await store.get(`ivc/${code}`);
    const from = ref && await store.get(`u/${ref.uid}`);
    if (!from) return json({ error: 'This invite link has expired — ask your friend for a new one' }, 404);
    if (from.uid === me) return json({ ok: true, self: true });
    const st = await rel(from.uid);
    if (st !== 'friends') {
      await Promise.all([store.set(`fr/${me}/${from.uid}`, { uid: from.uid, state: 'friends', at: now }), store.set(`fr/${from.uid}/${me}`, { uid: me, state: 'friends', at: now })]);
      const c = (await store.get(`ivn/${from.uid}`)) || { n: 0 }; c.n++; await store.set(`ivn/${from.uid}`, c);
      poke(from.uid, me);
      await ping(from.uid, 'Invite accepted', `${user.name} (@${user.username}) joined from your invite — you’re now friends`, `/#/dm/${me}`);
    }
    return json({ ok: true, friend: { uid: from.uid, name: from.name, username: from.username }, already: st === 'friends' });
  }
  if (action.startsWith('nearby')) return nearbyRoute(action, { store, body, user, lastSeenOf });
  const other = await target();
  if (!other) return json({ error: 'No one with that username', field: 'username' }, 404);
  const state = await rel(other);

  if (action === 'request') {
    if (state === 'friends') return json({ ok: true, state });
    if (state === 'in') {   // they already asked you → you're friends now
      await Promise.all([store.set(`fr/${me}/${other}`, { uid: other, state: 'friends', at: now }), store.set(`fr/${other}/${me}`, { uid: me, state: 'friends', at: now })]);
      await ping(other, 'New friend', `${user.name} accepted your friend request`, `/#/dm/${me}`);   // opens your 1:1 chat
      poke(other, me); return json({ ok: true, state: 'friends' });
    }
    await Promise.all([store.set(`fr/${me}/${other}`, { uid: other, state: 'out', at: now }), store.set(`fr/${other}/${me}`, { uid: me, state: 'in', at: now })]);
    await ping(other, 'Friend request', `${user.name} (@${user.username}) wants to be friends`, `/#/u/${me}`);   // opens their profile with Accept
    poke(other, me); return json({ ok: true, state: 'out' });
  }
  if (action === 'respond') {
    if (state !== 'in') return json({ error: 'No request from this person' }, 404);
    if (body.accept) {
      await Promise.all([store.set(`fr/${me}/${other}`, { uid: other, state: 'friends', at: now }), store.set(`fr/${other}/${me}`, { uid: me, state: 'friends', at: now })]);
      await ping(other, 'New friend', `${user.name} accepted your friend request`, `/#/dm/${me}`);   // opens your 1:1 chat
      poke(other, me); return json({ ok: true, state: 'friends' });
    }
    await Promise.all([store.del(`fr/${me}/${other}`), store.del(`fr/${other}/${me}`)]);
    poke(other, me); return json({ ok: true, state: null });
  }
  if (action === 'remove') {
    await Promise.all([store.del(`fr/${me}/${other}`), store.del(`fr/${other}/${me}`)]);
    poke(other, me); return json({ ok: true, state: null });
  }
  // Open (or create) the private 1:1 chat with a friend
  if (action === 'dm') {
    if (state !== 'friends') return json({ error: 'You can only message your friends — send a friend request first' }, 403);
    return json({ room: (await openDm(store, user, other)).room });
  }
  return json({ error: 'Not found' }, 404);
}
