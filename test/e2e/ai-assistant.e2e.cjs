// AI call assistant and translation in the app. Claude's answers are stubbed in the browser (the server side is in test/unit/ai.test.mjs);
// speech is a fake recogniser that "hears" one sentence, and a voice that finishes at once.
const { URL, RUN, OUT, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'kunik'); await signup(B, 'Bob', 'bob');
  // a 1:1 chat
  const bUid = await B.evaluate(() => me.uid);
  await A.evaluate(u => api('friends/request', { room: 'general', uid: u }), bUid);
  const aUid = await A.evaluate(() => me.uid);
  await B.evaluate(u => api('friends/respond', { room: 'general', uid: u, accept: true }), aUid);
  const room = await A.evaluate(u => api('friends/dm', { room: 'general', uid: u }).then(r => r.room), bUid);

  // Bob turns on his assistant in Settings (real server)
  await B.evaluate(() => setTab('settings')); await B.waitForSelector('#settingsBody .set-row:has-text("AI call assistant")');
  await B.click('#settingsBody .set-row:has-text("AI call assistant")'); await B.waitForSelector('#aiSettingsSheet[open] .set-switch-row[aria-checked="false"]');
  expect(await B.locator('#aiSettingsSheet .ai-set-opts.off').count() === 1, 'while it’s off, the switch says Off and the options are dimmed');
  await B.click('#aiSettingsSheet .set-switch-row'); await B.waitForSelector('#aiSettingsSheet .set-switch-row[aria-checked="true"]'); await B.waitForTimeout(400);
  await B.click('#aiSettingsSheet .set-row:has-text("Summary language")'); await B.waitForSelector('#modalChoices button:has-text("Hindi")');
  await B.click('#modalChoices button:has-text("Hindi")'); await B.waitForTimeout(700);
  expect((await B.locator('#aiSettingsSheet .set-row:has-text("Summary language")').innerText()).includes('Hindi'), 'the panel shows the new language at once');
  await B.click('#aiSettingsSheet .sheet-head .icon-btn'); await B.waitForTimeout(400);
  const st = await B.evaluate(() => api('ai/settings', { room: 'general' }).then(r => r.settings));
  expect(st.on === true && st.lang === 'hi', 'Bob turns on his AI call assistant with Hindi summaries');
  expect(/On — answers after 15 s · summaries in Hindi/.test(await B.locator('#settingsBody').innerText()), 'Settings shows it’s on');

  // Kunik's side: stub Claude, fake speech
  const real = await A.evaluate(r => api('ai/assistant', { room: r }), room);
  expect(real.on === false && real.name === 'Bob', 'with no AI key on this test server, the assistant isn’t offered');
  await A.route('**/api/ai/assistant', r => r.fulfill({ json: { on: true, name: 'Bob' } }));
  const turns = [];
  await A.route('**/api/ai/turn', async r => { const b = r.request().postDataJSON(); turns.push(b);
    await r.fulfill({ json: b.said.length ? { reply: 'Okay, I’ll tell Bob. Bye!', end: true } : { reply: 'Hi, I’m Bob’s AI assistant. What should I tell him?', end: false } }); });
  let finished = null;
  await A.route('**/api/ai/finish', async r => { finished = r.request().postDataJSON(); await r.fulfill({ json: { ok: true, posted: true } }); });
  await A.route('**/api/ai/translate', async r => { const b = r.request().postDataJSON(); await r.fulfill({ json: { translation: `[${b.to}] ` + b.text.split('\n')[0], from: 'English', to: 'Hindi' } }); });
  await A.evaluate(() => {
    window.webkitSpeechRecognition = window.SpeechRecognition = class { start() { setTimeout(() => { this.onresult?.({ results: [[{ transcript: 'Tell him the meeting is at 10' }]] }); this.onend?.(); }, 300); } abort() {} };
    window.speechSynthesis.speak = u => setTimeout(() => u.onend?.(), 50);
  });
  await A.goto(URL + '/#/g/' + room); await A.waitForSelector('#text'); await A.waitForTimeout(800);
  await A.click('#callBtn'); await A.waitForSelector('#modal[open]');
  expect((await A.locator('#modalChoices button').allTextContents()).includes('Talk to Bob’s AI assistant'), 'calling Bob offers his AI assistant');
  await A.click('#modalChoices button:has-text("AI assistant")');
  await A.waitForSelector('.ai-call .ai-line.ai');
  expect((await A.locator('.ai-call .ai-who').innerText()) === 'Bob’s AI assistant', 'the assistant call screen opens');
  await A.screenshot({ path: OUT + '/ai-call.png' });
  for (let i = 0; i < 40 && !finished; i++) await A.waitForTimeout(150);
  expect(turns.length === 2 && turns[1].said[1]?.who === 'caller' && turns[1].said[1].text === 'Tell him the meeting is at 10', 'it hears Kunik and sends what he said');
  expect(finished && finished.said.length === 3 && finished.room === room && await A.locator('.ai-call').count() === 0, 'the assistant ends the call and the transcript is sent');
  expect(/Message left for Bob/.test(await A.evaluate(() => document.body.innerText)), 'Kunik sees “Message left for Bob”');

  // typing works too (no speech recognition)
  turns.length = 0; finished = null;
  await A.evaluate(() => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; aiCallOpen(current, 'Bob'); });
  await A.waitForSelector('.ai-call .ai-type input'); await A.waitForSelector('.ai-call .ai-line.ai');
  await A.fill('.ai-call .ai-type input', 'Call me back please'); await A.press('.ai-call .ai-type input', 'Enter');
  for (let i = 0; i < 40 && !finished; i++) await A.waitForTimeout(150);
  expect(finished?.said.some(s => s.who === 'caller' && s.text === 'Call me back please'), 'without a microphone you can type to the assistant');

  // the card in the chat (as Bob sees it)
  await A.evaluate(([b]) => render({ key: 'zz-ai', ts: Date.now(), name: 'Kunik', uid: 'x', room: current, sys: 'aicall', text: 'Kunik called',
    aicall: { for: b, forName: 'Bob', summary: 'Kunik says the meeting is at 10.', urgent: true, secs: 70, said: [{ who: 'ai', text: 'Hi' }, { who: 'caller', text: 'Meeting at 10' }] } }), [bUid]);
  const card = A.locator('.ai-card').last();
  expect((await card.innerText()).includes('Bob’s assistant took a call') && await card.locator('.ai-urgent').count() === 1, 'the chat shows the assistant’s call with an Urgent badge');
  await card.locator('button:has-text("Transcript")').click();
  expect(await card.locator('.ai-tr:not(.hidden) .ai-line').count() === 2, 'the full transcript opens');
  await card.locator('button:has-text("Translate")').click(); await A.waitForTimeout(400);
  expect((await card.locator('.ai-trans').innerText()).startsWith('['), 'the call can be translated');

  // Translate on any message
  await A.fill('#text', 'kal milte hain ' + RUN); await A.click('#sendBtn');
  const msg = A.locator('#messages .msg[data-key]', { hasText: 'kal milte hain ' + RUN }).last(); await msg.waitFor();
  await msg.dispatchEvent('contextmenu'); await A.waitForSelector('#msgMenu:not(.hidden)');
  await A.click('#mmActions button:has-text("Translate")'); await A.waitForTimeout(500);
  expect(/kal milte hain/.test(await msg.locator('.msg-trans').innerText()), 'messages translate from their menu');

  // Bob picks how soon his assistant answers
  await B.click('#settingsBody .set-row:has-text("AI call assistant")'); await B.waitForSelector('#aiSettingsSheet[open] .seg-btn');
  await B.click('#aiSettingsSheet .seg-btn:has-text("5 s")'); await B.waitForTimeout(700);
  await B.click('#aiSettingsSheet .sheet-head .icon-btn'); await B.waitForTimeout(400);
  expect((await B.evaluate(() => api('ai/settings', { room: 'general' }).then(r => r.settings.after))) === 5 && /answers after 5 s/.test(await B.locator('#settingsBody').innerText()), 'Bob sets his assistant to answer after 5 seconds');

  // Bob watches the call live (as his chat's poll shows it) and can take it
  await B.goto(URL + '/#/g/' + room); await B.waitForSelector('#text'); await B.waitForTimeout(600);
  const live = { by: aUid, byName: 'Kunik', for: bUid, forName: 'Bob', at: 1, said: [{ who: 'ai', text: 'Hi, I’m Bob’s AI assistant.' }, { who: 'caller', text: 'It’s urgent, call me!' }], thinking: true };
  await B.evaluate(l => callBannerUpdate({ ai: l }), live);
  await B.waitForSelector('#aiLiveSheet[open] .ai-live-log .ai-line');
  expect((await B.locator('#aiLiveSheet .ai-live-log').innerText()).includes('It’s urgent, call me!') && await B.locator('#aiLiveSheet .typing').count() === 1, 'Bob sees the conversation live (it opens by itself)');
  await B.evaluate(l => callBannerUpdate({ ai: { ...l, thinking: false, said: [...l.said, { who: 'ai', text: 'I’ll tell him now.' }] } }), live);
  expect((await B.locator('#aiLiveSheet .ai-live-log').innerText()).includes('I’ll tell him now.'), 'new lines appear as they’re said');
  // a quick note for the assistant to pass on (server stubbed: Bob's real server has no live call here)
  let noted = null;
  await B.route('**/api/ai/note', async r => { noted = r.request().postDataJSON(); await r.fulfill({ json: { ok: true, notes: [{ text: noted.text, pos: 3, sent: false }] } }); });
  await B.click('#aiLiveSheet .ai-quick button:has-text("call you back in 10")'); await B.waitForTimeout(400);
  expect(noted?.text === 'I’ll call you back in 10 minutes' && (await B.locator('#aiLiveSheet .ai-line.note').innerText()).includes('sending'), 'Bob taps “I’ll call you back in 10 minutes” and sees it going to his assistant');
  await B.fill('#aiLiveSheet .ai-note input', 'Tell him to check WhatsApp'); await B.press('#aiLiveSheet .ai-note input', 'Enter'); await B.waitForTimeout(300);
  expect(noted?.text === 'Tell him to check WhatsApp', 'or types his own note');
  await B.evaluate(l => callBannerUpdate({ ai: { ...l, thinking: false, said: [...l.said, { who: 'ai', text: 'I’ll tell him now.' }], notes: [{ text: 'I’ll call you back in 10 minutes', pos: 3, sent: true }] } }), live);
  expect((await B.locator('#aiLiveSheet .ai-line.note').innerText()).includes('passed on'), 'it shows when the assistant has passed it on');
  await B.waitForTimeout(700); await B.screenshot({ path: OUT + '/ai-live.png' });
  expect(await B.locator('#aiLiveSheet button:has-text("Take the call")').count() === 1, 'he can take the call');
  await B.click('#aiLiveSheet button:has-text("Let the assistant continue")');
  expect(await B.locator('#aiLiveBanner:not(.hidden)').count() === 1, 'a “talking to your assistant” banner stays in the chat');
  await B.click('#aiLiveBanner'); await B.waitForSelector('#aiLiveSheet[open]');
  await B.click('#aiLiveSheet button:has-text("Take the call")'); await B.waitForTimeout(800);
  expect(/Calls aren’t set up/.test(await B.evaluate(() => document.body.innerText)), 'Take the call starts a real call (this test server has no LiveKit)');
  await B.evaluate(() => callBannerUpdate(null));
  expect(await B.locator('#aiLiveBanner:not(.hidden)').count() === 0, 'the banner goes when the call ends');

  // Kunik's side: when Bob picks up, the assistant hands over and Kunik joins
  finished = null;
  await A.evaluate(() => { window.webkitSpeechRecognition = class { start() {} abort() {} }; window.__joined = null; window.callJoin = i => { window.__joined = i; }; aiCallOpen(current, 'Bob'); });
  await A.waitForSelector('.ai-call .ai-line.ai');
  await A.evaluate(u => callBannerUpdate({ id: 'c1', video: false, byName: 'Bob', at: Date.now(), people: [{ uid: u, name: 'Bob' }] }), bUid);
  for (let i = 0; i < 20 && !finished; i++) await A.waitForTimeout(150);
  expect(await A.locator('.ai-call').count() === 0 && await A.evaluate(() => window.__joined?.id) === 'c1' && finished, 'when Bob takes the call, Kunik’s phone leaves the assistant and joins him');

  // the caller's phone: a note arrives while it listens → it asks for the next line at once
  turns.length = 0; finished = null;
  await A.unroute('**/api/ai/turn');
  await A.route('**/api/ai/turn', async r => { const b = r.request().postDataJSON(); turns.push(b); await r.fulfill({ json: { reply: turns.length === 1 ? 'Hi, I’m Bob’s AI assistant.' : 'Bob says he’ll call you back in 10 minutes. Bye!', end: turns.length > 1 } }); });
  await A.evaluate(() => { window.webkitSpeechRecognition = class { start() {} abort() { this.onend?.(); } }; aiCallOpen(current, 'Bob'); });
  await A.waitForSelector('.ai-call .ai-line.ai'); await A.waitForTimeout(400);
  await A.evaluate(([b, a]) => callBannerUpdate({ ai: { by: a, byName: 'Kunik', for: b, forName: 'Bob', at: 2, said: [{ who: 'ai', text: 'Hi' }], notes: [{ text: 'call back in 10', pos: 1, sent: false }] } }), [bUid, aUid]);
  for (let i = 0; i < 30 && !finished; i++) await A.waitForTimeout(150);
  expect(turns.length === 2 && !turns[1].said.some(x => x.who === 'caller') && finished, 'Kunik’s phone stops listening and the assistant passes on Bob’s note right away');

  // Catch me up
  await A.route('**/api/ai/catchup', r => r.fulfill({ json: { summary: 'Kunik and Bob planned a movie.', points: ['8 pm at PVR', 'Bring Riya'], count: 12 } }));
  await A.evaluate(() => { aiMine.available = true; });
  await A.click('#chatMenuBtn'); await A.click('text=Catch me up (AI summary)');
  await A.waitForSelector('#catchupSheet[open] .cu-points li');
  expect((await A.locator('#catchupSheet').innerText()).includes('8 pm at PVR'), 'Catch me up shows a summary and key points');
  await A.click('#catchupSheet button:has-text("Got it")'); await A.waitForTimeout(400);
  expect(!(await A.evaluate(() => $('catchupSheet').open)), 'and slides away when done');

  // Bob picks his assistant's voice (it plays a sample) and sees the greeting option
  await B.evaluate(() => { window.__said = []; aiSpeech.say = (t, l, v) => { window.__said.push(v); return Promise.resolve(); }; setTab('settings'); });
  await B.click('#settingsBody .set-row:has-text("AI call assistant")'); await B.waitForSelector('#aiSettingsSheet[open] .seg-btn:has-text("Male · deep")');
  expect(await B.locator('#aiSettingsSheet .set-row:has-text("AI call assistant")').count() === 0 && await B.locator('#aiSettingsSheet .switch').count() === 1, 'the settings panel opens straight away, already filled in');
  await B.click('#aiSettingsSheet .seg-btn:has-text("Male · deep")'); await B.waitForTimeout(700);
  expect((await B.evaluate(() => window.__said)).includes('m-deep') && (await B.evaluate(() => api('ai/settings', { room: 'general' }).then(r => r.settings.voice))) === 'm-deep', 'Bob hears a sample and picks “Male · deep”');
  expect((await B.locator('#aiSettingsSheet .set-row:has-text("Greeting in your voice")').innerText()).includes('None'), 'he can record a greeting in his own voice');
  await B.click('#aiSettingsSheet .set-row:has-text("Greeting in your voice")'); await B.waitForSelector('#greetSheet[open] .greet-rec');
  expect(await B.locator('#greetSheet .greet-status').innerText() === 'Tap to record (up to 12 s)', 'the recorder opens');
  await B.click('#greetSheet .sheet-head .icon-btn'); await B.waitForTimeout(300); await B.click('#aiSettingsSheet .sheet-head .icon-btn'); await B.waitForTimeout(300);

  // requests from the call: Bob confirms or declines; Kunik sees the answers
  await B.goto(URL + '/#/g/' + room); await B.waitForSelector('#text'); await B.waitForTimeout(600);
  const reqMsg = { key: 'zz-req', ts: Date.now(), name: 'Kunik', uid: aUid, room, sys: 'aicall', text: 'Kunik called',
    aicall: { for: bUid, forName: 'Bob', summary: 'Kunik wants to meet.', secs: 50, said: [{ who: 'caller', text: 'Meet Saturday 5?' }], requests: [{ title: 'Meet at the café', kind: 'meeting', when: 'Saturday 5 pm', due: Date.now() + 3 * 864e5 }, { title: 'Send the notes', kind: 'task', when: 'tomorrow', due: 0 }] } };
  const rsvps = [];
  await B.route('**/api/ai/rsvp', async r => { const b = r.request().postDataJSON(); rsvps.push(b); const prev = rsvps.slice(0, -1).reduce((o, x) => ({ ...o, [x.i]: { a: x.answer } }), {}); await r.fulfill({ json: { ok: true, edit: { rsvp: { ...prev, [b.i]: { a: b.answer } } }, remind: b.answer === 'yes' ? Date.now() + 864e5 : 0 } }); });
  await B.evaluate(m => render(m), reqMsg);
  const rc = B.locator('.ai-card').last();
  expect((await rc.textContent()).includes('Kunik asked you') && await rc.locator('.ai-req button:has-text("Confirm")').count() === 2, 'Bob sees what Kunik asked for, with Confirm / Decline');
  await rc.locator('.ai-req').first().locator('button:has-text("Confirm")').click(); await B.waitForTimeout(500);
  expect(rsvps[0]?.answer === 'yes' && rsvps[0].i === 0 && (await rc.locator('.ai-req').first().innerText()).includes('Confirmed') && /I’ll remind you/.test(await B.evaluate(() => document.body.innerText)), 'Confirm: the card shows it, and a reminder is set');
  await rc.locator('.ai-req').nth(1).locator('button:has-text("Decline")').click(); await B.waitForSelector('#modal[open]');
  await B.fill('#modalInput', 'busy till Monday'); await B.click('#modalOk'); await B.waitForTimeout(500);
  expect(rsvps[1]?.answer === 'no' && rsvps[1].why === 'busy till Monday' && (await rc.locator('.ai-req').nth(1).innerText()).includes('Declined'), 'Decline asks for an optional reason');
  await B.waitForTimeout(500); await rc.screenshot({ path: OUT + '/ai-requests.png' });
  await A.evaluate(m => render(m), reqMsg);
  expect((await A.locator('.ai-card').last().textContent()).includes('You asked Bob') && await A.locator('.ai-card').last().locator('.ai-req-ans.wait').count() === 2, 'Kunik sees his requests waiting for Bob');
  await A.evaluate(() => { edits['zz-req'] = { rsvp: { 0: { a: 'yes' } } }; applyEdit('zz-req'); });
  expect(await A.locator('.ai-card').last().locator('.ai-req-ans.yes').count() === 1, 'and Bob’s answer shows up on his card');
});
