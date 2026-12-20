// Spades: synthesized sound effects (Web Audio API, no audio files).
(function (root) {
  'use strict';

  const MUTE_KEY = root.SPADES_CONFIG ? root.SPADES_CONFIG.muteKey : 'spades.muted';
  let ctx = null;
  let master = null;
  let noise = null;
  let muted = false;
  let primed = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* storage unavailable */ }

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
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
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
  function hiss(t0, dur, peak, type, freq) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    s.connect(f);
    f.connect(env(t0, 0.003, peak, dur));
    s.start(t0, Math.random() * 0.5);
    s.stop(t0 + dur + 0.05);
  }

  // A card landing on the felt.
  function card() { if (!ready()) return; const t = ctx.currentTime; hiss(t, 0.06, 0.25, 'bandpass', 2200); tone('sine', 220, 140, t, 0.05, 0.08); }
  // A spade cutting in: a bit sharper.
  function trump() { if (!ready()) return; const t = ctx.currentTime; hiss(t, 0.07, 0.3, 'highpass', 3000); tone('triangle', 520, 260, t, 0.08, 0.12); }
  // The deal: a quick riffle.
  function deal() { if (!ready()) return; const t = ctx.currentTime; for (let i = 0; i < 10; i++) hiss(t + i * 0.03, 0.03, 0.12, 'bandpass', 2500 + (i % 3) * 400); }
  function win() { if (!ready()) return; const t = ctx.currentTime; tone('triangle', 660, 660, t, 0.12, 0.1); tone('triangle', 880, 880, t + 0.09, 0.18, 0.1); }
  function lose() { if (!ready()) return; const t = ctx.currentTime; tone('triangle', 330, 300, t, 0.16, 0.08); }
  function click() { if (!ready()) return; tone('triangle', 660, 880, ctx.currentTime, 0.04, 0.07); }
  function fanfare() { if (!ready()) return; const t = ctx.currentTime; [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone('triangle', f, f, t + i * 0.12, 0.35, 0.13)); }

  function setMuted(m) {
    muted = !!m;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (master) master.gain.value = muted ? 0 : 0.7;
  }

  root.SPADES_SOUND = { unlock, card, trump, deal, win, lose, click, fanfare, setMuted, isMuted: () => muted };
})(typeof window !== 'undefined' ? window : globalThis);
