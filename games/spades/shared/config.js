// Spades: every tunable number lives here. Loads as a browser script
// (window.SPADES_CONFIG) and as a Node module (the server uses it too).
(function (root) {
  'use strict';

  const CONFIG = {
    storageKey: 'spades.stats',
    muteKey: 'spades.muted',
    namesKey: 'spades.names',

    // Rules the host (or the solo player) can change before the game.
    targets: [250, 300, 500],
    defaults: { target: 500, nil: true, blindNil: false, bags: true, teams: 'partners', deuces: false },
    // deuces: "2s are spades": all four 2s play as the highest spades, 2♥ 2♦ 2♣ 2♠, then A♠.

    loseAt: -200,          // a team this low loses
    trickPoints: 10,       // per trick bid, when the team makes its bid
    bagPoints: 1,          // per trick over the bid (a "bag")
    bagLimit: 10,          // every this many bags...
    bagPenalty: 100,       // ...costs this many points (when bags are on)
    nilPoints: 100,        // Nil made (+) or missed (−)
    blindNilPoints: 200,   // Blind Nil, bid before seeing your cards

    // Computer players.
    botNames: ['Rosie', 'Rex', 'Ruby', 'Remy'],
    // How a computer counts likely tricks when bidding.
    bot: {
      nilMaxTricks: 1.1,   // bids Nil when its hand looks this weak...
      nilMaxSpade: 9,      // ...and its highest spade is no higher than this (9 = nine)
    },

    // Animation pacing in the browser (doesn't change results).
    pace: { play: 0.42, bid: 0.55, trickHold: 0.95, sweep: 0.35 },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
  else root.SPADES_CONFIG = CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
