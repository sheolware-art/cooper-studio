(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const O = () => window.app.ai.ollama;
  const K = () => window.app.aiKit;
  const size = (b) => K().size(b);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const SUGGEST = [
    { id: "qwen3:4b", note: "2.5 GB · small and quick, uses tools", needs: 8 },
    { id: "qwen3:8b", note: "5.2 GB · good all-rounder, uses tools", needs: 12 },
    { id: "qwen3-coder:30b", note: "19 GB · best for code, quick for its size", needs: 30 },
    { id: "devstral:24b", note: "14 GB · made for coding agents", needs: 24 },
    { id: "gpt-oss:20b", note: "14 GB · strong reasoning", needs: 20 },
    { id: "qwen2.5-coder:1.5b", note: "1 GB · tiny, for Tab suggestions", needs: 4 },
  ];

  const LATEST_KEY = "cooper.ollama.latest";
  const LATEST_EVERY = 12 * 3600 * 1000;

  function versionOf(text) {
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text || ""));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }

  function newer(latest, current) {
    const a = versionOf(latest), b = versionOf(current);
    if (!a || !b) return false;
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  }

  async function latestVersion(force) {
    try {
      const saved = JSON.parse(localStorage.getItem(LATEST_KEY) || "null");
      if (!force && saved && Date.now() - saved.at < LATEST_EVERY) return saved.version;
    } catch (_) {}
    const version = await O().latest().catch(() => "");
    if (version) { try { localStorage.setItem(LATEST_KEY, JSON.stringify({ at: Date.now(), version })); } catch (_) {} }
    return version;
  }

  async function updateModels(names) {
    const failed = [];
    for (const name of names) {
      await pull(name, { update: true });
      if (job.lastError) failed.push(name);
    }
    return failed;
  }

  const job = { install: null, pull: null };
  const mounted = new Map();

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(b); });
    return b;
  }

  function hint(text, warn) {
    return el("div", warn ? "ai-hint" : "ai-ollama-hint", text);
  }

  function repaint() {
    for (const [c] of mounted) c.isConnected ? paint(c) : mounted.delete(c);
  }

  async function install(update) {
    const st = await O().status().catch(() => null);
    const gb = st ? (st.download_mb / 1000).toFixed(1) : "1.5";
    const ok = await window.ui.confirm(update
      ? "Update Ollama to " + update + "? Cooper downloads it from ollama.com (about " + gb + " GB) and replaces the old one. Your models stay."
      : "Download Ollama from ollama.com (about " + gb + " GB) into Cooper's own folder? No password is needed. Cooper starts it when you use it and stops it when Cooper closes; Remove takes it away again.",
      update ? "Update" : "Install"
    );
    if (!ok) return;
    const bar = K().progress(() => O().cancelInstall());
    job.install = bar;
    repaint();
    try {
      const follow = bar.follow("Ollama");
      const version = await O().install((p) => (p.phase === "done" ? bar.set(100, "Starting Ollama…") : follow(p)));
      job.install = null;
      await O().wake();
      toast("Ollama " + (version || "") + " is installed · now download a model", "info", 5000);
      window.app.sound?.play?.("ok");
    } catch (e) {
      job.install = null;
      if (/cancel/i.test(errText(e))) toast("Installation cancelled · Install continues from where it stopped", "info", 5000);
      else toast(errText(e), "err", 9000);
    }
    repaint();
  }

  async function systemInstall(st) {
    let cmd;
    const windows = st.package_manager === "winget";
    if (windows) {
      cmd = "winget install --id Ollama.Ollama -e";
    } else if (st.package_manager === "pacman") {
      const pkg = st.gpu === "nvidia" ? "ollama-cuda" : st.gpu === "amd" ? "ollama-rocm" : "ollama";
      cmd = "sudo pacman -S --needed " + pkg + " && sudo systemctl enable --now ollama";
    } else {
      cmd = "curl -fsSL https://ollama.com/install.sh | sh";
    }
    const ok = await window.ui.confirm("Install Ollama for the whole system with this command in the terminal? " + (windows ? "Windows may ask for permission." : "It asks for your password there.") + "\n\n" + cmd, "Open terminal");
    if (!ok) return;
    if (!window.app.runCommand) { toast("The terminal is not available", "err"); return; }
    window.ui?.bottomView?.("terminal");
    await window.app.runCommand(cmd, {});
    toast((windows ? "Follow the installer" : "Type your password in the terminal") + " · press Check again when it has finished", "info", 6000);
  }

  async function remove(st) {
    const ok = await window.ui.confirm("Remove the Ollama that Cooper installed? Downloaded models stay in " + (st.models_path || "the .ollama folder") + (st.models_mb ? " (" + size(st.models_mb * 1e6) + ")" : "") + "; delete them first if you want the space back.", "Remove");
    if (!ok) return;
    try {
      await O().remove();
      toast("Ollama was removed", "info");
    } catch (e) {
      toast(errText(e), "err");
    }
    repaint();
  }

  async function pull(name, opts = {}) {
    name = String(name || "").trim();
    if (!name || job.pull) return;
    job.lastError = "";
    let fetched = false;
    const handle = { id: null, stopped: false };
    const bar = K().progress(() => { handle.stopped = true; AI().cancel(handle.id); });
    const layers = new Map();
    job.pull = { name, bar, handle };
    bar.set(null, "Getting " + name + " ready…");
    repaint();
    try {
      await O().pull(name, {
        handle,
        onProgress: (p) => {
          if (p.digest && p.total) layers.set(p.digest, { total: p.total, done: p.completed || 0 });
          const total = [...layers.values()].reduce((n, l) => n + l.total, 0);
          const done = [...layers.values()].reduce((n, l) => n + l.done, 0);
          if (p.digest && p.total && (p.completed || 0) < p.total) fetched = true;
          if (/^pulling/.test(p.status || "") && total) bar.set((done / total) * 100, (opts.update ? "Updating " : "Downloading ") + name + " · " + size(done) + " of " + size(total));
          else if (p.status && p.status !== "success") bar.set(null, p.status.charAt(0).toUpperCase() + p.status.slice(1) + "…");
        },
      });
      job.pull = null;
      if (!AI().modelOf("ollama")) AI().setModel("ollama", name);
      toast(opts.update ? (fetched ? name + " was updated to the newest version" : name + " is already the newest version") : name + " is downloaded", "info", 3000);
      window.app.sound?.play?.("ok");
    } catch (e) {
      job.pull = null;
      job.lastError = errText(e);
      if (handle.stopped) toast("Download stopped · starting it again continues where it left off", "info", 4000);
      else toast(errText(e), "err", 7000);
    }
    repaint();
  }

  function nameFrom(path) {
    const base = String(path).split(/[\\/]/).pop().replace(/\.gguf$/i, "").toLowerCase();
    const clean = base.replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").replace(/-{2,}/g, "-").slice(0, 60);
    return clean || "my-model";
  }

  async function importFile() {
    if (job.pull) return;
    let path;
    try {
      path = await window.__TAURI__.dialog.open({ multiple: false, directory: false, title: "Pick a .gguf model file", filters: [{ name: "GGUF model", extensions: ["gguf", "GGUF"] }] });
    } catch (e) { toast(errText(e), "err"); return; }
    if (!path) return;
    const name = await window.ui.prompt("Name for this model in Ollama (small letters, digits, dots and dashes)", nameFrom(path), "Import");
    if (!name) return;
    const clean = name.trim().toLowerCase();
    if (!(await O().wake())) { toast("Ollama is not running and Cooper could not start it", "err", 6000); return; }
    const bar = K().progress(() => O().cancelImport());
    job.pull = { name: clean, bar, handle: null };
    bar.set(null, "Importing " + clean + "… (Ollama copies the file, this can take a minute)");
    repaint();
    try {
      await O().import(path, clean, (p) => {
        if (p.phase !== "import" || !p.line) return;
        const label = /copying|transferring/i.test(p.line) ? "Copying the file into Ollama" : p.line.replace(/^\w/, (c) => c.toUpperCase());
        bar.set(p.pct != null ? p.pct : null, label + (p.pct != null ? " · " + Math.round(p.pct) + "%" : "…"));
      });
      job.pull = null;
      if (!AI().modelOf("ollama")) AI().setModel("ollama", clean);
      toast(clean + " is imported into Ollama · the original file can stay where it is or be deleted", "info", 6000);
      window.app.sound?.play?.("ok");
    } catch (e) {
      job.pull = null;
      if (/cancel/i.test(errText(e))) toast("Import cancelled", "info");
      else toast(errText(e), "err", 9000);
    }
    repaint();
  }

  async function deleteModel(name) {
    if (!(await window.ui.confirm("Delete the model " + name + " from this computer?", "Delete"))) return;
    try {
      await O().deleteModel(name);
      if (AI().modelOf("ollama") === name) AI().setModel("ollama", "");
      toast(name + " was deleted", "info");
    } catch (e) {
      toast(errText(e), "err");
    }
    repaint();
  }

  function modelList(models, current, card) {
    const list = el("div", "ai-ollama-models");
    for (const m of models) {
      const row = el("div", "ai-ollama-model" + (m.id === current ? " is-on" : ""));
      row.append(el("span", "ai-ollama-name", m.id), el("span", "ai-ollama-size", m.note || ""));
      if (m.id !== current) {
        const use = el("button", "ai-code-btn", "Use");
        use.type = "button";
        use.addEventListener("click", () => { AI().setModel("ollama", m.id); AI().setProvider("ollama"); mounted.get(card)?.render?.(); });
        row.append(use);
      } else {
        row.append(el("span", "ai-ollama-on", "In use"));
      }
      const upd = el("button", "ai-act ai-ollama-update");
      upd.type = "button";
      upd.title = "Get the newest version of " + m.id;
      upd.innerHTML = icon("refresh", 12);
      upd.addEventListener("click", () => pull(m.id, { update: true }));
      row.append(upd);
      const del = el("button", "ai-act ai-ollama-delete");
      del.type = "button";
      del.title = "Delete this model";
      del.innerHTML = icon("trash", 12);
      del.addEventListener("click", () => deleteModel(m.id));
      row.append(del);
      list.append(row);
    }
    return list;
  }

  function downloader(models, st) {
    const wrap = el("div", "ai-ollama-get");
    if (job.pull) { wrap.append(job.pull.bar.el); return wrap; }
    const row = el("div", "ai-key-row");
    const input = el("input", "setting-text ai-ollama-input");
    input.type = "text";
    input.spellcheck = false;
    input.placeholder = models.length ? "Another model, e.g. gemma3:4b" : "Model name, e.g. qwen3";
    const go = button("Download", () => pull(input.value), !models.length);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); pull(input.value); } });
    row.append(input, go);
    wrap.append(row);
    const have = new Set(models.map((m) => m.id.replace(/:latest$/, "")));
    const ideas = SUGGEST.filter((s) => !have.has(s.id));
    const gb = Math.round(Number(st?.memory_mb || 0) / 1024);
    if (ideas.length) {
      const chips = el("div", "ai-ollama-ideas");
      for (const s of ideas) {
        const big = gb > 0 && s.needs > gb;
        const c = el("button", "ai-ollama-idea" + (big ? " is-big" : ""));
        c.type = "button";
        c.title = "Download " + s.id + (big ? " · it wants about " + s.needs + " GB of memory and this computer has " + gb + " GB, so it may not run" : "");
        c.append(el("span", "ai-ollama-name", s.id), el("span", "ai-ollama-size", s.note + (big ? " · needs " + s.needs + " GB memory" : "")));
        c.addEventListener("click", () => pull(s.id));
        chips.append(c);
      }
      wrap.append(chips);
    }
    const links = el("div", "ai-ollama-links");
    const more = el("button", "gh-link", "All models on ollama.com");
    more.type = "button";
    more.addEventListener("click", () => AI().openPage("ollama-library").catch(() => AI().openPage("ollama").catch(() => {})));
    if (models.length) {
      const all = el("button", "gh-link ai-ollama-update-all", "Update all models");
      all.type = "button";
      all.title = "Download the newest version of every model you have";
      all.addEventListener("click", async () => {
        const failed = await updateModels(models.map((m) => m.id));
        toast(failed.length ? "Could not update: " + failed.join(", ") : "All models are up to date", failed.length ? "warn" : "info", 5000);
        repaint();
      });
      links.append(all);
    }
    wrap.append(hint("Any model on ollama.com works, including brand-new ones: type its name, for example qwen3:14b or gemma3:4b." + (gb ? " This computer has " + gb + " GB of memory." : "")));
    const gguf = el("button", "gh-link ai-ollama-import", "Import a .gguf file…");
    gguf.type = "button";
    gguf.title = "Use a model file you downloaded yourself, for example from Hugging Face";
    gguf.addEventListener("click", importFile);
    links.append(more, gguf);
    wrap.append(links);
    return wrap;
  }

  const painting = new WeakMap();

  async function paint(card) {
    const { box, btns, setStatus, clear } = K().cardParts(card);
    const turn = (painting.get(card) || 0) + 1;
    painting.set(card, turn);
    const st = await O().status().catch(() => null);
    const up = st && !(job.install || st.installing) ? await O().up() : false;
    const models = up ? await AI().models("ollama", true).catch(() => []) : [];
    const latest = up ? await latestVersion() : null;
    if (!card.isConnected || painting.get(card) !== turn) return;
    clear();
    if (!st) { setStatus("Could not check for Ollama"); return; }

    if (job.install || st.installing) {
      setStatus("Installing Ollama…");
      if (job.install) box.append(job.install.el);
      return;
    }

    const recheck = button("Check again", () => repaint());
    if (!st.local && !st.system && !up) {
      setStatus("Ollama is not installed");
      if (!st.supported) {
        box.append(hint("Download Ollama from ollama.com, then press Check again."));
        btns.append(recheck, button("Get Ollama", () => AI().openPage("ollama").catch(() => {}), true));
        return;
      }
      const gpu = st.gpu === "nvidia" ? " Your NVIDIA graphics card will be used." : st.gpu === "amd" ? " This includes the extra files for your AMD graphics card." : " No NVIDIA or AMD graphics card was found, so models run on the processor (slower).";
      box.append(hint("Cooper can download Ollama (about " + (st.download_mb / 1000).toFixed(1) + " GB) into its own folder: no password, and Remove takes it away again." + gpu));
      if (!st.zstd) box.append(hint("Ollama's download needs the zstd tool. Install it first" + (st.package_manager === "pacman" ? ": sudo pacman -S zstd" : " with your package manager") + ".", true));
      btns.append(recheck, button("Install with the system…", () => systemInstall(st)), button("Install", () => install(), true));
      return;
    }

    const where = st.local ? "installed by Cooper" : "installed";
    if (!up) {
      setStatus("Ollama is " + where + (st.version ? " (" + st.version + ")" : "") + " but not running");
      box.append(hint("Cooper starts it by itself when you chat with an Ollama model."));
      const gguf = el("button", "gh-link ai-ollama-import", "Import a .gguf file…");
      gguf.type = "button";
      gguf.addEventListener("click", importFile);
      box.append(gguf);
      btns.append(button("Start", async (b) => {
        b.disabled = true;
        b.textContent = "Starting…";
        if (!(await O().wake())) toast("Ollama did not start · see " + (st.log_path || "server.log in Cooper's ollama folder"), "err", 7000);
        repaint();
      }, true));
      if (st.local) btns.prepend(button("Remove", () => remove(st)));
      return;
    }

    const current = AI().modelOf("ollama");
    if (latest && (st.local || st.system) && newer(latest, st.version)) {
      if (st.local) {
        box.append(hint("Ollama " + latest + " is out (you have " + (versionOf(st.version) || []).join(".") + "). Updating keeps your models."));
        btns.append(button("Update to " + latest, () => install(latest), true));
      } else {
        box.append(hint("Ollama " + latest + " is out (you have " + (versionOf(st.version) || []).join(".") + "). Update it the way you installed it, for example: " + (st.package_manager === "pacman" ? "sudo pacman -Syu ollama" : "curl -fsSL https://ollama.com/install.sh | sh")));
      }
    }
    setStatus("Ollama is running · " + models.length + " model" + (models.length === 1 ? "" : "s") + (current ? " · using " + AI().shortModel("ollama", current) : ""), true);
    if (models.length) box.append(modelList(models, current, card));
    else box.append(hint("No models yet. Download one below; " + (window.app.aiLocal?.suggest?.(st.memory_mb).chat || "qwen3:8b") + " is a good start for this computer."));
    box.append(downloader(models, st));
    if (st.local) btns.append(button("Remove", () => remove(st)));
    if (st.managed) btns.append(button("Stop", async () => { await O().stop(); repaint(); }));
    if (models.length && AI().settings().provider !== "ollama") btns.append(button("Use", () => mounted.get(card)?.use?.("ollama"), true));
  }

  function mount(card, ctx) {
    mounted.set(card, ctx);
    paint(card);
  }

  window.app.aiOllama = { mount, repaint, busy: () => !!(job.install || job.pull), newer, latestVersion, pull };
})();
