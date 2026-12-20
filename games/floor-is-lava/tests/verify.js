// Checks every Floor Is Lava level with the game's own physics:
//   - every gap is within jump reach at that level's speed, with moving and
//     sinking objects at their worst moment
//   - every jump has a fair window of good takeoff moments, whatever phase
//     the moving objects are in when you arrive
//   - a simulated runner with well-timed jumps reaches the finish, and a clean
//     run takes 30 to 60 seconds
// plus the jump forgiveness rules and saving. Run with:
//   node games/floor-is-lava/tests/verify.js        (add --table for per-level numbers)
'use strict';

const cfg = require('../js/config.js');
const M = require('../js/model.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}

const P = cfg.physics;
const dt = P.step;
const WAIT_STEP = 2; // takeoff moments are tried every 2 physics steps (1/60 s)
const MAX_HOLD = Math.ceil(P.maxHoldTime / dt) + 1;
const HOLDS = [1];
for (let h = 3; h <= MAX_HOLD; h += 3) HOLDS.push(h);
if (HOLDS[HOLDS.length - 1] !== MAX_HOLD) HOLDS.push(MAX_HOLD);

// From a grounded run, jump now holding for `hold` steps. Returns the run once
// it lands on object `target` or later, or null if it dies or falls short.
function attempt(level, base, hold, target) {
  const r = M.cloneRun(base);
  for (let s = 0; s < 900; s++) {
    const ev = M.step(cfg, level, r, s < hold);
    if (r.state === 'dead') return null;
    if (r.state === 'done') return r;
    if (ev & M.EVENT.LAND) return r.ground >= target ? r : null;
  }
  return null;
}

// Tries every takeoff moment while standing on object i (no coyote time, so
// the forgiveness rules are never needed) and every hold length. For each hold,
// finds the longest run of consecutive good takeoff moments.
function scan(level, start, i) {
  const base = M.cloneRun(start);
  const ok = HOLDS.map(() => []);
  for (let w = 0; w < 2000; w += WAIT_STEP) {
    if (base.ground !== i || base.state !== 'run') break;
    HOLDS.forEach((h, k) => { ok[k].push(!!attempt(level, base, h, i + 1)); });
    for (let s = 0; s < WAIT_STEP; s++) M.step(cfg, level, base, false);
  }
  let best = { len: 0, wait: 0, hold: 0 };
  HOLDS.forEach((h, k) => {
    let runLen = 0;
    ok[k].forEach((good, j) => {
      runLen = good ? runLen + 1 : 0;
      if (runLen > best.len) best = { len: runLen, wait: (j - Math.floor((runLen - 1) / 2)) * WAIT_STEP, hold: h };
    });
  });
  return { windowMs: best.len * WAIT_STEP * dt * 1000, wait: best.wait, hold: best.hold };
}

// A run standing at the very start of object i at time t: the least runway.
function standingOn(level, i, t) {
  const r = M.createRun(cfg, level);
  const p = level.platforms[i];
  r.t = t;
  r.ground = i;
  r.cursor = i;
  if (p.sink) r.sinks[p.id] = t;
  const at = M.place(p, t, r, {});
  r.x = at.left + cfg.player.footHalfWidth + 1;
  r.y = at.top;
  return r;
}

const xAmp = (p) => (p.move && p.move.axis === 'x' ? p.move.amp : 0);
const yAmp = (p) => (p.move && p.move.axis === 'y' ? p.move.amp : 0);

const table = [];
const t0 = Date.now();
console.log('\nLevels');
cfg.levels.forEach((L, li) => {
  const n = li + 1;
  const level = M.buildLevel(cfg, li);
  const plats = level.platforms;
  const tag = `level ${n} (${L.name})`;

  // 1. Every gap within reach at the worst moment.
  let worstShare = 0;
  for (let i = 0; i + 1 < plats.length; i++) {
    const a = plats[i];
    const b = plats[i + 1];
    const gap = b.x - (a.x + a.w) + xAmp(a) + xAmp(b);
    const takeoffLow = a.top + yAmp(a) + M.sinkDrop(a.sink, a.w / L.speed);
    const reach = M.maxReach(cfg, L.speed, takeoffLow - (b.top - yAmp(b)));
    const share = reach > 0 ? gap / reach : Infinity;
    worstShare = Math.max(worstShare, share);
    if (share > cfg.fairness.reachMargin) check(`${tag}: gap after object ${i} is within reach`, false, `gap ${gap.toFixed(0)}px at worst, reach ${reach.toFixed(0)}px`);
    const closest = b.x - (a.x + a.w) - xAmp(a) - xAmp(b);
    if (closest < cfg.world.minClearance - 0.5) check(`${tag}: objects ${i} and ${i + 1} never touch`, false, `${closest.toFixed(0)}px apart at closest`);
  }

  // 2. A fair jump window from every object, at every phase of the moving ones.
  let minWindow = Infinity;
  const windows = [];
  for (let i = 0; i + 1 < plats.length; i++) {
    const a = plats[i];
    const b = plats[i + 1];
    const arrive = Math.max(0, (a.x - level.startX) / L.speed);
    const period = Math.max(a.move ? a.move.period : 0, b.move ? b.move.period : 0);
    const samples = period ? 8 : 1;
    let worst = Infinity;
    for (let k = 0; k < samples; k++) {
      const res = scan(level, standingOn(level, i, arrive + (k * period) / samples), i);
      worst = Math.min(worst, res.windowMs);
    }
    windows.push(worst);
    minWindow = Math.min(minWindow, worst);
    if (worst < cfg.fairness.minWindowMs) check(`${tag}: jump from object ${i} (${a.kind}) has a fair window`, false, `${worst.toFixed(0)}ms at its worst phase, need ${cfg.fairness.minWindowMs}ms`);
  }
  if (n === 1) check(`${tag}: easy enough for a first-timer`, minWindow >= cfg.fairness.firstLevelWindowMs, `tightest jump window ${minWindow.toFixed(0)}ms, need ${cfg.fairness.firstLevelWindowMs}ms`);

  // 3. A full run with well-timed jumps reaches the finish.
  let run = M.createRun(cfg, level);
  let stuck = null;
  let jumps = 0;
  while (run.state === 'run') {
    const i = run.ground;
    if (i < 0) { stuck = 'in the air'; break; }
    if (plats[i].finish) {
      while (run.state === 'run') M.step(cfg, level, run, false);
      break;
    }
    const res = scan(level, run, i);
    if (!res.windowMs) { stuck = `no jump works from object ${i} (${plats[i].kind})`; break; }
    for (let s = 0; s < res.wait; s++) M.step(cfg, level, run, false);
    const next = attempt(level, run, res.hold, i + 1);
    if (!next) { stuck = `the chosen jump from object ${i} failed`; break; }
    run = next;
    jumps++;
  }
  const cleared = !stuck && run.state === 'done';
  check(`${tag}: a well-timed run reaches the finish`, cleared, stuck || `ended ${run.state}`);
  if (cleared) {
    const [lo, hi] = cfg.fairness.seconds;
    check(`${tag}: a clean run takes ${lo}-${hi}s`, run.t >= lo && run.t <= hi, `${run.t.toFixed(1)}s`);
  }

  // 4. Enough screen ahead to see what's coming.
  const ahead = (cfg.view.width * (1 - cfg.view.playerScreenX)) / L.speed;
  check(`${tag}: ${ahead.toFixed(1)}s of running visible ahead`, ahead >= cfg.fairness.minSecondsAhead);

  table.push({
    n, name: L.name, speed: L.speed, objects: plats.length, jumps,
    time: cleared ? run.t : NaN, worstGap: worstShare,
    tightest: minWindow, average: windows.reduce((x, y) => x + y, 0) / windows.length,
    moving: plats.filter((p) => p.move).length, sinking: plats.filter((p) => p.sink).length,
  });
});

// Harder as you go: within each group of three levels, jump windows get
// shorter on average, and
// level 15 is the tightest of all.
for (let g = 0; g < table.length; g += 3) {
  for (let k = g + 1; k < Math.min(g + 3, table.length); k++) {
    check(`level ${table[k].n} is harder than level ${table[k - 1].n}`, table[k].average < table[k - 1].average,
      `average jump window ${table[k].average.toFixed(0)}ms vs ${table[k - 1].average.toFixed(0)}ms`);
  }
}
const last = table[table.length - 1];
check('the last level is the hardest', table.every((r) => r === last || last.average <= r.average), `average ${last.average.toFixed(0)}ms`);
check('the last level is the longest', table.every((r) => r === last || last.time >= r.time));

if (process.argv.includes('--table') || failed) {
  console.log('\n  lvl  name                   speed  objs  moving sinking  time   worst gap  tightest  avg window');
  for (const r of table) {
    console.log(`  ${String(r.n).padStart(3)}  ${r.name.padEnd(22)} ${String(r.speed).padStart(5)}  ${String(r.objects).padStart(4)}  ${String(r.moving).padStart(6)} ${String(r.sinking).padStart(7)}  ${r.time.toFixed(1).padStart(5)}s  ${(r.worstGap * 100).toFixed(0).padStart(7)}%  ${r.tightest.toFixed(0).padStart(6)}ms  ${r.average.toFixed(0).padStart(6)}ms`);
  }
}
console.log(`  ${cfg.levels.length} levels checked in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ------------------------------------------------------------- forgiveness

console.log('\nJump rules');
{
  // A flat test course: one object, then lava.
  const level = { speed: 300, startX: 100, finishX: 1e9, platforms: [{ id: 0, x: 0, w: 400, top: 500, move: null, sink: null }, { id: 1, x: 2000, w: 400, top: 500, move: null, sink: null }] };
  const runTo = (r, pred, down = () => false) => { for (let s = 0; s < 2000 && r.state === 'run' && !pred(r); s++) M.step(cfg, level, r, down(r)); return r; };

  // Coyote time: just after running off the edge, a press still jumps.
  let r = runTo(M.createRun(cfg, level), (x) => x.ground < 0);
  for (let s = 0; s < 4; s++) M.step(cfg, level, r, false);
  let ev = M.step(cfg, level, r, true);
  check('a press just after running off an edge still jumps', !!(ev & M.EVENT.JUMP));

  // ...but not once coyote time is over.
  r = runTo(M.createRun(cfg, level), (x) => x.ground < 0);
  for (let s = 0; s < Math.ceil(P.coyoteTime / dt) + 2; s++) M.step(cfg, level, r, false);
  ev = M.step(cfg, level, r, true);
  check('a late press after coyote time does nothing', !(ev & M.EVENT.JUMP));

  // No double jump: a second press in the air does nothing.
  r = M.createRun(cfg, level);
  M.step(cfg, level, r, true);
  for (let s = 0; s < 20; s++) M.step(cfg, level, r, false);
  ev = M.step(cfg, level, r, true);
  check('no double jump', !(ev & M.EVENT.JUMP) && r.ground < 0);

  // Jump buffer: pressed just before landing, the jump fires on landing.
  r = M.createRun(cfg, level);
  M.step(cfg, level, r, true);
  runTo(r, (x) => x.vy > 0 && x.y > 500 - x.vy * dt * 6, () => false);
  let jumped = false;
  let landed = false;
  for (let s = 0; s < 30 && r.state === 'run'; s++) {
    const e = M.step(cfg, level, r, s < 2);
    if (e & M.EVENT.LAND) landed = true;
    if (landed && (e & M.EVENT.JUMP)) jumped = true;
  }
  check('a press just before landing jumps on landing', jumped);

  // Holding jumps higher and farther than tapping.
  const peak = (hold) => {
    const q = M.createRun(cfg, level);
    let top = q.y;
    for (let s = 0; s < 200; s++) { M.step(cfg, level, q, s < hold); top = Math.min(top, q.y); }
    return 500 - top;
  };
  const tap = peak(1);
  const full = peak(MAX_HOLD);
  check(`holding jumps higher than tapping (${tap.toFixed(0)}px vs ${full.toFixed(0)}px)`, full > tap * 1.5);

  // Running into the side of a taller object stops you and drops you in.
  const wall = { speed: 300, startX: 100, finishX: 1e9, platforms: [{ id: 0, x: 0, w: 300, top: 500, move: null, sink: null }, { id: 1, x: 360, w: 300, top: 380, move: null, sink: null }] };
  r = M.createRun(cfg, wall);
  let bonk = 0;
  for (let s = 0; s < 600 && r.state === 'run'; s++) bonk |= M.step(cfg, wall, r, false) & M.EVENT.BONK;
  check('running into taller furniture drops you in the lava', !!bonk && r.state === 'dead');

  // Same level, same layout.
  check('a level is the same every time', JSON.stringify(M.buildLevel(cfg, 6)) === JSON.stringify(M.buildLevel(cfg, 6)));
}

// ------------------------------------------------------------------ saves

console.log('\nSaves');
{
  check('garbage saves start fresh', JSON.stringify(M.normalizeSave(cfg, 'nope')) === JSON.stringify(M.defaultSave()));
  const s = M.normalizeSave(cfg, { unlocked: 99, best: { 1: { time: 40, deaths: 2 }, 2: { time: -1, deaths: 0 }, 3: 'x' } });
  check('saves are cleaned up', s.unlocked === cfg.levels.length && s.best[1].time === 40 && !s.best[2] && !s.best[3]);
  let r = M.recordClear(cfg, M.defaultSave(), 1, 50, 3);
  check('clearing a level unlocks the next', r.save.unlocked === 2 && r.unlockedNew);
  r = M.recordClear(cfg, r.save, 1, 60, 1);
  check('best time and fewest deaths are kept separately', r.save.best[1].time === 50 && r.save.best[1].deaths === 1 && !r.newTime && r.newDeaths);
  r = M.recordClear(cfg, r.save, 1, 45, 5);
  check('a faster clear beats the best time', r.save.best[1].time === 45 && r.save.best[1].deaths === 1 && r.newTime);
  check('replaying an old level keeps later levels unlocked', M.recordClear(cfg, { unlocked: 5, best: {} }, 2, 30, 0).save.unlocked === 5);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
