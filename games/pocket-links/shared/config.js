// Pocket Links: every tunable number lives here. Rebalance the game by editing
// this file; you shouldn't need to read the game logic. Loads as a browser
// script (window.LINKS_CONFIG) and as a Node module (the server uses it too).
//
// Units: yards, seconds, and miles per hour for wind.
(function (root) {
  'use strict';

  const CONFIG = {
    storageKey: 'pocketlinks.best',
    muteKey: 'pocketlinks.muted',
    maxPlayers: 4,
    pickupStrokes: 10,      // reach this many on a hole and you pick up with this score
    penaltyStrokes: 1,      // water and out of bounds
    ballColors: ['#ffffff', '#ffd23f', '#ff6b6b', '#5ec8ff'],

    // Full-shot carry with a perfect, full swing from the fairway, in yards.
    //   roll     how far it runs after landing on fairway, as a share of carry
    //   window   accuracy window on the meter (share of the meter's length);
    //            bigger is more forgiving
    //   apex     how high the ball flies (for drawing and trees)
    clubs: [
      { id: 'driver', name: 'Driver', carry: 250, roll: 0.1, window: 0.03, apex: 32 },
      { id: '3w', name: '3 wood', carry: 220, roll: 0.08, window: 0.035, apex: 30 },
      { id: '5i', name: '5 iron', carry: 180, roll: 0.05, window: 0.045, apex: 30 },
      { id: '7i', name: '7 iron', carry: 150, roll: 0.035, window: 0.055, apex: 32 },
      { id: '9i', name: '9 iron', carry: 120, roll: 0.025, window: 0.065, apex: 34 },
      { id: 'pw', name: 'Pitching wedge', carry: 100, roll: 0.015, window: 0.075, apex: 34 },
      { id: 'sw', name: 'Sand wedge', carry: 70, roll: 0.008, window: 0.085, apex: 30 },
      { id: 'putter', name: 'Putter', putter: true },
    ],
    driverOnlyFromTee: true, // the club picker only suggests the driver on the tee (you can still choose it)

    // Accuracy: missing the center mark by one accuracy window turns the shot
    // this many degrees; it grows in proportion to the miss, up to the max.
    accuracy: { degreesPerWindow: 3, maxMissDegrees: 28 },

    // The swing meter: seconds for the needle to cross the full meter, and how
    // far past the center mark it goes before the swing counts as a full miss.
    meter: { powerSeconds: 1.15, accuracySeconds: 1.0, overshoot: 0.14, puttSeconds: 1.6 },

    // How each lie changes a shot.
    //   distance  share of the club's carry
    //   window    share of the club's accuracy window
    //   roll      share of the club's roll when the ball lands here
    //   friction  how quickly a rolling ball slows here (yards/s²)
    lies: {
      tee: { name: 'Tee', distance: 1, window: 1, roll: 1, friction: 5 },
      fairway: { name: 'Fairway', distance: 1, window: 1, roll: 1, friction: 5 },
      rough: { name: 'Rough', distance: 0.82, window: 0.7, roll: 0.35, friction: 16 },
      sand: { name: 'Sand', distance: 0.45, sandWedgeDistance: 0.9, window: 0.85, roll: 0, friction: 80 },
      green: { name: 'Green', distance: 1, window: 1, roll: 0.55, friction: 1.25 },
    },

    // Wind for each hole: a random direction and a speed in this range. It only
    // pushes the ball in the air: drift = mph × drift × (carry / 100) yards.
    wind: { minMph: 0, maxMph: 12, drift: 0.55 },

    // Greens and putting.
    //   puttMaxSpeed   a full-power putt's starting speed; with the green's
    //                  friction that's (puttMaxSpeed² / 2 / friction) yards on flat
    //   cupRadius      how close the ball's center must pass to drop
    //   captureSpeed   fastest a ball can be moving and still drop; faster rolls over
    //   lipSlowdown    what's left of a ball's speed after rolling over the cup
    green: { puttMaxSpeed: 8.4, cupRadius: 0.22, captureSpeed: 2.6, lipSlowdown: 0.75, fringe: 3 },

    // Trees: a ball in the air below this height stops when it reaches one and
    // drops at its base.
    trees: { height: 14, radius: 5 },

    // Animation timing (doesn't change results).
    flight: { baseSeconds: 1.1, secondsPerYard: 0.0045 },
    rollStep: 1 / 60,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
  else root.LINKS_CONFIG = CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
