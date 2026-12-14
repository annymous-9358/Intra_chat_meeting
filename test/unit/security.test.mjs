// Login security: signed-in devices (list / sign out), 90-day expiry, new sign-in alerts, strong passwords, per-network lockout.
import crypto from 'node:crypto';
import { handle } from '../../lib/chat.mjs';
import { _setFcmFetch } from '../../lib/push.mjs';
import { ok, memStore } from '../helpers.mjs';
const { m, store } = memStore();
const pushes = [];
_setFcmFetch(async (url, init) => { if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })); pushes.push(JSON.parse(init.body).message); return new Response('{}'); });
await store.set('cfg/fcm', { projectId: 'p', clientEmail: 'x@p.iam.gserviceaccount.com', privateKey: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const UA = { pc: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', phone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36' };
const call = async (route, body = {}, tok, h = {}) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: { ...(tok ? { authorization: 'Bearer ' + tok, 'x-chat-device': 'a'.repeat(32) } : {}), 'user-agent': UA.pc, ...h }, body: JSON.stringify(body) }), store, { country: 'IN' }); return [r.status, await r.json()]; };
let s, d;
// strong passwords
for (const [pw, why] of [['short1', 'too short'], ['password123', 'common'], ['aaaaaaaaaa', 'repeated'], ['meera2024x', 'has the username'], ['12345678', 'common digits']]) {
  [s, d] = await call('auth/signup', { username: 'meera', name: 'Meera', password: pw }); ok(s === 400 && d.field === 'password', `weak password refused (${why}): ${d.error}`);
}
[s, d] = await call('auth/signup', { username: 'meera', name: 'Meera', password: 'tea-and-rain-7' }, null, { 'user-agent': UA.phone }); ok(s === 200, 'a good password works');
const phone = d.token;
await call('push/native', { room: 'general', token: 'tok-meera-' + 'x'.repeat(30), platform: 'android' }, phone);
// a second device signs in → alert on the first
pushes.length = 0;
[s, d] = await call('auth/login', { username: 'meera', password: 'tea-and-rain-7' }); const pc = d.token;
await new Promise(r => setTimeout(r, 50));
ok(pushes.some(p => /New sign-in/.test(p.data?.title || p.notification?.title || JSON.stringify(p)) && /Chrome on Windows · India/.test(JSON.stringify(p))), 'new sign-in alert names the device and country');
// devices list
[, d] = await call('auth/sessions', {}, phone);
ok(d.sessions.length === 2 && d.sessions[0].current && d.sessions[0].label === 'Intra Chat app on Android' && d.sessions[1].label === 'Chrome on Windows' && d.sessions[1].where === 'India', 'Settings lists both devices (this one first)');
const pcId = d.sessions[1].id;
[s] = await call('auth/session-end', { id: d.sessions[0].id }, phone); ok(s === 400, 'can’t end this device from the list (use Sign out)');
[s] = await call('auth/session-end', { id: pcId }, phone); ok(s === 200, '“Not me” signs the other device out');
[s] = await call('auth/me', {}, pc); ok(s === 401, '…and that device is signed out');
// sign out all others
const t2 = (await call('auth/login', { username: 'meera', password: 'tea-and-rain-7' }))[1].token, t3 = (await call('auth/login', { username: 'meera', password: 'tea-and-rain-7' }))[1].token;
await call('auth/sessions-end-others', {}, phone);
ok((await call('auth/me', {}, t2))[0] === 401 && (await call('auth/me', {}, t3))[0] === 401 && (await call('auth/me', {}, phone))[0] === 200, 'sign out all other devices keeps this one');
// password change signs out others
const t4 = (await call('auth/login', { username: 'meera', password: 'tea-and-rain-7' }))[1].token;
[s, d] = await call('auth/update', { password: 'tea-and-rain-7', newPassword: '123456789' }, phone); ok(s === 400, 'new password must be strong too');
[s] = await call('auth/update', { password: 'tea-and-rain-7', newPassword: 'mango-bus-river' }, phone); ok(s === 200, 'password changed');
ok((await call('auth/me', {}, t4))[0] === 401 && (await call('auth/me', {}, phone))[0] === 200, 'changing the password signs out the other devices');
ok(!JSON.stringify(m.get(`u/${(await call('auth/me', {}, phone))[1].user.uid}`)).includes('_sid'), 'session id is never stored on the account');
// 90 days unused → ended
const t5 = (await call('auth/login', { username: 'meera', password: 'mango-bus-river' }))[1].token;
const k5 = 'ss/' + crypto.createHash('sha256').update(t5).digest('hex'); const v5 = m.get(k5); v5.last -= 91 * 864e5; m.set(k5, v5);
ok((await call('auth/me', {}, t5))[0] === 401 && !m.has(k5), 'a session unused for 90 days ends');
// lockout: per network, so an attacker can't lock the owner out everywhere
const ip = a => ({ 'cf-connecting-ip': a });
for (let i = 0; i < 5; i++) await call('auth/login', { username: 'meera', password: 'guess' + i }, null, ip('9.9.9.9'));
[s, d] = await call('auth/login', { username: 'meera', password: 'mango-bus-river' }, null, ip('9.9.9.9')); ok(s === 429 && d.code === 'locked', 'the guessing network is locked out');
[s] = await call('auth/login', { username: 'meera', password: 'mango-bus-river' }, null, ip('1.2.3.4')); ok(s === 200, 'the owner on another network can still sign in');
for (let i = 0; i < 30; i++) await call('auth/login', { username: 'meera', password: 'g' + i }, null, ip('10.0.0.' + i));
[s] = await call('auth/login', { username: 'meera', password: 'mango-bus-river' }, null, ip('1.2.3.4')); ok(s === 429, 'a spread-out attack slows everyone down for a while');
// old sessions (before this change) still work and get listed once used
const old = crypto.randomBytes(32).toString('hex'); const uid = (await call('auth/me', {}, phone))[1].user.uid;
m.set('ss/' + crypto.createHash('sha256').update(old).digest('hex'), { uid, at: Date.now() - 864e5 });
ok((await call('auth/me', {}, old))[0] === 200, 'an existing session from before still works');
[, d] = await call('auth/sessions', {}, phone); ok(d.sessions.length >= 2, '…and now shows in the devices list');
