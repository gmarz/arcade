// Plays a full online round of Pocket Links through the real arcade server:
// four simulated players join one room and play 3 holes by sending only shot
// inputs. Checks that all four end with identical scorecards (and that they
// match the shared rules replayed locally), that a shot out of turn is
// rejected, and that a dropped player gets their seat back with the seat token.
// Run with: node games/pocket-links/tests/online.js
'use strict';

const path = require('path');
const { createServer } = require('../../../server/server.js');
const R = require('../shared/rules.js');
const bot = require('./helpers/bot.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}

class Player {
  constructor(port, name) {
    this.port = port;
    this.name = name;
    this.room = null;
    this.errors = [];
    this.waiters = [];
    this.open();
  }
  open() {
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
    this.ready = new Promise((r) => { this.ws.onopen = r; });
    this.closed = new Promise((r) => { this.ws.onclose = r; });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'joined') { this.code = m.code; this.seat = m.seat; this.token = m.token; }
      if (m.type === 'room') { this.room = m.room; this.lastEvents = m.events; }
      if (m.type === 'error') this.errors.push(m);
      this.waiters = this.waiters.filter((w) => { if (w.pred(this, m)) { w.resolve(true); return false; } return true; });
    };
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  until(pred, ms = 5000) {
    if (pred(this, null)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), ms);
      this.waiters.push({ pred, resolve: (v) => { clearTimeout(t); resolve(v); } });
    });
  }
}

// A quicker version of the test golfer: coarser aims and powers.
const QUICK = { aims: 6, powers: [1, 0.9, 0.8, 0.7, 0.55, 0.4, 0.25, 0.12] };

(async () => {
  const server = createServer({ gamesDir: path.resolve(__dirname, '../..'), shareUrls: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  console.log('\nLobby');
  const host = new Player(port, 'Ann');
  await host.ready;
  host.send({ type: 'create', game: 'pocket-links', name: 'Ann', options: { holes: 3 } });
  await host.until((p) => p.room && p.room.phase === 'lobby');
  const players = [host];
  for (const name of ['Ben', 'Cal', 'Dee']) {
    const p = new Player(port, name);
    await p.ready;
    p.send({ type: 'join', game: 'pocket-links', code: host.code, name });
    await p.until((q) => q.room && q.room.seats.length >= players.length + 1);
    players.push(p);
  }
  await host.until((p) => p.room.seats.length === 4);
  check('four players join one room', host.room.seats.map((s) => s.name).join() === 'Ann,Ben,Cal,Dee' && host.room.options.holes === 3);
  host.send({ type: 'start' });
  await Promise.all(players.map((p) => p.until((q) => q.room.phase === 'playing')));
  const seed = host.room.state.seed;
  check('the host starts a 3-hole round for everyone', players.every((p) => p.room.phase === 'playing' && p.room.state.holes.length === 3));
  check('everyone has the same wind, set by the server', players.every((p) => JSON.stringify(p.room.state.winds) === JSON.stringify(host.room.state.winds)));

  console.log('\nPlaying');
  const actions = []; // every action the server accepted, to replay locally
  let shotsSent = 0;
  let outOfTurnChecked = false;
  let reconnectChecked = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    const view = host.room;
    if (view.phase === 'over') break;
    const st = view.state;
    if (st.phase === 'scorecard') {
      const next = st.hole + 1;
      actions.push({ seat: 0, action: { type: 'next' } });
      host.send({ type: 'action', action: { type: 'next' } });
      await Promise.all(players.map((p) => p.until((q) => q.room.state.hole === next && q.room.state.phase === 'play')));
      continue;
    }
    const seat = st.turn;
    const shooter = players[seat];
    const ball = st.balls[seat];
    const hole = R.holeOf(st);
    const pick = bot.bestShot(hole, ball, st.winds[st.hole], QUICK);
    const action = { type: 'shot', ...pick.input };

    if (!outOfTurnChecked) {
      // Someone else tries to swing first.
      const other = players[(seat + 1) % 4];
      const errorsBefore = other.errors.length;
      other.send({ type: 'action', action });
      await other.until((q) => q.errors.length > errorsBefore);
      check('a shot sent out of turn is rejected', other.errors[other.errors.length - 1].error === 'not-your-turn' && host.room.state.shots === st.shots);
      outOfTurnChecked = true;
    }

    const shotsBefore = st.shots;
    actions.push({ seat, action });
    shooter.send({ type: 'action', action });
    shotsSent++;
    await Promise.all(players.map((p) => p.until((q) => q.room.state.shots > shotsBefore || q.room.phase === 'over')));
    const ev = host.lastEvents.find((e) => e.type === 'shot');
    if (shotsSent === 1) check('everyone gets the same shot, with the path to animate', players.every((p) => JSON.stringify(p.lastEvents) === JSON.stringify(host.lastEvents)) && ev && ev.path.length > 5);

    if (!reconnectChecked && host.room.state.hole === 1 && host.room.state.phase === 'play') {
      // Cal drops out mid-round and comes back with the seat token.
      const cal = players[2];
      const before = JSON.stringify(cal.room.state.scores);
      cal.ws.close();
      await cal.closed;
      await host.until((q) => !q.room.seats[2].connected);
      check('the others see Cal go away', !host.room.seats[2].connected);
      const back = new Player(port, 'Cal');
      await back.ready;
      back.send({ type: 'resume', game: 'pocket-links', code: host.code, token: cal.token });
      await back.until((q) => q.room && q.room.seats[2].connected);
      check('reconnecting with the seat token gets the same seat and score', back.seat === 2 && JSON.stringify(back.room.state.scores) === before && back.room.you === 2);
      players[2] = back;
      reconnectChecked = true;
    }
  }

  console.log('\nResults');
  await Promise.all(players.map((p) => p.until((q) => q.room.phase === 'over')));
  const cards = players.map((p) => JSON.stringify(p.room.state.scores));
  check(`the round finishes after 3 holes (${shotsSent} shots)`, players.every((p) => p.room.phase === 'over' && p.room.state.scores.every((c) => c.length === 3)));
  check('all four end with identical scorecards', cards.every((c) => c === cards[0]), cards.join(' | '));
  // The server used the shared rules: replaying the same inputs locally gives the same card.
  let local = R.setup({ players: ['Ann', 'Ben', 'Cal', 'Dee'].map((name) => ({ name })), options: { holes: 3 }, seed });
  for (const a of actions) local = R.act(local, a.seat, a.action, { host: a.seat === 0 }).state;
  check('the shared rules, replayed locally, give the same scorecard', JSON.stringify(local.scores) === cards[0]);
  console.log(`        final card: ${R.standings(host.room.state).map((r) => `${r.name} ${r.strokes}`).join(', ')}`);

  host.send({ type: 'rematch' });
  await Promise.all(players.map((p) => p.until((q) => q.room.phase === 'playing' && q.room.state.shots === 0)));
  check('a rematch keeps the same players and link', players.every((p) => p.room.code === host.code && p.room.seats.length === 4));

  for (const p of players) p.ws.close();
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
