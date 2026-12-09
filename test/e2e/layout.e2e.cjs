// Chat list header and stories: your avatar up top (your story + profile), friends' stories in a row only when there are
// any, and a ring on their avatar in the chat list. Privacy mode is one tap away in both headers (and in the chat menu).
const { URL, expect, phone, signup, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), C = await phone(browser);
  await signup(A, 'Kunik', 'kl'); await signup(C, 'Bebeast', 'bl');
  const a = await A.evaluate(() => me.uid), c = await C.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), c); await C.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), c);
  await A.evaluate(r => api('send', { room: r, text: 'yo' }), dm);
  await A.goto(URL + '/?r=1'); await A.waitForSelector('#meStoryBtn'); await A.waitForTimeout(1500);
  expect(await A.locator('#storyBar.hidden').count() === 1, 'no story row while no friend has a story');
  expect(await A.locator('#meStoryBtn .story-plus').count() === 1 && !(await A.isVisible('#meName')), 'your avatar (with +) replaces the “name · @username” line');
  expect(await A.isVisible('#listPrivacyBtn'), 'the chat list header has the privacy eye');
  await C.evaluate(() => api('story/post', { room: 'general', type: 'text', text: 'Beach day' }));
  await A.evaluate(() => loadStories()); await A.waitForTimeout(500);
  expect(await A.locator('#storyBar:not(.hidden) .story-item').count() === 1 && (await A.locator('#storyBar .story-item').innerText()).includes('Bebeast'), 'a friend’s story shows the row, with only friends in it');
  expect(await A.locator('#roomList .avatar.has-story').count() === 1, 'and a ring on their avatar in the chat list');
  await A.click('#roomList .avatar.has-story'); await A.waitForSelector('#storyViewer:not(.hidden)');
  expect(true, 'tapping the ring opens their story');
  await A.evaluate(() => closeLayer(sv.layer, closeStoriesUI)); await A.waitForTimeout(400);
  await A.click('#meStoryBtn'); await A.waitForSelector('#modal[open]');
  expect((await A.locator('#modalChoices button').allTextContents()).join('|') === 'Add a story|Your profile', 'your avatar: add a story, or your profile');
  await A.click('#modalCancel'); await A.waitForTimeout(300);
  // chat header
  await A.goto(URL + '/#/g/' + dm); await A.waitForSelector('#text'); await A.waitForTimeout(800);
  expect(await A.isVisible('#privacyBtn'), 'the chat header has the one-tap privacy eye');
  await A.click('#privacyBtn'); await A.waitForTimeout(200);
  expect(await A.evaluate(() => document.documentElement.hasAttribute('data-privacy') && $('listPrivacyBtn').classList.contains('on')), 'one tap turns privacy mode on (the chat list’s eye shows it too)');
  await A.click('#privacyBtn'); await A.waitForTimeout(200);
  await A.click('#chatMenuBtn'); await A.waitForTimeout(300);
  expect(/Privacy mode/.test(await A.evaluate(() => document.body.innerText)), 'privacy mode is in the chat menu');
  await A.keyboard.press('Escape'); await A.waitForTimeout(200);
  await A.evaluate(() => { store.set('ic-style', 'ios'); applyTheme(); });
  expect((await A.innerHTML('#backBtn')).includes('M15 4l-8 8 8 8') && (await A.innerHTML('#sendBtn')).includes('M12 19V5'), 'iOS style: a back chevron and an up-arrow send button');
  await A.evaluate(() => { store.set('ic-style', 'classic'); applyTheme(); });
  expect((await A.innerHTML('#backBtn')).includes('M19 12H5'), 'other styles keep their own back arrow');
});
