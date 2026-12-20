// Floor Is Lava: screens, input, and drawing. The rules live in model.js and
// every number in config.js.
(function () {
  'use strict';

  const C = window.LAVA_CONFIG;
  const M = window.LAVA_MODEL;
  const Sound = window.LAVA_SOUND;
  const W = C.view.width;
  const H = C.view.height;
  const LAVA = C.view.lavaY;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const INK = '#3a2216';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  // ------------------------------------------------------------ canvas sizing

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = `${Math.floor(W * scale)}px`;
    canvas.style.height = `${Math.floor(H * scale)}px`;
    canvas.width = Math.floor(W * scale * dpr);
    canvas.height = Math.floor(H * scale * dpr);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------- save

  function loadSave() {
    try { return M.normalizeSave(C, JSON.parse(localStorage.getItem(C.storageKey))); } catch (e) { /* corrupt or unavailable */ }
    return M.defaultSave();
  }
  function writeSave() {
    try { localStorage.setItem(C.storageKey, JSON.stringify(save)); } catch (e) { /* ignore */ }
  }
  let save = loadSave();

  // ------------------------------------------------------------------ state

  let screen = 'title';     // 'title' | 'select' | 'play' | 'complete' | 'win'
  let clock = 0;            // real seconds, for menu animation
  let buttons = [];
  let g = null;             // the level being played
  const levels = [];
  const levelAt = (i) => levels[i] || (levels[i] = M.buildLevel(C, i));

  function startLevel(i) {
    const level = levelAt(i);
    g = {
      li: i,
      level,
      run: M.createRun(C, level),
      deaths: 0,
      time: 0,          // total time on this level, retries included
      deadTimer: 0,
      acc: 0,
      farthest: 0,
      flash: 0,
      shake: 0,
      result: null,
      shownAt: 0,
    };
    g.run.wasDown = held();
    particles.length = 0;
    screen = 'play';
  }

  function restartAttempt() {
    g.run = M.createRun(C, g.level);
    g.run.wasDown = held();
    g.deadTimer = 0;
    tapped = false;
  }

  function finishLevel() {
    const n = g.li + 1;
    const r = M.recordClear(C, save, n, g.time, g.deaths);
    save = r.save;
    writeSave();
    g.result = r;
    g.shownAt = clock;
    keyHeld = false;
    pointers.clear();
    if (n === C.levels.length) { screen = 'win'; Sound.win(); confetti(); } else { screen = 'complete'; Sound.complete(); }
  }

  const nextUnplayed = () => Math.min(save.unlocked, C.levels.length) - 1;

  // --------------------------------------------------------------- particles

  const particles = [];
  function puff(x, y, n, color, spread, up, life, size) {
    for (let i = 0; i < n; i++) {
      particles.push({
        x, y,
        vx: (Math.random() - 0.5) * spread,
        vy: -Math.random() * up,
        life, max: life,
        size: size * (0.6 + Math.random() * 0.8),
        color,
      });
    }
  }
  function confetti() {
    const colors = ['#ffd24a', '#ff6b3d', '#4ec9ff', '#7be07b', '#ff8ad8'];
    for (let i = 0; i < 140; i++) {
      particles.push({ x: Math.random() * W, y: -20 - Math.random() * 300, vx: (Math.random() - 0.5) * 80, vy: 60 + Math.random() * 120, life: 5, max: 5, size: 5 + Math.random() * 5, color: colors[i % colors.length], screen: true, confetti: true, spin: Math.random() * 6 });
    }
  }
  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (!p.confetti) p.vy += 200 * dt;
      else p.spin += dt * 4;
    }
  }

  // Lava bubbles and embers, in screen space.
  const bubbles = [];
  const embers = [];
  let bubbleSoundAt = 0;
  function updateLava(dt, playing) {
    if (Math.random() < dt * 6) bubbles.push({ x: Math.random() * W, y: LAVA + 20 + Math.random() * 70, r: 2, max: 6 + Math.random() * 10, rise: 10 + Math.random() * 20 });
    if (Math.random() < dt * 10) embers.push({ x: Math.random() * W, y: LAVA, vx: (Math.random() - 0.5) * 20, vy: -30 - Math.random() * 50, life: 1.5 + Math.random() * 1.5 });
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.r = Math.min(b.max, b.r + dt * 12);
      b.y -= b.rise * dt;
      if (b.y - b.r < LAVA + 4) {
        bubbles.splice(i, 1);
        particles.push({ x: b.x, y: LAVA, ring: true, life: 0.35, max: 0.35, size: b.r, screen: true });
        for (let k = 0; k < 3; k++) particles.push({ x: b.x, y: LAVA, vx: (Math.random() - 0.5) * 90, vy: -60 - Math.random() * 90, life: 0.5, max: 0.5, size: 2.5, color: '#ffb23a', screen: true });
        if (playing && clock - bubbleSoundAt > 0.6 && Math.random() < 0.35) { Sound.bubble(); bubbleSoundAt = clock; }
      }
    }
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.life -= dt;
      if (e.life <= 0) { embers.splice(i, 1); continue; }
      e.x += e.vx * dt;
      e.y += e.vy * dt;
    }
  }

  // ------------------------------------------------------------------ input

  let keyHeld = false;
  const pointers = new Set();
  // A tap can start and end between two physics steps; remember it so the
  // next step still sees the button down.
  let tapped = false;
  const held = () => keyHeld || pointers.size > 0;

  function toLogical(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  }
  function hitButton(p) {
    for (let i = buttons.length - 1; i >= 0; i--) {
      const b = buttons[i];
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b;
    }
    return null;
  }

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Sound.unlock();
    const b = hitButton(toLogical(e));
    if (b) { Sound.click(); b.action(); return; }
    if (screen === 'play') { pointers.add(e.pointerId); tapped = true; }
  });
  const release = (e) => { pointers.delete(e.pointerId); };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  window.addEventListener('blur', () => { keyHeld = false; pointers.clear(); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  const JUMP_KEYS = ['Space', 'ArrowUp', 'KeyW'];
  window.addEventListener('keydown', (e) => {
    const jumpKey = JUMP_KEYS.includes(e.code);
    if (jumpKey || e.code === 'Enter') e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyM') { toggleMute(); return; }
    if (screen === 'play') {
      if (jumpKey) { keyHeld = true; tapped = true; }
      else if (e.code === 'Escape') goSelect();
      else if (e.code === 'KeyR') restartAttempt();
    } else if (screen === 'complete') {
      if (clock - g.shownAt < 0.5) return;
      if (jumpKey || e.code === 'Enter') nextLevel();
      else if (e.code === 'KeyR') startLevel(g.li);
      else if (e.code === 'Escape') goSelect();
    } else if (screen === 'win') {
      if (clock - g.shownAt < 0.8) return;
      if (jumpKey || e.code === 'Enter' || e.code === 'Escape') goSelect();
    } else if (screen === 'title') {
      if (jumpKey || e.code === 'Enter') startLevel(nextUnplayed());
    } else if (screen === 'select') {
      if (e.code === 'Escape') screen = 'title';
      else if (jumpKey || e.code === 'Enter') startLevel(nextUnplayed());
    }
  });
  window.addEventListener('keyup', (e) => { if (JUMP_KEYS.includes(e.code)) keyHeld = false; });

  function goSelect() { screen = 'select'; keyHeld = false; pointers.clear(); }
  function nextLevel() { if (g.li + 1 < C.levels.length) startLevel(g.li + 1); else goSelect(); }
  function toggleMute() { Sound.setMuted(!Sound.isMuted()); }

  // ---------------------------------------------------------------- drawing

  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function shape(fill, line = 3) {
    ctx.fillStyle = fill;
    ctx.fill();
    if (line) { ctx.lineWidth = line; ctx.strokeStyle = INK; ctx.stroke(); }
  }
  function box(x, y, w, h, r, fill, line) { rr(x, y, w, h, r); shape(fill, line); }
  function text(str, x, y, size, color, align = 'left', weight = 700) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }
  function outlined(str, x, y, size, fill, stroke, align = 'center', weight = 900, lw = 8) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lw;
    ctx.strokeStyle = stroke;
    ctx.strokeText(str, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(str, x, y);
  }
  function button(x, y, w, h, label, action, opts = {}) {
    buttons.push({ x, y, w, h, action });
    const fill = opts.primary ? '#ffb02e' : opts.fill || 'rgba(40,20,12,0.85)';
    box(x, y, w, h, 14, fill, 0);
    ctx.lineWidth = 3;
    ctx.strokeStyle = opts.primary ? '#ffe2a0' : 'rgba(255,230,200,0.35)';
    ctx.stroke();
    if (label) text(label, x + w / 2, y + h / 2 + 1, opts.size || 22, opts.primary ? '#2a1204' : '#fff3e4', 'center', 800);
  }
  const shade = (hex, f) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => clamp(Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f), 0, 255);
    return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
  };
  const hash = (k) => { let h = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  // ----------------------------------------------------------- living room

  const WALL_PARALLAX = 0.4;
  const SEG = 820;
  function drawRoom(camX, t) {
    const wall = ctx.createLinearGradient(0, 0, 0, LAVA);
    wall.addColorStop(0, '#f1dcb6');
    wall.addColorStop(1, '#e2c497');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, LAVA + 10);
    const off = camX * WALL_PARALLAX;
    // Wallpaper stripes
    ctx.fillStyle = 'rgba(190,140,90,0.13)';
    const stripe = 64;
    for (let x = -((off % stripe) + stripe); x < W; x += stripe) ctx.fillRect(x, 0, 24, LAVA);
    // Crown molding
    ctx.fillStyle = '#fff4de';
    ctx.fillRect(0, 0, W, 22);
    ctx.fillStyle = 'rgba(120,80,40,0.25)';
    ctx.fillRect(0, 22, W, 4);

    const first = Math.floor(off / SEG) - 1;
    for (let k = first; k < first + 4; k++) {
      const sx = k * SEG - off;
      const r = hash(k + 7);
      if (r < 0.34) drawWindow(sx + 120, 118, t, k);
      else if (r < 0.58) drawPicture(sx + 160, 110, k);
      else if (r < 0.78) drawShelf(sx + 120, 170, k);
      else drawClock(sx + 220, 150, t);
      if (hash(k + 99) < 0.55) drawPicture(sx + 560, 130 + hash(k + 3) * 60, k + 50);
      else drawSconce(sx + 600, 190);
    }
    // The lava's glow on the wall
    const flick = 0.85 + 0.15 * Math.sin(t * 7) * Math.sin(t * 3.1);
    const glow = ctx.createLinearGradient(0, LAVA - 260, 0, LAVA);
    glow.addColorStop(0, 'rgba(255,110,20,0)');
    glow.addColorStop(1, `rgba(255,100,20,${0.55 * flick})`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, LAVA - 260, W, 270);
  }

  function drawWindow(x, y, t, k) {
    box(x - 10, y - 10, 300, 250, 8, '#fff8ea');
    const sky = ctx.createLinearGradient(0, y, 0, y + 230);
    sky.addColorStop(0, '#7cc4f2');
    sky.addColorStop(1, '#cfeefc');
    box(x, y, 280, 230, 4, sky, 2);
    // A cloud drifting by, and a tree
    const cx = x + ((t * 8 + k * 90) % 320) - 20;
    ctx.save();
    rr(x, y, 280, 230, 4);
    ctx.clip();
    ctx.fillStyle = '#fff';
    for (const [dx, dy, r] of [[0, 0, 22], [24, -8, 26], [50, 2, 20]]) { ctx.beginPath(); ctx.arc(cx + dx, y + 60 + dy, r, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(x + 200, y + 150, 14, 80);
    ctx.fillStyle = '#5fae4e';
    ctx.beginPath(); ctx.arc(x + 207, y + 140, 42, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8fd36a';
    ctx.fillRect(x, y + 200, 280, 30);
    ctx.restore();
    ctx.fillStyle = '#fff8ea';
    ctx.fillRect(x + 136, y, 8, 230);
    ctx.fillRect(x, y + 112, 280, 8);
    // Curtains
    const curtain = hash(k) < 0.5 ? '#c8574a' : '#4f7fc0';
    for (const side of [-1, 1]) {
      const cx2 = side < 0 ? x - 34 : x + 262;
      ctx.beginPath();
      ctx.moveTo(cx2, y - 20);
      ctx.lineTo(cx2 + 52, y - 20);
      ctx.quadraticCurveTo(cx2 + 26 + side * 10, y + 140, cx2 + 52 - (side < 0 ? 10 : 0), y + 270);
      ctx.lineTo(cx2 + (side < 0 ? 0 : 10), y + 270);
      ctx.closePath();
      shape(curtain);
    }
    box(x - 50, y - 28, 380, 12, 6, '#8a5a33');
  }

  function drawPicture(x, y, k) {
    const w = 110 + hash(k + 1) * 60;
    const h = 80 + hash(k + 2) * 50;
    box(x, y, w, h, 4, '#9a6a3c');
    const inner = ['#9fd0e8', '#f4d28c', '#cfe7b0', '#f0b8c8'][Math.floor(hash(k + 4) * 4)];
    box(x + 10, y + 10, w - 20, h - 20, 2, inner, 2);
    // A simple picture: hills and a sun
    ctx.fillStyle = '#7fb069';
    ctx.beginPath();
    ctx.moveTo(x + 10, y + h - 10);
    ctx.quadraticCurveTo(x + w * 0.35, y + h * 0.4, x + w * 0.6, y + h - 22);
    ctx.quadraticCurveTo(x + w * 0.8, y + h * 0.5, x + w - 10, y + h - 14);
    ctx.lineTo(x + w - 10, y + h - 10);
    ctx.fill();
    ctx.fillStyle = '#ffcf4a';
    ctx.beginPath(); ctx.arc(x + w - 32, y + 30, 9, 0, Math.PI * 2); ctx.fill();
  }

  function drawShelf(x, y, k) {
    box(x, y + 70, 240, 14, 4, '#9a6a3c');
    let bx = x + 14;
    for (let i = 0; i < 7; i++) {
      const bw = 14 + hash(k * 10 + i) * 14;
      const bh = 40 + hash(k * 10 + i + 5) * 28;
      box(bx, y + 70 - bh, bw, bh, 2, ['#c8574a', '#4f7fc0', '#e8b04a', '#5f9e5a', '#8a5ab0'][i % 5], 2);
      bx += bw + 3;
    }
    // A potted plant
    box(x + 190, y + 40, 34, 30, 5, '#d2774a');
    ctx.fillStyle = '#4f9e4a';
    for (const [dx, dy] of [[-10, -10], [0, -22], [12, -12]]) { ctx.beginPath(); ctx.ellipse(x + 207 + dx, y + 40 + dy, 9, 16, dx / 20, 0, Math.PI * 2); ctx.fill(); }
  }

  function drawClock(x, y, t) {
    ctx.beginPath(); ctx.arc(x, y, 44, 0, Math.PI * 2); shape('#fff8ea', 5);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.lineCap = 'round';
    const a = t * 0.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * 30, y + Math.sin(a) * 30); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a / 12 - 1) * 20, y + Math.sin(a / 12 - 1) * 20); ctx.stroke();
    ctx.lineCap = 'butt';
  }

  function drawSconce(x, y) {
    const halo = ctx.createRadialGradient(x, y, 4, x, y, 90);
    halo.addColorStop(0, 'rgba(255,240,190,0.6)');
    halo.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(x - 90, y - 90, 180, 180);
    box(x - 6, y + 10, 12, 30, 3, '#b08850');
    ctx.beginPath();
    ctx.moveTo(x - 26, y + 14); ctx.lineTo(x + 26, y + 14); ctx.lineTo(x + 16, y - 20); ctx.lineTo(x - 16, y - 20); ctx.closePath();
    shape('#fff0c8');
  }

  // --------------------------------------------------------------- furniture

  const BOTTOM = H + 20;

  function drawObject(p, at, t, run) {
    const x = at.left;
    const w = at.right - at.left;
    const top = at.top;
    let wobble = 0;
    if (p.sink && run && run.sinks[p.id] !== undefined) {
      const since = run.t - run.sinks[p.id];
      if (since < p.sink.delay) wobble = Math.sin(since * 60) * 2.2;
    }
    ctx.save();
    ctx.translate(wobble, 0);
    switch (p.kind) {
      case 'couch': drawCouch(x, top, w, p.start ? '#5f8fd0' : ['#5f8fd0', '#c66a4a', '#6aa86a', '#9a72c0'][p.id % 4]); break;
      case 'armchair': drawArmchair(x, top, w, ['#d0904a', '#5fa0a0', '#c06080'][p.id % 3]); break;
      case 'table': drawTable(x, top, w); break;
      case 'dresser': drawDresser(x, top, w); break;
      case 'bookshelf': drawBookshelf(x, top, w, p.id); break;
      case 'chair': drawChair(x, top, w); break;
      case 'stool': drawStool(x, top, w); break;
      case 'ottoman': drawOttoman(x, top, w, t); break;
      case 'spring': drawSpring(x, top, w); break;
      case 'pillows': drawPillows(x, top, w, p.id, run && run.sinks[p.id] !== undefined); break;
      case 'stairs': drawStairs(x, top, w); break;
      default: box(x, top, w, BOTTOM - top, 8, '#a0704a');
    }
    ctx.restore();
  }

  function legs(x, top, w, color, inset = 14, lw = 14) {
    box(x + inset, top, lw, BOTTOM - top, 4, color);
    box(x + w - inset - lw, top, lw, BOTTOM - top, 4, color);
  }

  function drawCouch(x, top, w, color) {
    legs(x, top + 50, w, '#6b4a2b', 18, 12);
    box(x + 6, top - 44, w - 12, 60, 16, shade(color, -0.18)); // backrest (behind)
    box(x, top + 18, w, 40, 10, shade(color, -0.3));          // base
    const n = Math.max(1, Math.round(w / 140));
    const cw = w / n;
    for (let i = 0; i < n; i++) box(x + i * cw + 2, top, cw - 4, 28, 10, color);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    for (let i = 0; i < n; i++) ctx.fillRect(x + i * cw + 12, top + 6, cw - 24, 4);
  }

  function drawArmchair(x, top, w, color) {
    legs(x, top + 46, w, '#6b4a2b', 14, 12);
    rr(x + 8, top - 54, w - 16, 70, 26); shape(shade(color, -0.2));
    box(x, top + 16, w, 38, 10, shade(color, -0.32));
    box(x + 2, top, w - 4, 28, 12, color);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(x + 14, top + 6, w - 28, 4);
  }

  function drawTable(x, top, w) {
    legs(x, top + 16, w, '#8a5a33', 12, 14);
    box(x + 18, top + 70, w - 36, 10, 3, '#9a6a3c'); // lower shelf
    box(x, top, w, 20, 5, '#b9814a');
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(x + 10, top + 5, w - 20, 3);
    // A magazine on the shelf
    box(x + w * 0.3, top + 62, 44, 8, 2, '#e06a5a', 2);
  }

  function drawDresser(x, top, w) {
    box(x, top, w, BOTTOM - top, 6, '#a8744a');
    box(x - 4, top, w + 8, 16, 5, '#c08a58');
    const rows = Math.max(1, Math.floor((LAVA - top - 30) / 56));
    for (let i = 0; i < rows; i++) {
      const y = top + 26 + i * 56;
      box(x + 12, y, w - 24, 44, 5, '#b98256', 2);
      ctx.beginPath(); ctx.arc(x + w / 2, y + 22, 5, 0, Math.PI * 2); shape('#f2d08a', 2);
    }
  }

  function drawBookshelf(x, top, w, id) {
    box(x, top, w, BOTTOM - top, 4, '#8a5a33');
    box(x - 4, top, w + 8, 14, 4, '#a06c40');
    const colors = ['#c8574a', '#4f7fc0', '#e8b04a', '#5f9e5a', '#8a5ab0', '#e07a9a'];
    for (let y = top + 22; y < LAVA - 30; y += 70) {
      box(x + 10, y, w - 20, 58, 2, '#5a3a20', 2);
      let bx = x + 14;
      let i = 0;
      while (bx < x + w - 26) {
        const bw = 10 + hash(id * 31 + i + y) * 12;
        const bh = 34 + hash(id * 17 + i + y) * 20;
        if (bx + bw > x + w - 14) break;
        box(bx, y + 58 - bh, bw, bh, 2, colors[(i + id) % colors.length], 1.5);
        bx += bw + 2;
        i++;
      }
    }
  }

  function drawChair(x, top, w) {
    legs(x, top + 12, w, '#7a4e2c', 8, 12);
    box(x + w - 30, top - 70, 18, 84, 5, '#9a6238'); // tall back (behind)
    box(x + 4, top - 70, w - 8, 16, 5, '#9a6238');
    box(x, top, w, 16, 5, '#b8783e');
    box(x + 10, top - 4, w - 20, 8, 4, '#e8a040', 2); // seat pad
  }

  function drawStool(x, top, w) {
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#7a4e2c';
    ctx.beginPath();
    ctx.moveTo(x + 18, top + 14); ctx.lineTo(x + 6, BOTTOM);
    ctx.moveTo(x + w - 18, top + 14); ctx.lineTo(x + w - 6, BOTTOM);
    ctx.moveTo(x + w / 2, top + 14); ctx.lineTo(x + w / 2, BOTTOM);
    ctx.stroke();
    box(x, top, w, 18, 9, '#c0884a');
  }

  function drawOttoman(x, top, w, t) {
    box(x, top, w, BOTTOM - top, 14, '#c25a6a');
    box(x - 3, top, w + 6, 26, 12, '#d8707e');
    ctx.fillStyle = INK;
    for (let bx = x + 26; bx < x + w - 16; bx += 40) {
      for (let by = top + 46; by < LAVA - 10; by += 40) { ctx.beginPath(); ctx.arc(bx, by, 3, 0, Math.PI * 2); ctx.fill(); }
    }
    // Arrows hint that it slides
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    const ay = top + 13;
    for (const [ax, d] of [[x + 14, -1], [x + w - 14, 1]]) {
      ctx.beginPath(); ctx.moveTo(ax + d * 8, ay); ctx.lineTo(ax - d * 2, ay - 7); ctx.lineTo(ax - d * 2, ay + 7); ctx.closePath(); ctx.fill();
    }
    // Wake in the lava
    ctx.strokeStyle = 'rgba(255,240,170,0.8)';
    ctx.lineWidth = 3;
    const s = Math.sin(t * 6) * 4;
    ctx.beginPath();
    ctx.moveTo(x - 20 - s, LAVA - 2); ctx.quadraticCurveTo(x - 8, LAVA - 10, x, LAVA - 3);
    ctx.moveTo(x + w + 20 + s, LAVA - 2); ctx.quadraticCurveTo(x + w + 8, LAVA - 10, x + w, LAVA - 3);
    ctx.stroke();
  }

  function drawSpring(x, top, w) {
    // Zigzag spring down to a base in the lava
    const cx = x + w / 2;
    const base = LAVA - 4;
    const coilTop = top + 26;
    const turns = 6;
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#9aa4b0';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, coilTop);
    for (let i = 1; i <= turns * 2; i++) {
      const y = coilTop + ((base - coilTop) * i) / (turns * 2);
      ctx.lineTo(cx + (i % 2 ? 1 : -1) * Math.min(40, w / 3), y);
    }
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
    box(cx - Math.min(60, w / 2), base - 6, Math.min(120, w), BOTTOM - base, 6, '#606a78');
    box(x, top, w, 28, 13, '#4fb0c6');
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(x + 14, top + 6, w - 28, 4);
  }

  function drawPillows(x, top, w, id, stood) {
    const colors = ['#f2c14e', '#e86a8a', '#7ec4e8', '#9ad07a', '#c49af0'];
    const ph = 36;
    let i = 0;
    for (let y = top; y < BOTTOM; y += ph - 6) {
      const inset = 4 + hash(id * 13 + i) * 10;
      const tilt = (hash(id * 7 + i) - 0.5) * 8;
      box(x + inset + tilt, y, w - inset * 2, ph, 16, colors[(id + i) % colors.length]);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillRect(x + inset + tilt + 16, y + 7, w - inset * 2 - 32, 4);
      i++;
    }
    if (stood) {
      // Steam as it sinks
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      const t = clock * 3;
      for (let k = 0; k < 3; k++) {
        const sx = x + w * (0.25 + 0.25 * k);
        const sy = LAVA - 14 - ((t * 20 + k * 13) % 40);
        ctx.beginPath(); ctx.arc(sx, sy, 8, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function drawStairs(x, top, w) {
    // A landing, stairs going up out of the room, and the door to safety.
    const doorX = x + C.world.finishInset - 10;
    box(x, top, w, BOTTOM - top, 6, '#9a6a3c');
    box(x - 4, top, w + 8, 18, 5, '#7a3a3a');
    for (let i = 0; i < 9; i++) {
      const sx = x + 250 + i * 48;
      const sy = top - 40 - i * 40;
      if (sx > x + w) break;
      box(sx, sy, x + w + 60 - sx, top - sy, 3, '#b07a48');
      box(sx, sy, x + w + 60 - sx, 10, 3, '#8a3a3a');
    }
    box(doorX - 10, top - 170, 120, 170, 8, '#fff2d8');
    box(doorX, top - 160, 100, 160, 6, '#6fbf6a');
    ctx.beginPath(); ctx.arc(doorX + 82, top - 80, 6, 0, Math.PI * 2); shape('#f2d08a', 2);
    const pulse = 0.7 + 0.3 * Math.sin(clock * 4);
    box(doorX - 20, top - 226, 140, 44, 10, `rgba(80,200,90,${pulse})`);
    text('SAFE!', doorX + 50, top - 203, 26, '#fff', 'center', 900);
  }

  // -------------------------------------------------------------------- lava

  function lavaSurface(x, camX, t) {
    const wx = x + camX;
    return LAVA + 5 * Math.sin(wx * 0.017 + t * 1.7) + 3 * Math.sin(wx * 0.043 - t * 2.4);
  }

  function drawLava(camX, t) {
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) ctx.lineTo(x, lavaSurface(x, camX, t));
    ctx.lineTo(W, H);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, LAVA - 8, 0, H);
    grad.addColorStop(0, '#ffe066');
    grad.addColorStop(0.12, '#ff9a1f');
    grad.addColorStop(0.5, '#e8460f');
    grad.addColorStop(1, '#8c1606');
    ctx.fillStyle = grad;
    ctx.fill();
    // Dark crust drifting on the surface
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(120,20,0,0.35)';
    for (let i = 0; i < 9; i++) {
      const span = W + 300;
      const cx = ((((i * 233 - camX * 0.9 + t * 12 * (i % 2 ? 1 : -1)) % span) + span) % span) - 150;
      ctx.beginPath();
      ctx.ellipse(cx, LAVA + 34 + (i % 3) * 22, 60 + (i % 4) * 20, 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const b of bubbles) {
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,220,90,0.85)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(160,30,0,0.6)';
      ctx.stroke();
    }
    ctx.restore();
    // Bright edge
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) ctx.lineTo(x, lavaSurface(x, camX, t));
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fff3a0';
    ctx.stroke();
    for (const e of embers) {
      ctx.globalAlpha = clamp(e.life, 0, 1);
      ctx.fillStyle = '#ffcf4a';
      ctx.fillRect(e.x, e.y, 3, 3);
    }
    ctx.globalAlpha = 1;
  }

  function drawParticles(camX) {
    for (const p of particles) {
      const x = p.screen ? p.x : p.x - camX;
      const a = clamp(p.life / p.max, 0, 1);
      if (p.ring) {
        ctx.globalAlpha = a;
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff0a0';
        ctx.beginPath(); ctx.ellipse(x, p.y, p.size * (2 - a) * 1.5, p.size * 0.5, 0, 0, Math.PI * 2); ctx.stroke();
      } else if (p.confetti) {
        ctx.globalAlpha = Math.min(1, p.life);
        ctx.save();
        ctx.translate(x, p.y);
        ctx.rotate(p.spin);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      } else {
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(x, p.y, p.size * (p.grow ? 2 - a : 1), 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ runner

  // Feet at (x, y). `phase` drives the running legs.
  const RUNNER_SCALE = 1.2;
  function drawRunner(fx0, fy0, phase, pose) {
    ctx.save();
    ctx.translate(fx0, fy0);
    ctx.scale(RUNNER_SCALE, RUNNER_SCALE);
    const x = 0;
    const y = 0;
    const swing = pose === 'run' ? Math.sin(phase) : 0;
    ctx.lineCap = 'round';
    const leg = (dir, back) => {
      ctx.lineWidth = 9;
      ctx.strokeStyle = back ? '#2d5aa8' : '#3b6fd0';
      const hipX = x - 1;
      const hipY = y - 22;
      let fx;
      let fy;
      if (pose === 'run') { fx = hipX + dir * swing * 12; fy = y - Math.max(0, -dir * swing) * 8; } else { fx = hipX + (back ? -6 : 8); fy = y - (pose === 'jump' ? 10 : 4); }
      ctx.beginPath(); ctx.moveTo(hipX, hipY); ctx.lineTo(fx, fy - 3); ctx.stroke();
      ctx.fillStyle = back ? '#d8d8e0' : '#fff';
      ctx.beginPath(); ctx.ellipse(fx + 3, fy - 2, 7, 4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    };
    leg(-1, true);
    // Back arm
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#e0a880';
    const armSwing = pose === 'run' ? swing * 10 : 0;
    const armUp = pose === 'jump' ? -16 : pose === 'scared' ? -22 : 0;
    ctx.beginPath(); ctx.moveTo(x - 2, y - 38); ctx.lineTo(x - 8 + armSwing, y - 24 + armUp); ctx.stroke();
    // Pajama top with stars
    box(x - 11, y - 44, 22, 26, 8, '#4f86e0', 2.5);
    ctx.fillStyle = '#ffe27a';
    ctx.beginPath(); ctx.arc(x - 3, y - 36, 2.2, 0, Math.PI * 2); ctx.arc(x + 5, y - 27, 2.2, 0, Math.PI * 2); ctx.fill();
    leg(1, false);
    // Front arm
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#f2c29b';
    ctx.beginPath(); ctx.moveTo(x + 2, y - 38); ctx.lineTo(x + 8 - armSwing, y - 24 + armUp); ctx.stroke();
    // Head
    ctx.beginPath(); ctx.arc(x + 1, y - 55, 12, 0, Math.PI * 2); shape('#f2c29b', 2.5);
    ctx.fillStyle = '#5a3418';
    ctx.beginPath(); ctx.arc(x - 1, y - 59, 12, Math.PI * 1.05, Math.PI * 2.05); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x + 2, y - 70); ctx.lineTo(x + 8, y - 76); ctx.lineTo(x + 7, y - 67); ctx.fill();
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(x + 7, y - 56, 2, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    if (pose === 'scared') { ctx.arc(x + 7, y - 49, 3.5, 0, Math.PI * 2); } else { ctx.arc(x + 6, y - 51, 4, 0.2, Math.PI - 0.6); }
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.restore();
  }

  // ------------------------------------------------------------------ screens

  function camFor(run) { return run.x - W * C.view.playerScreenX; }

  function drawWorld(level, run, camX, t) {
    drawRoom(camX, t);
    const at = {};
    for (const p of level.platforms) {
      M.place(p, run.t, run, at);
      if (at.right < camX - 60 || at.left > camX + W + 60) continue;
      at.left -= camX;
      at.right -= camX;
      drawObject(p, at, t, run);
    }
    const x = run.x - camX;
    let pose = run.ground >= 0 ? 'run' : run.vy < 0 ? 'jump' : 'fall';
    if (run.state === 'dead') pose = 'scared';
    let y = run.y;
    if (run.state === 'dead') y += (C.flow.deathPause - g.deadTimer) * 70;
    drawRunner(x, y, run.x * 0.055, pose);
    drawLava(camX, t);
    drawParticles(camX);
  }

  function drawPlay() {
    const run = g.run;
    const camX = camFor(run);
    ctx.save();
    if (g.shake > 0) ctx.translate((Math.random() - 0.5) * g.shake * 16, (Math.random() - 0.5) * g.shake * 16);
    drawWorld(g.level, run, camX, clock);
    ctx.restore();
    if (g.flash > 0) {
      ctx.fillStyle = `rgba(255,80,20,${g.flash * 0.45})`;
      ctx.fillRect(0, 0, W, H);
    }
    drawHud();
    // A hint for new players
    if (g.li < 2 && g.deaths < 3 && run.t < 5) {
      ctx.globalAlpha = clamp(5 - run.t, 0, 1);
      box(W / 2 - 330, 110, 660, 52, 16, 'rgba(40,18,8,0.8)', 0);
      text('Tap, click, or press Space to jump. Hold for a bigger jump!', W / 2, 137, 22, '#fff3e4', 'center', 800);
      ctx.globalAlpha = 1;
    }
  }

  function drawHud() {
    box(14, 12, W - 28, 60, 18, 'rgba(40,18,8,0.78)', 0);
    text(`LEVEL ${g.li + 1}`, 34, 33, 22, '#ffcf4a', 'left', 900);
    text(g.level.name, 34, 56, 15, '#f4dcc4', 'left', 700);
    // Progress toward the finish
    const bx = 300;
    const bw = W - 300 - 360;
    const span = g.level.finishX - g.level.startX;
    const prog = clamp((g.run.x - g.level.startX) / span, 0, 1);
    g.farthest = Math.max(g.farthest, prog);
    box(bx, 34, bw, 16, 8, 'rgba(255,255,255,0.15)', 0);
    if (prog > 0) {
      const fill = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      fill.addColorStop(0, '#ff7a1f');
      fill.addColorStop(1, '#ffd24a');
      box(bx, 34, Math.max(16, bw * prog), 16, 8, fill, 0);
    }
    if (g.farthest > prog + 0.005) { ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillRect(bx + bw * g.farthest - 1.5, 30, 3, 24); }
    ctx.beginPath(); ctx.arc(bx + bw * prog, 42, 10, 0, Math.PI * 2); shape('#fff3e4', 2.5);
    box(bx + bw + 6, 26, 26, 32, 4, '#6fbf6a', 2);
    text('SAFE', bx + bw + 19, 66, 11, '#bfe8b0', 'center', 800);
    // Deaths
    text(`Deaths ${g.deaths}`, W - 170, 42, 20, '#fff3e4', 'right', 800);
    muteButton(W - 152, 20, 44);
    button(W - 98, 20, 70, 44, 'Levels', goSelect, { size: 15 });
  }

  function muteButton(x, y, s) {
    button(x, y, s, s, '', toggleMute);
    const cx = x + s / 2 - 4;
    const cy = y + s / 2;
    ctx.fillStyle = '#fff3e4';
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy - 5); ctx.lineTo(cx - 3, cy - 5); ctx.lineTo(cx + 4, cy - 11); ctx.lineTo(cx + 4, cy + 11); ctx.lineTo(cx - 3, cy + 5); ctx.lineTo(cx - 9, cy + 5);
    ctx.closePath(); ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#fff3e4';
    if (Sound.isMuted()) {
      ctx.beginPath(); ctx.moveTo(cx + 8, cy - 6); ctx.lineTo(cx + 18, cy + 6); ctx.moveTo(cx + 18, cy - 6); ctx.lineTo(cx + 8, cy + 6); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(cx + 5, cy, 8, -0.8, 0.8); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx + 5, cy, 13, -0.8, 0.8); ctx.stroke();
    }
  }

  const fmtTime = (s) => {
    const m = Math.floor(s / 60);
    const sec = s - m * 60;
    return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
  };

  // A little scene for the menus: a couch over the lava with the runner bouncing on it.
  const menuLevel = { platforms: [{ id: 0, x: 120, w: 420, top: 500, kind: 'couch', start: true }, { id: 1, x: 690, w: 220, top: 450, kind: 'armchair' }, { id: 2, x: 1040, w: 200, top: 400, kind: 'bookshelf' }] };
  function drawMenuScene(withRunner) {
    drawRoom(clock * 40, clock);
    const at = {};
    for (const p of menuLevel.platforms) {
      at.left = p.x; at.right = p.x + p.w; at.top = p.top;
      drawObject(p, at, clock, null);
    }
    if (withRunner) {
      const hop = Math.abs(Math.sin(clock * 3.2));
      drawRunner(330, 500 - hop * 70, clock * 9, hop > 0.15 ? 'jump' : 'run');
    }
    drawLava(clock * 40, clock);
    drawParticles(0);
  }

  function drawTitle() {
    drawMenuScene(true);
    outlined('FLOOR IS', W / 2, 150, 70, '#fff3e4', INK, 'center', 900, 12);
    const grad = ctx.createLinearGradient(0, 190, 0, 290);
    grad.addColorStop(0, '#ffe066');
    grad.addColorStop(0.5, '#ff8a1f');
    grad.addColorStop(1, '#e0400f');
    ctx.save();
    ctx.shadowColor = 'rgba(255,120,20,0.9)';
    ctx.shadowBlur = 30 + Math.sin(clock * 3) * 8;
    outlined('LAVA!', W / 2, 245, 128, grad, INK, 'center', 900, 14);
    ctx.restore();
    text("Don't touch the floor!", W / 2, 322, 24, INK, 'center', 800);
    const label = save.unlocked > 1 ? `Play level ${nextUnplayed() + 1}` : 'Play';
    button(W / 2 - 150, 360, 300, 66, label, () => startLevel(nextUnplayed()), { primary: true, size: 28 });
    button(W / 2 - 150, 440, 300, 56, 'Levels', goSelect, { size: 22 });
    if (location.protocol !== 'file:') button(20, 40, 180, 44, '← All games', () => { location.href = '../../'; }, { size: 18 });
    muteButton(W - 70, 40, 48);
  }

  function drawSelect() {
    drawMenuScene(false);
    ctx.fillStyle = 'rgba(30,12,4,0.45)';
    ctx.fillRect(0, 0, W, H);
    outlined('Pick a level', W / 2, 70, 48, '#fff3e4', INK);
    button(20, 40, 150, 44, '← Title', () => { screen = 'title'; }, { size: 18 });
    muteButton(W - 70, 40, 48);
    const cols = 5;
    const cw = 206;
    const ch = 150;
    const gapX = 20;
    const gapY = 18;
    const x0 = (W - (cols * cw + (cols - 1) * gapX)) / 2;
    const y0 = 122;
    C.levels.forEach((L, i) => {
      const n = i + 1;
      const x = x0 + (i % cols) * (cw + gapX);
      const y = y0 + Math.floor(i / cols) * (ch + gapY);
      const open = n <= save.unlocked;
      const best = save.best[n];
      if (open) buttons.push({ x, y, w: cw, h: ch, action: () => startLevel(i) });
      box(x, y, cw, ch, 18, open ? (best ? '#fff1dc' : '#ffe3b8') : '#4a2a1c', 3);
      if (!open) {
        // Padlock
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#a08070';
        ctx.beginPath(); ctx.arc(x + cw / 2, y + 62, 16, Math.PI, 0); ctx.stroke();
        box(x + cw / 2 - 24, y + 62, 48, 38, 6, '#a08070', 0);
        text(`${n}`, x + cw / 2, y + 124, 18, '#a08070', 'center', 900);
        return;
      }
      text(`${n}`, x + 22, y + 34, 36, best ? '#e0601a' : INK, 'left', 900);
      if (best) text('✓', x + cw - 24, y + 30, 26, '#4fa04a', 'center', 900);
      text(L.name, x + 22, y + 72, 17, INK, 'left', 800);
      if (best) {
        text(`Best time ${fmtTime(best.time)}`, x + 22, y + 102, 15, '#6a4a34', 'left', 700);
        text(`Fewest deaths ${best.deaths}`, x + 22, y + 124, 15, '#6a4a34', 'left', 700);
      } else {
        text('Not cleared yet', x + 22, y + 108, 15, '#9a7a60', 'left', 700);
      }
    });
  }

  function drawPanel(title, sub) {
    ctx.fillStyle = 'rgba(30,12,4,0.55)';
    ctx.fillRect(0, 0, W, H);
    box(W / 2 - 320, 120, 640, 450, 26, '#fff1dc', 4);
    outlined(title, W / 2, 182, 50, '#ff8a1f', INK, 'center', 900, 10);
    text(sub, W / 2, 232, 22, '#6a4a34', 'center', 800);
  }

  function statLine(y, label, value, badge) {
    text(label, W / 2 - 220, y, 24, '#6a4a34', 'left', 700);
    text(value, W / 2 + 60, y, 30, INK, 'right', 900);
    if (badge) {
      box(W / 2 + 80, y - 17, 150, 34, 17, '#4fa04a', 0);
      text(badge, W / 2 + 155, y + 1, 15, '#fff', 'center', 900);
    }
  }

  function drawComplete() {
    drawWorld(g.level, g.run, camFor(g.run), clock);
    const n = g.li + 1;
    drawPanel(`LEVEL ${n} CLEAR!`, g.level.name);
    const r = g.result;
    statLine(300, 'Total time', fmtTime(g.time), r.newTime ? 'NEW BEST' : null);
    statLine(352, 'Deaths', `${g.deaths}`, r.newDeaths ? 'FEWEST YET' : g.deaths === 0 ? 'FLAWLESS' : null);
    if (r.unlockedNew) text(`Level ${n + 1} unlocked!`, W / 2, 414, 22, '#e0601a', 'center', 900);
    button(W / 2 - 290, 470, 170, 66, 'Retry', () => startLevel(g.li), { size: 24 });
    button(W / 2 - 100, 470, 170, 66, 'Levels', goSelect, { size: 24 });
    button(W / 2 + 90, 470, 200, 66, 'Next →', nextLevel, { primary: true, size: 26 });
  }

  function drawWin() {
    drawMenuScene(true);
    drawPanel('YOU MADE IT!', 'You crossed the whole house without touching the floor.');
    statLine(300, 'Last level time', fmtTime(g.time), g.result.newTime ? 'NEW BEST' : null);
    statLine(352, 'Deaths', `${g.deaths}`, g.result.newDeaths ? 'FEWEST YET' : null);
    text('All 15 levels cleared. Go back and beat your best times!', W / 2, 414, 19, '#6a4a34', 'center', 700);
    button(W / 2 - 220, 470, 200, 66, 'Levels', goSelect, { size: 24 });
    button(W / 2 + 20, 470, 200, 66, 'Title', () => { screen = 'title'; }, { primary: true, size: 24 });
    drawParticles(0);
  }

  // -------------------------------------------------------------------- loop

  function updatePlay(dt) {
    g.acc += dt;
    const step = C.physics.step;
    while (g.acc >= step) {
      g.acc -= step;
      g.time += step;
      if (g.run.state === 'dead') {
        g.deadTimer -= step;
        if (g.deadTimer <= 0) restartAttempt();
        continue;
      }
      const ev = M.step(C, g.level, g.run, held() || tapped);
      tapped = false;
      const r = g.run;
      if (ev & M.EVENT.JUMP) { Sound.jump(); puff(r.x, r.y, 5, 'rgba(255,255,255,0.7)', 80, 40, 0.3, 4); }
      if (ev & M.EVENT.LAND) { Sound.land(); puff(r.x, r.y, 6, 'rgba(255,255,255,0.7)', 120, 30, 0.3, 4); }
      if (ev & M.EVENT.BONK) Sound.bonk();
      if (ev & M.EVENT.DIE) {
        Sound.sizzle();
        g.deaths++;
        g.deadTimer = C.flow.deathPause;
        g.flash = 1;
        g.shake = 0.5;
        puff(r.x, LAVA, 14, '#ffb23a', 260, 320, 0.6, 5);
        for (let i = 0; i < 6; i++) particles.push({ x: r.x + (Math.random() - 0.5) * 30, y: LAVA - 10, vx: (Math.random() - 0.5) * 30, vy: -60 - Math.random() * 60, life: 0.9, max: 0.9, size: 10, color: 'rgba(240,240,240,0.6)', grow: true });
      }
      if (ev & M.EVENT.DONE) { finishLevel(); return; }
    }
    g.flash = Math.max(0, g.flash - dt * 2.5);
    g.shake = Math.max(0, g.shake - dt * 2);
  }

  let last = performance.now() / 1000;
  function frame() {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - last);
    last = now;
    clock += dt;
    if (screen === 'play') updatePlay(dt);
    updateParticles(dt);
    updateLava(dt, screen === 'play');

    buttons = [];
    ctx.clearRect(0, 0, W, H);
    if (screen === 'title') drawTitle();
    else if (screen === 'select') drawSelect();
    else if (screen === 'play') drawPlay();
    else if (screen === 'complete') drawComplete();
    else if (screen === 'win') drawWin();
    if (window.LAVA_VERSION) text(`v${window.LAVA_VERSION}`, W - 10, H - 9, 12, 'rgba(255,255,255,0.55)', 'right', 600);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Hooks for automated playtesting (index.html#debug).
  if (location.hash === '#debug') {
    window.LAVA = {
      get screen() { return screen; },
      get game() { return g; },
      get save() { return save; },
      startLevel,
      setHeld(v) { keyHeld = !!v; },
    };
  }
})();
