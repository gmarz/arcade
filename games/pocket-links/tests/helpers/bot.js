// A simulated golfer for the tests: tries many clubs, aims, and powers with
// perfect accuracy using the game's own physics, and picks the shot that
// leaves the fewest expected strokes. Used by verify.js and online.js.
'use strict';

const C = require('../../shared/config.js');
const PH = require('../../shared/physics.js');

const deg = (d) => (d * Math.PI) / 180;

// Distance still to go, measured along the hole's center line (so doglegs
// aren't cut through the trees), plus a bit for being off the line.
function remaining(hole, x, y) {
  const line = PH.prepare(hole).line;
  let best = Infinity;
  let along = 0;
  let total = 0;
  const seg = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const len = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    seg.push(len);
    total += len;
  }
  let acc = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i];
    const [bx, by] = line[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const off = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (off < best) { best = off; along = acc + t * seg[i]; }
    acc += seg[i];
  }
  return Math.max(0, total - along) + best * 0.3;
}

const LIE_COST = { tee: 0, fairway: 0, green: 0, rough: 0.3, sand: 0.45 };

// Rough strokes still needed from here.
function expected(hole, ball) {
  if (ball.done) return 0;
  const d = PH.distToPin(hole, ball.x, ball.y);
  if (ball.lie === 'green') return d < 0.6 ? 1 : 1 + Math.min(1, d / 14);
  return 1 + Math.min(d, remaining(hole, ball.x, ball.y)) / 225 + 1.25 + (LIE_COST[ball.lie] || 0);
}

// The best putt: holes it if it can, otherwise leaves it closest.
function bestPutt(hole, ball) {
  const base = PH.aimAtPin(hole, ball.x, ball.y);
  const d = PH.distToPin(hole, ball.x, ball.y);
  let best = null;
  for (let a = -14; a <= 14; a += 0.5) {
    for (let p = 0.02; p <= 1.0001; p += 0.01) {
      // Skip powers that can't be near the right distance.
      const flat = PH.puttDistance(p);
      if (flat < d * 0.6 || flat > d * 1.8 + 2) continue;
      const input = { club: 'putter', aim: base + deg(a), power: p };
      const r = PH.shoot(hole, ball, input);
      const score = r.outcome === 'holed' ? -1 : (r.outcome === 'rest' ? PH.distToPin(hole, r.end[0], r.end[1]) : 99);
      if (!best || score < best.score) best = { input, score, result: r };
      if (score === -1 && Math.abs(a) <= 1) return best;
    }
  }
  return best;
}

// The best full shot with perfect accuracy, in this wind.
function bestShot(hole, ball, wind, { aims = 3, powers = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.12] } = {}) {
  if (ball.lie === 'green') return bestPutt(hole, ball);
  const toPin = PH.aimAtPin(hole, ball.x, ball.y);
  let best = null;
  for (const id of PH.clubsFor(ball.lie)) {
    if (id === 'driver' && ball.lie !== 'tee') continue;
    for (let a = -48; a <= 48; a += aims) {
      for (const p of powers) {
        const input = { club: id, aim: toPin + deg(a), power: p, accuracy: 0 };
        const r = PH.shoot(hole, ball, input, wind);
        let score;
        if (r.outcome === 'water' || r.outcome === 'oob') score = 99;
        else if (r.outcome === 'holed') score = 0;
        else score = expected(hole, { x: r.end[0], y: r.end[1], lie: r.lie });
        if (!best || score < best.score - 1e-9) best = { input, score, result: r };
      }
    }
  }
  return best;
}

// Plays a hole alone from the tee. Returns strokes (capped at the pickup).
function playHole(hole, wind, opts) {
  let ball = { x: hole.tee[0], y: hole.tee[1], lie: 'tee', done: false };
  let strokes = 0;
  const shots = [];
  while (!ball.done && strokes < C.pickupStrokes) {
    const pick = bestShot(hole, ball, wind, opts);
    const r = pick.result;
    strokes++;
    shots.push({ club: pick.input.club, lie: ball.lie, outcome: r.outcome, end: r.end.map((v) => Math.round(v)) });
    if (r.outcome === 'water' || r.outcome === 'oob') { strokes += C.penaltyStrokes; continue; }
    if (r.outcome === 'holed') { ball.done = true; break; }
    ball = { x: r.end[0], y: r.end[1], lie: r.lie, done: false };
  }
  return { strokes: Math.min(strokes, C.pickupStrokes), shots };
}

module.exports = { bestShot, bestPutt, playHole, expected, remaining };
