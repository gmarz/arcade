// Checks the online framework (server/ws.js, server/rooms.js) with a tiny
// made-up turn game: rooms, lobby, turns, reconnecting, host handoff,
// skipping, rematch, expiry, and the WebSocket framing itself.
// Run with: node tests/online.test.js
'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createServer } = require('../server/server.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A tiny game: take turns adding 1-3 to a shared total; first to reach 10 ends it.
const RULES = `
module.exports = {
  minPlayers: 2, maxPlayers: 4,
  options: (raw) => ({ target: raw && raw.target === 6 ? 6 : 10 }),
  setup: ({ players, options, seed }) => ({ names: players.map((p) => p.name), turn: 0, total: 0, added: players.map(() => 0), target: options.target, seed }),
  turn: (s) => (s.total >= s.target ? null : s.turn),
  act(s, seat, a) {
    if (seat !== s.turn) return { ok: false, error: 'not-your-turn', message: 'Wait for your turn.' };
    if (!a || ![1, 2, 3].includes(a.add)) return { ok: false, error: 'bad-action' };
    const n = { ...s, added: s.added.slice() };
    n.total += a.add; n.added[seat] += a.add; n.turn = (s.turn + 1) % s.names.length;
    return { ok: true, state: n, events: [{ type: 'added', seat, add: a.add }] };
  },
  skip(s, seat) { return { state: { ...s, turn: (seat + 1) % s.names.length }, events: [{ type: 'skipped', seat }] }; },
  isOver: (s) => s.total >= s.target,
};`;

const gamesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-online-'));
fs.mkdirSync(path.join(gamesDir, 'tiny'));
fs.writeFileSync(path.join(gamesDir, 'tiny', 'game.json'), JSON.stringify({ title: 'Tiny', online: 'rules.js' }));
fs.writeFileSync(path.join(gamesDir, 'tiny', 'index.html'), '<p>tiny</p>');
fs.writeFileSync(path.join(gamesDir, 'tiny', 'rules.js'), RULES);
fs.mkdirSync(path.join(gamesDir, 'offline'));
fs.writeFileSync(path.join(gamesDir, 'offline', 'game.json'), JSON.stringify({ title: 'Offline' }));
fs.writeFileSync(path.join(gamesDir, 'offline', 'index.html'), '<p>offline</p>');

// A test client: records every message and can wait for one.
class Client {
  constructor(port) {
    this.msgs = [];
    this.waiters = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.opened = new Promise((r) => { this.ws.onopen = r; });
    this.closed = new Promise((r) => { this.ws.onclose = (e) => r(e.code); });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      this.msgs.push(m);
      if (m.type === 'joined') { this.code = m.code; this.seat = m.seat; this.token = m.token; }
      if (m.type === 'room') this.room = m.room;
      this.waiters = this.waiters.filter((w) => { if (w.pred(m)) { w.resolve(m); return false; } return true; });
    };
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  next(pred, ms = 2000) {
    const found = this.msgs.find((m) => !m.seen && pred(m));
    if (found) { found.seen = true; return Promise.resolve(found); }
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), ms);
      this.waiters.push({ pred, resolve: (m) => { clearTimeout(timer); m.seen = true; resolve(m); } });
    });
  }
  error(name, ms) { return this.next((m) => m.type === 'error' && (!name || m.error === name), ms); }
  roomWhere(pred, ms) { return this.next((m) => { try { return m.type === 'room' && pred(m.room); } catch (err) { return false; } }, ms); }
  close() { this.ws.close(); return this.closed; }
}

