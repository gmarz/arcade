// Floor Is Lava: synthesized sound effects (Web Audio API, no audio files).
(function (root) {
  'use strict';

  const MUTE_KEY = root.LAVA_CONFIG ? root.LAVA_CONFIG.muteKey : 'floorislava.muted';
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
      // iPhone mutes web audio when the Ring/Silent switch is on silent unless
      // the page says it's playing media, like a video (Safari 17+).
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not supported */ }
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.7;
      master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    // iOS Safari only truly unlocks audio once a sound starts inside the gesture.
    if (!primed) {
      primed = true;
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      blip.connect(ctx.destination);
      blip.start(0);
    }
    return ctx;
  }

  // iPad/iPhone count a tap's release as the gesture that allows audio, so
  // unlock on those too.
  for (const type of ['touchend', 'pointerup', 'pointerdown', 'click', 'keydown']) {
    document.addEventListener(type, unlock, { passive: true });
  }

  const ready = () => ctx && !muted && ctx.state === 'running';

  function env(t0, attack, peak, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    g.connect(master);
    return g;
  }

  function tone(type, f0, f1, t0, dur, peak, attack = 0.005) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    o.connect(env(t0, attack, peak, dur));
    o.start(t0);
    o.stop(t0 + attack + dur + 0.05);
  }

  function hiss(t0, dur, peak, filterType, freq, q = 0.8) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    f.Q.value = q;
    src.connect(f);
    f.connect(env(t0, 0.01, peak, dur));
    src.start(t0, Math.random());
    src.stop(t0 + dur + 0.1);
    return f;
  }

  // A springy "boing" up, a little higher for a long jump.
  function jump() {
    if (!ready()) return;
    const t = ctx.currentTime;
    tone('square', 260, 560, t, 0.12, 0.07);
    tone('sine', 520, 1100, t, 0.1, 0.06);
  }

  // A soft thump on furniture.
  function land() {
    if (!ready()) return;
    const t = ctx.currentTime;
    tone('sine', 150, 60, t, 0.09, 0.22);
    hiss(t, 0.06, 0.08, 'lowpass', 700);
  }

  function bonk() {
    if (!ready()) return;
    const t = ctx.currentTime;
    tone('triangle', 220, 90, t, 0.15, 0.25);
  }

  // Splash and a long sizzle.
  function sizzle() {
    if (!ready()) return;
    const t = ctx.currentTime;
    tone('sine', 300, 70, t, 0.25, 0.25);
    hiss(t, 0.7, 0.32, 'highpass', 2500);
    hiss(t + 0.05, 0.5, 0.18, 'bandpass', 900, 0.6);
  }

  // A low "blup" from the lava.
  function bubble() {
    if (!ready()) return;
    const t = ctx.currentTime;
    const f = 90 + Math.random() * 60;
    tone('sine', f, f * 2.6, t, 0.08, 0.05, 0.01);
  }

  function click() {
    if (!ready()) return;
    tone('triangle', 660, 880, ctx.currentTime, 0.05, 0.08);
  }

  function arpeggio(notes, gap, len, peak) {
    const t = ctx.currentTime;
    notes.forEach((f, i) => {
      tone('triangle', f, f * 1.001, t + i * gap, len, peak);
      tone('square', f * 2, f * 2.002, t + i * gap, len * 0.6, peak * 0.25);
    });
  }

  function complete() {
    if (!ready()) return;
    arpeggio([523, 659, 784, 1047], 0.09, 0.3, 0.16);
  }

  function win() {
    if (!ready()) return;
    arpeggio([392, 523, 659, 784, 659, 784, 1047, 1319], 0.11, 0.35, 0.16);
  }

  function setMuted(m) {
    muted = !!m;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (master) master.gain.value = muted ? 0 : 0.7;
  }

  root.LAVA_SOUND = { unlock, jump, land, bonk, sizzle, bubble, click, complete, win, setMuted, isMuted: () => muted };
})(typeof window !== 'undefined' ? window : globalThis);
