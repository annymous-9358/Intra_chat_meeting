// People nearby: friend suggestions from location. Opt-in and mutual: you only see (and are only seen by) people who
// turned it on too. Positions are kept rounded (about 100 m) in a coarse grid and never sent to other people; they
// only see a rough distance ("Under 1 km", "3 km"). When someone moves out of range, or hasn't been around for a few
// hours, they drop out of the suggestions; a friend request you sent stays under "Sent requests".
import { cleanLoc, distanceM } from './location.mjs';
import { activeStatus } from './accounts.mjs';
import { json } from './core.mjs';

export const NEAR_M = 5_000;              // how near counts as "nearby"
export const NEAR_FRESH_MS = 6 * 3600_000;  // a position older than this no longer counts
const CELL = 0.1;                         // grid cell (degrees, ~11 km): search your cell and the 8 around it
const MAX_ACC = 3_000;                    // ignore fixes worse than this (m)
const round = v => Math.round(v * 1000) / 1000;
const cellOf = l => `${Math.floor(l.lat / CELL)}_${Math.floor(l.lng / CELL)}`;
const cellsAround = l => { const y = Math.floor(l.lat / CELL), x = Math.floor(l.lng / CELL), out = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(`${y + dy}_${x + dx}`); return out; };
export const distText = m => m < 500 ? 'Very close' : m < 1000 ? 'Under 1 km' : `${Math.round(m / 1000)} km away`;

async function forget(store, uid) {
  const at = await store.get(`nlc/${uid}`);
  if (at?.key) await store.del(at.key);
  await store.del(`nlc/${uid}`);
}
// remember where I am (only when it changed enough, or now and then so I stay "fresh")
async function place(store, uid, loc, now) {
  const at = await store.get(`nlc/${uid}`), key = `nl/${cellOf(loc)}/${uid}`;
  const p = { uid, lat: round(loc.lat), lng: round(loc.lng), at: now };
  if (at?.key === key && at.lat !== undefined && distanceM(at, p) < 200 && now - at.at < 30 * 60_000) return at;
  if (at?.key && at.key !== key) await store.del(at.key);
  await Promise.all([store.set(key, p), store.set(`nlc/${uid}`, { key, ...p })]);
  return { key, ...p };
}

export async function nearbyRoute(action, { store, body, user, now = Date.now(), lastSeenOf }) {
  const me = user.uid;
  if (action === 'nearby-set') {
    const on = !!body.on;
    user.nearby = on ? { on: true, at: now } : null;
    await store.set(`u/${me}`, user);
    if (!on) await forget(store, me);
    return json({ ok: true, on });
  }
  if (action === 'nearby-hide') {          // "not interested": don't suggest this person again
    const uid = String(body.uid || ''); if (!/^[a-f0-9]{24}$/.test(uid)) return json({ error: 'Not found' }, 404);
    const x = (await store.get(`nbx/${me}`)) || { uids: {} }; x.uids[uid] = now;
    const ids = Object.keys(x.uids); if (ids.length > 500) for (const k of ids.sort((a, b) => x.uids[a] - x.uids[b]).slice(0, ids.length - 500)) delete x.uids[k];
    await store.set(`nbx/${me}`, x);
    return json({ ok: true });
  }
  // action === 'nearby': update my position (if I sent one) and list the people around me
  if (!user.nearby?.on) return json({ on: false, people: [] });
  const loc = cleanLoc(body.loc);
  let mine = loc && loc.acc <= MAX_ACC ? await place(store, me, loc, now) : await store.get(`nlc/${me}`);
  if (!mine?.key || now - mine.at > NEAR_FRESH_MS) return json({ on: true, needLoc: true, people: [] });
  const [hidden, ...cells] = await Promise.all([store.get(`nbx/${me}`), ...cellsAround(mine).map(c => store.list(`nl/${c}/`))]);
  const keys = cells.flat().filter(k => !k.endsWith('/' + me));
  const near = (await Promise.all(keys.map(k => store.get(k)))).filter(p => p && now - p.at < NEAR_FRESH_MS)
    .map(p => ({ ...p, d: distanceM(mine, p) })).filter(p => p.d <= NEAR_M && !hidden?.uids?.[p.uid]).sort((a, b) => a.d - b.d).slice(0, 40);
  const people = (await Promise.all(near.map(async p => {
    const [u, rel] = await Promise.all([store.get(`u/${p.uid}`), store.get(`fr/${me}/${p.uid}`)]);
    if (!u || !u.nearby?.on || rel) return null;              // friends and pending requests show in their own lists
    return { uid: u.uid, name: u.name, username: u.username, photo: u.photo || null, status: activeStatus(u.status), dist: distText(p.d), lastSeen: lastSeenOf ? await lastSeenOf(store, u.uid) : 0 };
  }))).filter(Boolean).slice(0, 20);
  return json({ on: true, people });
}
// hourly: drop positions nobody has refreshed for a day
export async function cleanNearby(store, now = Date.now()) {
  for (const k of await store.list('nl/')) { const v = await store.get(k); if (!v || now - (v.at || 0) > 24 * 3600_000) { await store.del(k); if (v?.uid) { const c = await store.get(`nlc/${v.uid}`); if (c?.key === k) await store.del(`nlc/${v.uid}`); } } }
}
