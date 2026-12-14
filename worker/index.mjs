// Cloudflare Workers entry: the web app (files from public/, packed in) and the /api server on one address,
// data in D1, uploaded files in R2, and the background job (reminders, scheduled messages, step sync, leaderboards) on a Cron Trigger.
import { handle, runScheduler } from '../lib/chat.mjs';
import { wakeOnChange } from '../lib/core.mjs';
import { d1Adapter } from '../lib/stores/d1.mjs';
import ASSETS from './assets.gen.mjs';
export { RoomHub } from './hub.mjs';

// Tell a chat's WebSocket hub that it changed (in the background; a hub nobody listens to just returns)
const notifyHub = (env, ctx) => env.ROOMS ? (room, v, m) => ctx.waitUntil(env.ROOMS.get(env.ROOMS.idFromName(room)).fetch('https://hub/notify', { method: 'POST', body: JSON.stringify({ t: 'v', v, m }) }).catch(() => {})) : undefined;
// Live chat lists: one hub ("lobby") holds every signed-in app's list socket, tagged with its person; one post here
// reaches all the people an event is for (a new message → everyone in that chat), however many there are
const notifyUsers = (env, ctx) => env.ROOMS ? (uids, data) => { if (uids?.length) ctx.waitUntil(env.ROOMS.get(env.ROOMS.idFromName('~lobby')).fetch('https://hub/notify-users', { method: 'POST', body: JSON.stringify({ uids: [...new Set(uids)], msg: JSON.stringify({ t: 'u', ...data }) }) }).catch(() => {})); } : undefined;
// Open a chat's socket: a one-time ticket from /api/ws/ticket (checked and used up here), then the hub takes over
async function openSocket(req, url, env) {
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket' || !env.ROOMS) return new Response('Expected a WebSocket', { status: 426 });
  const id = url.searchParams.get('t') || '';
  if (!/^[a-f0-9]{32}$/.test(id)) return new Response('Bad ticket', { status: 403 });
  const store = d1Adapter(env.DB, env.FILES), t = await store.get(`wst/${id}`);
  if (!t || t.exp < Date.now()) return new Response('Ticket expired', { status: 403 });
  await store.del(`wst/${id}`);
  if (t.inbox) { const h = new Headers(req.headers); h.set('x-hub-tag', t.uid); return env.ROOMS.get(env.ROOMS.idFromName('~lobby')).fetch(new Request(req, { headers: h })); }
  return env.ROOMS.get(env.ROOMS.idFromName(t.room)).fetch(req);
}

// The web app's files (packed from public/ at build time)
const decoded = new Map();
function serveAsset(req, url) {
  let p = decodeURIComponent(url.pathname); if (p.endsWith('/')) p += 'index.html';
  const a = ASSETS[p] || (!p.includes('.') && ASSETS['/index.html']);
  if (!a) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  const headers = { 'content-type': a.type, etag: a.etag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
  if (p === '/sw.js') headers['service-worker-allowed'] = '/';
  if (req.headers.get('if-none-match') === a.etag) return new Response(null, { status: 304, headers });
  let body = decoded.get(p);
  if (!body) { body = Uint8Array.from(atob(a.b64), c => c.charCodeAt(0)); decoded.set(p, body); }
  return new Response(req.method === 'HEAD' ? null : body, { headers });
}

const clean = v => (v || '').trim().replace(/^["']|["']$/g, '') || undefined;
const vapid = env => ({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT });
const health = env => ({ clientId: env.GOOGLE_HEALTH_CLIENT_ID, clientSecret: env.GOOGLE_HEALTH_CLIENT_SECRET });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return serveAsset(req, url);
    if (url.pathname === '/api/ws') return openSocket(req, url, env);
    const t0 = Date.now(), qs = [];                                  // each call to D1: [ms, statements] (reported in Server-Timing)
    const res = await handle(req, d1Adapter(env.DB, env.FILES, { onQuery: (ms, n) => qs.push([ms, n]) }), {
      giphyKey: env.GIPHY_API_KEY,
      vapid: vapid(env),
      waitUntil: p => ctx.waitUntil(p),
      country: req.cf?.country,
      health: health(env),
      youtubeKey: clean(env.YOUTUBE_API_KEY),
      workersAi: env.AI,                             // AI call assistant and translation: Workers AI's free daily allowance
      anthropicKey: clean(env.ANTHROPIC_API_KEY),   // optional: use Claude instead (set it as a secret)
      livekit: { url: env.LIVEKIT_URL, apiKey: env.LIVEKIT_API_KEY, apiSecret: env.LIVEKIT_API_SECRET },
      onRoomChange: notifyHub(env, ctx),
      onUserEvent: notifyUsers(env, ctx),              // live chat lists: tell people a message / friend request arrived             // live updates: the chat's WebSocket hub tells open phones at once
      wsEnabled: !!env.ROOMS,
      appRepo: env.APP_REPO || 'annymous-9358/Intra_chat_meeting',   // where the Android app's releases are (in-app updates)
      // A waiting poll wakes at once for changes made in this Worker instance; for changes made in another instance
      // it checks D1, and every check costs CPU time (the free plan allows 10 ms per request). So it checks every
      // second for the first 2 s, then every 3 s, for up to 15 s.
      googleClientIds: String(env.GOOGLE_CLIENT_ID || '').split(',').map(x => x.trim()).filter(Boolean),   // "Continue with Google" (off until set)
      maxWaitMs: 15_000,
      checkMs: 1_000,
      slowCheckMs: 3_000,
    });
    const out = new Response(res.body, res);                       // how long the server spent (handy for checking speed)
    out.headers.set('server-timing', `app;dur=${Date.now() - t0}, db;dur=${qs.reduce((x, [ms]) => x + ms, 0)};desc="${qs.length} calls, ${qs.reduce((x, [, n]) => x + n, 0)} queries"`);
    return out;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduler(wakeOnChange(d1Adapter(env.DB, env.FILES), notifyHub(env, ctx)), { vapidEnv: vapid(env), origin: env.VAPID_SUBJECT || '', health: health(env) }));
  },
};
