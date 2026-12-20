// Pocket Links: synthesized sound effects (Web Audio API, no audio files).
(function (root) {
  'use strict';

  const MUTE_KEY = root.LINKS_CONFIG ? root.LINKS_CONFIG.muteKey : 'pocketlinks.muted';
  let ctx = null;
  let master = null;
  let noise = null;
  let muted = false;
  let primed = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* storage unavailable */ }

  // Browsers only allow audio after a user gesture, so this runs from input handlers.
  function unlock() {
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      // iPhone mutes web audio on silent unless the page says it's media (Safari 17+).
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not supported */ }
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.7;
      master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (!primed) {
      primed = true;
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      blip.connect(ctx.destination);
      blip.start(0);
    }
    return ctx;
  }
  for (const type of ['touchend', 'pointerup', 'pointerdown', 'click', 'keydown']) document.addEventListener(type, unlock, { passive: true });

  const ready = () => ctx && !muted && ctx.state === 'running';

  function env(t0, attack, peak, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    g.connect(master);
    return g;
  }
  function tone(type, f0, f1, t0, dur, peak) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    o.connect(env(t0, 0.004, peak, dur));
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  function hiss(t0, dur, peak, type, freq, q = 0.8) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    s.connect(f);
    f.connect(env(t0, 0.005, peak, dur));
    s.start(t0, Math.random());
    s.stop(t0 + dur + 0.1);
    return f;
  }

  // The club strike: a sharp click and a thump, bigger for longer clubs.
  function strike(power = 1) {
    if (!ready()) return;
    const t = ctx.currentTime;
    hiss(t, 0.05, 0.35 * (0.5 + power / 2), 'highpass', 2500);
    tone('triangle', 900, 300, t, 0.05, 0.25);
    tone('sine', 140, 60, t, 0.12, 0.3 * power);
  }

  function putt() {
    if (!ready()) return;
    const t = ctx.currentTime;
    tone('triangle', 1200, 700, t, 0.04, 0.18);
    hiss(t, 0.03, 0.1, 'bandpass', 3000, 2);
  }

  function splash() {
    if (!ready()) return;
    const t = ctx.currentTime;
    const f = hiss(t, 0.6, 0.35, 'lowpass', 1800);
    f.frequency.exponentialRampToValueAtTime(300, t + 0.6);
    tone('sine', 220, 60, t, 0.2, 0.2);
  }

  // Ball rattling into the cup, then a happy chime.
  function cup() {
    if (!ready()) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 4; i++) tone('triangle', 1800 - i * 200, 1500 - i * 200, t + i * 0.045, 0.03, 0.12 / (i + 1));
    [784, 988, 1319].forEach((f, i) => tone('sine', f, f, t + 0.22 + i * 0.09, 0.3, 0.12));
  }

  function tree() {
    if (!ready()) return;
    const t = ctx.currentTime;
    tone('triangle', 260, 120, t, 0.12, 0.25);
    hiss(t, 0.25, 0.12, 'bandpass', 1500, 0.7);
  }

  function land() {
    if (!ready()) return;
    hiss(ctx.currentTime, 0.08, 0.1, 'lowpass', 600);
  }

  function click() {
    if (!ready()) return;
    tone('triangle', 660, 880, ctx.currentTime, 0.04, 0.07);
  }

  function fanfare() {
    if (!ready()) return;
    const t = ctx.currentTime;
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone('triangle', f, f, t + i * 0.12, 0.35, 0.14));
  }

  function setMuted(m) {
    muted = !!m;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (master) master.gain.value = muted ? 0 : 0.7;
  }

  root.LINKS_SOUND = { unlock, strike, putt, splash, cup, tree, land, click, fanfare, setMuted, isMuted: () => muted };
})(typeof window !== 'undefined' ? window : globalThis);
