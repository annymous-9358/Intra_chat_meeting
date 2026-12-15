// Accounts & friends: invite links, people nearby, signed-in devices, forgot password (approve on phone / recovery code).
const { URL, OUT, RUN, expect, phone, signup, run } = require('./helpers.cjs');
const { devices } = require('playwright');
run(async browser => {
  const at = async (lat, lng) => { const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1, geolocation: { latitude: lat, longitude: lng, accuracy: 30 }, permissions: ['geolocation'] }); const p = await ctx.newPage(); p.on('pageerror', e => expect(false, 'page error: ' + e.message)); return p; };
  const A = await at(28.6139, 77.2090); await signup(A, 'Asha Rao', 'asha');
  // login screen bits
  const L = await phone(browser); await L.goto(URL);
  expect(await L.isVisible('#forgotBtn'), 'sign in shows “Forgot password?”');
  await L.click('#tabSignup'); expect(!(await L.isVisible('#forgotBtn')), '…not on create account');
  await L.fill('#username', 'weak' + RUN); await L.fill('#name', 'Weak'); await L.fill('#password', 'password123'); await L.click('#loginBtn'); await L.waitForTimeout(600);
  expect(/too easy to guess/.test(await L.textContent('#err')), 'a common password is refused at sign-up');
  // invite friends
  await A.click('.nav-btn[data-tab=friends]'); await A.click('.invite-row'); await A.waitForSelector('.invite-sheet[open]');
  const link = 'http://' + (await A.textContent('.iv-link code'));
  expect(/#\/f\/[A-Za-z0-9]{8}$/.test(link), 'Invite friends shows your personal link');
  await A.screenshot({ path: OUT + '/invite-sheet.png' }); await A.click('.invite-sheet .icon-btn[aria-label=Close]');
  const B = await at(28.6200, 77.2150); await B.goto(link); await B.waitForTimeout(800);
  expect(/Asha Rao invited you/.test(await B.textContent('#welcomeTitle')) && await B.isVisible('#name'), 'the invite opens “Asha Rao invited you” on create account');
  await B.screenshot({ path: OUT + '/invite-signup.png' });
  await B.fill('#username', 'bilal' + RUN); await B.fill('#name', 'Bilal'); await B.fill('#password', 'quiet-river-42'); await B.click('#loginBtn');
  await B.waitForSelector('#modal[open]'); expect(/You and Asha Rao are now friends/.test(await B.textContent('#modal')), 'after signing up you’re friends straight away');
  await B.click('#modalCancel').catch(() => B.keyboard.press('Escape')); await B.waitForTimeout(300);
  // people nearby
  const C = await at(28.6250, 77.2200); await signup(C, 'Chen', 'chen');
  for (const P of [A, C]) {
    await P.click('.nav-btn[data-tab=friends]'); await P.waitForSelector('.nearby-card'); await P.click('.nearby-card button');
    await P.waitForSelector('#modal[open]'); await P.click('#modalOk'); await P.waitForTimeout(900);
  }
  await A.evaluate(() => loadNearby(true)); await A.waitForTimeout(800);
  const near = await A.textContent('#friendsBody');
  expect(/People nearby/.test(near) && /Chen/.test(near) && /(Under 1 km|1 km away|2 km away)/.test(near), 'someone nearby who turned it on shows up, with a rough distance');
  expect(!/Bilal/.test(near.split('Friends (')[0]), 'people who didn’t turn it on don’t show up');
  await A.screenshot({ path: OUT + '/nearby.png' });
  await A.click('#friendsBody .person:has-text("Chen") button:has-text("Add friend")'); await A.waitForTimeout(800);
  expect(/Sent requests[\s\S]*Chen/.test(await A.textContent('#friendsBody')), 'Add friend → moves to sent requests');
  // signed-in devices + another sign-in
  const A2 = await phone(browser); await A2.goto(URL); await A2.fill('#username', 'asha' + RUN); await A2.fill('#password', 'quiet-river-42'); await A2.click('#loginBtn'); await A2.waitForSelector('#app:not(.hidden)', { timeout: 15000 }).catch(async e => { console.log('second-device sign-in did not finish: err=', await A2.textContent('#err'), 'user=', await A2.inputValue('#username'), 'mode=', await A2.textContent('#loginBtn')); throw e; });
  await A.click('.nav-btn[data-tab=settings]'); await A.click('.set-row:has-text("Signed-in devices")'); await A.waitForSelector('.devices-sheet[open]');
  expect((await A.locator('.dev-row').count()) === 2 && /This device/.test(await A.textContent('.dev-row >> nth=0')), 'Settings lists both signed-in devices');
  await A.screenshot({ path: OUT + '/devices.png' });
  await A.click('.dev-row >> nth=1 >> button:has-text("Sign out")'); await A.waitForTimeout(700);
  expect((await A.locator('.dev-row').count()) === 1, 'sign out the other device');
  await A.click('.devices-sheet .icon-btn[aria-label=Close]');
  await A2.evaluate(() => api('rooms').catch(() => 0)); await A2.waitForTimeout(800); expect(await A2.isVisible('#login'), 'that device is back at the sign-in screen');
  // recovery codes
  await A.click('.set-row:has-text("Recovery codes")'); await A.waitForSelector('#modal[open]'); await A.fill('#modalInput', 'quiet-river-42'); await A.click('#modalOk');
  await A.waitForSelector('.codes-sheet[open]'); const codes = await A.$$eval('.rc-grid code', x => x.map(c => c.textContent));
  expect(codes.length === 8, 'eight recovery codes shown once');
  { const [dl] = await Promise.all([A.waitForEvent('download', { timeout: 5000 }), A.click('.codes-sheet .btn:has-text("Download as a file")')]);
    const txt = require('node:fs').readFileSync(await dl.path(), 'utf8');
    expect(/recovery-asha.*\.txt$/.test(dl.suggestedFilename()) && codes.every(c => txt.includes(c)), 'Download as a file saves a .txt with all 8 codes'); } await A.screenshot({ path: OUT + '/recovery-codes.png' }); await A.click('.codes-sheet .btn.primary');
  // forgot password: approve on the phone that's signed in
  const N = await phone(browser); await N.goto(URL); await N.click('#forgotBtn'); await N.waitForSelector('.forgot-sheet[open]');
  await N.fill('.forgot-sheet input', 'asha' + RUN); await N.click('.forgot-sheet button[type=submit]'); await N.waitForSelector('.fp-wait');
  expect(/Check your phone/.test(await N.textContent('.forgot-sheet')), 'forgot password asks your signed-in phone');
  await N.screenshot({ path: OUT + '/forgot-wait.png' });
  await A.evaluate(() => { checkResetRequest(); }); await A.waitForSelector('#modal[open]');
  expect(/Reset your password\?/.test(await A.textContent('#modal')), 'the phone asks to approve'); await A.screenshot({ path: OUT + '/reset-approve.png' }); await A.click('#modalOk');
  await N.waitForSelector('.forgot-sheet input[type=password]', { timeout: 10000 }); await N.fill('.forgot-sheet input[type=password]', 'brand-new-pass-1'); await N.click('.forgot-sheet button[type=submit]');
  await N.waitForSelector('#app:not(.hidden)'); expect(true, 'approved → new password set and signed in');
  // recovery code route
  const R = await phone(browser); await R.goto(URL); await R.click('#forgotBtn'); await R.fill('.forgot-sheet input', 'asha' + RUN); await R.click('.forgot-sheet button[type=submit]'); await R.waitForSelector('.fp-wait');
  await R.click('.forgot-sheet .link-btn:has-text("recovery code")'); await R.fill('.forgot-sheet input[autocomplete=one-time-code]', codes[0]); await R.fill('.forgot-sheet input[type=password]', 'third-new-pass-2'); await R.click('.forgot-sheet button[type=submit]');
  await R.waitForSelector('#app:not(.hidden)'); expect(true, 'a recovery code resets the password too');
});
