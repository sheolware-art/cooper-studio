(function () {
  "use strict";

  window.app = window.app || {};

  const LEVELS = { low: 0.35, normal: 0.65, high: 1 };
  const CLICKABLE = "button, .menu-item, .tab, .term-tab, .file-item, .gs-item, .xselect-opt, .palette-item, select, [role='button']";
  const SPACING = { click: 45, toggle: 60, ok: 250, warn: 250, err: 250, open: 0, pause: 150, menu: 60 };

  let ctx = null;
  let master = null;
  let quiet = false;
  const last = new Map();
  let count = 0;
  let rest = null;

  const cfg = () => window.app.config || {};
  const enabled = () => !!cfg().sounds;

  function audio() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (_) { return null; }
    master = ctx.createGain();
    const soften = ctx.createBiquadFilter();
    soften.type = "lowpass";
    soften.frequency.value = 7000;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -12;
    limit.knee.value = 8;
    limit.ratio.value = 6;
    limit.attack.value = 0.003;
    limit.release.value = 0.25;
    master.connect(soften);
    soften.connect(limit);
    limit.connect(ctx.destination);
    return ctx;
  }

  function tone(at, { freq, to, dur, type = "sine", gain = 0.2, attack = 0.004 }) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, at + dur * 0.8);
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(gain, at + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(amp);
    amp.connect(master);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }

  function bell(at, freq, dur, gain) {
    tone(at, { freq, dur, gain, attack: 0.006 });
    tone(at, { freq: freq * 2, dur: dur * 0.6, gain: gain * 0.25, attack: 0.004 });
    tone(at, { freq: freq * 3.01, dur: dur * 0.3, gain: gain * 0.08, attack: 0.003 });
  }

  function pad(at, freqs, dur, gain) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(260, at);
    filter.frequency.exponentialRampToValueAtTime(3800, at + dur * 0.4);
    filter.frequency.exponentialRampToValueAtTime(700, at + dur);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(gain, at + dur * 0.3);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    filter.connect(amp);
    amp.connect(master);
    for (const f of freqs) {
      for (const cents of [-7, 7]) {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = f;
        osc.detune.value = cents;
        osc.connect(filter);
        osc.start(at);
        osc.stop(at + dur + 0.05);
      }
    }
  }

  function whoosh(at, dur, gain) {
    const len = Math.ceil(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 1.1;
    band.frequency.setValueAtTime(350, at);
    band.frequency.exponentialRampToValueAtTime(4800, at + dur);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(gain, at + dur * 0.85);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(band);
    band.connect(amp);
    amp.connect(master);
    src.start(at);
    src.stop(at + dur);
  }

  const SOUNDS = {
    open(t) {
      whoosh(t, 0.55, 0.09);
      const hit = t + 0.5;
      tone(hit, { freq: 98, to: 41, dur: 1.1, gain: 0.42, attack: 0.006 });
      tone(hit, { freq: 196, to: 98, dur: 0.35, type: "triangle", gain: 0.12, attack: 0.003 });
      pad(hit - 0.04, [65.41, 130.81, 196, 261.63, 329.63, 392], 2.2, 0.03);
      [523.25, 783.99, 1046.5, 1567.98].forEach((f, i) => bell(hit + 0.06 + i * 0.075, f, 1.7 - i * 0.2, 0.075));
      tone(hit + 0.4, { freq: 2093, dur: 1.5, gain: 0.025, attack: 0.08 });
    },
    click(t) {
      tone(t, { freq: 1700, to: 1200, dur: 0.035, type: "triangle", gain: 0.07, attack: 0.002 });
    },
    menu(t) {
      tone(t, { freq: 620, to: 900, dur: 0.06, type: "sine", gain: 0.08, attack: 0.003 });
    },
    toggleOn(t) {
      tone(t, { freq: 880, dur: 0.05, type: "triangle", gain: 0.08 });
      tone(t + 0.055, { freq: 1318.5, dur: 0.07, type: "triangle", gain: 0.08 });
    },
    toggleOff(t) {
      tone(t, { freq: 1318.5, dur: 0.05, type: "triangle", gain: 0.07 });
      tone(t + 0.055, { freq: 880, dur: 0.07, type: "triangle", gain: 0.07 });
    },
    ok(t) {
      bell(t, 783.99, 0.35, 0.11);
      bell(t + 0.08, 1174.66, 0.5, 0.09);
    },
    warn(t) {
      bell(t, 587.33, 0.4, 0.11);
    },
    err(t) {
      tone(t, { freq: 311, dur: 0.16, type: "triangle", gain: 0.14 });
      tone(t + 0.13, { freq: 233, dur: 0.26, type: "triangle", gain: 0.14 });
    },
    pause(t) {
      bell(t, 987.77, 0.7, 0.12);
    },
  };

  function play(name) {
    if (!enabled() || !SOUNDS[name]) return false;
    const now = performance.now();
    const gap = SPACING[name.startsWith("toggle") ? "toggle" : name] || 0;
    if (gap && now - (last.get(name) || 0) < gap) return false;
    last.set(name, now);
    const a = audio();
    if (!a) return false;
    if (a.state === "suspended") a.resume().catch(() => {});
    master.gain.value = quiet ? 0 : LEVELS[cfg().soundVolume] ?? LEVELS.normal;
    try { SOUNDS[name](a.currentTime + 0.01); } catch (_) { return false; }
    count++;
    clearTimeout(rest);
    rest = setTimeout(() => { if (ctx?.state === "running") ctx.suspend().catch(() => {}); }, 4000);
    return true;
  }

  function hookToasts() {
    const orig = window.ui?.toast;
    if (!orig || orig._sound) return;
    const wrapped = function (msg, kind) {
      if (kind === "ok" || kind === "warn" || kind === "err") play(kind);
      return orig.apply(this, arguments);
    };
    wrapped._sound = true;
    window.ui.toast = wrapped;
  }

  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !enabled()) return;
    const el = e.target.closest?.(CLICKABLE);
    if (!el || el.closest(".switch") || el.disabled) return;
    play("click");
  }, true);

  document.addEventListener("change", (e) => {
    const box = e.target;
    if (box?.type === "checkbox" && box.closest(".switch")) play(box.checked ? "toggleOn" : "toggleOff");
  }, true);

  document.addEventListener("contextmenu", () => { setTimeout(() => { if (document.querySelector(".context-menu")) play("menu"); }, 0); }, true);

  async function greet() {
    try { quiet = !!(await window.__TAURI__?.core?.invoke("quiet_mode")); } catch (_) {}
    if (sessionStorage.getItem("cooper.greeted")) return;
    try { sessionStorage.setItem("cooper.greeted", "1"); } catch (_) {}
    play("open");
  }

  window.app.sound = { play, names: () => Object.keys(SOUNDS), played: () => count, state: () => ctx?.state || "none", isQuiet: () => quiet };

  hookToasts();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hookToasts, { once: true });
  document.addEventListener("cooper:editor-ready", greet, { once: true });
})();
