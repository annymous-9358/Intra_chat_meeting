// Photos edge to edge (time on the picture) and round video messages recorded with the (fake) camera.
const { URL, OUT, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'km'); await signup(B, 'Sejal', 'sm');
  const a = await A.evaluate(() => me.uid), b = await B.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), b); await B.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), b);
  const photo = (P, caption) => P.evaluate(async ([r, cap]) => {
    const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#c0392b'; g.fillRect(0, 0, 600, 400);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    const u = await upload(new File([blob], 'p.png', { type: 'image/png' }), null, r);
    return api('send', { room: r, text: cap || '', gif: { url: u, w: 600, h: 400 } });
  }, [dm, caption]);
  await photo(B); await photo(A, 'Where is this?');
  await A.goto(URL + '/?r=1#/g/' + dm); await A.waitForSelector('#text'); await A.waitForTimeout(1500);
  expect(await A.locator('.msg.photo-only .gif').count() === 1 && await A.evaluate(() => getComputedStyle(document.querySelector('.msg.photo-only')).paddingTop) === '0px', 'a photo fills its bubble (no frame)');
  expect(await A.evaluate(() => getComputedStyle(document.querySelector('.msg.photo-only .foot')).position) === 'absolute', 'the time sits on the picture');
  expect(await A.locator('.msg.photo-top').count() === 1, 'a photo with a caption sits flush at the top');
  // a round video message
  expect(await A.isVisible('#vnoteBtn'), 'the message box has a video-message button');
  await A.fill('#text', 'hi'); expect(!(await A.isVisible('#vnoteBtn')), 'it hides while you type'); await A.fill('#text', ''); await A.evaluate(() => syncButtons());
  await A.click('#vnoteBtn'); await A.waitForSelector('.vnote-rec .vnote-view video'); await A.waitForTimeout(1000);
  await A.click('.vnote-b.rec'); await A.waitForTimeout(2200);
  expect(/Recording… 0:0[12]/.test(await A.locator('.vnote-status').innerText()), 'recording shows a timer (and a ring)');
  await A.click('.vnote-b.rec', { force: true }); await A.waitForSelector('.vnote-b.send:not(.hidden)');
  expect(/send it, or record again/.test(await A.locator('.vnote-status').innerText()), 'after stopping: preview, send or record again');
  await A.click('.vnote-b.send'); await A.waitForSelector('.vnote-rec', { state: 'detached', timeout: 15000 });
  await B.goto(URL + '/?r=2#/g/' + dm); await B.waitForSelector('.msg.vnote-msg .vnote', { timeout: 15000 }); await B.waitForTimeout(800);
  expect(/^0:0[1-3]$/.test(await B.locator('.vnote-dur').last().innerText()), 'Sejal gets a round video with its length');
  await B.click('.msg.vnote-msg .vnote'); await B.waitForTimeout(800);
  expect(await B.locator('.vnote.playing').count() === 1, 'tapping plays it');
  await B.screenshot({ path: OUT + '/video-message.png' });
  expect(await B.evaluate(() => rooms.find(r => r.dm)?.last?.text) === 'Video message', 'the chat list says “Video message”');
});
