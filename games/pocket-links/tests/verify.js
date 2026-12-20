// Checks Pocket Links' physics, rules, and course with the game's own code:
// club distances, every hole playable in par or better with ideal shots
// (calm and windy), penalties and the 10-stroke pickup, farthest-plays-next,
// and that each round length ends after the right holes.
// Run with: node games/pocket-links/tests/verify.js
'use strict';

const C = require('../shared/config.js');
const HOLES = require('../shared/holes.js');
const PH = require('../shared/physics.js');
const R = require('../shared/rules.js');
const bot = require('./helpers/bot.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}

// A wide-open test hole: all fairway, no trees.
const OPEN = {
  par: 4, tee: [0, 0], pin: [900, 0],
  fairway: [{ points: [[-50, 0], [950, 0]], width: 400 }],
  bounds: [{ points: [[-60, 0], [960, 0]], width: 420 }],
  green: { x: 900, y: 0, rx: 20, ry: 15 }, sand: [], water: [], trees: [],
};
const onFairway = { x: 0, y: 0, lie: 'fairway' };

console.log('\nClubs');
const fullClubs = C.clubs.filter((c) => !c.putter);
const rolls = [];
for (const c of fullClubs) {
  const r = PH.shoot(OPEN, onFairway, { club: c.id, aim: 0, power: 1, accuracy: 0 }, null);
  const landed = r.path[r.flight][0];
  rolls.push(r.end[0] - landed);
  check(`${c.name}: a full straight shot lands at ${landed.toFixed(0)} yd (configured ${c.carry})`, Math.abs(landed - c.carry) <= c.carry * 0.02 && Math.abs(r.path[r.flight][1]) < 0.5);
}
check('longer clubs roll farther, wedges stop quickly', rolls.every((v, i) => i === 0 || v < rolls[i - 1]) && rolls[rolls.length - 1] < 2, rolls.map((v) => v.toFixed(1)).join(', '));
const windows = fullClubs.map((c) => c.window);
check('the driver has the smallest accuracy window and the wedges the largest', windows.every((v, i) => i === 0 || v > windows[i - 1]));
const miss = (acc) => { const r = PH.shoot(OPEN, onFairway, { club: '7i', aim: 0, power: 1, accuracy: acc }, null); return r.path[r.flight][1]; };
check('missing the mark early sends it left, late sends it right, in proportion', miss(0.1) < -1 && miss(-0.1) > 1 && Math.abs(miss(0.2)) > Math.abs(miss(0.1)) * 1.6);
check('half power flies about half as far', Math.abs(PH.shoot(OPEN, onFairway, { club: '7i', aim: 0, power: 0.5, accuracy: 0 }, null).path.slice(-1)[0][0] - 75) < 6);

console.log('\nLies and wind');
const carryFrom = (lie, club) => PH.fullCarry(club, lie);
check('rough cuts distance and the accuracy window', carryFrom('rough', '7i') < carryFrom('fairway', '7i') && PH.accuracyWindow('7i', 'rough') < PH.accuracyWindow('7i', 'fairway'));
check('sand cuts every club hard except the sand wedge', carryFrom('sand', '7i') <= 0.5 * 150 && carryFrom('sand', 'sw') >= 0.85 * 70);
const windy = PH.shoot(OPEN, onFairway, { club: '7i', aim: 0, power: 1, accuracy: 0 }, { angle: 90, mph: 10 });
check(`a 10 mph crosswind pushes a 7 iron ${windy.path[windy.flight][1].toFixed(1)} yd`, windy.path[windy.flight][1] > 4 && windy.path[windy.flight][1] < 15);
const greenHole = { ...OPEN, green: { x: 30, y: 0, rx: 60, ry: 60 }, pin: [40, 0] };
const putt = (wind) => PH.shoot(greenHole, { x: 0, y: 0, lie: 'green' }, { club: 'putter', aim: 0, power: 0.5 }, wind);
check('wind doesn’t move putts', JSON.stringify(putt(null).end) === JSON.stringify(putt({ angle: 90, mph: 12 }).end));

console.log('\nTrees, water, out of bounds');
const treeHole = { ...OPEN, trees: [[60, 0]] };
const treeShot = PH.shoot(treeHole, onFairway, { club: '7i', aim: 0, power: 1, accuracy: 0 }, null);
const lowTree = PH.shoot(treeHole, onFairway, { club: 'sw', aim: 0, power: 1, accuracy: 0 }, null);
check('a ball in flight below tree height stops at the tree and drops at its base', lowTree.tree || treeShot.tree);
const hit = lowTree.tree ? lowTree : treeShot;
check('...on the side it came from', hit.end[0] < 60 && hit.end[0] > 50);

const waterHole = { ...OPEN, water: [{ x: 150, y: 0, rx: 20, ry: 20 }] };
let s = R.setup({ players: [{ name: 'A' }], options: { holes: 1 }, seed: 1 });
s.holes = [0];
const waterState = JSON.parse(JSON.stringify(s));
// Play on a test copy of hole 1 with a pond where a 7 iron lands.
const realHole = HOLES[0];
HOLES[0] = { ...waterHole, tee: [0, 0] };
waterState.balls[0] = { x: 0, y: 0, lie: 'fairway', strokes: 0, done: false, result: null };
waterState.winds[0] = { angle: 0, mph: 0 };
let res = R.shot(waterState, 0, { club: '7i', aim: 0, power: 1, accuracy: 0 });
const wet = res.events[0];
check('water costs the stroke plus one penalty', wet.outcome === 'water' && res.state.balls[0].strokes === 2 && wet.penalty === 1);
check('...and the ball is replayed from where it was hit', res.state.balls[0].x === 0 && res.state.balls[0].y === 0);
const oob = R.shot(waterState, 0, { club: '3w', aim: Math.PI / 2, power: 1, accuracy: 0 });
check('out of bounds costs the same', oob.events[0].outcome === 'oob' && oob.state.balls[0].strokes === 2 && oob.state.balls[0].x === 0);
const nine = JSON.parse(JSON.stringify(waterState));
nine.balls[0].strokes = 8;
res = R.shot(nine, 0, { club: '7i', aim: 0, power: 1, accuracy: 0 });
check('reaching 10 strokes picks you up with 10', res.state.balls[0].done && res.state.balls[0].strokes === 10 && res.events[0].pickedUp);
const eight = JSON.parse(JSON.stringify(waterState));
eight.balls[0].strokes = 7;
res = R.shot(eight, 0, { club: '7i', aim: 0, power: 0.3, accuracy: 0 });
check('a normal 8th stroke doesn’t pick you up', !res.state.balls[0].done && res.state.balls[0].strokes === 8);
HOLES[0] = realHole;

console.log('\nThe cup');
const cupHole = { ...OPEN, green: { x: 10, y: 0, rx: 40, ry: 40 }, pin: [10, 0] };
const at = { x: 0, y: 0, lie: 'green' };
const powerFor = (d) => Math.sqrt(2 * C.lies.green.friction * d) / C.green.puttMaxSpeed;
const gentle = PH.shoot(cupHole, at, { club: 'putter', aim: 0, power: powerFor(10.6) }, null);
const hard = PH.shoot(cupHole, at, { club: 'putter', aim: 0, power: powerFor(22) }, null);
check('a putt reaching the cup slowly drops', gentle.outcome === 'holed');
check('a putt that’s too fast rolls over the cup', hard.outcome !== 'holed' && hard.end[0] > 11);
const slopeHole = { ...cupHole, slope: { angle: 90, strength: 0.35 }, pin: [30, 0] };
const flat = PH.shoot(cupHole, at, { club: 'putter', aim: 0, power: powerFor(12) }, null);
const sloped = PH.shoot(slopeHole, at, { club: 'putter', aim: 0, power: powerFor(12) }, null);
check(`a sloped green bends the putt (${(sloped.end[1] - flat.end[1]).toFixed(2)} yd)`, sloped.end[1] - flat.end[1] > 0.3);

console.log('\nCourse');
const pars = HOLES.map((h) => h.par);
check(`9 holes, par ${pars.reduce((a, b) => a + b, 0)}`, HOLES.length === 9 && pars.reduce((a, b) => a + b, 0) === 36);
check('two par 3s, five par 4s, two par 5s, mixed', pars.filter((p) => p === 3).length === 2 && pars.filter((p) => p === 4).length === 5 && pars.filter((p) => p === 5).length === 2 && !pars.some((p, i) => i > 1 && p === pars[i - 1] && p === pars[i - 2]));
const RANGE = { 3: [130, 190], 4: [320, 420], 5: [480, 540] };
HOLES.forEach((h, i) => {
  const len = PH.prepare(h).length;
  const tag = `hole ${i + 1} (${h.name})`;
  check(`${tag}: par ${h.par}, ${len} yd`, len >= RANGE[h.par][0] && len <= RANGE[h.par][1]);
  const problems = [];
  if (PH.lieAt(h, h.tee[0], h.tee[1]) !== 'tee') problems.push('tee');
  if (PH.lieAt(h, h.pin[0], h.pin[1]) !== 'green') problems.push('pin not on the green');
  for (const f of h.fairway) for (let k = 0; k + 1 < f.points.length; k++) {
    for (let t = 0; t <= 1; t += 0.05) {
      const x = f.points[k][0] + (f.points[k + 1][0] - f.points[k][0]) * t;
      const y = f.points[k][1] + (f.points[k + 1][1] - f.points[k][1]) * t;
      const lie = PH.lieAt(h, x, y);
      if (lie === 'water' || lie === 'oob') problems.push(`fairway center in ${lie} at ${x.toFixed(0)},${y.toFixed(0)}`);
      if (PH.treeAt(h, x, y)) problems.push(`tree on the fairway center at ${x.toFixed(0)},${y.toFixed(0)}`);
    }
  }
  check(`${tag}: tee, pin, and fairway are clear`, !problems.length, problems.slice(0, 3).join('; '));
});

console.log('\nIdeal shots make par or better');
const winds = [null, { angle: 0, mph: C.wind.maxMph }, { angle: 90, mph: C.wind.maxMph }, { angle: 180, mph: C.wind.maxMph }, { angle: 270, mph: C.wind.maxMph }];
HOLES.forEach((h, i) => {
  const scores = winds.map((w) => bot.playHole(h, w).strokes);
  check(`hole ${i + 1} (${h.name}), par ${h.par}: calm ${scores[0]}, max wind ${scores.slice(1).join('/')}`, scores.every((v) => v <= h.par));
});

console.log('\nTurn order');
s = R.setup({ players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], options: { holes: 9 }, seed: 7 });
const order = [];
const hole = R.holeOf(s);
const drive = { type: 'shot', club: 'driver', accuracy: 0 };
const toPin = PH.aimAtPin(hole, hole.tee[0], hole.tee[1]);
for (const [seat, power] of [[0, 1], [1, 0.5], [2, 0.75]]) {
  order.push(s.turn);
  check(`tee shot ${seat + 1}: player ${'ABC'[seat]} tees off in order`, s.turn === seat);
  s = R.act(s, seat, { ...drive, aim: toPin, power }).state;
}
check('after everyone tees off, the farthest from the hole plays next', s.turn === 1);
const wrong = R.act(s, 0, { type: 'shot', club: '7i', aim: 0, power: 1, accuracy: 0 });
check('a shot out of turn is refused', !wrong.ok && wrong.error === 'not-your-turn');
const putterOff = R.act(s, 1, { type: 'shot', club: 'putter', aim: 0, power: 1 });
check('the putter is only for the green', !putterOff.ok && putterOff.error === 'bad-club');
const badPower = R.act(s, 1, { type: 'shot', club: '7i', aim: 0, power: 3, accuracy: 0 });
check('impossible shot inputs are refused', !badPower.ok);

