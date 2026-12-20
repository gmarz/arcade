// Floor Is Lava: every tunable number lives here. Rebalance the game by
// editing this file; you shouldn't need to read the game logic.
//
// Units: distances are pixels on the 1280x720 game screen, times are seconds,
// speeds are pixels per second. Screen y grows downward, so a smaller "top"
// means higher up.
(function (root) {
  'use strict';

  const CONFIG = {
    storageKey: 'floorislava.save',
    muteKey: 'floorislava.muted',

    view: {
      width: 1280,
      height: 720,
      lavaY: 610,          // the lava surface
      playerScreenX: 0.22, // where the runner sits across the screen (0 = left edge)
    },

    // The runner's movement. The jump: pressing launches at jumpVelocity;
    // holding the button lowers gravity (holdGravityScale) for up to
    // maxHoldTime, so a tap is a small hop and a full hold is a high, long jump.
    physics: {
      step: 1 / 120,          // fixed physics step (the verifier uses the same one)
      gravity: 2600,
      jumpVelocity: 620,
      holdGravityScale: 0.3,
      maxHoldTime: 0.26,
      maxFallSpeed: 1500,
      coyoteTime: 0.1,        // a jump just after running off an edge still works
      jumpBuffer: 0.12,       // a jump pressed just before landing fires on landing
    },

    player: {
      footHalfWidth: 11,  // how far each side of the runner's center still stands on an edge
      bodyHalfWidth: 15,  // for running into the side of taller furniture
      height: 52,
      sinkDepth: 12,      // how far below the lava surface counts as "in"
    },

    flow: {
      deathPause: 0.45,   // the sizzle before an instant restart
    },

    // Layout rules shared by every level.
    world: {
      startWidth: 620,    // the couch you start on
      startX: 140,        // where the runner starts on it
      startTop: 500,
      finishWidth: 560,   // the staircase at the end; the finish is partway onto it
      finishInset: 170,
      topMin: 330,        // highest a landing spot can be
      topMax: 545,        // lowest a landing spot can be
      minClearance: 46,   // smallest gap between two objects, even when they slide together
    },

    // What the verifier (tests/verify.js) demands of every level.
    fairness: {
      reachMargin: 0.92,     // the widest gap, at its worst moment, must be within this share of the longest jump
      minWindowMs: 40,       // every jump needs at least this long a window of good takeoff moments
      firstLevelWindowMs: 120, // level 1's tightest jump, so a first-timer clears it in a try or two
      minSecondsAhead: 1.6,  // the screen ahead of the runner shows at least this much time of running
      seconds: [30, 60],     // a clean run of each level takes this long
    },

    // The 15 levels. Each is generated from its seed, so the layout is the same
    // every attempt (change the seed for a different layout with the same rules).
    //   speed     run speed
    //   seconds   roughly how long a clean run takes
    //   gap       gap size as a share of the longest jump at this speed and
    //             height, measured at the moving objects' worst moment, [min, max]
    //   width     landing spot width, [min, max]
    //   rise/drop how much higher/lower the next object can be
    //   moving    share of objects that move, how far (amp) and how fast (period)
    //   sinking   share of objects that sink: delay after landing, then sink speed
    levels: [
      { name: 'Couch Cruise', seed: 101, speed: 290, seconds: 32, gap: [0.16, 0.42], width: [420, 600], rise: 0, drop: 0 },
      { name: 'Hop and Hold', seed: 202, speed: 295, seconds: 34, gap: [0.22, 0.6], width: [380, 540], rise: 24, drop: 24 },
      { name: 'Long Jumps', seed: 303, speed: 305, seconds: 36, gap: [0.3, 0.72], width: [340, 500], rise: 30, drop: 30 },

      { name: 'Up the Bookshelf', seed: 404, speed: 325, seconds: 38, gap: [0.3, 0.7], width: [250, 420], rise: 80, drop: 100 },
      { name: 'Stepping Stools', seed: 505, speed: 340, seconds: 40, gap: [0.36, 0.76], width: [185, 330], rise: 100, drop: 120 },
      { name: 'Coffee Table Climb', seed: 606, speed: 355, seconds: 42, gap: [0.42, 0.8], width: [160, 300], rise: 115, drop: 135 },

      { name: 'Rolling Ottomans', seed: 707, speed: 350, seconds: 42, gap: [0.3, 0.66], width: [220, 360], rise: 50, drop: 60,
        moving: { chance: 0.45, axes: ['x'], amp: [40, 70], period: [2.4, 3.2] } },
      { name: 'Springy Seats', seed: 808, speed: 360, seconds: 44, gap: [0.32, 0.7], width: [185, 315], rise: 60, drop: 70,
        moving: { chance: 0.55, axes: ['x', 'y'], amp: [45, 75], period: [2.2, 3.0] } },
      { name: 'Everything Moves', seed: 909, speed: 370, seconds: 46, gap: [0.36, 0.74], width: [180, 320], rise: 70, drop: 80,
        moving: { chance: 0.7, axes: ['x', 'y'], amp: [55, 90], period: [2.0, 2.8] } },

      { name: 'Soggy Pillows', seed: 1010, speed: 360, seconds: 44, gap: [0.32, 0.68], width: [210, 340], rise: 60, drop: 70,
        sinking: { chance: 0.4, delay: 0.7, speed: 90 } },
      { name: 'Keep Moving', seed: 1111, speed: 370, seconds: 46, gap: [0.36, 0.72], width: [190, 320], rise: 70, drop: 80,
        sinking: { chance: 0.55, delay: 0.55, speed: 100 } },
      { name: 'Melting Fort', seed: 1212, speed: 380, seconds: 48, gap: [0.4, 0.76], width: [170, 300], rise: 80, drop: 90,
        sinking: { chance: 0.7, delay: 0.45, speed: 115 } },

      { name: 'Living Room Gauntlet', seed: 1313, speed: 395, seconds: 50, gap: [0.42, 0.8], width: [140, 270], rise: 90, drop: 110,
        moving: { chance: 0.4, axes: ['x', 'y'], amp: [50, 85], period: [2.0, 2.8] },
        sinking: { chance: 0.35, delay: 0.45, speed: 115 } },
      { name: 'No Floor Anywhere', seed: 1414, speed: 410, seconds: 52, gap: [0.45, 0.82], width: [125, 230], rise: 100, drop: 120,
        moving: { chance: 0.45, axes: ['x', 'y'], amp: [55, 90], period: [1.9, 2.6] },
        sinking: { chance: 0.4, delay: 0.4, speed: 120 } },
      { name: 'The Whole House', seed: 1515, speed: 425, seconds: 56, gap: [0.48, 0.85], width: [120, 230], rise: 110, drop: 130,
        moving: { chance: 0.5, axes: ['x', 'y'], amp: [60, 95], period: [1.8, 2.5] },
        sinking: { chance: 0.45, delay: 0.38, speed: 125 } },
    ],
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
  else root.LAVA_CONFIG = CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
