// Pocket Links: ball physics as pure functions, shared by the browser and the
// server (online rounds are computed on the server with this same code).
// Loads as a browser script (window.LINKS_PHYSICS) and as a Node module.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./config.js'));
  else root.LINKS_PHYSICS = factory(root.LINKS_CONFIG);
})(typeof window !== 'undefined' ? window : globalThis, function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rad = (d) => (d * Math.PI) / 180;
  const CLUBS = {};
  C.clubs.forEach((c) => { CLUBS[c.id] = c; });
  const club = (id) => CLUBS[id] || null;

  // ------------------------------------------------------------- geometry

  function inEllipse(e, x, y, pad = 0) {
    const r = -(e.rot || 0);
    const dx = x - e.x;
    const dy = y - e.y;
    const u = dx * Math.cos(r) - dy * Math.sin(r);
    const v = dx * Math.sin(r) + dy * Math.cos(r);
    const a = e.rx + pad;
    const b = e.ry + pad;
    return (u * u) / (a * a) + (v * v) / (b * b) <= 1;
  }

  function inPoly(pts, x, y) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  const inShape = (s, x, y) => (s.poly ? inPoly(s.poly, x, y) : inEllipse(s, x, y));

  function segDist(ax, ay, bx, by, x, y) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1) : 0;
    return Math.hypot(ax + t * dx - x, ay + t * dy - y);
  }

  function inStrip(strip, x, y) {
    const h = strip.width / 2;
    const p = strip.points;
    for (let i = 0; i + 1 < p.length; i++) if (segDist(p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], x, y) <= h) return true;
    return false;
  }

  // Trees from single [x, y] entries and rows, worked out once per hole.
  const prepared = new Map();
  function prepare(hole) {
    let P = prepared.get(hole);
    if (P) return P;
    const trees = [];
    const add = (x, y) => trees.push({ x, y, r: C.trees.radius, h: C.trees.height });
    for (const t of hole.trees || []) {
      if (Array.isArray(t)) { add(t[0], t[1]); continue; }
      const len = Math.hypot(t.to[0] - t.from[0], t.to[1] - t.from[1]);
      const n = Math.max(1, Math.round(len / t.every));
      for (let i = 0; i <= n; i++) add(t.from[0] + ((t.to[0] - t.from[0]) * i) / n, t.from[1] + ((t.to[1] - t.from[1]) * i) / n);
    }
    // Yardage along the fairway's center line, tee to pin.
    const line = [hole.tee, ...hole.fairway[0].points, hole.pin];
    let length = 0;
    for (let i = 0; i + 1 < line.length; i++) length += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    P = { trees, length: Math.round(length), line };
    prepared.set(hole, P);
    return P;
  }

  // What's under the ball: 'tee' | 'fairway' | 'rough' | 'sand' | 'green' | 'water' | 'oob'.
  function lieAt(hole, x, y) {
    if (!hole.bounds.some((b) => inStrip(b, x, y))) return 'oob';
    if (inEllipse(hole.green, x, y)) return 'green';
    if ((hole.water || []).some((w) => inShape(w, x, y))) return 'water';
    if ((hole.sand || []).some((s) => inShape(s, x, y))) return 'sand';
    if (Math.hypot(x - hole.tee[0], y - hole.tee[1]) <= 6) return 'tee';
    if (inEllipse(hole.green, x, y, C.green.fringe)) return 'fairway'; // the fringe plays like fairway
    if (hole.fairway.some((f) => inStrip(f, x, y))) return 'fairway';
    return 'rough';
  }

  function treeAt(hole, x, y) {
    for (const t of prepare(hole).trees) if (Math.hypot(x - t.x, y - t.y) <= t.r) return t;
    return null;
  }

  const distToPin = (hole, x, y) => Math.hypot(hole.pin[0] - x, hole.pin[1] - y);
  const aimAtPin = (hole, x, y) => Math.atan2(hole.pin[1] - y, hole.pin[0] - x);

  // ---------------------------------------------------------------- clubs

  // A full, perfect swing's carry with this club from this lie.
  function fullCarry(clubId, lie) {
    const c = club(clubId);
    const L = C.lies[lie] || C.lies.fairway;
    const share = lie === 'sand' && clubId === 'sw' ? L.sandWedgeDistance : L.distance;
    return c.carry * share;
  }

  // Accuracy window on the meter for this club and lie (bigger = more forgiving).
  function accuracyWindow(clubId, lie) {
    const c = club(clubId);
    return c.window * (C.lies[lie] || C.lies.fairway).window;
  }

  // Degrees the shot turns for an accuracy miss (meter units past the mark;
  // positive = early = left).
  function missDegrees(clubId, lie, accuracy) {
    const d = (accuracy / accuracyWindow(clubId, lie)) * C.accuracy.degreesPerWindow;
    return clamp(d, -C.accuracy.maxMissDegrees, C.accuracy.maxMissDegrees);
  }

  // Expected carry + roll, for picking a club.
  function expectedTotal(clubId, lie) {
    const c = club(clubId);
    return fullCarry(clubId, lie) * (1 + c.roll);
  }

  // The best club for the distance to the pin: the shortest that gets there,
  // or the longest allowed. On the green it's always the putter.
  function suggestClub(hole, ball) {
    if (ball.lie === 'green') return 'putter';
    const d = distToPin(hole, ball.x, ball.y);
    const options = C.clubs.filter((c) => !c.putter && (c.id !== 'driver' || !C.driverOnlyFromTee || ball.lie === 'tee'));
    if (ball.lie === 'sand' && d < expectedTotal('sw', 'sand') * 1.1) return 'sw';
    for (let i = options.length - 1; i >= 0; i--) {
      if (expectedTotal(options[i].id, ball.lie) >= d * 0.97) return options[i].id;
    }
    return options[0].id;
  }

  // Clubs you may pick here: the putter on the green only, everything else off it.
  const clubsFor = (lie) => C.clubs.filter((c) => (lie === 'green' ? c.putter : !c.putter)).map((c) => c.id);

  // Where a full, straight shot would land with no wind (the aim marker).
  function landingPreview(ball, clubId, aim) {
    const carry = fullCarry(clubId, ball.lie);
    return [ball.x + Math.cos(aim) * carry, ball.y + Math.sin(aim) * carry];
  }

  // How far a putt rolls on a flat green at this power.
  function puttDistance(power) {
    const v = power * C.green.puttMaxSpeed;
    return (v * v) / (2 * C.lies.green.friction);
  }

  function windDrift(wind, carry) {
    if (!wind || !wind.mph) return [0, 0];
    const k = (wind.mph * C.wind.drift * carry) / 100;
    return [Math.cos(rad(wind.angle)) * k, Math.sin(rad(wind.angle)) * k];
  }

  // ---------------------------------------------------------------- shots

  const r2 = (v) => Math.round(v * 100) / 100;

  // A rolling ball from (x, y) with velocity (vx, vy) until it stops, drops,
  // or rolls into trouble. Appends [x, y, 0] points to `path`.
  function roll(hole, x, y, vx, vy, path) {
    const dt = C.rollStep;
    const slope = hole.slope ? [Math.cos(rad(hole.slope.angle)) * hole.slope.strength, Math.sin(rad(hole.slope.angle)) * hole.slope.strength] : null;
    let lipped = false;
    for (let step = 0; step < 4000; step++) {
      const lie = lieAt(hole, x, y);
      if (lie === 'water' || lie === 'oob') return { end: [x, y], outcome: lie };
      const friction = C.lies[lie].friction;
      let speed = Math.hypot(vx, vy);
      const onGreen = lie === 'green';
      if (speed < 0.04) return { end: [x, y], outcome: 'rest', lie };
      const drop = friction * dt;
      if (drop >= speed) { vx = 0; vy = 0; } else { vx -= (vx / speed) * drop; vy -= (vy / speed) * drop; }
      if (onGreen && slope && Math.hypot(vx, vy) > 0.04) { vx += slope[0] * dt; vy += slope[1] * dt; }
      speed = Math.hypot(vx, vy);
      const nx = x + vx * dt;
      const ny = y + vy * dt;
      // The cup: slow enough drops, faster rolls over and loses some pace.
      const d = segDist(x, y, nx, ny, hole.pin[0], hole.pin[1]);
      if (d <= C.green.cupRadius) {
        if (speed <= C.green.captureSpeed) { path.push([hole.pin[0], hole.pin[1], 0]); return { end: [hole.pin[0], hole.pin[1]], outcome: 'holed', lie: 'green' }; }
        if (!lipped) { vx *= C.green.lipSlowdown; vy *= C.green.lipSlowdown; lipped = true; }
      } else if (d > C.green.cupRadius * 4) {
        lipped = false;
      }
      const tree = treeAt(hole, nx, ny);
      if (tree) {
        const a = Math.atan2(y - tree.y, x - tree.x);
        x = tree.x + Math.cos(a) * (tree.r + 0.6);
        y = tree.y + Math.sin(a) * (tree.r + 0.6);
        path.push([r2(x), r2(y), 0]);
        return { end: [x, y], outcome: 'rest', lie: lieAt(hole, x, y), tree: true };
      }
      x = nx;
      y = ny;
      if (step % 3 === 0) path.push([r2(x), r2(y), 0]);
    }
    return { end: [x, y], outcome: 'rest', lie: lieAt(hole, x, y) };
  }

  // Plays one shot. `ball` is { x, y, lie }; `input` is { club, aim (radians),
  // power (0-1), accuracy (meter units off the center mark; ignored on putts) }.
  // Returns { path: [[x, y, z]...], flight: points in the air, end, outcome:
  // 'rest' | 'holed' | 'water' | 'oob', lie, carry, tree }.
  function shoot(hole, ball, input, wind) {
    const c = club(input.club);
    const power = clamp(input.power, 0, 1);
    const path = [[r2(ball.x), r2(ball.y), 0]];
    if (c.putter) {
      const v = power * C.green.puttMaxSpeed;
      const res = roll(hole, ball.x, ball.y, Math.cos(input.aim) * v, Math.sin(input.aim) * v, path);
      path.push([r2(res.end[0]), r2(res.end[1]), 0]);
      return { path, flight: 0, end: res.end, outcome: res.outcome, lie: res.lie || lieAt(hole, res.end[0], res.end[1]), carry: 0, tree: false };
    }

    const carry = fullCarry(input.club, ball.lie) * power;
    const dir = input.aim - rad(missDegrees(input.club, ball.lie, clamp(input.accuracy || 0, -1, 1)));
    const drift = windDrift(wind, carry);
    const apex = c.apex * (0.55 + 0.45 * power);
    const n = Math.max(10, Math.ceil(carry / 3));
    const ux = Math.cos(dir);
    const uy = Math.sin(dir);
    let px = ball.x;
    let py = ball.y;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const x = ball.x + ux * carry * t + drift[0] * t * t;
      const y = ball.y + uy * carry * t + drift[1] * t * t;
      const z = 4 * apex * t * (1 - t);
      const tree = z < C.trees.height ? treeAt(hole, x, y) : null;
      if (tree) {
        // Hit a tree: drop at its base on the side the ball came from.
        const a = Math.atan2(py - tree.y, px - tree.x);
        const bx = tree.x + Math.cos(a) * (tree.r + 0.6);
        const by = tree.y + Math.sin(a) * (tree.r + 0.6);
        path.push([r2(x), r2(y), r2(z)], [r2(bx), r2(by), 0]);
        const lie = lieAt(hole, bx, by);
        const bad = lie === 'water' || lie === 'oob';
        return { path, flight: path.length - 1, end: [bx, by], outcome: bad ? lie : 'rest', lie, carry, tree: true };
      }
      path.push([r2(x), r2(y), r2(z)]);
      px = x;
      py = y;
    }
    const lx = ball.x + ux * carry + drift[0];
    const ly = ball.y + uy * carry + drift[1];
    const flight = path.length - 1;
    const landLie = lieAt(hole, lx, ly);
    if (landLie === 'water' || landLie === 'oob') return { path, flight, end: [lx, ly], outcome: landLie, lie: landLie, carry, tree: false };
    if (distToPin(hole, lx, ly) <= C.green.cupRadius) return { path, flight, end: [hole.pin[0], hole.pin[1]], outcome: 'holed', lie: 'green', carry, tree: false };

    // Roll out in the direction the ball was travelling as it landed.
    const a = path[path.length - 2];
    const hx = lx - a[0];
    const hy = ly - a[1];
    const hl = Math.hypot(hx, hy) || 1;
    const rollDist = carry * c.roll * C.lies[landLie].roll;
    const v0 = Math.sqrt(2 * C.lies[landLie].friction * rollDist);
    const res = roll(hole, lx, ly, (hx / hl) * v0, (hy / hl) * v0, path);
    path.push([r2(res.end[0]), r2(res.end[1]), 0]);
    return { path, flight, end: res.end, outcome: res.outcome, lie: res.lie || res.outcome, carry, tree: !!res.tree };
  }

  return {
    club, clubsFor, prepare, lieAt, treeAt, inEllipse, inShape, inStrip,
    distToPin, aimAtPin, fullCarry, accuracyWindow, missDegrees, expectedTotal,
    suggestClub, landingPreview, puttDistance, windDrift, shoot,
  };
});
