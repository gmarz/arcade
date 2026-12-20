// Online play for arcade games, in the browser. Talks to the arcade server's
// /ws (see server/rooms.js): creates and joins rooms, sends actions, and
// reconnects to your seat after a refresh or a dropped connection. Load it
// with a plain <script> tag; it defines window.ArcadeOnline.
(function (root) {
  'use strict';

  const script = document.currentScript;
  // The arcade root, worked out from where this file was loaded, so it also
  // works when the arcade is served from a subfolder.
  const base = script && script.src ? new URL('../', script.src) : new URL('/', location.href);
  const TOKEN_PREFIX = 'arcade.online.';

  function socketUrl() {
    const u = new URL('ws', base);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return u.href;
  }

  const NO_SERVER = 'Online play needs the arcade server, and this copy doesn’t have one. Local play works.';

  // Why online play can't work here, without trying (null if it might).
  function unavailableReason() {
    if (location.protocol === 'file:') return 'Online play needs the arcade server; this copy was opened from a file.';
    if (!('WebSocket' in root)) return 'This browser can’t play online.';
    return null;
  }

  // Checks that an arcade server answers. Resolves { ok, reason }.
  function check(timeoutMs = 4000) {
    const reason = unavailableReason();
    if (reason) return Promise.resolve({ ok: false, reason });
    return new Promise((resolve) => {
      let done = false;
      let sock;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { sock.close(); } catch (e) { /* ignore */ }
        resolve(ok ? { ok: true, reason: null } : { ok: false, reason: NO_SERVER });
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      try {
        sock = new WebSocket(socketUrl());
        sock.onopen = () => finish(true);
        sock.onerror = () => finish(false);
        sock.onclose = () => finish(false);
      } catch (e) {
        finish(false);
      }
    });
  }

  // The room code in this page's link (?room=ABCD), or null.
  function roomFromUrl() {
    const code = new URLSearchParams(location.search).get('room');
    return code && /^[A-Za-z0-9]{3,8}$/.test(code) ? code.toUpperCase() : null;
  }

  // The link to share for a room: this page with ?room=CODE.
  function linkFor(code) {
    const u = new URL(location.href);
    u.search = `?room=${encodeURIComponent(code)}`;
    u.hash = '';
    return u.href;
  }

  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
    remove(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  // Opens a connection for `game`. Handlers (all optional):
  //   onJoined({ code, seat })    you have a seat in a room
  //   onRoom(room, events)        the room changed; `room.state` is the game state
  //   onError({ error, message }) the server refused something
  //   onStatus(status)            'connecting' | 'open' | 'reconnecting' | 'closed'
  function connect(game, handlers = {}) {
    let sock = null;
    let stopped = false;
    let retry = 0;
    let retryTimer = null;
    let queue = [];
    let code = null;
    let seat = null;
    const tokenKey = (c) => `${TOKEN_PREFIX}${game}.${c}`;
    const call = (name, ...args) => { if (handlers[name]) handlers[name](...args); };

    function open() {
      call('onStatus', retry ? 'reconnecting' : 'connecting');
      sock = new WebSocket(socketUrl());
      sock.onopen = () => {
        retry = 0;
        call('onStatus', 'open');
        // Back into your seat after a dropped connection.
        const token = code && storage.get(tokenKey(code));
        if (token) sock.send(JSON.stringify({ type: 'resume', game, code, token }));
        const pending = queue;
        queue = [];
        for (const m of pending) sock.send(m);
      };
      sock.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch (err) { return; }
        if (msg.type === 'joined') {
          code = msg.code;
          seat = msg.seat;
          storage.set(tokenKey(code), msg.token);
          call('onJoined', { code, seat });
        } else if (msg.type === 'room') {
          call('onRoom', msg.room, msg.events || []);
        } else if (msg.type === 'error') {
          if (msg.error === 'bad-token' || msg.error === 'expired' || (msg.error === 'not-found' && code)) {
            if (code) storage.remove(tokenKey(code));
            code = null;
            seat = null;
          }
          if (msg.error === 'replaced') stopped = true; // another tab took this seat; don't fight it
          call('onError', msg);
        }
      };
      sock.onclose = () => {
        sock = null;
        if (stopped) { call('onStatus', 'closed'); return; }
        call('onStatus', 'reconnecting');
        const wait = Math.min(8000, 500 * 2 ** retry++);
        retryTimer = setTimeout(open, wait);
      };
      sock.onerror = () => { /* onclose follows */ };
    }

    function send(msg) {
      const text = JSON.stringify(msg);
      if (sock && sock.readyState === 1) sock.send(text);
      else queue.push(text);
    }

    open();
    return {
      get code() { return code; },
      get seat() { return seat; },
      // True if this browser holds a seat in that room (so `resume` will work).
      hasSeat: (c) => !!storage.get(tokenKey(String(c).toUpperCase())),
      create: (name, options) => send({ type: 'create', game, name, options }),
      join: (c, name) => send({ type: 'join', game, code: String(c).toUpperCase(), name }),
      resume(c) {
        c = String(c).toUpperCase();
        const token = storage.get(tokenKey(c));
        if (!token) return false;
        code = c;
        send({ type: 'resume', game, code: c, token });
        return true;
      },
      leave() {
        send({ type: 'leave' });
        if (code) storage.remove(tokenKey(code));
        code = null;
        seat = null;
      },
      options: (options) => send({ type: 'options', options }),
      start: () => send({ type: 'start' }),
      act: (action) => send({ type: 'action', action }),
      skip: () => send({ type: 'skip' }),
      rematch: () => send({ type: 'rematch' }),
      close() {
        stopped = true;
        clearTimeout(retryTimer);
        if (sock) sock.close();
      },
    };
  }

  root.ArcadeOnline = { connect, check, unavailableReason, roomFromUrl, linkFor, socketUrl };
})(typeof window !== 'undefined' ? window : globalThis);
