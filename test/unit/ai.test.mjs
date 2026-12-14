// AI call assistant and translation, with a stand-in for Claude (no network).
import { ok } from '../helpers.mjs';
import { handle } from '../../lib/chat.mjs';
import { AI_MODEL } from '../../lib/ai.mjs';
const m = new Map(); const sent = []; const asked = [];
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => structuredClone(m.get(k) ?? null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); }, setFile: async () => {}, getFile: async () => null, delFile: async () => {} };
let answer = () => ({ reply: 'Hi', end: false }), stop = 'end_turn';
const fake = { beta: { messages: { create: async req => { asked.push(req); return { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(answer(req)) }] }; } } } };
let opts = { aiClient: fake, pushSender: async (sub, payload) => sent.push({ to: sub.endpoint.split('/').pop(), ...JSON.parse(payload) }) };
const call = async (route, body = {}, u) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: { authorization: 'Bearer ' + u.token, 'x-chat-device': (u.uid + 'a'.repeat(40)).slice(0, 32).replace(/[^a-f0-9]/g, 'b') }, body: JSON.stringify(body) }), store, opts); return [r.status, await r.json()]; };
const signup = async (un, name) => { const r = await handle(new Request('https://x/api/auth/signup', { method: 'POST', body: JSON.stringify({ username: un, name, password: 'quiet-river-42' }) }), store, opts); const d = await r.json(); return { token: d.token, uid: d.user.uid }; };
const K = await signup('kunik', 'Kunik'), S = await signup('sejal', 'Sejal'), C = await signup('chin', 'Chin');
await call('push/subscribe', { subscription: { endpoint: 'https://push.example/s', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } } }, S);
await call('friends/request', { uid: S.uid }, K); await call('friends/respond', { uid: K.uid, accept: true }, S);
const [, dm] = await call('friends/dm', { uid: S.uid }, K); const room = dm.room;
let s, d;

// settings: off by default; Sejal turns hers on, with a note and Hindi summaries
[, d] = await call('ai/settings', {}, S); ok(d.settings.on === false && d.available === true && d.langs.hi === 'Hindi', 'the assistant is off by default; the server has AI');
[, d] = await call('ai/assistant', { room }, K); ok(d.on === false, 'Kunik sees Sejal has no assistant yet');
[s, d] = await call('ai/turn', { room, said: [] }, K); ok(s === 409 && d.code === 'off', 'with it off, it never answers');
[, d] = await call('ai/settings', { set: { on: true, note: 'In class till 5 pm. For anything urgent, text me.', lang: 'hi' } }, S);
ok(d.settings.on && d.settings.lang === 'hi' && d.settings.note.includes('class'), 'Sejal turns on her assistant (note, Hindi summaries)');
[, d] = await call('ai/assistant', { room }, K); ok(d.on === true && d.name === 'Sejal', 'Kunik’s app knows Sejal’s assistant can answer');

// the call: greeting, then a turn in Hindi
answer = () => ({ reply: 'नमस्ते! मैं सेजल की AI असिस्टेंट हूँ।', end: false });
[s, d] = await call('ai/turn', { room, lang: 'hi-IN', said: [] }, K);
const g = asked.at(-1);
ok(s === 200 && d.reply.startsWith('नमस्ते') && d.end === false, 'the assistant greets (in the caller’s language)');
ok(g.model === AI_MODEL && g.fallbacks === 'default' && g.betas.includes('server-side-fallback-2026-07-01') && g.output_config.format.type === 'json_schema' && g.output_config.effort === 'low', 'Claude request: model, fallbacks, JSON reply, low effort');
ok(g.system.includes('Sejal') && g.system.includes('Kunik') && g.system.includes('In class till 5 pm') && g.system.includes('Hindi') && /AI assistant/.test(g.system), 'it knows who it speaks for, the caller, her note, the caller’s language, and says it’s an AI');
ok(g.messages[0].role === 'user' && g.messages.at(-1).role === 'user', 'the conversation starts and ends with a user turn');
answer = () => ({ reply: 'ठीक है, मैं सेजल को बता दूँगी। अलविदा!', end: true });
const said = [{ who: 'ai', text: 'नमस्ते! मैं सेजल की AI असिस्टेंट हूँ।' }, { who: 'caller', text: 'Haan, usse bolna kal 10 baje project meeting hai, notes le aaye.' }];
[s, d] = await call('ai/turn', { room, lang: 'hi-IN', said }, K);
const t = asked.at(-1);
ok(d.end === true && t.messages.at(-2).role === 'assistant' && t.messages.at(-1).content.includes('project meeting'), 'the caller’s words reach Claude in order; the assistant ends the call');

