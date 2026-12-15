// The background job (every minute): scheduled messages, reminders, challenge boards and step sync.
import { refreshBoards, challengeNotifications } from './challenges.mjs';
import { cleanNearby } from './nearby.mjs';
import { getVapid, notifyUser } from './push.mjs';
import { hasAccess } from './groups.mjs';
import { syncAllHealth } from './health.mjs';
import { postMessage } from './messages.mjs';
import { stepDays } from './steps.mjs';

// ---------- Scheduler: scheduled messages + reminders (run every minute by a scheduled function) ----------
export async function runScheduler(store, push = {}) {
  const now0 = Date.now();
  await refreshBoards(store, { stepDays }).catch(() => 0);          // challenge leaderboards: every 15 minutes
  await (async () => {                                               // challenge reminders (rare, see challenges.mjs)
    const vapid = await getVapid(store, push.vapidEnv);
    await challengeNotifications(store, { stepDays, notify: (uid, data) => notifyUser(store, uid, data, { vapid, sender: push.pushSender, siteOrigin: push.origin }) });
  })().catch(() => 0);
  if (push.health) await syncAllHealth(store, push.health, push).catch(() => 0);
  await (async () => {                                               // remembered offline sends / results: kept a week (retries)
    if (now0 % 3_600_000 > 60_000) return;                           // (once an hour)
    await cleanNearby(store);
    for (const p of ['lk/', 'lkc/', 'rr/', 'gt/']) for (const k of await store.list(p)) { const v = await store.get(k); if (!v || Date.now() - (v.at || 0) > 3600_000) await store.del(k); }   // link / reset / Google sign-up leftovers
    for (const p of ['op/', 'cgr/']) for (const k of await store.list(p)) { const v = await store.get(k); if (!v || Date.now() - (v.at || 0) > 7 * 864e5) await store.del(k); }
  })().catch(() => 0);
  await (async () => {                                               // WebSocket tickets nobody used (they last a minute)
    for (const k of await store.list('wst/')) { const t = await store.get(k); if (!t || t.exp < Date.now()) await store.del(k); }
  })().catch(() => 0);
  const now = Date.now(), at = k => Number(k.split('/')[1].slice(0, 13));
  const due = [...(await store.list('sc/')), ...(await store.list('rm/'))].filter(k => at(k) <= now);
  let sent = 0;
  for (const k of due) {
    const job = await store.get(k);
    await store.del(k);                                 // claim it first so it's delivered once
    if (!job) continue;
    const user = await store.get(`u/${job.uid}`);
    if (!user) continue;
    const group = await store.get(`g/${job.room}`);
    if (!(await hasAccess(store, group, job.room, user, null))) continue;
    if (k.startsWith('sc/')) {
      await postMessage(store, { room: job.room, group, user, text: job.text, replyTo: job.replyTo, scheduled: job.created }, push);
    } else {
      const vapid = await getVapid(store, push.vapidEnv);
      await notifyUser(store, job.uid, { type: 'reminder', room: job.room, title: 'Reminder', body: job.preview, url: `/#/g/${job.room}?a=show&k=${encodeURIComponent(job.key)}` }, { vapid, sender: push.pushSender, siteOrigin: push.origin });
    }
    sent++;
  }
  return sent;
}
