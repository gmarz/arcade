// Checks the hitting model and round rules. Run with: node tests/verify.js
'use strict';

const CONFIG = require('../js/config.js');
const M = require('../js/model.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log(`  ok    ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`);
  }
}
function section(title) { console.log(`\n${title}`); }

const PITCHES_PER_PITCHER = 2000;
const zone = CONFIG.pitch.zone;
const margin = CONFIG.hit.sweetSpotMarginFt;

// Swings the way the game does: the swing lands `timingErr` seconds off the
// plate crossing, with the sweet spot offset from the ball by (offX, offZ).
function swingAt(pitch, timingErr, offX, offZ) {
  const crossAt = 10 + pitch.flightTime;
  const pressAt = crossAt + timingErr + CONFIG.hit.latencyCompSec;
  const sweet = { x: pitch.target.x - offX, z: pitch.target.z - offZ };
  const swingTime = pressAt - CONFIG.hit.latencyCompSec;
  return M.evaluateSwing(CONFIG, swingTime - crossAt, pitch.target.x - sweet.x, pitch.target.z - sweet.z);
}

// Every pitcher across every roster, each tagged with its roster.
const ALL_PITCHERS = CONFIG.rosters.flatMap((r) => r.pitchers.map((p) => ({ ...p, roster: r.id })));
const current = CONFIG.rosters.find((r) => r.id === 'current');
const hof = CONFIG.rosters.find((r) => r.id === 'hof');

// ------------------------------------------------------------------ config
section('Config sanity');
check('two rosters: Current MLB and Hall of Fame', CONFIG.rosters.length === 2 && !!current && !!hof);
check('pitcher ids are unique across rosters (best scores are keyed by id)',
  new Set(ALL_PITCHERS.map((p) => p.id)).size === ALL_PITCHERS.length);
for (const p of ALL_PITCHERS) {
  const bad = p.arsenal.filter((a) => !CONFIG.pitchTypes[a.type]);
  check(`${p.name}: arsenal uses known pitch types`, bad.length === 0, bad.map((a) => a.type).join(', '));
}
for (const r of CONFIG.rosters) {
  check(`${r.name}: 8 pitchers with targets 10,10,9,9,8,8,7,6`,
    r.pitchers.map((p) => p.target).join(',') === '10,10,9,9,8,8,7,6');
  check(`${r.name}: reaction time drops level by level`,
    r.pitchers.every((p, i, a) => i === 0 || p.tempo < a[i - 1].tempo));
}
check('Hall of Fame is ranked: #8 first, the greatest (#1) is the final boss',
  hof.pitchers.map((p) => p.rank).join(',') === '8,7,6,5,4,3,2,1');
{
  const gap = (p) => {
    const ff = p.arsenal.find((a) => a.type === 'fourseam' || a.type === 'sinker');
    const ch = p.arsenal.find((a) => a.type === 'changeup');
    return ff && ch ? ff.mph - ch.mph : 0;
  };
  const skubal = current.pitchers[current.pitchers.length - 1];
  const others = current.pitchers.slice(0, -1).map(gap);
  check('Skubal has the biggest fastball/changeup speed gap',
    others.every((g) => gap(skubal) > g), `Skubal ${gap(skubal)} vs others ${others.join(',')}`);
}

// ----------------------------------------------------------- hitting model
section('Perfect swing is a home run against every pitcher');
for (const p of ALL_PITCHERS) {
  const rng = M.makeRng(1234 + p.id.length);
  let hrs = 0;
  let minDist = Infinity;
  let reachable = true;
  let pathOk = true;
  for (let i = 0; i < PITCHES_PER_PITCHER; i++) {
    const pitch = M.generatePitch(CONFIG, p, rng);
    const end = M.ballPosition(pitch, 1);
    if (Math.abs(end.x - pitch.target.x) > 1e-9 || Math.abs(end.z - pitch.target.z) > 1e-9 || Math.abs(end.d) > 1e-9) pathOk = false;
    if (Math.abs(pitch.target.x) > zone.halfWidthFt + margin
      || pitch.target.z < zone.bottomFt - margin || pitch.target.z > zone.topFt + margin) reachable = false;
    const r = swingAt(pitch, 0, 0, 0);
    if (r.homeRun) hrs++;
    minDist = Math.min(minDist, r.distance);
  }
  check(`${p.name}: ${hrs}/${PITCHES_PER_PITCHER} perfect swings are home runs (shortest ${minDist} ft)`, hrs === PITCHES_PER_PITCHER);
  check(`${p.name}: every pitch ends in or near the zone, within reach of the sweet spot`, reachable);
  check(`${p.name}: drawn pitch path ends exactly at the scored location`, pathOk);
}

