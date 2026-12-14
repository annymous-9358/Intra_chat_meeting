import crypto from 'node:crypto';
import { ok } from '../helpers.mjs';
import { handle, runScheduler } from '../../lib/chat.mjs';
const m = new Map(); const sent = []; const files = new Map();
const store = { list: async p => [...m.keys()].filter(k => k.startsWith(p)), get: async k => structuredClone(m.get(k) ?? null), set: async (k, v) => { m.set(k, structuredClone(v)); }, del: async k => { m.delete(k); }, setFile: async (k, d) => { files.set(k, d); }, getFile: async () => null, delFile: async k => { files.delete(k); } };
const opts = { pushSender: async (sub, payload) => sent.push({ to: sub.endpoint.split('/').pop(), ...JSON.parse(payload) }) };
const hdr = (u, extra = {}) => ({ authorization: 'Bearer ' + u.token, 'x-chat-device': (u.uid + 'a'.repeat(40)).slice(0, 32).replace(/[^a-f0-9]/g, 'b'), ...extra });
const call = async (route, body = {}, u) => { const r = await handle(new Request('https://x/api/' + route, { method: 'POST', headers: u ? hdr(u) : {}, body: JSON.stringify(body) }), store, opts); return [r.status, await r.json()]; };
const signup = async (un, name) => { const [, d] = await call('auth/signup', { username: un, name, password: 'quiet-river-42' }); return { token: d.token, uid: d.user.uid }; };
const K = await signup('kunik', 'Kunik'), H = await signup('himanshu', 'Himanshu'), C = await signup('chin', 'Chin');
for (const [u, n] of [[K, 'k'], [H, 'h'], [C, 'c']]) await call('push/subscribe', { subscription: { endpoint: 'https://push.example/' + n, keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } } }, u);
// profile
let s, d;
const today = new Date().toISOString().slice(0, 10), ymd = n => { const t = new Date(); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const mk = async (game, title = 'Brain & Steps') => (await call('challenge/create', { title, publishAt: ymd(-1), start: ymd(-1), end: ymd(5), today, activity: { per: 'day', target: 8000, every: 1000, points: 5, cap: 0, bonus: 0 }, tasks: [], game }, K))[1].challenge.id;

// ---- Offline play: a ticket picked up online, played offline, its result sent later ----
const { rpsBot } = await import('../../lib/challenges.mjs');
const { norm } = await import('../../lib/games.mjs');
const h = (salt, a) => crypto.createHash('sha256').update(`${salt}:${a}`).digest('hex').slice(0, 20);
// math
let mid = await mk({ kind: 'math', perDay: 2, ptsPer: 2, mode: 'best' }); await call('challenge/join', { id: mid, today }, H);
[s, d] = await call('challenge/game/ticket', { id: mid, today }, H);
const t1 = d;
ok(s === 200 && d.sid && d.day === today && d.problems?.length >= 40 && d.problems[0].ans === undefined, 'a ticket has everything to play math offline (no answers)');
[, d] = await call('challenge/get', { id: mid, today }, H); ok(d.gameToday.playsLeft === 2, 'picking up a ticket doesn’t use a play');
[, d] = await call('challenge/game/ticket', { id: mid, today }, H); ok(d.sid === t1.sid, 'asking again gives the same ticket');
const solve = p => p.op === '+' ? p.a + p.b : p.op === '-' ? p.a - p.b : p.a * p.b;
const body1 = { id: mid, sid: t1.sid, day: today, took: 58_000, answers: t1.problems.slice(0, 10).map((p, i) => i < 9 ? solve(p) : -1), today };
[s, d] = await call('challenge/game/offline', body1, H);
ok(s === 200 && d.score === 9 && d.points === 18 && d.playsLeft === 1, 'the offline result is checked and counts (9 right → 18 pts, one play used)');
[s, d] = await call('challenge/game/offline', body1, H); ok(s === 200 && d.score === 9 && d.playsLeft === 1, 'sent again (a retry over a bad network): same answer, not counted twice');
[, d] = await call('challenge/get', { id: mid, today }, K); ok(d.board.rows.find(r => r.uid === H.uid)?.gameBest === 9, 'the leaderboard updates');
[s, d] = await call('challenge/game/offline', { ...body1, sid: 'x'.repeat(16) }, H); ok(s === 410, 'an unknown game is refused');
[s, d] = await call('challenge/game/offline', { ...body1, took: 200_000 }, H); ok(s === 200, '(already settled)');
// a math round that took too long offline
[, d] = await call('challenge/game/ticket', { id: mid, today }, H); const t2 = d;
[s, d] = await call('challenge/game/offline', { id: mid, sid: t2.sid, day: today, took: 200_000, answers: [], today }, H); ok(s === 400, 'offline results follow the same rules (too slow → refused)');
// plays used up meanwhile online → the offline game doesn't count
let pid = await mk({ kind: 'math', perDay: 1, ptsPer: 1, mode: 'best' }); await call('challenge/join', { id: pid, today }, H);
[, d] = await call('challenge/game/ticket', { id: pid, today }, H); const t3 = d;
[, d] = await call('challenge/game/start', { id: pid, today }, H); await call('challenge/game/finish', { id: pid, sid: d.sid, answers: [], today }, H);
[s, d] = await call('challenge/game/offline', { id: pid, sid: t3.sid, day: today, took: 30_000, answers: [], today }, H);
ok(s === 409 && d.code === 'no_plays', 'if the day’s plays were used up online, the offline game says it didn’t count');
// emoji: fingerprints, not answers; the server replays the guesses
let eid = await mk({ kind: 'emoji', perDay: 1, ptsPer: 5, mode: 'best' }); await call('challenge/join', { id: eid, today }, H);
[, d] = await call('challenge/game/ticket', { id: eid, today }, H); const te = d;
const sess = m.get(`cgs/${te.sid}`);
const { EMOJI } = await import('../../lib/games.mjs');
const ans = i => EMOJI[sess.puzzles[i][0]][2];
ok(te.items.length === 12 && te.hashes.length === 12 && te.salt && !JSON.stringify(te).toLowerCase().includes(ans(0).toLowerCase()), 'emoji ticket: 12 puzzles and fingerprints — never the answers');
ok(te.hashes[0].includes(h(te.salt, norm(ans(0)))), 'the app can check a guess against the fingerprint');
const moves = [{ guess: 'nope' }, { guess: ans(0) }, { skip: true }, { guess: ans(2) }, { guess: 'still wrong' }];
[s, d] = await call('challenge/game/offline', { id: eid, sid: te.sid, day: today, took: 60_000, moves, today }, H);
ok(s === 200 && d.score === 2, `the server replays the guesses with the real answers (2 solved, got ${d.score})`);
// rps: the computer's picks come from the ticket's seed, the same on both sides
let rid2 = await mk({ kind: 'rps', perDay: 1, ptsPer: 2, mode: 'best' }); await call('challenge/join', { id: rid2, today }, H);
[, d] = await call('challenge/game/ticket', { id: rid2, today }, H); const tr = d;
const win = b => ['paper', 'scissors', 'rock'][b];      // beats rock / paper / scissors
const picks = Array.from({ length: 10 }, (_, i) => ({ choice: win(rpsBot(tr.seed, i)) }));
[s, d] = await call('challenge/game/offline', { id: rid2, sid: tr.sid, day: today, took: 40_000, moves: picks, today }, H);
ok(s === 200 && d.score === 20, 'rock paper scissors offline: the same computer picks on both sides (10 wins = 20)');
// played offline on the challenge's last day, sent the day after it ended: still counts
let lid = (await call('challenge/create', { title: 'Ends today', publishAt: ymd(-2), start: ymd(-2), end: today, today, activity: { per: 'day', target: 8000, every: 1000, points: 5, cap: 0, bonus: 0 }, tasks: [], game: { kind: 'math', perDay: 1, ptsPer: 1, mode: 'best' } }, K))[1].challenge?.id;
if (lid) {
  await call('challenge/join', { id: lid, today }, H);
  [, d] = await call('challenge/game/ticket', { id: lid, today }, H); const tl = d;
  [s, d] = await call('challenge/game/offline', { id: lid, sid: tl.sid, day: today, took: 30_000, answers: [], today: ymd(1) }, H);
  ok(s === 200, 'played on the last day, synced the day after: still counts');
}
