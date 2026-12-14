// Sign in with Google: ID token checks, new account with a chosen username, sign-in, linking and unlinking.
import crypto from 'node:crypto';
import { handle } from '../../lib/chat.mjs';
import { _setGoogleFetch, verifyGoogleToken } from '../../lib/google.mjs';
import { ok, memStore } from '../helpers.mjs';
const { m, store } = memStore();
const CID = '123-abc.apps.googleusercontent.com';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
let certFetches = 0;
_setGoogleFetch(async () => { certFetches++; return new Response(JSON.stringify({ keys: [jwk] })); });
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims = {}, { key = privateKey, kid = 'k1' } = {}) => { const now = Math.floor(Date.now() / 1000); const h = b64({ alg: 'RS256', kid, typ: 'JWT' }), p = b64({ iss: 'https://accounts.google.com', aud: CID, sub: '1001', email: 'priya.sharma@gmail.com', email_verified: true, name: 'Priya Sharma', iat: now, exp: now + 3600, ...claims }); return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), key).toString('base64url')}`; };
const call = async (route, body = {}, tok, ids = [CID]) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: tok ? { authorization: 'Bearer ' + tok, 'x-chat-device': 'a'.repeat(32) } : {}, body: JSON.stringify(body) }), store, { googleClientIds: ids }); return [r.status, await r.json()]; };
let s, d;
// token checks
ok(!!(await verifyGoogleToken(idToken(), [CID])), 'a good token passes');
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
for (const [why, tok] of [['forged signature', idToken({}, { key: other })], ['another app', idToken({ aud: 'evil.apps.googleusercontent.com' })], ['expired', idToken({ exp: Math.floor(Date.now() / 1000) - 600 })], ['wrong issuer', idToken({ iss: 'https://evil.example' })], ['unverified email', idToken({ email_verified: false })], ['garbage', 'a.b.c']])
  ok(!(await verifyGoogleToken(tok, [CID]).catch(() => null)), `refused: ${why}`);
ok(certFetches === 1, 'Google’s keys are cached');
[, d] = await call('auth/config'); ok(d.googleClientId === CID, 'the app learns the client ID');
[, d] = await call('auth/config', {}, null, []); ok(d.googleClientId === null, 'no client ID → no Google button');
// new account
[s, d] = await call('auth/google', { credential: idToken({ email: 'x' }, { key: other }) }); ok(s === 401, 'bad token → 401');
[s, d] = await call('auth/google', { credential: idToken() }); ok(d.needUsername && d.suggestion === 'priya.sharma' && d.name === 'Priya Sharma' && d.ticket, 'new: suggests a username from the email');
const ticket = d.ticket;
[, d] = await call('auth/signup', { username: 'priya.sharma', name: 'Other Priya', password: 'some-long-pass' });
[s, d] = await call('auth/google-signup', { ticket, username: 'priya.sharma' }); ok(s === 409 && d.field === 'username', 'a taken username is refused');
[s, d] = await call('auth/google-signup', { ticket, username: 'priya' }); ok(s === 200 && d.token && d.user.username === 'priya' && d.user.name === 'Priya Sharma' && d.account.google.email === 'priya.sharma@gmail.com' && !d.account.hasPassword, 'account created with Google (no password)');
const tok1 = d.token;
[s] = await call('auth/google-signup', { ticket, username: 'priya2' }); ok(s === 400, 'a ticket is used once');
// sign in again with Google
[s, d] = await call('auth/google', { credential: idToken() }); ok(s === 200 && d.token && d.user.username === 'priya', 'sign in with Google');
[s, d] = await call('auth/login', { username: 'priya', password: 'anything-here' }); ok(s === 401 && /Google/.test(d.error), 'password sign-in explains it uses Google');
[s] = await call('auth/google-unlink', {}, tok1); ok(s === 400, 'can’t unlink Google before setting a password');
[s] = await call('auth/update', { newPassword: 'first-real-pass' }, tok1); ok(s === 200, 'a Google account can set its first password');
[s, d] = await call('auth/me', {}, tok1); ok(d.account.hasPassword, '…and now has one');
[s, d] = await call('auth/google-unlink', {}, tok1); ok(s === 200 && !d.account.google, 'unlink Google');
[s, d] = await call('auth/google', { credential: idToken() }); ok(d.needUsername, 'after unlinking, that Google account isn’t linked any more');
// link from Settings
[, d] = await call('auth/signup', { username: 'arjun', name: 'Arjun', password: 'arj-long-pass-1' }); const arjun = d.token;
[s, d] = await call('auth/google', { credential: idToken({ sub: '2002', email: 'arjun@example.com' }), link: true }, arjun); ok(s === 200 && d.account.google.email === 'arjun@example.com', 'link Google to an existing account');
[s, d] = await call('auth/google', { credential: idToken({ sub: '2002', email: 'arjun@example.com' }) }); ok(d.user?.username === 'arjun', 'then sign in with it');
[s, d] = await call('auth/google', { credential: idToken({ sub: '2002' }), link: true }, tok1); ok(s === 409, 'a Google account can only be linked to one person');