(async () => {
  const server = createServer({ gamesDir, shareUrls: false, online: { skipAfterMs: 300, hostGraceMs: 200, roomIdleMs: 1500, sweepEveryMs: 100 } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const open = async () => { const c = new Client(port); await c.opened; return c; };

  console.log('\nLobby');
  const a = await open();
  a.send({ type: 'create', game: 'tiny', name: '  Ann\u0007  ', options: { target: 6 } });
  const joined = await a.next((m) => m.type === 'joined');
  check('creating a room gives a 4-character code and a seat token', !!joined && /^[A-Z2-9]{4}$/.test(joined.code) && /^[0-9a-f]{32}$/.test(joined.token));
  await a.roomWhere((r) => r.phase === 'lobby');
  check('names are cleaned up and options pass through the game', a.room.seats[0].name === 'Ann' && a.room.options.target === 6 && a.room.host === 0);

  const [b, c, d, e] = await Promise.all([open(), open(), open(), open()]);
  b.send({ type: 'join', game: 'tiny', code: joined.code.toLowerCase(), name: 'Ben' });
  await b.next((m) => m.type === 'joined');
  c.send({ type: 'join', game: 'tiny', code: joined.code, name: 'Cal' });
  await c.next((m) => m.type === 'joined');
  d.send({ type: 'join', game: 'tiny', code: joined.code, name: 'Dee' });
  await d.next((m) => m.type === 'joined');
  await a.roomWhere((r) => r.seats.length === 4);
  check('up to four players join, in order', a.room.seats.map((s) => s.name).join() === 'Ann,Ben,Cal,Dee' && d.seat === 3);
  e.send({ type: 'join', game: 'tiny', code: joined.code, name: 'Eve' });
  check('a fifth player is turned away', !!(await e.error('full')));
  e.send({ type: 'join', game: 'tiny', code: 'ZZZZ', name: 'Eve' });
  check('an unknown room code is refused', !!(await e.error('not-found')));
  e.send({ type: 'create', game: 'offline', name: 'Eve' });
  check('a game without online play is refused', !!(await e.error('no-online')));
  e.send({ type: 'action', action: { add: 1 } });
  check('actions without a room are refused', !!(await e.error('no-room')));

  b.send({ type: 'start' });
  check('only the host can start', !!(await b.error('not-host')));
  a.send({ type: 'start' });
  await Promise.all([a, b, c, d].map((x) => x.roomWhere((r) => r.phase === 'playing')));
  check('the host starts the round for everyone', [a, b, c, d].every((x) => x.room.phase === 'playing' && x.room.turn === 0));
  e.send({ type: 'join', game: 'tiny', code: joined.code, name: 'Eve' });
  check('nobody can join after the start', !!(await e.error('started')));

  console.log('\nTurns');
  b.send({ type: 'action', action: { add: 1 } });
  check('an action out of turn is rejected', !!(await b.error('not-your-turn')));
  a.send({ type: 'action', action: { add: 2 } });
  const seen = await Promise.all([a, b, c, d].map((x) => x.roomWhere((r) => r.state.total === 2)));
  check('everyone gets the same result', seen.every((m) => m && JSON.stringify(m.room.state) === JSON.stringify(seen[0].room.state)) && seen[0].events[0].add === 2);
  check('each player is told which seat is theirs', seen.map((m) => m.room.you).join() === '0,1,2,3');

  console.log('\nReconnecting');
  await c.close();
  await a.roomWhere((r) => r.seats[2].connected === false);
  check('others see a player go away', a.room.seats[2].connected === false);
  const c2 = await open();
  c2.send({ type: 'resume', game: 'tiny', code: c.code, token: 'nope' });
  check('a wrong seat token is refused', !!(await c2.error('bad-token')));
  c2.send({ type: 'resume', game: 'tiny', code: c.code, token: c.token });
  const back = await c2.next((m) => m.type === 'joined');
  await c2.roomWhere(() => true);
  check('reopening with the seat token gets the same seat back', !!back && back.seat === 2 && c2.room.state.total === 2 && c2.room.seats[2].connected);

  console.log('\nSkipping an away player');
  b.send({ type: 'action', action: { add: 1 } }); // Ben's turn -> Cal's turn next
  await a.roomWhere((r) => r.turn === 2);
  await c2.close();
  a.send({ type: 'skip' });
  check('the host can’t skip someone who just left', !!(await a.error('cant-skip')));
  const skippable = await a.roomWhere((r) => r.canSkip, 1500);
  check('after the wait, the host is told they can skip', !!skippable);
  b.send({ type: 'skip' });
  check('only the host can skip', !!(await b.error('not-host')));
  a.send({ type: 'skip' });
  const skipped = await a.roomWhere((r) => r.turn === 3);
  check('skipping moves the turn on', !!skipped && skipped.events[0].type === 'skipped');

  console.log('\nHost handoff');
  d.send({ type: 'action', action: { add: 1 } }); // Dee -> Ann's turn
  await b.roomWhere((r) => r.turn === 0);
  await a.close();
  const handed = await b.roomWhere((r) => r.host === 1, 1500);
  check('when the host is gone, the next connected player becomes host', !!handed);

  console.log('\nEnd and rematch');
  await sleep(350); // Ann has been away past the skip wait
  b.send({ type: 'skip' });
  await b.roomWhere((r) => r.turn === 1);
  b.send({ type: 'action', action: { add: 3 } });
  const over = await b.roomWhere((r) => r.phase === 'over');
  check('the round ends when the game says so', !!over && over.room.state.total >= 6);
  d.send({ type: 'rematch' });
  check('only the host can start a rematch', !!(await d.error('not-host')));
  b.send({ type: 'rematch' });
  const again = await d.roomWhere((r) => r.phase === 'playing' && r.state.total === 0);
  check('a rematch keeps the same players and room', !!again && again.room.seats.length === 4 && again.room.code === joined.code);

  console.log('\nLeaving the lobby');
  const f = await open();
  f.send({ type: 'create', game: 'tiny', name: 'Fay' });
  await f.next((m) => m.type === 'joined');
  const g = await open();
  g.send({ type: 'join', game: 'tiny', code: f.code, name: 'Gus' });
  await g.next((m) => m.type === 'joined');
  f.send({ type: 'leave' });
  const left = await g.roomWhere((r) => r.seats.length === 1);
  check('leaving the lobby frees the seat and passes host', !!left && left.room.host === 0 && left.room.you === 0 && left.room.seats[0].name === 'Gus');

  console.log('\nExpiry');
  const expired = await g.error('expired', 4000);
  check('an idle room is deleted', !!expired && !server.rooms.rooms.has(f.code));

  console.log('\nWebSocket framing');
  const raw = await rawSocket(port);
  // A text message split across two frames, then a ping.
  raw.write(frame(0x1, '{"type":"cre', false));
  raw.write(frame(0x0, 'ate","game":"tiny","name":"Raw"}', true));
  raw.write(frame(0x9, 'hi', true));
  const got = await raw.read((buf) => buf.includes('"joined"') && buf.includes(Buffer.from([0x8a, 0x02])));
  check('fragmented messages and ping/pong work', !!got);
  raw.write(Buffer.from([0x81, 0x02, 0x68, 0x69])); // unmasked: not allowed from clients
  check('unmasked client frames close the connection', await raw.closedWith(1002));
  const big = await rawSocket(port);
  big.write(frame(0x1, 'x'.repeat(70 * 1024), true));
  check('oversized messages close the connection', await big.closedWith(1009));

  console.log('\nPlain HTTP still works');
  const res = await fetch(`http://127.0.0.1:${port}/api/games`);
  check('the portal API is unaffected', res.ok);

  for (const x of [b, d, e, f, g]) { try { x.ws.close(); } catch (err) { /* ignore */ } }
  server.closeAllConnections && server.closeAllConnections();
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });

// --- raw WebSocket helpers for framing tests

function frame(opcode, text, fin) {
  const payload = Buffer.from(text);
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  const head = len < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | len])
    : len < 65536 ? Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 126, len >> 8, len & 255])
      : Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 127, 0, 0, 0, 0]), (() => { const b = Buffer.alloc(4); b.writeUInt32BE(len); return b; })()]);
  const body = Buffer.from(payload.map((v, i) => v ^ mask[i & 3]));
  return Buffer.concat([head, mask, body]);
}

function rawSocket(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    let buf = Buffer.alloc(0);
    let watchers = [];
    s.on('data', (d) => { buf = Buffer.concat([buf, d]); watchers = watchers.filter((w) => !w()); });
    s.on('close', () => { watchers.forEach((w) => w()); });
    s.on('error', () => {});
    const api = {
      write: (b) => s.write(b),
      read: (pred) => new Promise((r) => { const t = setTimeout(() => r(null), 2000); const w = () => { if (pred(buf)) { clearTimeout(t); r(buf); return true; } return false; }; if (!w()) watchers.push(w); }),
      closedWith: (code) => new Promise((r) => {
        const t = setTimeout(() => r(false), 2000);
        const w = () => { const i = buf.indexOf(0x88); if (i >= 0 && buf.length >= i + 4) { clearTimeout(t); r(buf.readUInt16BE(i + 2) === code); return true; } return false; };
        if (!w()) watchers.push(w);
      }),
    };
    s.on('connect', () => {
      s.write(`GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      const ready = () => { const i = buf.indexOf('\r\n\r\n'); if (i >= 0) { buf = buf.subarray(i + 4); resolve(api); return true; } return false; };
      if (!ready()) watchers.push(ready);
    });
  });
}
