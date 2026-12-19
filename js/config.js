// =============================================================================
// Home Run Derby Pro 2027: every tunable number is in this one object.
// Rebalance the game here; you shouldn't need to touch any other file.
// Units: feet, seconds, mph, degrees, unless a name says otherwise.
// =============================================================================
const CONFIG = {
  round: {
    maxPitches: 25,          // pitches per round
    timeLimitSec: 120,       // round clock (starts on the first pitch)
  },

  pacing: {
    introSec: 1.6,           // "get ready" pause before the first pitch
    windupSec: 0.9,          // pitcher windup before the ball is released
    autoNextSec: 0.9,        // pause before the next pitch is thrown automatically
    afterMissSec: 0.45,      // how long a missed ball keeps travelling before the pitch resolves
    contactHoldSec: 0.35,    // batter-view beat after contact before cutting to the field view
    flightPlaybackSpeed: 2.4,// field-view animation speed (higher = shorter cutaway)
    minFlightViewSec: 1.1,   // shortest field-view cutaway
    landedHoldSec: 0.7,      // field view holds on the landing spot this long
    endOfRoundDelaySec: 1.2, // pause before the results screen
  },

  pitch: {
    // Real flight time is distance / speed (~0.4 s at 95 mph). That is too fast
    // for a mouse, so every pitch is slowed by timeScale × the pitcher's tempo.
    timeScale: 2.0,
    releaseDistanceFt: 55,   // release point to front of the plate
    releaseHeightFt: 6.0,
    releaseSideFt: 1.9,      // release point's distance off center, toward the arm side
    mphJitter: 0.8,          // ± random variation on each pitch's speed
    gravityArcScale: 1.0,    // how much the visible path arcs (visual only)
    zone: {                  // strike zone as seen from behind the plate
      halfWidthFt: 0.83,     // half of a 17" plate plus a ball width
      bottomFt: 1.5,
      topFt: 3.5,
    },
    maxLocationSpread: 1.15, // hard cap: pitches never land farther out than this (1 = zone edge)
  },

  // Movement is in inches as seen by the batter. hBreakIn > 0 = toward the
  // pitcher's arm side, vBreakIn > 0 = rides up. lateness > 1 makes the break
  // happen late (2 = gradual, 3+ = sharp, late bite). zBias aims the pitch up
  // (+) or down (-) in the zone, as a fraction of half the zone height.
  pitchTypes: {
    fourseam:  { name: 'Four-Seam', hBreakIn: 4,   vBreakIn: 4,   lateness: 2.0, zBias: 0.30 },
    sinker:    { name: 'Sinker',    hBreakIn: 11,  vBreakIn: -6,  lateness: 2.4, zBias: -0.30 },
    cutter:    { name: 'Cutter',    hBreakIn: -5,  vBreakIn: 0,   lateness: 3.0, zBias: 0.00 },
    changeup:  { name: 'Changeup',  hBreakIn: 10,  vBreakIn: -10, lateness: 2.6, zBias: -0.40 },
    splitter:  { name: 'Splitter',  hBreakIn: 4,   vBreakIn: -15, lateness: 3.2, zBias: -0.45 },
    splinker:  { name: 'Splinker',  hBreakIn: 12,  vBreakIn: -13, lateness: 3.0, zBias: -0.40 },
    slider:    { name: 'Slider',    hBreakIn: -7,  vBreakIn: -6,  lateness: 3.0, zBias: -0.20 },
    sweeper:   { name: 'Sweeper',   hBreakIn: -16, vBreakIn: -2,  lateness: 2.8, zBias: -0.10 },
    curveball: { name: 'Curveball', hBreakIn: -6,  vBreakIn: -20, lateness: 2.6, zBias: -0.35 },
  },

  assist: {
    // Flash where the pitch will cross the plate during the windup; it vanishes
    // on release. A pitcher can override this with previewLocation: true/false.
    previewLocation: true,
    previewBlinkHz: 4,       // flashes per second
  },

  hit: {
    latencyCompSec: 0.030,   // subtracted from every swing to offset display/input lag
    contactWindowSec: 0.120, // |timing error| beyond this is a whiff
    foulWindowSec: 0.075,    // |timing error| beyond this (but inside contact) is foul
    contactRadiusZFt: 0.30,  // vertical miss distance (sweet spot to ball center)
    contactRadiusXFt: 0.55,  // horizontal miss distance (the bat is long)
    idealLaunchDeg: 29,      // launch angle when the sweet spot is dead on the ball
    launchRangeDeg: 30,      // launch change at the edge of vertical contact
    minExitMph: 60,
    maxExitMph: 110,         // exit velocity of a perfect swing
    timingPenalty: 1.10,     // how much timing error costs exit velocity
    verticalPenalty: 0.40,   // how much vertical error costs exit velocity
    horizontalPenalty: 0.30, // how much horizontal error costs exit velocity
    sweetSpotMarginFt: 0.6,  // how far outside the zone the sweet spot can move
  },

  flight: {
    carryDivisor: 26.9,      // carry = exitMph² / carryDivisor × angleFactor (105 mph @ ideal ≈ 410 ft)
    bestCarryDeg: 28,        // launch angle with the most carry
    lowAngleFalloff: 2.4,    // carry falloff per degree below bestCarryDeg (steeper = fewer HR liners)
    highAngleFalloff: 1.4,   // carry falloff per degree above bestCarryDeg
    groundBallMaxDeg: 10,    // below this launch angle it's a grounder (never a HR)
    popUpMinDeg: 50,         // above this launch angle it's called a pop-up
    groundBallFtPerMph: 1.4, // how far grounders roll in the field view
  },

  park: {
    lineFt: 330,             // fence distance down each foul line
    centerFt: 400,           // fence distance to straightaway center
    foulLineDeg: 45,         // spray angle of the foul lines
  },

  // Difficulty knobs per pitcher:
  //   tempo        multiplies flight time (lower = less reaction time)
  //   movement     multiplies every pitch's break
  //   spread       how far from the middle pitches are located (1 = zone edges)
  //   revealPitch  show the pitch type during the windup (easier)
  //   previewLocation  (optional) overrides assist.previewLocation for this pitcher
  //   arsenal      pitch, speed, and how often it's thrown (weights are relative)
  pitchers: [
    { id: 'webb', name: 'Logan Webb', throws: 'R', target: 10,
      tempo: 1.30, movement: 0.45, spread: 0.45, revealPitch: true,
      arsenal: [
        { type: 'sinker', mph: 92, weight: 6 },
        { type: 'changeup', mph: 87, weight: 2 },
        { type: 'sweeper', mph: 85, weight: 2 },
      ] },
    { id: 'sale', name: 'Chris Sale', throws: 'L', target: 10,
      tempo: 1.18, movement: 0.60, spread: 0.60, revealPitch: true,
      arsenal: [
        { type: 'fourseam', mph: 95, weight: 5 },
        { type: 'slider', mph: 80, weight: 3 },
        { type: 'changeup', mph: 87, weight: 2 },
      ] },
    { id: 'yamamoto', name: 'Yoshinobu Yamamoto', throws: 'R', target: 9,
      tempo: 1.10, movement: 0.72, spread: 0.70, revealPitch: true,
      arsenal: [
        { type: 'fourseam', mph: 95, weight: 4 },
        { type: 'splitter', mph: 90, weight: 3 },
        { type: 'curveball', mph: 78, weight: 3 },
      ] },
    { id: 'crochet', name: 'Garrett Crochet', throws: 'L', target: 9,
      tempo: 1.04, movement: 0.80, spread: 0.78, revealPitch: false,
      arsenal: [
        { type: 'fourseam', mph: 97, weight: 5 },
        { type: 'cutter', mph: 91, weight: 3 },
        { type: 'sweeper', mph: 84, weight: 2 },
      ] },
    { id: 'wheeler', name: 'Zack Wheeler', throws: 'R', target: 8,
      tempo: 0.99, movement: 0.88, spread: 0.85, revealPitch: false,
      arsenal: [
        { type: 'fourseam', mph: 96, weight: 4 },
        { type: 'sinker', mph: 95, weight: 2 },
        { type: 'sweeper', mph: 83, weight: 2 },
        { type: 'curveball', mph: 80, weight: 2 },
      ] },
    { id: 'skenes', name: 'Paul Skenes', throws: 'R', target: 8,
      tempo: 0.95, movement: 0.95, spread: 0.92, revealPitch: false,
      arsenal: [
        { type: 'fourseam', mph: 98, weight: 4 },
        { type: 'splinker', mph: 94, weight: 3 },
        { type: 'sweeper', mph: 84, weight: 2 },
        { type: 'changeup', mph: 87, weight: 1 },
      ] },
    { id: 'ohtani', name: 'Shohei Ohtani', throws: 'R', target: 7,
      tempo: 0.91, movement: 1.02, spread: 0.98, revealPitch: false,
      arsenal: [
        { type: 'fourseam', mph: 98, weight: 3 },
        { type: 'sweeper', mph: 85, weight: 3 },
        { type: 'splitter', mph: 89, weight: 2 },
        { type: 'cutter', mph: 91, weight: 2 },
      ] },
    { id: 'skubal', name: 'Tarik Skubal', throws: 'L', target: 6,
      tempo: 0.88, movement: 1.08, spread: 1.05, revealPitch: false,
      arsenal: [
        { type: 'fourseam', mph: 98, weight: 3 },
        { type: 'changeup', mph: 80, weight: 3 },
        { type: 'sinker', mph: 97, weight: 2 },
        { type: 'slider', mph: 89, weight: 2 },
      ] },
  ],

  // Batter-view camera. Change these only if you want a different look.
  view: {
    width: 1280,
    height: 720,
    cameraBackFt: 8,         // camera distance behind the plate
    cameraHeightFt: 4,
    focalPx: 880,
    horizonY: 250,
    moundDistanceFt: 60.5,
    ballRadiusFt: 0.15,      // drawn slightly larger than real (0.12) for visibility
    fieldViewPxPerFt: 1.3,
  },

  music: {
    enabled: true,           // background music during a round (starts on the first pitch)
    volume: 0.35,            // music level; sound effects are at 1
    bpm: 118,
    duckOnHomeRun: 0.4,      // music dips to this fraction while the crowd cheers
  },

  versus: {
    minPlayers: 2,
    maxPlayers: 4,           // the most players in a Player vs Player match
    nameMaxLength: 14,
    pitchCountStep: 5,       // pitches-per-turn choices go up in this step, to round.maxPitches
  },

  storageKey: 'hrdp2027.save.v1',
  versusStorageKey: 'hrdp2027.versus.v1',
};

if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