section('Near-perfect swings are still home runs (it should feel fair)');
for (const [t, x, z] of [[0.02, 0, 0], [-0.02, 0, 0], [0, 0, 0.5 / 12], [0, 0, -0.5 / 12], [0, 2 / 12, 0], [0.015, 1 / 12, 0.4 / 12]]) {
  const r = M.evaluateSwing(CONFIG, t, x, z);
  check(`timing ${t * 1000} ms, off by ${(x * 12).toFixed(1)}" across and ${(z * 12).toFixed(1)}" up: ${r.distance} ft`, r.homeRun);
}

section('Badly mistimed swings are not home runs');
for (const p of ALL_PITCHERS) {
  const rng = M.makeRng(99);
  let anyHr = false;
  for (let i = 0; i < 300; i++) {
    const pitch = M.generatePitch(CONFIG, p, rng);
    for (const err of [-0.25, -0.15, -0.09, 0.09, 0.15, 0.25]) {
      if (swingAt(pitch, err, 0, 0).homeRun) anyHr = true;
    }
  }
  check(`${p.name}: swings 90+ ms early or late never leave the park`, !anyHr);
}
{
  const early = M.evaluateSwing(CONFIG, -0.2, 0, 0);
  const late = M.evaluateSwing(CONFIG, 0.2, 0, 0);
  check('200 ms early is a whiff', early.outcome === 'miss' && M.describeResult(CONFIG, early).text.includes('early'));
  check('200 ms late is a whiff', late.outcome === 'miss' && M.describeResult(CONFIG, late).text.includes('late'));
  const foulE = M.evaluateSwing(CONFIG, -0.09, 0, 0);
  const foulL = M.evaluateSwing(CONFIG, 0.09, 0, 0);
  check('90 ms early is a foul pulled to the left side', foulE.outcome === 'foul' && foulE.sprayDeg < -45);
  check('90 ms late is a foul pushed to the right side', foulL.outcome === 'foul' && foulL.sprayDeg > 45);
  const slightlyEarly = M.evaluateSwing(CONFIG, -0.03, 0, 0);
  const slightlyLate = M.evaluateSwing(CONFIG, 0.03, 0, 0);
  check('A little early pulls the ball (left field)', slightlyEarly.fair && slightlyEarly.sprayDeg < 0);
  check('A little late goes the other way (right field)', slightlyLate.fair && slightlyLate.sprayDeg > 0);
  const under = M.evaluateSwing(CONFIG, 0, 0, 0.25);
  const over = M.evaluateSwing(CONFIG, 0, 0, -0.25);
  check(`Bat under the ball is a pop-up (${Math.round(under.launchDeg)}°)`, under.contactType === 'popup' && !under.homeRun);
  check(`Bat on top of the ball is a grounder (${Math.round(over.launchDeg)}°)`, over.contactType === 'grounder' && !over.homeRun);
  const a = M.evaluateSwing(CONFIG, 0.031, 0.05, -0.02);
  const b = M.evaluateSwing(CONFIG, 0.031, 0.05, -0.02);
  check('The hitting model is deterministic', JSON.stringify(a) === JSON.stringify(b));
}

section('Park');
check('Fence is 330 ft down the lines', Math.round(M.fenceDistance(CONFIG, 45)) === 330 && Math.round(M.fenceDistance(CONFIG, -45)) === 330);
check('Fence is 400 ft to center', Math.round(M.fenceDistance(CONFIG, 0)) === 400);

// ------------------------------------------------------------------ rounds
section('Round ends at 25 pitches');
{
  const r = M.createRound(CONFIG);
  let t = 5;
  let thrown = 0;
  while (M.canPitch(r, t)) {
    M.startPitch(r, t);
    thrown++;
    M.resolvePitch(r, t + 1, M.takenPitch());
    t += 2; // 25 pitches take 50 s, well under the clock
  }
  check('exactly 25 pitches are thrown', thrown === 25 && r.pitchesThrown === 25);
  check('round is over after the 25th pitch resolves', r.over === true);
  check('time was still left on the clock', M.timeRemaining(r, t) > 0);
  check('a 26th pitch is refused', M.startPitch(r, t) === false && r.pitchesThrown === 25);
}
{
  const r = M.createRound(CONFIG);
  for (let i = 0; i < 24; i++) { M.startPitch(r, i); M.resolvePitch(r, i + 0.5, M.takenPitch()); }
  M.startPitch(r, 30);
  check('round is not over while the 25th pitch is still in play', M.updateRound(r, 31) === false);
  M.resolvePitch(r, 32, { homeRun: true, fair: true, distance: 420 });
  check('a home run on the 25th pitch counts', r.over && r.homeRuns === 1);
}

