(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const K = () => window.app.aiKit;
  const cfg = () => window.app.config || {};
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);

  const TARGET_RATE = 16000;
  const MAX_SECONDS = 120;
  const SILENT_PEAK = 0.004;
  const MIN_SPEECH_RMS = 0.006;
  const MIN_QUIET_RMS = 0.004;
  const START_FRAMES = 3;
  const MIN_SPEECH_FRAMES = 4;
  const PREROLL_FRAMES = 5;
  const LANGUAGES = {
    auto: "", tr: "Turkish", en: "English", de: "German", fr: "French", es: "Spanish", it: "Italian",
    pt: "Portuguese", nl: "Dutch", ru: "Russian", ar: "Arabic", ja: "Japanese", zh: "Chinese", ko: "Korean",
  };

  let rec = null;
  let listeners = new Set();
  const MIC = { stream: null, ctx: null, keep: false, floor: 0 };
  const MAX_FLOOR = 0.02;

  async function openStream() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This window cannot use the microphone");
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      if (/NotAllowed|Permission/i.test(err?.name || "")) throw new Error("Microphone access was refused");
      if (/NotFound|Overconstrained/i.test(err?.name || "")) throw new Error("No microphone was found");
      throw new Error("Could not open the microphone: " + (err?.message || err));
    }
  }

  const alive = (stream) => !!stream && stream.getAudioTracks().some((t) => t.readyState === "live");

  async function mic() {
    if (MIC.keep && alive(MIC.stream) && MIC.ctx && MIC.ctx.state !== "closed") {
      try { await MIC.ctx.resume(); } catch (_) {}
      return { stream: MIC.stream, ctx: MIC.ctx, shared: true };
    }
    const stream = await openStream();
    const ctx = new AudioContext();
    try { await ctx.resume(); } catch (_) {}
    if (MIC.keep) { MIC.stream = stream; MIC.ctx = ctx; return { stream, ctx, shared: true }; }
    return { stream, ctx, shared: false };
  }

  async function keepOpen(on) {
    MIC.keep = !!on;
    if (on) {
      if (!alive(MIC.stream)) { MIC.stream = await openStream(); MIC.ctx = new AudioContext(); }
      try { await MIC.ctx.resume(); } catch (_) {}
      return true;
    }
    if (rec) cancel();
    MIC.stream?.getTracks().forEach((t) => t.stop());
    MIC.ctx?.close().catch(() => {});
    MIC.stream = null;
    MIC.ctx = null;
    MIC.floor = 0;
    return false;
  }

  function emit(state, extra) {
    for (const fn of listeners) {
      try { fn({ state, ...(extra || {}) }); } catch (err) { console.error("[Cooper] voice:", err); }
    }
  }

  function downsample(chunks, rate) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const ratio = rate / TARGET_RATE;
    const length = Math.floor(total / ratio);
    const out = new Int16Array(length);
    let pos = 0;
    let chunk = 0;
    let offset = 0;
    const read = (index) => {
      while (chunk < chunks.length && index >= offset + chunks[chunk].length) { offset += chunks[chunk].length; chunk++; }
      if (chunk >= chunks.length) return 0;
      return chunks[chunk][index - offset];
    };
    for (let i = 0; i < length; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j++) sum += read(j);
      const v = Math.max(-1, Math.min(1, sum / (end - start)));
      out[pos++] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return out;
  }

  async function start(opts = {}) {
    if (rec) return false;
    const { stream, ctx, shared } = await mic();
    if (rec) return false;
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    const r = { stream, ctx, shared, source, proc, mute, chunks: [], peak: 0, level: 0, started: Date.now(), timer: 0, opts, ending: false, floor: MIC.floor || 0, frames: MIC.floor ? 4 : 0, loud: 0, speech: 0, first: -1, quietMs: 0, voiced: false };
    proc.onaudioprocess = (e) => {
      if (rec !== r) return;
      const data = e.inputBuffer.getChannelData(0);
      r.chunks.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const x = data[i]; sum += x * x; if (Math.abs(x) > r.peak) r.peak = Math.abs(x); }
      const rms = Math.sqrt(sum / data.length);
      const frameMs = (data.length / ctx.sampleRate) * 1000;
      r.frames++;
      r.level = Math.min(1, rms * 6);
      if (r.frames <= 3) r.floor = Math.min(MAX_FLOOR, r.frames === 1 ? rms : Math.min(r.floor, rms));
      const speakAt = Math.max(r.floor * 3.5, MIN_SPEECH_RMS);
      const quietAt = Math.min(speakAt * 0.7, Math.max(r.floor * 2, MIN_QUIET_RMS));
      if (r.frames > 3 && r.first < 0 && rms < speakAt) r.floor = Math.min(MAX_FLOOR, r.floor * 0.95 + rms * 0.05);
      if (r.frames > 3 && MIC.keep) MIC.floor = r.floor;
      if (rms >= speakAt) {
        r.loud++;
        r.quietMs = 0;
        if (r.first < 0 && r.loud >= START_FRAMES) r.first = r.chunks.length - r.loud;
        if (r.first >= 0) r.speech++;
      } else {
        r.loud = 0;
        if (r.first >= 0 && rms < quietAt) r.quietMs += frameMs;
        else if (r.first >= 0) r.speech++;
      }
      r.voiced = r.first >= 0 && r.quietMs === 0;
      emit("level", { level: r.level, seconds: (Date.now() - r.started) / 1000, speaking: r.voiced, heard: r.first >= 0 });
      if (r.opts.autoStop && !r.ending) {
        const now = Date.now();
        if (r.first >= 0 && r.quietMs > (r.opts.pauseMs || 1300)) {
          r.ending = true;
          if (r.speech < MIN_SPEECH_FRAMES) setTimeout(() => { cancel(); r.opts.onDone?.("", { noSpeech: true, tooShort: true }); }, 0);
          else setTimeout(() => finish(r.opts.raw).then((text) => r.opts.onDone?.(text || "")).catch((err) => r.opts.onDone?.("", err)), 0);
        } else if (r.first < 0 && now - r.started > (r.opts.waitMs || 12000)) {
          r.ending = true;
          setTimeout(() => { cancel(); r.opts.onDone?.("", { noSpeech: true }); }, 0);
        }
      }
    };
    source.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    r.timer = setTimeout(() => { if (rec === r) finish(); }, MAX_SECONDS * 1000);
    rec = r;
    emit("recording", { seconds: 0 });
    window.app.sound?.play?.("toggleOn");
    return true;
  }

  function release(r) {
    clearTimeout(r.timer);
    r.proc.onaudioprocess = null;
    try { r.proc.disconnect(); r.source.disconnect(); r.mute.disconnect(); } catch (_) {}
    if (r.shared && MIC.keep && MIC.stream === r.stream) return;
    r.stream.getTracks().forEach((t) => t.stop());
    r.ctx.close().catch(() => {});
  }

  function cancel() {
    const r = rec;
    if (!r) return;
    rec = null;
    release(r);
    emit("idle", { cancelled: true });
  }

  async function finish(raw) {
    const r = rec;
    if (!r) return null;
    rec = null;
    const rate = r.ctx.sampleRate;
    release(r);
    window.app.sound?.play?.("toggleOff");
    const seconds = (Date.now() - r.started) / 1000;
    if (seconds < 0.4) { emit("idle", { cancelled: true }); return null; }
    if (r.peak < SILENT_PEAK) {
      emit("idle", { error: "silent" });
      toast("No sound came from the microphone. Check that it is plugged in and not muted.", "warn", 6000);
      return null;
    }
    const from = r.opts.autoStop && r.first >= 0 ? Math.max(0, r.first - PREROLL_FRAMES) : 0;
    const audio = K().base64(new Uint8Array(K().wav(downsample(r.chunks.slice(from), rate), TARGET_RATE)));
    if (typeof raw === "function" ? raw() : raw) {
      emit("idle", { audio: true });
      return { audio, seconds, media: "audio/wav" };
    }
    emit("transcribing", { seconds });
    try {
      const text = await transcribe(audio);
      emit("idle", { text });
      return text;
    } catch (err) {
      emit("idle", { error: String(err?.message || err) });
      throw err;
    }
  }

  async function geminiModel() {
    const chosen = AI().modelOf("gemini");
    if (chosen && /gemini/i.test(chosen) && !/image|tts|live|embed|imagen|veo|robotics/i.test(chosen)) return chosen;
    const list = await AI().models("gemini").catch(() => []);
    const pick = list.find((m) => /flash/i.test(m.id) && !/lite|image|tts|live|audio/i.test(m.id)) || list.find((m) => /flash/i.test(m.id)) || list[0];
    return pick?.id || "";
  }

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});

  async function whisperReady() {
    const st = await invoke("whisper_status").catch(() => null);
    if (!st?.installed) return null;
    const have = st.models.filter((m) => m.installed).map((m) => m.name);
    if (!have.length) return null;
    return { model: have.includes(cfg().aiWhisperModel) ? cfg().aiWhisperModel : have[have.length - 1] };
  }

  async function engine() {
    const pick = cfg().aiVoiceEngine || "auto";
    if (pick === "gemini") return { kind: "gemini" };
    const local = await whisperReady();
    if (local) return { kind: "whisper", model: local.model };
    if (pick === "whisper") {
      const e = new Error("Whisper is not ready yet. Install it and download a model in AI → Models → Whisper.");
      e.needsWhisper = true;
      throw e;
    }
    return { kind: "gemini" };
  }

  const GHOSTS = /^(altyazı m\.?k\.?|altyazı|izlediğiniz için teşekkürler|izlediğiniz için teşekkür ederim|abone olmayı unutmayın|thank you for watching|thanks for watching|subtitles by .*|you)[.!]*$/i;

  function cleanWhisper(text) {
    const out = String(text || "").replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, " ").replace(/\s+/g, " ").trim();
    return GHOSTS.test(out) || !/[\p{L}\p{N}]/u.test(out) ? "" : out;
  }

  async function transcribe(audio, mediaType = "audio/wav") {
    const use = await engine();
    if (use.kind === "whisper") {
      const text = await invoke("whisper_transcribe", { audio, lang: cfg().aiVoiceLang && cfg().aiVoiceLang !== "auto" ? cfg().aiVoiceLang : "auto", model: use.model });
      return cleanWhisper(text);
    }
    const providers = await AI().providers();
    const gemini = providers.find((p) => p.id === "gemini");
    if (!gemini?.has_key) {
      const e = new Error("Voice input needs Gemini (free) or Whisper on this computer to turn speech into text. Connect Gemini or install Whisper in AI → Models.");
      e.needsGemini = true;
      throw e;
    }
    const model = await geminiModel();
    if (!model) throw new Error("No Gemini model is available for voice input");
    const lang = LANGUAGES[cfg().aiVoiceLang] || "";
    const prompt = [
      { type: "audio", source: { type: "base64", media_type: mediaType, data: audio } },
      { type: "text", text: "Transcribe this recording exactly as spoken" + (lang ? ", in " + lang : ", in the language that is spoken") + ". Output only the words, with normal punctuation. No quotes, no comments, no translation. If there is no speech, output nothing." },
    ];
    const text = await AI().complete(prompt, {
      system: "You are a speech-to-text engine. You only ever output the transcript.",
      override: { provider: "gemini", model, thinking: "fast", maxTokens: 4000 },
    });
    return cleanWhisper(String(text || "").replace(/^\s*["“]|["”]\s*$/g, ""));
  }

  window.app.aiVoice = {
    start,
    keepOpen,
    micOpen: () => MIC.keep && alive(MIC.stream),
    stop: finish,
    cancel,
    toggle: () => (rec ? finish() : start()),
    recording: () => !!rec,
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    transcribe,
    engine,
    LANGUAGES,
    whisper: {
      status: () => invoke("whisper_status"),
      install: (onProgress) => {
        const channel = new (window.__TAURI__.core.Channel)();
        channel.onmessage = (m) => { try { onProgress?.(JSON.parse(m)); } catch (_) {} };
        return invoke("whisper_install", { channel });
      },
      getModel: (name, onProgress) => {
        const channel = new (window.__TAURI__.core.Channel)();
        channel.onmessage = (m) => { try { onProgress?.(JSON.parse(m)); } catch (_) {} };
        return invoke("whisper_get_model", { name, channel });
      },
      catalog: () => invoke("whisper_catalog"),
      latest: () => invoke("whisper_latest"),
      cancel: () => invoke("whisper_cancel"),
      deleteModel: (name) => invoke("whisper_delete_model", { name }),
      remove: () => invoke("whisper_remove"),
    },
    _wav: (floats, rate) => K().base64(new Uint8Array(K().wav(downsample([floats], rate), TARGET_RATE))),
  };
})();
