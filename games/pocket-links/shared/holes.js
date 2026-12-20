// Pocket Links: the nine holes, as plain data. Loads as a browser script
// (window.LINKS_HOLES) and as a Node module.
//
// Coordinates are yards, looking down on the hole: x runs from the tee toward
// the green, y is across (negative is left when you face the green).
//   tee, pin        [x, y]
//   fairway         strips: a center line of points and a width
//   bounds          strips the same way; outside all of them is out of bounds
//   green           an ellipse { x, y, rx, ry, rot (radians) }
//   slope           optional, on the green: downhill direction in degrees
//                   (0 = toward +x, 90 = toward +y) and strength (yards/s²)
//   sand, water     ellipses, or { poly: [[x, y], ...] }
//   trees           single trees [x, y], and rows { from, to, every }
(function (root) {
  'use strict';

  const HOLES = [
    {
      name: 'Opening Drive', par: 4,
      tee: [0, 0], pin: [372, 0],
      fairway: [{ points: [[22, 0], [352, 0]], width: 42 }],
      bounds: [{ points: [[-25, 0], [410, 0]], width: 160 }],
      green: { x: 374, y: 0, rx: 20, ry: 15 },
      sand: [{ x: 250, y: 30, rx: 14, ry: 8 }, { x: 393, y: -19, rx: 10, ry: 7, rot: 0.4 }],
      water: [],
      trees: [{ from: [40, -64], to: [400, -64], every: 32 }, { from: [40, 64], to: [400, 64], every: 32 }],
    },
    {
      name: 'Lake Carry', par: 3,
      tee: [0, 0], pin: [165, -6],
      fairway: [{ points: [[136, -4], [150, -5]], width: 30 }],
      bounds: [{ points: [[-20, 0], [200, 0]], width: 130 }],
      green: { x: 167, y: -6, rx: 17, ry: 13 },
      slope: { angle: 200, strength: 0.3 },
      sand: [{ x: 183, y: 12, rx: 9, ry: 6 }],
      water: [{ x: 92, y: 0, rx: 44, ry: 44 }],
      trees: [{ from: [20, -50], to: [190, -50], every: 30 }, { from: [20, 50], to: [190, 50], every: 30 }],
    },
    {
      // Cut the corner over the pond with a driver to reach the second fairway, or play it safe around.
      name: 'The Gamble', par: 5,
      tee: [0, 0], pin: [436, -240],
      fairway: [{ points: [[22, 0], [190, 0], [320, -130], [420, -225]], width: 40 }],
      bounds: [{ points: [[-25, 0], [200, 0], [330, -140], [460, -265]], width: 190 }],
      green: { x: 438, y: -242, rx: 20, ry: 16, rot: -0.8 },
      sand: [{ x: 338, y: -165, rx: 12, ry: 8, rot: -0.8 }, { x: 456, y: -222, rx: 10, ry: 7 }],
      water: [{ x: 150, y: -50, rx: 42, ry: 18, rot: -0.15 }],
      trees: [[205, -32], [214, -50], [196, -64], [228, -68], { from: [40, 44], to: [230, 44], every: 30 }, { from: [260, 40], to: [450, -150], every: 30 }],
    },
    {
      name: 'Right Turn', par: 4,
      tee: [0, 0], pin: [345, 112],
      fairway: [{ points: [[22, 0], [235, 0], [330, 95]], width: 38 }],
      bounds: [{ points: [[-25, 0], [240, 0], [365, 128]], width: 170 }],
      green: { x: 347, y: 114, rx: 18, ry: 14, rot: 0.8 },
      slope: { angle: 300, strength: 0.35 },
      sand: [{ x: 262, y: -28, rx: 16, ry: 8 }, { x: 366, y: 96, rx: 9, ry: 6 }],
      water: [],
      trees: [[230, 55], [245, 72], [215, 72], [205, 45], { from: [40, -55], to: [300, -55], every: 32 }, { from: [40, 48], to: [180, 48], every: 32 }],
    },
    {
      name: 'Lakeside', par: 4,
      tee: [0, 0], pin: [330, -6],
      fairway: [{ points: [[22, 0], [312, -4]], width: 36 }],
      bounds: [{ points: [[-25, 0], [360, 0]], width: 160 }],
      green: { x: 332, y: -6, rx: 18, ry: 14 },
      sand: [{ x: 322, y: -27, rx: 11, ry: 7 }, { x: 200, y: -29, rx: 14, ry: 7 }],
      water: [{ x: 230, y: 54, rx: 135, ry: 25 }],
      trees: [{ from: [30, -58], to: [350, -58], every: 30 }],
    },
    {
      name: 'Long Haul', par: 5,
      tee: [0, 0], pin: [500, 2],
      fairway: [{ points: [[22, 0], [480, 0]], width: 44 }],
      bounds: [{ points: [[-25, 0], [535, 0]], width: 160 }],
      green: { x: 502, y: 2, rx: 22, ry: 16 },
      slope: { angle: 90, strength: 0.3 },
      sand: [{ x: 300, y: -12, rx: 10, ry: 7 }, { x: 306, y: 14, rx: 10, ry: 7 }, { x: 481, y: 23, rx: 12, ry: 7 }, { x: 521, y: -17, rx: 9, ry: 6 }],
      water: [],
      trees: [{ from: [40, -60], to: [520, -60], every: 34 }, { from: [40, 60], to: [520, 60], every: 34 }],
    },
    {
      name: 'Left Hook', par: 4,
      tee: [0, 0], pin: [350, -124],
      fairway: [{ points: [[22, 0], [240, 0], [335, -105]], width: 38 }],
      bounds: [{ points: [[-25, 0], [245, 0], [372, -148]], width: 170 }],
      green: { x: 352, y: -126, rx: 18, ry: 15, rot: -0.8 },
      sand: [{ x: 268, y: 27, rx: 15, ry: 8 }, { x: 333, y: -143, rx: 9, ry: 6 }],
      water: [{ x: 212, y: -62, rx: 22, ry: 15 }],
      trees: [[250, -42], [266, -58], [236, -36], { from: [40, -50], to: [190, -50], every: 30 }, { from: [40, 50], to: [300, 50], every: 32 }],
    },
    {
      name: 'Sand Trap', par: 3,
      tee: [0, 0], pin: [140, 0],
      fairway: [{ points: [[108, 0], [124, 0]], width: 26 }],
      bounds: [{ points: [[-20, 0], [180, 0]], width: 110 }],
      green: { x: 142, y: 0, rx: 15, ry: 12 },
      slope: { angle: 160, strength: 0.25 },
      sand: [{ x: 124, y: -16, rx: 10, ry: 7 }, { x: 124, y: 16, rx: 10, ry: 7 }, { x: 161, y: 0, rx: 7, ry: 11 }],
      water: [],
      trees: [{ from: [20, -42], to: [170, -42], every: 28 }, { from: [20, 42], to: [170, 42], every: 28 }],
    },
    {
      name: 'Home', par: 4,
      tee: [0, 0], pin: [362, 74],
      fairway: [{ points: [[22, 0], [250, 0], [345, 62]], width: 40 }],
      bounds: [{ points: [[-25, 0], [255, 0], [395, 95]], width: 170 }],
      green: { x: 364, y: 76, rx: 20, ry: 15, rot: 0.55 },
      slope: { angle: 20, strength: 0.3 },
      sand: [{ x: 379, y: 57, rx: 9, ry: 6 }, { x: 262, y: -27, rx: 14, ry: 8 }],
      water: [{ x: 330, y: 102, rx: 24, ry: 13, rot: 0.5 }],
      trees: [[240, 48], [225, 62], [256, 64], { from: [40, -55], to: [380, -55], every: 32 }],
    },
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = HOLES;
  else root.LINKS_HOLES = HOLES;
})(typeof window !== 'undefined' ? window : globalThis);