section('Round ends at 2:00');
{
  const r = M.createRound(CONFIG);
  check('clock shows 2:00 before the first pitch', M.timeRemaining(r, 1000) === 120);
  const start = 50;
  check('first pitch starts the clock', M.startPitch(r, start) && r.clockStart === start);
  M.resolvePitch(r, start + 2, M.takenPitch());
  // Slow pitches every 10 s: the clock should end the round before 25 pitches.
  let t = start + 10;
  while (M.canPitch(r, t)) {
    M.startPitch(r, t);
    M.resolvePitch(r, t + 2, M.takenPitch());
    t += 10;
  }
  check(`clock ran out before 25 pitches (${r.pitchesThrown} thrown)`, r.pitchesThrown < 25 && r.pitchesThrown === 12);
  check('round is not over at 1:59 with nothing in play', M.updateRound(r, start + 119) === false);
  check('round is over at 2:00 (game checks every frame)', M.updateRound(r, start + 120) && r.over && M.timeRemaining(r, start + 120) === 0);
}
{
  const r = M.createRound(CONFIG);
  M.startPitch(r, 0);
  M.resolvePitch(r, 1, M.takenPitch());
  check('a pitch can start at 1:59.9', M.startPitch(r, 119.9));
  check('round is not over while that ball is in flight at 0:00', M.updateRound(r, 121) === false && !r.over);
  M.resolvePitch(r, 123, { homeRun: true, fair: true, distance: 401 });
  check('the ball in flight at 0:00 still counts as a home run', r.homeRuns === 1 && r.longestHR === 401);
  check('round is over once that ball lands', r.over);
  const r2 = M.createRound(CONFIG);
  M.startPitch(r2, 0);
  M.resolvePitch(r2, 1, M.takenPitch());
  check('no new pitch at exactly 2:00', M.startPitch(r2, 120) === false && M.updateRound(r2, 120) === true);
}

section('Progress');
{
  let save = M.defaultSave(CONFIG);
  const mk = (hr, longest) => ({ homeRuns: hr, longestHR: longest });
  let res = M.applyRoundToSave(CONFIG, save, 'current', 0, mk(9, 410));
  check('missing the target does not unlock level 2', !res.passed && res.save.unlocked.current === 1 && res.save.best.webb === 9);
  res = M.applyRoundToSave(CONFIG, res.save, 'current', 0, mk(10, 405));
  check('hitting the target unlocks level 2', res.passed && res.unlockedNew && res.save.unlocked.current === 2);
  check('unlocking a Current MLB level leaves the Hall of Fame ladder alone', res.save.unlocked.hof === 1);
  check('best score and longest HR are kept per pitcher', res.save.best.webb === 10 && res.save.longest.webb === 410);
  res = M.applyRoundToSave(CONFIG, { ...res.save, unlocked: { ...res.save.unlocked, current: 8 } }, 'current', 7, mk(6, 440));
  check('6 against Skubal wins Current MLB only', res.wonGame && res.save.champion.current && !res.save.champion.hof);
  res = M.applyRoundToSave(CONFIG, res.save, 'hof', 0, mk(10, 420));
  check('Hall of Fame has its own ladder', res.save.unlocked.hof === 2 && res.save.best.koufax === 10);
  res = M.applyRoundToSave(CONFIG, { ...res.save, unlocked: { ...res.save.unlocked, hof: 8 } }, 'hof', 7, mk(6, 450));
  check('6 against Walter Johnson wins the Hall of Fame', res.wonGame && res.save.champion.hof);
}

