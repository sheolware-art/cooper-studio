(function () {
  "use strict";

  // Working without the internet. Offline mode moves everything to this computer in one step: the chat
  // and tasks run on a local Ollama model, Tab on a small fast one, code search on Ollama's embeddings,
  // and web search is off. Turning it off brings back the settings you had. And when the internet drops
  // in the middle of your work, a request that cannot reach its AI service is answered by the local model
  // instead (Settings → AI → Offline), with a note in the chat.

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const K = () => window.app.aiKit;
  const cfg = () => window.app.config || {};
  const set = (k, v) => window.app.updateConfig?.(k, v);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // Good coding models that run on an ordinary computer; any installed chat model can be chosen instead.
  const SUGGESTED = { chat: "qwen2.5-coder:7b", tab: "qwen2.5-coder:1.5b", embed: "nomic-embed-text" };
  const SIZES = { "qwen2.5-coder:7b": "4.7 GB", "qwen2.5-coder:1.5b": "1 GB", "nomic-embed-text": "270 MB" };
  const KEEP = ["aiProvider", "ollamaModel", "aiSuggestMode", "codeSearchEngine", "aiWebSearch", "aiLocalTab"];

  const same = (a, b) => a === b || a === b + ":latest" || a.replace(/:latest$/, "") === b.replace(/:latest$/, "");
  const chatLike = (n) => !/embed|whisper|bge|minilm|e5-|nomic/i.test(n);

  async function installed() {
    try { return (await AI().ollamaModels()).map((m) => m.name); } catch (_) { return []; }
  }

  function choose(names, wanted, fallback) {
    if (wanted && names.some((n) => same(n, wanted))) return names.find((n) => same(n, wanted));
    return fallback ? fallback(names) : null;
  }

  const bestChat = (names) => names.filter(chatLike).sort((a, b) => score(b) - score(a))[0] || null;
  function score(n) {
    let s = 0;
    if (/coder|code/i.test(n)) s += 10;
    if (/qwen|deepseek|llama|mistral|gemma|phi|granite|codestral/i.test(n)) s += 3;
    const size = Number((/(\d+(?:\.\d+)?)b\b/i.exec(n) || [])[1] || 0);
    if (size >= 3 && size <= 34) s += 5 - Math.abs(size - 7) / 4;
    return s;
  }
  const smallChat = (names) => names.filter(chatLike).filter((n) => /(?:^|[:\-])(0\.5|1\.5|1|2|3)b\b/i.test(n)).sort((a, b) => score(b) - score(a))[0] || null;

  async function status() {
    const up = await AI().ollama.up().catch(() => false);
    const st = await AI().ollama.status().catch(() => null);
    const names = up ? await installed() : [];
    const chat = choose(names, cfg().aiLocalChat || SUGGESTED.chat, bestChat);
    const tab = choose(names, cfg().aiLocalTabModel || SUGGESTED.tab, smallChat);
    const embed = choose(names, SUGGESTED.embed);
    return {
      ollama: { installed: !!(st?.local || st?.system) || up, up },
      models: names,
      chat: { model: chat || cfg().aiLocalChat || SUGGESTED.chat, ok: !!chat },
      tab: { model: tab || SUGGESTED.tab, ok: !!tab },
      embed: { model: embed || SUGGESTED.embed, ok: !!embed },
      on: !!cfg().aiLocalMode,
      fallback: cfg().aiOfflineFallback !== false,
    };
  }

  async function enable() {
    let st = await status();
    if (!st.ollama.up && st.ollama.installed) { await AI().ollama.wake().catch(() => false); st = await status(); }
    if (!st.chat.ok) throw new Error("Install a local chat model first (" + SUGGESTED.chat + ", about " + SIZES[SUGGESTED.chat] + ")");
    if (!cfg().aiLocalMode) {
      const prev = {};
      for (const k of KEEP) prev[k] = cfg()[k];
      set("aiLocalPrev", prev);
    }
    AI().setModel("ollama", st.chat.model);
    AI().setProvider("ollama");
    set("aiSuggestMode", "insert");
    set("aiLocalTab", st.tab.ok ? st.tab.model : "");
    set("codeSearchEngine", "ollama");
    set("aiWebSearch", false);
    set("aiLocalMode", true);
    paint();
    return st;
  }

  function disable() {
    const prev = cfg().aiLocalPrev || {};
    for (const k of KEEP) if (k in prev && k !== "aiProvider") set(k, prev[k]);
    if (prev.aiProvider) AI().setProvider(prev.aiProvider);
    set("aiLocalMode", false);
    set("aiLocalPrev", null);
    paint();
  }

  // A request that could not reach its AI service: answer it with the local model when there is one.
  async function fallbackFor(opts) {
    if (cfg().aiOfflineFallback === false) return null;
    const provider = opts?.override?.provider || AI().settings().provider;
    if (provider === "ollama") return null;
    let up = await AI().ollama.up().catch(() => false);
    if (!up) {
      const st = await AI().ollama.status().catch(() => null);
      if (!(st?.local || st?.system)) return null;
      up = await AI().ollama.wake().catch(() => false);
      if (!up) return null;
    }
    const names = await installed();
    const model = choose(names, cfg().aiLocalChat || SUGGESTED.chat, bestChat);
    return model ? { model } : null;
  }

  // ---- the Offline section in Settings → AI ----

  let job = null;
  const boxes = new Set();

  async function pull(model) {
    if (job) return;
    const handle = { id: null, stopped: false };
    const bar = K().progress(() => { handle.stopped = true; AI().cancel(handle.id); });
    job = { bar, model };
    paint();
    const layers = new Map();
    try {
      let st = await status();
      if (!st.ollama.installed) {
        await AI().ollama.install(bar.follow("Ollama", "Looking for the latest Ollama…"));
        if (!(await AI().ollama.wake())) throw new Error("Ollama was installed but did not start");
      } else if (!st.ollama.up && !(await AI().ollama.wake())) throw new Error("Ollama did not start");
      await AI().ollama.pull(model, {
        handle,
        onProgress: (p) => {
          if (p.digest && p.total) layers.set(p.digest, { total: p.total, done: p.completed || 0 });
          const total = [...layers.values()].reduce((n, l) => n + l.total, 0);
          const done = [...layers.values()].reduce((n, l) => n + l.done, 0);
          if (total) bar.set((done / total) * 100, "Downloading " + model + " · " + K().size(done) + " of " + K().size(total));
        },
      });
      AI().forgetModels?.("ollama");
      toast(model + " is ready on this computer", "ok", 3000);
    } catch (err) {
      if (!handle.stopped) toast(errText(err), "err", 8000);
    } finally {
      job = null;
      paint();
    }
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  async function paintBox(box) {
    const st = await status();
    if (!box.isConnected) return;
    box.replaceChildren();
    const line = (ok, text, model, what) => {
      const row = el("div", "ai-local-row " + (ok ? "is-ok" : "is-missing"));
      row.append(el("span", "ai-local-mark", ok ? "✓" : "·"), el("span", "ai-local-what", text), el("span", "ai-local-model", model + (ok ? "" : SIZES[model] ? " · " + SIZES[model] : "")));
      if (!ok && !job) row.append(button("Install", () => pull(model)));
      box.append(row);
      return row;
    };
    box.append(el("div", "ai-local-state" + (st.on ? " is-on" : ""), st.on ? "Offline mode is on: the assistant, Tab and code search run on this computer." : st.ollama.up ? "Ollama is running on this computer." : st.ollama.installed ? "Ollama is installed but not running." : "Ollama is not installed yet; Install below adds it to Cooper's own folder (no password needed)."));
    line(st.chat.ok, "Chat and tasks", st.chat.model);
    line(st.tab.ok, "Tab suggestions", st.tab.model);
    line(st.embed.ok, "Code search", st.embed.model);
    if (job) box.append(job.bar.el);
    const btns = el("div", "ai-local-btns");
    if (st.on) btns.append(button("Turn offline mode off", () => { disable(); toast("Back to your previous AI settings", "info", 2500); }));
    else btns.append(button("Turn offline mode on", async () => {
      try { await enable(); toast("Offline mode is on: everything runs on this computer", "ok", 3500); }
      catch (err) { toast(errText(err), "warn", 6000); }
    }, true));
    box.append(btns);
  }

  function paint() {
    for (const b of [...boxes]) b.isConnected ? paintBox(b) : boxes.delete(b);
    document.dispatchEvent(new CustomEvent("cooper:ai-local", { detail: { on: !!cfg().aiLocalMode } }));
  }

  function mount(box) {
    boxes.add(box);
    paintBox(box);
  }

  function wire() {
    const box = document.getElementById("ai-local-box");
    if (box) {
      mount(box);
      if ("IntersectionObserver" in window) new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) paintBox(box); }).observe(box);
    }
    window.app.commands?.register?.({ id: "ai.offline", cat: "AI", title: () => (cfg().aiLocalMode ? "Turn offline mode off" : "Work offline (local models on this computer)"), run: async () => {
      if (cfg().aiLocalMode) { disable(); toast("Back to your previous AI settings", "info", 2500); return; }
      try { await enable(); toast("Offline mode is on: everything runs on this computer", "ok", 3500); }
      catch (err) { toast(errText(err), "warn", 6000); window.ui?.openSettings?.("ai-local-box"); }
    } });
  }

  window.app.aiLocal = { status, enable, disable, fallbackFor, pull, mount, SUGGESTED, on: () => !!cfg().aiLocalMode };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