console.log('\nRound lengths');
for (const n of [1, 3, 9]) {
  for (let seed = 1; seed <= 5; seed++) {
    let st = R.setup({ players: [{ name: 'A' }, { name: 'B' }], options: { holes: n }, seed });
    const played = [];
    let guard = 0;
    while (!R.isOver(st) && guard++ < 200) {
      if (st.phase === 'scorecard') { st = R.next(st, { host: true }).state; continue; }
      played.push(st.holes[st.hole]);
      // Pick everyone up to get through the holes quickly.
      while (st.phase === 'play') st = R.skip(st, st.turn).state;
    }
    const ok = R.isOver(st) && st.scores.every((card) => card.length === n);
    if (n === 3) {
      const ps = st.holes.map((k) => HOLES[k].par).sort().join();
      if (seed === 1) check('a 3-hole round plays one par 3, one par 4, one par 5', ps === '3,4,5');
    }
    if (seed === 1) check(`a ${n}-hole round ends after ${n} hole${n > 1 ? 's' : ''}`, ok && new Set(played).size === n);
    if (n === 9 && seed === 1) check('a 9-hole round plays the course in order', st.holes.join() === '0,1,2,3,4,5,6,7,8');
  }
}
const ones = new Set();
for (let seed = 1; seed <= 60; seed++) ones.add(R.setup({ players: [{ name: 'A' }], options: { holes: 1 }, seed }).holes[0]);
check(`a 1-hole round picks a hole at random (${ones.size} different holes in 60 rounds)`, ones.size >= 6);
const same = (seed) => JSON.stringify(R.setup({ players: [{ name: 'A' }], options: { holes: 9 }, seed }).winds);
check('the same round seed gives the same wind', same(42) === same(42) && same(42) !== same(43));

console.log('\nScoring');
let st = R.setup({ players: [{ name: 'A' }, { name: 'B' }], options: { holes: 1 }, seed: 3 });
st = R.skip(st, 0).state;
st = R.skip(st, 1).state;
const table = R.standings(st);
check('tied players share first place', table[0].place === 1 && table[1].place === 1 && table[0].strokes === 10);
check('result names', R.resultName(2, 5) === 'Albatross' && R.resultName(3, 5) === 'Eagle' && R.resultName(3, 4) === 'Birdie' && R.resultName(4, 4) === 'Par' && R.resultName(6, 4) === 'Double bogey' && R.resultName(1, 3) === 'Hole in one!');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
