// Accounts: usernames, passwords (scrypt), sessions and devices.
import crypto from 'node:crypto';
import { LOCAL_FILE, clean, json, sleep } from './core.mjs';
import { googleRoute } from './google.mjs';

export const deviceId = secret => typeof secret === 'string' && /^[a-f0-9]{32,64}$/.test(secret)
  ? crypto.createHash('sha256').update(secret).digest('hex').slice(0, 24) : null;


// ---------- Accounts ----------
// People sign up with a username, a display name and a password. A session token (kept in the browser) proves who
// they are; the server fills in names itself, so nobody can post as someone else. Passwords are scrypt-hashed.
export const USERNAME = /^[a-z0-9_.]{3,20}$/;
export const ID = /^[a-f0-9]{24}$/;
export const sha256 = v => crypto.createHash('sha256').update(String(v)).digest('hex');
export const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(String(pw), salt, 32).toString('hex') });
export const checkPassword = (pw, rec) => !!rec && crypto.timingSafeEqual(Buffer.from(hashPassword(pw, rec.salt).hash, 'hex'), Buffer.from(rec.hash, 'hex'));
// A status ("🏖️ On leave") disappears by itself after its end time
export const activeStatus = st => st && (st.emoji || st.text) && (!st.until || st.until > Date.now()) ? { emoji: st.emoji || '', text: st.text || '', until: st.until || 0 } : null;
export const publicUser = u => u && { uid: u.uid, username: u.username, name: u.name, photo: u.photo || null, about: u.about || '', status: activeStatus(u.status) };
export const bearer = req => (req.headers.get('authorization') || '').match(/^Bearer ([a-f0-9]{64})$/)?.[1] || null;
// ---------- Sessions (one per signed-in device) ----------
// ss/<sha256(token)> = { uid, at (created), last (last used, updated hourly), label ("Chrome on Android"), where }
// sx/<uid> = { list: [hash…] } lets Settings show every signed-in device and sign them out. Unused for 90 days → ended.
export const SESSION_IDLE_MS = 90 * 864e5;
export const LINK_MS = 2 * 60_000;           // a link-a-device code lasts this long
const sessionIndex = async (store, uid) => (await store.get(`sx/${uid}`))?.list || [];
async function indexSession(store, uid, h, add = true) {
  const list = await sessionIndex(store, uid), has = list.includes(h);
  if (add === has) return;
  await store.set(`sx/${uid}`, { list: add ? [...list, h].slice(-50) : list.filter(x => x !== h) });
}
export async function sessionUser(store, req, now = Date.now()) {
  const t = bearer(req); if (!t) return null;
  const h = sha256(t), s = await store.get(`ss/${h}`); if (!s?.uid) return null;
  if (now - (s.last || s.at || 0) > SESSION_IDLE_MS) { await store.del(`ss/${h}`); await indexSession(store, s.uid, h, false); return null; }
  const u = await store.get(`u/${s.uid}`);
  if (u && now - (s.last || 0) > 3600_000) {                // note "last used" at most hourly (one write), and index older sessions
    await store.set(`ss/${h}`, { ...s, last: now, label: s.label || deviceLabel(req) });
    if (!s.last) await indexSession(store, s.uid, h);
  }
  if (!u) return null;
  // which session this request came from (never stored; a copy, as some stores hand out a shared object)
  return Object.defineProperty({ ...u }, '_sid', { value: h, enumerable: false });
}
export async function newSession(store, uid, req = null, extra = {}) {
  const t = crypto.randomBytes(32).toString('hex'), h = sha256(t), now = Date.now();
  await store.set(`ss/${h}`, { uid, at: now, last: now, label: extra.label || (req ? deviceLabel(req, extra.app) : ''), where: extra.where || '', ...(extra.linked ? { linked: true } : {}) });
  await indexSession(store, uid, h);
  return t;
}
// sign out every device except `keep` (a session hash)
export async function endSessions(store, uid, keep = null) {
  const list = await sessionIndex(store, uid);
  await Promise.all(list.filter(h => h !== keep).map(h => store.del(`ss/${h}`)));
  await store.set(`sx/${uid}`, { list: keep && list.includes(keep) ? [keep] : [] });
}
// "Chrome on Android", "Intra Chat app on Android", "Safari on iPhone"…
export function deviceLabel(req, app = false) {
  const ua = req?.headers?.get?.('user-agent') || '';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /CrOS/.test(ua) ? 'ChromeOS' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
  if (app || /; wv\)/.test(ua)) return `Intra Chat app${os ? ' on ' + os : ''}`;
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  return os ? `${br} on ${os}` : br;
}
// ---------- Passwords ----------
export const PW_MIN = 8;
const COMMON = new Set(('password password1 password12 password123 12345678 123456789 1234567890 0123456789 11111111 00000000 12341234 11223344 87654321 '
  + 'qwerty123 qwertyuiop qwerty12 1q2w3e4r 1q2w3e4r5t zaq12wsx asdfghjk asdfasdf iloveyou iloveyou1 sunshine princess football baseball '
  + 'welcome1 welcome123 letmein1 admin123 administrator abc12345 abcd1234 a1b2c3d4 trustno1 passw0rd p@ssw0rd p@ssword superman batman123 '
  + 'whatever dragon123 monkey123 master123 shadow123 michael1 jennifer computer internet starwars freedom1 secret123 changeme '
  + 'india123 india@123 bharat123 krishna1 sairam123 omsairam ganesh123 jaishreeram 9876543210 indiachat intrachat').split(' '));
