// Checks Spades' rules with the game's own code: dealing, legal plays, trick
// winners, scoring (bids, bags, Nil, Blind Nil), game end, seats for 1-4
// people, hidden hands, the computer players, and away players.
// Run with: node games/spades/tests/verify.js
'use strict';

const C = require('../shared/config.js');
const R = require('../shared/rules.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}

// Plays for a person the way the computer would.
function personMove(s, who) {
  const v = R.view(s, who);
  const seat = v.you;
  if (s.phase === 'bid') return { type: 'bid', bid: R.botBid(s, seat) };
  return { type: 'play', card: R.botPlay(s, seat) };
}

// Plays a whole game; returns the final state and every event.
function playGame(players, opts, seed, maxHands = 60) {
  let s = R.setup({ players, options: opts, seed });
  const events = [...(s.opening || [])];
  let guard = 0;
  while (!R.isOver(s) && guard++ < 5000) {
    if (s.phase === 'handOver') {
      if (s.handNo >= maxHands) break;
      const res = R.act(s, 0, { type: 'next' }, { host: true });
      s = res.state;
      events.push(...res.events);
      continue;
    }
    const who = R.turn(s);
    if (who == null) throw new Error(`stuck in ${s.phase} on seat ${s.turn}`);
    const res = R.act(s, who, personMove(s, who), { host: who === 0 });
    if (!res.ok) throw new Error(`move refused: ${res.error} ${res.message}`);
    s = res.state;
    events.push(...res.events);
  }
  return { s, events };
}

console.log('\nDealing');
const hands = R.deal(7, 0);
const all = hands.flat();
check('52 different cards, 13 each', all.length === 52 && new Set(all).size === 52 && hands.every((h) => h.length === 13));
check('the same game deals the same hands; the next hand is different', JSON.stringify(R.deal(7, 0)) === JSON.stringify(hands) && JSON.stringify(R.deal(7, 1)) !== JSON.stringify(hands));
check('hands are sorted spades, hearts, clubs, diamonds, high to low', JSON.stringify(R.sortHand(['D3', 'S2', 'H14', 'S14', 'C9'])) === JSON.stringify(['S14', 'S2', 'H14', 'C9', 'D3']));

console.log('\nPlaying cards');
const hand = ['S5', 'S12', 'H3', 'H11', 'D7'];
check('you must follow the suit that was led', JSON.stringify(R.legalCards(hand, [{ seat: 0, card: 'H9' }], false)) === JSON.stringify(['H3', 'H11']));
check('with none of the led suit, anything goes (including spades)', R.legalCards(hand, [{ seat: 0, card: 'C9' }], false).length === 5);
check('spades can’t be led until broken', !R.legalCards(hand, [], false).some((c) => c[0] === 'S'));
check('...unless you only have spades', R.legalCards(['S3', 'S9'], [], false).length === 2);
check('after spades are broken they can be led', R.legalCards(hand, [], true).length === 5);
const t = (...cards) => cards.map((card, seat) => ({ seat, card }));
check('the highest card of the led suit wins', R.trickWinner(t('H9', 'H13', 'D14', 'H2')) === 1);
check('any spade beats the led suit; the highest spade wins', R.trickWinner(t('H14', 'S2', 'H13', 'S3')) === 3);

console.log('\n2s are spades');
const D = { deuces: true };
check('off by default: 2s are low cards of their own suits', R.trickWinner(t('H9', 'H2', 'S3', 'H13')) === 2 && R.playSuit('H2', {}) === 'H');
check('on: every 2 is a spade', ['H2', 'D2', 'C2', 'S2'].every((c) => R.playSuit(c, D) === 'S'));
check('the 2s rank 2♥, 2♦, 2♣, 2♠, above the ace of spades', R.trickWinner(t('S14', 'S2', 'C2', 'D2'), D) === 3 && R.trickWinner(t('D2', 'H2', 'C2', 'S2'), D) === 1 && R.trickWinner(t('S14', 'S2', 'S13', 'S3'), D) === 1);
check('a 2 trumps the led suit', R.trickWinner(t('H14', 'H2', 'H13', 'H12'), D) === 1);
check('a 2 of hearts doesn’t follow hearts; you must play your real hearts', JSON.stringify(R.legalCards(['H2', 'H7', 'D5'], [{ seat: 0, card: 'H9' }], false, D)) === JSON.stringify(['H7']));
check('with no real hearts, the 2 of hearts can trump in', R.legalCards(['H2', 'D5'], [{ seat: 0, card: 'H9' }], false, D).includes('H2'));
check('when spades are led, you must follow with a 2 if it’s your only spade', JSON.stringify(R.legalCards(['D2', 'D9', 'C5'], [{ seat: 0, card: 'S8' }], false, D)) === JSON.stringify(['D2']));
check('a 2 can’t be led before spades are broken', !R.legalCards(['C2', 'C9', 'H5'], [], false, D).includes('C2'));
check('hands sort the 2s with the spades, highest first', JSON.stringify(R.sortHand(['S14', 'C2', 'H2', 'H9', 'S3'], D)) === JSON.stringify(['H2', 'C2', 'S14', 'S3', 'H9']));
check('the computers count 2s as top spades', R.estimateTricks(['H2', 'D2', 'C2', 'H5', 'H6', 'C7', 'C8', 'D9', 'D10', 'C11', 'H3', 'D4', 'C5'], D) >= 2.5 && R.estimateTricks(['H2', 'D2', 'C2', 'H5', 'H6', 'C7', 'C8', 'D9', 'D10', 'C11', 'H3', 'D4', 'C5'], {}) < 1);

console.log('\nScoring');
// Builds a state at the end of a hand with these bids and tricks, then scores it.
function scoreWith(bids, tricks, { bags = [0, 0], scores = [0, 0], blind = [false, false, false, false], opts = {} } = {}) {
  let s = R.setup({ players: [{ name: 'A' }], options: opts, seed: 1 });
  s = JSON.parse(JSON.stringify(s));
  s.phase = 'play';
  s.bids = bids;
  s.blind = blind;
  s.tricks = tricks.slice();
  s.scores = scores.slice();
  s.bags = bags.slice();
  // One card left for everyone: the human (seat 0) plays it and the computers finish the trick.
  s.hands = [['H14'], ['H2'], ['H3'], ['H4']];
  s.trick = [];
  s.turn = 0;
  s.tricks[0]--; // seat 0 wins the last trick with the ace
  const res = R.act(s, 0, { type: 'play', card: 'H14' }, { host: true });
  return res.state;
}
let s = scoreWith([4, 3, 3, 3], [6, 3, 2, 2]);
check('making the bid scores 10 a trick, plus 1 a bag', s.scores[0] === 70 + 1 && s.bags[0] === 1, `team 0 ${s.scores[0]}, bags ${s.bags[0]}`);
check('missing the bid loses 10 a trick', s.scores[1] === -60, `team 1 ${s.scores[1]}`);
s = scoreWith([4, 3, 3, 3], [7, 0, 2, 4], { bags: [8, 0] });
check('every 10 bags costs 100', s.bags[0] === 0 && s.scores[0] === 70 + 2 - 100, `team 0 ${s.scores[0]}, bags ${s.bags[0]}`);
s = scoreWith([4, 3, 3, 3], [7, 0, 2, 4], { bags: [8, 0], opts: { bags: false } });
check('with bags off, there’s no penalty', s.scores[0] === 72);
s = scoreWith([5, 4, 'nil', 4], [6, 4, 0, 3]);
check('Nil made scores 100, on top of the partner’s bid', s.scores[0] === 50 + 1 + 100, `team 0 ${s.scores[0]}`);
s = scoreWith([5, 4, 'nil', 4], [5, 4, 1, 3]);
check('Nil missed loses 100, and its tricks are bags', s.scores[0] === 50 - 100 + 1 && s.bags[0] === 1, `team 0 ${s.scores[0]}`);
s = scoreWith([5, 4, 'nil', 4], [6, 4, 0, 3], { blind: [false, false, true, false], opts: { blindNil: true } });
check('Blind Nil made scores 200', s.scores[0] === 50 + 1 + 200);
s = scoreWith([4, 3, 3, 3], [5, 3, 2, 3], { scores: [450, 100], opts: { target: 500 } });
check('reaching the target with the lead wins the game', s.phase === 'over' && s.winner === 0);
s = scoreWith([4, 3, 3, 3], [5, 3, 2, 3], { scores: [440, 470], opts: { target: 500 } });
check('a tie at or above the target plays another hand', s.scores[0] === s.scores[1] ? s.phase === 'handOver' : true);
s = scoreWith([4, 9, 3, 3], [5, 0, 2, 6], { scores: [0, -150] });
check(`falling to ${C.loseAt} loses`, s.phase === 'over' && s.winner === 0, `team 1 ${s.scores[1]}`);

console.log('\nSeats and turns');
for (const n of [1, 2, 3, 4]) {
  const st = R.setup({ players: Array.from({ length: n }, (_, i) => ({ name: `P${i}` })), options: {}, seed: 3 });
  const people = st.seats.filter((x) => !x.bot).length;
  check(`${n} ${n === 1 ? 'person' : 'people'}: computers fill ${4 - n} seat${4 - n === 1 ? '' : 's'}`, people === n && st.seats.length === 4);
}
check('two people are partners by default, or opponents if chosen', JSON.stringify(R.seatsFor(2, 'partners')) === '[0,2]' && JSON.stringify(R.seatsFor(2, 'opponents')) === '[0,1]');
s = R.setup({ players: [{ name: 'A' }], options: {}, seed: 9 });
check('bidding starts left of the dealer and goes around', s.dealer === 3 && s.bids[0] === null && s.turn === 0);
check('it waits for the person’s turn (computers play themselves)', R.turn(s) === 0);
let res = R.act(s, 0, { type: 'play', card: s.hands[0][0] }, {});
check('you can’t play before bidding is done', !res.ok);
res = R.act(s, 0, { type: 'bid', bid: 3 }, {});
check('after your bid, the computers bid and the first lead comes back around', res.ok && res.state.bids.every((b) => b !== null) && res.events.filter((e) => e.type === 'bid').length === 1 + 0 + (res.state.bids.length - 1 - (s.opening || []).length));
const st2 = R.setup({ players: [{ name: 'A' }, { name: 'B' }], options: { teams: 'opponents' }, seed: 4 });
const wrong = R.act(st2, 1, { type: 'bid', bid: 3 }, {});
check('a move out of turn is refused', !wrong.ok && wrong.error === 'not-your-turn');
check('options are cleaned up', JSON.stringify(R.options({ target: 999, nil: 'yes' })) === JSON.stringify({ target: 500, nil: true, blindNil: false, bags: true, teams: 'partners', deuces: false }));

console.log('\nBlind Nil');
s = R.setup({ players: [{ name: 'A' }], options: { blindNil: true }, seed: 5 });
let v = R.view(s, 0);
check('with Blind Nil on, you don’t see your cards until you look', v.hand.length === 0 && !s.looked[0]);
res = R.act(s, 0, { type: 'bid', bid: 'nil', blind: true }, {});
check('you can bid Blind Nil before looking', res.ok && res.state.blind[0] && res.state.bids[0] === 'nil');
res = R.act(R.act(s, 0, { type: 'look' }, {}).state, 0, { type: 'bid', bid: 'nil', blind: true }, {});
check('...but not after', !res.ok);
s = R.setup({ players: [{ name: 'A' }], options: {}, seed: 5 });
check('with Blind Nil off it’s refused', !R.act(s, 0, { type: 'bid', bid: 'nil', blind: true }, {}).ok && R.view(s, 0).hand.length === 13);

console.log('\nHidden cards');
s = R.setup({ players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], options: {}, seed: 6 });
v = R.view(s, 1);
const text = JSON.stringify(v);
const others = [0, 2, 3].filter((x) => x !== v.you).flatMap((x) => s.hands[x]);
check('a player’s view has their own hand and counts for the rest', v.hand.length === 13 && JSON.stringify(v.counts) === '[13,13,13,13]' && v.hands === undefined);
check('...and nobody else’s cards, or the deck’s seed', !others.some((c) => new RegExp(`"${c}"`).test(text.replace(JSON.stringify(v.hand), ''))) && v.seed === undefined);

