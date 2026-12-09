// View-once media and screenshot blocking.
//   A view-once photo / round video: the message never carries the file's address (files are served to anyone who
//   has it). It's kept in ov/<messageKey> and handed out once per person by once/open, which records who opened it
//   (an edit: { opened: { uid: ts } }); the sender can't open it. When everyone it was sent to has opened it, the file
//   and its record are deleted (once/done, called when the viewer closes).
//   Screenshot blocking: g/<room>.secure — the Android app blocks screenshots and screen recording in that chat.
//   (Browsers and iPhones don't allow an app to block them; the app says so.)
import { json, newVersion } from './core.mjs';
import { postMessage, recordEdit } from './messages.mjs';

const ONCE_KEY = key => `ov/${key}`;
// send: turn a photo / round video into a view-once message (call before postMessage; then saveOnce with its key)
export const onceKind = ({ gif, vnote, video }) => vnote || video ? 'video' : gif && !/giphy/.test(gif.url) ? 'photo' : null;
export async function saveOnce(store, key, media) { await store.set(ONCE_KEY(key), media); }

async function audience(store, room, group, sender) {           // who it was sent to (everyone in the chat but the sender)
  if (group?.dm) return (group.members || []).filter(u => u !== sender);
  return (await store.list(`mb/${room}/`)).map(k => k.split('/').pop()).filter(u => u !== sender);
}

export async function onceRoute(action, { store, body, room, group, user }) {
  const mkey = typeof body.key === 'string' && body.key.startsWith(`m/${room}/`) ? body.key : null;
  const m = mkey && await store.get(mkey);
  if (!m?.once) return json({ error: 'Message not found' }, 404);
  const x = ((await store.get(`x/${room}`)) || {})[mkey] || {};
  const opened = x.opened || {};
  if (action === 'open') {
    if (m.uid === user.uid) return json({ error: 'You can’t open a view-once message you sent', code: 'mine' }, 403);
    if (opened[user.uid]) return json({ error: 'You’ve already opened this', code: 'opened' }, 410);
    const media = await store.get(ONCE_KEY(mkey));
    if (!media) return json({ error: 'This has expired', code: 'gone' }, 410);
    const edit = await recordEdit(store, room, mkey, { opened: { ...opened, [user.uid]: Date.now() } });
    await store.set(`v/${room}`, { v: newVersion(Date.now()) });          // the sender's phone sees "Opened" right away
    return json({ ...media, edit });
  }
  if (action === 'done') {                                        // the viewer closed: delete once everyone has seen it
    const who = await audience(store, room, group, m.uid);
    if (who.length && who.every(u => opened[u])) {
      const media = await store.get(ONCE_KEY(mkey));
      const id = (media?.gif?.url || media?.vnote?.url || media?.video?.url || '').split('/').pop();
      if (id) await store.delFile(`f/${id}`).catch(() => {});
      await store.del(ONCE_KEY(mkey));
      return json({ ok: true, deleted: true });
    }
    return json({ ok: true, deleted: false });
  }
  return json({ error: 'Not found' }, 404);
}

// Screenshot blocking for a chat: anyone in a 1:1 chat, or a group's admins
export async function secureRoute({ store, body, room, group, user, isAdmin, push }) {
  if (!group || room === 'general') return json({ error: 'This chat can’t block screenshots' }, 400);
  if (group.dm ? !group.members?.includes(user.uid) : !isAdmin) return json({ error: 'Only the group’s admins can change this' }, 403);
  const on = body.on === true;
  if (!!group.secure === on) return json({ ok: true, secure: on });
  group.secure = on; await store.set(`g/${room}`, group);
  await postMessage(store, { room, group, user, text: on ? `${user.name} turned on screenshot blocking` : `${user.name} turned off screenshot blocking`, sys: 'secure' }, push);
  return json({ ok: true, secure: on });
}
