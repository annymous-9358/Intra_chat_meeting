// The Android app's latest version (GitHub Releases), cached; and the download link
import { ok } from '../helpers.mjs';
import { handle } from '../../lib/chat.mjs';
const m = new Map();
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => structuredClone(m.get(k) ?? null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); }, setFile: async () => {}, getFile: async () => null, delFile: async () => {} };
let asked = 0, release = { tag_name: 'android-27', published_at: '2026-12-10T10:00:00Z', assets: [{ name: 'IntraChat-27.apk', size: 9_000_000, browser_download_url: 'https://github.com/o/r/releases/download/android-27/IntraChat-27.apk' }] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => { if (String(url).startsWith('https://api.github.com/repos/o/r/releases/latest')) { asked++; return new Response(JSON.stringify(release), { status: 200 }); } return realFetch(url, o); };
const get = route => handle(new Request('https://x/api/' + route, { method: 'GET', redirect: 'manual' }), store, { appRepo: 'o/r' });
let r = await get('app/latest'), d = await r.json();
ok(d.version === 27 && d.name === '1.0.27' && d.url.endsWith('IntraChat-27.apk') && d.size === 9_000_000, 'the latest app version comes from the newest release (no sign-in needed)');
await get('app/latest'); ok(asked === 1, 'it’s cached (GitHub is asked rarely)');
r = await get('app/download'); ok(r.status === 302 && r.headers.get('location').endsWith('IntraChat-27.apk'), 'the download link goes to the newest APK');
m.delete('appv'); release = { tag_name: 'v2', assets: [] };
d = await (await get('app/latest')).json(); ok(d.version === 0, 'no Android release yet: version 0');
r = await get('app/download'); ok(r.status === 404, 'and the download says it isn’t available yet');
globalThis.fetch = realFetch;
