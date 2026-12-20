// Online rooms for any arcade game. The server is the authority: clients
// send actions, the game's rules module decides what happens, and every
// player gets the same result.
//
// A game opts in with "online": "<path to rules module>" in its game.json.
// The rules module (plain JS that also runs in the browser) exports:
//   minPlayers, maxPlayers
//   options(raw)                         -> cleaned-up round options
//   setup({ players, options, seed })    -> game state (plain JSON)
//   turn(state)                          -> seat index whose turn it is, or null
//   act(state, seat, action, { host })   -> { ok: true, state, events } | { ok: false, error }
//   skip(state, seat)                    -> { state, events }  (the host skipped an away player)
//   isOver(state)                        -> true when the game has finished
//   view(state, seat)                    -> optional: what that seat may see (default: everything)
//
// Messages are JSON. Client -> server: create, join, resume, leave, options,
// start, action, skip, rematch. Server -> client: joined, room, error.
// Rooms live in memory only and are deleted after an hour without activity.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GAME_ID = /^[a-z0-9][a-z0-9-]*$/;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CODE_LENGTH = 4;

const DEFAULTS = {
  roomIdleMs: 60 * 60 * 1000, // delete a room after an hour without activity
  skipAfterMs: 60 * 1000,     // the host may skip a player who's been away this long on their turn
  hostGraceMs: 15 * 1000,     // a disconnected host keeps the role this long (a refresh doesn't lose it)
  sweepEveryMs: 60 * 1000,
  maxRooms: 500,
  maxNameLength: 16,
  maxMessagesPerSecond: 20,
};

function cleanName(raw, fallback, max) {
  const name = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  return name || fallback;
}

