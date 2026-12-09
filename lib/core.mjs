// Shared limits and small helpers used across the server (JSON responses, input cleaning, media sniffing).
import crypto from 'node:crypto';

export const MAX_TEXT = 2000;
export const KEEP_PER_ROOM = 300;     // older messages are pruned
export const INITIAL_LOAD = 100;
export const ONLINE_MS = 20_000;      // considered online if polled within this window
export const STALE_MS = 5 * 60_000;   // presence entries removed after this
export const TYPING_MS = 4_000;
export const OVERLAP_MS = 10_000;    // re-send recent messages so late writes from parallel instances are never missed
// Read every record under a prefix: one query on stores that support it (D1), else list + get.
//   after: only keys after this one; last: only the last n keys
export async function entries(store, prefix, { after, last } = {}) {
  if (store.entries) return store.entries(prefix, { after, last });
  let keys = (await store.list(prefix)).sort();
  if (after) keys = keys.filter(k => k > after);
  if (last) keys = keys.slice(-last);
  return Promise.all(keys.map(async k => [k, await store.get(k)]));
}
export const MAX_WAIT_MS = 7_000;     // long-poll hold time (Netlify sync functions time out at 10 s)
export const CHECK_MS = 150;          // how often a waiting request checks for changes
export const sleep = ms => new Promise(r => setTimeout(r, ms));
// Waking waiting polls: when a chat's version changes in this server instance, polls waiting in the same instance
// hear it at once (no store reads). Polls in other instances still find it by checking the store now and then.
const waiting = new Map();                                        // room → Set of wake functions
// a store whose writes to v/<room> wake that chat's polls in this instance, and call onChange(room, version) — on
// Cloudflare that tells the chat's WebSocket hub, which tells every open phone at once
export function wakeOnChange(store, onChange) {
  const s = Object.create(store);
  s.set = async (k, v) => {
    await store.set(k, v);
    if (!k.startsWith('v/')) return;
    for (const f of [...(waiting.get(k.slice(2)) || [])]) f(v?.v || '');
    try { onChange?.(k.slice(2), v?.v || ''); } catch {}
  };
  return s;
}
export function waitForChange(room, ms) {                         // → the new version, or null after ms
  return new Promise(resolve => {
    const set = waiting.get(room) || new Set(); waiting.set(room, set);
    const done = v => { clearTimeout(t); set.delete(done); if (!set.size) waiting.delete(room); resolve(v); };
    const t = setTimeout(() => done(null), ms);
    set.add(done);
  });
}
export const newVersion = now => `${now}-${crypto.randomBytes(4).toString('hex')}`;

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, max);
export const cleanRoom = s => clean(s, 30).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'general';

export const MAX_UPLOAD = 4 * 1024 * 1024;
export const MAX_VIDEO = 32 * 1024 * 1024;           // short videos (camera, gallery, fun mode)
export const FILE_ID = /^[a-f0-9]{24}$/;
// Only these image/audio types are accepted, detected from the file's bytes (never trusted from the client)
export function sniffMedia(b) {
  const at = (o, str) => b.length >= o + str.length && b.toString('latin1', o, o + str.length) === str;
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';   // Chrome/Firefox/Android recordings
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(4, 'ftyp')) return 'audio/mp4';                                                                       // Safari/iOS recordings (m4a)
  if (at(0, 'RIFF') && at(8, 'WAVE')) return 'audio/wav';
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && b.length > 4 && !(b[1] === 0xd8))) return 'audio/mpeg';
  return sniffImage(b);
}
// A video upload (the app says it's one): WebM, MP4, or an iPhone MOV
export function sniffVideo(b) {
  const at = (o, str) => b.length >= o + str.length && b.toString('latin1', o, o + str.length) === str;
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (at(4, 'ftyp')) return at(8, 'qt  ') ? 'video/quicktime' : at(8, 'M4A ') ? null : 'video/mp4';
  return null;
}
export function sniffImage(b) {
  if (b.length > 6 && b.toString('latin1', 0, 6).match(/^GIF8[79]a$/)) return 'image/gif';
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
// A GIF/image attached to a message: either one uploaded here or one from GIPHY
export const GIPHY_URL = /^https:\/\/(media\d?\.giphy\.com|i\.giphy\.com)\/[\w\-./?=&%]+$/;
export function cleanGif(g) {
  if (!g || typeof g.url !== 'string') return undefined;
  const local = g.url.match(/^\/api\/file\/([a-f0-9]{24})$/);
  if (!local && !GIPHY_URL.test(g.url)) return undefined;
  const dim = v => Math.min(Math.max(Math.round(Number(v) || 0), 0), 4000) || undefined;
  return { url: g.url, w: dim(g.w), h: dim(g.h), title: clean(g.title, 80) || undefined };
}

export const LOCAL_FILE = /^\/api\/file\/([a-f0-9]{24})$/;
// a round video message (recorded in the app, up to a minute): { url, dur }
export function cleanVnote(v) {
  if (!v || typeof v.url !== 'string' || !LOCAL_FILE.test(v.url)) return undefined;
  return { url: v.url, dur: Math.round(Math.min(Math.max(Number(v.dur) || 0, 0), 60) * 10) / 10 };
}
// a video sent from the camera or the gallery: { url, w, h, dur }
export function cleanVideo(v) {
  if (!v || typeof v.url !== 'string' || !LOCAL_FILE.test(v.url)) return undefined;
  const dim = x => Math.min(Math.max(Math.round(Number(x) || 0), 0), 4000) || undefined;
  return { url: v.url, w: dim(v.w), h: dim(v.h), dur: Math.round(Math.min(Math.max(Number(v.dur) || 0, 0), 600) * 10) / 10 };
}
export function cleanAudio(a) {
  if (!a || typeof a.url !== 'string' || !LOCAL_FILE.test(a.url)) return undefined;
  const dur = Math.round(Math.min(Math.max(Number(a.dur) || 0, 0), 600) * 10) / 10;
  const peaks = Array.isArray(a.peaks) ? a.peaks.slice(0, 48).map(v => Math.min(Math.max(Math.round(Number(v) || 0), 0), 100)) : undefined;
  return { url: a.url, dur, peaks, walkie: a.walkie === true || undefined };
}