console.log('\nAway players');
s = R.setup({ players: [{ name: 'A' }, { name: 'B' }], options: {}, seed: 8 });
const away = R.turn(s);
const sk = R.skip(s, away);
check('skipping an away player lets the computer play for them', sk.state.auto[s.players[away].seat] && R.turn(sk.state) !== away);
const backRes = R.act(sk.state, away, { type: 'back' }, {});
check('when they’re back, they play their own turns again', backRes.ok && !backRes.state.auto[s.players[away].seat]);

console.log('\nWhole games with computers');
const t0 = Date.now();
let games = 0;
let hands2 = 0;
let illegal = 0;
let sumMade = 0;
let sumBid = 0;
let nils = 0;
let nilMade = 0;
const winners = [0, 0];
for (let seed = 1; seed <= 300; seed++) {
  const people = (seed % 4) + 1;
  const { s: end, events } = playGame(Array.from({ length: people }, (_, i) => ({ name: `P${i}` })), { target: [250, 300, 500][seed % 3], blindNil: seed % 5 === 0, deuces: seed % 2 === 0 }, seed);
  games++;
  if (end.phase !== 'over') illegal++;
  else winners[end.winner]++;
  for (const h of end.history) {
    hands2++;
    for (const tm of [0, 1]) {
      const bidders = [tm, tm + 2].filter((m) => h.bids[m] !== 'nil');
      const bid = bidders.reduce((a, m) => a + h.bids[m], 0);
      const won = bidders.reduce((a, m) => a + h.tricks[m], 0);
      sumBid++;
      if (won >= bid) sumMade++;
      for (const m of [tm, tm + 2]) if (h.bids[m] === 'nil') { nils++; if (h.tricks[m] === 0) nilMade++; }
    }
    if (h.tricks.reduce((a, b) => a + b, 0) !== 13) illegal++;
  }
}
check(`300 games of 1-4 people with computers all finish (${hands2} hands)`, illegal === 0);
const madeRate = sumMade / sumBid;
check(`computers usually make their bids (${Math.round(madeRate * 100)}% of team bids made)`, madeRate > 0.55 && madeRate < 0.97);
check(`computers bid Nil sometimes and make it more often than not (${nils} Nils, ${nilMade} made)`, nils > 20 && nilMade / nils > 0.5);
check(`neither team is favored (${winners[0]} vs ${winners[1]} wins)`, Math.abs(winners[0] - winners[1]) < games * 0.2);
console.log(`        ${games} games in ${Date.now() - t0}ms`);

