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
  await B.click('#settingsBody .set-row:has-text("AI call assistant")'); await B.waitForSelector('#modal[open] #modalChoices button:has-text("Turn on")');
  await B.click('#modalChoices button:has-text("Turn on")'); await B.waitForTimeout(600);
  await B.click('#modalChoices button:has-text("Summaries in")'); await B.waitForSelector('#modalChoices button:has-text("Hindi")');
  await B.click('#modalChoices button:has-text("Hindi")'); await B.waitForTimeout(600);
  await B.click('#modalCancel'); await B.waitForTimeout(300);
  const st = await B.evaluate(() => api('ai/settings', { room: 'general' }).then(r => r.settings));
  expect(st.on === true && st.lang === 'hi', 'Bob turns on his AI call assistant with Hindi summaries');
  expect(/On — answers 1:1 calls you miss · summaries in Hindi/.test(await B.locator('#settingsBody').innerText()), 'Settings shows it’s on');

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
});
