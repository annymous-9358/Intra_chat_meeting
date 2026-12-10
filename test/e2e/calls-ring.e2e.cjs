// The incoming-call screen: rings (photo, name, Decline / Accept), Decline tells the server, a call answered elsewhere
// or ended stops it, and a call notification's Decline / Answer links work. (Calls themselves need LiveKit.)
const { URL, OUT, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'kr'); await signup(B, 'Sejal', 'sr');
  const a = await A.evaluate(() => me.uid), b = await B.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), b); await B.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), b);
  await B.goto(URL + '/?r=1#/g/general'); await B.waitForSelector('#text'); await B.waitForTimeout(800);
  const calls = [];
  let state = { call: { id: 'c1', by: a, byName: 'Kunik', ring: [b], video: false } };
  await B.route('**/api/call/decline', async r => { calls.push(['decline', r.request().postDataJSON()]); await r.fulfill({ json: { ok: true } }); });
  await B.route('**/api/call/state', r => r.fulfill({ json: state }));
  // a call from the push (the app is open, in another chat)
  await B.evaluate(([r, u]) => showIncoming(callFromPush({ type: 'call', room: r, id: 'c1', byName: 'Kunik', byUid: u, video: '' })), [dm, a]);
  await B.waitForSelector('.incoming');
  expect((await B.locator('.incoming').innerText()).includes('Kunik') && /Incoming voice call/.test(await B.locator('.incoming').innerText()), 'an incoming call rings full screen: who and voice/video');
  expect(await B.evaluate(() => !!tone.timer && !!tone.ctx), 'with a ringtone (the sound engine was readied at the first tap)');
  await B.screenshot({ path: OUT + '/incoming-call.png' });
  await B.click('.incoming [aria-label="Decline"]'); await B.waitForTimeout(300);
  expect(calls[0]?.[0] === 'decline' && calls[0][1].id === 'c1' && calls[0][1].room === dm && !(await B.isVisible('.incoming')) && !(await B.evaluate(() => tone.timer)), 'Decline tells the caller and stops ringing');
  // answered on another phone → this one stops
  state = { call: { id: 'c2', by: a, byName: 'Kunik', ring: [b] } };
  await B.evaluate(([r, u]) => showIncoming({ room: r, id: 'c2', byName: 'Kunik', byUid: u }), [dm, a]); await B.waitForSelector('.incoming');
  state = { call: { id: 'c2', by: a, byName: 'Kunik', answered: Date.now() } };
  await B.waitForSelector('.incoming', { state: 'detached', timeout: 6000 });
  expect(true, 'answered on another phone: this one stops ringing');
  // the caller hangs up → "Missed call"
  state = { call: { id: 'c3', by: a, byName: 'Kunik', ring: [b] } };
  await B.evaluate(([r, u]) => showIncoming({ room: r, id: 'c3', byName: 'Kunik', byUid: u }), [dm, a]); await B.waitForSelector('.incoming');
  state = { call: null };
  await B.waitForSelector('.incoming', { state: 'detached', timeout: 6000 });
  expect(/Missed call/.test(await B.evaluate(() => document.body.innerText)), 'the caller hung up: it stops and says “Missed call”');
  // ringing in the open chat (from its poll), once per call
  await B.evaluate(([r, u, id]) => { current = r; callBannerUpdate({ id, by: u, byName: 'Kunik', ring: [me.uid], people: [] }); }, [dm, a, 'c4']);
  expect(await B.isVisible('.incoming'), 'a call ringing you in the open chat shows the screen too');
  await B.evaluate(() => hideIncoming()); await B.evaluate(([r, u]) => callBannerUpdate({ id: 'c4', by: u, byName: 'Kunik', ring: [me.uid], people: [] }), [dm, a]);
  expect(!(await B.isVisible('.incoming')), 'and not again for the same call');
  // the notification's Decline link
  calls.length = 0;
  await B.evaluate(([r]) => callIntent({ act: 'call', room: r, id: 'c5', a: '2' }), [dm]); await B.waitForTimeout(300);
  expect(calls[0]?.[1]?.id === 'c5', 'a call notification’s Decline declines straight away');
  // the call screen uses photos
  expect(await B.evaluate(() => typeof callPhoto(me.uid) !== 'undefined'), 'the call screen looks up profile photos');
  // tones
  expect(await A.evaluate(() => { playTone('ringback'); const on = !!tone.timer; stopTone(); return on && !tone.timer; }), 'the caller hears a ringback tone while it rings');

  // the caller's side: the other person's assistant was on when the call started but is off by the time it would pick
  // up → the call keeps ringing (it used to end after a few seconds, looking like a rejection)
  const asks = [];
  await A.route('**/api/ai/assistant', async r => { asks.push(Date.now()); await r.fulfill({ json: asks.length === 1 ? { on: true, name: 'Sejal', after: 5 } : { on: false, name: 'Sejal', after: 5 } }); });
  const ended = await A.evaluate(async r => {
    let endedCall = false; const realEnd = window.callEnd; window.callEnd = async () => { endedCall = true; };
    const fake = { remoteParticipants: { size: 0 } }; callS.lk = fake;
    await aiNoAnswerWatch(fake, r); await new Promise(res => setTimeout(res, 3600));
    callS.lk = null; window.callEnd = realEnd; return endedCall;
  }, dm);
  expect(asks.length === 2 && !ended && await A.locator('.ai-call').count() === 0, 'assistant turned off meanwhile: checked again, and the call keeps ringing');
  // and when it's still on, it picks up
  asks.length = 0;
  await A.unroute('**/api/ai/assistant');
  await A.route('**/api/ai/assistant', r => r.fulfill({ json: { on: true, name: 'Sejal', after: 5 } }));
  await A.route('**/api/ai/turn', r => r.fulfill({ json: { reply: 'Hi', end: true } }));
  await A.route('**/api/ai/finish', r => r.fulfill({ json: { ok: true, posted: false } }));
  const handed = await A.evaluate(async r => {
    let endedCall = false; const realEnd = window.callEnd; window.callEnd = async () => { endedCall = true; callS.lk = null; };
    const fake = { remoteParticipants: { size: 0 } }; callS.lk = fake; current = r;
    await aiNoAnswerWatch(fake, r); await new Promise(res => setTimeout(res, 3600));
    window.callEnd = realEnd; return endedCall;
  }, dm);
  expect(handed, 'with the assistant on, it picks up after the chosen time');
});
