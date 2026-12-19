// Pure game logic: pitch generation, the hitting model, and round bookkeeping.
// Nothing in here touches the DOM, canvas, audio, or clock, so it runs
// unchanged in the browser and under Node (see tests/verify.js).
(function (root) {
  'use strict';

  const DEG = Math.PI / 180;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const MPH_TO_FPS = 5280 / 3600;

  // Small seeded RNG (mulberry32) so tests are repeatable.
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- pitches

  function pickPitchType(pitcher, rng) {
    const total = pitcher.arsenal.reduce((s, p) => s + p.weight, 0);
    let r = rng() * total;
    for (const p of pitcher.arsenal) {
      r -= p.weight;
      if (r < 0) return p;
    }
    return pitcher.arsenal[pitcher.arsenal.length - 1];
  }

  // Flight time from release to the front of the plate, in game seconds.
  function flightTime(cfg, pitcher, mph) {
    return (cfg.pitch.releaseDistanceFt / (mph * MPH_TO_FPS)) * cfg.pitch.timeScale * pitcher.tempo;
  }

  // Coordinates: x is feet from the middle of the plate (+ = catcher's right),
  // z is feet above the ground, d is feet in front of the plate.
  function generatePitch(cfg, pitcher, rng) {
    const choice = pickPitchType(pitcher, rng);
    const type = cfg.pitchTypes[choice.type];
    const zone = cfg.pitch.zone;
    const mph = choice.mph + (rng() * 2 - 1) * cfg.pitch.mphJitter;
    const armSign = pitcher.throws === 'R' ? -1 : 1; // RHP's arm side is the catcher's left
    const maxSpread = cfg.pitch.maxLocationSpread;

    const nx = clamp((rng() * 2 - 1) * pitcher.spread, -maxSpread, maxSpread);
    const nz = clamp((type.zBias + rng() * 2 - 1) * pitcher.spread, -maxSpread, maxSpread);
    const zoneMid = (zone.topFt + zone.bottomFt) / 2;
    const zoneHalfH = (zone.topFt - zone.bottomFt) / 2;
    const target = { x: nx * zone.halfWidthFt, z: zoneMid + nz * zoneHalfH };

    const brk = {
      x: armSign * (type.hBreakIn / 12) * pitcher.movement,
      z: (type.vBreakIn / 12) * pitcher.movement,
    };
    const realSec = cfg.pitch.releaseDistanceFt / (mph * MPH_TO_FPS);
    // The location preview (if shown) is centered up to previewFuzzIn away from
    // the true spot, so harder pitchers give only a rough idea of the location.
    const fuzzFt = (pitcher.previewFuzzIn || 0) / 12;
    const fuzzAngle = rng() * Math.PI * 2;
    const fuzzDist = fuzzFt * Math.sqrt(rng());
    return {
      typeKey: choice.type,
      typeName: type.name,
      mph,
      flightTime: flightTime(cfg, pitcher, mph),
      releaseDistanceFt: cfg.pitch.releaseDistanceFt,
      release: {
        x: armSign * (pitcher.releaseSideFt !== undefined ? pitcher.releaseSideFt : cfg.pitch.releaseSideFt),
        z: pitcher.releaseHeightFt !== undefined ? pitcher.releaseHeightFt : cfg.pitch.releaseHeightFt,
      },
      target,
      brk,
      lateness: type.lateness,
      // Sag of a gravity arc below its chord is g·t²/8; drawn for realism only.
      arcFt: (32.2 * realSec * realSec / 8) * cfg.pitch.gravityArcScale,
      previewFuzzFt: fuzzFt,
      previewCenter: { x: target.x + Math.cos(fuzzAngle) * fuzzDist, z: target.z + Math.sin(fuzzAngle) * fuzzDist },
    };
  }

  // Ball position at progress s (0 = release, 1 = crossing the plate).
  // The ball heads toward (target - break) and the break is applied as s^lateness,
  // so breaking balls look straight early and bite late. Past s = 1 it keeps
  // going in a straight line toward the catcher.
  function ballPosition(pitch, s) {
    const pos = (u) => {
      const bend = Math.pow(u, pitch.lateness);
      const arc = pitch.arcFt * 4 * u * (1 - u);
      return {
        x: pitch.release.x + (pitch.target.x - pitch.brk.x - pitch.release.x) * u + pitch.brk.x * bend,
        z: pitch.release.z + (pitch.target.z - pitch.brk.z - pitch.release.z) * u + pitch.brk.z * bend + arc,
        d: pitch.releaseDistanceFt * (1 - u),
      };
    };
    if (s <= 1) return pos(s);
    const a = pos(0.98), b = pos(1);
    const k = (s - 1) / 0.02;
    return { x: b.x + (b.x - a.x) * k, z: b.z + (b.z - a.z) * k, d: b.d + (b.d - a.d) * k };
  }

  // ----------------------------------------------------------- hitting model

  function fenceDistance(cfg, sprayDeg) {
    const p = cfg.park;
    const f = clamp(Math.abs(sprayDeg) / p.foulLineDeg, 0, 1);
    return p.lineFt + (p.centerFt - p.lineFt) * Math.cos(f * Math.PI / 2);
  }

  function carryDistance(cfg, exitMph, launchDeg) {
    const f = cfg.flight;
    if (launchDeg < f.groundBallMaxDeg) {
      return Math.max(20, exitMph * f.groundBallFtPerMph * (0.6 + 0.4 * Math.max(0, launchDeg) / f.groundBallMaxDeg));
    }
    const off = launchDeg - f.bestCarryDeg;
    const falloff = off < 0 ? -off * f.lowAngleFalloff : off * f.highAngleFalloff;
    const angleFactor = Math.cos(Math.min(89, falloff) * DEG);
    return (exitMph * exitMph / f.carryDivisor) * angleFactor;
  }

  // Seconds the ball is in the air (approximate; drives the field-view animation).
  function hangTime(exitMph, launchDeg) {
    if (launchDeg <= 0) return 0.6;
    const vy = exitMph * MPH_TO_FPS * Math.sin(launchDeg * DEG);
    return Math.max(0.6, (2 * vy / 32.2) * 0.8);
  }

  // Swing inputs:
  //   timingErr: swing time minus the time the ball crosses the plate (s), < 0 = early
  //   dx, dz:    ball position at the plate minus the sweet spot (ft)
  // Returns everything the UI needs to show the result.
  // bat (optional, from cfg.bats; default the plain wood bat): barrel scales the
  // contact area, forgiveness softens the exit-velocity cost of a miss-hit, and
  // powerMph adds exit velocity. Timing windows are the same for every bat.
  function evaluateSwing(cfg, timingErr, dx, dz, bat) {
    const h = cfg.hit;
    const barrel = bat ? bat.barrel : 1;
    const forgive = bat ? bat.forgiveness : 1;
    const powerMph = bat ? bat.powerMph : 0;
    const rZ = h.contactRadiusZFt * barrel;
    const rX = h.contactRadiusXFt * barrel;
    const base = { timingErr, dx, dz, swung: true, homeRun: false, fair: false, distance: 0, points: 0 };

    if (Math.abs(timingErr) > h.contactWindowSec) return { ...base, outcome: 'miss', missReason: 'timing' };
    if (Math.abs(dz) > rZ) return { ...base, outcome: 'miss', missReason: 'vertical' };
    if (Math.abs(dx) > rX) return { ...base, outcome: 'miss', missReason: 'horizontal' };

    const tN = Math.abs(timingErr) / h.contactWindowSec;
    const zN = dz / rZ;
    const xN = Math.abs(dx) / rX;

    // Early pulls the ball (negative spray = left field for a right-handed batter).
    const sprayDeg = (timingErr / h.foulWindowSec) * cfg.park.foulLineDeg;
    // Bat under the ball (ball above the sweet spot, dz > 0) lifts it.
    const launchDeg = h.idealLaunchDeg + zN * h.launchRangeDeg;
    const quality = clamp(1 - (h.timingPenalty * tN * tN + h.verticalPenalty * zN * zN + h.horizontalPenalty * xN * xN) / forgive, 0, 1);
    const exitMph = h.minExitMph + (h.maxExitMph + powerMph - h.minExitMph) * quality;

    const fair = Math.abs(timingErr) <= h.foulWindowSec;
    const distance = Math.round(carryDistance(cfg, exitMph, launchDeg));
    const fence = Math.round(fenceDistance(cfg, sprayDeg));
    const groundBall = launchDeg < cfg.flight.groundBallMaxDeg;
    const homeRun = fair && !groundBall && distance >= fence;

    let contactType = 'fly';
    if (groundBall) contactType = 'grounder';
    else if (launchDeg >= cfg.flight.popUpMinDeg) contactType = 'popup';
    else if (launchDeg < 20) contactType = 'liner';

    return {
      ...base,
      outcome: fair ? 'fair' : 'foul',
      fair, homeRun, contactType,
      sprayDeg, launchDeg, exitMph, quality, distance, fence,
      hangTime: hangTime(exitMph, launchDeg),
      points: homeRun ? homeRunPoints(cfg, distance) : 0,
    };
  }

  // Points for a home run: the longer it goes, the more it's worth.
  function homeRunPoints(cfg, distance) {
    const pt = cfg.points;
    return Math.max(pt.minPerHomeRun, Math.round(pt.perHomeRun + (distance - pt.fromFt) * pt.perFt));
  }

  function takenPitch() {
    return { outcome: 'take', swung: false, homeRun: false, fair: false, distance: 0 };
  }

  // Short feedback text after each pitch, aimed at telling the player what to fix.
  function describeResult(cfg, r) {
    const h = cfg.hit;
    const timingWord = r.timingErr < 0 ? 'early' : 'late';
    if (r.outcome === 'take') return { text: 'No swing', tone: 'bad' };
    if (r.outcome === 'miss') {
      if (r.missReason === 'timing') return { text: `Whiff, way ${timingWord}`, tone: 'bad' };
      if (r.missReason === 'vertical') return { text: r.dz > 0 ? 'Whiff, swung under it' : 'Whiff, swung over it', tone: 'bad' };
      return { text: r.dx > 0 ? 'Whiff, ball was outside' : 'Whiff, ball was inside', tone: 'bad' };
    }
    if (r.outcome === 'foul') return { text: `Foul, ${timingWord}`, tone: 'meh' };
    if (r.homeRun) {
      const margin = r.distance - r.fence;
      const word = r.quality > 0.93 ? 'Crushed!' : margin > 25 ? 'Gone!' : 'Just enough!';
      return { text: `${word} ${r.distance} ft`, tone: 'great' };
    }
    // Fair but in the park: point at the biggest problem.
    const tN = Math.abs(r.timingErr) / h.foulWindowSec;
    const zN = Math.abs(r.dz) / h.contactRadiusZFt;
    const xN = Math.abs(r.dx) / h.contactRadiusXFt;
    let hint;
    if (r.contactType === 'grounder') hint = 'on top of it';
    else if (r.contactType === 'popup') hint = 'under it';
    else if (tN >= zN && tN >= xN) hint = `a bit ${timingWord}`;
    else if (zN >= xN) hint = r.dz > 0 ? 'a bit under it' : 'a bit on top of it';
    else hint = r.dx > 0 ? 'off the end' : 'jammed';
    const label = { grounder: 'Grounder', popup: 'Pop-up', liner: 'Line drive', fly: 'Fly out' }[r.contactType];
    return { text: `${label}, ${r.distance} ft (${hint})`, tone: 'meh' };
  }

  // ------------------------------------------------------------------ round
  // A round is a fixed number of pitches (25, or a Player vs Player choice).
  // There's no clock: the round ends once the last pitch has been thrown and
  // resolved.

  // maxPitches overrides the configured round length (used by Player vs Player).
  // target (optional): home runs needed. With cfg.round.endWhenOutOfReach, the
  // round ends as soon as the pitches left can't get there.
  function createRound(cfg, maxPitches, target) {
    return {
      maxPitches: maxPitches || cfg.round.maxPitches,
      target: cfg.round.endWhenOutOfReach && target ? target : null,
      outOfReach: false,
      pitchesThrown: 0,
      pitchesResolved: 0,
      inPlay: false,
      homeRuns: 0,
      points: 0,
      longestHR: 0,
      longestBall: 0,
      over: false,
      log: [],
    };
  }

  function pitchesRemaining(round) {
    return round.maxPitches - round.pitchesThrown;
  }

  function canPitch(round) {
    return !round.over && !round.inPlay && round.pitchesThrown < round.maxPitches;
  }

  function startPitch(round) {
    if (!canPitch(round)) return false;
    round.pitchesThrown++;
    round.inPlay = true;
    return true;
  }

  function resolvePitch(round, result) {
    if (!round.inPlay) return;
    round.inPlay = false;
    round.pitchesResolved++;
    round.log.push(result);
    if (result.homeRun) {
      round.homeRuns++;
      round.points += result.points || 0;
      round.longestHR = Math.max(round.longestHR, result.distance);
    }
    if (result.fair) round.longestBall = Math.max(round.longestBall, result.distance);
    updateRound(round);
  }

  // Marks the round over once every pitch has been thrown and nothing is in play.
  function updateRound(round) {
    if (round.over || round.inPlay) return round.over;
    if (round.pitchesThrown >= round.maxPitches) round.over = true;
    else if (round.target && round.homeRuns + pitchesRemaining(round) < round.target) {
      round.over = true;
      round.outOfReach = true;
    }
    return round.over;
  }

  // ------------------------------------------------------------- progress

  function getRoster(cfg, rosterId) {
    return cfg.rosters.find((r) => r.id === rosterId) || cfg.rosters[0];
  }

  // A hidden roster (the bonus round) only appears once the roster it's
  // unlockedBy has been beaten.
  function rosterAvailable(cfg, save, rosterId) {
    const r = cfg.rosters.find((x) => x.id === rosterId);
    return !!r && (!r.hidden || !!(save.champion && save.champion[r.unlockedBy]));
  }

  function availableRosters(cfg, save) {
    return cfg.rosters.filter((r) => rosterAvailable(cfg, save, r.id));
  }

  // Progress is tracked per roster: unlocked[rosterId] is how many levels are
  // open, champion[rosterId] whether its final boss is beaten. best/longest are
  // keyed by pitcher id (unique across rosters).
  function defaultSave(cfg) {
    const unlocked = {};
    const champion = {};
    for (const r of cfg.rosters) {
      unlocked[r.id] = 1;
      champion[r.id] = false;
    }
    return { unlocked, best: {}, longest: {}, champion, roster: cfg.rosters[0].id, points: 0, batsOwned: 1, bat: cfg.bats[0].id };
  }

  // Brings any stored save up to the current format. The first version had one
  // ladder: `unlocked` was a number and `champion` a boolean; both belong to
  // the first roster (Today's Aces, the current MLB pitchers).
  function normalizeSave(cfg, raw) {
    const save = defaultSave(cfg);
    if (!raw || typeof raw !== 'object') return save;
    const first = cfg.rosters[0].id;
    if (typeof raw.unlocked === 'number') save.unlocked[first] = raw.unlocked;
    else if (raw.unlocked && typeof raw.unlocked === 'object') Object.assign(save.unlocked, raw.unlocked);
    if (typeof raw.champion === 'boolean') save.champion[first] = raw.champion;
    else if (raw.champion && typeof raw.champion === 'object') Object.assign(save.champion, raw.champion);
    if (raw.best && typeof raw.best === 'object') save.best = { ...raw.best };
    if (raw.longest && typeof raw.longest === 'object') save.longest = { ...raw.longest };
    if (cfg.rosters.some((r) => r.id === raw.roster)) save.roster = raw.roster;
    for (const r of cfg.rosters) {
      const n = Number(save.unlocked[r.id]);
      save.unlocked[r.id] = Number.isFinite(n) ? clamp(Math.floor(n), 1, r.pitchers.length) : 1;
      save.champion[r.id] = save.champion[r.id] === true;
    }
    if (!rosterAvailable(cfg, save, save.roster)) save.roster = cfg.rosters[0].id;
    const pts = Number(raw.points);
    save.points = Number.isFinite(pts) ? Math.max(0, Math.floor(pts)) : 0;
    const owned = Number(raw.batsOwned);
    save.batsOwned = Number.isFinite(owned) ? clamp(Math.floor(owned), 1, cfg.bats.length) : 1;
    const bi = cfg.bats.findIndex((b) => b.id === raw.bat);
    save.bat = bi >= 0 && bi < save.batsOwned ? raw.bat : cfg.bats[save.batsOwned - 1].id;
    return save;
  }

  // ------------------------------------------------------------------ bats
  // Bats are bought in order (cfg.bats, best last). batsOwned is how many of
  // the list you own; you can swing any bat you own.

  function getBat(cfg, batId) {
    return cfg.bats.find((b) => b.id === batId) || cfg.bats[0];
  }

  function nextBat(cfg, save) {
    return save.batsOwned < cfg.bats.length ? cfg.bats[save.batsOwned] : null;
  }

  function canBuyNextBat(cfg, save) {
    const b = nextBat(cfg, save);
    return !!b && save.points >= b.cost;
  }

  // Buying a bat spends its cost and equips it. Returns { save, bought }.
  function buyNextBat(cfg, save) {
    if (!canBuyNextBat(cfg, save)) return { save, bought: null };
    const b = nextBat(cfg, save);
    return { save: { ...save, points: save.points - b.cost, batsOwned: save.batsOwned + 1, bat: b.id }, bought: b };
  }

  function equipBat(cfg, save, batId) {
    const i = cfg.bats.findIndex((b) => b.id === batId);
    if (i < 0 || i >= save.batsOwned) return save;
    return { ...save, bat: batId };
  }

  // Returns a new save after a finished round, plus what changed.
  function applyRoundToSave(cfg, save, rosterId, levelIndex, round) {
    const roster = getRoster(cfg, rosterId);
    const p = roster.pitchers[levelIndex];
    const next = {
      ...save,
      unlocked: { ...save.unlocked },
      best: { ...save.best },
      longest: { ...save.longest },
      champion: { ...save.champion },
    };
    const passed = round.homeRuns >= p.target;
    const pointsEarned = round.points || 0;
    next.points = (save.points || 0) + pointsEarned;
    const newBest = round.homeRuns > (next.best[p.id] || 0);
    if (newBest) next.best[p.id] = round.homeRuns;
    if (round.longestHR > (next.longest[p.id] || 0)) next.longest[p.id] = round.longestHR;
    let unlockedNew = false;
    if (passed && levelIndex + 1 < roster.pitchers.length && (next.unlocked[roster.id] || 1) < levelIndex + 2) {
      next.unlocked[roster.id] = levelIndex + 2;
      unlockedNew = true;
    }
    const wonGame = passed && levelIndex === roster.pitchers.length - 1;
    if (wonGame) next.champion[roster.id] = true;
    const newBatAffordable = !canBuyNextBat(cfg, save) && canBuyNextBat(cfg, next);
    return { save: next, passed, newBest, unlockedNew, wonGame, pointsEarned, newBatAffordable };
  }

  // ---------------------------------------------------------------- versus
  // Ranks players by home runs, breaking ties with the longest home run.
  // Players still tied on both share a rank; everyone at rank 1 is a winner.
  function rankPlayers(players) {
    const sorted = players
      .map((p, i) => ({ ...p, order: i }))
      .sort((a, b) => (b.homeRuns - a.homeRuns) || (b.longestHR - a.longestHR) || (a.order - b.order));
    let rank = 0;
    sorted.forEach((p, i) => {
      const prev = sorted[i - 1];
      if (!prev || prev.homeRuns !== p.homeRuns || prev.longestHR !== p.longestHR) rank = i + 1;
      p.rank = rank;
    });
    return { ranked: sorted, winners: sorted.filter((p) => p.rank === 1) };
  }

  const HRModel = {
    rankPlayers,
    makeRng, pickPitchType, flightTime, generatePitch, ballPosition,
    fenceDistance, carryDistance, hangTime, evaluateSwing, takenPitch, describeResult,
    createRound, pitchesRemaining, canPitch, startPitch, resolvePitch, updateRound,
    getRoster, rosterAvailable, availableRosters, defaultSave, normalizeSave, applyRoundToSave,
    homeRunPoints, getBat, nextBat, canBuyNextBat, buyNextBat, equipBat,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = HRModel;
  else root.HRModel = HRModel;
})(typeof window !== 'undefined' ? window : globalThis);
