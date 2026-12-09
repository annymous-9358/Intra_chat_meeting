// AI call assistant: when someone doesn't pick up a 1:1 call, their assistant answers for them.
// The conversation runs on the caller's phone (it hears the caller and speaks the replies); each reply comes from here.
// At the end the whole transcript and a short summary go into the chat, the summary in the language the person chose.
//   u/<uid>.ai            { on, note, lang }   the person's assistant: on/off, what it may tell callers, summary language
//   ac/<room>/<callerUid> { day, n }           assistant calls per day (a cap, so nobody runs up the bill)
//   al/<room>             { by, byName, for, said, at, upd, thinking, done }   the call going on now: the person it's for
//                         watches it live (polls show it with the chat's call) and can take the call over
//                         …and send it notes to pass on ({ text, pos, sent }: "tell him I'll call back in 10")
//   u/<uid>.ai.after      seconds a 1:1 call rings before the assistant answers
//   u/<uid>.ai.voice      the assistant's voice (VOICES: female/male, and its tone — the caller's phone speaks it)
//   u/<uid>.ai.greeting   { url, secs }: a short greeting the person recorded in their own voice, played first
// Requests from the call ("can we meet Saturday 5?") come out of the summary as cards the person confirms or declines
// (ai/rsvp): the answer goes into the chat for the caller, and a confirmed one with a time gets a reminder.
// Also: catch me up (a summary of a chat's recent messages, ai/catchup).
// Also: translate any message (ai/translate).
// The AI: Cloudflare Workers AI (free daily allowance, no key: the Worker's AI binding) — or Claude, if ANTHROPIC_API_KEY is set.
import Anthropic from '@anthropic-ai/sdk';
import crypto from 'node:crypto';
import { LOCAL_FILE, clean, entries, json, newVersion } from './core.mjs';
import { postMessage, recordEdit } from './messages.mjs';
import { getVapid, notifyUser } from './push.mjs';

export const AI_MODEL = 'claude-opus-5-5';
export const FREE_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const MAX_TURNS = 40, MAX_CALLS_PER_DAY = 10, MAX_SAID = 600;
export const LANGS = { en: 'English', hi: 'Hindi', mr: 'Marathi', gu: 'Gujarati', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', pa: 'Punjabi', ur: 'Urdu',
  es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ru: 'Russian', ar: 'Arabic', tr: 'Turkish', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', id: 'Indonesian', nl: 'Dutch' };
const langName = code => LANGS[String(code || '').slice(0, 2).toLowerCase()] || null;

let shared = null;
// the AI to use, or null: { ask({ system, messages, schema, maxTokens }) → parsed JSON }
export function aiClient({ anthropicKey, aiClient: injected, workersAi } = {}) {
  if (injected) return { ask: o => askClaude(injected, o) };          // tests
  if (anthropicKey) {
    if (!shared || shared.key !== anthropicKey) shared = { key: anthropicKey, client: new Anthropic({ apiKey: anthropicKey, maxRetries: 1, timeout: 30_000 }) };
    const c = shared.client; return { ask: o => askClaude(c, o) };
  }
  if (workersAi?.run) return { ask: o => askWorkersAi(workersAi, o) };
  return null;
}

// Workers AI (free tier): an open model, told to answer in JSON (and held to the schema where the model supports it)
const firstJson = t => { if (t && typeof t === 'object') return t; const s = String(t || ''), a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('The assistant gave an answer that couldn’t be read'); return JSON.parse(s.slice(a, b + 1)); };
async function askWorkersAi(ai, { system, messages, schema, maxTokens = 1000 }) {
  let res;
  try {
    res = await ai.run(FREE_MODEL, {
      messages: [{ role: 'system', content: `${system}\n\nAnswer only with a JSON object matching this schema: ${JSON.stringify(schema)}` }, ...messages],
      response_format: { type: 'json_schema', json_schema: schema },
      chat_template_kwargs: { enable_thinking: false },                  // no hidden reasoning: fast, short spoken replies
      max_tokens: Math.min(maxTokens, 1500),
    });
  } catch (e) {
    const m = String(e?.message || e);
    if (/neuron|daily|quota|limit|4006|3036/i.test(m)) throw Object.assign(new Error('The free AI allowance for today is used up — try again tomorrow'), { code: 'quota' });
    throw Object.assign(new Error('The assistant had a problem — try again'), { code: 'ai_error' });
  }
  const c = res?.choices?.[0];
  if (c?.finish_reason === 'length') throw new Error('The assistant’s answer was cut off');
  try { return firstJson(c?.message?.content ?? res?.response); } catch { throw new Error('The assistant gave an answer that couldn’t be read'); }
}

// One request to Claude that must come back as JSON matching `schema`
async function askClaude(client, { system, messages, schema, maxTokens = 2000, effort = 'low' }) {
  const res = await client.beta.messages.create({
    model: AI_MODEL, max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',     // a declined request is retried on Anthropic's recommended model
    output_config: { effort, format: { type: 'json_schema', schema } },
    system, messages,
  });
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('The assistant couldn’t answer that'), { code: 'refusal' });
  if (res.stop_reason === 'max_tokens') throw new Error('The assistant’s answer was cut off');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  try { return JSON.parse(text); } catch { throw new Error('The assistant gave an answer that couldn’t be read'); }
}
const friendly = e => {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return json({ error: 'The AI assistant isn’t set up on this server (its API key is missing or wrong)', code: 'no_ai' }, 501);
  if (e instanceof Anthropic.RateLimitError) return json({ error: 'The assistant is busy — try again in a moment', code: 'busy' }, 429);
  if (e instanceof Anthropic.APIConnectionError) return json({ error: 'Couldn’t reach the assistant — check the connection', code: 'busy' }, 503);
  if (e instanceof Anthropic.APIError) return json({ error: 'The assistant had a problem (' + (e.status || 'error') + ')', code: 'ai_error' }, 502);
  if (e.code === 'quota') return json({ error: e.message, code: 'busy' }, 429);
  return json({ error: e.message || 'The assistant had a problem', code: e.code || 'ai_error' }, 502);
};

