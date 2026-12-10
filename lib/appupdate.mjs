// The Android app's latest version, for in-app updates and the website's "Get the Android app" link.
// Each signed build is published by the build workflow as a public GitHub Release "android-<number>" with the APK.
//   appv   { at, v: { version, name, url, size, published } }   cached for 10 minutes (GitHub is asked rarely)
import { json } from './core.mjs';

const CACHE_MS = 10 * 60_000;
export async function latestApp(store, repo) {
  const c = await store.get('appv');
  if (c && Date.now() - c.at < CACHE_MS) return c.v;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { 'user-agent': 'intra-chat-app', accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('GitHub ' + r.status);
    const j = await r.json();
    const n = Number(String(j.tag_name || '').match(/^android-(\d+)$/)?.[1]);
    const a = (j.assets || []).find(x => /\.apk$/i.test(x.name));
    const v = n && a ? { version: n, name: `1.0.${n}`, url: a.browser_download_url, size: a.size, published: j.published_at } : null;
    await store.set('appv', { at: Date.now(), v });
    return v;
  } catch { return c?.v || null; }                         // GitHub unreachable: keep what we knew
}

// GET/POST /api/app/latest → { version, name, url, size } (or { version: 0 } before any release)
// GET /api/app/download → the newest APK (a redirect), so the website can link to one address forever
export async function appRoute(route, req, store, repo) {
  if (!repo) return json({ version: 0 });
  const v = await latestApp(store, repo);
  if (route === 'app/latest') return json(v || { version: 0 });
  if (!v) return new Response('The Android app isn’t available yet', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  return new Response(null, { status: 302, headers: { location: v.url, 'cache-control': 'no-store' } });
}
