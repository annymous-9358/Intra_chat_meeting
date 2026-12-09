// The camera (tap: Photo / Video with flash, flip, gallery, then caption / view once / send) and round video notes
// (hold the camera icon: release to send, slide up to lock, slide left to cancel). Photos and videos sit edge to edge.
const { URL, OUT, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'km'); await signup(B, 'Sejal', 'sm');
  const a = await A.evaluate(() => me.uid), b = await B.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), b); await B.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), b);
  await A.goto(URL + '/?r=1#/g/' + dm); await A.waitForSelector('#text'); await A.waitForTimeout(1000);
  expect(await A.isVisible('#vnoteBtn'), 'the message box has a camera button');
  await A.fill('#text', 'hi'); expect(!(await A.isVisible('#vnoteBtn')), 'it hides while you type'); await A.fill('#text', ''); await A.evaluate(() => syncButtons());
  const count = sel => A.locator(sel).count();

  // tap: the camera — a photo with a caption
  await A.click('#vnoteBtn'); await A.waitForSelector('.cam .cam-shutter'); await A.waitForTimeout(1200);
  expect(await A.locator('.cam-mode.on').innerText() === 'Photo' && await count('.cam [aria-label="Gallery"]') === 1 && await count('.cam [aria-label="Switch camera"]') === 1 && await count('.cam [aria-label="Flash off"]') === 1, 'tap opens the camera: Photo / Video, gallery, flip and flash');
  await A.screenshot({ path: OUT + '/camera.png' });
  expect(await count('.cam.ready') === 1 && await A.evaluate(() => document.querySelector('.cam-live').poster.startsWith('data:')), 'the picture fades in once the camera is live (no grey placeholder before)');
  await A.click('.cam [aria-label="Switch camera"]'); await A.waitForTimeout(800);
  await A.click('.cam [aria-label="Flash off"]'); expect(await count('.cam.edge-light') === 1, 'front camera + flash: a ring light around the screen');
  await A.click('.cam [aria-label="Switch camera"]'); await A.waitForTimeout(800);
  expect(await count('.cam [aria-label="Flash on"]') === 1 && await count('.cam.edge-light') === 0, 'back camera: flash = the torch (no ring light)');
  await A.click('.cam-shutter'); await A.waitForSelector('.cam-preview img');
  expect(await count('.cam-preview .cam-once') === 1 && await count('.cam-preview .cam-caption') === 1, 'after the shot: a preview with a caption and view once');
  await A.fill('.cam-caption', 'Hello from the camera'); await A.click('.cam-go');
  await A.waitForSelector('.msg.photo-top .gif', { timeout: 15000 });
  expect((await A.locator('.msg.photo-top').last().innerText()).includes('Hello from the camera'), 'the photo arrives with its caption, picture flush at the top');

  // Video note mode in the camera: round viewfinder, sent as a round video
  const notes0 = await count('.msg.vnote-msg');
  await A.click('#vnoteBtn'); await A.waitForSelector('.cam.ready', { timeout: 10000 });
  expect((await A.locator('.cam-mode').allTextContents()).join('|') === 'Video note|Video|Photo', 'the camera has Video note, Video and Photo');
  await A.click('.cam-mode:has-text("Video note")'); expect(await A.getAttribute('.cam', 'data-mode') === 'note', 'Video note: a round viewfinder');
  await A.click('.cam-shutter'); await A.waitForTimeout(1500); await A.click('.cam-shutter'); await A.waitForSelector('.cam-preview.note video');
  expect(!(await A.isVisible('.cam-caption')), 'its preview is round, without a caption');
  await A.click('.cam-go'); await A.waitForFunction(n => document.querySelectorAll('.msg.vnote-msg').length > n, notes0, { timeout: 20000 });
  expect(true, 'it arrives as a round video');

  // video mode
  await A.click('#vnoteBtn'); await A.waitForSelector('.cam .cam-shutter'); await A.waitForTimeout(1000);
  await A.locator('.cam-mode', { hasText: /^Video$/ }).click(); expect(await A.getAttribute('.cam', 'data-mode') === 'video', 'switch to Video');
  await A.click('.cam-shutter'); await A.waitForTimeout(1800);
  expect(await A.isVisible('.cam-time') && /0:0[12]/.test(await A.locator('.cam-time').innerText()), 'recording shows a timer');
  await A.click('.cam-shutter'); await A.waitForSelector('.cam-preview video');
  await A.click('.cam-go');
  await A.waitForSelector('.msg .vid', { timeout: 20000 });
  expect(await count('.msg.photo-only .vid') === 1 && /0:0[1-3]/.test(await A.locator('.vid-dur').last().innerText()), 'the video arrives edge to edge with its length');

  // hold: a round video note, sent on release
  const box = await A.locator('#vnoteBtn').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const before = await count('.msg.vnote-msg');
  await A.mouse.move(cx, cy); await A.mouse.down(); await A.waitForSelector('.qv .qv-view video'); await A.waitForTimeout(1800);
  expect(await count('.qv .qv-lock') === 1 && /Slide to cancel/.test(await A.locator('.qv-slide').innerText()) && await count('.qv .qv-flip') === 1, 'holding records a round video: lock, slide to cancel, flip');
  await A.screenshot({ path: OUT + '/video-note-hold.png' });
  await A.mouse.up(); await A.waitForSelector('.qv', { state: 'detached' });
  await A.waitForFunction(n => document.querySelectorAll('.msg.vnote-msg').length > n, before, { timeout: 20000 });
  expect(true, 'releasing sends it');
  // hold, slide up to lock, then send
  await A.mouse.move(cx, cy); await A.mouse.down(); await A.waitForSelector('.qv .qv-view video'); await A.waitForTimeout(600);
  await A.mouse.move(cx, cy - 140, { steps: 6 }); await A.waitForTimeout(300); await A.mouse.up();
  expect(await count('.qv.locked .qv-send') === 1, 'sliding up locks it (hands-free)');
  await A.waitForTimeout(900); await A.click('.qv-send');
  await A.waitForFunction(n => document.querySelectorAll('.msg.vnote-msg').length > n + 1, before, { timeout: 20000 });
  expect(true, 'and Send sends it');
  // hold, slide left: cancelled
  const now = await count('.msg.vnote-msg');
  await A.mouse.move(cx, cy); await A.mouse.down(); await A.waitForSelector('.qv .qv-view video'); await A.waitForTimeout(500);
  await A.mouse.move(cx - 160, cy, { steps: 6 }); await A.waitForTimeout(300); await A.mouse.up(); await A.waitForTimeout(1500);
  expect(await count('.qv') === 0 && await count('.msg.vnote-msg') === now, 'sliding left cancels');

  // with a finger (touch events, like a phone): hold → record → lift → sent; if the system cancels the touch, it keeps recording
  const cdp = await A.context().newCDPSession(A);
  const n0 = await count('.msg.vnote-msg');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
  for (let i = 0; i < 18; i++) { await A.waitForTimeout(100); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + (i % 2), y: cy }] }); }
  expect(await count('.qv .qv-view') === 1 && !(await A.locator('.qv').evaluate(o => o.classList.contains('locked'))), 'a finger held on the camera keeps recording');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await A.waitForFunction(n => document.querySelectorAll('.msg.vnote-msg').length > n, n0, { timeout: 20000 });
  expect(true, 'lifting the finger sends it');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] }); await A.waitForTimeout(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await A.waitForTimeout(300);
  expect(await count('.qv.locked .qv-send') === 1, 'if the system cancels the touch, it switches to hands-free (not thrown away)');
  await A.click('.qv-del'); await A.waitForSelector('.qv', { state: 'detached' });

  // the gallery: pick a photo
  await A.click('#vnoteBtn'); await A.waitForSelector('.cam .cam-shutter');
  const png = await A.evaluate(async () => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const g = c.getContext('2d'); g.fillStyle = '#2b6cb0'; g.fillRect(0, 0, 400, 300); return c.toDataURL('image/png').split(',')[1]; });
  await A.setInputFiles('.cam input[type=file]', { name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await A.waitForSelector('.cam-preview img'); await A.click('.cam-once'); await A.click('.cam-go');
  await A.waitForSelector('.msg.once-msg[data-key]', { timeout: 15000 });
  expect(true, 'from the gallery, sent as view once');

  // Sejal plays them
  await B.goto(URL + '/?r=2#/g/' + dm); await B.waitForSelector('.msg.vnote-msg .vnote', { timeout: 15000 }); await B.waitForTimeout(800);
  await B.locator('.msg.vnote-msg .vnote').first().click(); await B.waitForTimeout(800);
  expect(await B.locator('.vnote.playing').count() === 1, 'Sejal taps a round video to play it');
  await B.locator('.msg .vid').first().click(); await B.waitForSelector('.vid-viewer video');
  expect(true, 'and a video opens full screen');

  // deleting a round video removes it from the screen (it used to stay, under "This message was deleted")
  const vm = A.locator('.msg.vnote-msg[data-key]').last(); const vkey = await vm.getAttribute('data-key');
  await vm.dispatchEvent('contextmenu'); await A.waitForSelector('#msgMenu:not(.hidden)');
  await A.click('#mmActions button:has-text("Delete for everyone")'); await A.waitForSelector('#modal[open]'); await A.click('#modalOk'); await A.waitForTimeout(800);
  const del = A.locator(`.msg[data-key="${vkey}"]`);
  expect(await del.evaluate(e => e.classList.contains('deleted')) && await del.locator('.vnote, video').count() === 0, 'deleting a video message removes the video too');

  // HD (Android app only): the phone's own camera app, then back to our preview
  await A.click('#vnoteBtn'); await A.waitForSelector('.cam.ready');
  expect(await A.locator('.cam-hd').count() === 0, 'in a browser there’s no HD button (only the Android app has it)');
  await A.click('.cam [aria-label="Close"]'); await A.waitForTimeout(300);
  await A.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 1600; c.getContext('2d').fillRect(0, 0, 1200, 1600);
    const dataUrl = c.toDataURL('image/jpeg', 0.9); window.__hdCalls = [];
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', convertFileSrc: () => dataUrl,
      nativePromise: async (plugin, method, args) => { if (plugin === 'PhoneCamera') { window.__hdCalls.push(args); return { path: '/cache/camera/cap-1.jpg', mime: 'image/jpeg', size: 1 }; } return {}; } };
  });
  await A.click('#vnoteBtn'); await A.waitForSelector('.cam.ready');
  expect(await A.isVisible('.cam-hd'), 'in the Android app the camera has an HD button');
  await A.click('.cam-hd'); await A.waitForSelector('.cam-preview img', { timeout: 10000 });
  expect((await A.evaluate(() => window.__hdCalls))[0]?.video === false, 'HD opens the phone’s camera for a photo, and its photo comes back to the preview');
  await A.click('.cam-preview .cam-ic'); await A.click('.cam [aria-label="Close"]');
  await A.evaluate(() => { delete window.Capacitor; });
});