// finish: transcript + Hindi summary posted in the chat; Sejal is notified
answer = () => ({ summary: 'कुनिक ने बताया कि कल सुबह 10 बजे प्रोजेक्ट मीटिंग है।', urgent: false });
sent.length = 0;
[s, d] = await call('ai/finish', { room, lang: 'hi-IN', secs: 42, said: [...said, { who: 'ai', text: 'ठीक है, मैं सेजल को बता दूँगी। अलविदा!' }] }, K);
ok(s === 200 && d.posted, 'the call is written into the chat');
ok(asked.at(-1).system.includes('in Hindi') && asked.at(-1).messages[0].content.includes('project meeting'), 'the summary is asked for in Sejal’s language, from the transcript');
[, d] = await call('poll', { room }, S);
const note = d.messages.find(x => x.sys === 'aicall');
ok(note && note.aicall.said.length === 3 && note.aicall.summary.includes('प्रोजेक्ट') && note.aicall.for === S.uid && note.aicall.secs === 42, 'Sejal sees the whole transcript and the summary');
ok(sent.some(x => x.to === 's'), 'Sejal gets a notification');
[s, d] = await call('ai/finish', { room, said }, K); ok(s === 409, 'a call is posted only once');
[s, d] = await call('ai/finish', { room, said }, S); ok(s === 409, 'nobody can post a made-up assistant call');
await call('ai/turn', { room, said: [] }, K);
[s, d] = await call('ai/finish', { room, said: [{ who: 'ai', text: 'Hello?' }] }, K); ok(s === 200 && !d.posted, 'a call where the caller said nothing isn’t posted');

// limits and safety
[s] = await call('ai/turn', { room, said: [] }, C); ok(s === 403 || s === 400, 'someone outside the 1:1 chat can’t use it');
for (let i = 0; i < 8; i++) await call('ai/turn', { room, said: [] }, K);
[s, d] = await call('ai/turn', { room, said: [] }, K); ok(s === 429 && d.code === 'limit', 'at most 10 assistant calls a day from one caller');
stop = 'refusal'; [s, d] = await call('ai/turn', { room: room, said }, K); ok(s === 502 && d.code === 'refusal', 'a declined answer is an error, not garbage'); stop = 'end_turn';

// translate
answer = () => ({ translation: 'See you tomorrow at 10!', from: 'Hindi' });
[s, d] = await call('ai/translate', { text: 'कल 10 बजे मिलते हैं!', to: 'en' }, S);
ok(s === 200 && d.translation === 'See you tomorrow at 10!' && d.from === 'Hindi' && asked.at(-1).system.includes('into English'), 'messages translate into a chosen language');

// no API key on the server: clear errors, nothing breaks
opts = { pushSender: opts.pushSender };
[, d] = await call('ai/assistant', { room }, K); ok(d.on === false, 'without an API key, callers never get the assistant');
[s, d] = await call('ai/translate', { text: 'hi', to: 'hi' }, K); ok(s === 501 && d.code === 'no_ai', 'translation says it isn’t set up');

