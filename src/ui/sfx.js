// Процедурные звуки на Web Audio API (без внешних файлов).
const SFX = (function () {
  'use strict';
  const MUTE_KEY = 'zastava_mute';
  let ctx = null;
  let master = null;
  let muted = false;
  const lastAt = {};

  try {
    muted = localStorage.getItem(MUTE_KEY) === '1';
  } catch (e) {
    muted = false;
  }

  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch (e) {}
      }
      return ctx;
    }
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.2;
      master.connect(ctx.destination);
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function unlock() {
    ensureCtx();
  }

  function isMuted() {
    return muted;
  }

  function ready() {
    if (muted) return false;
    const c = ensureCtx();
    return !!(c && master && c.state !== 'closed');
  }

  function throttle(key, ms) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (lastAt[key] != null && now - lastAt[key] < ms) return false;
    lastAt[key] = now;
    return true;
  }

  function tone(opts) {
    const c = ctx;
    const now = opts.t != null ? opts.t : c.currentTime;
    const dur = opts.dur || 0.12;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(opts.f0, now);
    if (opts.f1 != null && opts.f1 !== opts.f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f1), now + dur);
    }
    const peak = opts.vol != null ? opts.vol : 0.25;
    const atk = Math.min(opts.atk != null ? opts.atk : 0.008, dur * 0.4);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (opts.filter) {
      const flt = c.createBiquadFilter();
      flt.type = opts.filter;
      flt.frequency.setValueAtTime(opts.cutoff || 1600, now);
      if (opts.q) flt.Q.setValueAtTime(opts.q, now);
      osc.connect(flt);
      flt.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  let noiseBuf = null;
  function getNoiseBuffer(c) {
    if (noiseBuf) return noiseBuf;
    const len = Math.floor(c.sampleRate * 0.25);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
  }

  function noise(opts) {
    const c = ctx;
    const now = opts.t != null ? opts.t : c.currentTime;
    const dur = opts.dur || 0.08;
    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const flt = c.createBiquadFilter();
    flt.type = opts.filter || 'bandpass';
    flt.frequency.setValueAtTime(opts.f0 || 800, now);
    if (opts.f1 != null) flt.frequency.exponentialRampToValueAtTime(Math.max(40, opts.f1), now + dur);
    if (opts.q) flt.Q.setValueAtTime(opts.q, now);
    const g = c.createGain();
    const peak = opts.vol != null ? opts.vol : 0.16;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(master);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  function toggleMute() {
    muted = !muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch (e) {}
    if (!muted && ready()) {
      const t = ctx.currentTime;
      tone({ t, type: 'triangle', f0: 520, f1: 680, dur: 0.08, vol: 0.2, filter: 'lowpass', cutoff: 2000 });
    }
    return muted;
  }

  function build() {
    if (!ready()) return;
    const t = ctx.currentTime;
    // Деревянно-каменный стук и мягкий колокольчик
    tone({ t, type: 'triangle', f0: 190, f1: 78, dur: 0.09, vol: 0.36, filter: 'lowpass', cutoff: 520 });
    noise({ t, dur: 0.055, filter: 'bandpass', f0: 620, f1: 280, q: 1.4, vol: 0.16 });
    tone({ t: t + 0.025, type: 'sine', f0: 587, f1: 659, dur: 0.16, vol: 0.14 });
  }

  function upgrade() {
    if (!ready()) return;
    const t = ctx.currentTime;
    // Светлое восходящее арпеджио из двух нот
    tone({ t, type: 'triangle', f0: 523.25, dur: 0.14, vol: 0.22, filter: 'lowpass', cutoff: 2400 });
    tone({ t: t + 0.075, type: 'triangle', f0: 783.99, dur: 0.24, vol: 0.24, filter: 'lowpass', cutoff: 2800 });
    tone({ t: t + 0.075, type: 'sine', f0: 1046.5, dur: 0.18, vol: 0.09 });
  }

  function sell() {
    if (!ready()) return;
    const t = ctx.currentTime;
    // Мягкий нисходящий звон монет
    tone({ t, type: 'sine', f0: 1320, f1: 1180, dur: 0.1, vol: 0.16 });
    tone({ t: t + 0.06, type: 'sine', f0: 990, f1: 880, dur: 0.15, vol: 0.14 });
  }

  function waveStart() {
    if (!ready()) return;
    const t = ctx.currentTime;
    // Тёплый короткий аккорд рога
    for (const [f, v] of [[220, 0.16], [277.18, 0.11], [329.63, 0.12]]) {
      tone({ t, type: 'sawtooth', f0: f * 0.985, f1: f, dur: 0.48, atk: 0.08, vol: v, filter: 'lowpass', cutoff: 760, q: 0.9 });
    }
    tone({ t: t + 0.02, type: 'triangle', f0: 110, dur: 0.42, atk: 0.06, vol: 0.18, filter: 'lowpass', cutoff: 340 });
  }

  function shoot(type) {
    if (!ready()) return;
    if (!throttle('shoot:' + type, 110)) return;
    const t = ctx.currentTime;
    if (type === 'crossbow') {
      tone({ t, type: 'triangle', f0: 460, f1: 185, dur: 0.065, vol: 0.11, filter: 'lowpass', cutoff: 1800 });
      noise({ t, dur: 0.03, filter: 'highpass', f0: 1800, vol: 0.05 });
    } else if (type === 'catapult') {
      tone({ t, type: 'sine', f0: 135, f1: 52, dur: 0.13, vol: 0.18, filter: 'lowpass', cutoff: 360 });
      noise({ t, dur: 0.08, filter: 'lowpass', f0: 420, f1: 160, vol: 0.09 });
    } else if (type === 'stone') {
      tone({ t, type: 'triangle', f0: 105, f1: 48, dur: 0.14, vol: 0.16, filter: 'lowpass', cutoff: 280 });
      noise({ t, dur: 0.09, filter: 'lowpass', f0: 360, f1: 140, vol: 0.08 });
    } else if (type === 'mage') {
      tone({ t, type: 'sine', f0: 780, f1: 310, dur: 0.09, vol: 0.1, filter: 'bandpass', cutoff: 1400, q: 2.2 });
      tone({ t, type: 'triangle', f0: 540, f1: 240, dur: 0.08, vol: 0.06, filter: 'lowpass', cutoff: 1800 });
    } else if (type === 'frost') {
      tone({ t, type: 'sine', f0: 1480, f1: 1120, dur: 0.09, vol: 0.075 });
      tone({ t: t + 0.015, type: 'sine', f0: 2120, f1: 1760, dur: 0.07, vol: 0.045 });
    }
  }

  function kill() {
    if (!ready()) return;
    if (!throttle('kill', 140)) return;
    const t = ctx.currentTime;
    // Мягкий звон монетки
    tone({ t, type: 'sine', f0: 1046.5, f1: 1318.5, dur: 0.09, vol: 0.11 });
    tone({ t: t + 0.035, type: 'sine', f0: 1568, dur: 0.11, vol: 0.06 });
  }

  function leak() {
    if (!ready()) return;
    if (!throttle('leak', 350)) return;
    const t = ctx.currentTime;
    // Низкий предупредительный двойной импульс
    tone({ t, type: 'sawtooth', f0: 165, f1: 120, dur: 0.11, vol: 0.14, filter: 'lowpass', cutoff: 420 });
    tone({ t: t + 0.13, type: 'sawtooth', f0: 140, f1: 98, dur: 0.15, vol: 0.16, filter: 'lowpass', cutoff: 380 });
  }

  function win() {
    if (!ready()) return;
    const t = ctx.currentTime;
    // Тёплая короткая мажорная фанфара
    const notes = [[392, 0.0], [523.25, 0.11], [659.25, 0.22], [783.99, 0.34]];
    for (const [f, off] of notes) {
      tone({ t: t + off, type: 'triangle', f0: f, dur: off === 0.34 ? 0.55 : 0.18, vol: 0.22, filter: 'lowpass', cutoff: 2600 });
    }
    tone({ t: t + 0.34, type: 'sine', f0: 523.25, dur: 0.52, vol: 0.12 });
    tone({ t: t + 0.34, type: 'sine', f0: 659.25, dur: 0.52, vol: 0.11 });
  }

  function lose() {
    if (!ready()) return;
    const t = ctx.currentTime;
    // Сумрачный короткий нисходящий аккорд
    const notes = [[293.66, 0.0], [261.63, 0.16], [220, 0.34]];
    for (const [f, off] of notes) {
      tone({ t: t + off, type: 'triangle', f0: f, f1: f * 0.96, dur: off === 0.34 ? 0.55 : 0.22, vol: 0.2, filter: 'lowpass', cutoff: 950 });
    }
    tone({ t: t + 0.34, type: 'sine', f0: 146.83, dur: 0.52, vol: 0.16 });
  }

  return { isMuted, toggleMute, unlock, build, upgrade, sell, waveStart, shoot, kill, leak, win, lose };
})();