export function passwordProblem(pw, { username = '', name = '' } = {}) {
  if (typeof pw !== 'string' || pw.length < PW_MIN) return `Use a password of at least ${PW_MIN} characters`;
  if (pw.length > 128) return 'That password is too long (128 characters at most)';
  const low = pw.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(pw) || /^(0123456789|1234567890|abcdefgh)/.test(low)) return 'That password is too easy to guess — try a few words together';
  if (username && low.includes(username.toLowerCase())) return 'Don’t use your username in your password';
  const first = name.trim().split(/\s+/)[0]?.toLowerCase();
  if (first && first.length >= 4 && low === first + low.slice(first.length) && /^\d*$/.test(low.slice(first.length))) return 'That password is too easy to guess — try a few words together';
  return null;
}
export const clientIp = req => (req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '').split(',')[0].trim().slice(0, 45) || 'unknown';

export async function authRoute(action, { store, req, body, user, notify = null, bump = null, country = '', googleClientIds = [] }) {
  const now = Date.now(), where = country && /^[A-Z]{2}$/.test(country) ? regionName(country) : '';
  if (action === 'config' || action.startsWith('google')) return googleRoute(action, { store, req, body, user, clientIds: googleClientIds, newSession, publicUser, accountInfo, deviceLabel, notify, where, USERNAME });
  if (action === 'signup') {
    const username = clean(body.username, 20).toLowerCase();
    const name = clean(body.name, 24).replace(/\s+/g, ' ');
    const password = typeof body.password === 'string' ? body.password : '';
    if (!USERNAME.test(username)) return json({ error: 'Usernames are 3–20 characters: letters, numbers, dots or underscores', field: 'username' }, 400);
    if (!name) return json({ error: 'Enter the name people will see', field: 'name' }, 400);
    { const bad = passwordProblem(password, { username, name }); if (bad) return json({ error: bad, field: 'password' }, 400); }
    if (await store.get(`un/${username}`)) return json({ error: 'That username is taken — try another', field: 'username' }, 409);
    const uid = crypto.randomBytes(12).toString('hex');
    const u = { uid, username, name, pw: hashPassword(password), created: now };
    await store.set(`u/${uid}`, u);
    await store.set(`un/${username}`, { uid });
    return json({ token: await newSession(store, uid, req, { app: !!body.app, where }), user: publicUser(u) });
  }
  if (action === 'login') {
    const username = clean(body.username, 20).toLowerCase().replace(/^@/, '');
    // Wrong passwords: 5 from one network locks that network out for 15 minutes (not you everywhere else);
    // 30 from anywhere in an hour slows everyone down for 15 minutes. "Forgot password" always works.
    const ipKey = `lf/${username}/${sha256(clientIp(req)).slice(0, 16)}`, allKey = `lf/${username}`;
    const [lf, la] = await Promise.all([store.get(ipKey), store.get(allKey)]);
    if ((lf?.until || 0) > now || (la?.until || 0) > now) return json({ error: 'Too many wrong attempts — try again in 15 minutes, or use “Forgot password”', code: 'locked' }, 429);
    const ref = USERNAME.test(username) && await store.get(`un/${username}`);
    const u = ref && await store.get(`u/${ref.uid}`);
    if (!u || !u.pw || !checkPassword(String(body.password || ''), u.pw)) {
      await sleep(400);
      const fresh = x => x && now - (x.at || 0) < 3600_000 ? x : { n: 0, at: now };
      const a = fresh(lf), b = fresh(la); a.n++; b.n++;
      await Promise.all([store.set(ipKey, { ...a, until: a.n >= 5 ? now + 15 * 60_000 : 0 }), store.set(allKey, { ...b, until: b.n >= 30 ? now + 15 * 60_000 : 0 })]);
      return json({ error: u && !u.pw ? 'This account signs in with Google — tap “Continue with Google”' : 'Wrong username or password', field: 'password' }, 401);
    }
    if (lf) await store.del(ipKey);
    const token = await newSession(store, u.uid, req, { app: !!body.app, where });
    if (notify) await notify(u.uid, { type: 'signin', title: 'New sign-in to your account', body: `${deviceLabel(req, !!body.app)}${where ? ' · ' + where : ''} — not you? Tap to sign it out`, url: `/#/security?s=${sha256(token).slice(0, 16)}` });
    return json({ token, user: publicUser(u) });
  }
  // ---------- Forgot password ----------
  // 1) Approve on a signed-in phone: this device asks, your phone gets a notification, you tap Approve, then this
  //    device sets a new password. 2) Recovery code: one of 8 one-time codes saved earlier.
  const lockKeys = un => [`lf/${un}/${sha256(clientIp(req)).slice(0, 16)}`, `lf/${un}`];
  const locked = async un => { const [a, b] = await Promise.all(lockKeys(un).map(k => store.get(k))); return (a?.until || 0) > now || (b?.until || 0) > now; };
  const strike = async un => { const [ka, kb] = lockKeys(un); const [a0, b0] = await Promise.all([store.get(ka), store.get(kb)]); const f = x => x && now - (x.at || 0) < 3600_000 ? x : { n: 0, at: now }; const a = f(a0), b = f(b0); a.n++; b.n++; await Promise.all([store.set(ka, { ...a, until: a.n >= 5 ? now + 15 * 60_000 : 0 }), store.set(kb, { ...b, until: b.n >= 30 ? now + 15 * 60_000 : 0 })]); };
  const userByName = async raw => { const un = clean(raw, 21).toLowerCase().replace(/^@/, ''); const ref = USERNAME.test(un) && await store.get(`un/${un}`); return [un, ref && await store.get(`u/${ref.uid}`)]; };
  if (action === 'reset-request') {
    const [un, u] = await userByName(body.username);
    if (!u) return json({ error: 'No account with that username', field: 'username' }, 404);
    const devices = (await sessionIndex(store, u.uid)).length, codes = (u.rc || []).filter(c => !c.used).length;
    if (!devices) return json({ devices: 0, codes });
    const rl = (await store.get(`rq/${u.uid}`)) || { n: 0, at: now }; if (now - rl.at > 3600_000) { rl.n = 0; rl.at = now; }
    if (rl.n >= 5) return json({ error: 'Too many reset requests — try again in an hour, or use a recovery code', code: 'rate' }, 429);
    rl.n++; await store.set(`rq/${u.uid}`, rl);
    const id = crypto.randomBytes(9).toString('hex'), secret = crypto.randomBytes(24).toString('hex');
    const label = deviceLabel(req, !!body.app);
    await Promise.all([store.set(`rr/${id}`, { uid: u.uid, at: now, sh: sha256(secret), status: 'pending', label, where }), store.set(`rrp/${u.uid}`, { id, at: now })]);
    if (notify) await notify(u.uid, { type: 'reset', title: 'Password reset request', body: `${label}${where ? ' · ' + where : ''} wants to reset your password. Tap to approve or deny.`, url: `/#/reset/${id}` });
    if (bump) bump(u.uid, { reset: id });
    return json({ id, secret, devices, codes, username: un });
  }
  if (action === 'reset-status' || action === 'reset-complete') {
    const id = String(body.id || ''), rr = /^[a-f0-9]{18}$/.test(id) && await store.get(`rr/${id}`);
    if (!rr || rr.sh !== sha256(String(body.secret || ''))) return json({ error: 'This reset request has expired — start again' }, 404);
    const status = now - rr.at > 15 * 60_000 ? 'expired' : rr.status;
    if (action === 'reset-status') return json({ status });
    if (status !== 'approved') return json({ error: status === 'denied' ? 'The reset was denied on your phone' : status === 'expired' ? 'This reset request has expired — start again' : 'Approve the request on your phone first' }, 403);
    const u = await store.get(`u/${rr.uid}`); if (!u) return json({ error: 'Account not found' }, 404);
    { const bad = passwordProblem(String(body.newPassword || ''), u); if (bad) return json({ error: bad, field: 'newPassword' }, 400); }
    u.pw = hashPassword(String(body.newPassword)); await store.set(`u/${u.uid}`, u);
    await Promise.all([store.del(`rr/${id}`), store.del(`rrp/${u.uid}`), store.del(`lf/${u.username}`)]);
    await endSessions(store, u.uid, rr.by);                   // the phone that approved stays signed in
    const token = await newSession(store, u.uid, req, { app: !!body.app, where });
    if (notify) await notify(u.uid, { type: 'signin', title: 'Your password was changed', body: `Reset from ${deviceLabel(req, !!body.app)}. Other devices were signed out.`, url: '/#/security' });
    return json({ token, user: publicUser(u) });
  }
  if (action === 'reset-code') {                    // recovery code + new password → signed in
    const [un, u] = await userByName(body.username);
    if (await locked(un)) return json({ error: 'Too many wrong attempts — try again in 15 minutes', code: 'locked' }, 429);
    const code = String(body.code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const hit = u && code.length === 10 && (u.rc || []).find(c => !c.used && crypto.timingSafeEqual(Buffer.from(c.h, 'hex'), Buffer.from(sha256('rc:' + code), 'hex')));
    if (!hit) { await sleep(400); await strike(un); return json({ error: 'That recovery code isn’t right (or was already used)', field: 'code' }, 401); }
    { const bad = passwordProblem(String(body.newPassword || ''), u); if (bad) return json({ error: bad, field: 'newPassword' }, 400); }
    hit.used = now; u.pw = hashPassword(String(body.newPassword)); await store.set(`u/${u.uid}`, u);
    await store.del(`lf/${un}`); await endSessions(store, u.uid);
    const token = await newSession(store, u.uid, req, { app: !!body.app, where });
    return json({ token, user: publicUser(u), codesLeft: u.rc.filter(c => !c.used).length });
  }
  // ---------- Link a device (like WhatsApp Web) ----------
  // The website shows a QR code (and a short code); the phone app, already signed in, scans it and approves, and the
  // website is signed in to that account. Each code lasts 2 minutes and works once.
  if (action === 'link-start') {
    const id = crypto.randomBytes(8).toString('hex'), secret = crypto.randomBytes(24).toString('hex');
    const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let code = '';
    for (let i = 0; i < 5 && (!code || await store.get(`lkc/${code}`)); i++) code = Array.from({ length: 8 }, () => ABC[crypto.randomInt(ABC.length)]).join('');
    const label = deviceLabel(req, !!body.app);
    await Promise.all([store.set(`lk/${id}`, { sh: sha256(secret), code, at: now, label, where, status: 'waiting' }), store.set(`lkc/${code}`, { id, at: now })]);
    return json({ id, secret, code, url: `${new URL(req.url).origin}/#/link/${id}`, expiresIn: LINK_MS });
  }
  if (action === 'link-status') {
    const id = String(body.id || ''), lk = /^[a-f0-9]{16}$/.test(id) && await store.get(`lk/${id}`);
    if (!lk || lk.sh !== sha256(String(body.secret || ''))) return json({ status: 'expired' });
    if (lk.status === 'linked') {                 // hand the new session over once
      await Promise.all([store.del(`lk/${id}`), store.del(`lkc/${lk.code}`)]);
      const u = await store.get(`u/${lk.uid}`);
      return u ? json({ status: 'linked', token: lk.token, user: publicUser(u) }) : json({ status: 'expired' });
    }
    if (now - lk.at > LINK_MS) return json({ status: 'expired' });
    return json({ status: lk.status });            // waiting | scanned | denied
  }
  if (action === 'invite-info') {          // who sent this invite link (shown on the sign-up screen)
    const code = String(body.code || ''); const ref = /^[A-Za-z0-9]{8}$/.test(code) && await store.get(`ivc/${code}`);
    const u = ref && await store.get(`u/${ref.uid}`);
    return u ? json({ name: u.name, username: u.username, photo: u.photo || null }) : json({ error: 'This invite link has expired' }, 404);
  }
  if (!user) return json({ error: 'Please sign in', code: 'auth' }, 401);
  if (action === 'me') return json({ user: publicUser(user), account: accountInfo(user) });
  if (action === 'link-info' || action === 'link-approve') {
    const raw = String(body.code || body.id || '').trim();
    const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let id = /^[a-f0-9]{16}$/.test(raw) ? raw : (raw.match(/#\/link\/([a-f0-9]{16})/) || [])[1];
    if (!id && code.length === 8) {
      const rl = (await store.get(`lkr/${user.uid}`)) || { n: 0, at: now }; if (now - rl.at > 600_000) { rl.n = 0; rl.at = now; }
      if (++rl.n > 20) return json({ error: 'Too many tries — wait a few minutes' }, 429);
      await store.set(`lkr/${user.uid}`, rl);
      id = (await store.get(`lkc/${code}`))?.id;
    }
    const lk = id && await store.get(`lk/${id}`);
    if (!lk || now - lk.at > LINK_MS || lk.status === 'linked') return json({ error: 'That code has expired — refresh it on the computer and scan again', code: 'expired' }, 404);
    if (action === 'link-info') {
      if (lk.status === 'waiting') { lk.status = 'scanned'; await store.set(`lk/${id}`, lk); }   // the website shows "Confirm on your phone"
      return json({ id, label: lk.label, where: lk.where, at: lk.at });
    }
    if (!body.approve) { lk.status = 'denied'; await store.set(`lk/${id}`, lk); return json({ ok: true, status: 'denied' }); }
    const token = await newSession(store, user.uid, null, { label: lk.label, where: lk.where, linked: true });
    Object.assign(lk, { status: 'linked', uid: user.uid, token, at: now });
    await store.set(`lk/${id}`, lk);
    if (notify) await notify(user.uid, { type: 'signin', title: 'New device linked', body: `${lk.label}${lk.where ? ' · ' + lk.where : ''} was linked to your account — not you? Tap to sign it out`, url: `/#/security?s=${sha256(token).slice(0, 16)}` });
    return json({ ok: true, status: 'linked', label: lk.label });
  }
  if (action === 'recovery-codes') {               // 8 new one-time codes (the old ones stop working); shown once
    if (user.pw && !checkPassword(String(body.password || ''), user.pw)) return json({ error: 'Your password isn’t right', field: 'password' }, 401);
    const ABC = 'abcdefghjkmnpqrstuvwxyz23456789', codes = Array.from({ length: 8 }, () => Array.from({ length: 10 }, () => ABC[crypto.randomInt(ABC.length)]).join(''));
    user.rc = codes.map(c => ({ h: sha256('rc:' + c) })); user.rcAt = now;
    await store.set(`u/${user.uid}`, user);
    return json({ codes: codes.map(c => `${c.slice(0, 5)}-${c.slice(5)}`), account: accountInfo(user) });
  }
  if (action === 'reset-pending') {                // the reset waiting for this phone to approve
    const p = await store.get(`rrp/${user.uid}`), rr = p && await store.get(`rr/${p.id}`);
    return json({ reset: rr && rr.status === 'pending' && now - rr.at < 15 * 60_000 ? { id: p.id, label: rr.label, where: rr.where, at: rr.at } : null });
  }
  if (action === 'reset-decide') {
    const id = String(body.id || ''), rr = /^[a-f0-9]{18}$/.test(id) && await store.get(`rr/${id}`);
    if (!rr || rr.uid !== user.uid || now - rr.at > 15 * 60_000) return json({ error: 'That request has expired' }, 404);
    if (rr.status !== 'pending') return json({ ok: true, status: rr.status });
    rr.status = body.approve ? 'approved' : 'denied'; rr.by = user._sid || null; rr.decided = now;
    await store.set(`rr/${id}`, rr); if (!body.approve) await store.del(`rrp/${user.uid}`);
    return json({ ok: true, status: rr.status });
  }
  if (action === 'logout') { const t = bearer(req); if (t) { await store.del(`ss/${sha256(t)}`); await indexSession(store, user.uid, sha256(t), false); } return json({ ok: true }); }
  // Signed-in devices: list them, sign one out, or sign out all the others
  if (action === 'sessions') {
    const list = await sessionIndex(store, user.uid);
    const rows = (await Promise.all(list.map(async h => { const x = await store.get(`ss/${h}`); return x?.uid === user.uid ? { id: h.slice(0, 16), label: x.label || 'Unknown device', where: x.where || '', created: x.at || 0, last: x.last || x.at || 0, current: h === user._sid } : null; }))).filter(Boolean);
    if (rows.length !== list.length) await store.set(`sx/${user.uid}`, { list: list.filter(h => rows.some(x => x.id === h.slice(0, 16))) });
    if (!rows.some(x => x.current) && user._sid) rows.push({ id: user._sid.slice(0, 16), label: deviceLabel(req), where: '', created: 0, last: now, current: true });
    return json({ sessions: rows.sort((a, b) => (b.current - a.current) || b.last - a.last) });
  }
  if (action === 'session-end') {
    const id = String(body.id || ''); if (!/^[a-f0-9]{16}$/.test(id)) return json({ error: 'Not found' }, 404);
    const h = (await sessionIndex(store, user.uid)).find(x => x.startsWith(id));
    if (!h) return json({ error: 'That device is already signed out' }, 404);
    if (h === user._sid) return json({ error: 'To sign out this device, use Sign out' }, 400);
    await store.del(`ss/${h}`); await indexSession(store, user.uid, h, false);
    return json({ ok: true });
  }
  if (action === 'sessions-end-others') { await endSessions(store, user.uid, user._sid); return json({ ok: true }); }
  if (action === 'update') {
    if (body.about !== undefined) user.about = clean(body.about, 140);
    if (body.status !== undefined) {
      const st = body.status;
      user.status = st && (st.emoji || st.text) ? { emoji: clean(st.emoji, 20), text: clean(st.text, 60), until: Math.max(0, Math.min(Number(st.until) || 0, 8.64e15)) } : null;
    }
    if (body.photo === null && user.photo) {
      const id = user.photo.match(LOCAL_FILE)?.[1]; if (id) await store.delFile(`f/${id}`);
      user.photo = null;
    }
    if (body.name !== undefined) {
      const name = clean(body.name, 24).replace(/\s+/g, ' ');
      if (!name) return json({ error: 'Your name can’t be empty' }, 400);
      user.name = name;
    }
    if (body.newPassword !== undefined) {
      if (user.pw && !checkPassword(String(body.password || ''), user.pw)) return json({ error: 'Your current password isn’t right', field: 'password' }, 401);   // (a Google-only account sets its first password)
      { const bad = passwordProblem(String(body.newPassword), user); if (bad) return json({ error: bad, field: 'newPassword' }, 400); }
      user.pw = hashPassword(body.newPassword);
      await endSessions(store, user.uid, user._sid);             // a new password signs out every other device
    }
    await store.set(`u/${user.uid}`, user);
    return json({ user: publicUser(user) });
  }
  return json({ error: 'Not found' }, 404);
}

const REGIONS = typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
function regionName(cc) { try { return REGIONS?.of(cc) || cc; } catch { return cc; } }
// what Settings needs to know about my own account (never shown to others)
export const accountInfo = u => ({ hasPassword: !!u.pw, google: u.google ? { email: u.google.email } : null, recoveryLeft: (u.rc || []).filter(c => !c.used).length, recoverySet: !!u.rc?.length });