// the free AI (Workers AI binding): same routes, an open model answering in JSON
const runs = []; let wReply = () => '{"reply": "नमस्ते, मैं सेजल की AI असिस्टेंट हूँ।", "end": false}', wFail = null;
const workersAi = { run: async (model, input) => { runs.push({ model, input }); if (wFail) throw new Error(wFail); return { choices: [{ finish_reason: 'stop', message: { content: wReply() } }] }; } };
opts = { pushSender: opts.pushSender, workersAi };
const D = await signup('dev', 'Dev');
await call('friends/request', { uid: S.uid }, D); await call('friends/respond', { uid: D.uid, accept: true }, S);
const [, dm2] = await call('friends/dm', { uid: S.uid }, D);
[, d] = await call('ai/assistant', { room: dm2.room }, D); ok(d.on === true, 'with no API key, the free Workers AI powers the assistant');
[s, d] = await call('ai/turn', { room: dm2.room, lang: 'hi', said: [] }, D);
const w = runs.at(-1);
ok(s === 200 && d.reply.startsWith('नमस्ते') && d.end === false, 'the free AI answers the call');
ok(w.model.startsWith('@cf/') && w.input.messages[0].role === 'system' && w.input.messages[0].content.includes('Sejal') && w.input.messages[0].content.includes('JSON') && w.input.chat_template_kwargs.enable_thinking === false && w.input.response_format.type === 'json_schema', 'it gets the same instructions, JSON only, no slow “thinking”');
wReply = () => 'Sure! ```json\n{"translation": "See you tomorrow", "from": "Hindi"}\n```';
[s, d] = await call('ai/translate', { text: 'kal milte hain', to: 'en' }, D); ok(s === 200 && d.translation === 'See you tomorrow', 'its JSON is found even inside extra text');
wFail = '4006: you have used up your daily free allocation of 10,000 neurons';
[s, d] = await call('ai/translate', { text: 'kal milte hain', to: 'en' }, D); ok(s === 429 && /free AI allowance for today/.test(d.error), 'when the free daily allowance runs out, it says so');

// how soon it answers, and watching it live
wFail = null; wReply = () => '{"reply": "Hi, I’m Sejal’s AI assistant.", "end": false}';
[, d] = await call('ai/settings', { set: { on: true, lang: 'hi', after: 5 } }, S); ok(d.settings.after === 5, 'Sejal sets her assistant to answer after 5 seconds');
[, d] = await call('ai/settings', { set: { on: true, lang: 'hi', after: 7 } }, S); ok(d.settings.after === 15, 'only the offered times are kept (else 15 s)');
await call('ai/settings', { set: { on: true, lang: 'hi', after: 10 } }, S);
[, d] = await call('ai/assistant', { room: dm2.room }, D); ok(d.after === 10, 'the caller’s app knows when to hand over');
sent.length = 0;
await call('ai/turn', { room: dm2.room, said: [] }, D);
ok(sent.some(x => x.to === 's' && /Dev is talking to your AI assistant/.test(x.title)), 'Sejal gets “Dev is talking to your AI assistant”');
[, d] = await call('poll', { room: dm2.room }, S);
ok(d.call?.ai?.by === D.uid && d.call.ai.for === S.uid && d.call.ai.said.at(-1).text.startsWith('Hi, I’m') && !d.call.id, 'Sejal’s chat shows the call live (no ringing call to join)');
const said2 = [{ who: 'ai', text: 'Hi, I’m Sejal’s AI assistant.' }, { who: 'caller', text: 'Wake up, the house is on fire!' }];
wReply = () => { return '{"reply": "I’ll tell her right away.", "end": false}'; };
await call('ai/turn', { room: dm2.room, said: said2 }, D);
[, d] = await call('poll', { room: dm2.room }, S);
ok(d.call.ai.said.length === 3 && d.call.ai.said[1].text.includes('fire') && !d.call.ai.thinking, 'each turn shows up live, the caller’s words and the reply');
await call('ai/finish', { room: dm2.room, said: [...said2, { who: 'ai', text: 'I’ll tell her right away.' }] }, D);
[, d] = await call('poll', { room: dm2.room }, S); ok(!d.call?.ai, 'when the call ends, the live view closes');

