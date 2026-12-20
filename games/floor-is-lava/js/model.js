// Floor Is Lava: physics and level layouts, kept separate from drawing so
// tests/verify.js can run the exact same rules in Node.
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Small seeded random generator (mulberry32): the same seed always gives the
  // same level.
  function rng(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.range = (lo, hi) => lo + (hi - lo) * next();
    next.pick = (list) => list[Math.floor(next() * list.length)];
    return next;
  }

  // ------------------------------------------------------------------ jumps

  // How far the runner travels sideways during a full-hold jump before coming
  // back down to `dy` above the takeoff height (dy < 0: below it). 0 if the
  // jump never gets that high.
  function maxReach(cfg, speed, dy) {
    const P = cfg.physics;
    const dt = P.step;
    let h = 0;
    let vy = P.jumpVelocity;
    let x = 0;
    let hold = 0;
    for (let i = 0; i < 2000; i++) {
      let g = P.gravity;
      if (vy > 0 && hold < P.maxHoldTime) { g *= P.holdGravityScale; hold += dt; }
      vy = Math.max(vy - g * dt, -P.maxFallSpeed);
      h += vy * dt;
      x += speed * dt;
      if (vy < 0 && h <= dy) return x;
    }
    return 0;
  }

  // Highest point of a full-hold jump, above the takeoff height.
  function maxJumpHeight(cfg) {
    const P = cfg.physics;
    const dt = P.step;
    let h = 0;
    let vy = P.jumpVelocity;
    let hold = 0;
    let best = 0;
    while (vy > 0) {
      let g = P.gravity;
      if (hold < P.maxHoldTime) { g *= P.holdGravityScale; hold += dt; }
      vy -= g * dt;
      h += vy * dt;
      best = Math.max(best, h);
    }
    return best;
  }

  // How far a sinking object has dropped after the runner has stood on it for `time`.
  const sinkDrop = (sink, time) => (sink ? Math.max(0, time - sink.delay) * sink.speed : 0);

  // ---------------------------------------------------------------- levels

  // Furniture type for an object that doesn't move or sink. Only changes how
  // it looks: tall spots get bookshelves and dressers, low ones couches.
  function staticKind(r, w, top) {
    if (top < 430) return w >= 260 ? 'bookshelf' : r.pick(['bookshelf', 'dresser']);
    if (top < 495) return w >= 300 ? 'table' : r.pick(['dresser', 'armchair', 'table']);
    if (w >= 380) return 'couch';
    if (w >= 240) return r.pick(['armchair', 'couch', 'table']);
    return r.pick(['chair', 'stool', 'armchair']);
  }

  // Builds level `index` (0-based) from its seed. Gaps are sized from the jump
  // physics at the worst moment (moving objects at their farthest apart and
  // highest, sinking objects at their lowest), so a gap is never out of reach.
  function buildLevel(cfg, index) {
    const L = cfg.levels[index];
    const Wd = cfg.world;
    const r = rng(L.seed);
    const apex = maxJumpHeight(cfg);
    const platforms = [];
    const add = (p) => { p.id = platforms.length; platforms.push(p); return p; };

    add({ x: 0, w: Wd.startWidth, top: Wd.startTop, kind: 'couch', move: null, sink: null, start: true });
    const goal = Wd.startX + L.speed * L.seconds - Wd.finishInset;
    let prev = platforms[0];

    while (true) {
      const last = prev.x + prev.w >= goal;
      let move = null;
      let sink = null;
      if (!last && L.moving && r() < L.moving.chance) {
        const axis = r.pick(L.moving.axes);
        move = { axis, amp: r.range(L.moving.amp[0], L.moving.amp[1]), period: r.range(L.moving.period[0], L.moving.period[1]), phase: r() * Math.PI * 2 };
      } else if (!last && L.sinking && r() < L.sinking.chance) {
        sink = { delay: L.sinking.delay, speed: L.sinking.speed };
      }
      const w = last ? Wd.finishWidth : r.range(L.width[0], L.width[1]);

      // Next height, kept within a jump of the previous one even at the worst moment.
      const prevYAmp = prev.move && prev.move.axis === 'y' ? prev.move.amp : 0;
      const prevSink = sinkDrop(prev.sink, prev.w / L.speed);
      const prevLow = prev.top + prevYAmp + prevSink; // lowest takeoff
      const maxRise = apex * 0.62; // how much higher than the takeoff a landing spot may be
      let top = clamp(prev.top + r.range(-L.rise, L.drop), Wd.topMin, Wd.topMax);
      if (prevLow - top > maxRise) top = prevLow - maxRise;
      if (move && move.axis === 'y') {
        // Bob only as far as stays between topMin and topMax and within reach.
        move.amp = Math.max(0, Math.min(move.amp, Wd.topMax - top, top - Wd.topMin, maxRise - (prevLow - top)));
      }
      const yAmp = move && move.axis === 'y' ? move.amp : 0;
      const dy = prevLow - (top - yAmp);

      // Gap at the worst moment, then take the sliding back out of it.
      const reach = maxReach(cfg, L.speed, dy);
      const xAmp = (move && move.axis === 'x' ? move.amp : 0) + (prev.move && prev.move.axis === 'x' ? prev.move.amp : 0);
      // At their farthest apart the gap is gap + xAmp; at their closest it's
      // gap - xAmp, which must stay at least minClearance.
      const most = reach * cfg.fairness.reachMargin * 0.97;
      let worst = Math.max(r.range(L.gap[0], L.gap[1]) * reach, Wd.minClearance + 2 * xAmp);
      if (worst > most && move && move.axis === 'x') {
        // Too little room to slide that far: shrink the slide instead.
        move.amp = Math.max(0, move.amp - (worst - most) / 2);
      }
      const xAmpNow = (move && move.axis === 'x' ? move.amp : 0) + (prev.move && prev.move.axis === 'x' ? prev.move.amp : 0);
      worst = clamp(worst, Wd.minClearance + 2 * xAmpNow, most);
      const gap = worst - xAmpNow;

      const x = prev.x + prev.w + gap;
      const kind = last ? 'stairs' : sink ? 'pillows' : move ? (move.axis === 'x' ? 'ottoman' : 'spring') : staticKind(r, w, top);
      prev = add({ x, w, top: last ? clamp(top, Wd.topMin + 40, Wd.topMax) : top, kind, move, sink, finish: last });
      if (last) break;
    }

    const finish = platforms[platforms.length - 1];
    return {
      index,
      name: L.name,
      speed: L.speed,
      platforms,
      startX: Wd.startX,
      finishX: finish.x + Wd.finishInset,
    };
  }

  // ------------------------------------------------------------------ runs

  function createRun(cfg, level) {
    const start = level.platforms[0];
    return {
      t: 0,
      x: level.startX,
      y: start.top,         // feet
      vy: 0,
      ground: 0,            // index of the object stood on, or -1 in the air
      coyote: 0,
      buffer: 0,
      holding: false,
      holdTime: 0,
      wasDown: false,
      bonked: false,
      sinks: {},            // object id -> time the runner first landed on it
      cursor: 0,            // object index near the runner, to skip far ones
      state: 'run',         // 'run' | 'dead' | 'done'
    };
  }

  function cloneRun(run) {
    const c = Object.assign({}, run);
    c.sinks = Object.assign({}, run.sinks);
    return c;
  }

  // Where object `p` is at time `t` in this run. Writes into `out`.
  function place(p, t, run, out) {
    let dx = 0;
    let dy = 0;
    if (p.move) {
      const o = p.move.amp * Math.sin((t / p.move.period) * Math.PI * 2 + p.move.phase);
      if (p.move.axis === 'x') dx = o; else dy = o;
    }
    if (p.sink) {
      const at = run.sinks[p.id];
      if (at !== undefined) dy += sinkDrop(p.sink, t - at);
    }
    out.left = p.x + dx;
    out.right = p.x + dx + p.w;
    out.top = p.top + dy;
    return out;
  }

  const A = { left: 0, right: 0, top: 0 };
  const B = { left: 0, right: 0, top: 0 };

  // Advances one fixed physics step. `down` is whether the jump button is held.
  // Returns a bitmask of what happened (EVENT.*), for sounds and effects.
  const EVENT = { JUMP: 1, LAND: 2, DIE: 4, DONE: 8, BONK: 16 };

  function step(cfg, level, run, down) {
    if (run.state !== 'run') return 0;
    const P = cfg.physics;
    const PL = cfg.player;
    const dt = P.step;
    const plats = level.platforms;
    let ev = 0;

    if (down && !run.wasDown) run.buffer = P.jumpBuffer;
    run.wasDown = down;
    const t0 = run.t;
    const t1 = t0 + dt;

    // Ride the object you're standing on, then run.
    if (run.ground >= 0) {
      const p = plats[run.ground];
      place(p, t0, run, A);
      place(p, t1, run, B);
      run.x += B.left - A.left;
      run.y = B.top;
    }
    run.x += level.speed * dt;
    if (run.ground >= 0) {
      place(plats[run.ground], t1, run, B);
      if (run.x - PL.footHalfWidth > B.right) {
        run.ground = -1;
        run.vy = 0;
        run.coyote = P.coyoteTime;
      }
    }

    // Jump: on the ground, within coyote time after leaving an edge, or a
    // buffered press that arrives on landing.
    if (run.buffer > 0 && (run.ground >= 0 || run.coyote > 0)) {
      run.vy = -P.jumpVelocity;
      run.ground = -1;
      run.coyote = 0;
      run.buffer = 0;
      run.holding = true;
      run.holdTime = 0;
      ev |= EVENT.JUMP;
    }

    while (run.cursor + 1 < plats.length && plats[run.cursor + 1].x - 200 < run.x) run.cursor++;
    const lo = Math.max(0, run.cursor - 1);
    const hi = Math.min(plats.length - 1, run.cursor + 2);

    if (run.ground < 0) {
      let g = P.gravity;
      if (run.holding) {
        if (down && run.vy < 0 && run.holdTime < P.maxHoldTime) {
          g *= P.holdGravityScale;
          run.holdTime += dt;
        } else {
          run.holding = false;
        }
      }
      const prevY = run.y;
      run.vy = Math.min(run.vy + g * dt, P.maxFallSpeed);
      run.y += run.vy * dt;

      if (run.vy >= 0) {
        for (let i = lo; i <= hi; i++) {
          const p = plats[i];
          place(p, t0, run, A);
          place(p, t1, run, B);
          if (prevY <= A.top + 0.5 && run.y >= B.top && run.x + PL.footHalfWidth > B.left && run.x - PL.footHalfWidth < B.right) {
            run.y = B.top;
            run.vy = 0;
            run.ground = i;
            run.holding = false;
            if (p.sink && run.sinks[p.id] === undefined) run.sinks[p.id] = t1;
            ev |= EVENT.LAND;
            break;
          }
        }
      }
      run.coyote = Math.max(0, run.coyote - dt);
    }
    run.buffer = Math.max(0, run.buffer - dt);

    // Running into the side of taller furniture stops you, and down you go.
    for (let i = lo; i <= hi; i++) {
      if (i === run.ground) continue;
      const p = plats[i];
      place(p, t1, run, B);
      if (run.x + PL.bodyHalfWidth > B.left && run.x < B.left + 20 && run.y > B.top + 4) {
        run.x = B.left - PL.bodyHalfWidth;
        if (!run.bonked) ev |= EVENT.BONK;
        run.bonked = true;
        if (run.ground >= 0) { run.ground = -1; run.coyote = 0; }
      }
    }

    run.t = t1;
    if (run.y > cfg.view.lavaY + PL.sinkDepth) {
      run.state = 'dead';
      ev |= EVENT.DIE;
    } else if (run.x >= level.finishX) {
      run.state = 'done';
      ev |= EVENT.DONE;
    }
    return ev;
  }

  // ------------------------------------------------------------------ saves

  function defaultSave() {
    return { unlocked: 1, best: {} };
  }

  // Cleans up whatever was in localStorage, so a bad save can't break the game.
  function normalizeSave(cfg, raw) {
    const save = defaultSave();
    if (!raw || typeof raw !== 'object') return save;
    const n = Number(raw.unlocked);
    save.unlocked = Number.isFinite(n) ? clamp(Math.floor(n), 1, cfg.levels.length) : 1;
    if (raw.best && typeof raw.best === 'object') {
      for (let i = 1; i <= cfg.levels.length; i++) {
        const b = raw.best[i];
        if (!b || typeof b !== 'object') continue;
        const time = Number(b.time);
        const deaths = Number(b.deaths);
        if (Number.isFinite(time) && time > 0 && Number.isFinite(deaths) && deaths >= 0) {
          save.best[i] = { time, deaths: Math.floor(deaths) };
        }
      }
    }
    return save;
  }

  // Records a clear of level `n` (1-based). Best time and fewest deaths are
  // kept separately. Returns the new save and which records were beaten.
  function recordClear(cfg, save, n, time, deaths) {
    const next = { unlocked: save.unlocked, best: Object.assign({}, save.best) };
    const old = save.best[n];
    const newTime = !old || time < old.time;
    const newDeaths = !old || deaths < old.deaths;
    next.best[n] = { time: newTime ? time : old.time, deaths: newDeaths ? deaths : old.deaths };
    const unlockedNew = n < cfg.levels.length && next.unlocked < n + 1;
    if (unlockedNew) next.unlocked = n + 1;
    return { save: next, newTime: newTime && !!old, newDeaths: newDeaths && !!old, unlockedNew };
  }

  const api = { rng, maxReach, maxJumpHeight, sinkDrop, buildLevel, createRun, cloneRun, place, step, EVENT, defaultSave, normalizeSave, recordClear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LAVA_MODEL = api;
})(typeof window !== 'undefined' ? window : globalThis);
