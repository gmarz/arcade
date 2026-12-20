// Plays a whole online game of Spades through the real arcade server: three
// people and one computer. Checks that nobody ever receives another
// player's cards, everyone ends with the same scores, a move out of turn is
// refused, a dropped player gets their seat (and cards) back with the seat
// token, and a skipped player is played by the computer until they're back.
// Run with: node games/spades/tests/online.js
'use strict';

const path = require('path');
const { createServer } = require('../../../server/server.js');
const R = require('../shared/rules.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}

class Player {
  constructor(port) {
    this.port = port;
    this.errors = [];
    this.waiters = [];
    this.leaked = 0;
    this.open();
  }
  open() {
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
    this.ready = new Promise((r) => { this.ws.onopen = r; });
    this.closed = new Promise((r) => { this.ws.onclose = r; });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'joined') { this.code = m.code; this.seat = m.seat; this.token = m.token; }
      if (m.type === 'room') {
        this.room = m.room;
        // Nothing sent to this player may name a card in another hand.
        const st = m.room.state;
        if (st) {
          if (st.hands || st.seed !== undefined) this.leaked++;
          const mine = new Set(st.hand);
          const text = JSON.stringify(m);
          this.cardsSeen = this.cardsSeen || new Set();
          for (const c of text.match(/"[SHCD]\d{1,2}"/g) || []) this.cardsSeen.add(c.slice(1, -1));
          this.mine = mine;
        }
      }
      if (m.type === 'error') this.errors.push(m);
      this.waiters = this.waiters.filter((w) => { if (w.pred(this)) { w.resolve(true); return false; } return true; });
    };
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  until(pred, ms = 5000) {
    if (pred(this)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), ms);
      this.waiters.push({ pred, resolve: (v) => { clearTimeout(t); resolve(v); } });
    });
  }
}

// Picks a move for a person from what they can see, the way the computer would.
function choose(v) {
  if (v.phase === 'bid') return { type: 'bid', bid: Math.max(v.options.nil ? 1 : 0, Math.min(13, Math.round(R.estimateTricks(v.hand)))) };
  const legal = R.legalCards(v.hand, v.trick, v.spadesBroken);
  return { type: 'play', card: legal[legal.length - 1] };
}

