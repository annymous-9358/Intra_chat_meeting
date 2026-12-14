// Sign in with Google: the app gets an ID token from Google (web button or Android's account picker) and we check it
// here — Google's signature, our client ID, not expired, a verified email — then sign in the account linked to that
// Google account, link it to the signed-in account, or start a new account (the person picks a username first).
import crypto from 'node:crypto';
import { json, clean } from './core.mjs';

const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
let certCache = { at: 0, keys: [] }, fetchImpl = (...a) => fetch(...a);
export const _setGoogleFetch = f => { fetchImpl = f; certCache = { at: 0, keys: [] }; };
const b64u = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

async function googleKeys(force = false) {
  if (!force && certCache.keys.length && Date.now() - certCache.at < 6 * 3600_000) return certCache.keys;
  const r = await fetchImpl(CERTS); if (!r.ok) throw new Error('Google keys unavailable');
  certCache = { at: Date.now(), keys: (await r.json()).keys || [] };
  return certCache.keys;
}
// → the token's claims, or null when it isn't a valid Google sign-in for one of our client IDs
export async function verifyGoogleToken(token, clientIds, now = Date.now()) {
  const parts = String(token || '').split('.'); if (parts.length !== 3 || !clientIds.length) return null;
  let head, claims; try { head = JSON.parse(b64u(parts[0])); claims = JSON.parse(b64u(parts[1])); } catch { return null; }
  if (head.alg !== 'RS256') return null;
  let jwk = (await googleKeys()).find(k => k.kid === head.kid);
  if (!jwk) jwk = (await googleKeys(true)).find(k => k.kid === head.kid);      // Google rotated its keys
  if (!jwk) return null;
  const key = await crypto.webcrypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const good = await crypto.webcrypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!good) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)) return null;
  if (!clientIds.includes(claims.aud)) return null;
  if (!(claims.exp * 1000 > now - 60_000) || !(claims.iat * 1000 < now + 300_000)) return null;
  if (!claims.sub || !claims.email || claims.email_verified === false || claims.email_verified === 'false') return null;
  return claims;
}

// a username suggestion from the Google name / email: "priya.sharma" → free one like "priya.sharma2"
export async function suggestUsername(store, claims) {
  const base = (String(claims.email || '').split('@')[0] || String(claims.name || 'user')).toLowerCase().replace(/[^a-z0-9_.]/g, '').replace(/^[._]+|[._]+$/g, '').slice(0, 16) || 'user';
  const stem = base.length >= 3 ? base : (base + 'user').slice(0, 6);
  for (let i = 0; i < 30; i++) { const u = i ? `${stem}${i + 1}` : stem; if (!(await store.get(`un/${u}`))) return u; }
  return stem + crypto.randomInt(100, 999);
}

export async function googleRoute(action, { store, req, body, user, clientIds, newSession, publicUser, accountInfo, deviceLabel, notify, where, USERNAME }) {
  const now = Date.now();
  if (action === 'config') return json({ googleClientId: clientIds[0] || null });
  if (!clientIds.length) return json({ error: 'Google sign-in isn’t set up yet' }, 503);
  if (action === 'google-unlink') {
    if (!user) return json({ error: 'Please sign in', code: 'auth' }, 401);
    if (!user.pw) return json({ error: 'Set a password first — otherwise you couldn’t sign in any more' }, 400);
    if (user.google) await store.del(`gg/${user.google.sub}`);
    user.google = null; await store.set(`u/${user.uid}`, user);
    return json({ ok: true, account: accountInfo(user) });
  }
  if (action === 'google-signup') {           // finish a new account started with Google: the person picked a username
    const t = /^[a-f0-9]{32}$/.test(String(body.ticket || '')) && await store.get(`gt/${body.ticket}`);
    if (!t || now - t.at > 15 * 60_000) return json({ error: 'That took too long — tap “Continue with Google” again' }, 400);
    const username = clean(body.username, 20).toLowerCase().replace(/^@/, '');
    const name = clean(body.name, 24).replace(/\s+/g, ' ') || clean(t.name, 24) || username;
    if (!USERNAME.test(username)) return json({ error: 'Usernames are 3–20 characters: letters, numbers, dots or underscores', field: 'username' }, 400);
    if (await store.get(`un/${username}`)) return json({ error: 'That username is taken — try another', field: 'username' }, 409);
    if (await store.get(`gg/${t.sub}`)) return json({ error: 'This Google account already has an Intra Chat account — sign in instead' }, 409);
    const uid = crypto.randomBytes(12).toString('hex');
    const u = { uid, username, name, pw: null, created: now, google: { sub: t.sub, email: t.email } };
    await Promise.all([store.set(`u/${uid}`, u), store.set(`un/${username}`, { uid }), store.set(`gg/${t.sub}`, { uid }), store.del(`gt/${body.ticket}`)]);
    return json({ token: await newSession(store, uid, req, { app: !!body.app, where }), user: publicUser(u), account: accountInfo(u) });
  }
  if (action !== 'google') return json({ error: 'Not found' }, 404);
  const claims = await verifyGoogleToken(body.credential, clientIds, now).catch(() => null);
  if (!claims) return json({ error: 'Google sign-in didn’t work — try again' }, 401);
  const linked = await store.get(`gg/${claims.sub}`), owner = linked && await store.get(`u/${linked.uid}`);
  if (body.link) {                             // Settings → link Google to the signed-in account
    if (!user) return json({ error: 'Please sign in', code: 'auth' }, 401);
    if (owner && owner.uid !== user.uid) return json({ error: `That Google account is already linked to @${owner.username}` }, 409);
    if (user.google && user.google.sub !== claims.sub) await store.del(`gg/${user.google.sub}`);
    user.google = { sub: claims.sub, email: claims.email };
    await Promise.all([store.set(`u/${user.uid}`, user), store.set(`gg/${claims.sub}`, { uid: user.uid })]);
    return json({ ok: true, account: accountInfo(user) });
  }
  if (owner) {                                 // sign in
    const token = await newSession(store, owner.uid, req, { app: !!body.app, where });
    if (notify) await notify(owner.uid, { type: 'signin', title: 'New sign-in to your account', body: `${deviceLabel(req, !!body.app)} with Google${where ? ' · ' + where : ''} — not you? Tap to sign it out`, url: `/#/security?s=${crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)}` });
    return json({ token, user: publicUser(owner), account: accountInfo(owner) });
  }
  // new here: hold the Google details for a few minutes while they choose a username
  const ticket = crypto.randomBytes(16).toString('hex');
  await store.set(`gt/${ticket}`, { sub: claims.sub, email: claims.email, name: claims.name || '', at: now });
  return json({ needUsername: true, ticket, name: clean(claims.name || '', 24), email: claims.email, suggestion: await suggestUsername(store, claims) });
}
