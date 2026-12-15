// Link a device: the website shows a code, a signed-in phone approves it, and the website gets its own session.
import { handle } from '../../lib/chat.mjs';
import { ok, memStore } from '../helpers.mjs';
const { m, store } = memStore();
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const call = async (route, body = {}, tok, ua = PC) => { const r = await handle(new Request('https://chat.example/api/' + route, { method: 'POST', headers: { 'user-agent': ua, ...(tok ? { authorization: 'Bearer ' + tok, 'x-chat-device': 'a'.repeat(32) } : {}) }, body: JSON.stringify(body) }), store, { country: 'IN' }); return [r.status, await r.json()]; };
let s, d;
[, d] = await call('auth/signup', { username: 'meena', name: 'Meena', password: 'phone-pass-word' }); const phone = d.token;
[, d] = await call('auth/signup', { username: 'other', name: 'Other', password: 'tall-tree-word' }); const other = d.token;
[, d] = await call('auth/link-start'); const L = d;
ok(/^[a-f0-9]{16}$/.test(L.id) && L.secret && /^[A-Z2-9]{8}$/.test(L.code) && L.url === `https://chat.example/#/link/${L.id}` && L.expiresIn === 120000, 'the website gets a QR link and an 8-letter code');
[, d] = await call('auth/link-status', { id: L.id, secret: L.secret }); ok(d.status === 'waiting', 'waiting for the phone');
[, d] = await call('auth/link-status', { id: L.id, secret: 'x'.repeat(48) }); ok(d.status === 'expired', 'nobody else can follow it');
[s] = await call('auth/link-info', { code: L.code }); ok(s === 401, 'only a signed-in phone can scan it');
[, d] = await call('auth/link-info', { code: L.url }, phone); ok(d.id === L.id && d.label === 'Chrome on Windows' && d.where === 'India', 'scanning the QR (a link) shows which computer it is');
[, d] = await call('auth/link-status', { id: L.id, secret: L.secret }); ok(d.status === 'scanned', 'the website shows “confirm on your phone”');
[, d] = await call('auth/link-info', { code: L.code.slice(0, 4).toLowerCase() + '-' + L.code.slice(4) }, phone); ok(d.id === L.id, 'the typed code works too (any case, with a dash)');
[, d] = await call('auth/link-approve', { id: L.id, approve: true }, phone); ok(d.status === 'linked', 'approved on the phone');
[, d] = await call('auth/link-status', { id: L.id, secret: L.secret }); const web = d.token;
ok(d.status === 'linked' && web && d.user.username === 'meena', 'the website is signed in to that account');
[, d] = await call('auth/link-status', { id: L.id, secret: L.secret }); ok(d.status === 'expired' && !d.token, 'the session is handed over only once');
[s, d] = await call('auth/me', {}, web); ok(s === 200 && d.user.username === 'meena', 'the website’s session works');
[, d] = await call('auth/sessions', {}, phone); ok(d.sessions.some(x => x.label === 'Chrome on Windows' && x.where === 'India'), 'it shows in Linked devices as the computer');
// denied / expired / used codes
[, d] = await call('auth/link-start'); const L2 = d;
await call('auth/link-info', { code: L2.code }, phone); await call('auth/link-approve', { id: L2.id, approve: false }, phone);
[, d] = await call('auth/link-status', { id: L2.id, secret: L2.secret }); ok(d.status === 'denied', 'cancelling on the phone tells the website');
[, d] = await call('auth/link-start'); const L3 = d; { const v = m.get('lk/' + L3.id); v.at -= 3 * 60_000; m.set('lk/' + L3.id, v); }
[s] = await call('auth/link-info', { code: L3.code }, phone); ok(s === 404, 'a code older than 2 minutes doesn’t work');
[, d] = await call('auth/link-status', { id: L3.id, secret: L3.secret }); ok(d.status === 'expired', 'the website then shows a fresh QR');
[s] = await call('auth/link-info', { code: L.code }, phone); ok(s === 404, 'a used code doesn’t work again');
for (let i = 0; i < 21; i++) [s, d] = await call('auth/link-info', { code: 'ZZZZZZZ' + 'ABCDEFGHJ'[i % 9] }, other); ok(s === 429, 'guessing codes is limited');