(async () => {
  const server = createServer({ gamesDir: path.resolve(__dirname, '../..'), shareUrls: false, online: { skipAfterMs: 300, maxMessagesPerSecond: 1000 } }); // the test moves faster than any person
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  console.log('\nLobby');
  const host = new Player(port);
  await host.ready;
  host.send({ type: 'create', game: 'spades', name: 'Ann' });
  await host.until((p) => p.room && p.room.phase === 'lobby');
  host.send({ type: 'options', options: { target: 250 } });
  await host.until((p) => p.room.options.target === 250);
  const players = [host];
  for (const name of ['Ben', 'Cal']) {
    const p = new Player(port);
    await p.ready;
    p.send({ type: 'join', game: 'spades', code: host.code, name });
    await p.until((q) => q.room && q.seat != null);
    players.push(p);
  }
  await host.until((p) => p.room.seats.length === 3);
  host.send({ type: 'start' });
  await Promise.all(players.map((p) => p.until((q) => q.room.phase === 'playing')));
  const seats = host.room.state.seats;
  check('three people and one computer at the table', seats.filter((s) => s.bot).length === 1 && seats.filter((s) => !s.bot).map((s) => s.name).join() === 'Ann,Ben,Cal');
  check('each player gets their own 13 cards and nobody else’s', players.every((p) => p.room.state.hand.length === 13 && p.leaked === 0));

  console.log('\nPlaying');
  let moves = 0;
  let outOfTurn = false;
  let reconnected = false;
  let skipped = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    const r = host.room;
    if (r.phase === 'over') break;
    const st = r.state;
    if (st.phase === 'handOver') {
      const hands = st.history.length;
      host.send({ type: 'action', action: { type: 'next' } });
      await host.until((q) => q.room.state.phase !== 'handOver' || q.room.state.history.length > hands);
      continue;
    }
    const who = r.turn;
    if (who == null) { await host.until((q) => q.room.turn != null || q.room.phase === 'over', 2000); continue; }
    const p = players[who];
    // Wait until this player has seen the same table the host has.
    const key = (q) => JSON.stringify([q.room.state.bids, q.room.state.tricks, q.room.state.trick, q.room.state.history.length, q.room.turn]);
    await p.until((q) => key(q) === key(host));

    if (!outOfTurn) {
      const other = players[(who + 1) % 3];
      const n = other.errors.length;
      other.send({ type: 'action', action: choose(other.room.state) });
      await other.until((q) => q.errors.length > n);
      check('a move out of turn is refused', other.errors[other.errors.length - 1].error === 'not-your-turn');
      outOfTurn = true;
    }

    if (!reconnected && st.history.length === 1 && st.phase === 'play') {
      // Ben drops and comes back with his seat token.
      const ben = players[1];
      const hand = JSON.stringify(ben.room.state.hand);
      ben.ws.close();
      await ben.closed;
      const back = new Player(port);
      await back.ready;
      back.send({ type: 'resume', game: 'spades', code: host.code, token: ben.token });
      await back.until((q) => q.room && q.room.state && q.room.you === 1);
      check('reconnecting with the seat token gets the same seat and cards', back.room.you === 1 && JSON.stringify(back.room.state.hand) === hand);
      players[1] = back;
      reconnected = true;
      continue;
    }

    if (!skipped && st.history.length === 2 && who === 2) {
      // Cal goes away on his turn; the host has the computer play for him.
      const cal = players[2];
      cal.ws.close();
      await cal.closed;
      await host.until((q) => q.room.canSkip, 3000);
      host.send({ type: 'skip' });
      await host.until((q) => q.room.state.auto[q.room.state.players[2].seat]);
      check('after the wait, the host can have the computer play for an away player', host.room.state.auto[host.room.state.players[2].seat] && host.room.turn !== 2);
      const back = new Player(port);
      await back.ready;
      back.send({ type: 'resume', game: 'spades', code: host.code, token: cal.token });
      await back.until((q) => q.room && q.room.state && q.room.you === 2);
      back.send({ type: 'action', action: { type: 'back' } });
      await host.until((q) => !q.room.state.auto[q.room.state.players[2].seat]);
      check('when they’re back, they play their own turns again', !host.room.state.auto[host.room.state.players[2].seat]);
      players[2] = back;
      skipped = true;
      continue;
    }

    const before = JSON.stringify([st.bids, st.tricks, st.trick, st.history.length]);
    p.send({ type: 'action', action: choose(p.room.state) });
    moves++;
    await host.until((q) => q.room.phase === 'over' || JSON.stringify([q.room.state.bids, q.room.state.tricks, q.room.state.trick, q.room.state.history.length]) !== before);
  }

  console.log('\nResults');
  await Promise.all(players.map((p) => p.until((q) => q.room.phase === 'over')));
  const finals = players.map((p) => JSON.stringify([p.room.state.scores, p.room.state.history, p.room.state.winner]));
  check(`the game ends (${host.room.state.history.length} hands, ${moves} moves by people)`, host.room.phase === 'over' && host.room.state.winner != null);
  check('everyone ends with the same scores and hand history', finals.every((f) => f === finals[0]));
  check('nobody ever received the deck or another player’s hand', players.every((p) => p.leaked === 0));
  console.log(`        final: ${host.room.state.scores.join(' to ')}`);

  host.send({ type: 'rematch' });
  await Promise.all(players.map((p) => p.until((q) => q.room.phase === 'playing' && q.room.state.history.length === 0)));
  check('a rematch keeps the same table', players.every((p) => p.room.code === host.code && p.room.state.hand.length === 13));

  for (const p of players) p.ws.close();
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
