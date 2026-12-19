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
      setTimeout(() => { if (!crowdBuf) crowdBuf = buildCrowdBuffer(ctx); }, 0);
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

  // ------------------------------------------------------------------ crowd
  // A home run crowd, built once from three layers (no fake voices, which
  // sound uncanny):
  //   applause  hundreds of people clapping, each at their own rhythm and tone
  //   roar      crowd "babble": bands of noise that each swell and dip at
  //             syllable speed, so it moves like voices instead of hissing
  //   whistles  a couple of finger whistles
  const CROWD_RATE = 32000;
  const CROWD_SEC = 4;
  const CROWD_MIX = { roar: 0.9, applause: 0.6, whistles: 0.15 };
  let crowdBuf = null;       // built once, right after audio unlocks
  const rand = (a, b) => a + Math.random() * (b - a);

  // Two-pole resonator coefficients (unity gain at the center frequency, roughly).
  function resonator(freq, bw, sr) {
    const c = -Math.exp(-2 * Math.PI * bw / sr);
    const b = 2 * Math.exp(-Math.PI * bw / sr) * Math.cos(2 * Math.PI * freq / sr);
    return { a: 1 - b - c, b, c };
  }

  function addApplause(out, sr, level) {
    const n = out.length;
    for (let p = 0; p < 240; p++) {
      const r = resonator(rand(700, 2400), rand(500, 1400), sr); // each person's hands sound different
      const amp = rand(0.2, 1) * level;
      const rate = rand(3.5, 6.5);                                // claps per second
      const stop = rand(2.0, 3.7);
      let at = rand(0.08, 0.5);                                   // reaction time
      while (at < stop) {
        const start = Math.floor(at * sr);
        const tau = rand(0.004, 0.009) * sr;                      // clap decay
        const clapLen = Math.min(n - start, Math.floor(tau * 6));
        // Claps get a bit softer as people tire.
        const g = amp * Math.min(1, (at - 0.05) / 0.25) * (1 - 0.35 * at / stop);
        let y1 = 0, y2 = 0;
        for (let i = 0; i < clapLen; i++) {
          const x = (Math.random() * 2 - 1) * Math.exp(-i / tau);
          const y = r.a * x + r.b * y1 + r.c * y2;
          y2 = y1;
          y1 = y;
          out[start + i] += y * g;
        }
        at += (1 / rate) * rand(0.85, 1.15);
      }
    }
  }

  function addRoar(out, sr, level) {
    const n = out.length;
    const bands = [[350, 1.0], [550, 0.9], [800, 0.8], [1150, 0.65], [1600, 0.5], [2300, 0.35]];
    for (const [freq, weight] of bands) {
      const r = resonator(freq, freq * 0.45, sr);
      let y1 = 0, y2 = 0;
      let mod = 0.5, target = 0.5, nextChange = 0;
      for (let i = 0; i < n; i++) {
        if (i >= nextChange) {
          target = rand(0.25, 1);                                  // the "babble"
          nextChange = i + Math.floor(rand(0.06, 0.2) * sr);
        }
        mod += (target - mod) * 0.0015;
        const x = Math.random() * 2 - 1;
        const y = r.a * x + r.b * y1 + r.c * y2;
        y2 = y1;
        y1 = y;
        const t = i / sr;
        // Fast swell as everyone reacts, a held roar, then a gentle settle.
        const env = t < 0.3 ? t / 0.3 : t < 1.6 ? 1 : Math.exp(-(t - 1.6) / 0.9);
        out[i] += y * mod * weight * env * level;
      }
    }
  }

  function addWhistles(out, sr, level) {
    const n = out.length;
    const count = 1 + Math.floor(Math.random() * 2);
    for (let w = 0; w < count; w++) {
      const start = Math.floor(rand(0.3, 1.4) * sr);
      const len = Math.min(n - start, Math.floor(rand(0.45, 0.9) * sr));
      const f0 = rand(2200, 2900);
      let phase = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Rise into the whistle, hold, and drop off at the end.
        const f = f0 * (0.85 + 0.15 * Math.min(1, t * 6) - (t > 0.8 ? (t - 0.8) * 0.6 : 0))
          * (1 + 0.006 * Math.sin(2 * Math.PI * 6 * i / sr));
        phase += f / sr;
        const env = Math.min(1, t / 0.05) * (t > 0.85 ? (1 - t) / 0.15 : 1);
        out[start + i] += Math.sin(2 * Math.PI * phase) * env * level;
      }
    }
  }

  function buildCrowdBuffer(ac, mix = CROWD_MIX) {
    const n = CROWD_RATE * CROWD_SEC;
    const buf = ac.createBuffer(2, n, CROWD_RATE);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      if (mix.roar) addRoar(out, CROWD_RATE, mix.roar);
      if (mix.applause) addApplause(out, CROWD_RATE, mix.applause * 0.35);
      if (mix.whistles) addWhistles(out, CROWD_RATE, mix.whistles);
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
      for (let i = 0; i < n; i++) out[i] *= 0.9 / (peak || 1);
    }
    return buf;
  }

  // Plays the crowd on any context (live or offline) at t0; intensity 0..1.
  function crowdGraph(ac, dest, buf, t0, intensity) {
    const peak = 0.4 + 0.5 * intensity;
    const out = ac.createGain();
    out.gain.setValueAtTime(peak, t0);
    // Smaller moments settle down sooner.
    out.gain.setTargetAtTime(0, t0 + 1.2 + 1.2 * intensity, 0.5);
    out.connect(dest);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(out);
    src.start(t0);
  }

  function crowd(intensity) {
    if (!ready()) return;
    if (!crowdBuf) crowdBuf = buildCrowdBuffer(ctx);
    crowdGraph(ctx, master, crowdBuf, ctx.currentTime, intensity);
  }

  // Renders the crowd offline (for auditioning mixes without playing them).
  function renderCrowd(intensity, mix) {
    const ac = new OfflineAudioContext(2, 44100 * CROWD_SEC, 44100);
    crowdGraph(ac, ac.destination, buildCrowdBuffer(ac, mix), 0, intensity);
    return ac.startRendering();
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
    unlock, crack, whiff, mitt, crowd, click, fanfare, renderCrowd,
    isMuted: () => muted,
    toggleMute: () => setMuted(!muted),
  };
})(window);
