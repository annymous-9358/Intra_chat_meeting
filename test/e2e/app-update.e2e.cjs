// In-app updates (the Android app) and "Get the Android app" (the website on Android phones)
const { URL, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser); await signup(A, 'Kunik', 'ku');
  const latest = { version: 27, name: '1.0.27', url: 'https://github.com/o/r/releases/download/android-27/IntraChat-27.apk', size: 9_437_184 };
  await A.route('**/*', r => r.request().url().includes('/api/app/latest') ? r.fulfill({ json: latest }) : r.continue());
  // the website on an Android phone (the test phone is a Pixel)
  await A.evaluate(() => { store.del('ic-getapp-skip'); return checkAppUpdate(); }); await A.waitForTimeout(300);
  expect(await A.isVisible('#getAppBanner') && /Get the Intra Chat app/.test(await A.locator('#getAppBanner').innerText()), 'an Android browser offers the app');
  await A.click('#getAppBanner [aria-label="Not now"]'); await A.evaluate(() => checkAppUpdate()); await A.waitForTimeout(200);
  expect(!(await A.isVisible('#getAppBanner')), '“Not now” hides it for good');
  await A.evaluate(() => setTab('settings')); await A.waitForTimeout(300);
  expect((await A.locator('#settingsBody').innerText()).includes('Get the Android app'), 'Settings has “Get the Android app”');
  // the Android app, one version behind
  const installs = [];
  await A.exposeFunction('__installed', u => installs.push(u));
  await A.evaluate(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', addListener: () => ({ remove() {} }),
      nativePromise: async (p, m, a) => p === 'AppUpdate' && m === 'info' ? { version: 25, name: '1.0.25' } : p === 'AppUpdate' && m === 'install' ? (window.__installed(a.url), { installing: true }) : {} };
    store.del('ic-upd-skip'); setTab('chats'); return checkAppUpdate();
  }); await A.waitForTimeout(300);
  expect(await A.isVisible('#updateBanner') && /Intra Chat 1\.0\.27 · 9 MB/.test(await A.locator('#updateBanner').innerText()), 'the app shows “Update available · Intra Chat 1.0.27”');
  await A.click('#updateGo'); await A.waitForTimeout(300);
  expect(installs[0] === latest.url, 'Update downloads the new APK and opens the installer');
  await A.evaluate(() => { setTab('settings'); renderSettings(); });
  expect(/1\.0\.25 · update to 1\.0\.27 available/.test(await A.locator('#settingsBody').innerText()), 'Settings shows the version and the update');
  // up to date
  await A.evaluate(() => { window.Capacitor.nativePromise = async (p, m) => p === 'AppUpdate' && m === 'info' ? { version: 27, name: '1.0.27' } : {}; return checkAppUpdate(); }); await A.waitForTimeout(200);
  expect(!(await A.isVisible('#updateBanner')) && /1\.0\.27 · up to date/.test(await A.locator('#settingsBody').innerText()), 'on the newest version: no banner, “up to date”');
  await A.evaluate(() => { delete window.Capacitor; });
});
