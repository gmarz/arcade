// Difficulty estimate: a simulated batter swings at thousands of pitches from
// each pitcher, and this reports expected home runs per 25 pitches.
//
//   node tests/difficulty.js
//
// It's a model, not a person: use it to compare pitchers and check that each
// ladder gets harder, then confirm by playing. The batter:
//   - Timing: expects the average speed of the pitcher's mix (or the revealed
//     pitch's speed), then corrects by watching the ball. Less time to watch
//     after reacting means less correction, so faster pitchers and bigger
//     speed gaps cause bigger timing errors. Plus motor noise.
//   - Aim: with the location preview, aims at the preview's center (exact on
//     easy levels, rough on hard ones). Without it, late break the batter has
//     no time to react to pulls the aim off.
'use strict';

const CONFIG = require('../js/config.js');
const M = require('../js/model.js');

const SKILLS = {
  beginner: { timingSec: 0.040, aimFt: 1.4 / 12, reactSec: 0.34 },
  average: { timingSec: 0.030, aimFt: 1.0 / 12, reactSec: 0.30 },
  good: { timingSec: 0.022, aimFt: 0.7 / 12, reactSec: 0.26 },
};

function gauss(rng) {
  let u = 0, v = 0;
  while (!u) u = rng();
  while (!v) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function expectedHomeRuns(cfg, pitcher, skill, rng, pitches = 6000) {
  const preview = pitcher.previewLocation !== undefined ? pitcher.previewLocation : cfg.assist.previewLocation;
  const total = pitcher.arsenal.reduce((s, a) => s + a.weight, 0);
  const meanFlight = pitcher.arsenal.reduce((s, a) => s + a.weight * M.flightTime(cfg, pitcher, a.mph), 0) / total;
  let hr = 0;
  for (let i = 0; i < pitches; i++) {
    const pitch = M.generatePitch(cfg, pitcher, rng);
    const flight = pitch.flightTime;
    const typeMph = pitcher.arsenal.find((a) => a.type === pitch.typeKey).mph;
    const expected = pitcher.revealPitch ? M.flightTime(cfg, pitcher, typeMph) : meanFlight;
    const watch = Math.max(0, flight - skill.reactSec);
    const corrected = 1 - Math.exp(-watch / 0.30);
    const timingErr = (1 - corrected) * (expected - flight) + gauss(rng) * skill.timingSec * (0.85 / Math.max(0.5, flight));

    let dx, dz;
    if (preview) {
      dx = pitch.target.x - pitch.previewCenter.x + gauss(rng) * skill.aimFt;
      dz = pitch.target.z - pitch.previewCenter.z + gauss(rng) * skill.aimFt;
    } else {
      const unseen = 1 - Math.pow(Math.min(1, watch / flight), pitch.lateness);
      const zone = cfg.pitch.zone;
      const reach = Math.hypot(pitch.target.x / zone.halfWidthFt, (pitch.target.z - (zone.topFt + zone.bottomFt) / 2) / ((zone.topFt - zone.bottomFt) / 2));
      const aim = skill.aimFt * (1 + 0.6 * reach);
      dx = pitch.brk.x * unseen * 0.7 + gauss(rng) * aim;
      dz = pitch.brk.z * unseen * 0.7 + gauss(rng) * aim;
    }
    if (M.evaluateSwing(cfg, timingErr, dx, dz).homeRun) hr++;
  }
  return (cfg.round.maxPitches * hr) / pitches;
}

// Expected home runs for every pitcher at every skill level: { rosterId: [{ id, beginner, average, good }] }
function difficultyTable(cfg = CONFIG, pitches = 6000, seed = 7) {
  const rng = M.makeRng(seed);
  const table = {};
  for (const r of cfg.rosters) {
    table[r.id] = r.pitchers.map((p) => {
      const row = { id: p.id, name: p.name, target: p.target };
      for (const k of Object.keys(SKILLS)) row[k] = expectedHomeRuns(cfg, p, SKILLS[k], rng, pitches);
      return row;
    });
  }
  return table;
}

if (require.main === module) {
  const table = difficultyTable();
  for (const r of CONFIG.rosters) {
    console.log(`\n${r.name}: expected home runs per ${CONFIG.round.maxPitches} pitches`);
    console.log('lvl  pitcher               target  beginner  average   good');
    table[r.id].forEach((row, i) => {
      const cells = ['beginner', 'average', 'good'].map((k) => row[k].toFixed(1).padStart(8));
      console.log(`${String(i + 1).padStart(3)}  ${row.name.padEnd(20)} ${String(row.target).padStart(6)} ${cells.join(' ')}`);
    });
  }
  console.log('');
}

module.exports = { SKILLS, expectedHomeRuns, difficultyTable };