// the transcript as the client sends it: [{ who: 'caller' | 'ai', text }], cleaned
const cleanSaid = said => (Array.isArray(said) ? said : []).slice(0, MAX_TURNS * 2)
  .map(s => ({ who: s?.who === 'ai' ? 'ai' : 'caller', text: clean(s?.text, MAX_SAID) })).filter(s => s.text);
export const AFTER = [5, 10, 15, 20, 30, 45, 60];
export const VOICES = ['f-warm', 'f-bright', 'm-warm', 'm-deep'];
const cleanGreeting = g => g && typeof g.url === 'string' && LOCAL_FILE.test(g.url) ? { url: g.url, secs: Math.max(1, Math.min(Math.round(Number(g.secs) || 0), 15)) } : null;
const viewSettings = u => ({ on: !!u.ai?.on, note: u.ai?.note || '', lang: u.ai?.lang || 'en', after: AFTER.includes(u.ai?.after) ? u.ai.after : 15,
  voice: VOICES.includes(u.ai?.voice) ? u.ai.voice : 'f-warm', greeting: cleanGreeting(u.ai?.greeting) });
// the live view of an assistant call: written on every turn, and the chat's version bumped so both phones see it at once
async function saveLive(store, room, live) { const now = Date.now(); await Promise.all([store.set(`al/${room}`, { ...live, upd: now }), store.set(`v/${room}`, { v: newVersion(now) })]); }
export const liveView = (a, now = Date.now()) => a && !a.done && now - a.upd < 90_000 ? { by: a.by, byName: a.byName, for: a.for, forName: a.forName, said: a.said || [], at: a.at, thinking: !!a.thinking,
  notes: (a.notes || []).map(n => ({ text: n.text, pos: n.pos, sent: !!n.sent })) } : null;

