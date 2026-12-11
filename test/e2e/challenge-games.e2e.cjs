// Single-player challenge games: Emoji Guess, Word Scramble, Rock Paper Scissors, Tic-tac-toe.
const { OUT, expect, phone, signup, makeChallenge, playChallengeGame, run } = require('./helpers.cjs');
run(async browser => {
  const A = await phone(browser); await signup(A);
  await A.click('.nav-btn[data-tab=challenges]'); await A.click('#newChallengeBtn'); await A.waitForSelector('#challengeSheet[open]');
  const groups = await A.evaluate(() => [...document.querySelectorAll('#challengeSheet optgroup')].map(g => g.label + ': ' + [...g.children].map(o => o.textContent).join(', ')).join(' | '));
  expect(/Fun games:.*Emoji Guess.*Word Scramble.*Rock Paper Scissors.*Tic-tac-toe/.test(groups) && /Brain games: Quick Math/.test(groups), 'the form lists fun and brain games');
  // timed games: a time-per-game picker with presets and a custom length
  await A.selectOption('#challengeSheet select >> nth=' + await A.evaluate(() => [...document.querySelectorAll('#challengeSheet select')].findIndex(s => [...s.options].some(o => o.value === 'scramble'))), 'scramble');
  expect(await A.isVisible('.ch-gtime') && /1m 15s ·\sdefault/.test(await A.textContent('.ch-gtime .gs-chips')), 'word scramble shows time per game (75 s default)');
  await A.click('.ch-gtime .chip-btn:has-text("Custom")'); await A.fill('.ch-gtime-custom input >> nth=0', '2'); await A.fill('.ch-gtime-custom input >> nth=1', '30');
  expect(/in 2 min 30 s/.test(await A.textContent('.ch-game-opts .ch-hint')), 'the how-it-works hint uses the custom time');
  await A.fill('.ch-game-opts .ch-grid2 input >> nth=0', '25'); await A.waitForTimeout(100);
  expect((await A.textContent('.ch-game-opts .field-err')) === 'Max 20 plays per day', 'plays per day over 20 shows an error at once');
  await A.screenshot({ path: OUT + '/game-time-picker.png' });
  await A.click('#challengeSheet button[type=submit]'); await A.waitForTimeout(300);
  expect(/Max 20 plays per day/.test(await A.textContent('#challengeSheet p.error')) && await A.isVisible('#challengeSheet[open]'), 'saving with 25 plays per day is blocked');
  await A.fill('.ch-game-opts .ch-grid2 input >> nth=0', '20'); await A.waitForTimeout(100);
  expect(await A.locator('.ch-game-opts .field-err.hidden').count() === 1, '20 plays per day is fine');
  await A.selectOption('#challengeSheet select >> nth=' + await A.evaluate(() => [...document.querySelectorAll('#challengeSheet select')].findIndex(s => [...s.options].some(o => o.value === 'scramble'))), 'rps');
  expect(!(await A.isVisible('.ch-gtime')), 'untimed games have no time picker');
  await A.keyboard.press('Escape'); await A.waitForTimeout(300);
  const quit = async () => { await A.click('.cg-head .icon-btn[aria-label=Quit]'); await A.waitForTimeout(600); };
  // Emoji Guess
  await playChallengeGame(A, await makeChallenge(A, 'emoji'));
  await A.fill('.cg-guess input', 'definitely wrong'); await A.keyboard.press('Enter'); await A.waitForTimeout(600);
  expect((await A.textContent('.cg-fb')).includes('try again') && (await A.textContent('.cg-emoji')).length > 0, 'emoji: a wrong guess says try again');
  expect(/^1:[23]\d$/.test(await A.textContent('.cg-clock')), 'emoji: countdown starts at 1:30');
  await A.click('.cg-btns button:has-text("Skip")'); await A.waitForTimeout(600);
  expect((await A.textContent('.cg-fb')).startsWith('It was:'), 'emoji: skip shows the answer');
  await quit();
  // Word Scramble
  await playChallengeGame(A, await makeChallenge(A, 'scramble', { secs: 150 }));
  expect((await A.textContent('.cg-letters')).length >= 4, 'scramble: shows the letters');
  await A.screenshot({ path: OUT + '/game-countdown.png' }); expect(/^2:(2\d|30)$/.test(await A.textContent('.cg-clock')), 'a numeric countdown beside the time bar (custom 2:30)');
  await A.screenshot({ path: OUT + '/scramble.png' }); await quit();
  // Rock Paper Scissors: 10 rounds
  await playChallengeGame(A, await makeChallenge(A, 'rps'));
  for (let k = 0; k < 10; k++) { await A.click('.cg-rps-btn >> nth=' + (k % 3)); await A.waitForTimeout(1300); }
  await A.waitForSelector('.cg-result', { timeout: 15000 });
  expect(/of 10/.test(await A.textContent('.cg-result')), 'rps: 10 rounds scored by the server');
  await A.click('.cg-btns button:has-text("Done")'); await A.waitForTimeout(600);
  // Tic-tac-toe: win game 1 with a fork, then fill squares
  await playChallengeGame(A, await makeChallenge(A, 'ttt'));
  for (const c of [0, 8, 6, 3]) { await A.click('.cg-ttt-cell >> nth=' + c); await A.waitForTimeout(450); }
  expect((await A.textContent('.cg-msg')).includes('You win'), 'ttt: winning move recognised');
  for (let k = 0; k < 80 && !(await A.locator('.cg-result').count()); k++) {
    const i = await A.evaluate(() => [...document.querySelectorAll('.cg-ttt-cell')].findIndex(c => !c.textContent));
    if (i >= 0) await A.click('.cg-ttt-cell >> nth=' + i).catch(() => {}); await A.waitForTimeout(450);
  }
  await A.waitForSelector('.cg-result', { timeout: 15000 });
  expect(/1 won/.test(await A.textContent('.cg-result')) || /[1-9] won/.test(await A.textContent('.cg-result')), 'ttt: the server replayed the games and counted the win');
});