function createRooms({ gamesDir, ...overrides } = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  const rooms = new Map();
  const now = () => Date.now();

  // Loads a game's rules fresh for each new room, so editing a game's rules
  // takes effect without restarting the server.
  function loadRules(game) {
    if (typeof game !== 'string' || !GAME_ID.test(game)) return null;
    const dir = path.join(gamesDir, game);
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8')); } catch (e) { return null; }
    if (!manifest || typeof manifest.online !== 'string') return null;
    const file = path.resolve(dir, manifest.online);
    if (!file.startsWith(dir + path.sep)) return null;
    for (const key of Object.keys(require.cache)) if (key.startsWith(dir + path.sep)) delete require.cache[key];
    try {
      const rules = require(file);
      for (const fn of ['setup', 'turn', 'act', 'skip', 'isOver']) if (typeof rules[fn] !== 'function') throw new Error(`missing ${fn}()`);
      return rules;
    } catch (e) {
      console.warn(`Online rules for ${game} failed to load: ${e.message}`);
      return null;
    }
  }

  function newCode() {
    for (let tries = 0; tries < 1000; tries++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
      if (!rooms.has(code)) return code;
    }
    return null;
  }

  const send = (conn, msg) => { if (conn && conn.open) conn.send(JSON.stringify(msg)); };
  const fail = (conn, error, message) => send(conn, { type: 'error', error, message });

  function seatView(room, s, t) {
    return { name: s.name, connected: !!s.conn, awayMs: s.conn ? 0 : t - s.awaySince };
  }

  function canSkip(room, t) {
    if (room.phase !== 'playing') return false;
    const turn = room.rules.turn(room.state);
    const s = turn == null ? null : room.seats[turn];
    return !!s && !s.conn && t - s.awaySince >= cfg.skipAfterMs;
  }

  function view(room, seat, t) {
    return {
      code: room.code,
      game: room.game,
      phase: room.phase,
      host: room.host,
      you: seat,
      minPlayers: room.rules.minPlayers || 1,
      maxPlayers: room.rules.maxPlayers || 4,
      options: room.options,
      seats: room.seats.map((s) => seatView(room, s, t)),
      turn: room.state ? room.rules.turn(room.state) : null,
      canSkip: canSkip(room, t),
      skipAfterMs: cfg.skipAfterMs,
      state: room.state ? (room.rules.view ? room.rules.view(room.state, seat) : room.state) : null,
    };
  }

  function broadcast(room, events) {
    const t = now();
    room.seats.forEach((s, i) => { if (s.conn) send(s.conn, { type: 'room', room: view(room, i, t), events: events || [] }); });
  }

  function touch(room) { room.lastActive = now(); }

  // When the player whose turn it is goes away, let the host know once skipping is allowed.
  function scheduleSkipNotice(room) {
    clearTimeout(room.skipTimer);
    if (room.phase !== 'playing') return;
    const turn = room.rules.turn(room.state);
    const s = turn == null ? null : room.seats[turn];
    if (!s || s.conn) return;
    const wait = Math.max(0, cfg.skipAfterMs - (now() - s.awaySince)) + 20;
    room.skipTimer = setTimeout(() => broadcast(room), wait);
    room.skipTimer.unref();
  }

  // The next connected seat after the current host becomes host.
  function passHost(room) {
    const n = room.seats.length;
    for (let k = 1; k <= n; k++) {
      const i = (room.host + k) % n;
      if (room.seats[i].conn) { room.host = i; return true; }
    }
    return false;
  }

  function scheduleHostHandoff(room) {
    clearTimeout(room.hostTimer);
    const host = room.seats[room.host];
    if (!host || host.conn) return;
    room.hostTimer = setTimeout(() => {
      const h = room.seats[room.host];
      if (h && !h.conn && passHost(room)) broadcast(room);
    }, cfg.hostGraceMs);
    room.hostTimer.unref();
  }

  function attach(room, seatIndex, conn) {
    const s = room.seats[seatIndex];
    if (s.conn && s.conn !== conn) {
      // The same seat opened elsewhere (a second tab, or a reconnect before the old one timed out).
      const old = s.conn;
      old.room = null;
      fail(old, 'replaced', 'This seat was opened somewhere else.');
      old.close(4000);
    }
    s.conn = conn;
    conn.room = room;
    conn.seat = s;
    send(conn, { type: 'joined', code: room.code, seat: seatIndex, token: s.token });
  }

  function detach(conn) {
    const room = conn.room;
    if (!room) return;
    const s = conn.seat;
    conn.room = null;
    if (!s || s.conn !== conn) return;
    s.conn = null;
    s.awaySince = now(); // the seat stays, so reopening the link gets it back
    if (room.seats[room.host] === s) scheduleHostHandoff(room);
    scheduleSkipNotice(room);
    broadcast(room);
  }

  function removeSeat(room, s) {
    const i = room.seats.indexOf(s);
    if (i < 0) return;
    room.seats.splice(i, 1);
    if (!room.seats.length) { deleteRoom(room); return; }
    if (room.host === i) { room.host = i % room.seats.length; if (!room.seats[room.host].conn) passHost(room); } else if (room.host > i) room.host--;
    room.seats.forEach((seat, k) => { if (seat.conn) send(seat.conn, { type: 'joined', code: room.code, seat: k, token: seat.token }); });
    broadcast(room);
  }

  function deleteRoom(room, reason) {
    clearTimeout(room.skipTimer);
    clearTimeout(room.hostTimer);
    rooms.delete(room.code);
    for (const s of room.seats) {
      if (s.conn) { s.conn.room = null; if (reason) fail(s.conn, 'expired', reason); }
    }
  }

  function addSeat(room, name, conn) {
    const seat = {
      name: cleanName(name, `Player ${room.seats.length + 1}`, cfg.maxNameLength),
      token: crypto.randomBytes(16).toString('hex'),
      conn: null,
      awaySince: now(),
    };
    room.seats.push(seat);
    attach(room, room.seats.length - 1, conn);
    return seat;
  }

  function startGame(room) {
    room.state = room.rules.setup({
      players: room.seats.map((s) => ({ name: s.name })),
      options: room.options,
      seed: crypto.randomInt(2 ** 31),
    });
    room.phase = room.rules.isOver(room.state) ? 'over' : 'playing';
  }

  const handlers = {
    create(conn, msg) {
      const rules = loadRules(msg.game);
      if (!rules) return fail(conn, 'no-online', "This game doesn't have online play.");
      if (rooms.size >= cfg.maxRooms) return fail(conn, 'busy', 'Too many rooms open right now. Try again later.');
      const code = newCode();
      if (!code) return fail(conn, 'busy', 'Too many rooms open right now. Try again later.');
      if (conn.room) handlers.leave(conn);
      const room = {
        code,
        game: msg.game,
        rules,
        seats: [],
        host: 0,
        phase: 'lobby',
        options: rules.options ? rules.options(msg.options) : {},
        state: null,
        lastActive: now(),
      };
      rooms.set(code, room);
      addSeat(room, msg.name, conn);
      broadcast(room);
    },

    join(conn, msg) {
      const room = rooms.get(String(msg.code || '').toUpperCase());
      if (!room || room.game !== msg.game) return fail(conn, 'not-found', 'That room doesn’t exist. Check the link or start a new round.');
      if (room.phase !== 'lobby') return fail(conn, 'started', 'That round has already started.');
      if (room.seats.length >= (room.rules.maxPlayers || 4)) return fail(conn, 'full', 'That round is full.');
      if (conn.room) handlers.leave(conn);
      touch(room);
      addSeat(room, msg.name, conn);
      broadcast(room);
    },

    resume(conn, msg) {
      const room = rooms.get(String(msg.code || '').toUpperCase());
      if (!room || room.game !== msg.game) return fail(conn, 'not-found', 'That room doesn’t exist anymore.');
      const i = room.seats.findIndex((s) => s.token === msg.token);
      if (i < 0) return fail(conn, 'bad-token', 'Your seat in that room is gone.');
      if (conn.room && conn.room !== room) handlers.leave(conn);
      touch(room);
      attach(room, i, conn);
      if (room.host === i) clearTimeout(room.hostTimer);
      scheduleSkipNotice(room);
      broadcast(room);
    },

    leave(conn) {
      const room = conn.room;
      if (!room) return;
      const s = conn.seat;
      touch(room);
      if (room.phase === 'lobby') {
        conn.room = null;
        s.conn = null;
        removeSeat(room, s);
        return;
      }
      // Mid-game the seat (and score) stays; leaving just means going away now.
      const wasHost = room.seats[room.host] === s;
      detach(conn);
      if (wasHost && passHost(room)) broadcast(room);
    },

    options(conn, msg, room, seat) {
      if (seat !== room.host) return fail(conn, 'not-host', 'Only the host can change the round.');
      if (room.phase !== 'lobby') return fail(conn, 'started', 'The round has already started.');
      room.options = room.rules.options ? room.rules.options(msg.options) : {};
      broadcast(room);
    },

    start(conn, msg, room, seat) {
      if (seat !== room.host) return fail(conn, 'not-host', 'Only the host can start the round.');
      if (room.phase !== 'lobby') return fail(conn, 'started', 'The round has already started.');
      if (room.seats.length < (room.rules.minPlayers || 1)) return fail(conn, 'too-few', 'Not enough players yet.');
      startGame(room);
      broadcast(room, [{ type: 'start' }]);
    },

    action(conn, msg, room, seat) {
      if (room.phase !== 'playing') return fail(conn, 'not-playing', 'The round isn’t being played right now.');
      let res;
      try {
        res = room.rules.act(room.state, seat, msg.action, { host: seat === room.host });
      } catch (e) {
        console.warn(`Online ${room.game}: action failed: ${e.message}`);
        return fail(conn, 'bad-action', 'That move didn’t work.');
      }
      if (!res || !res.ok) return fail(conn, (res && res.error) || 'bad-action', (res && res.message) || 'That move isn’t allowed.');
      room.state = res.state;
      if (room.rules.isOver(room.state)) room.phase = 'over';
      scheduleSkipNotice(room);
      broadcast(room, res.events);
    },

    skip(conn, msg, room, seat) {
      if (seat !== room.host) return fail(conn, 'not-host', 'Only the host can skip a player.');
      if (!canSkip(room, now())) return fail(conn, 'cant-skip', 'That player can’t be skipped yet.');
      const res = room.rules.skip(room.state, room.rules.turn(room.state));
      room.state = res.state;
      if (room.rules.isOver(room.state)) room.phase = 'over';
      scheduleSkipNotice(room);
      broadcast(room, res.events);
    },

    rematch(conn, msg, room, seat) {
      if (seat !== room.host) return fail(conn, 'not-host', 'Only the host can start a rematch.');
      if (room.phase !== 'over') return fail(conn, 'not-over', 'The round isn’t over yet.');
      startGame(room);
      broadcast(room, [{ type: 'rematch' }]);
    },
  };

  const NEEDS_SEAT = new Set(['options', 'start', 'action', 'skip', 'rematch']);

  function handle(conn) {
    conn.room = null;
    conn.seat = null;
    let windowStart = now();
    let count = 0;
    conn.on('message', (text) => {
      const t = now();
      if (t - windowStart > 1000) { windowStart = t; count = 0; }
      if (++count > cfg.maxMessagesPerSecond) return fail(conn, 'slow-down', 'Too many messages.');
      let msg;
      try { msg = JSON.parse(text); } catch (e) { return fail(conn, 'bad-message', 'Messages must be JSON.'); }
      if (!msg || typeof msg !== 'object' || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return fail(conn, 'bad-message', 'Unknown message.');
      if (NEEDS_SEAT.has(msg.type)) {
        const room = conn.room;
        if (!room || !conn.seat) return fail(conn, 'no-room', 'Join a room first.');
        touch(room);
        return handlers[msg.type](conn, msg, room, room.seats.indexOf(conn.seat));
      }
      return handlers[msg.type](conn, msg);
    });
    conn.on('close', () => detach(conn));
  }

  const sweeper = setInterval(() => {
    const t = now();
    for (const room of [...rooms.values()]) {
      if (t - room.lastActive > cfg.roomIdleMs) deleteRoom(room, 'This room closed after an hour without play.');
    }
  }, cfg.sweepEveryMs);
  sweeper.unref();

  return {
    handle,
    rooms,
    close() {
      clearInterval(sweeper);
      for (const room of [...rooms.values()]) deleteRoom(room);
    },
  };
}

module.exports = { createRooms, DEFAULTS };