section('Saved progress from before rosters is kept');
{
  const old = { unlocked: 3, best: { webb: 12, sale: 10, yamamoto: 4 }, longest: { webb: 447 }, champion: false };
  const s = M.normalizeSave(CONFIG, old);
  check('old unlocks become Current MLB unlocks', s.unlocked.current === 3 && s.unlocked.hof === 1);
  check('old best scores and longest HRs are kept', s.best.webb === 12 && s.best.yamamoto === 4 && s.longest.webb === 447);
  check('old champion flag maps to Current MLB', M.normalizeSave(CONFIG, { ...old, unlocked: 8, champion: true }).champion.current === true);
  check('a new-format save round-trips unchanged', JSON.stringify(M.normalizeSave(CONFIG, JSON.parse(JSON.stringify(s)))) === JSON.stringify(s));
  check('garbage or missing saves fall back to a fresh start', M.normalizeSave(CONFIG, null).unlocked.current === 1 && M.normalizeSave(CONFIG, 'x').unlocked.hof === 1);
  check('unlocks are clamped to the ladder', M.normalizeSave(CONFIG, { unlocked: 99 }).unlocked.current === 8 && M.normalizeSave(CONFIG, { unlocked: { hof: -3 } }).unlocked.hof === 1);
}

section('Difficulty (simulated batter, see tests/difficulty.js)');
{
  const { difficultyTable } = require('./difficulty.js');
  const table = difficultyTable(CONFIG, 8000, 7);
  const fmt = (rows, k) => rows.map((r) => r[k].toFixed(1)).join(' > ');
  for (const r of CONFIG.rosters) {
    const rows = table[r.id];
    for (const k of ['beginner', 'average', 'good']) {
      check(`${r.name}: each level is harder than the last (${k}: ${fmt(rows, k)})`,
        rows.every((row, i) => i === 0 || row[k] < rows[i - 1][k]));
    }
    const boss = rows[rows.length - 1];
    check(`${r.name}: a good player can beat the final boss (${boss.good.toFixed(1)} vs target ${boss.target})`, boss.good >= boss.target);
    check(`${r.name}: an average player usually can't (${boss.average.toFixed(1)} vs target ${boss.target})`, boss.average < boss.target);
  }
  const cur = table.current, hofRows = table.hof;
  check('a beginner beats level 1 (Logan Webb) on average', cur[0].beginner >= cur[0].target);
  check('every Hall of Fame level is harder than the same Current MLB level',
    hofRows.every((row, i) => row.average < cur[i].average && row.good < cur[i].good),
    hofRows.map((row, i) => `L${i + 1} ${row.average.toFixed(1)} vs ${cur[i].average.toFixed(1)}`).join(', '));
}
{
  let inside = true;
  for (const p of ALL_PITCHERS) {
    const rng = M.makeRng(5);
    for (let i = 0; i < 500; i++) {
      const q = M.generatePitch(CONFIG, p, rng);
      const off = Math.hypot(q.previewCenter.x - q.target.x, q.previewCenter.z - q.target.z);
      if (off > (p.previewFuzzIn || 0) / 12 + 1e-9) inside = false;
    }
  }
  check('the location preview is never farther off than the pitcher\'s previewFuzzIn', inside);
  check('Logan Webb\'s preview is exact', ALL_PITCHERS.find((p) => p.id === 'webb').previewFuzzIn === 0);
}

section('Player vs Player standings');
{
  const P = (name, homeRuns, longestHR) => ({ name, homeRuns, longestHR });
  let r = M.rankPlayers([P('Ann', 4, 410), P('Ben', 7, 402), P('Cy', 5, 450)]);
  check('most home runs wins', r.winners.length === 1 && r.winners[0].name === 'Ben' && r.ranked.map((p) => p.name).join() === 'Ben,Cy,Ann');
  r = M.rankPlayers([P('Ann', 6, 410), P('Ben', 6, 433)]);
  check('a home run tie goes to the longest home run', r.winners.length === 1 && r.winners[0].name === 'Ben' && r.ranked[1].rank === 2);
  r = M.rankPlayers([P('Ann', 6, 410), P('Ben', 6, 410), P('Cy', 2, 400)]);
  check('a full tie shares the win', r.winners.length === 2 && r.ranked[2].rank === 3);
  r = M.rankPlayers([P('Ann', 0, 0), P('Ben', 0, 0)]);
  check('nobody homering is a tie', r.winners.length === 2);
  const short = M.createRound(CONFIG, 10);
  let thrown = 0;
  for (let t = 0; M.canPitch(short, t); t += 2) { M.startPitch(short, t); M.resolvePitch(short, t + 1, M.takenPitch()); thrown++; }
  check('a 10-pitch versus round ends after 10 pitches', thrown === 10 && short.over);
  check('rounds default to the configured length', M.createRound(CONFIG).maxPitches === CONFIG.round.maxPitches);
  check(`max players (${CONFIG.versus.maxPlayers}) is at least min players (${CONFIG.versus.minPlayers})`, CONFIG.versus.maxPlayers >= CONFIG.versus.minPlayers && CONFIG.versus.minPlayers >= 2);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
