// Synthesized sound effects (Web Audio API, no audio files).
(function (root) {
  'use strict';

  const MUTE_KEY = 'hrdp2027.muted';
  let ctx = null;
  let master = null;
  let noise = null;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* storage unavailable */ }

  // Browsers only allow audio after a user gesture, so this is called from input handlers.
  function unlock() {
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.8;
      master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function ready() { return ctx && !muted; }

  function envGain(t0, attack, peak, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    g.connect(master);
    return g;
  }

  function noiseSource(t0, dur) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.start(t0, Math.random() * 1.5, dur);
    return src;
  }

  function tone(type, f0, f1, t0, dur, peak) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    o.connect(envGain(t0, 0.005, peak, dur));
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  // Bat crack; power 0..1 makes it sharper and louder.
  function crack(power) {
    if (!ready()) return;
    const t = ctx.currentTime;
    const p = Math.max(0.2, Math.min(1, power));
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800 + 1400 * p;
    bp.Q.value = 1.2;
    noiseSource(t, 0.12).connect(bp);
    bp.connect(envGain(t, 0.002, 0.9 * p, 0.09));
    tone('triangle', 1400 + 900 * p, 500, t, 0.06, 0.5 * p);
    tone('sine', 180, 90, t, 0.08, 0.4 * p);
  }

  function whiff() {
    if (!ready()) return;
    const t = ctx.currentTime;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(350, t);
    bp.frequency.exponentialRampToValueAtTime(1400, t + 0.18);
    noiseSource(t, 0.25).connect(bp);
    bp.connect(envGain(t, 0.06, 0.25, 0.16));
  }

  function mitt() {
    if (!ready()) return;
    const t = ctx.currentTime;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    noiseSource(t, 0.08).connect(lp);
    lp.connect(envGain(t, 0.002, 0.6, 0.06));
    tone('sine', 140, 70, t, 0.09, 0.5);
  }

  // Crowd roar that swells and fades out; intensity 0..1.
  function crowd(intensity) {
    if (!ready()) return;
    const t = ctx.currentTime;
    const peak = 0.15 + 0.35 * intensity;
    const dur = 2.2 + 1.5 * intensity;
    const layers = [[700, 0.6], [1600, 0.8], [300, 0.5]];
    for (const [freq, q] of layers) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = freq;
      bp.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.5);
      g.gain.setValueAtTime(peak, t + dur * 0.4);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      // A slow wobble makes it sound like voices rather than static.
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 3 + Math.random() * 3;
      lfoGain.gain.value = peak * 0.25;
      lfo.connect(lfoGain).connect(g.gain);
      lfo.start(t);
      lfo.stop(t + dur);
      const src = noiseSource(t, dur);
      src.connect(bp).connect(g).connect(master);
    }
  }

  function click() {
    if (!ready()) return;
    tone('square', 660, 660, ctx.currentTime, 0.04, 0.08);
  }

  function fanfare(big) {
    if (!ready()) return;
    const t = ctx.currentTime;
    const notes = big ? [523, 659, 784, 1047, 784, 1047] : [523, 659, 784, 1047];
    notes.forEach((f, i) => tone('triangle', f, f, t + i * 0.14, 0.22, 0.25));
  }

  function setMuted(m) {
    muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch (e) { /* ignore */ }
    if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.02);
  }

  root.Sound = {
    unlock, crack, whiff, mitt, crowd, click, fanfare,
    isMuted: () => muted,
    toggleMute: () => setMuted(!muted),
  };
})(window);
