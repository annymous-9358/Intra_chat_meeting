// Several accounts on one phone (switch like WhatsApp) and linking a computer by scanning a QR code.
const { URL, OUT, RUN, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const P = await phone(browser); await signup(P, 'Anita', 'anita');
  const uidA = await P.evaluate(() => me.uid);
  await P.evaluate(r => api('group/create', { room: r, title: 'Anita only', type: 'invite' }), 'aon' + RUN);
  await P.evaluate(() => refreshRooms()); await P.waitForTimeout(500);
  expect(/Anita only/.test(await P.textContent('#roomList')), 'account A sees its own group');
  // add a second account
  await P.click('.nav-btn[data-tab=settings]'); await P.click('.acct-row.add'); await P.waitForSelector('#modal[open]'); await P.click('#modalOk');
  await P.waitForSelector('#login:not(.hidden)');
  expect(/Add an account/.test(await P.textContent('#welcomeTitle')) && /@anita/.test(await P.textContent('#loginAccts')), 'the sign-in screen says “Add an account” and offers going back');
  await P.screenshot({ path: OUT + '/add-account.png' });
  await P.click('#tabSignup'); await P.fill('#username', 'bala' + RUN); await P.fill('#name', 'Bala'); await P.fill('#password', 'quiet-river-42'); await P.click('#loginBtn');
  await P.waitForSelector('#app:not(.hidden)'); await P.waitForTimeout(800);
  expect(await P.evaluate(() => me.username).then(u => u.startsWith('bala')), 'now using account B');
  expect(!/Anita only/.test(await P.textContent('#roomList')), 'B doesn’t see A’s chats');
  expect(!(await P.evaluate(() => localStorage.getItem('ic-rc') || '')).includes('Anita only'), 'and none of A’s data is in use');
  await P.click('.nav-btn[data-tab=settings]'); await P.waitForSelector('.acct-row:not(.add)');
  expect(/Anita/.test(await P.textContent('.acct-list')), 'Settings lists the other account');
  await P.screenshot({ path: OUT + '/accounts-settings.png' });
  // switch back
  await P.click('.acct-row:not(.add)'); await P.waitForSelector('#app:not(.hidden)'); await P.waitForTimeout(1000);
  expect(await P.evaluate(() => me.uid) === uidA && /Anita only/.test(await P.textContent('#roomList')), 'switch back to A — its chats are back');
  const uidB = await P.evaluate(() => JSON.parse(localStorage.getItem('ic-accts')).find(a => a.uid !== me.uid).uid);
  // a notification for B tapped while A is in use (?as=)
  await P.goto(URL + '/?as=' + uidB + '#/friends'); await P.waitForSelector('#app:not(.hidden)'); await P.waitForTimeout(800);
  expect(await P.evaluate(() => me.uid) === uidB && await P.isVisible('#viewFriends'), 'a notification for the other account opens it in that account');
  // link a computer from the phone (account B)
  const W = await (await browser.newContext({ viewport: { width: 1280, height: 820 } })).newPage(); W.on('pageerror', e => expect(false, 'page error: ' + e.message));
  await W.goto(URL); await W.waitForSelector('.lk-qr svg', { timeout: 10000 });
  const code = (await W.textContent('.lk-code')).match(/([A-Z2-9]{4}-[A-Z2-9]{4})/)[1];
  expect(await W.isVisible('#linkCard') && !!code, 'the website shows a QR code and a code beside the sign-in form');
  await W.screenshot({ path: OUT + '/link-web.png' });
  await P.evaluate(c => { linkDevice(c); }, code); await P.waitForSelector('#modal[open]');
  expect(/Link this device\?/.test(await P.textContent('#modal')) && /Chrome on|Chrome|browser/i.test(await P.textContent('#modal')), 'the phone asks to confirm, naming the computer');
  await P.screenshot({ path: OUT + '/link-confirm.png' }); await P.click('#modalOk');
  await W.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
  expect((await W.evaluate(() => me.username)).startsWith('bala'), 'the computer is signed in to the phone’s account');
  await P.click('.nav-btn[data-tab=settings]'); await P.click('.set-row:has-text("Linked devices")'); await P.waitForSelector('.devices-sheet[open]');
  expect((await P.locator('.devices-sheet .dev-row').count()) >= 2, 'the computer shows in Linked devices'); await P.click('.devices-sheet .icon-btn[aria-label=Close]');
  // sign out of B → back to A, not the sign-in screen
  await P.waitForTimeout(800); await P.click('.set-row.danger:has-text("Sign out")'); await P.waitForSelector('#modal[open]'); await P.click('#modalOk');
  expect(true, 'sign out asks first');
  await P.waitForSelector('#app:not(.hidden)'); await P.waitForTimeout(1000);
  expect(await P.evaluate(() => me.uid) === uidA && (await P.evaluate(() => JSON.parse(localStorage.getItem('ic-accts')).length)) === 1, 'signing out of one account switches to the other');
});