// Sejal sends her assistant a note during the call; it passes it on
wReply = () => '{"reply": "Hi, I’m Sejal’s AI assistant.", "end": false}';
await call('ai/turn', { room: dm2.room, said: [] }, D);
[s, d] = await call('ai/note', { room: dm2.room, text: 'I’ll call you back in 10 minutes' }, D); ok(s === 409, 'only the person the assistant speaks for can send it notes');
[s, d] = await call('ai/note', { room: dm2.room, text: 'I’ll call you back in 10 minutes' }, S); ok(s === 200 && d.notes[0].text.includes('10 minutes') && !d.notes[0].sent, 'Sejal sends a note while she watches');
[, d] = await call('poll', { room: dm2.room }, D); ok(d.call?.ai?.notes?.length === 1 && d.call.ai.notes[0].pos === 1, 'the caller’s phone sees a note is waiting (so it can ask for the next line now)');
wReply = () => '{"reply": "Sejal says she’ll call you back in 10 minutes.", "end": false}';
const said3 = [{ who: 'ai', text: 'Hi, I’m Sejal’s AI assistant.' }];
await call('ai/turn', { room: dm2.room, said: said3 }, D);
const nr = runs.at(-1).input;
ok(nr.messages[0].content.includes('<message>I’ll call you back in 10 minutes</message>') && /Pass on Sejal's message now/.test(nr.messages.at(-1).content), 'the assistant is told to pass the note on now, even if the caller is quiet');
[, d] = await call('poll', { room: dm2.room }, S); ok(d.call.ai.notes[0].sent === true, 'the note shows as passed on');
await call('ai/turn', { room: dm2.room, said: [...said3, { who: 'ai', text: 'Sejal says she’ll call you back in 10 minutes.' }, { who: 'caller', text: 'Okay thanks' }] }, D);
ok(!runs.at(-1).input.messages[0].content.includes('<message>'), 'a note is passed on once');
wReply = () => '{"summary": "Dev called; Sejal will call back.", "urgent": false}';
await call('ai/finish', { room: dm2.room, said: [...said3, { who: 'caller', text: 'Okay thanks' }] }, D);
[, d] = await call('poll', { room: dm2.room }, S);
ok(d.messages.filter(x => x.sys === 'aicall').at(-1).aicall.notes?.[0]?.text.includes('10 minutes'), 'the note is kept in the call’s transcript');

// catch me up
await call('send', { room: dm2.room, text: 'Movie tonight at 8?' }, D); await call('send', { room: dm2.room, text: 'PVR at Phoenix' }, D); await call('send', { room: dm2.room, text: 'Bring Riya too' }, D);
wReply = () => '{"summary": "Dev planned a movie tonight.", "points": ["8 pm at PVR Phoenix", "Bring Riya"]}';
[s, d] = await call('ai/catchup', { room: dm2.room, to: 'hi' }, S);
ok(s === 200 && d.points.length === 2 && d.count >= 3, 'Catch me up summarises the chat');
const cu = runs.at(-1).input.messages;
ok(cu[0].content.includes('in Hindi') && cu[1].content.includes('Bring Riya') && !cu[1].content.includes('assistant answered'), 'in your language, from the chat’s messages (not the assistant’s call cards)');
[s] = await call('ai/catchup', { room: dm2.room }, C); ok(s === 403, 'only people in the chat can summarise it');

// voice, greeting in your own voice, and requests to confirm
[, d] = await call('ai/settings', { set: { on: true, lang: 'en', after: 10, voice: 'm-deep', greeting: { url: '/api/file/' + 'a'.repeat(24), secs: 6 } } }, S);
ok(d.settings.voice === 'm-deep' && d.settings.greeting.secs === 6, 'Sejal picks a deep male voice and records a greeting');
[, d] = await call('ai/settings', { set: { on: true, lang: 'en', voice: 'robot', greeting: { url: 'https://evil.example/x.mp3' } } }, S);
ok(d.settings.voice === 'f-warm' && d.settings.greeting === null, 'only offered voices, and only greetings uploaded here');
await call('ai/settings', { set: { on: true, lang: 'en', after: 10, voice: 'm-deep', greeting: { url: '/api/file/' + 'b'.repeat(24), secs: 5 } } }, S);
[, d] = await call('ai/settings', { set: { on: true, lang: 'en', after: 10, voice: 'm-deep' } }, S); ok(d.settings.greeting?.url.endsWith('b'.repeat(24)), 'changing other settings keeps the greeting');
[, d] = await call('ai/assistant', { room: dm2.room }, D); ok(d.voice === 'm-deep' && d.greeting.url.endsWith('b'.repeat(24)), 'the caller’s phone gets the voice and the greeting to play');
wReply = () => '{"reply": "Hi, I’m Sejal’s AI assistant. How can I help?", "end": false}';
await call('ai/turn', { room: dm2.room, said: [] }, D);
let sys = runs.at(-1).input.messages[0].content;
ok(/male voice/.test(sys) && /masculine forms/.test(sys) && /recorded in their own voice/.test(sys) && /confirm in the chat\. Never confirm it yourself/.test(sys), 'it speaks as the voice chosen, doesn’t repeat the greeting, and never confirms plans itself');
const said4 = [{ who: 'ai', text: 'Hi' }, { who: 'caller', text: 'Can we meet Saturday 5 pm at the café? And send me the notes by tomorrow.' }];
const sat = new Date(Date.now() + 3 * 864e5); const iso = sat.toISOString().slice(0, 10) + 'T17:00';
wReply = () => JSON.stringify({ summary: 'Dev wants to meet Saturday.', urgent: false, requests: [{ title: 'Meet at the café', kind: 'meeting', when: 'Saturday 5 pm', due: iso }, { title: 'Send the notes', kind: 'task', when: 'tomorrow', due: '' }, { title: 'Old thing', kind: 'party', when: '', due: '2001-01-01T10:00' }] });
await call('ai/finish', { room: dm2.room, said: said4, tz: 330 }, D);
ok(/caller's local time/.test(runs.at(-1).input.messages[0].content) && /Now it is \w+day /.test(runs.at(-1).input.messages[0].content), 'the summary is told the caller’s date and time, to work out “Saturday”');
[, d] = await call('poll', { room: dm2.room }, S);
const card = d.messages.filter(x => x.sys === 'aicall').at(-1);
const reqs = card.aicall.requests;
ok(reqs.length === 3 && reqs[0].due === Date.parse(iso + ':00Z') - 330 * 60_000 && reqs[1].due === 0 && reqs[2].kind === 'other' && reqs[2].due === 0, 'requests come with their time (in the caller’s time zone); past or unclear times are left out');
[s] = await call('ai/rsvp', { room: dm2.room, key: card.key, i: 0, answer: 'yes' }, D); ok(s === 404, 'only Sejal can answer requests made to her');
sent.length = 0;
[s, d] = await call('ai/rsvp', { room: dm2.room, key: card.key, i: 0, answer: 'yes' }, S);
ok(s === 200 && d.edit.rsvp[0].a === 'yes' && d.remind === reqs[0].due - 30 * 60_000, 'Sejal confirms; she gets a reminder 30 minutes before');
ok([...m.keys()].some(k => k.startsWith('rm/') && m.get(k).uid === S.uid && m.get(k).at === d.remind), 'the reminder is scheduled');
[, d] = await call('poll', { room: dm2.room }, D);
ok(d.messages.some(x => x.text === '✅ Confirmed: Meet at the café (Saturday 5 pm)' && x.uid === S.uid) && d.edits[card.key]?.rsvp?.[0]?.a === 'yes', 'Dev sees “✅ Confirmed: Meet at the café (Saturday 5 pm)” and the card shows it');
[s] = await call('ai/rsvp', { room: dm2.room, key: card.key, i: 0, answer: 'no' }, S); ok(s === 409, 'an answer can’t be changed silently');
[s, d] = await call('ai/rsvp', { room: dm2.room, key: card.key, i: 1, answer: 'no', why: 'busy till Monday' }, S);
[, d] = await call('poll', { room: dm2.room }, D);
ok(d.messages.some(x => x.text === '❌ Can’t do: Send the notes (tomorrow) — busy till Monday'), 'declining tells the caller, with a reason');