// Every card a computer chose was legal, replayed step by step.
let bad = 0;
let plays = 0;
for (let seed = 1; seed <= 40; seed++) {
  let st = R.setup({ players: [{ name: 'A' }], options: { deuces: seed % 2 === 0 }, seed });
  for (let k = 0; k < 400 && !R.isOver(st); k++) {
    const dealing = st.phase === 'handOver';
    const res2 = dealing ? R.act(st, 0, { type: 'next' }, { host: true }) : R.act(st, 0, personMove(st, 0), {});
    let hands = dealing ? null : JSON.parse(JSON.stringify(st.hands));
    let broken = dealing ? false : st.spadesBroken;
    let trick = dealing ? [] : st.trick.slice();
    for (const e of res2.events) {
      if (e.type === 'deal') { hands = R.deal(seed, res2.state.handNo); broken = false; trick = []; }
      const o = st.options;
      if (e.type === 'trick') trick = [];
      if (e.type !== 'play') continue;
      plays++;
      if (!R.legalCards(hands[e.seat], trick, broken, o).includes(e.card)) bad++;
      hands[e.seat] = hands[e.seat].filter((c) => c !== e.card);
      trick.push({ seat: e.seat, card: e.card });
      if (R.playSuit(e.card, o) === 'S') broken = true;
    }
    st = res2.state;
  }
}
check(`every card played follows the rules (${plays} plays checked)`, bad === 0 && plays > 1000, `${bad} illegal plays`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
