// Synthesized sound effects (Web Audio API, no audio files).
(function (root) {
  'use strict';

  const MUTE_KEY = 'hrdp2027.muted';
  let ctx = null;
  let master = null;
  let noise = null;
  let muted = false;
  let primed = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* storage unavailable */ }

  // Browsers only allow audio after a user gesture, so this is called from input handlers.
  function unlock() {
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      // iPhone mutes web audio when the Ring/Silent switch is on silent unless
      // the page says it's playing media, like a video (Safari 17+).
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not supported */ }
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

  // iPad/iPhone count a tap's release (not its touch-down) as the gesture that
  // allows audio, so unlock on those too.
  for (const type of ['touchend', 'pointerup', 'click', 'keydown']) {
    document.addEventListener(type, unlock, { passive: true });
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

  // Bat crack; power 0..1 makes it sharper and louder. metal adds an aluminum ping.
  function crack(power, metal) {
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
    if (metal) {
      tone('sine', 2350, 2300, t, 0.32, 0.28 * p);
      tone('sine', 3720, 3650, t, 0.2, 0.14 * p);
    }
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
    duckMusic(1.5 + 1.5 * intensity);
  }

  // Renders the crowd offline (for auditioning mixes without playing them).
  function renderCrowd(intensity, mix) {
    const ac = new OfflineAudioContext(2, 44100 * CROWD_SEC, 44100);
    crowdGraph(ac, ac.destination, buildCrowdBuffer(ac, mix), 0, intensity);
    return ac.startRendering();
  }

  // ------------------------------------------------------------------ music
  // An original 80s arena-rock loop in F# minor: detuned synth-brass lead with
  // a dotted-eighth echo, octave-pumping bass, pads, and big drums. It runs
  // in 24-bar cycles: 8 bars of groove, then 16 with the lead on top.
  const MUSIC_DEFAULTS = { enabled: true, volume: 0.35, bpm: 118, duckOnHomeRun: 0.4 };
  const musicCfg = () => ({ ...MUSIC_DEFAULTS, ...((root.CONFIG && root.CONFIG.music) || {}) });
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // Lead melody per bar as [midi note or null for rest, length in eighths].
  const LEAD = [
    [[66, 2], [69, 1], [71, 1], [73, 3], [71, 1]],
    [[74, 2], [73, 1], [71, 1], [69, 4]],
    [[71, 2], [73, 1], [74, 1], [76, 3], [74, 1]],
    [[73, 4], [null, 2], [66, 1], [69, 1]],
    [[71, 2], [74, 1], [73, 1], [71, 2], [69, 2]],
    [[69, 2], [71, 1], [73, 1], [74, 4]],
    [[76, 2], [78, 1], [76, 1], [74, 2], [73, 2]],
    [[71, 4], [68, 2], [71, 2]],
  ];
  // F#m  D  E  F#m | Bm  D  E  E
  const CHORDS = [[54, 57, 61], [50, 54, 57], [52, 56, 59], [54, 57, 61], [47, 50, 54], [50, 54, 57], [52, 56, 59], [52, 56, 59]];
  const ROOTS = [42, 38, 40, 42, 35, 38, 40, 40];

  // Builds the instruments on any context (live or offline). scheduleBar(b, t)
  // queues bar number b starting at time t.
  function createMusic(ac, dest, noiseBuf, bpm) {
    const beat = 60 / bpm;
    const eighth = beat / 2;
    const barSec = beat * 4;

    // Lead gets an 80s dotted-eighth echo.
    const leadBus = ac.createGain();
    leadBus.connect(dest);
    const delay = ac.createDelay(2);
    delay.delayTime.value = eighth * 3;
    const fb = ac.createGain();
    fb.gain.value = 0.3;
    const wet = ac.createGain();
    wet.gain.value = 0.3;
    const dlp = ac.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 2500;
    leadBus.connect(delay);
    delay.connect(dlp).connect(fb).connect(delay);
    dlp.connect(wet).connect(dest);

    const env = (t, attack, peak, hold, release) => {
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + attack);
      g.gain.setValueAtTime(peak, t + attack + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
      return g;
    };
    const noise = (t, dur) => {
      const src = ac.createBufferSource();
      src.buffer = noiseBuf;
      src.start(t, Math.random() * 1.5, dur);
      return src;
    };
    const osc = (type, freq, detune, t, dur, to) => {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = detune;
      o.connect(to);
      o.start(t);
      o.stop(t + dur);
    };

    function lead(m, t, dur) {
      const g = env(t, 0.015, 0.06, Math.max(0, dur * 0.85 - 0.015), 0.12);
      g.connect(leadBus);
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 2;
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(3400, t + 0.04);
      lp.frequency.exponentialRampToValueAtTime(1800, t + 0.3);
      lp.connect(g);
      for (const cents of [-9, 0, 9]) osc('sawtooth', mtof(m), cents, t, dur + 0.2, lp);
      osc('square', mtof(m - 12), 0, t, dur + 0.2, lp);
    }

    function pad(chord, t, dur) {
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1300;
      const g = env(t, 0.12, 0.022, dur - 0.2, 0.3);
      lp.connect(g).connect(dest);
      for (const m of chord) for (const cents of [-12, 12]) osc('sawtooth', mtof(m), cents, t, dur + 0.4, lp);
    }

    function bass(m, t) {
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 4;
      lp.frequency.setValueAtTime(1100, t);
      lp.frequency.exponentialRampToValueAtTime(300, t + 0.12);
      const g = env(t, 0.005, 0.16, 0.05, 0.12);
      lp.connect(g).connect(dest);
      osc('sawtooth', mtof(m), 0, t, 0.25, lp);
    }

    function kick(t) {
      const o = ac.createOscillator();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      o.connect(env(t, 0.002, 0.8, 0.02, 0.28)).connect(dest);
      o.start(t);
      o.stop(t + 0.4);
    }

    // Snare with a gated-reverb style tail, the 80s signature.
    function snare(t, vel) {
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1900;
      bp.Q.value = 0.8;
      noise(t, 0.35).connect(bp);
      bp.connect(env(t, 0.002, 0.45 * vel, 0.0, 0.16)).connect(dest);
      const tail = ac.createBiquadFilter();
      tail.type = 'lowpass';
      tail.frequency.value = 5000;
      noise(t, 0.3).connect(tail);
      const gate = ac.createGain();
      gate.gain.setValueAtTime(0.0001, t);
      gate.gain.linearRampToValueAtTime(0.12 * vel, t + 0.01);
      gate.gain.setValueAtTime(0.12 * vel, t + 0.2);
      gate.gain.linearRampToValueAtTime(0.0001, t + 0.24);
      tail.connect(gate).connect(dest);
      const body = env(t, 0.002, 0.25 * vel, 0, 0.08);
      body.connect(dest);
      osc('triangle', 190, 0, t, 0.1, body);
    }

    function hat(t, level) {
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7000;
      noise(t, 0.05).connect(hp);
      hp.connect(env(t, 0.001, level, 0, 0.035)).connect(dest);
    }

    function scheduleBar(b, t) {
      const i = b % 8;
      const section = Math.floor(b / 8) % 3; // 0 = groove, 1-2 = full with lead
      const lastOfSection = i === 7;
      pad(CHORDS[i], t, barSec);
      for (let e = 0; e < 8; e++) bass(ROOTS[i] + (e % 2 ? 12 : 0), t + e * eighth);
      kick(t);
      kick(t + 2 * beat);
      if (section > 0) kick(t + 3.5 * eighth);
      if (lastOfSection) {
        // Snare fill into the next section.
        snare(t + beat, 1);
        for (let k = 0; k < 8; k++) snare(t + 2 * beat + k * (beat / 4), 0.45 + k * 0.07);
      } else {
        snare(t + beat, 1);
        snare(t + 3 * beat, 1);
      }
      for (let e = 0; e < 8; e++) if (section > 0 || e % 2 === 0) hat(t + e * eighth, e % 2 ? 0.05 : 0.08);
      if (section > 0) {
        let at = t;
        for (const [m, len] of LEAD[i]) {
          if (m !== null) lead(m, at, len * eighth);
          at += len * eighth;
        }
      }
    }

    return { scheduleBar, barSec };
  }

  // Live playback. setMusic(on, token) is called every frame; a new token
  // (a new round) starts the song from the top, the same token resumes it.
  let musicSession = null;
  let musicPos = { token: null, bar: 0 };

  function setMusic(on, token) {
    if (!ctx) return;
    if (musicSession && on && musicSession.token === token) return;
    if (musicSession) stopMusic();
    const cfg = musicCfg();
    if (!on || !cfg.enabled) return;
    if (musicPos.token !== token) musicPos = { token, bar: 0 };
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, ctx.currentTime);
    bus.gain.exponentialRampToValueAtTime(cfg.volume, ctx.currentTime + 0.4);
    bus.connect(master);
    const engine = createMusic(ctx, bus, noise, cfg.bpm);
    const session = { token, bus, engine, next: ctx.currentTime + 0.05, volume: cfg.volume };
    const pump = () => {
      while (session.next < ctx.currentTime + 0.3) {
        engine.scheduleBar(musicPos.bar, session.next);
        session.next += engine.barSec;
        musicPos.bar++;
      }
    };
    pump();
    session.timer = setInterval(pump, 50);
    musicSession = session;
  }

  function stopMusic() {
    const s = musicSession;
    musicSession = null;
    clearInterval(s.timer);
    const t = ctx.currentTime;
    s.bus.gain.cancelScheduledValues(t);
    s.bus.gain.setValueAtTime(s.bus.gain.value, t);
    s.bus.gain.linearRampToValueAtTime(0, t + 0.4);
    setTimeout(() => s.bus.disconnect(), 3000); // notes already queued play into silence
  }

  function duckMusic(seconds) {
    if (!musicSession) return;
    const g = musicSession.bus.gain;
    const t = ctx.currentTime;
    const v = musicSession.volume;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(v * musicCfg().duckOnHomeRun, t, 0.08);
    g.setTargetAtTime(v, t + seconds, 0.5);
  }

  // Renders `bars` bars offline (for previewing without playing).
  function renderMusic(bars) {
    const cfg = musicCfg();
    const sr = 44100;
    const barSec = 240 / cfg.bpm;
    const ac = new OfflineAudioContext(2, Math.ceil(sr * (bars * barSec + 1)), sr);
    const nb = ac.createBuffer(1, sr * 3, sr);
    const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const out = ac.createGain();
    out.gain.value = cfg.volume;
    out.connect(ac.destination);
    const engine = createMusic(ac, out, nb, cfg.bpm);
    for (let b = 0; b < bars; b++) engine.scheduleBar(b, 0.05 + b * engine.barSec);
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
    unlock, crack, whiff, mitt, crowd, click, fanfare, renderCrowd, setMusic, renderMusic,
    musicPlaying: () => !!musicSession,
    isMuted: () => muted,
    toggleMute: () => setMuted(!muted),
  };
})(window);
