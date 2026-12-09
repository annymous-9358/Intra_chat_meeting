// Opening things without waiting: a chat shows its messages (and the right menu) at once from the device's copy, even
// when the server is slow; the points history opens already filled.
const { URL, expect, phone, signup, run, makeChallenge } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'ki'); await signup(B, 'Sejal', 'si');
  const a = await A.evaluate(() => me.uid), b = await B.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), b); await B.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), b);
  for (const t of ['one', 'two', 'three']) await B.evaluate(([r, t]) => api('send', { room: r, text: 'msg ' + t }), [dm, t]);
  await A.goto(URL + '/?r=1#/g/' + dm); await A.waitForSelector('#messages .msg:has-text("msg three")'); await A.waitForTimeout(2200);   // seen once (saved)
  await A.evaluate(() => closeLayer(chatLayer, closeChatUI)); await A.waitForTimeout(300);
  // the server becomes slow
  await A.route('**/api/poll', async r => { await new Promise(res => setTimeout(res, 1500)); await r.continue().catch(() => {}); });
  await A.evaluate(r => openRoom(r), dm); await A.waitForTimeout(150);
  expect(await A.locator('#messages .msg:has-text("msg three")').count() === 1, 'reopening a chat shows its messages at once (before the server answers)');
  await A.click('#chatMenuBtn'); await A.waitForTimeout(200);
  const menu = await A.evaluate(() => document.body.innerText);
  expect(/Contact info/.test(menu) && /Block screenshots/.test(menu) && !/Invite people/.test(menu), 'and its menu is right straight away (Contact info, Block screenshots)');
  await A.keyboard.press('Escape');
  await B.evaluate(r => api('send', { room: r, text: 'msg four' }), dm);
  await A.waitForSelector('#messages .msg:has-text("msg four")', { timeout: 8000 });
  expect(await A.locator('#messages .msg:has-text("msg three")').count() === 1, 'then the new message arrives, with nothing doubled');
  await A.unrouteAll({ behavior: 'ignoreErrors' });
  // a first visit, before anything is saved: the menu still knows it's a 1:1 chat
  await A.evaluate(() => { roomCache.clear(); }); await A.evaluate(() => closeLayer(chatLayer, closeChatUI)); await A.waitForTimeout(200);
  await A.route('**/api/poll', async r => { await new Promise(res => setTimeout(res, 1500)); await r.continue().catch(() => {}); });
  await A.evaluate(r => openRoom(r), dm); await A.waitForTimeout(100);
  await A.click('#chatMenuBtn'); await A.waitForTimeout(200);
  expect(/Contact info/.test(await A.evaluate(() => document.body.innerText)), 'even on a first visit, the menu says Contact info (not Group info)');
  await A.keyboard.press('Escape'); await A.unrouteAll({ behavior: 'ignoreErrors' });
  // points history: fetched in the background, opens filled
  const id = await makeChallenge(A, 'reaction');
  await A.evaluate(i => openChallenge(i), id); await A.waitForSelector('.ch-level'); await A.waitForTimeout(1500);
  await A.click('.ch-level'); await A.waitForTimeout(60);
  expect(await A.locator('#pointsSheet[open] .ph-sum').count() === 1 && await A.locator('#pointsSheet .sheet-loading').count() === 0, 'the points history opens already filled (no spinner)');
});
