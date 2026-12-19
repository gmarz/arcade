// =============================================================================
// Home Run Derby Pro 2027: every tunable number is in this one object.
// Rebalance the game here; you shouldn't need to touch any other file.
// Units: feet, seconds, mph, degrees, unless a name says otherwise.
// =============================================================================
const CONFIG = {
  round: {
    maxPitches: 25,          // pitches per round (there's no clock)
    endWhenOutOfReach: true, // Pitcher Challenge: end the round once the target can't be reached
  },

  pacing: {
    introSec: 1.6,           // "get ready" pause before the first pitch
    windupSec: 0.9,          // pitcher windup before the ball is released
    autoNextSec: 0.9,        // pause before the next pitch is thrown automatically (N skips it)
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
    twoseam:   { name: 'Two-Seam',  hBreakIn: 14,  vBreakIn: -4,  lateness: 2.6, zBias: -0.20 },
    screwball: { name: 'Screwball', hBreakIn: 13,  vBreakIn: -11, lateness: 3.0, zBias: -0.35 },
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

  // Pitcher Challenge home runs earn points (kept even if you lose the round):
  // perHomeRun at fromFt, plus perFt for every foot beyond. 330 ft ≈ 10, 450 ft ≈ 34.
  points: {
    perHomeRun: 10,
    fromFt: 330,
    perFt: 0.2,
    minPerHomeRun: 10,
  },

  // Bats, bought in this order with points (the first is free). Each one helps:
  //   barrel       scales the contact area (bigger = harder to whiff)
  //   forgiveness  divides the exit-velocity cost of a miss-hit (bigger = more forgiving)
  //   powerMph     added to a perfect swing's exit velocity (more carry on everything)
  // Timing windows don't change. metal: a ping instead of a crack.
  // look: colors for drawing (better bats look cooler).
  // Player vs Player always uses the first bat, so it's fair.
  bats: [
    { id: 'wood', name: 'Wood Bat', cost: 0, barrel: 1.00, forgiveness: 1.00, powerMph: 0,
      metal: false, blurb: 'Good old ash. Where everybody starts.',
      look: { barrel: ['#d9a86c', '#c8935a', '#a87444'], handle: '#c8935a', grip: '#7a5130', bands: [], outline: '#7a5130' } },
    { id: 'catx', name: 'Marucci CATX', cost: 300, barrel: 1.02, forgiveness: 1.04, powerMph: 0.4,
      metal: true, blurb: 'Smooth, balanced, and easy to square up.',
      look: { barrel: ['#4a4a52', '#1c1c22', '#0c0c10'], handle: '#2a2a30', grip: '#f2f2f2', bands: ['#d4af37', '#d4af37'], outline: '#000000', shine: 0.35 } },
    { id: 'slugger', name: 'Louisville Slugger', cost: 700, barrel: 1.04, forgiveness: 1.09, powerMph: 0.9,
      metal: true, blurb: 'A legend in a new alloy. More pop off the barrel.',
      look: { barrel: ['#f4f6f8', '#b9c2cc', '#7d8894'], handle: '#9aa4ae', grip: '#c8102e', bands: ['#c8102e', '#ffffff', '#c8102e'], outline: '#4d5560', shine: 0.6 } },
    { id: 'icon', name: 'Rawlings Icon', cost: 1300, barrel: 1.07, forgiveness: 1.14, powerMph: 1.4,
      metal: true, blurb: 'Two-piece composite. Big sweet spot, big hits.',
      look: { barrel: ['#ff3b3b', '#c0001a', '#5e000d'], handle: '#1a1a1a', grip: '#1a1a1a', bands: ['#ffffff', '#111111', '#ffffff'], outline: '#2a0006', shine: 0.5, glow: 'rgba(255,60,60,0.45)' } },
    { id: 'hypefire', name: 'Easton Hype Fire', cost: 2200, barrel: 1.09, forgiveness: 1.19, powerMph: 1.9,
      metal: true, blurb: 'Hot right out of the wrapper. Leaves a trail of fire.',
      look: { barrel: ['#fff27a', '#ff9a1f', '#e3260b'], handle: '#2b0d02', grip: '#ff6a00', bands: ['#2b0d02', '#ffd24a'], outline: '#6b1600', shine: 0.5, glow: 'rgba(255,140,30,0.75)', trail: 'fire' } },
    { id: 'tank', name: 'Soldier Tank', cost: 3500, barrel: 1.12, forgiveness: 1.25, powerMph: 2.5,
      metal: true, blurb: 'The biggest barrel there is. Pure power.',
      look: { barrel: ['#d6fff0', '#2ee88a', '#07502c'], handle: '#0d0f12', grip: '#39ff88', bands: ['#0d0f12', '#b8fffb', '#0d0f12'], outline: '#00ff9c', shine: 0.85, glow: 'rgba(57,255,160,1)', trail: 'electric', pulse: true } },
  ],

  // Two rosters, each its own 8-level ladder (easiest first, final boss last).
  // Difficulty knobs per pitcher:
  //   tempo        multiplies flight time (lower = less reaction time)
  //   movement     multiplies every pitch's break
  //   spread       how far from the middle pitches are located (1 = zone edges)
  //   previewLocation  (optional) overrides assist.previewLocation for this pitcher
  //   previewFuzzIn  how rough the location preview is: it's centered up to this
  //                many inches from the real spot (0 = exact). Main difficulty lever.
  //   releaseHeightFt / releaseSideFt  (optional) override pitch.release* for a
  //                arm slot, e.g. a sidearm thrower
  //   rank         (Hall of Fame) all-time rank shown on the card, 1 = greatest
  //   arsenal      pitch, speed, and how often it's thrown (weights are relative)
  rosters: [
    { id: 'current', name: "Today's Aces", short: 'ACES', blurb: 'Start here, then take on the legends.', badge: "TODAY'S ACES CHAMPION", pitchers: [
        { id: 'webb', name: 'Logan Webb', throws: 'R', target: 10,
          tempo: 1.30, movement: 0.45, spread: 0.45, previewFuzzIn: 0,
          arsenal: [
            { type: 'sinker', mph: 92, weight: 6 },
            { type: 'changeup', mph: 87, weight: 2 },
            { type: 'sweeper', mph: 85, weight: 2 },
          ] },
        { id: 'sale', name: 'Chris Sale', throws: 'L', target: 10,
          tempo: 1.18, movement: 0.60, spread: 0.60, previewFuzzIn: 1,
          arsenal: [
            { type: 'fourseam', mph: 95, weight: 5 },
            { type: 'slider', mph: 80, weight: 3 },
            { type: 'changeup', mph: 87, weight: 2 },
          ] },
        { id: 'yamamoto', name: 'Yoshinobu Yamamoto', throws: 'R', target: 9,
          tempo: 1.10, movement: 0.72, spread: 0.70, previewFuzzIn: 1.5,
          arsenal: [
            { type: 'fourseam', mph: 95, weight: 4 },
            { type: 'splitter', mph: 90, weight: 3 },
            { type: 'curveball', mph: 78, weight: 3 },
          ] },
        { id: 'crochet', name: 'Garrett Crochet', throws: 'L', target: 9,
          tempo: 1.04, movement: 0.80, spread: 0.78, previewFuzzIn: 2,
          arsenal: [
            { type: 'fourseam', mph: 97, weight: 5 },
            { type: 'cutter', mph: 91, weight: 3 },
            { type: 'sweeper', mph: 84, weight: 2 },
          ] },
        { id: 'wheeler', name: 'Zack Wheeler', throws: 'R', target: 8,
          tempo: 0.99, movement: 0.88, spread: 0.85, previewFuzzIn: 2.5,
          arsenal: [
            { type: 'fourseam', mph: 96, weight: 4 },
            { type: 'sinker', mph: 95, weight: 2 },
            { type: 'sweeper', mph: 83, weight: 2 },
            { type: 'curveball', mph: 80, weight: 2 },
          ] },
        { id: 'skenes', name: 'Paul Skenes', throws: 'R', target: 8,
          tempo: 0.95, movement: 0.95, spread: 0.92, previewFuzzIn: 3,
          arsenal: [
            { type: 'fourseam', mph: 98, weight: 4 },
            { type: 'splinker', mph: 94, weight: 3 },
            { type: 'sweeper', mph: 84, weight: 2 },
            { type: 'changeup', mph: 87, weight: 1 },
          ] },
        { id: 'ohtani', name: 'Shohei Ohtani', throws: 'R', target: 7,
          tempo: 0.91, movement: 1.02, spread: 0.98, previewFuzzIn: 3.5,
          arsenal: [
            { type: 'fourseam', mph: 98, weight: 3 },
            { type: 'sweeper', mph: 85, weight: 3 },
            { type: 'splitter', mph: 89, weight: 2 },
            { type: 'cutter', mph: 91, weight: 2 },
          ] },
        { id: 'skubal', name: 'Tarik Skubal', throws: 'L', target: 6,
          tempo: 0.88, movement: 1.08, spread: 1.05, previewFuzzIn: 4,
          arsenal: [
            { type: 'fourseam', mph: 98, weight: 3 },
            { type: 'changeup', mph: 80, weight: 3 },
            { type: 'sinker', mph: 97, weight: 2 },
            { type: 'slider', mph: 89, weight: 2 },
          ] },
    ] },

    // The greatest of all time, ranked; #1 is the final boss. Speeds for
    // pre-radar-gun pitchers are estimates.
    { id: 'hof', name: 'Hall of Fame', short: 'HOF', blurb: 'The greatest of all time, ranked. Tougher.', badge: 'HALL OF FAME CHAMPION', pitchers: [
      { id: 'koufax', name: 'Sandy Koufax', throws: 'L', target: 10, rank: 8,
        tempo: 1.23, movement: 0.50, spread: 0.45, previewFuzzIn: 1.5,
        arsenal: [
          { type: 'fourseam', mph: 95, weight: 6 },
          { type: 'curveball', mph: 79, weight: 4 },
        ] },
      { id: 'grove', name: 'Lefty Grove', throws: 'L', target: 10, rank: 7,
        tempo: 1.12, movement: 0.60, spread: 0.60, previewFuzzIn: 2,
        arsenal: [
          { type: 'fourseam', mph: 94, weight: 7 },
          { type: 'curveball', mph: 78, weight: 3 },
        ] },
      { id: 'mathewson', name: 'Christy Mathewson', throws: 'R', target: 9, rank: 6,
        tempo: 1.05, movement: 0.72, spread: 0.72, previewFuzzIn: 2.5,
        arsenal: [
          { type: 'fourseam', mph: 90, weight: 4 },
          { type: 'screwball', mph: 78, weight: 3 },  // his "fadeaway"
          { type: 'curveball', mph: 76, weight: 3 },
        ] },
      { id: 'young', name: 'Cy Young', throws: 'R', target: 9, rank: 5,
        tempo: 0.99, movement: 0.80, spread: 0.80, previewFuzzIn: 2.5,
        arsenal: [
          { type: 'fourseam', mph: 92, weight: 5 },
          { type: 'curveball', mph: 77, weight: 3 },
          { type: 'changeup', mph: 82, weight: 2 },
        ] },
      { id: 'rjohnson', name: 'Randy Johnson', throws: 'L', target: 8, rank: 4,
        tempo: 0.94, movement: 0.90, spread: 0.86, previewFuzzIn: 3,
        releaseHeightFt: 5.6, releaseSideFt: 3.0, // low three-quarter slot from 6'10"
        arsenal: [
          { type: 'fourseam', mph: 98, weight: 5 },
          { type: 'slider', mph: 89, weight: 4 },
          { type: 'splitter', mph: 88, weight: 1 },
        ] },
      { id: 'maddux', name: 'Greg Maddux', throws: 'R', target: 8, rank: 3,
        tempo: 0.90, movement: 1.05, spread: 0.98, previewFuzzIn: 3.5,
        arsenal: [
          { type: 'twoseam', mph: 89, weight: 4 },
          { type: 'cutter', mph: 86, weight: 2 },
          { type: 'changeup', mph: 81, weight: 2 },
          { type: 'curveball', mph: 75, weight: 2 },
        ] },
      { id: 'martinez', name: 'Pedro Martinez', throws: 'R', target: 7, rank: 2,
        tempo: 0.86, movement: 1.05, spread: 1.00, previewFuzzIn: 3.5,
        arsenal: [
          { type: 'fourseam', mph: 95, weight: 4 },
          { type: 'changeup', mph: 81, weight: 3 },
          { type: 'curveball', mph: 77, weight: 2 },
          { type: 'cutter', mph: 90, weight: 1 },
        ] },
      { id: 'wjohnson', name: 'Walter Johnson', throws: 'R', target: 6, rank: 1,
        tempo: 0.84, movement: 1.10, spread: 1.08, previewFuzzIn: 4,
        releaseHeightFt: 4.8, releaseSideFt: 3.2, // sidearm "Big Train"
        arsenal: [
          { type: 'fourseam', mph: 97, weight: 6 },
          { type: 'curveball', mph: 80, weight: 4 },
        ] },
    ] },

    // Easter egg: hidden until the Hall of Fame ladder is beaten (unlockedBy).
    // Before he was a slugger, Babe Ruth was an ace lefty for Boston. Here he's
    // nearly impossible: no location hint, the least reaction time in the game,
    // the most movement, and a big speed gap.
    { id: 'babe', name: 'Bonus Round', short: 'BONUS', blurb: 'One more pitcher wants a word.',
      badge: 'BEAT THE BABE', hidden: true, unlockedBy: 'hof', pitchers: [
      { id: 'ruth', name: 'Babe Ruth', nickname: 'The Babe', throws: 'L', target: 3,
        tempo: 0.75, movement: 1.30, spread: 1.12, previewLocation: false, previewFuzzIn: 0,
        arsenal: [
          { type: 'fourseam', mph: 96, weight: 5 },
          { type: 'curveball', mph: 77, weight: 3 },
          { type: 'changeup', mph: 82, weight: 2 },
        ] },
    ] },
  ],

  // Cartoon looks, keyed by pitcher id: a loose caricature of each pitcher,
  // in his team's colors (no logos). Pitchers missing here get `default`.
  //   skin, hair      colors
  //   hairStyle       short | long (out the back of the cap) | mullet | curly
  //   facial          none | stubble | beard | mustache
  //   cap, trim       cap color and jersey trim color
  //   build           torso width (1 = average)   height: figure size (1 = average)
  //   face: 'round', nose: 'big'   optional
  looks: {
    default:   { skin: '#e8b98f', hair: '#3b2a1e', hairStyle: 'short', facial: 'none', cap: '#2b3a55', trim: '#2b3a55', build: 1, height: 1 },
    // Today's Aces
    webb:      { skin: '#f1c7a5', hair: '#4a2f1c', hairStyle: 'short', facial: 'beard', cap: '#1b1b1b', trim: '#fd5a1e', build: 1.05, height: 1.02 },          // Giants
    sale:      { skin: '#f3cfb0', hair: '#3b2a1e', hairStyle: 'short', facial: 'stubble', cap: '#13274f', trim: '#ce1141', build: 0.82, height: 1.04 },       // Braves
    yamamoto:  { skin: '#eac39d', hair: '#141414', hairStyle: 'short', facial: 'none', cap: '#005a9c', trim: '#005a9c', build: 0.9, height: 0.97 },          // Dodgers
    crochet:   { skin: '#f1c7a5', hair: '#6b4a2e', hairStyle: 'long', facial: 'beard', cap: '#0c2340', trim: '#bd3039', build: 1.15, height: 1.05 },          // Red Sox
    wheeler:   { skin: '#efc4a0', hair: '#3d2817', hairStyle: 'short', facial: 'beard', cap: '#e81828', trim: '#e81828', build: 1.0, height: 1.02 },          // Phillies
    skenes:    { skin: '#f3cfb0', hair: '#5a3c22', hairStyle: 'short', facial: 'mustache', cap: '#111111', trim: '#fdb827', build: 1.15, height: 1.06 },      // Pirates
    ohtani:    { skin: '#ebc49f', hair: '#141414', hairStyle: 'short', facial: 'none', cap: '#005a9c', trim: '#005a9c', build: 1.05, height: 1.04 },          // Dodgers
    skubal:    { skin: '#f1c7a5', hair: '#7a5534', hairStyle: 'long', facial: 'beard', cap: '#0c2340', trim: '#fa4616', build: 1.0, height: 1.03 },           // Tigers
    // Hall of Fame
    koufax:    { skin: '#efc5a1', hair: '#1f1712', hairStyle: 'short', facial: 'none', cap: '#005a9c', trim: '#005a9c', build: 1.0, height: 1.01 },          // Dodgers
    grove:     { skin: '#f3cfb0', hair: '#4a3a2a', hairStyle: 'short', facial: 'none', cap: '#1d2d5c', trim: '#1d2d5c', build: 0.92, height: 1.03 },         // Philadelphia A's
    mathewson: { skin: '#f3d0b2', hair: '#8a6a45', hairStyle: 'short', facial: 'none', cap: '#222222', trim: '#222222', build: 1.0, height: 1.02 },          // New York Giants
    young:     { skin: '#f0c8a6', hair: '#5a4632', hairStyle: 'short', facial: 'none', cap: '#0c2340', trim: '#bd3039', build: 1.2, height: 1.02 },          // Boston
    rjohnson:  { skin: '#f1c7a5', hair: '#3a2a1c', hairStyle: 'mullet', facial: 'mustache', cap: '#0c2c56', trim: '#005c5c', build: 0.95, height: 1.1 }, // Mariners
    maddux:    { skin: '#f1c7a5', hair: '#4a3220', hairStyle: 'short', facial: 'none', cap: '#13274f', trim: '#ce1141', build: 0.95, height: 0.98 },         // Braves
    martinez:  { skin: '#8d5a3b', hair: '#141414', hairStyle: 'curly', facial: 'none', cap: '#0c2340', trim: '#bd3039', build: 0.85, height: 0.97 },         // Red Sox
    wjohnson:  { skin: '#f3cfb0', hair: '#6b5236', hairStyle: 'short', facial: 'none', cap: '#14225a', trim: '#c8102e', build: 1.0, height: 1.03 },          // Washington Senators
    // Bonus round
    ruth:      { skin: '#f0c4a0', hair: '#1f1712', hairStyle: 'short', facial: 'none', cap: '#0c2340', trim: '#bd3039', build: 1.3, height: 1.02, face: 'round', nose: 'big' }, // Red Sox
  },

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
    // The pitcher waits in the stretch, sideways (righties face third base,
    // lefties first), then turns to face home during the windup. Fractions of
    // pacing.windupSec; looks only, the release time doesn't change.
    pitcherTurnStart: 0.35,
    pitcherTurnEnd: 0.85,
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
