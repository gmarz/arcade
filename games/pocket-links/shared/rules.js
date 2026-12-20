// Pocket Links: round rules, turn order, and scoring as pure functions on a
// plain-JSON state. Local games call these directly; online rounds run the
// same file on the server through the arcade's rooms framework (game.json's
// "online" points here), so this also exports the framework's interface:
// minPlayers, maxPlayers, options, setup, turn, act, skip, isOver.
// Loads as a browser script (window.LINKS_RULES) and as a Node module.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./config.js'), require('./holes.js'), require('./physics.js'));
  else root.LINKS_RULES = factory(root.LINKS_CONFIG, root.LINKS_HOLES, root.LINKS_PHYSICS);
})(typeof window !== 'undefined' ? window : globalThis, function (C, HOLES, PH) {
  'use strict';

  const LENGTHS = [1, 3, 9];

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clone = (s) => JSON.parse(JSON.stringify(s));

  // Round length: 1, 3, or 9 holes.
  function options(raw) {
    const n = Number(raw && raw.holes);
    return { holes: LENGTHS.includes(n) ? n : 9 };
  }

  // 9 holes: all of them in order. 3 holes: one par 3, one par 4, and one
  // par 5, in course order. 1 hole: one at random.
  function pickHoles(n, rand) {
    const all = HOLES.map((h, i) => i);
    if (n === 9) return all;
    if (n === 1) return [Math.floor(rand() * HOLES.length)];
    return [3, 4, 5].map((par) => {
      const ofPar = all.filter((i) => HOLES[i].par === par);
      return ofPar[Math.floor(rand() * ofPar.length)];
    }).sort((x, y) => x - y);
  }

  const holeOf = (s) => HOLES[s.holes[s.hole]];

  function setup({ players, options: raw, seed }) {
    const opts = options(raw);
    const rand = rng(seed);
    const holes = pickHoles(opts.holes, rand);
    const s = {
      seed,
      options: opts,
      holes,
      // Same wind for everyone; online it's set on the server.
      winds: holes.map(() => ({ angle: Math.round(rand() * 360), mph: Math.round(C.wind.minMph + rand() * (C.wind.maxMph - C.wind.minMph)) })),
      players: players.map((p, i) => ({ name: String(p.name || `Player ${i + 1}`), color: C.ballColors[i % C.ballColors.length] })),
      hole: 0,
      phase: 'play',     // 'play' | 'scorecard' (between holes) | 'over'
      scores: players.map(() => []),
      balls: [],
      teed: [],
      turn: 0,
      shots: 0,
    };
    startHole(s);
    return s;
  }

  function startHole(s) {
    const h = holeOf(s);
    s.balls = s.players.map(() => ({ x: h.tee[0], y: h.tee[1], lie: 'tee', strokes: 0, done: false, result: null }));
    s.teed = s.players.map(() => false);
    s.phase = 'play';
    s.turn = 0;
  }

  // Everyone tees off in order; after that the ball farthest from the hole
  // plays (ties go to the earlier player). When everyone is in, the hole ends.
  function nextTurn(s) {
    const tee = s.teed.findIndex((t, k) => !t && !s.balls[k].done);
    if (tee >= 0) { s.turn = tee; return; }
    const h = holeOf(s);
    let best = -1;
    let far = -1;
    s.balls.forEach((b, k) => {
      if (b.done) return;
      const d = PH.distToPin(h, b.x, b.y);
      if (d > far + 1e-9) { far = d; best = k; }
    });
    if (best >= 0) { s.turn = best; return; }
    s.balls.forEach((b, k) => { s.scores[k][s.hole] = b.strokes; });
    s.turn = null;
    s.phase = s.hole + 1 >= s.holes.length ? 'over' : 'scorecard';
  }

  // "Birdie", "Bogey", and so on.
  function resultName(strokes, par) {
    if (strokes === 1) return 'Hole in one!';
    const d = strokes - par;
    const names = { '-4': 'Condor', '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double bogey', 3: 'Triple bogey' };
    return names[d] || (d > 0 ? `${d} over par` : `${-d} under par`);
  }

  const err = (error, message) => ({ ok: false, error, message });
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);

  function shot(s, seat, input) {
    if (s.phase !== 'play') return err('not-playing', 'The hole is over.');
    if (seat !== s.turn) return err('not-your-turn', 'It’s not your turn.');
    if (!input || typeof input !== 'object') return err('bad-shot', 'Bad shot.');
    const ball = s.balls[seat];
    if (!PH.clubsFor(ball.lie).includes(input.club)) return err('bad-club', ball.lie === 'green' ? 'Putt on the green.' : 'The putter is for the green.');
    if (!finite(input.aim) || !finite(input.power) || input.power < 0 || input.power > 1) return err('bad-shot', 'Bad shot.');
    if (input.accuracy !== undefined && !finite(input.accuracy)) return err('bad-shot', 'Bad shot.');

    const n = clone(s);
    const b = n.balls[seat];
    const h = holeOf(n);
    const from = [b.x, b.y];
    const res = PH.shoot(h, b, { club: input.club, aim: input.aim, power: input.power, accuracy: input.accuracy || 0 }, n.winds[n.hole]);
    b.strokes += 1;
    let penalty = 0;
    if (res.outcome === 'water' || res.outcome === 'oob') {
      // One penalty stroke; play again from where this shot was hit.
      penalty = C.penaltyStrokes;
      b.strokes += penalty;
    } else {
      b.x = res.end[0];
      b.y = res.end[1];
      b.lie = res.outcome === 'holed' ? 'green' : res.lie;
    }
    const holed = res.outcome === 'holed';
    let pickedUp = false;
    if (holed) {
      b.done = true;
      b.strokes = Math.min(b.strokes, C.pickupStrokes);
      b.result = resultName(b.strokes, h.par);
    } else if (b.strokes >= C.pickupStrokes) {
      b.strokes = C.pickupStrokes;
      b.done = true;
      b.result = 'Picked up';
      pickedUp = true;
    }
    n.teed[seat] = true;
    n.shots++;
    const event = {
      type: 'shot', seat, hole: n.hole, club: input.club, from, path: res.path, flight: res.flight,
      outcome: res.outcome, penalty, tree: res.tree, strokes: b.strokes, holed, pickedUp, result: b.result, end: [b.x, b.y], lie: b.lie,
    };
    nextTurn(n);
    event.holeOver = n.phase !== 'play';
    return { ok: true, state: n, events: [event] };
  }

  // Moves on from the scorecard to the next hole (online: the host does this).
  function next(s, ctx) {
    if (s.phase !== 'scorecard') return err('not-between-holes', 'The hole isn’t over.');
    if (ctx && ctx.host === false) return err('not-host', 'The host starts the next hole.');
    const n = clone(s);
    n.hole++;
    startHole(n);
    return { ok: true, state: n, events: [{ type: 'hole', hole: n.hole }] };
  }

  function act(s, seat, action, ctx) {
    if (!action || typeof action !== 'object') return err('bad-action', 'Bad move.');
    if (action.type === 'shot') return shot(s, seat, action);
    if (action.type === 'next') return next(s, ctx);
    return err('bad-action', 'Bad move.');
  }

  // The host skipped a player who's away: they pick up with the maximum.
  function skip(s, seat) {
    const n = clone(s);
    const b = n.balls[seat];
    b.strokes = C.pickupStrokes;
    b.done = true;
    b.result = 'Picked up';
    n.teed[seat] = true;
    nextTurn(n);
    return { state: n, events: [{ type: 'skip', seat, strokes: b.strokes, holeOver: n.phase !== 'play' }] };
  }

  const turn = (s) => (s.phase === 'play' ? s.turn : null);
  const isOver = (s) => s.phase === 'over';

  // Totals over the holes played so far, and par for those holes.
  function totals(s) {
    const played = s.scores[0] ? s.scores[0].length : 0;
    let par = 0;
    for (let i = 0; i < played; i++) par += HOLES[s.holes[i]].par;
    return s.players.map((p, k) => {
      const strokes = s.scores[k].reduce((a, v) => a + (v || 0), 0);
      return { seat: k, name: p.name, strokes, toPar: strokes - par };
    });
  }

  // Final order, lowest first; tied players share a place.
  function standings(s) {
    const t = totals(s).sort((a, b) => a.strokes - b.strokes || a.seat - b.seat);
    t.forEach((r, i) => { r.place = i > 0 && r.strokes === t[i - 1].strokes ? t[i - 1].place : i + 1; });
    return t;
  }

  return {
    minPlayers: 1,
    maxPlayers: C.maxPlayers,
    LENGTHS, rng, options, pickHoles, setup, act, skip, turn, isOver, shot, next,
    nextTurn, resultName, totals, standings, holeOf, holes: HOLES,
  };
});
