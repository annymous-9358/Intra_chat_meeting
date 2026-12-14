// Forgot password: approve on a signed-in phone, or a one-time recovery code.
import crypto from 'node:crypto';
import { handle } from '../../lib/chat.mjs';
import { _setFcmFetch } from '../../lib/push.mjs';
import { ok, memStore } from '../helpers.mjs';
const { m, store } = memStore();
const pushes = [];
_setFcmFetch(async (url, init) => { if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })); pushes.push(JSON.parse(init.body).message); return new Response('{}'); });
await store.set('cfg/fcm', { projectId: 'p', clientEmail: 'x@p.iam.gserviceaccount.com', privateKey: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const call = async (route, body = {}, tok, h = {}) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: { ...(tok ? { authorization: 'Bearer ' + tok, 'x-chat-device': 'a'.repeat(32) } : {}), ...h }, body: JSON.stringify(body) }), store, {}); return [r.status, await r.json()]; };
let s, d;
[, d] = await call('auth/signup', { username: 'ravi', name: 'Ravi', password: 'old-pass-word-1' }); const phone = d.token;
await call('push/native', { room: 'general', token: 'tok-ravi-' + 'x'.repeat(30), platform: 'android' }, phone);
const other = (await call('auth/login', { username: 'ravi', password: 'old-pass-word-1' }))[1].token;
// --- approve on the phone ---
pushes.length = 0;
[s, d] = await call('auth/reset-request', { username: '@Ravi' }); const { id, secret } = d;
ok(s === 200 && d.devices === 2 && id && secret, 'reset request goes to the signed-in devices');
await new Promise(r => setTimeout(r, 50));
ok(pushes.some(p => JSON.stringify(p).includes('/#/reset/' + id)), 'the phone gets a notification to approve');
[, d] = await call('auth/reset-status', { id, secret }); ok(d.status === 'pending', 'waiting for approval');
[s] = await call('auth/reset-complete', { id, secret, newPassword: 'new-pass-word-2' }); ok(s === 403, 'can’t set a password before approval');
[s] = await call('auth/reset-status', { id, secret: 'x'.repeat(48) }); ok(s === 404, 'someone without the secret can’t follow the request');
[, d] = await call('auth/reset-pending', {}, phone); ok(d.reset?.id === id && d.reset.label, 'the phone sees the pending request (in-app)');
[s, d] = await call('auth/reset-decide', { id, approve: true }, phone); ok(d.status === 'approved', 'approved on the phone');
[, d] = await call('auth/reset-status', { id, secret }); ok(d.status === 'approved', 'the new device sees it approved');
[s, d] = await call('auth/reset-complete', { id, secret, newPassword: 'qwerty123' }); ok(s === 400, 'new password must be strong');
[s, d] = await call('auth/reset-complete', { id, secret, newPassword: 'new-pass-word-2' }); ok(s === 200 && d.token, 'new password set and signed in');
ok((await call('auth/me', {}, phone))[0] === 200 && (await call('auth/me', {}, other))[0] === 401, 'the approving phone stays signed in; other devices are signed out');
ok((await call('auth/login', { username: 'ravi', password: 'new-pass-word-2' }))[0] === 200 && (await call('auth/login', { username: 'ravi', password: 'old-pass-word-1' }))[0] === 401, 'only the new password works');
[s] = await call('auth/reset-complete', { id, secret, newPassword: 'another-pass-3' }); ok(s === 404, 'a request can only be used once');
// denied
[, d] = await call('auth/reset-request', { username: 'ravi' }); await call('auth/reset-decide', { id: d.id, approve: false }, phone);
[, d] = await call('auth/reset-status', { id: d.id, secret: d.secret }); ok(d.status === 'denied', 'deny works');
// expiry
[, d] = await call('auth/reset-request', { username: 'ravi' }); { const v = m.get('rr/' + d.id); v.at -= 16 * 60_000; m.set('rr/' + d.id, v); }
[, d] = await call('auth/reset-status', { id: d.id, secret: d.secret }); ok(d.status === 'expired', 'requests expire after 15 minutes');
// another account can't approve
[, d] = await call('auth/signup', { username: 'sona', name: 'Sona', password: 'green-kite-55' }); const sona = d.token;
[, d] = await call('auth/reset-request', { username: 'ravi' }); [s] = await call('auth/reset-decide', { id: d.id, approve: true }, sona); ok(s === 404, 'only your own devices can approve');
[s] = await call('auth/reset-request', { username: 'ravi' }); [s, d] = await call('auth/reset-request', { username: 'ravi' }); ok(s === 429, 'reset requests are rate limited');
// --- recovery codes ---
[s] = await call('auth/recovery-codes', { password: 'wrong' }, phone); ok(s === 401, 'creating codes needs your password');
const newest = (await call('auth/login', { username: 'ravi', password: 'new-pass-word-2' }))[1].token;
[s, d] = await call('auth/recovery-codes', { password: 'new-pass-word-2' }, newest); const codes = d.codes;
ok(codes.length === 8 && codes.every(c => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c)) && d.account.recoveryLeft === 8, '8 one-time recovery codes');
ok(!JSON.stringify([...m.values()]).includes(codes[0].replace('-', '')), 'codes are stored hashed only');
[, d] = await call('auth/me', {}, newest); ok(d.account.recoverySet && d.account.recoveryLeft === 8 && d.account.hasPassword, 'account info for Settings');
[s, d] = await call('auth/reset-code', { username: 'ravi', code: 'aaaaa-bbbbb', newPassword: 'code-pass-word' }); ok(s === 401 && d.field === 'code', 'wrong code refused');
[s, d] = await call('auth/reset-code', { username: 'ravi', code: codes[0].toUpperCase(), newPassword: 'code-pass-word' }); ok(s === 200 && d.token && d.codesLeft === 7, 'a recovery code resets the password (any case) and signs in');
ok((await call('auth/me', {}, newest))[0] === 401, 'a code reset signs out every other device');
[s] = await call('auth/reset-code', { username: 'ravi', code: codes[0], newPassword: 'code-pass-word2' }); ok(s === 401, 'each code works once');
for (let i = 0; i < 5; i++) await call('auth/reset-code', { username: 'ravi', code: 'zzzzz-zzzz' + i, newPassword: 'x-pass-word-9' }, null, { 'cf-connecting-ip': '7.7.7.7' });
[s] = await call('auth/reset-code', { username: 'ravi', code: codes[1], newPassword: 'x-pass-word-9' }, null, { 'cf-connecting-ip': '7.7.7.7' }); ok(s === 429, 'code guessing is locked out');
// no signed-in device → recovery code route
[, d] = await call('auth/signup', { username: 'tara', name: 'Tara', password: 'red-lamp-66' }); await call('auth/logout', {}, d.token);
[, d] = await call('auth/reset-request', { username: 'tara' }); ok(d.devices === 0 && d.codes === 0 && !d.id, 'with no signed-in device it says so (use a code)');
