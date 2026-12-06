(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const K = () => window.app.aiKit;
  const cfg = () => window.app.config || {};
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();

  const listeners = new Set();
  let current = null;
  let ctx = null;

  function emit() {
    for (const fn of listeners) {
      try { fn(current ? current.id : null); } catch (err) { console.error("[Cooper] speak:", err); }
    }
  }

  function clean(md) {
    let t = String(md || "");
    t = t.replace(/```[\s\S]*?```/g, "\n");
    t = t.replace(/^\s*Sources:.*$/gim, "");
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
    t = t.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    t = t.replace(/https?:\/\/\S+/g, " ");
    t = t.replace(/`([^`]+)`/g, "$1");
    t = t.replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm, (_, h) => (/[.!?:…]$/.test(h) ? h : h + "."));
    t = t.replace(/^\s*[-*+]\s+/gm, "");
    t = t.replace(/^\s*\d+[.)]\s+/gm, "");
    t = t.replace(/^\s*>\s?/gm, "");
    t = t.replace(/(\*\*|__|~~)(\S[\s\S]*?)\1/g, "$2");
    t = t.replace(/(^|[\s(])[*_](\S[^*_\n]*?)[*_](?=[\s).,!?:;]|$)/g, "$1$2");
    t = t.replace(/^\s*[-|: ]{3,}\s*$/gm, "");
    t = t.replace(/\|/g, ", ");
    t = t.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    return t;
  }

  function split(text, max) {
    const pieces = text.split(/(?<=[.!?…:;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    let cur = "";
    for (const p of pieces) {
      if (cur && (cur + " " + p).length > max) { out.push(cur); cur = ""; }
      if (p.length > max) {
        for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
        continue;
      }
      cur = cur ? cur + " " + p : p;
    }
    if (cur) out.push(cur);
    return out;
  }

  function langOf(text) {
    if (/[ğşıİĞŞ]/.test(text)) return "tr";
    if (/[а-яё]/i.test(text)) return "ru";
    if (/[ß]|\b(und|der|die|das|nicht|ist)\b/i.test(text)) return "de";
    if (/\b(le|la|les|des|est|une|pour|avec)\b/i.test(text) && /[éèêàç]/.test(text)) return "fr";
    if (/[ñ¿¡]/.test(text)) return "es";
    if (/[üöç]/.test(text) && /\b(bir|ve|bu|için|ile)\b/i.test(text)) return "tr";
    const pref = cfg().aiVoiceLang;
    return pref && pref !== "auto" ? pref : "en";
  }

  async function plan() {
    const pick = cfg().aiTtsEngine || "auto";
    const st = await invoke("tts_status").catch(() => null);
    const voices = st?.installed ? st.voices.filter((v) => v.installed) : [];
    if (pick === "piper" || (pick === "auto" && voices.length)) {
      if (voices.length) return { kind: "piper", voices };
      const e = new Error("Piper is not ready yet. Install it with a voice in AI → Models → Piper.");
      e.needsVoice = true;
      throw e;
    }
    if (pick === "gemini" || pick === "auto") {
      const gemini = (await AI().providers().catch(() => [])).find((p) => p.id === "gemini");
      if (gemini?.has_key) return { kind: "gemini" };
      if (pick === "gemini") throw new Error("Reading aloud with Gemini needs a Gemini key. Connect it in AI → Models.");
    }
    if (pick === "system" || pick === "auto") {
      if (st?.system) return { kind: "system" };
      if (pick === "system") throw new Error("No system voice was found; on Linux install espeak-ng");
    }
    const e = new Error("Reading aloud needs a voice: install Piper in AI → Models (offline), or connect Gemini.");
    e.needsVoice = true;
    throw e;
  }

  function voiceFor(voices, lang) {
    const chosen = voices.find((v) => v.id === cfg().aiTtsVoice);
    if (chosen && chosen.lang === lang) return chosen.id;
    return (voices.find((v) => v.lang === lang) || chosen || voices[0]).id;
  }

  async function synth(text, p, me) {
    const rate = Number(cfg().aiTtsRate) || 1;
    const lang = langOf(text);
    if (p.kind === "piper") return K().bytes(await invoke("tts_speak", { text, engine: "piper", voice: voiceFor(p.voices, lang), lang, rate })).buffer;
    if (p.kind === "system") return K().bytes(await invoke("tts_speak", { text, engine: "system", voice: null, lang, rate })).buffer;
    const r = await AI().geminiSpeak(text, me.handle);
    return K().wav(K().bytes(r.pcm), r.rate);
  }

  let rest = null;
  function quietLater() {
    clearTimeout(rest);
    rest = setTimeout(() => { if (ctx?.state === "running" && !current) ctx.suspend().catch(() => {}); }, 4000);
  }

  function play(buffer, me, speed) {
    return new Promise(async (resolve) => {
      clearTimeout(rest);
      try {
        ctx = ctx || new AudioContext();
        if (ctx.state === "suspended") await ctx.resume().catch(() => {});
        const audio = await ctx.decodeAudioData(buffer.slice(0));
        if (me.stopped) { resolve(); return; }
        const src = ctx.createBufferSource();
        src.buffer = audio;
        src.playbackRate.value = speed || 1;
        src.connect(ctx.destination);
        me.source = src;
        me.done = resolve;
        src.onended = () => { resolve(); quietLater(); };
        src.start();
      } catch (err) {
        console.warn("[Cooper] speak: could not play", err);
        resolve();
      }
    });
  }

  async function speak(markdown, id, opts = {}) {
    stop();
    const text = clean(markdown);
    if (!text) { toast("There is nothing to read aloud here", "info"); return false; }
    const me = { id: id ?? "x", stopped: false, source: null, done: null, handle: { id: null, stopped: false } };
    current = me;
    emit();
    try {
      const p = await plan();
      if (opts.voice && p.kind === "piper") p.voices = p.voices.filter((v) => v.id === opts.voice).concat(p.voices.filter((v) => v.id !== opts.voice)).slice(0, 1);
      const parts = split(text, p.kind === "gemini" ? 1200 : 260);
      const speed = p.kind === "gemini" ? Number(cfg().aiTtsRate) || 1 : 1;
      let next = synth(parts[0], p, me);
      for (let i = 0; i < parts.length; i++) {
        const buffer = await next;
        if (me.stopped) break;
        if (i + 1 < parts.length) {
          next = synth(parts[i + 1], p, me);
          next.catch(() => {});
        }
        await play(buffer, me, speed);
        if (me.stopped) break;
      }
      return !me.stopped;
    } catch (e) {
      if (!me.stopped) {
        toast(errText(e), "warn", 7000);
        if (e.needsVoice) window.app.aiChat?.connections?.();
      }
      return false;
    } finally {
      if (current === me) { current = null; emit(); }
    }
  }

  function stop() {
    const me = current;
    if (!me) return;
    me.stopped = true;
    me.handle.stopped = true;
    if (me.handle.id) AI().cancel(me.handle.id);
    try { me.source?.stop(); } catch (_) {}
    me.done?.();
    current = null;
    emit();
  }

  window.app.aiSpeak = {
    speak,
    stop,
    clean,
    speaking: (id) => (id == null ? !!current : current?.id === id),
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    status: () => invoke("tts_status"),
    install: (onProgress) => {
      const channel = new (window.__TAURI__.core.Channel)();
      channel.onmessage = (m) => { try { onProgress?.(JSON.parse(m)); } catch (_) {} };
      return invoke("tts_install", { channel });
    },
    getVoice: (id, onProgress) => {
      const channel = new (window.__TAURI__.core.Channel)();
      channel.onmessage = (m) => { try { onProgress?.(JSON.parse(m)); } catch (_) {} };
      return invoke("tts_get_voice", { id, channel });
    },
    cancel: () => invoke("tts_cancel"),
    deleteVoice: (id) => invoke("tts_delete_voice", { id }),
    remove: () => invoke("tts_remove"),
  };
})();