export async function aiRoute(action, { store, body, room, group, user, push, ai }) {
  if (action === 'settings') {                     // your own assistant: read, or change
    const u = (await store.get(`u/${user.uid}`)) || user;
    if (body.set && typeof body.set === 'object') {
      const s = body.set;
      u.ai = { on: s.on === true, note: clean(s.note, 600), lang: langName(s.lang) ? String(s.lang).slice(0, 2).toLowerCase() : 'en', after: AFTER.includes(Number(s.after)) ? Number(s.after) : 15,
        voice: VOICES.includes(s.voice) ? s.voice : 'f-warm', greeting: s.greeting === undefined ? cleanGreeting(u.ai?.greeting) : cleanGreeting(s.greeting) };
      await store.set(`u/${user.uid}`, u);
    }
    return json({ settings: viewSettings(u), available: !!ai, langs: LANGS });
  }
  if (action === 'translate') {                    // any text into a language
    if (!ai) return json({ error: 'Translation isn’t set up on this server', code: 'no_ai' }, 501);
    const to = langName(body.to); if (!to) return json({ error: 'Pick a language' }, 400);
    const text = clean(body.text, 4000); if (!text) return json({ error: 'Nothing to translate' }, 400);
    try {
      const r = await ai.ask({ maxTokens: 4000, schema: { type: 'object', properties: { translation: { type: 'string' }, from: { type: 'string' } }, required: ['translation', 'from'], additionalProperties: false },
        system: `Translate chat messages into ${to}. Keep the meaning, tone, names, emoji and line breaks; translate slang naturally. If the text mixes languages (such as Hinglish), translate all of it. Set "from" to the English name of the main language of the original.`,
        messages: [{ role: 'user', content: `<message>${text}</message>` }] });
      return json({ translation: clean(r.translation, 6000), from: clean(r.from, 30), to });
    } catch (e) { return friendly(e); }
  }

  if (action === 'catchup') {                      // what did I miss? a short summary of the chat's recent messages, in your language
    if (!ai) return json({ error: 'AI isn’t available on this server right now', code: 'no_ai' }, 501);
    const to = langName(body.to) || 'English';
    const since = Number(body.since) || 0;
    const rows = (await entries(store, `m/${room}/`, { last: 80 })).map(([, m]) => m).filter(m => m && !m.deleted && (m.text || m.audio || m.gif) && m.sys !== 'aicall');
    const recent = (since ? rows.filter(m => m.ts > since) : rows).slice(-80);
    const use = recent.length >= 3 ? recent : rows.slice(-30);
    if (!use.length) return json({ summary: 'Nothing to catch up on yet.', points: [], count: 0 });
    const lines = use.map(m => `[${new Date(m.ts).toISOString().slice(5, 16).replace('T', ' ')}] ${m.name}: ${m.text ? m.text.slice(0, 400) : m.audio ? '(voice message)' : '(photo/GIF)'}`).join('\n');
    try {
      const r = await ai.ask({ maxTokens: 1200,
        system: `You catch someone up on a group chat they've been away from. Write in ${to}, for ${user.name}. Give a one or two sentence overview, then up to five short key points (decisions, plans, times, questions for ${user.name}, anything urgent). Use people's names. Don't invent anything that isn't in the messages.`,
        schema: { type: 'object', properties: { summary: { type: 'string' }, points: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'points'], additionalProperties: false },
        messages: [{ role: 'user', content: `<messages>\n${lines}\n</messages>` }] });
      return json({ summary: clean(r.summary, 800), points: (Array.isArray(r.points) ? r.points : []).slice(0, 6).map(x => clean(x, 240)).filter(Boolean), count: use.length });
    } catch (e) { return friendly(e); }
  }

  // The rest are about a 1:1 chat's other person
  if (!group?.dm || !group.members?.includes(user.uid)) return json({ error: 'The assistant answers 1:1 calls only' }, 400);
  if (action === 'note') {                         // you, watching your assistant's call: a note it passes on to the caller
    const lv = await store.get(`al/${room}`);
    if (!liveView(lv) || lv.for !== user.uid) return json({ error: 'Your assistant isn’t on a call here', code: 'no_call' }, 409);
    const text = clean(body.text, 300); if (!text) return json({ error: 'Write a note' }, 400);
    const notes = [...(lv.notes || []), { text, pos: (lv.said || []).length, at: Date.now() }].slice(-10);
    await saveLive(store, room, { ...lv, notes });
    return json({ ok: true, notes: liveView({ ...lv, notes, upd: Date.now() }).notes });
  }
  if (action === 'rsvp') {                         // you answer a request the caller made on the call: confirm or decline
    const mkey = typeof body.key === 'string' && body.key.startsWith(`m/${room}/`) ? body.key : null;
    const m = mkey && await store.get(mkey), i = Number(body.i);
    const r = m?.sys === 'aicall' && m.aicall?.for === user.uid ? m.aicall.requests?.[i] : null;
    if (!r) return json({ error: 'Request not found' }, 404);
    const answer = body.answer === 'yes' ? 'yes' : body.answer === 'no' ? 'no' : null; if (!answer) return json({ error: 'Confirm or decline' }, 400);
    const prev = ((await store.get(`x/${room}`)) || {})[mkey]?.rsvp || {};
    if (prev[i]) return json({ error: 'You already answered this' }, 409);
    const edit = await recordEdit(store, room, mkey, { rsvp: { ...prev, [i]: { a: answer, at: Date.now() } } });
    const what = r.title + (r.when ? ` (${r.when})` : '');
    await postMessage(store, { room, group, user, text: clean(answer === 'yes' ? `✅ Confirmed: ${what}` : `❌ Can’t do: ${what}${body.why ? ' — ' + clean(body.why, 200) : ''}`, 600), notify: true }, push);
    let remind = 0;
    if (answer === 'yes' && r.due && body.remind !== false) {      // a reminder 30 min before (or at the time, if that's sooner)
      const now = Date.now(), at = r.due - 30 * 60_000 > now + 60_000 ? r.due - 30 * 60_000 : r.due;
      if (at > now + 30_000 && at < now + 365 * 864e5) {
        await store.set(`rm/${String(at).padStart(13, '0')}-${crypto.randomBytes(4).toString('hex')}`, { uid: user.uid, room, key: mkey, preview: `${m.name}: ${r.title}`.slice(0, 140), at });
        remind = at;
      }
    }
    return json({ ok: true, edit, remind });
  }
  const peerUid = group.members.find(u => u !== user.uid);
  const peer = peerUid && await store.get(`u/${peerUid}`);
  if (!peer) return json({ error: 'Not found' }, 404);
  const on = !!peer.ai?.on;

  if (action === 'assistant') { const v = viewSettings(peer); return json({ on: on && !!ai, name: peer.name, after: v.after, voice: v.voice, greeting: v.greeting }); }     // does this person have an assistant?
  if (!on) return json({ error: `${peer.name} hasn’t turned on an AI assistant`, code: 'off' }, 409);
  if (!ai) return json({ error: 'The AI assistant isn’t set up on this server', code: 'no_ai' }, 501);
  const said = cleanSaid(body.said);
  const callerLang = langName(body.lang);

  if (action === 'turn') {                         // the assistant's next line (the first call has nothing said yet: it greets)
    if (!said.length) {
      const k = `ac/${room}/${user.uid}`, day = new Date().toISOString().slice(0, 10), c = await store.get(k);
      const n = c?.day === day ? c.n : 0;
      if (n >= MAX_CALLS_PER_DAY) return json({ error: `${peer.name}’s assistant has taken enough calls from you today — send a message instead`, code: 'limit' }, 429);
      await store.set(k, { day, n: n + 1, open: Date.now() });     // a call is open: finish may post it
    }
    if (said.length >= MAX_TURNS * 2) return json({ reply: '', end: true });
    const prev = await store.get(`al/${room}`), same = said.length && prev?.by === user.uid && !prev.done;
    const live = { by: user.uid, byName: user.name, for: peerUid, forName: peer.name, at: same ? prev.at : Date.now(), notes: same ? prev.notes || [] : [] };
    const pending = live.notes.filter(n => !n.sent);
    await saveLive(store, room, { ...live, said, thinking: true });       // what the caller just said shows up right away
    if (!said.length) {                                                   // tell the person: they can watch it live, or take the call
      const job = getVapid(store, push?.vapidEnv).then(vapid => notifyUser(store, peerUid, { type: 'aicall', room, title: `${user.name} is talking to your AI assistant`, body: 'Tap to see it live, or take the call', url: `/#/g/${room}` }, { vapid, sender: push?.pushSender, siteOrigin: push?.origin }));
      if (push?.waitUntil) push.waitUntil(job); else await job;
    }
    const pv = viewSettings(peer), female = pv.voice.startsWith('f');
    const system = [
      `You are the AI assistant of ${peer.name}, answering a phone call in Intra Chat (a chat app) because ${peer.name} didn't pick up. The caller is ${user.name}.`,
      `This is a live voice call: everything you write is spoken aloud by the phone. Reply in one to three short, warm, natural sentences, with no lists, markdown, emoji or stage directions.`,
      `Language: always reply in the language the caller is speaking${callerLang ? ` (their phone is set to ${callerLang})` : ''}, including mixed languages such as Hinglish. Write it in that language's usual script.`,
      `Say you are ${peer.name}'s AI assistant in your first line. Never claim to be ${peer.name} or a human. If asked, say you're an AI.`,
      `You speak with a ${female ? 'female' : 'male'} voice: in languages with grammatical gender (such as Hindi), use ${female ? 'feminine' : 'masculine'} forms when you talk about yourself.`,
      ...(pv.greeting && !said.length ? [`The caller has just heard a short greeting that ${peer.name} recorded in their own voice, saying they can't pick up. Don't repeat it: just say briefly that you're ${peer.name}'s AI assistant and ask how you can help.`] : []),
      `If the caller asks ${peer.name} to do something or proposes a plan (a meeting, a call back, a task, a deadline), repeat it back with the day and time to check you have it right, and say ${peer.name} will confirm in the chat. Never confirm it yourself.`,
      `Your job: find out why ${user.name} is calling and take a clear message. Ask a short follow-up only if something important is missing (what it's about, how urgent, a time or number to call back). ${peer.name} will see the whole conversation in the chat.`,
      `Don't promise anything on ${peer.name}'s behalf, don't make plans or commitments, and don't share anything about ${peer.name} beyond what's in their note below.`,
      peer.ai?.note ? `${peer.name}'s note for callers (use it when it helps; it's from ${peer.name}):\n<note>${peer.ai.note}</note>` : `${peer.name} left no note, so you don't know where they are or when they'll be free.`,
      `When the caller has said what they need, or says goodbye, confirm you'll pass the message on, say goodbye and set "end" to true.`,
      ...(pending.length ? [`${peer.name} is following this call and has just sent you a message for ${user.name}. Pass it on now, first thing in your reply, in the caller's language (you may share it — it's from ${peer.name}), then carry on:\n${pending.map(n => `<message>${n.text}</message>`).join('\n')}`] : []),
    ].join('\n\n');
    const messages = said.length ? said.map(s => ({ role: s.who === 'ai' ? 'assistant' : 'user', content: s.text })) : [];
    // the API needs a user turn first and last: the call connecting stands in for the first one
    messages.unshift({ role: 'user', content: '(The call connects. Greet the caller.)' });
    const merged = messages.reduce((out, m) => { const last = out[out.length - 1]; if (last && last.role === m.role) last.content += '\n' + m.content; else out.push({ ...m }); return out; }, []);
    if (merged[merged.length - 1].role !== 'user') merged.push({ role: 'user', content: pending.length ? `(The caller is listening. Pass on ${peer.name}'s message now.)` : '(The caller is silent.)' });
    try {
      const r = await ai.ask({ system, messages: merged, maxTokens: 1500, schema: { type: 'object', properties: { reply: { type: 'string' }, end: { type: 'boolean' } }, required: ['reply', 'end'], additionalProperties: false } });
      const reply = clean(r.reply, 800);
      const relayed = new Set(pending.map(n => n.at));                     // notes that came in meanwhile stay pending
      const latest = (await store.get(`al/${room}`))?.notes || live.notes;
      const notes = latest.map(n => relayed.has(n.at) ? { ...n, sent: true } : n);   // (al/ was written for this call above)
      await saveLive(store, room, { ...live, notes, said: [...said, { who: 'ai', text: reply }].slice(-MAX_TURNS * 2) });
      return json({ reply, end: !!r.end });
    } catch (e) { await saveLive(store, room, { ...live, said }); return friendly(e); }
  }

  if (action === 'finish') {                       // the call is over: transcript + summary into the chat
    const k = `ac/${room}/${user.uid}`, c = await store.get(k);
    if (!c?.open || Date.now() - c.open > 30 * 60_000) return json({ error: 'No assistant call to finish', code: 'no_call' }, 409);
    await store.set(k, { ...c, open: 0 });                       // each call is posted once
    const lv = await store.get(`al/${room}`);
    const notes = lv?.by === user.uid && !lv.done ? (lv.notes || []).map(n => ({ text: n.text, pos: n.pos })) : [];
    if (lv?.by === user.uid && !lv.done) await saveLive(store, room, { ...lv, done: true });   // the live view closes
    if (!said.some(s => s.who === 'caller')) return json({ ok: true, posted: false });   // the caller said nothing
    const to = langName(peer.ai?.lang) || 'English';
    let sum = { summary: '', urgent: false, requests: [] };
    const tz = Math.max(-840, Math.min(Number(body.tz) || 0, 840));           // the caller's offset from UTC, in minutes
    const local = new Date(Date.now() + tz * 60_000), today = local.toISOString().slice(0, 16).replace('T', ' ');
    const dayName = local.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    try {
      sum = await ai.ask({ maxTokens: 2000,
        system: `You summarise phone calls that an AI assistant answered for ${peer.name}. Write for ${peer.name}, in ${to}, in one to three plain sentences: who called, what they want, and anything to act on (times, numbers, deadlines). Set "urgent" when the caller said it's urgent or an emergency.
Also list in "requests" each thing the caller asked ${peer.name} to do or agree to (a meeting, a call back, a task, a deadline) — at most five, none if there are none. For each: "title" is a short action in ${to} (e.g. "Meet at the café"); "kind" is meeting, call, task or other; "when" is the time in words in ${to} ("Saturday 5 pm"), or ""; "due" is that time as YYYY-MM-DDTHH:MM in the caller's local time, or "" if no clear time was given. Now it is ${dayName} ${today} for the caller.`,
        schema: { type: 'object', properties: { summary: { type: 'string' }, urgent: { type: 'boolean' },
          requests: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, kind: { type: 'string', enum: ['meeting', 'call', 'task', 'other'] }, when: { type: 'string' }, due: { type: 'string' } }, required: ['title', 'kind', 'when', 'due'], additionalProperties: false } } },
          required: ['summary', 'urgent', 'requests'], additionalProperties: false },
        messages: [{ role: 'user', content: `Caller: ${user.name}\n\n<transcript>\n${said.map(s => `${s.who === 'ai' ? 'Assistant' : user.name}: ${s.text}`).join('\n')}\n</transcript>` }] });
    } catch { sum = { summary: '', urgent: false, requests: [] }; }            // the transcript still goes in
    const toEpoch = d => { const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d || '') ? Date.parse(d + ':00Z') - tz * 60_000 : NaN; return t > Date.now() && t < Date.now() + 365 * 864e5 ? t : 0; };
    const requests = (Array.isArray(sum.requests) ? sum.requests : []).slice(0, 5).map(r => ({ title: clean(r?.title, 120), kind: ['meeting', 'call', 'task'].includes(r?.kind) ? r.kind : 'other', when: clean(r?.when, 60), due: toEpoch(r?.due) })).filter(r => r.title);
    const secs = Math.max(0, Math.min(Number(body.secs) || 0, 3600));
    const summary = clean(sum.summary, 800);
    const text = `${sum.urgent ? 'Urgent — ' : ''}${user.name} called and ${peer.name}’s assistant answered${summary ? ': ' + summary : ''}`;
    const msg = await postMessage(store, { room, group, user, text: clean(text, 1200), sys: 'aicall', notify: true,
      aicall: { for: peerUid, forName: peer.name, summary, urgent: !!sum.urgent, lang: to, secs, said: said.map(s => ({ who: s.who, text: s.text })), notes, requests } }, push);
    return json({ ok: true, posted: true, key: msg.key });
  }
  return json({ error: 'Not found' }, 404);
}
