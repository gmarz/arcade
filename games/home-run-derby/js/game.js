// Rendering, input, screens, and the per-pitch state machine.
// Game rules and the hitting model live in model.js; tunables live in config.js.
(function () {
  'use strict';

  const C = CONFIG;
  const M = HRModel;
  const V = C.view;
  const W = V.width;
  const H = V.height;
  const ZONE = C.pitch.zone;
  const ZONE_MID = (ZONE.topFt + ZONE.bottomFt) / 2;
  const PLATE_HALF = 17 / 24; // half of a 17" plate, in feet
  const S0 = V.focalPx / V.cameraBackFt; // px per foot at the plate
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  // ------------------------------------------------------------ canvas sizing

  let viewScale = 1;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewScale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = `${Math.floor(W * viewScale)}px`;
    canvas.style.height = `${Math.floor(H * viewScale)}px`;
    canvas.width = Math.floor(W * viewScale * dpr);
    canvas.height = Math.floor(H * viewScale * dpr);
    ctx.setTransform(viewScale * dpr, 0, 0, viewScale * dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------- save

  function loadSave() {
    try {
      // normalizeSave also upgrades saves from before there were two rosters.
      return M.normalizeSave(C, JSON.parse(localStorage.getItem(C.storageKey)));
    } catch (e) { /* corrupt or unavailable */ }
    return M.defaultSave(C);
  }
  function writeSave() {
    try { localStorage.setItem(C.storageKey, JSON.stringify(save)); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ state

  let save = loadSave();
  let screen = 'title'; // title | roster | select | shop | play | results | champion | versusSetup | turnResults | versusResults
  let shopIndex = 0;     // highlighted bat in the shop
  let shopReturn = 'select';
  let shopFlash = null;  // { text, at } after buying a bat
  let time = 0;         // game clock in seconds; stops while paused
  let frameReal = performance.now() / 1000;
  let paused = false;
  let buttons = [];
  let pointer = { x: W / 2, y: H / 2 };
  let lastPointerType = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  const visibleRosters = () => M.availableRosters(C, save);
  const selectedRoster = () => M.getRoster(C, M.rosterAvailable(C, save, save.roster) ? save.roster : C.rosters[0].id);
  const displayName = (p) => p.nickname || p.name;
  let selectIndex = save.unlocked[save.roster] - 1;
  let confirmReset = false;
  let g = null;         // the current round's game state
  let confetti = [];
  let match = null;     // Player vs Player match; null in Pitcher Challenge

  // Event time with sub-frame precision, so swing timing doesn't depend on frame rate.
  function eventTime() {
    if (paused) return time;
    return time + clamp(performance.now() / 1000 - frameReal, 0, 0.1);
  }

  // ------------------------------------------------------------- projection

  function proj(x, z, d) {
    const s = V.focalPx / Math.max(0.5, d + V.cameraBackFt);
    return { x: W / 2 + x * s, y: V.horizonY - (z - V.cameraHeightFt) * s, s };
  }
  function screenToPlate(sx, sy) {
    return { x: (sx - W / 2) / S0, z: V.cameraHeightFt - (sy - V.horizonY) / S0 };
  }
  function clampSweet(p) {
    const m = C.hit.sweetSpotMarginFt;
    return {
      x: clamp(p.x, -ZONE.halfWidthFt - m, ZONE.halfWidthFt + m),
      z: clamp(p.z, ZONE.bottomFt - m, ZONE.topFt + m),
    };
  }

  // --------------------------------------------------------------- drawing utils

  function text(str, x, y, size, color, align = 'center', weight = 700) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x, y);
  }
  function fitText(str, x, y, maxW, size, color, align = 'center', weight = 700) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    while (size > 10 && ctx.measureText(str).width > maxW) {
      size -= 1;
      ctx.font = `${weight} ${size}px ${FONT}`;
    }
    text(str, x, y, size, color, align, weight);
  }
  function rrect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function panel(x, y, w, h, fill = 'rgba(8,16,28,0.82)', stroke = 'rgba(255,255,255,0.15)') {
    rrect(ctx, x, y, w, h, 14);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  function inRect(p, b) { return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; }

  // Buttons are rebuilt every frame; clicks hit-test against the last frame's list.
  function button(x, y, w, h, label, onClick, opts = {}) {
    const b = { x, y, w, h, onClick, round: opts.round };
    buttons.push(b);
    const hover = lastPointerType === 'mouse' && inRect(pointer, b);
    const primary = opts.primary;
    rrect(ctx, x, y, w, h, opts.round ? Math.min(w, h) / 2 : 12);
    ctx.fillStyle = opts.fill || (primary ? (hover ? '#ffd24a' : '#f5b800') : (hover ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.1)'));
    ctx.fill();
    ctx.strokeStyle = primary ? '#ffe28a' : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();
    fitText(label, x + w / 2, y + h / 2 + 1, w - 16, opts.size || 24, primary ? '#1a1200' : '#fff');
    return b;
  }

  // -------------------------------------------------------- static background

  const bg = document.createElement('canvas');
  bg.width = W * 2;
  bg.height = H * 2;
  (function drawBackground() {
    const b = bg.getContext('2d');
    b.scale(2, 2);
    const P = (x, z, d) => proj(x, z, d);
    const ground = (pts, fill) => {
      b.beginPath();
      pts.forEach(([x, d], i) => { const p = P(x, 0, d); if (i) b.lineTo(p.x, p.y); else b.moveTo(p.x, p.y); });
      b.closePath();
      b.fillStyle = fill;
      b.fill();
    };
    const circlePts = (cx, cd, r, n = 40) => Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return [cx + Math.sin(a) * r, cd + Math.cos(a) * r];
    }).filter(([, d]) => d > -3);

    // Sky
    const sky = b.createLinearGradient(0, 0, 0, V.horizonY);
    sky.addColorStop(0, '#0b1f3a');
    sky.addColorStop(1, '#2f5f8f');
    b.fillStyle = sky;
    b.fillRect(0, 0, W, V.horizonY);
    // Light towers
    for (const lx of [120, W - 120]) {
      b.fillStyle = '#1a2533';
      b.fillRect(lx - 3, 40, 6, 120);
      b.fillStyle = '#fff8d8';
      b.fillRect(lx - 34, 28, 68, 18);
      const glow = b.createRadialGradient(lx, 37, 4, lx, 37, 90);
      glow.addColorStop(0, 'rgba(255,248,200,0.35)');
      glow.addColorStop(1, 'rgba(255,248,200,0)');
      b.fillStyle = glow;
      b.fillRect(lx - 90, 0, 180, 130);
    }
    // Stands with a speckled crowd
    const wallTop = P(0, 10, 400).y;
    const wallBottom = P(0, 0, 400).y;
    const standsTop = 150;
    b.fillStyle = '#1b2430';
    b.fillRect(0, standsTop, W, wallTop - standsTop);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const colors = ['#c9d1db', '#8a96a8', '#d8b26a', '#b85a5a', '#5a7cb8', '#e8e8e8'];
    for (let i = 0; i < 2600; i++) {
      b.fillStyle = colors[Math.floor(rnd() * colors.length)];
      b.globalAlpha = 0.35 + rnd() * 0.4;
      b.fillRect(rnd() * W, standsTop + 4 + rnd() * (wallTop - standsTop - 6), 2, 2);
    }
    b.globalAlpha = 1;
    // Outfield wall
    b.fillStyle = '#1f4d32';
    b.fillRect(0, wallTop, W, wallBottom - wallTop);
    b.fillStyle = '#f2c94c';
    b.fillRect(0, wallTop, W, 1.5);
    // Batter's eye in center
    b.fillStyle = '#102a1c';
    b.fillRect(W / 2 - 90, standsTop + 20, 180, wallTop - standsTop - 20);

    // Grass with mowing stripes
    b.fillStyle = '#2f7a3a';
    b.fillRect(0, wallBottom, W, H - wallBottom);
    for (let d = 395; d > 0; d -= 18) {
      const y0 = P(0, 0, d).y;
      const y1 = P(0, 0, Math.max(0, d - 9)).y;
      b.fillStyle = '#358542';
      b.fillRect(0, y0, W, y1 - y0);
    }
    // Warning track
    const wt0 = P(0, 0, 400).y;
    const wt1 = P(0, 0, 385).y;
    b.fillStyle = '#9b7653';
    b.fillRect(0, wt0, W, wt1 - wt0);

    // Infield dirt, inner grass, mound, home plate circle
    const DIRT = '#b98b5e';
    const arc = [];
    for (let a = -71.8; a <= 71.8; a += 4) arc.push([95 * Math.sin(a * Math.PI / 180), 60.5 + 95 * Math.cos(a * Math.PI / 180)]);
    ground([[-14, -2], [-90.2, 90.2], ...arc, [90.2, 90.2], [14, -2]], DIRT);
    ground([[0, 13], [-53, 63.6], [0, 116], [53, 63.6]], '#2f7a3a');
    ground(circlePts(0, 60.5, 9), DIRT);
    ground(circlePts(0, 0, 13), DIRT);
    // Bases
    for (const [x, d] of [[63.6, 63.6], [0, 127.3], [-63.6, 63.6]]) ground([[x - 0.75, d - 0.75], [x + 0.75, d - 0.75], [x + 0.75, d + 0.75], [x - 0.75, d + 0.75]], '#f4f4f4');
    // Foul lines
    b.strokeStyle = 'rgba(255,255,255,0.9)';
    b.lineWidth = 2;
    for (const sgn of [-1, 1]) {
      b.beginPath();
      for (let t = 1; t <= 330; t += 4) {
        const p = P(sgn * t, 0, t);
        if (t === 1) b.moveTo(p.x, p.y); else b.lineTo(p.x, p.y);
      }
      b.stroke();
    }
    // Batter's boxes
    b.strokeStyle = 'rgba(255,255,255,0.75)';
    b.lineWidth = 3;
    for (const sgn of [-1, 1]) {
      const pts = [[sgn * 1.2, -2.5], [sgn * 5.2, -2.5], [sgn * 5.2, 3], [sgn * 1.2, 3]].map(([x, d]) => P(x, 0, d));
      b.beginPath();
      pts.forEach((p, i) => (i ? b.lineTo(p.x, p.y) : b.moveTo(p.x, p.y)));
      b.closePath();
      b.stroke();
    }
    // Home plate
    const plate = [[-PLATE_HALF, 0], [PLATE_HALF, 0], [PLATE_HALF, -PLATE_HALF], [0, -2 * PLATE_HALF], [-PLATE_HALF, -PLATE_HALF]];
    ground(plate, '#f7f7f2');
  })();

  // ------------------------------------------------------------- pitcher looks

  function lookFor(p) { return { ...C.looks.default, ...(C.looks[p.id] || {}) }; }

  // Shades a #rrggbb color: k < 0 darker, k > 0 lighter.
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
    return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
  }

  // A cartoon head in a ball cap, centered at (cx, cy) with head radius r.
  // side: 0 faces you, 1 is a full profile facing screen left (mirror the
  // canvas for screen right).
  function drawFace(cx, cy, r, look, side = 0) {
    const rx = r * (look.face === 'round' ? 1.08 : 0.9);
    const ry = r;
    const off = -side * r * 0.42; // features slide toward the way he faces
    const ell = (x, y, w, h, color, rot = 0) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y, Math.max(0.1, w), Math.max(0.1, h), rot, 0, Math.PI * 2);
      ctx.fill();
    };
    ctx.save();
    // Hair out the back of the cap: down the sides of the face (front) or behind (profile)
    if (look.hairStyle === 'long' || look.hairStyle === 'mullet') {
      const len = look.hairStyle === 'mullet' ? 1.25 : 0.8;
      const wide = look.hairStyle === 'mullet' ? 0.34 : 0.4;
      ctx.fillStyle = look.hair;
      if (side < 0.6) {
        for (const sx of [-1, 1]) {
          rrect(ctx, cx + sx * rx * 0.82 - (sx < 0 ? rx * wide : 0) + off * 0.3, cy - r * 0.35, rx * wide, r * (0.35 + len), r * 0.16);
          ctx.fill();
        }
      } else {
        rrect(ctx, cx + r * 0.05, cy - r * 0.35, rx * 0.95, r * (0.35 + len), r * 0.25);
        ctx.fill();
      }
    } else if (look.hairStyle === 'curly') {
      for (let i = 0; i < 4; i++) {
        for (const sx of side < 0.6 ? [-1, 1] : [1]) {
          ell(cx + sx * rx * (0.9 + 0.06 * (i % 2)) + (side < 0.6 ? off * 0.3 : r * 0.1), cy - r * 0.32 + i * r * 0.16, r * 0.17, r * 0.17, look.hair);
        }
      }
    }
    // Ears
    if (side < 0.6) {
      ell(cx - rx * 0.98 + off * 0.3, cy + r * 0.08, r * 0.2, r * 0.26, shade(look.skin, -0.08));
      ell(cx + rx * 0.98 + off * 0.3, cy + r * 0.08, r * 0.2, r * 0.26, shade(look.skin, -0.08));
    } else {
      ell(cx + r * 0.28, cy + r * 0.08, r * 0.2, r * 0.26, shade(look.skin, -0.08));
    }
    // Head
    ell(cx, cy, rx, ry, look.skin);
    ctx.strokeStyle = shade(look.skin, -0.3);
    ctx.lineWidth = Math.max(0.6, r * 0.05);
    ctx.stroke();
    // Rosy cheeks
    ctx.save();
    ctx.globalAlpha = 0.22;
    for (const ex of side < 0.6 ? [-0.52, 0.52] : [-0.35]) ell(cx + ex * rx + off, cy + r * 0.24, r * 0.14, r * 0.1, '#ff6f61');
    ctx.restore();
    // Sideburns
    if (look.hairStyle === 'short' || look.hairStyle === 'mullet') {
      ctx.fillStyle = look.hair;
      if (side < 0.6) {
        ctx.fillRect(cx - rx * 0.95, cy - r * 0.32, rx * 0.17, r * 0.4);
        ctx.fillRect(cx + rx * 0.78, cy - r * 0.32, rx * 0.17, r * 0.4);
      } else {
        ctx.fillRect(cx + r * 0.12, cy - r * 0.3, r * 0.2, r * 0.4);
      }
    }
    // Beard / stubble
    if (look.facial === 'beard' || look.facial === 'stubble') {
      ctx.save();
      ctx.globalAlpha = look.facial === 'stubble' ? 0.32 : 1;
      ctx.fillStyle = look.hair;
      ctx.beginPath();
      ctx.ellipse(cx + off * 0.4, cy + r * 0.12, rx * (1 - side * 0.25), ry * 0.92, 0, 0.05 * Math.PI, 0.95 * Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // Eyes and eyebrows (the far eye hides in profile)
    const eyes = side < 0.6 ? [-0.36, 0.36] : [-0.3];
    for (const ex of eyes) {
      const x = cx + ex * rx + off;
      ell(x, cy + r * 0.0, r * 0.17, r * 0.2, '#ffffff');
      ell(x - side * r * 0.06, cy + r * 0.02, r * 0.09, r * 0.11, '#1a1a1a');
      ctx.strokeStyle = shade(look.hair, -0.1);
      ctx.lineWidth = Math.max(0.6, r * 0.09);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - r * 0.17, cy - r * 0.18);
      ctx.lineTo(x + r * 0.17, cy - r * 0.21);
      ctx.stroke();
    }
    // Nose
    const big = look.nose === 'big';
    ell(cx + off * 1.25, cy + r * 0.22, r * (big ? 0.2 : 0.12), r * (big ? 0.16 : 0.12), shade(look.skin, -0.18));
    // Mouth, then a mustache over it
    ctx.strokeStyle = look.facial === 'beard' ? shade(look.skin, -0.2) : '#8a3b2e';
    ctx.lineWidth = Math.max(0.6, r * 0.08);
    ctx.beginPath();
    ctx.arc(cx + off * 0.9, cy + r * 0.42, r * 0.22 * (1 - side * 0.4), 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    if (look.facial === 'mustache') {
      ctx.fillStyle = look.hair;
      ctx.beginPath();
      ctx.ellipse(cx + off * 1.0, cy + r * 0.4, r * 0.3 * (1 - side * 0.3), r * 0.1, 0, Math.PI, 0);
      ctx.ellipse(cx + off * 1.0, cy + r * 0.4, r * 0.3 * (1 - side * 0.3), r * 0.05, 0, 0, Math.PI);
      ctx.fill();
    }
    // Cap: crown, a button on top, and the brim
    ctx.fillStyle = look.cap;
    ctx.beginPath();
    ctx.ellipse(cx + side * r * 0.08, cy - r * 0.4, rx * 1.03, r * 0.72, 0, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ell(cx + side * r * 0.08, cy - r * 1.1, r * 0.11, r * 0.07, look.trim === look.cap ? '#ffffff' : look.trim);
    ctx.fillStyle = shade(look.cap, -0.3);
    ctx.beginPath();
    ctx.ellipse(cx + off * 1.4, cy - r * 0.4, rx * (1.12 - side * 0.4), r * 0.17, 0, 0, Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // A round badge: jersey shoulders in team colors with the face on top.
  function drawPortrait(cx, cy, r, p) {
    const look = lookFor(p);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = shade(look.trim, -0.45);
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = '#eef1f5';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 1.12, r * 0.95 * look.build, r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = look.trim;
    ctx.lineWidth = r * 0.08;
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.62, r * 0.2, r * 0.1, 0, 0, Math.PI);
    ctx.stroke();
    drawFace(cx, cy + r * 0.12, r * 0.62, look, 0);
    ctx.restore();
    ctx.strokeStyle = look.trim === look.cap ? 'rgba(255,255,255,0.5)' : look.trim;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ------------------------------------------------------------- pitcher figure

  // A generic stick-and-block figure. w: 0..1 through the windup, 1+ is follow-through.
  // Drawn as a right-hander (a lefty is mirrored). Points are [x, z, f]: x across
  // the body (+ = his glove side), z up, f forward out of his chest. The body
  // turns from the stretch, chest to third base (screen left), to face home.
  function drawPitcher(w, pitcher) {
    const look = lookFor(pitcher);
    const base = proj(0, 0.8, V.moundDistanceFt);
    const s = base.s * look.height;
    ctx.save();
    ctx.translate(base.x, base.y);
    if (pitcher.throws === 'L') ctx.scale(-1, 1);
    const t = clamp((w - V.pitcherTurnStart) / (V.pitcherTurnEnd - V.pitcherTurnStart), 0, 1);
    const turn = (1 - t * t * (3 - 2 * t)) * Math.PI / 2; // 90° sideways .. 0° facing home
    const cosT = Math.cos(turn);
    const sinT = Math.sin(turn);
    const pt = (x, z, f = 0) => [(x * cosT - f * sinT) * s, -z * s];
    const limb = (a, b, width, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(...pt(...a));
      ctx.lineTo(...pt(...b));
      ctx.stroke();
    };
    const lift = w < 1 ? Math.sin(clamp((w - 0.15) / 0.6, 0, 1) * Math.PI) : 0;
    const follow = clamp(w - 1, 0, 1);
    const lean = w < 1 ? 0 : 0.5 * Math.sin(Math.min(1, follow * 2) * Math.PI / 2);
    const PANTS = '#d9dde3';
    const JERSEY = '#eef1f5';
    const TRIM = look.trim;

    const hip = [lean * 0.3, 3.1 - lean * 0.4];
    const shoulderC = [lean * 0.6, 5.1 - lean * 0.6];
    const shR = [shoulderC[0] - 0.55, shoulderC[1]];
    const shL = [shoulderC[0] + 0.55, shoulderC[1]];
    // Throwing arm angle around the shoulder (degrees, 0 = screen right, 90 = up):
    // hands set at the chest, swing down and back, cock up, fire, follow through.
    // The set hands sit out in front of the chest (f) until they break.
    let theta;
    let gloveH;
    let handF;
    if (w < 0.45) {
      theta = -53;
      gloveH = [0.15, 4.0 + lift * 0.4, 0.6];
      handF = 0.6;
    } else if (w < 1) {
      const k = (w - 0.45) / 0.55;
      theta = lerp(-53, -260, Math.pow(k, 1.6));
      gloveH = [shL[0] + 0.6 * k, shL[1] + 0.3 * k, 0.6 * (1 - k)];
      handF = 0.6 * (1 - k);
    } else {
      theta = lerp(-260, -400, Math.min(1, follow * 3));
      gloveH = [shL[0] + 0.2, shL[1] - 0.6];
      handF = 0;
    }
    const tr = theta * Math.PI / 180;
    const handR = [shR[0] + Math.cos(tr) * 1.6, shR[1] + Math.sin(tr) * 1.6, handF];
    // While he's sideways the throwing arm is on the far side: draw it behind the body.
    const throwingArm = () => limb(shR, handR, 0.3, JERSEY);
    if (turn > Math.PI / 4) throwingArm();

    // Legs: the glove-side leg (screen right for a righty) lifts, knee up in front, then strides.
    limb(hip, [-0.6, 0], 0.42, PANTS);
    const stride = w >= 1 ? [0.9, 0] : [0.45 + lift * 0.2, lift * 2.0, lift * 0.3];
    const knee = w >= 1 ? [0.8, 1.4] : [0.55 + lift * 0.5, 1.5 + lift * 1.3, lift * 0.9];
    limb(hip, knee, 0.42, PANTS);
    limb(knee, stride, 0.38, PANTS);
    // Torso, a little narrower side-on
    const torsoW = lerp(1.0, 0.8, sinT) * look.build;
    limb(hip, shoulderC, torsoW, JERSEY);
    limb([hip[0], hip[1] + 0.2, 0.42 * sinT], [shoulderC[0], shoulderC[1] - 0.2, 0.42 * sinT], 0.12, TRIM);
    // Head: a cartoon bobblehead, big on purpose so you can tell who's pitching
    const head = pt(shoulderC[0], shoulderC[1] + 0.78);
    drawFace(head[0], head[1], 0.64 * s, look, sinT);

    if (turn <= Math.PI / 4) throwingArm();
    limb(shL, gloveH, 0.3, JERSEY);
    ctx.fillStyle = '#5b3a1e';
    ctx.beginPath();
    ctx.arc(...pt(...gloveH), 0.32 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---------------------------------------------------------------- ball & bat

  function drawBall(x, z, d, alpha = 1) {
    const p = proj(x, z, d);
    const r = Math.max(2.2, V.ballRadiusFt * p.s);
    ctx.globalAlpha = alpha;
    const grad = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#cfcfc6');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    if (r > 7) {
      ctx.strokeStyle = '#c0392b';
      ctx.lineWidth = Math.max(1, r * 0.09);
      ctx.beginPath();
      ctx.arc(p.x - r * 1.3, p.y, r, -0.6, 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x + r * 1.3, p.y, r, Math.PI - 0.6, Math.PI + 0.6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return p;
  }

  // Bat radius along its length (f: 0 at the knob, 1 at the end): thin handle,
  // a smooth taper, then the full barrel.
  function batRadius(f, rH, rB) {
    if (f < 0.3) return rH;
    if (f > 0.68) return rB;
    const u = (f - 0.3) / 0.38;
    return rH + (rB - rH) * u * u * (3 - 2 * u);
  }

  // Path for the part of a bat from f0 to f1, from screen points h (knob) to t (end).
  function batPath(h, t, rH, rB, f0, f1) {
    const dx = t.x - h.x, dy = t.y - h.y;
    const dl = Math.hypot(dx, dy) || 1;
    const nx = -dy / dl, ny = dx / dl;
    const steps = 10;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const f = f0 + (f1 - f0) * (i / steps);
      const r = batRadius(f, rH, rB);
      const px = h.x + dx * f + nx * r, py = h.y + dy * f + ny * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    if (f1 >= 1) {
      const a = Math.atan2(ny, nx);
      ctx.arc(t.x, t.y, rB, a, a + Math.PI, true);
    }
    for (let i = steps; i >= 0; i--) {
      const f = f0 + (f1 - f0) * (i / steps);
      const r = batRadius(f, rH, rB);
      ctx.lineTo(h.x + dx * f - nx * r, h.y + dy * f - ny * r);
    }
    ctx.closePath();
    return { nx, ny };
  }

  // Draws a bat in its look (cfg.bats[].look). Shared by the batter view and the shop.
  function paintBat(h, t, rH, rB, look) {
    ctx.save();
    // Glow (pulsing on the very best bat)
    if (look.glow) {
      ctx.shadowColor = look.glow;
      ctx.shadowBlur = rB * (look.pulse ? 2.2 + 1.2 * Math.sin(frameReal * 5) : 2.2);
    }
    // Body: shaded across its width so metal bats look round and shiny
    const { nx, ny } = batPath(h, t, rH, rB, 0, 1);
    const grad = ctx.createLinearGradient(t.x + nx * rB, t.y + ny * rB, t.x - nx * rB, t.y - ny * rB);
    grad.addColorStop(0, look.barrel[0]);
    grad.addColorStop(0.45, look.barrel[1]);
    grad.addColorStop(1, look.barrel[2]);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.shadowBlur = 0;
    // Handle and grip tape
    batPath(h, t, rH * 1.02, rB, 0, 0.3);
    ctx.fillStyle = look.handle;
    ctx.fill();
    batPath(h, t, rH * 1.12, rB, 0.02, 0.2);
    ctx.fillStyle = look.grip;
    ctx.fill();
    // Bands near the top of the taper, like the labels on a real bat
    look.bands.forEach((c, i) => {
      const f = 0.6 + i * 0.035;
      batPath(h, t, rH, rB, f, f + 0.022);
      ctx.fillStyle = c;
      ctx.fill();
    });
    // Shine along the barrel
    if (look.shine) {
      const dx = t.x - h.x, dy = t.y - h.y;
      ctx.strokeStyle = `rgba(255,255,255,${look.shine})`;
      ctx.lineWidth = Math.max(1, rB * 0.22);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(h.x + dx * 0.7 + nx * rB * 0.45, h.y + dy * 0.7 + ny * rB * 0.45);
      ctx.lineTo(h.x + dx * 0.95 + nx * rB * 0.45, h.y + dy * 0.95 + ny * rB * 0.45);
      ctx.stroke();
    }
    // Outline and knob
    batPath(h, t, rH, rB, 0, 1);
    ctx.strokeStyle = look.outline;
    ctx.lineWidth = Math.max(1, rB * 0.14);
    ctx.stroke();
    ctx.fillStyle = look.grip;
    ctx.beginPath();
    ctx.arc(h.x, h.y, rH * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Seen from behind a right-handed hitter: hands on the left, barrel reaching
  // across the plate. The sweep is faked by stretching the bat's length.
  function batPose(sweet, swingAge, SWING_DUR) {
    let handX, handZ, ang, len;
    if (swingAge === null || swingAge > SWING_DUR) {
      handX = sweet.x - 1.8;
      handZ = sweet.z + 0.9;
      ang = -1.95; // bat up and back over the shoulder
      len = 0.75;
    } else {
      const k = swingAge / SWING_DUR;
      const contactK = 0.15;
      if (k < contactK) {
        const u = k / contactK;
        handX = lerp(sweet.x - 1.8, sweet.x - 2.1, u);
        handZ = lerp(sweet.z + 0.9, sweet.z - 0.15, u);
        ang = lerp(-1.95, -0.05, u);
        len = lerp(0.75, 1, u);
      } else {
        const u = (k - contactK) / (1 - contactK);
        handX = lerp(sweet.x - 2.1, sweet.x - 1.2, u);
        handZ = lerp(sweet.z - 0.15, sweet.z + 0.8, u);
        ang = lerp(-0.05, 0.9, u);
        len = lerp(1, 0.3, u);
      }
    }
    const L = 2.45 * len;
    const tipX = handX + Math.cos(ang) * L;
    const tipZ = handZ - Math.sin(ang) * L;
    return { h: proj(handX, handZ, 0), t: proj(tipX, tipZ, 0) };
  }

  function drawBat(sweet, swingAge, bat) {
    const SWING_DUR = 0.22;
    const look = bat.look;
    const rH = 0.05 * S0, rB = 0.12 * S0 * bat.barrel;
    // The best bats leave a trail through the swing.
    if (look.trail && swingAge !== null && swingAge <= SWING_DUR + 0.06) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const colors = look.trail === 'fire' ? ['#fff27a', '#ffb02e', '#ff6a00', '#e3260b', '#a01000'] : ['#d9fff0', '#7dffb2', '#39ff88', '#1fd6c8', '#137a6a'];
      for (let i = colors.length; i >= 1; i--) {
        const age = swingAge - i * 0.014;
        if (age < 0) continue;
        const p = batPose(sweet, Math.min(age, SWING_DUR), SWING_DUR);
        ctx.globalAlpha = 0.55 * (1 - i / (colors.length + 1));
        batPath(p.h, p.t, rH, rB * 1.1, 0.5, 1);
        ctx.fillStyle = colors[i - 1];
        ctx.fill();
      }
      ctx.restore();
    }
    const { h, t } = batPose(sweet, swingAge, SWING_DUR);
    paintBat(h, t, rH, rB, look);
    // Electric sparks off the Soldier Tank's barrel
    if (look.trail === 'electric' && (swingAge === null || swingAge > SWING_DUR)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(160,255,210,0.9)';
      ctx.lineWidth = 1.5;
      const seed = Math.floor(frameReal * 12);
      for (let k = 0; k < 2; k++) {
        const rnd = (n) => { const v = Math.sin(seed * 12.9898 + k * 78.233 + n * 37.719) * 43758.5453; return v - Math.floor(v); };
        if (rnd(0) < 0.5) continue;
        const f = 0.7 + rnd(1) * 0.28;
        let x = h.x + (t.x - h.x) * f, y = h.y + (t.y - h.y) * f;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let j = 0; j < 3; j++) { x += (rnd(2 + j) - 0.5) * rB * 2.4; y += (rnd(5 + j) - 0.5) * rB * 2.4; ctx.lineTo(x, y); }
        ctx.stroke();
      }
      ctx.restore();
    }
    // Gloved hands
    ctx.fillStyle = '#1d2a44';
    ctx.beginPath();
    ctx.arc(h.x, h.y, 0.13 * S0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSweetSpot(sweet, ghost) {
    const p = proj(sweet.x, sweet.z, 0);
    const barrel = g && g.bat ? g.bat.barrel : 1;
    ctx.save();
    ctx.globalAlpha = ghost ? 0.45 : 1;
    // Faint ellipse: where contact is still possible
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, C.hit.contactRadiusXFt * barrel * S0, C.hit.contactRadiusZFt * barrel * S0, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Sweet spot: about a ball wide, a little wider on more forgiving bats
    const r = V.ballRadiusFt * S0 * (g && g.bat ? 1 + (g.bat.forgiveness - 1) * 0.8 : 1);
    ctx.strokeStyle = ghost ? '#9fd3ff' : '#ffd24a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p.x - r - 8, p.y); ctx.lineTo(p.x - r + 4, p.y);
    ctx.moveTo(p.x + r - 4, p.y); ctx.lineTo(p.x + r + 8, p.y);
    ctx.moveTo(p.x, p.y - r - 8); ctx.lineTo(p.x, p.y - r + 4);
    ctx.moveTo(p.x, p.y + r - 4); ctx.lineTo(p.x, p.y + r + 8);
    ctx.stroke();
    ctx.restore();
  }

  function drawZone() {
    const tl = proj(-PLATE_HALF, ZONE.topFt, 0);
    const br = proj(PLATE_HALF, ZONE.bottomFt, 0);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 3; i++) {
      const x = lerp(tl.x, br.x, i / 3);
      const y = lerp(tl.y, br.y, i / 3);
      ctx.beginPath(); ctx.moveTo(x, tl.y); ctx.lineTo(x, br.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(tl.x, y); ctx.lineTo(br.x, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  }

  // Faint dotted path of a pitch from u0 to u1 (0 = release, 1 = plate).
  function drawPitchPath(pitch, u0, u1, alpha) {
    const steps = 22;
    for (let i = 0; i <= steps; i++) {
      const u = lerp(u0, u1, i / steps);
      const b = M.ballPosition(pitch, u);
      const p = proj(b.x, b.z, b.d);
      ctx.fillStyle = `rgba(255,255,255,${alpha * (0.25 + 0.75 * i / steps)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1.2, 0.04 * p.s), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ------------------------------------------------------------- round flow

  function newGame(rosterId, level) {
    const roster = M.getRoster(C, rosterId);
    g = {
      level,
      roster,
      rosterId: roster.id,
      versus: !!match,
      pitcher: roster.pitchers[level],
      round: match ? M.createRound(C, match.pitches) : M.createRound(C, undefined, roster.pitchers[level].target),
      bat: match ? C.bats[0] : M.getBat(C, save.bat), // Player vs Player: everyone swings wood
      phase: 'intro',
      phaseStart: time,
      pitch: null,
      releaseAt: 0,
      crossAt: 0,
      crossed: false,
      mittPlayed: false,
      swing: null,      // { at, sweet, result }
      swingAnimAt: null,
      contactAt: 0,
      flight: null,
      last: null,       // { pitch, sweet, result } for the after-pitch overlay
      sweet: { x: 0, z: ZONE_MID },
      feedback: null,
      lastPitchLabel: '–',
      outcome: null,
    };
    paused = false;
    screen = 'play';
  }

  function setPhase(p) {
    g.phase = p;
    g.phaseStart = time;
  }

  function beginPitch() {
    if (!M.startPitch(g.round)) {
      if (M.updateRound(g.round)) setPhase('end');
      return;
    }
    g.pitch = M.generatePitch(C, g.pitcher, Math.random);
    g.swing = null;
    g.crossed = false;
    g.mittPlayed = false;
    g.flight = null;
    setPhase('windup');
  }

  function resolveCurrent(result) {
    g.last = { pitch: g.pitch, sweet: g.swing ? g.swing.sweet : null, result };
    if (!g.crossed) g.lastPitchLabel = pitchLabel(g.pitch);
    M.resolvePitch(g.round, result);
    setPhase(g.round.over ? 'end' : 'ready');
  }

  function pitchLabel(p) { return `${p.typeName} ${Math.round(p.mph)} mph`; }

  function showFeedback(result) {
    const f = M.describeResult(C, result);
    if (!g.versus && result.homeRun) f.text += ` · +${result.points} pts`;
    g.feedback = { ...f, at: time, result };
  }

  function landFlight() {
    const f = g.flight;
    if (f.landed) return;
    f.landed = true;
    f.landedAt = time;
    showFeedback(f.result);
    if (f.result.homeRun) Sound.crowd(clamp((f.result.distance - 380) / 80, 0.3, 1));
  }

  // The player asked for the next pitch now: fast-forward whatever is happening.
  function requestNext() {
    if (!g || paused) return;
    switch (g.phase) {
      case 'intro':
      case 'ready':
        beginPitch();
        break;
      case 'pitch':
        if (time < g.crossAt + 0.05) return; // can't skip a pitch that's still coming
        if (g.swing && g.swing.result.outcome !== 'miss') return; // contact is handled in update
        resolveCurrent(g.swing ? g.swing.result : M.takenPitch());
        showFeedback(g.last.result);
        beginPitch();
        break;
      case 'contact':
      case 'flight': {
        const r = g.swing.result;
        if (r.outcome === 'fair') {
          if (!g.flight) g.flight = { result: r, start: time, travel: 0, landed: false };
          landFlight();
        } else {
          showFeedback(r);
        }
        resolveCurrent(r);
        beginPitch();
        break;
      }
      default:
        break;
    }
  }

  function swing() {
    if (screen !== 'play' || paused || !g) return;
    const at = eventTime();
    if (g.swingAnimAt !== null && at - g.swingAnimAt < 0.3) return;
    g.swingAnimAt = at;
    if (g.phase !== 'pitch' || g.swing) {
      Sound.whiff();
      return; // practice swing between pitches
    }
    const swingAt = at - C.hit.latencyCompSec;
    const result = M.evaluateSwing(C, swingAt - g.crossAt, g.pitch.target.x - g.sweet.x, g.pitch.target.z - g.sweet.z, g.bat);
    g.swing = { at, sweet: { ...g.sweet }, result };
    if (result.outcome === 'miss') Sound.whiff();
  }

  function update(dt) {
    if (screen === 'champion' || screen === 'versusResults' || screen === 'shop') updateConfetti(dt);
    if (screen !== 'play' || paused) return;
    const P = C.pacing;
    const age = time - g.phaseStart;
    if (g.phase !== 'end' && M.updateRound(g.round) && !g.round.inPlay) setPhase('end');

    switch (g.phase) {
      case 'intro':
        if (age >= P.introSec) beginPitch();
        break;
      case 'ready':
        if (age >= P.autoNextSec) beginPitch();
        break;
      case 'windup':
        if (age >= P.windupSec) {
          g.releaseAt = g.phaseStart + P.windupSec;
          g.crossAt = g.releaseAt + g.pitch.flightTime;
          setPhase('pitch');
        }
        break;
      case 'pitch': {
        if (!g.crossed && time >= g.crossAt) {
          g.crossed = true;
          g.lastPitchLabel = pitchLabel(g.pitch);
        }
        const r = g.swing && g.swing.result;
        if (r && r.outcome !== 'miss') {
          const contactAt = Math.max(g.crossAt, g.swing.at);
          if (time >= contactAt) {
            g.contactAt = contactAt;
            Sound.crack(r.quality, g.bat.metal);
            setPhase('contact');
          }
        } else {
          if (!g.mittPlayed && time >= g.crossAt + 0.12) {
            g.mittPlayed = true;
            Sound.mitt();
          }
          if (time >= g.crossAt + P.afterMissSec) {
            const res = r || M.takenPitch();
            resolveCurrent(res);
            showFeedback(res);
          }
        }
        break;
      }
      case 'contact': {
        const r = g.swing.result;
        if (age >= P.contactHoldSec) {
          if (r.outcome === 'fair') {
            const travel = r.contactType === 'grounder'
              ? 1.0
              : Math.max(P.minFlightViewSec, r.hangTime / P.flightPlaybackSpeed);
            g.flight = { result: r, start: time, travel, landed: false };
            setPhase('flight');
          } else {
            resolveCurrent(r);
            showFeedback(r);
          }
        }
        break;
      }
      case 'flight': {
        const f = g.flight;
        if (!f.landed && time - f.start >= f.travel) landFlight();
        if (f.landed && time - f.landedAt >= P.landedHoldSec) resolveCurrent(f.result);
        break;
      }
      case 'end':
        if (age >= P.endOfRoundDelaySec) finishRound();
        break;
      default:
        break;
    }
  }

  function finishRound() {
    if (g.versus) {
      const pl = match.players[match.turn];
      pl.homeRuns = g.round.homeRuns;
      pl.longestHR = g.round.longestHR;
      pl.played = true;
      match.turn++;
      if (match.turn >= match.players.length) {
        screen = 'versusResults';
        startConfetti();
        Sound.fanfare(true);
        Sound.crowd(0.8);
      } else {
        screen = 'turnResults';
      }
      return;
    }
    const res = M.applyRoundToSave(C, save, g.rosterId, g.level, g.round);
    save = res.save;
    writeSave();
    g.outcome = res;
    if (res.wonGame) {
      screen = 'champion';
      startConfetti();
      Sound.fanfare(true);
      Sound.crowd(1);
    } else {
      screen = 'results';
      if (res.passed) Sound.fanfare(false);
    }
  }

  // ------------------------------------------------------------- play screen

  function drawPlay() {
    if (g.phase === 'flight') {
      drawFieldView();
    } else {
      drawBatterView();
    }
    drawHud();
    if (g.phase === 'end') {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, W, H);
      text('ROUND OVER', W / 2, H / 2 - 20, 72, '#fff', 'center', 900);
      text(`${g.round.homeRuns} home run${g.round.homeRuns === 1 ? '' : 's'}`, W / 2, H / 2 + 45, 32, '#ffd24a');
      if (g.round.outOfReach) text(`Not enough pitches left to reach ${g.round.target}`, W / 2, H / 2 + 90, 24, '#ff9a8a', 'center', 700);
    }
    if (paused) drawPause();
  }

  function drawBatterView() {
    ctx.drawImage(bg, 0, 0, W, H);
    const p = g.pitch;
    let w = 0;
    if (g.phase === 'windup') w = (time - g.phaseStart) / C.pacing.windupSec;
    else if (g.releaseAt && time - g.releaseAt < 1.4) w = 1 + (time - g.releaseAt) / 0.8;
    drawPitcher(w, g.pitcher);

    // Pitch type and speed, shown only once the pitch has crossed the plate.
    const shown = (g.phase === 'pitch' && g.crossed) || g.phase === 'contact' ? p
      : (g.phase === 'ready' || g.phase === 'end') && g.last ? g.last.pitch : null;
    if (shown) {
      panel(W / 2 - 150, 150, 300, 40, 'rgba(8,16,28,0.7)');
      text(`${shown.typeName.toUpperCase()} · ${Math.round(shown.mph)} MPH`, W / 2, 171, 22, '#9fd3ff');
    }

    drawZone();

    // Assist: flash where the pitch will cross, only until it's released. On
    // harder pitchers it's a rough zone ("somewhere in here") instead of the exact spot.
    const preview = g.pitcher.previewLocation !== undefined ? g.pitcher.previewLocation : C.assist.previewLocation;
    if (p && preview && g.phase === 'windup') {
      const blinkOn = Math.floor((time - g.phaseStart) * C.assist.previewBlinkHz * 2) % 2 === 0;
      const t = proj(p.previewCenter.x, p.previewCenter.z, 0);
      const r = V.ballRadiusFt * S0 * 1.4 + p.previewFuzzFt * S0;
      ctx.globalAlpha = blinkOn ? 0.95 : 0.3;
      ctx.fillStyle = p.previewFuzzFt > 0 ? 'rgba(255,90,70,0.2)' : 'rgba(255,90,70,0.35)';
      ctx.strokeStyle = '#ff5a46';
      ctx.lineWidth = 3;
      if (p.previewFuzzFt > 0) ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(t.x, t.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(t.x, t.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ff5a46';
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // After a pitch: show its path, where it crossed, and where the sweet spot was.
    const showLast = g.last && (g.phase === 'ready' || g.phase === 'intro' || g.phase === 'end');
    if (showLast) {
      drawPitchPath(g.last.pitch, 0, 1, 0.35);
      const t = proj(g.last.pitch.target.x, g.last.pitch.target.z, 0);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(t.x, t.y, V.ballRadiusFt * S0, 0, Math.PI * 2);
      ctx.stroke();
      if (g.last.sweet) drawSweetSpot(g.last.sweet, true);
    }

    // The pitch in flight
    if (p && g.phase === 'pitch') {
      const s = (time - g.releaseAt) / p.flightTime;
      if (s >= 0) {
        drawPitchPath(p, Math.max(0, s - 0.45), Math.min(1, s), 0.3);
        const b = M.ballPosition(p, s);
        if (b.d > -V.cameraBackFt + 1) drawBall(b.x, b.z, b.d);
      }
    }
    // Batted ball leaving the batter view
    if (g.phase === 'contact') {
      const r = g.swing.result;
      const t = time - g.contactAt;
      const v = r.exitMph * 1.4667;
      const sp = r.sprayDeg * Math.PI / 180;
      const la = r.launchDeg * Math.PI / 180;
      let z = p.target.z + Math.sin(la) * v * t - 16 * t * t;
      if (z < 0.15) z = 0.15 + Math.abs(z) * 0.3;
      drawBall(p.target.x + Math.sin(sp) * Math.cos(la) * v * t, z, Math.cos(sp) * Math.cos(la) * v * t);
      if (t < 0.08) {
        const c = proj(p.target.x, p.target.z, 0);
        ctx.fillStyle = `rgba(255,240,180,${0.8 * (1 - t / 0.08)})`;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 40, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const swingAge = g.swingAnimAt === null ? null : time - g.swingAnimAt;
    drawBat(g.sweet, swingAge, g.bat);
    if (g.phase !== 'end') drawSweetSpot(g.sweet, false);

    drawFeedback();
    if (g.phase === 'intro') {
      panel(W / 2 - 300, 120, 600, g.versus ? 90 : 120);
      if (g.versus) {
        const toBeat = versusScoreToBeat();
        fitText(`${currentPlayer().name}, you're up against ${g.pitcher.name}`, W / 2, 150, 570, 28, '#fff');
        text(toBeat === null ? 'Set the score to beat' : `Score to beat: ${toBeat} HR`, W / 2, 185, 20, '#ffd24a', 'center', 600);
      } else {
        text(`${displayName(g.pitcher)} is on the mound`, W / 2, 150, 28, '#fff');
        text(g.roster.hidden ? `Hit ${g.pitcher.target} home runs off him. Almost nobody does.` : `Hit ${g.pitcher.target} home runs to advance`, W / 2, 185, 20, '#ffd24a', 'center', 600);
        text(`Swinging the ${g.bat.name}`, W / 2, 222, 16, '#9fd3ff', 'center', 600);
      }
    }
    if (lastPointerType === 'touch') drawTouchControls();
    else text('Mouse: aim   Click / Space: swing   N: next pitch   P: pause   M: mute', W / 2, H - 16, 15, 'rgba(255,255,255,0.6)', 'center', 500);
  }

  function drawFeedback() {
    const f = g.feedback;
    if (!f) return;
    const age = time - f.at;
    if (age > 2.6) return;
    const a = age < 2.0 ? 1 : 1 - (age - 2.0) / 0.6;
    ctx.globalAlpha = a;
    const color = { great: '#ffd24a', meh: '#ffffff', bad: '#ff9a8a' }[f.tone];
    panel(W / 2 - 300, 84, 600, 56, 'rgba(8,16,28,0.78)');
    fitText(f.text, W / 2, 113, 570, f.tone === 'great' ? 34 : 28, color, 'center', 800);
    // Timing meter for any swing: center is perfect, the shaded band is fair territory.
    const r = f.result;
    if (r && r.swung) {
      const mx = W / 2, my = 560, mw = 300;
      const k = mw / 2 / C.hit.contactWindowSec;
      ctx.fillStyle = 'rgba(8,16,28,0.7)';
      ctx.fillRect(mx - mw / 2 - 10, my - 16, mw + 20, 32);
      ctx.fillStyle = 'rgba(120,200,120,0.45)';
      ctx.fillRect(mx - C.hit.foulWindowSec * k, my - 6, 2 * C.hit.foulWindowSec * k, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(mx - 1, my - 9, 2, 18);
      const e = clamp(r.timingErr, -C.hit.contactWindowSec * 1.05, C.hit.contactWindowSec * 1.05);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(mx + e * k, my, 7, 0, Math.PI * 2);
      ctx.fill();
      text('EARLY', mx - mw / 2 - 18, my, 12, 'rgba(255,255,255,0.7)', 'right');
      text('LATE', mx + mw / 2 + 18, my, 12, 'rgba(255,255,255,0.7)', 'left');
    }
    ctx.globalAlpha = 1;
  }

  const touchUi = {
    swing: { x: W - 200, y: H - 210, w: 170, h: 170 },
    next: { x: 30, y: H - 140, w: 110, h: 110 },
  };
  function drawTouchControls() {
    const s = touchUi.swing, n = touchUi.next;
    ctx.globalAlpha = 0.85;
    rrect(ctx, s.x, s.y, s.w, s.h, s.w / 2);
    ctx.fillStyle = 'rgba(245,184,0,0.55)';
    ctx.fill();
    ctx.strokeStyle = '#ffe28a';
    ctx.lineWidth = 3;
    ctx.stroke();
    text('SWING', s.x + s.w / 2, s.y + s.h / 2, 30, '#fff', 'center', 900);
    rrect(ctx, n.x, n.y, n.w, n.h, n.w / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.stroke();
    text('NEXT', n.x + n.w / 2, n.y + n.h / 2, 22, '#fff', 'center', 800);
    ctx.globalAlpha = 1;
    text('Drag anywhere to aim', W / 2, H - 16, 15, 'rgba(255,255,255,0.6)', 'center', 500);
  }

  function drawHud() {
    const r = g.round;
    ctx.fillStyle = 'rgba(6,12,22,0.95)';
    ctx.fillRect(0, 0, W, 64);
    if (g.versus) {
      fitText(`PLAYER ${match.turn + 1} OF ${match.players.length} · VS ${g.pitcher.name.toUpperCase()}`, 20, 20, 280, 14, '#9fb3c8', 'left', 700);
      fitText(currentPlayer().name.toUpperCase(), 20, 43, 260, 22, '#fff', 'left', 800);
    } else {
      text(g.roster.hidden ? 'BONUS ROUND' : `${g.roster.short} · LEVEL ${g.level + 1}`, 20, 20, 14, g.roster.hidden ? '#ff8a7a' : '#9fb3c8', 'left', 700);
      fitText(g.pitcher.name.toUpperCase(), 20, 43, 260, 22, '#fff', 'left', 800);
    }

    // Pitcher Challenge shows the level target; versus shows the score to beat.
    const goal = g.versus ? versusScoreToBeat() : g.pitcher.target;
    text(g.versus ? 'HOME RUNS / TO BEAT' : 'HOME RUNS', 400, 18, 12, '#9fb3c8');
    const met = goal !== null && (g.versus ? r.homeRuns > goal : r.homeRuns >= goal);
    text(`${r.homeRuns}`, 385, 43, 30, met ? '#7dff9b' : '#ffd24a', 'right', 900);
    text(goal === null ? '/ –' : `/ ${goal}`, 393, 45, 20, '#cfd8e3', 'left', 700);

    text('PITCHES LEFT', 600, 18, 12, '#9fb3c8');
    text(`${M.pitchesRemaining(r)}`, 600, 43, 28, '#fff', 'center', 900);

    text('LAST PITCH', 800, 18, 12, '#9fb3c8');
    fitText(g.lastPitchLabel, 800, 43, 180, 20, '#fff', 'center', 700);

    if (!g.versus) {
      text('POINTS', 1000, 18, 12, '#9fb3c8');
      fitText((save.points + r.points).toLocaleString(), 1000, 43, 150, 26, '#7dd3ff', 'center', 900);
    }

    // Pause and mute
    button(W - 128, 12, 52, 40, '❚❚', () => { paused = !paused; }, { size: 18 });
    button(W - 66, 12, 52, 40, Sound.isMuted() ? '🔇' : '🔊', () => Sound.toggleMute(), { size: 20 });
  }

  function drawPause() {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, W, H);
    // Pitcher Challenge can visit the Bat Shop mid-round; versus is wood bats only.
    const shop = !g.versus;
    const top = shop ? H / 2 - 190 : H / 2 - 150;
    panel(W / 2 - 220, top, 440, shop ? 380 : 300);
    text('PAUSED', W / 2, top + 50, 44, '#fff', 'center', 900);
    button(W / 2 - 150, top + 110, 300, 60, 'Resume', () => { paused = false; }, { primary: true });
    if (shop) button(W / 2 - 150, top + 190, 300, 60, `🏏 Bat Shop · ${g.bat.name}`, () => openShop('play'), { size: 20 });
    button(W / 2 - 150, top + (shop ? 270 : 190), 300, 60, g.versus ? 'Quit match' : 'Quit to pitcher select', quitRound);
  }

  // Back from the Bat Shop to a paused round: swing whatever bat is now in use.
  function leaveShop() {
    if (shopReturn === 'play' && g && !g.versus) g.bat = M.getBat(C, save.bat);
    screen = shopReturn;
  }

  // Simple overhead view of the batted ball's flight.
  function drawFieldView() {
    const f = g.flight;
    const r = f.result;
    const k = V.fieldViewPxPerFt;
    const hx = W / 2, hy = H - 40;
    const at = (sprayDeg, dist) => {
      const a = sprayDeg * Math.PI / 180;
      return { x: hx + Math.sin(a) * dist * k, y: hy - Math.cos(a) * dist * k };
    };
    ctx.fillStyle = '#16202c';
    ctx.fillRect(0, 0, W, H);
    // Stands beyond the fence
    ctx.fillStyle = '#243142';
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    for (let s = -50; s <= 50; s += 2) { const p = at(s, 520); ctx.lineTo(p.x, p.y); }
    ctx.closePath();
    ctx.fill();
    // Fair territory up to the fence, warning track first
    const fan = (inset, color) => {
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      for (let s = -45; s <= 45; s += 1.5) { const p = at(s, M.fenceDistance(C, s) - inset); ctx.lineTo(p.x, p.y); }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    fan(0, '#9b7653');
    fan(14, '#2f7a3a');
    // Infield
    ctx.fillStyle = '#b98b5e';
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    for (let s = -45; s <= 45; s += 3) { const p = at(s, 150 - Math.abs(s) * 1.2); ctx.lineTo(p.x, p.y); }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2f7a3a';
    const b1 = at(45, 90 * 0.8), b2 = at(0, 127.3 * 0.8), b3 = at(-45, 90 * 0.8);
    ctx.beginPath();
    ctx.moveTo(hx, hy - 10); ctx.lineTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(b3.x, b3.y);
    ctx.closePath();
    ctx.fill();
    // Foul lines and fence
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    for (const s of [-45, 45]) {
      const p = at(s, C.park.lineFt);
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    ctx.strokeStyle = '#f2c94c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let s = -45; s <= 45; s += 1.5) { const p = at(s, M.fenceDistance(C, s)); if (s === -45) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); }
    ctx.stroke();
    for (const s of [-45, -22.5, 0, 22.5, 45]) {
      const d = Math.round(M.fenceDistance(C, s));
      const p = at(s, d + 22);
      text(`${d}`, p.x, p.y, 15, '#f2c94c');
    }
    // Ball
    const raw = clamp((time - f.start) / Math.max(0.01, f.travel), 0, 1);
    const grounder = r.contactType === 'grounder';
    const t = grounder ? 1 - (1 - raw) * (1 - raw) : raw;
    const peak = grounder ? 0 : r.distance * Math.tan(r.launchDeg * Math.PI / 180) / 4;
    const groundPos = at(r.sprayDeg, r.distance * t);
    const height = peak * 4 * t * (1 - t);
    // Trail
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 24; i++) {
      const u = t * i / 24;
      const gp = at(r.sprayDeg, r.distance * u);
      const hh = peak * 4 * u * (1 - u);
      ctx.beginPath();
      ctx.arc(gp.x, gp.y - hh * k * 0.6, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(groundPos.x, groundPos.y, 6, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    const by = groundPos.y - height * k * 0.6;
    const br = 5 + height * 0.035;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(groundPos.x, by, br, 0, Math.PI * 2);
    ctx.fill();
    // Distance readout follows the ball
    const dist = Math.round(r.distance * t);
    panel(groundPos.x - 52, by - br - 44, 104, 32, 'rgba(8,16,28,0.8)');
    text(`${dist} ft`, groundPos.x, by - br - 28, 20, '#fff', 'center', 800);

    if (f.landed) {
      if (r.homeRun) {
        const pulse = 1 + 0.06 * Math.sin((time - f.landedAt) * 12);
        ctx.save();
        ctx.translate(W / 2, 150);
        ctx.scale(pulse, pulse);
        text('HOME RUN!', 0, 0, 84, '#ffd24a', 'center', 900);
        ctx.restore();
      }
      drawFeedback();
    }
    text(`Launch ${Math.round(r.launchDeg)}°   Exit velo ${Math.round(r.exitMph)} mph`, W / 2, H - 16, 16, 'rgba(255,255,255,0.75)', 'center', 600);
  }

  // ------------------------------------------------------------ menu screens

  function drawMenuBackdrop() {
    ctx.drawImage(bg, 0, 0, W, H);
    ctx.fillStyle = 'rgba(4,10,20,0.72)';
    ctx.fillRect(0, 0, W, H);
  }

  function drawTitle() {
    drawMenuBackdrop();
    text('HOME RUN DERBY', W / 2, 150, 88, '#fff', 'center', 900);
    text('PRO 2027', W / 2, 235, 64, '#ffd24a', 'center', 900);
    const badges = C.rosters.filter((r) => save.champion[r.id]).map((r) => r.badge || `${r.name.toUpperCase()} CHAMPION`);
    if (badges.length) fitText(`★ ${badges.join(' · ')} ★`, W / 2, 295, W - 80, 24, '#7dff9b', 'center', 800);
    button(W / 2 - 370, 320, 360, 72, 'PITCHER CHALLENGE', () => { match = null; screen = 'roster'; }, { primary: true, size: 26 });
    button(W / 2 + 10, 320, 360, 72, 'PLAYER VS PLAYER', openVersusSetup, { size: 26 });
    text('Climb the pitcher ladders', W / 2 - 190, 412, 17, '#c4d0de', 'center', 600);
    text(`${C.versus.minPlayers}–${C.versus.maxPlayers} players · most home runs wins`, W / 2 + 190, 412, 17, '#c4d0de', 'center', 600);
    const lines = [
      'Every pitch is hittable. Only home runs count.',
      '25 pitches per round. Press N to call for the next pitch sooner.',
      'Aim the sweet spot with the mouse (or drag on touch). Click, tap, or Space to swing.',
      'Early pulls the ball, late pushes it. Under the ball pops it up, over it hits a grounder.',
    ];
    lines.forEach((l, i) => text(l, W / 2, 485 + i * 34, 19, i === 0 ? '#fff' : '#c4d0de', 'center', 500));
    button(W - 80, 20, 60, 44, Sound.isMuted() ? '🔇' : '🔊', () => Sound.toggleMute(), { size: 20 });
    // When served by the arcade, link back to the game list (not when opened as a file).
    if (location.protocol !== 'file:') button(20, 20, 180, 44, '← All games', () => { location.href = '../../'; }, { size: 18, fill: 'rgba(10,20,34,0.92)' });
  }

  function arsenalText(p) {
    return p.arsenal.map((a) => C.pitchTypes[a.type].name).join(' · ');
  }

  function drawSelect() {
    drawMenuBackdrop();
    // Roster tabs: each roster is its own ladder with its own progress.
    const roster = selectedRoster();
    const tabs = visibleRosters();
    const tw = 260;
    tabs.forEach((r, i) => {
      const tx = W / 2 - (tabs.length * tw + (tabs.length - 1) * 16) / 2 + i * (tw + 16);
      button(tx, 22, tw, 52, r.name.toUpperCase(), () => switchRoster(r.id), { primary: r.id === roster.id, size: 22 });
    });
    const cw = 285, ch = 260, gap = 18;
    const x0 = (W - (cw * 4 + gap * 3)) / 2;
    roster.pitchers.forEach((p, i) => {
      const solo = roster.pitchers.length === 1; // the bonus round: one centered card
      const x = solo ? (W - cw) / 2 : x0 + (i % 4) * (cw + gap);
      const y = solo ? 220 : 95 + Math.floor(i / 4) * (ch + gap);
      const locked = i >= save.unlocked[roster.id];
      const card = { x, y, w: cw, h: ch, onClick: () => { if (!locked) newGame(roster.id, i); } };
      buttons.push(card);
      const hover = (lastPointerType === 'mouse' && inRect(pointer, card)) || selectIndex === i;
      panel(x, y, cw, ch, locked ? 'rgba(20,24,30,0.85)' : hover ? 'rgba(40,64,96,0.95)' : 'rgba(18,34,56,0.92)', hover && !locked ? '#ffd24a' : 'rgba(255,255,255,0.15)');
      const fade = locked ? 0.45 : 1;
      ctx.globalAlpha = fade;
      const tag = roster.hidden ? 'BONUS ROUND' : i === 7 ? 'FINAL BOSS' : i === 6 ? 'BOSS' : `LEVEL ${i + 1}`;
      text(tag, x + 18, y + 26, 14, i >= 6 || roster.hidden ? '#ff8a7a' : '#9fb3c8', 'left', 800);
      text(`${p.throws}HP`, x + cw - 18, y + 26, 14, '#9fb3c8', 'right', 700);
      drawPortrait(x + cw / 2, y + 64, 38, p);
      fitText(p.name, x + cw / 2, y + 122, cw - 30, 24, '#fff', 'center', 800);
      const top = Math.max(...p.arsenal.map((a) => a.mph));
      const sub = p.nickname ? `“${p.nickname}” · tops out ~${top} mph` : p.rank ? `All-time #${p.rank} · tops out ~${top} mph` : `Tops out ~${top} mph`;
      text(sub, x + cw / 2, y + 148, 14, '#c4d0de', 'center', 500);
      fitText(arsenalText(p), x + cw / 2, y + 170, cw - 24, 14, '#9fd3ff', 'center', 600);
      text(`Target: ${p.target} HR`, x + cw / 2, y + 199, 19, '#ffd24a', 'center', 800);
      const best = save.best[p.id];
      const longest = save.longest[p.id];
      const record = best !== undefined ? `Best: ${best} HR${longest ? ` · ${longest} ft` : ''}` : 'Best: –';
      text(record, x + cw / 2, y + 226, 15, '#fff', 'center', 600);
      ctx.globalAlpha = 1;
      if (locked) {
        text('🔒 LOCKED', x + cw / 2, y + ch - 12, 14, '#ffffff', 'center', 800);
      } else if (best !== undefined && best >= p.target) {
        text('✓ CLEARED', x + cw - 18, y + ch - 14, 13, '#7dff9b', 'right', 800);
      }
    });
    button(30, H - 72, 160, 50, '← Back', () => { screen = 'roster'; confirmReset = false; }, { size: 20 });
    button(W - 270, H - 72, 240, 50, confirmReset ? 'Click again to reset' : 'Reset all progress', () => {
      if (confirmReset) {
        const keep = save.roster;
        save = M.defaultSave(C);
        save.roster = keep;
        writeSave();
        selectIndex = 0;
        confirmReset = false;
      } else {
        confirmReset = true;
      }
    }, { size: 18, fill: confirmReset ? 'rgba(200,60,60,0.7)' : undefined });
    button(W / 2 - 190, H - 72, 380, 50, `🏏 Bat Shop · ${save.points.toLocaleString()} pts`, () => openShop('select'), { size: 20, primary: M.canBuyNextBat(C, save) });
    text('Arrow keys + Enter also work · Tab switches roster · B opens the Bat Shop', W / 2, H - 11, 13, 'rgba(255,255,255,0.5)', 'center', 500);
  }

  // --------------------------------------------------------------- bat shop

  function openShop(from) {
    shopReturn = from;
    shopIndex = Math.min(save.batsOwned, C.bats.length - 1);
    shopFlash = null;
    confetti = [];
    screen = 'shop';
  }

  function shopAction(i) {
    const b = C.bats[i];
    if (i < save.batsOwned) {
      save = M.equipBat(C, save, b.id);
      writeSave();
    } else if (i === save.batsOwned && M.canBuyNextBat(C, save)) {
      save = M.buyNextBat(C, save).save;
      writeSave();
      shopFlash = { text: `You got the ${b.name}!`, at: frameReal };
      startConfetti();
      Sound.fanfare(false);
    }
  }

  function drawShop() {
    drawMenuBackdrop();
    drawConfetti();
    text('BAT SHOP', W / 2, 52, 50, '#fff', 'center', 900);
    text(`${save.points.toLocaleString()} PTS`, W - 36, 52, 28, '#7dd3ff', 'right', 900);
    text('Hit home runs in Pitcher Challenge to earn points. The longer the home run, the more it\'s worth.', W / 2, 96, 16, '#c4d0de', 'center', 500);
    const n = C.bats.length;
    const gap = 12;
    const cw = Math.min(200, (W - 60 - gap * (n - 1)) / n);
    const ch = 455;
    const x0 = (W - (n * cw + (n - 1) * gap)) / 2;
    const y = 122;
    const last = C.bats[n - 1];
    const maxPower = last.powerMph || 1, maxBarrel = last.barrel - 1 || 1, maxForgive = last.forgiveness - 1 || 1;
    C.bats.forEach((b, i) => {
      const x = x0 + i * (cw + gap);
      const owned = i < save.batsOwned;
      const isNext = i === save.batsOwned;
      const inUse = save.bat === b.id;
      const card = { x, y, w: cw, h: ch, onClick: () => { shopIndex = i; shopAction(i); } };
      buttons.push(card);
      const hover = (lastPointerType === 'mouse' && inRect(pointer, card)) || shopIndex === i;
      panel(x, y, cw, ch,
        inUse ? 'rgba(22,64,44,0.95)' : hover ? 'rgba(40,64,96,0.95)' : 'rgba(18,34,56,0.92)',
        inUse ? '#7dff9b' : hover ? '#ffd24a' : 'rgba(255,255,255,0.15)');
      ctx.globalAlpha = owned || isNext ? 1 : 0.6;
      text(`BAT ${i + 1}`, x + 14, y + 22, 13, '#9fb3c8', 'left', 800);
      if (i === n - 1) text('THE BEST', x + cw - 14, y + 22, 13, '#7dff9b', 'right', 800);
      fitText(b.name, x + cw / 2, y + 54, cw - 20, 21, '#fff', 'center', 800);
      // The bat, big and diagonal
      paintBat({ x: x + 30, y: y + 262 }, { x: x + cw - 28, y: y + 96 }, 5, 13.5 * b.barrel, b.look);
      // Stats
      const bar = (label, frac, yy, color) => {
        text(label, x + 14, yy, 12, '#9fb3c8', 'left', 800);
        rrect(ctx, x + 14, yy + 9, cw - 28, 8, 4);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fill();
        rrect(ctx, x + 14, yy + 9, Math.max(8, (cw - 28) * (0.12 + 0.88 * frac)), 8, 4);
        ctx.fillStyle = color;
        ctx.fill();
      };
      bar('POWER', b.powerMph / maxPower, y + 292, '#ff9a5a');
      bar('BARREL', (b.barrel - 1) / maxBarrel, y + 326, '#9fd3ff');
      bar('SWEET SPOT', (b.forgiveness - 1) / maxForgive, y + 360, '#ffd24a');
      ctx.globalAlpha = 1;
      // Status / action
      const by = y + ch - 62;
      if (inUse) {
        text('✓ IN USE', x + cw / 2, by + 24, 20, '#7dff9b', 'center', 900);
      } else if (owned) {
        button(x + 16, by, cw - 32, 48, 'Use this bat', () => { shopIndex = i; shopAction(i); }, { size: 18 });
      } else if (isNext && save.points >= b.cost) {
        button(x + 16, by, cw - 32, 48, `Buy · ${b.cost.toLocaleString()}`, () => { shopIndex = i; shopAction(i); }, { size: 18, primary: true });
      } else if (isNext) {
        text(`${b.cost.toLocaleString()} pts`, x + cw / 2, by + 12, 20, '#fff', 'center', 900);
        text(`${(b.cost - save.points).toLocaleString()} more to go`, x + cw / 2, by + 38, 14, '#c4d0de', 'center', 600);
      } else {
        text(`🔒 ${b.cost.toLocaleString()} pts`, x + cw / 2, by + 12, 18, '#c4d0de', 'center', 800);
        text(`Buy bat ${i} first`, x + cw / 2, by + 38, 13, '#9fb3c8', 'center', 600);
      }
    });
    const sel = C.bats[shopIndex];
    if (shopFlash && frameReal - shopFlash.at < 3) fitText(shopFlash.text, W / 2, y + ch + 30, W - 440, 26, '#7dff9b', 'center', 900);
    else fitText(`${sel.name}: ${sel.blurb}`, W / 2, y + ch + 30, W - 440, 18, '#c4d0de', 'center', 600);
    button(30, H - 72, 200, 50, shopReturn === 'play' ? '← Back to game' : '← Back', leaveShop, { size: 20 });
    // Mid-round, this round's points aren't banked yet.
    const pending = shopReturn === 'play' && g ? g.round.points : 0;
    if (pending) text(`+${pending.toLocaleString()} pts from this round get added when it ends`, W - 30, H - 47, 15, '#9fd3ff', 'right', 600);
    else text('Arrow keys + Enter also work', W - 30, H - 47, 15, 'rgba(255,255,255,0.5)', 'right', 500);
  }

  // Pitcher Challenge, step 1: pick a roster. Each card shows that ladder's progress.
  function drawRosterChoice() {
    drawMenuBackdrop();
    text('PITCHER CHALLENGE', W / 2, 70, 48, '#fff', 'center', 900);
    text('Choose your lineup', W / 2, 118, 22, '#c4d0de', 'center', 600);
    const list = visibleRosters();
    const gap = 30;
    const cw = Math.min(470, (W - 80 - gap * (list.length - 1)) / list.length);
    const ch = 380;
    const x0 = W / 2 - (list.length * cw + (list.length - 1) * gap) / 2;
    list.forEach((r, i) => {
      const x = x0 + i * (cw + gap);
      const y = 160;
      const card = { x, y, w: cw, h: ch, onClick: () => chooseRoster(r.id) };
      buttons.push(card);
      const hover = (lastPointerType === 'mouse' && inRect(pointer, card)) || save.roster === r.id;
      panel(x, y, cw, ch, hover ? 'rgba(40,64,96,0.95)' : 'rgba(18,34,56,0.92)', hover ? '#ffd24a' : 'rgba(255,255,255,0.15)');
      fitText(r.name.toUpperCase(), x + cw / 2, y + 60, cw - 30, 40, r.hidden ? '#ff8a7a' : '#fff', 'center', 900);
      fitText(r.blurb || '', x + cw / 2, y + 105, cw - 40, 19, '#c4d0de', 'center', 600);
      if (r.pitchers.length === 1) {
        const p = r.pitchers[0];
        fitText(p.nickname ? `${p.nickname} (${p.name})` : p.name, x + cw / 2, y + 150, cw - 40, 18, '#9fd3ff', 'center', 600);
        const best = save.best[p.id];
        text(`Needs ${p.target} home runs`, x + cw / 2, y + 215, 24, '#ffd24a', 'center', 800);
        text(best !== undefined ? `Your best: ${best}` : 'Not faced yet', x + cw / 2, y + 250, 18, '#fff', 'center', 600);
        if (save.champion[r.id]) text(`★ ${r.badge || 'CHAMPION'} ★`, x + cw / 2, y + 290, 20, '#7dff9b', 'center', 800);
      } else {
        const first = r.pitchers[0].name;
        const last = r.pitchers[r.pitchers.length - 1].name;
        fitText(`${first} → ${last}`, x + cw / 2, y + 150, cw - 40, 18, '#9fd3ff', 'center', 600);
        const cleared = r.pitchers.filter((p) => (save.best[p.id] || 0) >= p.target).length;
        text(`${save.unlocked[r.id]} of ${r.pitchers.length} unlocked`, x + cw / 2, y + 215, 24, '#ffd24a', 'center', 800);
        text(`${cleared} cleared`, x + cw / 2, y + 250, 18, '#fff', 'center', 600);
        if (save.champion[r.id]) text('★ CHAMPION ★', x + cw / 2, y + 290, 20, '#7dff9b', 'center', 800);
      }
      text('PLAY', x + cw / 2, y + ch - 40, 24, hover ? '#ffd24a' : '#fff', 'center', 900);
    });
    button(30, H - 72, 160, 50, '← Back', () => { screen = 'title'; }, { size: 20 });
    text('← → and Enter also work', W / 2, H - 47, 15, 'rgba(255,255,255,0.55)', 'center', 500);
  }

  function chooseRoster(id) {
    switchRoster(id);
    selectIndex = save.unlocked[save.roster] - 1;
    screen = 'select';
  }

  function switchRoster(id) {
    if (save.roster === id) return;
    save.roster = id;
    writeSave();
    selectIndex = save.unlocked[id] - 1;
    confirmReset = false;
  }

  function drawResults() {
    drawMenuBackdrop();
    const o = g.outcome;
    const p = g.pitcher;
    const r = g.round;
    panel(W / 2 - 330, 60, 660, 560);
    text(`vs ${p.name}`, W / 2, 105, 26, '#c4d0de', 'center', 700);
    text(`${r.homeRuns}`, W / 2, 205, 130, o.passed ? '#7dff9b' : '#ffd24a', 'center', 900);
    text(`HOME RUN${r.homeRuns === 1 ? '' : 'S'}  ·  TARGET ${p.target}`, W / 2, 290, 22, '#fff', 'center', 800);
    text(o.passed ? 'TARGET MET!' : r.outOfReach ? 'Out of reach: not enough pitches left' : `${p.target - r.homeRuns} short of the target`, W / 2, 335, 30, o.passed ? '#7dff9b' : '#ff9a8a', 'center', 900);
    text(`Longest home run: ${r.longestHR ? `${r.longestHR} ft` : '–'}`, W / 2, 385, 20, '#fff', 'center', 600);
    text(`Pitches used: ${r.pitchesThrown}/${r.maxPitches}   Best vs ${p.name.split(' ').pop()}: ${save.best[p.id] || 0}`, W / 2, 418, 17, '#c4d0de', 'center', 500);
    text(`+${o.pointsEarned.toLocaleString()} points   ·   ${save.points.toLocaleString()} total`, W / 2, 452, 20, '#7dd3ff', 'center', 800);
    const notes = [];
    if (o.newBest) notes.push('New personal best!');
    if (o.unlockedNew) notes.push(`Unlocked: ${g.roster.pitchers[g.level + 1].name}`);
    const affordable = M.canBuyNextBat(C, save);
    if (affordable) notes.push(`You can afford the ${M.nextBat(C, save).name}!`);
    if (notes.length) fitText(notes.join('   '), W / 2, 485, 620, 18, '#ffd24a', 'center', 800);
    const hasNext = g.level + 1 < g.roster.pitchers.length && g.level + 1 < save.unlocked[g.rosterId];
    const list = [['Retry', () => newGame(g.rosterId, g.level), !o.passed]];
    if (hasNext) list.push(['Next pitcher', () => { selectIndex = g.level + 1; newGame(g.rosterId, g.level + 1); }, o.passed]);
    list.push(['Pitcher select', () => { save.roster = g.rosterId; selectIndex = g.level; screen = 'select'; }, false]);
    if (affordable) list.push(['Bat Shop', () => openShop('results'), false]);
    const gap = 14;
    const bw = Math.min(190, (620 - gap * (list.length - 1)) / list.length);
    const bx = W / 2 - (list.length * bw + (list.length - 1) * gap) / 2;
    list.forEach(([label, fn, primary], i) => button(bx + i * (bw + gap), 515, bw, 64, label, fn, { primary, size: 22 }));
  }

  function startConfetti() {
    confetti = Array.from({ length: 160 }, () => ({
      x: Math.random() * W, y: -Math.random() * H, vy: 80 + Math.random() * 160,
      vx: -40 + Math.random() * 80, r: Math.random() * Math.PI, vr: -4 + Math.random() * 8,
      c: ['#ffd24a', '#7dff9b', '#9fd3ff', '#ff8a7a', '#ffffff'][Math.floor(Math.random() * 5)],
    }));
  }
  function updateConfetti(dt) {
    for (const c of confetti) {
      c.y += c.vy * dt; c.x += c.vx * dt; c.r += c.vr * dt;
      if (c.y > H + 10) { c.y = -10; c.x = Math.random() * W; }
    }
  }

  function drawConfetti() {
    for (const c of confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.r);
      ctx.fillStyle = c.c;
      ctx.fillRect(-5, -3, 10, 6);
      ctx.restore();
    }
  }

  function drawChampion() {
    drawMenuBackdrop();
    drawConfetti();
    const r = g.round;
    const bonus = C.rosters.find((x) => x.hidden && x.unlockedBy === g.rosterId);
    text('🏆', W / 2, 140, 90, '#fff');
    if (g.roster.hidden) {
      text('LEGEND', W / 2, 250, 96, '#ffd24a', 'center', 900);
      text(`You took ${displayName(g.pitcher)} deep ${r.homeRuns} times.`, W / 2, 330, 26, '#fff', 'center', 700);
      if (r.longestHR) text(`Longest: ${r.longestHR} ft`, W / 2, 370, 20, '#c4d0de', 'center', 600);
      text('Almost nobody does that.', W / 2, 410, 20, '#c4d0de', 'center', 500);
    } else {
      text('CHAMPION', W / 2, 250, 96, '#ffd24a', 'center', 900);
      text(`You beat ${g.pitcher.name} with ${r.homeRuns} home runs.`, W / 2, 330, 26, '#fff', 'center', 700);
      if (r.longestHR) text(`Longest: ${r.longestHR} ft`, W / 2, 370, 20, '#c4d0de', 'center', 600);
      if (bonus) text("Wait... someone's warming up in the bullpen.", W / 2, 410, 22, '#ff8a7a', 'center', 800);
      else text(`${g.roster.name} champion! Every pitcher is unlocked. Go chase some high scores.`, W / 2, 410, 20, '#c4d0de', 'center', 500);
    }
    if (bonus) {
      const p = bonus.pitchers[0];
      button(W / 2 - 480, 470, 300, 64, `Face ${displayName(p)}`, () => { save.roster = bonus.id; newGame(bonus.id, 0); }, { primary: true });
      button(W / 2 - 150, 470, 300, 64, 'See results', () => { screen = 'results'; });
      button(W / 2 + 180, 470, 300, 64, 'Pitcher select', () => { save.roster = g.rosterId; selectIndex = g.level; screen = 'select'; });
    } else {
      button(W / 2 - 320, 470, 300, 64, 'See results', () => { screen = 'results'; }, { primary: true });
      button(W / 2 + 20, 470, 300, 64, 'Pitcher select', () => { save.roster = g.rosterId; selectIndex = g.level; screen = 'select'; });
    }
  }


  // -------------------------------------------------------- player vs player
  // Everyone bats one full round against the same pitcher; most home runs wins.
  // Versus rounds never touch Pitcher Challenge progress.

  const VS = C.versus;
  const setupEl = document.getElementById('versus-setup');
  const formEl = document.getElementById('versus-form');
  const namesEl = document.getElementById('vs-names');
  const countEl = document.getElementById('vs-count');
  const minusEl = document.getElementById('vs-minus');
  const plusEl = document.getElementById('vs-plus');
  const pitcherEl = document.getElementById('vs-pitcher');
  const pitchesEl = document.getElementById('vs-pitches');

  function loadVersusPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(C.versusStorageKey));
      if (p && Array.isArray(p.names)) return p;
    } catch (e) { /* corrupt or unavailable */ }
    return { count: VS.minPlayers, names: [], pitcher: `${C.rosters[0].id}:0`, pitches: C.round.maxPitches };
  }
  let versusPrefs = loadVersusPrefs();

  // Pitchers grouped by roster; an option's value is "rosterId:levelIndex".
  // Rebuilt each time the form opens so a newly unlocked bonus round shows up.
  function buildPitcherOptions() {
    pitcherEl.textContent = '';
    for (const r of visibleRosters()) {
      const group = document.createElement('optgroup');
      group.label = r.name;
      r.pitchers.forEach((p, i) => {
        const o = document.createElement('option');
        o.value = `${r.id}:${i}`;
        o.textContent = p.nickname ? `${p.nickname} (${p.name})` : p.rank ? `${p.name} (all-time #${p.rank})` : `${i + 1}. ${p.name}`;
        group.appendChild(o);
      });
      pitcherEl.appendChild(group);
    }
  }
  function parsePitcherKey(key) {
    const [wanted, idx] = String(key).split(':');
    const rosterId = M.rosterAvailable(C, save, wanted) ? wanted : C.rosters[0].id;
    const roster = M.getRoster(C, rosterId);
    return { rosterId: roster.id, index: clamp(Number(idx) || 0, 0, roster.pitchers.length - 1) };
  }

  // Pitches per turn: step, 2×step, … up to the normal round length.
  const pitchChoices = [];
  for (let n = VS.pitchCountStep; n < C.round.maxPitches; n += VS.pitchCountStep) pitchChoices.push(n);
  pitchChoices.push(C.round.maxPitches);
  pitchChoices.forEach((n) => {
    const o = document.createElement('option');
    o.value = String(n);
    o.textContent = `${n} per player`;
    pitchesEl.appendChild(o);
  });

  function nameInputs() { return Array.from(namesEl.querySelectorAll('input')); }

  function renderNameInputs(count) {
    const typed = nameInputs().map((i) => i.value);
    namesEl.textContent = '';
    for (let i = 0; i < count; i++) {
      const row = document.createElement('div');
      row.className = 'row';
      const label = document.createElement('label');
      label.className = 'label';
      label.htmlFor = `vs-name-${i}`;
      label.textContent = `Player ${i + 1}`;
      const input = document.createElement('input');
      input.id = `vs-name-${i}`;
      input.maxLength = VS.nameMaxLength;
      input.placeholder = `Player ${i + 1}`;
      input.value = typed[i] !== undefined ? typed[i] : (versusPrefs.names[i] || '');
      // Enter moves to the next name; on the last one it starts the match.
      input.addEventListener('keydown', (e) => {
        const all = nameInputs();
        const idx = all.indexOf(input);
        if (e.key === 'Enter' && idx < all.length - 1) {
          e.preventDefault();
          all[idx + 1].focus();
        }
      });
      row.append(label, input);
      namesEl.appendChild(row);
    }
    countEl.textContent = String(count);
    minusEl.disabled = count <= VS.minPlayers;
    plusEl.disabled = count >= VS.maxPlayers;
  }

  function openVersusSetup() {
    screen = 'versusSetup';
    g = null;
    match = null;
    namesEl.textContent = '';
    renderNameInputs(clamp(versusPrefs.count || VS.minPlayers, VS.minPlayers, VS.maxPlayers));
    buildPitcherOptions();
    // Older prefs stored just an index into the first roster.
    const pk = versusPrefs.pitcher || `${C.rosters[0].id}:${versusPrefs.pitcherIndex || 0}`;
    const parsed = parsePitcherKey(pk);
    pitcherEl.value = `${parsed.rosterId}:${parsed.index}`;
    pitchesEl.value = String(pitchChoices.includes(versusPrefs.pitches) ? versusPrefs.pitches : C.round.maxPitches);
    setupEl.hidden = false;
    // Don't pop up the on-screen keyboard on phones until they tap a name.
    if (lastPointerType === 'mouse') nameInputs()[0].focus();
  }

  function closeVersusSetup() {
    setupEl.hidden = true;
    if (document.activeElement) document.activeElement.blur();
  }

  minusEl.addEventListener('click', () => { Sound.click(); renderNameInputs(Math.max(VS.minPlayers, nameInputs().length - 1)); });
  plusEl.addEventListener('click', () => {
    Sound.click();
    renderNameInputs(Math.min(VS.maxPlayers, nameInputs().length + 1));
    const all = nameInputs();
    if (lastPointerType === 'mouse') all[all.length - 1].focus();
  });
  document.getElementById('vs-back').addEventListener('click', () => {
    Sound.click();
    closeVersusSetup();
    screen = 'title';
  });
  setupEl.addEventListener('pointerdown', (e) => {
    Sound.unlock();
    lastPointerType = e.pointerType === 'mouse' ? 'mouse' : 'touch';
  });
  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    Sound.unlock();
    Sound.click();
    const raw = nameInputs().map((i) => i.value.trim().slice(0, VS.nameMaxLength));
    // Blank names get a default; duplicate names get a number so standings stay readable.
    const used = new Set();
    const names = raw.map((n, i) => {
      const base = n || `Player ${i + 1}`;
      let name = base;
      for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} ${k}`;
      used.add(name.toLowerCase());
      return name;
    });
    const { rosterId, index: pitcherIndex } = parsePitcherKey(pitcherEl.value);
    const pitches = Number(pitchesEl.value);
    versusPrefs = { count: names.length, names: raw, pitcher: `${rosterId}:${pitcherIndex}`, pitches };
    try { localStorage.setItem(C.versusStorageKey, JSON.stringify(versusPrefs)); } catch (err) { /* ignore */ }
    closeVersusSetup();
    startMatch(names, rosterId, pitcherIndex, pitches);
  });

  function startMatch(names, rosterId, pitcherIndex, pitches) {
    match = {
      rosterId,
      pitcherIndex,
      pitches,
      players: names.map((name) => ({ name, homeRuns: 0, longestHR: 0, played: false })),
      turn: 0,
    };
    newGame(rosterId, pitcherIndex);
  }

  function rematch() { startMatch(match.players.map((p) => p.name), match.rosterId, match.pitcherIndex, match.pitches); }
  function matchPitcher() { return M.getRoster(C, match.rosterId).pitchers[match.pitcherIndex]; }
  function currentPlayer() { return match.players[match.turn]; }
  function versusScoreToBeat() {
    const done = match.players.filter((p) => p.played);
    return done.length ? Math.max(...done.map((p) => p.homeRuns)) : null;
  }

  function quitRound() {
    paused = false;
    g = null;
    if (match) {
      match = null;
      screen = 'title';
    } else {
      screen = 'select';
    }
  }

  function toTitle() {
    match = null;
    g = null;
    screen = 'title';
  }

  // Ranked table of players who have batted.
  function drawStandings(players, y) {
    const { ranked } = M.rankPlayers(players);
    const x0 = W / 2 - 280;
    text('#', x0 + 20, y, 14, '#9fb3c8', 'center', 700);
    text('PLAYER', x0 + 50, y, 14, '#9fb3c8', 'left', 700);
    text('HR', x0 + 420, y, 14, '#9fb3c8', 'center', 700);
    text('LONGEST', x0 + 520, y, 14, '#9fb3c8', 'center', 700);
    ranked.forEach((p, i) => {
      const ry = y + 38 + i * 40;
      const lead = p.rank === 1;
      rrect(ctx, x0, ry - 17, 560, 34, 8);
      ctx.fillStyle = lead ? 'rgba(255,210,74,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.fill();
      text(`${p.rank}`, x0 + 20, ry, 20, lead ? '#ffd24a' : '#fff', 'center', 900);
      fitText(p.name, x0 + 50, ry, 320, 20, '#fff', 'left', 700);
      text(`${p.homeRuns}`, x0 + 420, ry, 22, lead ? '#ffd24a' : '#fff', 'center', 900);
      text(p.longestHR ? `${p.longestHR} ft` : '–', x0 + 520, ry, 17, '#c4d0de', 'center', 600);
    });
  }

  function drawTurnResults() {
    drawMenuBackdrop();
    const last = match.players[match.turn - 1];
    const next = currentPlayer();
    panel(W / 2 - 330, 40, 660, 640);
    fitText(`${last.name} vs ${matchPitcher().name} · ${match.pitches} pitches`, W / 2, 80, 600, 24, '#c4d0de', 'center', 700);
    text(`${last.homeRuns}`, W / 2, 158, 100, '#ffd24a', 'center', 900);
    text(`HOME RUN${last.homeRuns === 1 ? '' : 'S'}`, W / 2, 222, 22, '#fff', 'center', 800);
    drawStandings(match.players.filter((p) => p.played), 275);
    fitText(`Pass it to ${next.name}`, W / 2, 500, 600, 26, '#fff', 'center', 800);
    text(`Score to beat: ${versusScoreToBeat()} HR`, W / 2, 535, 18, '#ffd24a', 'center', 700);
    button(W / 2 - 200, 570, 400, 64, `Start ${next.name}'s turn`, () => newGame(match.rosterId, match.pitcherIndex), { primary: true });
    button(30, H - 70, 170, 50, 'Quit match', toTitle, { size: 18 });
  }

  function drawVersusResults() {
    drawMenuBackdrop();
    drawConfetti();
    const { ranked, winners } = M.rankPlayers(match.players);
    panel(W / 2 - 360, 30, 720, 660);
    text('🏆', W / 2, 85, 56, '#fff');
    const title = winners.length === 1 ? `${winners[0].name} wins!` : `Tie: ${winners.map((p) => p.name).join(' & ')}`;
    fitText(title, W / 2, 158, 660, 54, '#ffd24a', 'center', 900);
    const tiebreak = winners.length === 1 && ranked[1] && ranked[1].homeRuns === ranked[0].homeRuns;
    text(tiebreak ? 'Tied on home runs; won on the longest home run' : `vs ${matchPitcher().name} · ${match.pitches} pitches each`, W / 2, 205, 18, '#c4d0de', 'center', 600);
    drawStandings(match.players, 255);
    const bw = 200;
    const bx = W / 2 - (3 * bw + 40) / 2;
    button(bx, 590, bw, 64, 'Rematch', rematch, { primary: true });
    button(bx + bw + 20, 590, bw, 64, 'New match', openVersusSetup);
    button(bx + 2 * (bw + 20), 590, bw, 64, 'Main menu', toTitle);
  }

  // ------------------------------------------------------------------ input

  function toLogical(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  }

  function hitButton(p) {
    for (let i = buttons.length - 1; i >= 0; i--) {
      if (inRect(p, buttons[i])) return buttons[i];
    }
    return null;
  }

  const drag = { id: null, lastX: 0, lastY: 0, startX: 0, startY: 0, t0: 0 };
  const TOUCH_AIM_GAIN = 1.4;

  canvas.addEventListener('pointerdown', (e) => {
    Sound.unlock();
    lastPointerType = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    const p = toLogical(e);
    pointer = p;
    const b = hitButton(p);
    if (b) {
      Sound.click();
      b.onClick();
      e.preventDefault();
      return;
    }
    if (screen !== 'play' || paused) return;
    if (lastPointerType === 'touch') {
      if (inRect(p, touchUi.swing)) { swing(); return; }
      if (inRect(p, touchUi.next)) { requestNext(); return; }
      Object.assign(drag, { id: e.pointerId, lastX: p.x, lastY: p.y, startX: p.x, startY: p.y, t0: performance.now() });
    } else if (e.button === 0) {
      g.sweet = clampSweet(screenToPlate(p.x, p.y));
      swing();
    }
    e.preventDefault();
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = toLogical(e);
    pointer = p;
    if (e.pointerType === 'mouse') {
      lastPointerType = 'mouse';
      if (screen === 'play' && g && !paused) g.sweet = clampSweet(screenToPlate(p.x, p.y));
    } else if (drag.id === e.pointerId && screen === 'play' && g && !paused) {
      // Touch aims relatively so your finger never covers the ball.
      g.sweet = clampSweet({
        x: g.sweet.x + ((p.x - drag.lastX) / S0) * TOUCH_AIM_GAIN,
        z: g.sweet.z - ((p.y - drag.lastY) / S0) * TOUCH_AIM_GAIN,
      });
      drag.lastX = p.x;
      drag.lastY = p.y;
    }
  });

  const endDrag = (e) => {
    if (drag.id !== e.pointerId) return;
    const p = toLogical(e);
    const quickTap = performance.now() - drag.t0 < 220 && Math.hypot(p.x - drag.startX, p.y - drag.startY) < 14;
    drag.id = null;
    if (quickTap && screen === 'play') swing();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', (e) => { if (drag.id === e.pointerId) drag.id = null; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    Sound.unlock();
    const k = e.key;
    // The versus setup form handles its own typing and buttons.
    if (screen === 'versusSetup') {
      if (k === 'Escape') { closeVersusSetup(); screen = 'title'; }
      return;
    }
    if (k === ' ' || k === 'ArrowUp' || k === 'ArrowDown') e.preventDefault();
    if (k === 'm' || k === 'M') { Sound.toggleMute(); return; }
    if (e.repeat) return;
    if (screen === 'play') {
      if (k === ' ') swing();
      else if (k === 'n' || k === 'N' || k === 'Enter') { if (paused) paused = false; else requestNext(); }
      else if (k === 'Escape' || k === 'p' || k === 'P') paused = !paused;
      else if (paused && (k === 'q' || k === 'Q')) quitRound();
      else if (paused && !g.versus && (k === 'b' || k === 'B')) openShop('play');
    } else if (screen === 'title') {
      if (k === 'Enter' || k === ' ') { match = null; screen = 'roster'; }
    } else if (screen === 'roster') {
      const list = visibleRosters();
      const i = Math.max(0, list.findIndex((r) => r.id === save.roster));
      if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'Tab') {
        e.preventDefault();
        const step = k === 'ArrowLeft' ? -1 : 1;
        switchRoster(list[(i + step + list.length) % list.length].id);
      } else if (k === 'Enter' || k === ' ') chooseRoster(save.roster);
      else if (k === 'Escape') screen = 'title';
    } else if (screen === 'select') {
      const n = selectedRoster().pitchers.length;
      if (k === 'ArrowRight') selectIndex = Math.min(n - 1, selectIndex + 1);
      else if (k === 'ArrowLeft') selectIndex = Math.max(0, selectIndex - 1);
      else if (k === 'ArrowDown') selectIndex = Math.min(n - 1, selectIndex + 4);
      else if (k === 'ArrowUp') selectIndex = Math.max(0, selectIndex - 4);
      else if ((k === 'Enter' || k === ' ') && selectIndex < save.unlocked[selectedRoster().id]) newGame(selectedRoster().id, selectIndex);
      else if (k === 'Tab') {
        e.preventDefault();
        const list = visibleRosters();
        const i = Math.max(0, list.findIndex((r) => r.id === save.roster));
        switchRoster(list[(i + 1) % list.length].id);
      }
      else if (k === 'b' || k === 'B') openShop('select');
      else if (k === 'Escape') screen = 'roster';
    } else if (screen === 'shop') {
      if (k === 'ArrowRight') shopIndex = Math.min(C.bats.length - 1, shopIndex + 1);
      else if (k === 'ArrowLeft') shopIndex = Math.max(0, shopIndex - 1);
      else if (k === 'Enter' || k === ' ') shopAction(shopIndex);
      else if (k === 'Escape') leaveShop();
    } else if (screen === 'results') {
      if (k === 'Enter' || k === ' ') newGame(g.rosterId, g.outcome.passed && g.level + 1 < save.unlocked[g.rosterId] ? g.level + 1 : g.level);
      else if (k === 'Escape') screen = 'select';
    } else if (screen === 'champion') {
      if (k === 'Enter' || k === ' ' || k === 'Escape') screen = 'results';
    } else if (screen === 'turnResults') {
      if (k === 'Enter' || k === ' ') newGame(match.rosterId, match.pitcherIndex);
    } else if (screen === 'versusResults') {
      if (k === 'Enter' || k === ' ') rematch();
      else if (k === 'Escape') toTitle();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === 'play' && g && g.phase !== 'end') paused = true;
  });

  // Read-only peek at game state for automated playtesting (open index.html#debug).
  if (location.hash === '#debug') {
    window.HRD = { game: () => g, time: () => time, screen: () => screen, save: () => save, match: () => match, proj };
  }

  // ------------------------------------------------------------------- loop

  let lastReal = performance.now() / 1000;
  function frame() {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - lastReal);
    lastReal = now;
    if (!paused) time += dt;
    frameReal = now;
    update(dt);
    // Music runs from the first pitch until the round ends, and pauses with the game.
    Sound.setMusic(screen === 'play' && !!g && !paused && g.round.pitchesThrown > 0 && g.phase !== 'end', g);

    buttons = [];
    ctx.clearRect(0, 0, W, H);
    canvas.classList.toggle('aiming', screen === 'play' && !paused && lastPointerType === 'mouse' && pointer.y > 70);
    if (screen === 'title') drawTitle();
    else if (screen === 'roster') drawRosterChoice();
    else if (screen === 'select') drawSelect();
    else if (screen === 'shop') drawShop();
    else if (screen === 'play') drawPlay();
    else if (screen === 'results') drawResults();
    else if (screen === 'champion') drawChampion();
    else if (screen === 'versusSetup') drawMenuBackdrop();
    else if (screen === 'turnResults') drawTurnResults();
    else if (screen === 'versusResults') drawVersusResults();
    // Version, small in the corner of every screen
    if (window.HRD_VERSION) text(`v${window.HRD_VERSION}`, W - 10, H - 9, 12, 'rgba(255,255,255,0.4)', 'right', 600);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
