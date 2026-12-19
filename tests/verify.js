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

// ------------------------------------------------------------------ config
section('Config sanity');
for (const p of CONFIG.pitchers) {
  const bad = p.arsenal.filter((a) => !CONFIG.pitchTypes[a.type]);
  check(`${p.name}: arsenal uses known pitch types`, bad.length === 0, bad.map((a) => a.type).join(', '));
}
check('8 pitchers with targets 10,10,9,9,8,8,7,6',
  CONFIG.pitchers.map((p) => p.target).join(',') === '10,10,9,9,8,8,7,6');
{
  const gap = (p) => {
    const ff = p.arsenal.find((a) => a.type === 'fourseam' || a.type === 'sinker');
    const ch = p.arsenal.find((a) => a.type === 'changeup');
    return ff && ch ? ff.mph - ch.mph : 0;
  };
  const skubal = CONFIG.pitchers[CONFIG.pitchers.length - 1];
  const others = CONFIG.pitchers.slice(0, -1).map(gap);
  check('Skubal has the biggest fastball/changeup speed gap',
    others.every((g) => gap(skubal) > g), `Skubal ${gap(skubal)} vs others ${others.join(',')}`);
}
check('Reaction time drops level by level',
  CONFIG.pitchers.every((p, i, a) => i === 0 || p.tempo < a[i - 1].tempo));

// ----------------------------------------------------------- hitting model
section('Perfect swing is a home run against every pitcher');
for (const p of CONFIG.pitchers) {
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
for (const p of CONFIG.pitchers) {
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
  let save = M.defaultSave();
  const mk = (hr, longest) => ({ homeRuns: hr, longestHR: longest });
  let res = M.applyRoundToSave(CONFIG, save, 0, mk(9, 410));
  check('missing the target does not unlock level 2', !res.passed && res.save.unlocked === 1 && res.save.best.webb === 9);
  res = M.applyRoundToSave(CONFIG, res.save, 0, mk(10, 405));
  check('hitting the target unlocks level 2', res.passed && res.unlockedNew && res.save.unlocked === 2);
  check('best score and longest HR are kept per pitcher', res.save.best.webb === 10 && res.save.longest.webb === 410);
  res = M.applyRoundToSave(CONFIG, { ...res.save, unlocked: 8 }, 7, mk(6, 440));
  check('6 against Skubal wins the game', res.wonGame && res.save.champion);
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
