// Spades: rules, scoring, and computer players as pure functions on a
// plain-JSON state. Solo games call these directly; online games run the same
// file on the server through the arcade's rooms framework (game.json's
// "online" points here), so it also exports that interface: minPlayers,
// maxPlayers, options, setup, turn, act, skip, isOver, view.
// Loads as a browser script (window.SPADES_RULES) and as a Node module.
//
// Table seats 0-3 go clockwise; partners sit across (0 & 2 are team 0, 1 & 3
// team 1). Players (people) are mapped to seats; computers fill the rest.
// Cards are strings: suit letter + rank, e.g. "S14" is the ace of spades.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./config.js'));
  else root.SPADES_RULES = factory(root.SPADES_CONFIG);
})(typeof window !== 'undefined' ? window : globalThis, function (C) {
  'use strict';

  const SUITS = ['S', 'H', 'C', 'D'];
  const suit = (c) => c[0];
  const rank = (c) => Number(c.slice(1));
  const team = (seat) => seat % 2;

  // With "2s are spades" on, every 2 plays as a spade, above the ace:
  // 2♥, 2♦, 2♣, 2♠, then A♠ down. These give a card's suit for play and its
  // strength within that suit.
  const DEUCE_POWER = { H: 18, D: 17, C: 16, S: 15 };
  const playSuit = (c, o) => (o && o.deuces && rank(c) === 2 ? 'S' : suit(c));
  const power = (c, o) => (o && o.deuces && rank(c) === 2 ? DEUCE_POWER[suit(c)] : rank(c));
  const partner = (seat) => (seat + 2) % 4;
  const clone = (s) => JSON.parse(JSON.stringify(s));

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

  // Sorted for showing: spades, hearts, clubs, diamonds, high to low.
  function sortHand(hand, o) {
    return hand.slice().sort((a, b) => SUITS.indexOf(playSuit(a, o)) - SUITS.indexOf(playSuit(b, o)) || power(b, o) - power(a, o));
  }

  function deal(seed, handNo) {
    const r = rng((seed ^ Math.imul(handNo + 1, 0x9e3779b9)) >>> 0);
    const deck = [];
    for (const s of SUITS) for (let v = 2; v <= 14; v++) deck.push(s + v);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return [0, 1, 2, 3].map((k) => sortHand(deck.slice(k * 13, k * 13 + 13)));
  }

  // ------------------------------------------------------------- options

  function options(raw) {
    const o = raw || {};
    const d = C.defaults;
    return {
      target: C.targets.includes(Number(o.target)) ? Number(o.target) : d.target,
      nil: typeof o.nil === 'boolean' ? o.nil : d.nil,
      blindNil: typeof o.blindNil === 'boolean' ? o.blindNil : d.blindNil,
      bags: typeof o.bags === 'boolean' ? o.bags : d.bags,
      teams: o.teams === 'opponents' ? 'opponents' : 'partners',
      deuces: typeof o.deuces === 'boolean' ? o.deuces : d.deuces,
    };
  }

  // Which table seats people take: with two, they're partners or opponents.
  function seatsFor(count, teams) {
    if (count <= 1) return [0];
    if (count === 2) return teams === 'opponents' ? [0, 1] : [0, 2];
    if (count === 3) return [0, 1, 2];
    return [0, 1, 2, 3];
  }

  // ---------------------------------------------------------------- setup

  function setup({ players, options: raw, seed }) {
    const opts = options(raw);
    const people = players.slice(0, 4);
    const taken = seatsFor(people.length, opts.teams);
    const seats = [0, 1, 2, 3].map((k) => ({ name: '', bot: true, player: null }));
    people.forEach((p, i) => { seats[taken[i]] = { name: String(p.name || `Player ${i + 1}`), bot: false, player: i }; });
    let b = 0;
    seats.forEach((s) => { if (s.bot) s.name = `${C.botNames[b++ % C.botNames.length]}`; });
    const s = {
      seed,
      options: opts,
      seats,
      players: people.map((p, i) => ({ name: seats[taken[i]].name, seat: taken[i] })),
      auto: [false, false, false, false], // people the computer is playing for while they're away
      handNo: 0,
      dealer: 3,
      scores: [0, 0],
      bags: [0, 0],
      history: [],
      winner: null,
      phase: 'bid',
    };
    startHand(s);
    const events = [];
    runBots(s, events);
    s.opening = events; // computers' opening bids, shown when the game starts
    return s;
  }

  function startHand(s) {
    s.hands = deal(s.seed, s.handNo).map((h) => sortHand(h, s.options));
    s.bids = [null, null, null, null];
    s.blind = [false, false, false, false];
    // With Blind Nil on, people choose before looking at their cards.
    s.looked = s.seats.map((seat) => seat.bot || !s.options.blindNil);
    s.tricks = [0, 0, 0, 0];
    s.trick = [];
    s.lastTrick = null;
    s.spadesBroken = false;
    s.turn = (s.dealer + 1) % 4;
    s.leader = s.turn;
    s.phase = 'bid';
  }

  // ---------------------------------------------------------- the rules

  // The card currently winning a trick: the highest spade, or else the
  // highest card of the suit that was led.
  function trickWinner(trick, o) {
    let best = trick[0];
    for (const t of trick.slice(1)) if (beats(t.card, best.card, o)) best = t;
    return best.seat;
  }

  // Does `card` beat `best`, the card winning the trick so far?
  function beats(card, best, o) {
    const cs = playSuit(card, o);
    const bs = playSuit(best, o);
    return (cs === bs && power(card, o) > power(best, o)) || (cs === 'S' && bs !== 'S');
  }

  // Cards that may be played: follow the led suit if you can; spades can't be
  // led until they're broken, unless you only have spades.
  function legalCards(hand, trick, spadesBroken, o) {
    if (trick.length) {
      const led = playSuit(trick[0].card, o);
      const follow = hand.filter((c) => playSuit(c, o) === led);
      return follow.length ? follow : hand.slice();
    }
    if (spadesBroken) return hand.slice();
    const other = hand.filter((c) => playSuit(c, o) !== 'S');
    return other.length ? other : hand.slice();
  }

  // Bids people may make right now.
  function bidOptions(s, seat) {
    const list = [];
    for (let n = s.options.nil ? 1 : 0; n <= 13; n++) list.push(n);
    if (s.options.nil) list.unshift('nil');
    return list;
  }

  // What the table shows publicly after each step; the browser animates these.
  function snapOf(s) {
    return {
      phase: s.phase,
      bids: s.bids.slice(),
      blind: s.blind.slice(),
      tricks: s.tricks.slice(),
      trick: s.trick.map((t) => ({ ...t })),
      lastTrick: s.lastTrick,
      counts: s.hands.map((h) => h.length),
      turn: s.turn,
      spadesBroken: s.spadesBroken,
      scores: s.scores.slice(),
      bags: s.bags.slice(),
    };
  }

  function doBid(s, seat, bid, blind, events) {
    s.bids[seat] = bid;
    s.blind[seat] = !!blind;
    s.looked[seat] = true;
    s.turn = (seat + 1) % 4;
    if (s.bids.every((b) => b !== null)) {
      s.phase = 'play';
      s.turn = s.leader;
    }
    events.push({ type: 'bid', seat, bid, blind: !!blind, snap: snapOf(s) });
  }

  function doPlay(s, seat, card, events) {
    s.hands[seat] = s.hands[seat].filter((c) => c !== card);
    s.trick.push({ seat, card });
    if (playSuit(card, s.options) === 'S') s.spadesBroken = true;
    s.turn = (seat + 1) % 4;
    events.push({ type: 'play', seat, card, snap: snapOf(s) });
    if (s.trick.length < 4) return;
    const winner = trickWinner(s.trick, s.options);
    s.tricks[winner]++;
    s.lastTrick = { cards: s.trick, winner };
    s.trick = [];
    s.turn = winner;
    events.push({ type: 'trick', winner, snap: snapOf(s) });
    if (s.hands.every((h) => h.length === 0)) scoreHand(s, events);
  }

  // Scores a finished hand for both teams. A team makes its bid with the
  // tricks of its non-Nil players; tricks over the bid are bags. A Nil bidder
  // scores on their own, and any tricks they take count as bags.
  function scoreHand(s, events) {
    // lines: each team's points, item by item, for the end-of-hand scorecard.
    const result = { bids: s.bids.slice(), blind: s.blind.slice(), tricks: s.tricks.slice(), points: [0, 0], notes: [[], []], lines: [[], []], teamBid: [0, 0], teamWon: [0, 0], made: [null, null] };
    for (const t of [0, 1]) {
      const members = [t, t + 2];
      let pts = 0;
      let bags = 0;
      const line = (text, p) => { result.lines[t].push({ text, pts: p }); pts += p; };
      const bidders = members.filter((m) => s.bids[m] !== 'nil');
      const bid = bidders.reduce((a, m) => a + s.bids[m], 0);
      const won = bidders.reduce((a, m) => a + s.tricks[m], 0);
      result.teamBid[t] = bid;
      result.teamWon[t] = won;
      if (bidders.length) {
        if (won >= bid) {
          result.made[t] = true;
          line(`Made the bid of ${bid}`, C.trickPoints * bid);
          if (won > bid) line(`${won - bid} extra trick${won - bid > 1 ? 's' : ''} (bags)`, C.bagPoints * (won - bid));
          bags += won - bid;
          result.notes[t].push(`Made ${bid}${won > bid ? ` (+${won - bid} bag${won - bid > 1 ? 's' : ''})` : ''}`);
        } else {
          result.made[t] = false;
          line(`Set: took ${won} of ${bid}`, -C.trickPoints * bid);
          result.notes[t].push(`Set: took ${won} of ${bid}`);
        }
      }
      for (const m of members.filter((x) => s.bids[x] === 'nil')) {
        const value = s.blind[m] ? C.blindNilPoints : C.nilPoints;
        const label = s.blind[m] ? 'Blind Nil' : 'Nil';
        if (s.tricks[m] === 0) {
          line(`${s.seats[m].name}’s ${label} made`, value);
          result.notes[t].push(`${s.seats[m].name}'s ${label} made`);
        } else {
          line(`${s.seats[m].name}’s ${label} missed`, -value);
          line(`${s.tricks[m]} trick${s.tricks[m] > 1 ? 's' : ''} taken on ${label} (bags)`, C.bagPoints * s.tricks[m]);
          bags += s.tricks[m];
          result.notes[t].push(`${s.seats[m].name}'s ${label} missed`);
        }
      }
      s.bags[t] += bags;
      if (s.options.bags) {
        while (s.bags[t] >= C.bagLimit) {
          s.bags[t] -= C.bagLimit;
          line(`${C.bagLimit} bags`, -C.bagPenalty);
          result.notes[t].push(`${C.bagLimit} bags: −${C.bagPenalty}`);
        }
      }
    s.scores[t] += pts;
      result.points[t] = pts;
    }
    result.scores = s.scores.slice();
    result.bagsAfter = s.bags.slice();
    s.history.push(result);

    // Game over: a team reached the target (and leads), or fell to the floor.
    const [a, b] = s.scores;
    const done = ((a >= s.options.target || b >= s.options.target) && a !== b) || a <= C.loseAt || b <= C.loseAt;
    if (done) {
      s.winner = a === b ? null : a > b ? 0 : 1;
      s.phase = 'over';
    } else {
      s.phase = 'handOver';
    }
    s.turn = null;
    events.push({ type: 'hand', result, snap: snapOf(s) });
  }

  // ------------------------------------------------------- computer play

  // Likely tricks from a hand, for bidding.
  function estimateTricks(hand, o) {
    const by = { S: [], H: [], C: [], D: [] };
    for (const c of hand) by[playSuit(c, o)].push(power(c, o));
    const sp = by.S;
    // The three highest spades in the deck (with 2s as spades, those are 2♥ 2♦ 2♣).
    const top = o && o.deuces ? [18, 17, 16] : [14, 13, 12];
    let t = 0;
    if (sp.includes(top[0])) t += 1;
    if (sp.includes(top[1])) t += sp.length >= 2 ? 1 : 0.4;
    if (sp.includes(top[2])) t += sp.length >= 3 ? 0.8 : 0.2;
    if (sp.length > 3) t += (sp.length - 3) * 0.8;
    for (const s of ['H', 'C', 'D']) {
      const r = by[s];
      if (r.includes(14)) t += r.length >= 6 ? 0.6 : 1;
      if (r.includes(13) && r.length >= 2 && r.length <= 5) t += 0.7;
      if (r.includes(12) && r.length >= 3 && r.length <= 4) t += 0.3;
      if (r.length === 0 && sp.length >= 3) t += 0.9;
      if (r.length === 1 && sp.length >= 2 && !r.includes(14)) t += 0.5;
    }
    return t;
  }

  function botBid(s, seat) {
    const hand = s.hands[seat];
    const o = s.options;
    const est = estimateTricks(hand, o);
    const maxSpade = Math.max(0, ...hand.filter((c) => playSuit(c, o) === 'S').map((c) => power(c, o)));
    const highs = hand.filter((c) => power(c, o) >= 13).length;
    if (s.options.nil && s.bids[partner(seat)] !== 'nil' && est <= C.bot.nilMaxTricks && maxSpade <= C.bot.nilMaxSpade && highs === 0) return 'nil';
    let bid = Math.round(est);
    // Don't push the table past 13 by too much.
    const others = s.bids.filter((b) => typeof b === 'number').reduce((a, b) => a + b, 0);
    if (others + bid > 13) bid = Math.max(1, 13 - others);
    const min = s.options.nil ? 1 : 0;
    return Math.max(min, Math.min(13, bid));
  }


  function botPlay(s, seat) {
    const o = s.options;
    const isSpade = (c) => playSuit(c, o) === 'S';
    const lowest = (cards) => cards.slice().sort((a, b) => power(a, o) - power(b, o) || isSpade(a) - isSpade(b))[0];
    const highest = (cards) => cards.slice().sort((a, b) => power(b, o) - power(a, o) || isSpade(b) - isSpade(a))[0];
    const hand = s.hands[seat];
    const legal = legalCards(hand, s.trick, s.spadesBroken, o);
    if (legal.length === 1) return legal[0];
    const p = partner(seat);
    const meNil = s.bids[seat] === 'nil';
    const partnerNil = s.bids[p] === 'nil';
    const t = team(seat);
    const bidders = [t, t + 2].filter((m) => s.bids[m] !== 'nil');
    const need = bidders.reduce((a, m) => a + s.bids[m], 0) - bidders.reduce((a, m) => a + s.tricks[m], 0);

    // Leading
    if (!s.trick.length) {
      if (meNil) return lowest(legal);
      const aces = legal.filter((c) => power(c, o) === 14 && !isSpade(c));
      if (need > 0 && aces.length) return aces[0];
      const nonSpade = legal.filter((c) => !isSpade(c));
      if (nonSpade.length) {
        // Low from the longest side suit.
        const len = (x) => hand.filter((c) => playSuit(c, o) === playSuit(x, o)).length;
        return nonSpade.slice().sort((a, b) => len(b) - len(a) || power(a, o) - power(b, o))[0];
      }
      return need > 0 ? highest(legal) : lowest(legal);
    }

    const ledCard = s.trick[0].card;
    let best = s.trick[0];
    for (const x of s.trick.slice(1)) if (beats(x.card, best.card, o)) best = x;
    const winning = legal.filter((c) => beats(c, best.card, o));
    const losing = legal.filter((c) => !beats(c, best.card, o));
    const last = s.trick.length === 3;

    if (meNil) return losing.length ? highest(losing) : lowest(legal);
    // Cover a partner's Nil: win tricks they might otherwise take.
    if (partnerNil) {
      const partnerPlayed = s.trick.find((x) => x.seat === p);
      if (!partnerPlayed || best.seat === p) return winning.length ? highest(winning) : lowest(legal);
    }
    // Partner already has it: don't waste a card.
    if (best.seat === p && (last || power(best.card, o) >= 13 || (isSpade(best.card) && !isSpade(ledCard)))) return lowest(losing.length ? losing : legal);
    if (need > 0 || (!last && best.seat !== p)) {
      if (winning.length) return lowest(winning);
      return lowest(legal);
    }
    // Bid made: duck to avoid bags.
    return losing.length ? highest(losing) : lowest(legal);
  }

  // Plays computer seats (and away players) until a person's turn or the hand ends.
  function runBots(s, events) {
    for (let guard = 0; guard < 200; guard++) {
      if (s.phase !== 'bid' && s.phase !== 'play') return;
      const seat = s.turn;
      if (!(s.seats[seat].bot || s.auto[seat])) return;
      if (s.phase === 'bid') doBid(s, seat, botBid(s, seat), false, events);
      else doPlay(s, seat, botPlay(s, seat), events);
    }
  }

  // --------------------------------------------------- the framework's API

  const err = (error, message) => ({ ok: false, error, message });

  // `who` is the player's index (online: their seat in the room).
  function act(s, who, action, ctx) {
    if (!action || typeof action !== 'object') return err('bad-action', 'Bad move.');
    const me = s.players[who];
    if (!me) return err('bad-action', 'You’re not at this table.');
    const seat = me.seat;
    const n = clone(s);
    n.opening = null;
    const events = [];
    if (action.type === 'back') {
      // A player who was away is back; the computer stops playing for them.
      n.auto[seat] = false;
      return { ok: true, state: n, events };
    }
    if (action.type === 'next') {
      if (n.phase !== 'handOver') return err('not-between-hands', 'The hand isn’t over.');
      if (ctx && ctx.host === false) return err('not-host', 'The host deals the next hand.');
      n.handNo++;
      n.dealer = (n.dealer + 1) % 4;
      startHand(n);
      events.push({ type: 'deal', snap: snapOf(n) });
      runBots(n, events);
      return { ok: true, state: n, events };
    }
    if (action.type === 'look') {
      if (n.phase !== 'bid' || n.bids[seat] !== null) return err('bad-action', 'Too late for that.');
      n.looked[seat] = true;
      return { ok: true, state: n, events };
    }
    if (n.turn !== seat || n.auto[seat]) return err('not-your-turn', 'It’s not your turn.');
    if (action.type === 'bid') {
      if (n.phase !== 'bid') return err('not-bidding', 'Bidding is over.');
      const bid = action.bid;
      if (action.blind) {
        if (!n.options.blindNil || bid !== 'nil' || n.looked[seat]) return err('bad-bid', 'Blind Nil is bid before looking at your cards.');
      } else if (!bidOptions(n, seat).includes(bid)) {
        return err('bad-bid', 'That’s not a bid.');
      }
      doBid(n, seat, bid, action.blind, events);
      runBots(n, events);
      return { ok: true, state: n, events };
    }
    if (action.type === 'play') {
      if (n.phase !== 'play') return err('not-playing', 'Bidding isn’t done.');
      if (!legalCards(n.hands[seat], n.trick, n.spadesBroken, n.options).includes(action.card)) {
        const led = n.trick.length ? playSuit(n.trick[0].card, n.options) : null;
        if (!n.hands[seat].includes(action.card)) return err('bad-card', 'That card isn’t in your hand.');
        return err('bad-card', led ? 'You have to follow suit.' : 'Spades aren’t broken yet.');
      }
      doPlay(n, seat, action.card, events);
      runBots(n, events);
      return { ok: true, state: n, events };
    }
    return err('bad-action', 'Bad move.');
  }

  // The host skipped an away player: the computer plays for them until they're back.
  function skip(s, who) {
    const n = clone(s);
    const seat = n.players[who].seat;
    n.auto[seat] = true;
    const events = [{ type: 'auto', seat }];
    runBots(n, events);
    return { state: n, events };
  }

  // The person (player index) whose turn it is, or null.
  function turn(s) {
    if (s.phase !== 'bid' && s.phase !== 'play') return null;
    const seat = s.seats[s.turn];
    return seat.bot || s.auto[s.turn] ? null : seat.player;
  }

  const isOver = (s) => s.phase === 'over';

  // What one player may see: their own hand (once they've looked), card
  // counts for everyone else, and never the deck's seed.
  function view(s, who) {
    const v = clone(s);
    delete v.seed;
    const me = s.players[who] ? s.players[who].seat : -1;
    v.you = me;
    v.counts = s.hands.map((h) => h.length);
    v.hand = me >= 0 && s.looked[me] ? s.hands[me].slice() : [];
    delete v.hands;
    if (v.opening) v.opening = v.opening.map((e) => ({ ...e }));
    return v;
  }

  return {
    minPlayers: 1,
    maxPlayers: 4,
    SUITS, suit, rank, playSuit, power, team, partner, sortHand, deal, options, seatsFor, setup,
    trickWinner, beats, legalCards, bidOptions, estimateTricks, botBid, botPlay, act, skip, turn, isOver, view,
  };
});
