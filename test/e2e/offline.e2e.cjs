// Offline: a challenge game played with no network (from a ticket picked up online) and a fun-mode photo sent offline;
// both wait in the outbox and go when the network is back.
const { URL, expect, phone, signup, run, makeChallenge } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser), B = await phone(browser);
  await signup(A, 'Kunik', 'ko'); await signup(B, 'Sejal', 'so');
  const a = await A.evaluate(() => me.uid), b = await B.evaluate(() => me.uid);
  await A.evaluate(x => api('friends/request', { room: 'general', uid: x }), b); await B.evaluate(x => api('friends/respond', { room: 'general', uid: x, accept: true }), a);
  const dm = await A.evaluate(x => api('friends/dm', { room: 'general', uid: x }).then(r => r.room), b);
  const id = await makeChallenge(A, 'rps');
  await A.evaluate(i => api('challenge/join', { room: 'general', id: i, today: localDay() }).catch(() => {}), id);
  // online: open the challenge → a game is made ready for offline
  await A.evaluate(i => openChallenge(i), id); await A.waitForSelector('.cg-card button');
  await A.waitForFunction(i => !!localStorage.getItem('ic-cgt:' + i), id, { timeout: 8000 });
  expect(true, 'opening a challenge online gets a game ready for offline');
  // the network goes
  await A.context().setOffline(true);
  await A.evaluate(i => openChallenge(i, true), id); await A.waitForSelector('.cg-card button:has-text("Play offline")', { timeout: 8000 });
  expect(true, 'offline, the challenge page still opens (from the phone) with “Play offline”');
  await A.click('.cg-card button:has-text("Play offline")'); await A.waitForSelector('#modal[open]'); await A.click('#modalOk');
  await A.waitForSelector('.cg-rps-btn');
  // win every round: the computer's picks come from the ticket (the same as the server's)
  for (let i = 0; i < 10; i++) {
    const pick = await A.evaluate(r => ['paper', 'scissors', 'rock'][cgRpsBot(cg.s.seed, r)], i);
    await A.click(`.cg-rps-btn:has-text("${{ rock: 'Rock', paper: 'Paper', scissors: 'Scissors' }[pick]}")`); await A.waitForTimeout(560);
  }
  await A.waitForSelector('.cg-result', { timeout: 8000 });
  expect(/Played offline/.test(await A.locator('.cg-result').innerText()) && /20/.test(await A.locator('.cg-result').innerText()), 'the game plays fully offline (10 wins = 20) and says it’s saved');
  await A.click('.cg-result button:has-text("Done")'); await A.waitForTimeout(400);
  expect(await A.evaluate(async () => (await obAll()).length) === 1, 'its result waits in the outbox (on the phone)');
  // fun mode offline: a photo for a friend's screen waits too
  await A.evaluate(async r => { const c = document.createElement('canvas'); c.width = 400; c.height = 700; c.getContext('2d').fillRect(0, 0, 400, 700); await funQuickPhoto(r, [], c); }, dm);
  await A.waitForTimeout(400);
  expect(await A.evaluate(async () => (await obAll()).length) === 2, 'a fun-mode photo sent offline waits in the outbox too');
  await A.evaluate(() => setTab('chats')); await A.waitForTimeout(300);
  expect(/2 waiting to send/.test(await A.locator('#outboxBanner').innerText()) && /offline/i.test(await A.locator('#outboxBanner').innerText()), 'the chat list says “2 waiting to send — you’re offline”');
  // the network comes back → both are sent
  await A.context().setOffline(false);
  await A.evaluate(() => window.dispatchEvent(new Event('online')));
  await A.waitForFunction(async () => (await obAll()).length === 0, null, { timeout: 15000 });
  expect(true, 'back online: everything is sent and the outbox empties');
  const row = await A.evaluate(async i => (await api('challenge/get', { room: 'general', id: i, today: localDay() })).board.rows.find(r => r.uid === me.uid), id);
  expect(row?.gameBest === 20, 'the offline game was checked by the server and is on the leaderboard');
  await A.waitForTimeout(300);
  expect(!(await A.isVisible('#outboxBanner')), 'the “waiting” banner goes away');
  // the phone checks Emoji / Scramble guesses exactly like the server (same normalising, same fingerprint)
  const crypto = require('node:crypto');
  const { norm } = await import(require('node:path').resolve(__dirname, '../../lib/games.mjs'));
  for (const raw of ['Bhool Bhulaiyaa', '  The Dark-Knight!! ', 'Café Société', 'DDLJ']) {
    const server = crypto.createHash('sha256').update(`salt9:${norm(raw)}`).digest('hex').slice(0, 20);
    const phone = await A.evaluate(r => cgHash('salt9', cgNorm(r)), raw);
    expect(phone === server, `guess “${raw.trim()}”: the phone’s check matches the server’s`);
  }
});
