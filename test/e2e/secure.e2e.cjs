// View-once photos (sent from the photo panel, opened once, then "Opened") and screenshot blocking.
const { URL, OUT, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'kv'); await signup(B, 'Sejal', 'sv');
  const a = await A.evaluate(() => me.uid), b = await B.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), b); await B.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), b);
  await A.goto(URL + '/?r=1#/g/' + dm); await A.waitForSelector('#text'); await A.waitForTimeout(1000);
  // Kunik: photo panel → View once → pick a photo
  await A.click('#gifBtn'); await A.waitForSelector('#onceToggle');
  await A.click('#onceToggle');
  expect(await A.getAttribute('#onceToggle', 'aria-pressed') === 'true', 'the photo panel has a “View once” switch');
  const png = await A.evaluate(async () => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(0, 0, 300, 200); return c.toDataURL('image/png').split(',')[1]; });
  await A.setInputFiles('#gifFile', { name: 'secret.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await A.waitForSelector('.msg.once-msg[data-key]', { timeout: 15000 });
  expect((await A.locator('.msg.once-msg').last().innerText()).includes('Photo') && await A.locator('.msg.once-msg .gif').count() === 0, 'it’s sent as “view once” (no picture in the chat)');
  expect(await A.getAttribute('#onceToggle', 'aria-pressed') === 'false', 'the switch turns itself off after one photo');
  // Sejal opens it once
  await B.goto(URL + '/?r=2#/g/' + dm); await B.waitForSelector('.msg.once-msg .once', { timeout: 15000 }); await B.waitForTimeout(600);
  expect((await B.locator('.msg.once-msg').last().innerText()).includes('Tap to view once') && !(await B.content()).includes('/api/file/'), 'Sejal sees “Tap to view once”, and the page has no address for it');
  await B.click('.msg.once-msg .once'); await B.waitForSelector('.once-viewer img');
  expect(await B.locator('.once-viewer img').count() === 1, 'it opens full screen');
  await B.screenshot({ path: OUT + '/view-once.png' });
  await B.click('.once-viewer .icon-btn'); await B.waitForTimeout(600);
  expect((await B.locator('.msg.once-msg').last().innerText()).includes('Opened'), 'afterwards it shows “Opened”');
  await B.click('.msg.once-msg .once'); await B.waitForTimeout(300);
  expect(await B.locator('.once-viewer').count() === 0, 'and can’t be opened again');
  await A.waitForTimeout(2500);
  expect((await A.locator('.msg.once-msg').last().innerText()).includes('Opened'), 'Kunik sees it was opened');
  // screenshot blocking
  await A.click('#chatMenuBtn'); await A.click('text=Block screenshots'); await A.waitForSelector('#modal[open]'); await A.click('#modalOk'); await A.waitForTimeout(800);
  expect(await A.isVisible('#secureBanner') && /Android app/.test(await A.locator('#secureBanner').innerText()), 'blocking screenshots shows a banner (and says browsers can’t block them)');
  await B.evaluate(() => repoll()); await B.waitForTimeout(2500);
  expect(await B.isVisible('#secureBanner') && /turned on screenshot blocking/.test(await B.evaluate(() => document.body.innerText)), 'Sejal sees it too, with a note in the chat');
});
