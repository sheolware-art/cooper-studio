(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const K = () => window.app.aiKit;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // Where the vectors come from: Ollama on this computer (the default), or the embeddings API of an AI
  // service you connected (your code is then sent to that service to be indexed, so it starts only when
  // you ask for it, project by project).
  const MODEL = "nomic-embed-text";
  const CLOUD = {
    openai: { kind: "openai", model: "text-embedding-3-small", label: "OpenAI" },
    gemini: { kind: "gemini", model: "gemini-embedding-001", label: "Gemini" },
    mistral: { kind: "openai", model: "mistral-embed", label: "Mistral" },
  };
  const cfg = () => window.app.config || {};
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const CHUNK = 40;
  const MAX_FILE = 300000;
  const MAX_CHUNKS = 6000;
  const BATCH = 24;
  const CLOUD_BATCH = 64;

  // "auto" (the default): Ollama when its search model is installed, otherwise the built-in model.
  function engine() {
    const id = String(cfg().codeSearchEngine || "auto");
    const c = CLOUD[id];
    if (!c) {
      if (id === "ollama" || (id === "auto" && S.ollamaReady)) return { id: "ollama", model: MODEL, key: "ollama:" + MODEL, label: "Ollama on this computer", cloud: false };
      const name = window.app.staticEmbed?.NAME || "potion-base-8M";
      return { id: "builtin", choice: id, model: name, key: "builtin:" + name, label: "the built-in model", cloud: false, builtin: true };
    }
    const model = String(cfg().codeSearchModel || "").trim() || c.model;
    return { id, kind: c.kind, model, key: id + ":" + model, label: c.label, cloud: true };
  }

  async function cloudChoices() {
    const list = await AI().providers().catch(() => []);
    return Object.keys(CLOUD).filter((id) => list.some((p) => p.id === id && p.has_key));
  }

  function apiError(r) {
    let msg = "";
    try { const j = JSON.parse(r.body || "{}"); msg = j.error?.message || j.message || ""; } catch (_) {}
    return new Error((engine().label) + " embeddings failed (" + r.status + ")" + (msg ? ": " + msg : ""));
  }
  const TEXT = /\.(js|mjs|cjs|jsx|ts|tsx|py|pyw|rs|go|c|h|cc|cpp|cxx|hpp|hxx|cs|java|kt|kts|swift|rb|php|lua|zig|sh|bash|zsh|fish|ps1|sql|html|htm|css|scss|less|vue|svelte|json|jsonc|yaml|yml|toml|ini|cfg|md|mdx|txt|xml|gradle|cmake|proto|graphql|dart|scala|ex|exs|erl|hs|ml|r|jl|tf)$/i;
  const NAMED = /^(Makefile|Dockerfile|CMakeLists\.txt|Rakefile|Gemfile|Justfile)$/;
  const SKIP = /(^|[\\/])(\.env[^\\/]*|.*secret.*|.*\.(pem|key|p12|pfx)|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|.*\.min\.(js|css))$/i;

  const S = { root: null, files: new Map(), building: null, done: 0, total: 0, error: null, model: null, stop: false };
  const cards = new Set();
  let job = null;

  function db() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("cooper-codesearch", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("roots");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function load(root) {
    try {
      const d = await db();
      return await new Promise((resolve) => {
        const r = d.transaction("roots").objectStore("roots").get(root);
        r.onsuccess = () => resolve(r.result || null);
        r.onerror = () => resolve(null);
      });
    } catch (_) { return null; }
  }

  async function save(root) {
    try {
      const d = await db();
      const files = {};
      for (const [p, f] of S.files) files[p] = f;
      await new Promise((resolve) => {
        const tx = d.transaction("roots", "readwrite");
        tx.objectStore("roots").put({ model: engine().key, files }, root);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      });
    } catch (_) {}
  }

  async function forget(root) {
    try {
      const d = await db();
      d.transaction("roots", "readwrite").objectStore("roots").delete(root);
    } catch (_) {}
  }

  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36) + ":" + text.length;
  }

  function unit(v) {
    let n = 0;
    for (const x of v) n += x * x;
    n = Math.sqrt(n) || 1;
    return Float32Array.from(v, (x) => x / n);
  }

  function chunks(text) {
    const lines = text.replace(/\r?\n$/, "").split("\n");
    const out = [];
    for (let i = 0; i < lines.length; i += CHUNK) {
      const part = lines.slice(i, i + CHUNK).join("\n");
      if (part.trim()) out.push({ start: i + 1, end: Math.min(lines.length, i + CHUNK), text: part });
    }
    return out;
  }

  async function hasModel() {
    try {
      const list = await AI().ollamaModels();
      return list.some((m) => m.name === MODEL || m.name.startsWith(MODEL + ":"));
    } catch (_) { return false; }
  }

  async function ollamaState() {
    const st = await AI().ollama.status().catch(() => null);
    const up = await AI().ollama.up().catch(() => false);
    return { installed: !!(st?.local || st?.system) || up, up };
  }

  function wanted(path) {
    const name = fsx().baseName(path);
    return (TEXT.test(name) || NAMED.test(name)) && !SKIP.test(path);
  }

  async function waitIndex(root) {
    const mine = () => (ex()?.index?.() || []).filter((f) => f.path.startsWith(root));
    for (let i = 0; i < 100; i++) {
      if (ex()?.root?.() !== root) return null;
      const list = mine();
      if (list.length) return list;
      await new Promise((r) => setTimeout(r, 200));
    }
    return mine();
  }

  async function embed(texts, purpose = "document") {
    const e = engine();
    if (e.builtin) return window.app.staticEmbed.embed(texts);
    if (!e.cloud) return (await AI().ollama.embed(MODEL, texts.map((t) => (purpose === "query" ? "search_query: " : "search_document: ") + t))).map(unit);
    if (e.kind === "gemini") {
      const body = { requests: texts.map((t) => ({ model: "models/" + e.model, content: { parts: [{ text: t }] }, taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" })) };
      const r = await invoke("ai_post", { provider: e.id, base: null, path: "/v1beta/models/" + e.model + ":batchEmbedContents", body: JSON.stringify(body) });
      if (r.status !== 200) throw apiError(r);
      return (JSON.parse(r.body).embeddings || []).map((x) => unit(x.values || []));
    }
    const r = await invoke("ai_post", { provider: e.id, base: null, path: "/embeddings", body: JSON.stringify({ model: e.model, input: texts }) });
    if (r.status !== 200) throw apiError(r);
    return (JSON.parse(r.body).data || []).sort((a, b) => a.index - b.index).map((x) => unit(x.embedding || []));
  }

  const batchSize = () => (engine().cloud || engine().builtin ? CLOUD_BATCH : BATCH);

  // The built-in model is downloaded once (about 30 MB); after that search works offline.
  async function getBuiltin(quiet) {
    if (S.builtinJob) return S.builtinJob.promise;
    let stopped = false;
    const bar = K().progress(() => { stopped = true; window.app.staticEmbed.cancel(); });
    const job = { bar, promise: null };
    S.builtinJob = job;
    job.promise = (async () => {
      if (quiet) toast("Code search is getting its small model (" + window.app.staticEmbed.SIZE + ", once); then it works without internet", "info", 4500);
      try { await window.app.staticEmbed.get(bar.follow("the code search model")); return true; }
      catch (err) { if (!stopped) toast("Could not get the code search model: " + errText(err), "warn", 6000); return false; }
      finally { S.builtinJob = null; paint(); }
    })();
    paint();
    return job.promise;
  }

  async function build(root) {
    if (S.building) return S.building;
    S.stop = false;
    S.building = (async () => {
      S.error = null;
      S.root = root;
      const saved = await load(root);
      S.files = new Map(saved?.model === engine().key ? Object.entries(saved.files || {}) : []);
      const list = ((await waitIndex(root)) || []).map((f) => f.path).filter(wanted);
      const keep = new Set(list);
      for (const p of [...S.files.keys()]) if (!keep.has(p)) S.files.delete(p);
      const todo = [];
      let count = 0;
      for (const p of list) {
        if (S.stop || ex()?.root?.() !== root) return;
        let text;
        try { text = await fsx().readText(p); } catch (_) { continue; }
        if (!text || text.length > MAX_FILE || text.includes("\u0000")) { S.files.delete(p); continue; }
        const h = hash(text);
        const old = S.files.get(p);
        const parts = chunks(text);
        count += parts.length;
        if (count > MAX_CHUNKS) break;
        if (old?.hash === h) continue;
        todo.push({ path: p, hash: h, parts });
      }
      S.total = todo.reduce((n, f) => n + f.parts.length, 0);
      S.done = 0;
      paint();
      const rel = (p) => p.slice(root.length).replace(/^[\\/]+/, "");
      let since = 0;
      for (const f of todo) {
        const vecs = [];
        for (let i = 0; i < f.parts.length; i += batchSize()) {
          if (S.stop || ex()?.root?.() !== root) return;
          const batch = f.parts.slice(i, i + batchSize());
          vecs.push(...(await embed(batch.map((c) => rel(f.path) + "\n" + c.text))));
          S.done += batch.length;
          paint();
        }
        S.files.set(f.path, { hash: f.hash, chunks: f.parts.map((c, i) => ({ start: c.start, end: c.end, head: c.text.split("\n").find((l) => l.trim())?.trim().slice(0, 160) || "", vec: vecs[i] })) });
        if (++since >= 40) { since = 0; await save(root); }
      }
      await save(root);
    })().catch((e) => {
      S.error = errText(e);
    }).finally(() => {
      S.building = null;
      paint();
    });
    return S.building;
  }

  async function refreshFile(path) {
    if (!S.root || !path.startsWith(S.root) || !wanted(path) || S.building || !S.files.size) return;
    let text;
    try { text = await fsx().readText(path); } catch (_) { return; }
    if (!text || text.length > MAX_FILE) return;
    const h = hash(text);
    if (S.files.get(path)?.hash === h) return;
    const parts = chunks(text);
    const rel = path.slice(S.root.length).replace(/^[\\/]+/, "");
    try {
      const vecs = [];
      for (let i = 0; i < parts.length; i += batchSize()) vecs.push(...(await embed(parts.slice(i, i + batchSize()).map((c) => rel + "\n" + c.text))));
      S.files.set(path, { hash: h, chunks: parts.map((c, i) => ({ start: c.start, end: c.end, head: c.text.split("\n").find((l) => l.trim())?.trim().slice(0, 160) || "", vec: vecs[i] })) });
      save(S.root);
    } catch (_) {}
  }

  function ready() {
    return !!S.root && S.root === ex()?.root?.() && S.files.size > 0;
  }

  async function search(query, limit) {
    if (!ready()) return null;
    const [q] = await embed([query], "query");
    const scored = [];
    for (const [path, f] of S.files) {
      for (const c of f.chunks) {
        let s = 0;
        for (let i = 0; i < q.length; i++) s += q[i] * c.vec[i];
        scored.push({ path, score: s, start: c.start, end: c.end, head: c.head });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const floor = Math.max(0.05, (scored[0]?.score || 0) * 0.6);
    const byFile = new Map();
    for (const h of scored) {
      if (h.score < floor) break;
      if (!byFile.has(h.path)) byFile.set(h.path, { path: h.path, score: h.score, parts: [] });
      const f = byFile.get(h.path);
      if (f.parts.length < 2) f.parts.push(h);
      if (byFile.size >= (limit || 10) && f.parts.length >= 2) break;
    }
    return [...byFile.values()].slice(0, limit || 10);
  }

  function status() {
    const e = engine();
    return { ready: ready(), building: !!S.building, done: S.done, total: S.total, files: S.files.size, error: S.error, root: S.root, engine: e.id, model: e.model };
  }

  async function install() {
    if (job) return;
    const handle = { id: null, stopped: false };
    const bar = K().progress(() => { handle.stopped = true; AI().cancel(handle.id); });
    job = bar;
    paint();
    const layers = new Map();
    try {
      await AI().ollama.pull(MODEL, {
        handle,
        onProgress: (p) => {
          if (p.digest && p.total) layers.set(p.digest, { total: p.total, done: p.completed || 0 });
          const total = [...layers.values()].reduce((n, l) => n + l.total, 0);
          const done = [...layers.values()].reduce((n, l) => n + l.done, 0);
          if (/^pulling/.test(p.status || "") && total) bar.set((done / total) * 100, "Downloading " + MODEL + " · " + K().size(done) + " of " + K().size(total));
        },
      });
      job = null;
      S.model = true;
      S.ollamaReady = true;
      toast("Code search is ready · the assistant now finds code by meaning", "info", 4000);
      const root = ex()?.root?.();
      if (root) build(root);
    } catch (e) {
      job = null;
      if (!handle.stopped) toast(errText(e), "err", 8000);
    }
    paint();
  }

  async function installBoth() {
    if (job) return;
    if (!(await window.ui.confirm("Download Ollama (about 1.5 GB) and the code search model (about 280 MB)? Both stay on this computer, and no password is needed.", "Install"))) return;
    let stopped = false;
    const bar = K().progress(() => { stopped = true; AI().ollama.cancelInstall?.().catch?.(() => {}); });
    job = bar;
    paint();
    try {
      await AI().ollama.install(bar.follow("Ollama", "Looking for the latest Ollama…"));
      bar.set(null, "Starting Ollama…");
      if (!(await AI().ollama.wake())) throw new Error("Ollama was installed but did not start");
      window.app.aiOllama?.repaint?.();
    } catch (e) {
      job = null;
      if (!stopped && !/cancel/i.test(errText(e))) toast(errText(e), "err", 8000);
      paint();
      return;
    }
    job = null;
    await install();
  }

  async function remove() {
    if (!(await window.ui.confirm("Remove the code search model and its saved index?", "Remove"))) return;
    S.stop = true;
    try { await AI().ollama.deleteModel(MODEL); } catch (e) { toast(errText(e), "err"); }
    S.ollamaReady = false;
    if (S.root) await forget(S.root);
    S.files = new Map();
    S.model = false;
    paint();
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  function engineSelect(clouds) {
    const row = el("label", "ai-ollama-hint cs-engine");
    row.append(document.createTextNode("Search with "));
    const sel = el("select", "cs-engine-select");
    const add = (value, text) => { const o = el("option", null, text); o.value = value; sel.append(o); };
    add("auto", "Automatic: Ollama if its model is installed, otherwise the built-in model");
    add("builtin", "The built-in model on this computer (30 MB, no Ollama)");
    add("ollama", "Ollama on this computer");
    for (const id of clouds) add(id, CLOUD[id].label + " embeddings (sends your code to " + CLOUD[id].label + ")");
    sel.value = String(cfg().codeSearchEngine || "auto");
    sel.addEventListener("change", (e) => {
      e.stopPropagation();
      S.stop = true;
      S.files = new Map();
      window.app.updateConfig?.("codeSearchEngine", sel.value);
      setTimeout(() => { S.stop = false; paint(); auto(); }, 50);
    });
    sel.addEventListener("click", (e) => e.stopPropagation());
    row.append(sel);
    return row;
  }

  async function paintCloud(card, e, clouds) {
    const { box, btns, setStatus, clear } = K().cardParts(card);
    clear();
    box.append(engineSelect(clouds));
    if (!clouds.includes(e.id)) {
      setStatus("Not connected");
      box.append(el("div", "ai-ollama-hint", "Connect " + e.label + " in the AI panel (Models) to search with its embeddings."));
      return;
    }
    const root = ex()?.root?.();
    if (S.building) setStatus("Reading the project · " + S.done + " of " + (S.total || "…") + " parts", true);
    else if (S.error) setStatus("Index failed · " + S.error);
    else if (ready()) setStatus("Ready · " + S.files.size + " files indexed with " + e.model, true);
    else setStatus(root ? "This project is not indexed yet" : "Open a folder to index it");
    if (!ready() && !S.building) box.append(el("div", "ai-ollama-hint", "Indexing sends the project's text files to " + e.label + " (" + e.model + ") once; after that only changed files are sent again. It costs very little, usually a few cents even for a large project."));
    if (root && !S.building) btns.append(button(ready() ? "Rebuild index" : "Index this project", async () => { if (ready() && S.root) await forget(S.root); S.files = new Map(); build(root); }, !ready()));
    if (ready() && !S.building) btns.append(button("Remove index", async () => { if (S.root) await forget(S.root); S.files = new Map(); paint(); }));
  }

  async function paintBuiltin(card, e, st, clouds) {
    const { box, btns, setStatus, clear } = K().cardParts(card);
    clear();
    box.append(engineSelect(clouds));
    if (S.builtinJob) { setStatus("Getting the model…"); box.append(S.builtinJob.bar.el); return; }
    if (!st.ready) {
      setStatus("Not downloaded");
      box.append(el("div", "ai-ollama-hint", "The built-in model (" + e.model + ", about " + window.app.staticEmbed.SIZE + ") is downloaded once into Cooper's own folder. Then code search works on this computer, without Ollama, an account or internet."));
      btns.append(button("Download", async () => { if (await getBuiltin(false)) auto(); }, true));
      return;
    }
    if (S.building) setStatus("Reading the project · " + S.done + " of " + (S.total || "…") + " parts", true);
    else if (S.error) setStatus("Index failed · " + S.error);
    else if (ready()) setStatus("Ready · " + S.files.size + " files indexed with the built-in model", true);
    else setStatus(ex()?.root?.() ? "Ready · indexing starts when you open the folder" : "Ready · open a folder to index it", true);
    if (ex()?.root?.() && !S.building) btns.append(button("Rebuild index", async () => { if (S.root) await forget(S.root); S.files = new Map(); build(ex().root()); }));
    btns.append(button("Remove", async () => {
      if (!(await window.ui.confirm("Remove the built-in code search model and the saved index?", "Remove"))) return;
      S.stop = true;
      if (S.root) await forget(S.root);
      S.files = new Map();
      await window.app.staticEmbed.remove().catch((err) => toast(errText(err), "err"));
      paint();
    }));
  }

  async function paintCard(card) {
    const e = engine();
    const clouds = await cloudChoices();
    if (!card.isConnected) return;
    if (e.cloud) { S.model = clouds.includes(e.id); await paintCloud(card, e, clouds); return; }
    if (e.builtin) {
      const st = await window.app.staticEmbed?.status().catch(() => null);
      if (!card.isConnected) return;
      if (st && (st.ready || st.busy || S.builtinJob || e.choice === "builtin")) { await paintBuiltin(card, e, st, clouds); return; }
    }
    const o = await ollamaState();
    const model = o.installed ? await hasModel() : false;
    S.model = model;
    S.ollamaReady = !!(o.up && model);
    if (!card.isConnected) return;
    const { box, btns, setStatus, clear } = K().cardParts(card);
    clear();
    box.append(engineSelect(clouds));
    if (job) { setStatus("Downloading…"); box.append(job.el); return; }
    if (!o.installed) {
      setStatus("Needs Ollama");
      box.append(el("div", "ai-ollama-hint", "The search model runs inside Ollama. Install both downloads Ollama (about 1.5 GB) into Cooper's own folder, then the model (about 280 MB)."));
      btns.append(button("Install both", installBoth, true));
      btns.append(button("Use the built-in model (" + (window.app.staticEmbed?.SIZE || "30 MB") + ")", async () => { if (await getBuiltin(false)) auto(); }));
      return;
    }
    if (!model) {
      setStatus("Not installed");
      box.append(el("div", "ai-ollama-hint", "Downloads " + MODEL + " (about 280 MB) into Ollama. Your code is read on this computer only."));
      btns.append(button("Install", install, true));
      btns.append(button("Use the built-in model (" + (window.app.staticEmbed?.SIZE || "30 MB") + ")", async () => { if (await getBuiltin(false)) auto(); }));
      return;
    }
    if (S.building) {
      setStatus("Reading the project · " + S.done + " of " + (S.total || "…") + " parts", true);
    } else if (S.error) {
      setStatus("Index failed · " + S.error);
    } else if (ready()) {
      setStatus("Ready · " + S.files.size + " files indexed", true);
    } else {
      setStatus(ex()?.root?.() ? "Ready · open the folder again to index it" : "Ready · open a folder to index it", true);
    }
    if (ex()?.root?.() && !S.building) btns.append(button("Rebuild index", async () => { if (S.root) await forget(S.root); S.files = new Map(); build(ex().root()); }));
    btns.append(button("Remove", remove));
  }

  let painting = 0;
  function paint() {
    const now = Date.now();
    if (now - painting < 250 && S.building) return;
    painting = now;
    for (const c of cards) c.isConnected ? paintCard(c) : cards.delete(c);
  }

  function mount(card) {
    cards.add(card);
    paintCard(card);
  }

  async function auto() {
    const root = ex()?.root?.();
    if (!root) return;
    if (S.building) await S.building;
    S.ollamaReady = !!((await ollamaState()).up && (await hasModel()));
    const e = engine();
    if (e.builtin) {
      const st = await window.app.staticEmbed?.status().catch(() => null);
      if (!st) return;
      if (!st.ready) {
        if (cfg().codeSearchAutoDownload === false || st.busy) return;
        if (!(await getBuiltin(true))) return;
      }
      if (ex()?.root?.() === root) build(root);
      return;
    }
    if (e.cloud) {
      // Only projects you indexed with this service before are kept up to date by themselves.
      const saved = await load(root);
      if (saved?.model === e.key && (await cloudChoices()).includes(e.id) && ex()?.root?.() === root) build(root);
      return;
    }
    S.model = S.ollamaReady;
    if (S.model && ex()?.root?.() === root) build(root);
  }

  document.addEventListener("cooper:folder-changed", (e) => {
    S.stop = true;
    S.files = new Map();
    S.root = null;
    if (e.detail?.root) setTimeout(() => { S.stop = false; auto(); }, 500);
  });
  document.addEventListener("cooper:disk-changed", (e) => {
    for (const p of e.detail?.paths || []) refreshFile(p);
  });
  setTimeout(auto, 4000);

  window.app.codeSearch = { mount, search, status, build: () => build(ex()?.root?.()), ready, MODEL, engine, repaint: paint };
})();
