

(function () {
  "use strict";

  window.ui = window.ui || {};

  const fsx = () => window.app.fsx;
  const ex  = () => window.app.explorer;
  const el  = (id) => document.getElementById(id);
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);

  function fuzzy(needle, hay) {
    const n = needle.toLowerCase();
    const h = hay.toLowerCase();
    if (!n) return { score: 0, hits: [] };

    const hits = [];
    let score = 0;
    let at = 0;
    let streak = 0;

    for (let i = 0; i < n.length; i++) {
      const found = h.indexOf(n[i], at);
      if (found < 0) return null;

      const prev = found > 0 ? h[found - 1] : "/";
      const boundary = /[\\/_\-. ]/.test(prev);

      streak = found === at && i > 0 ? streak + 1 : 0;
      score += 10 + streak * 6 + (boundary ? 8 : 0);

      hits.push(found);
      at = found + 1;
    }

    score -= hay.length * 0.35;
    const slash = Math.max(hay.lastIndexOf("/"), hay.lastIndexOf("\\"));
    if (hits[0] > slash) score += 25;
    const base = h.slice(slash + 1);
    if (base === n) score += 500;
    else if (base.startsWith(n + ".")) score += 300;
    else if (base.startsWith(n)) score += 100;

    return { score, hits };
  }

  function highlight(text, hits) {
    const frag = document.createDocumentFragment();
    const set = new Set(hits);
    let run = "";
    let runMatch = false;

    const flush = () => {
      if (!run) return;
      if (runMatch) {
        const b = document.createElement("b");
        b.textContent = run;
        frag.appendChild(b);
      } else {
        frag.appendChild(document.createTextNode(run));
      }
      run = "";
    };

    for (let i = 0; i < text.length; i++) {
      const isMatch = set.has(i);
      if (isMatch !== runMatch) { flush(); runMatch = isMatch; }
      run += text[i];
    }
    flush();
    return frag;
  }

  const QO = {
    modal: null, input: null, list: null,
    results: [], at: 0,
  };

  function qoRender() {
    QO.list.innerHTML = "";

    if (!QO.results.length) {
      const empty = document.createElement("div");
      empty.className = "quick-empty";
      empty.textContent = ex().root() ? "No matching file" : "Open a folder first (Ctrl+O)";
      QO.list.appendChild(empty);
      return;
    }

    QO.results.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = "quick-item" + (i === QO.at ? " is-active" : "");
      row.dataset.index = String(i);

      const icon = document.createElement("i");
      icon.className = "ic";
      icon.innerHTML = (window.Icons?.file ? window.Icons.file(r.item.name, 14) : window.Icons?.svg(window.Icons.forFile(r.item.name), 14)) || "";

      const text = document.createElement("div");
      text.className = "quick-text";

      const name = document.createElement("span");
      name.className = "quick-name";
      name.textContent = r.item.name;

      const path = document.createElement("span");
      path.className = "quick-path";
      path.appendChild(highlight(r.item.rel, r.hits));

      text.append(name, path);
      row.append(icon, text);
      QO.list.appendChild(row);
    });

    QO.list.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }

  function qoTarget(query) {
    const m = /^(.*?):(\d+)(?::(\d+))?\s*$/.exec(query);
    return m ? { name: m[1].trim(), line: Number(m[2]), col: Number(m[3] || 1) } : { name: query.trim(), line: 0, col: 1 };
  }

  function qoGoLine(line, col) {
    const ed = window.editor;
    if (!ed?.getModel?.() || !line) return;
    const at = Math.min(line, ed.getModel().getLineCount());
    ed.setPosition({ lineNumber: at, column: col });
    ed.revealLineInCenterIfOutsideViewport(at);
    ed.focus();
  }

  function qoSearch(query) {
    const index = ex().index();
    const q = qoTarget(query).name;

    if (!q) {
      const open = new Set(ex().openPaths());
      QO.results = index
        .slice()
        .sort((a, b) => (open.has(b.path) ? 1 : 0) - (open.has(a.path) ? 1 : 0))
        .slice(0, 40)
        .map((item) => ({ item, hits: [], score: 0 }));
    } else {
      const out = [];
      for (const item of index) {
        const m = fuzzy(q, item.rel);
        if (m) out.push({ item, hits: m.hits, score: m.score });
      }
      out.sort((a, b) => b.score - a.score);
      QO.results = out.slice(0, 40);
    }

    QO.at = 0;
    qoRender();
  }

  function qoOpen() {
    if (!ex().root()) { toast("Open a folder first (Ctrl+O)", "warn"); return; }

    QO.modal.style.display = "flex";
    QO.input.value = "";
    QO.input.focus();
    qoSearch("");
  }

  function qoClose() {
    QO.modal.style.display = "none";
    window.editor?.focus();
  }

  async function qoPick(i) {
    const target = qoTarget(QO.input.value);
    if (!target.name && target.line) {
      qoClose();
      qoGoLine(target.line, target.col);
      return;
    }
    const r = QO.results[i];
    if (!r) return;
    qoClose();
    await ex().open(r.item.path);
    qoGoLine(target.line, target.col);
  }

  window.app.fuzzy = fuzzy;
  window.app.highlight = highlight;
  window.ui.quickOpen = () => qoOpen();
  window.ui.toggleQuickOpen = () => (QO.modal?.style.display === "flex" ? qoClose() : qoOpen());

  function qoWire() {
    QO.modal = el("quick-open-modal");
    QO.input = el("quick-open-input");
    QO.list  = el("quick-open-list");
    if (!QO.modal || !QO.input || !QO.list) return;

    QO.input.placeholder = "Go to file…";
    QO.input.addEventListener("input", () => {
      if (QO.input.value.startsWith(">") && window.ui.commandPalette) {
        const rest = QO.input.value.slice(1);
        QO.modal.style.display = "none";
        QO.input.value = "";
        window.editor?.focus();
        window.ui.commandPalette(rest);
        return;
      }
      qoSearch(QO.input.value);
    });

    QO.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); qoClose(); }
      else if (e.key === "ArrowDown") {
        e.preventDefault();
        QO.at = Math.min(QO.results.length - 1, QO.at + 1); qoRender();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        QO.at = Math.max(0, QO.at - 1); qoRender();
      } else if (e.key === "Enter") {
        e.preventDefault(); qoPick(QO.at);
      }
    });

    QO.list.addEventListener("click", (e) => {
      const row = e.target.closest(".quick-item");
      if (row) qoPick(Number(row.dataset.index));
    });

    QO.modal.addEventListener("mousedown", (e) => {
      if (e.target === QO.modal) qoClose();
    });
  }

  const GS = {
    bar: null, input: null, results: null,
    token: 0, timer: null,
    opt: { case: false, word: false, regex: false },
    rows: [], at: -1,
    scope: null,
    filter: null,
  };

  const cache = new Map();
  const CACHE_BYTES = 32 * 1024 * 1024;
  let cacheBytes = 0;
  let cacheTimer = 0;

  function touchCache() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => { cache.clear(); cacheBytes = 0; }, 180000);
  }

  async function readCached(path) {
    touchCache();
    const hit = cache.get(path);
    if (hit !== undefined) return hit;

    return remember(path, await fsx().readText(path));
  }

  function remember(path, text) {
    touchCache();
    cacheBytes += text.length;
    cache.set(path, text);
    while (cacheBytes > CACHE_BYTES && cache.size > 1) {
      const oldest = cache.keys().next().value;
      cacheBytes -= (cache.get(oldest) || "").length;
      cache.delete(oldest);
    }
    return text;
  }

  async function readMany(paths, max) {
    const buf = await window.__TAURI__.core.invoke("read_many", { paths, max });
    const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(0, true);
    const out = [];
    let at = 4 + count * 4;
    for (let i = 0; i < count; i++) {
      const len = view.getInt32(4 + i * 4, true);
      if (len === -2) out.push({ skip: true });
      else if (len < 0) out.push({ fail: true });
      else { out.push({ text: fsx().decode(bytes.subarray(at, at + len)) }); at += len; }
    }
    return out;
  }

  window.app.searchCache = {
    drop(paths) {
      (paths || []).forEach((p) => {
        if (!cache.has(p)) return;
        cacheBytes -= (cache.get(p) || "").length;
        cache.delete(p);
      });
    },
    clear() { cache.clear(); cacheBytes = 0; },
  };

  function history(key) {
    const id = "cooper." + key + ".history";
    let list = [];
    try { list = JSON.parse(localStorage.getItem(id)) || []; } catch (_) {}
    let pos = -1;
    return {
      push(v) {
        v = String(v || "").trim();
        if (!v) return;
        list = [v, ...list.filter((x) => x !== v)].slice(0, 25);
        pos = -1;
        try { localStorage.setItem(id, JSON.stringify(list)); } catch (_) {}
      },
      step(dir) {
        if (!list.length) return null;
        pos = Math.max(-1, Math.min(list.length - 1, pos + dir));
        return pos < 0 ? "" : list[pos];
      },
    };
  }
  const gsHistory = history("gs");
  window.ui.searchHistory = history;

  const MAX_FILE = 2 * 1024 * 1024;
  const MAX_KEPT = 50000;
  const PAGE_ROWS = 400;

  function scanBar(done, total) {
    const bar = el("gs-progress");
    if (!bar) return;
    if (total <= 0 || done >= total) { bar.classList.remove("busy"); bar.style.width = "0%"; return; }
    bar.classList.add("busy");
    bar.style.width = Math.max(3, Math.round((done / total) * 100)) + "%";
  }

  function gsClear(message) {
    GS.results.innerHTML = "";
    GS.rows = [];
    GS.at = -1;
    if (!message) return;
    const note = document.createElement("div");
    note.className = "gs-note";
    note.textContent = message;
    GS.results.appendChild(note);
  }

  function replaceToggle(open) {
    const row = el("gs-replace-row");
    if (!row) return;
    const show = open ?? row.style.display === "none";
    row.style.display = show ? "" : "none";
    el("gs-replace-toggle")?.classList.toggle("is-on", show);
    if (show) el("gs-replace-input")?.focus();
    try { localStorage.setItem("cooper.gs.replaceOpen", show ? "1" : "0"); } catch (_) {}
  }

  function previewReplace(plan, total, query, into) {
    return new Promise((resolve) => {
      document.getElementById("replace-preview")?.remove();
      const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
      const wrap = make("div", "modal-overlay center");
      wrap.id = "replace-preview";
      const box = make("div", "modal-box rp-box");
      const head = make("div", "modal-header");
      head.append(make("span", null, total + " matches in " + plan.length + " files · “" + query + "” → “" + into + "”"));
      const body = make("div", "modal-body rp-body");
      const chosen = new Set(plan.map((p) => p.path));
      const ok = make("button", "modal-btn primary");
      ok.id = "replace-preview-ok";
      ok.type = "button";
      const paint = () => {
        const n = plan.filter((p) => chosen.has(p.path)).reduce((a, p) => a + p.count, 0);
        ok.textContent = n ? "Replace " + n : "Nothing selected";
        ok.disabled = !n;
      };
      for (const p of plan) {
        const file = make("div", "rp-file");
        const top = make("label", "rp-file-head");
        const box2 = make("input");
        box2.type = "checkbox";
        box2.checked = true;
        box2.dataset.path = p.path;
        box2.addEventListener("change", () => { if (box2.checked) chosen.add(p.path); else chosen.delete(p.path); file.classList.toggle("is-off", !box2.checked); paint(); });
        top.append(box2, make("span", "rp-name", p.rel), make("span", "rp-count", String(p.count)));
        file.append(top);
        for (const l of p.lines) {
          const row = make("div", "rp-line");
          row.append(make("span", "rp-n", String(l.n)), make("span", "rp-old", l.before.trim()), make("span", "rp-new", l.after.trim()));
          row.title = "Line " + l.n + " · click to open it";
          row.addEventListener("click", async () => { await window.app.openFile(p.path); window.editor?.revealLineInCenter(l.n); window.editor?.setPosition({ lineNumber: l.n, column: 1 }); });
          file.append(row);
        }
        if (p.count > p.lines.length) file.append(make("div", "rp-more", "and " + (p.count - p.lines.length) + " more on other lines"));
        body.append(file);
      }
      const foot = make("div", "modal-footer");
      const cancel = make("button", "modal-btn", "Cancel");
      cancel.id = "replace-preview-cancel";
      cancel.type = "button";
      const done = (v) => { wrap.remove(); document.removeEventListener("keydown", onKey, true); resolve(v); };
      const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); } };
      cancel.addEventListener("click", () => done(null));
      ok.addEventListener("click", () => done(new Set(chosen)));
      paint();
      foot.append(cancel, ok);
      box.append(head, body, foot);
      wrap.append(box);
      document.body.append(wrap);
      wrap.style.display = "flex";
      document.addEventListener("keydown", onKey, true);
      setTimeout(() => ok.focus(), 30);
    });
  }

  async function replaceAll() {
    const query = (el("gs-input")?.value || "").trim();
    const into = el("gs-replace-input")?.value ?? "";
    if (!query) { toast("Type what to search for first", "warn"); return; }

    const re = gsMatcher(query);
    if (!re) { toast("Invalid search pattern", "err"); return; }

    if (!ex().root()) { toast("Open a folder first (Ctrl+O)", "warn"); return; }

    const expand = (args) => {
      const whole = args[0];
      if (!GS.opt.regex) return into;
      const groups = args.slice(1).filter((a) => typeof a === "string" || a === undefined);
      return into.replace(/\$(\$|&|\d{1,2})/g, (m, g) => {
        if (g === "$") return "$";
        if (g === "&") return whole;
        const i = Number(g);
        return i >= 1 && i <= groups.length ? (groups[i - 1] ?? "") : m;
      });
    };

    const perLine = (text, lines) => {
      let count = 0;
      const parts = text.split(/(\r?\n)/);
      for (let i = 0; i < parts.length; i += 2) {
        re.lastIndex = 0;
        const before = parts[i];
        parts[i] = parts[i].replace(re, (...args) => {
          if (!args[0]) return args[0];
          count++;
          const tail = typeof args[args.length - 1] === "object" ? 3 : 2;
          return expand(args.slice(0, args.length - tail));
        });
        if (lines && parts[i] !== before && lines.length < 40) lines.push({ n: i / 2 + 1, before, after: parts[i] });
      }
      return { next: parts.join(""), count };
    };

    const filter = parseFilter(GS.filter?.value);
    const plan = [];
    let total = 0, scanned = 0;
    const index = ex().index();
    for (const item of index) {
      if (ex().isBinary(item.name) || !passesFilter(item, filter)) continue;
      try {
        const model = openModel(item.path);
        if (!model && !cache.has(item.path) && await fsx().sizeOf(item.path) > MAX_FILE) continue;
        const text = model ? model.getValue() : await readCached(item.path);
        const lines = [];
        const { next, count } = perLine(text, lines);
        if (count && next !== text) { plan.push({ path: item.path, rel: item.rel || item.path, count, lines }); total += count; }
      } catch (_) {}
      if (++scanned % 25 === 0) {
        scanBar(scanned, index.length);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    scanBar(1, 0);
    if (!plan.length) { toast("No matches to replace", "warn"); return; }

    const chosen = await previewReplace(plan, total, query, into);
    if (!chosen) return;

    let done = 0, touched = 0, failed = 0;
    for (const { path } of plan.filter((p) => chosen.has(p.path))) {
      try {
        const model = openModel(path);
        const text = model ? model.getValue() : await fsx().readText(path);
        const { next, count } = perLine(text);
        if (!count || next === text) continue;

        if (model) {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: next }], () => null);
        } else {
          await fsx().writeText(path, next);
        }
        window.app.searchCache?.drop([path]);
        done += count;
        touched++;
      } catch (err) {
        failed++;
        console.error("[Cooper] could not replace:", path, err);
      }
    }

    toast(
      done + " matches replaced · " + touched + " files" + (failed ? " · " + failed + " errors" : ""),
      failed ? "warn" : "ok",
      6000
    );
    if (done) gsRun((el("gs-input")?.value || "").trim());
  }

  window.app.gsReplaceAll = replaceAll;

  function openModel(path) {
    if (!window.monaco || !ex()?.openPaths?.().includes(path)) return null;
    return monaco.editor.getModel(monaco.Uri.file(path)) || null;
  }

  function gsMatcher(q) {
    const flags = "g" + (GS.opt.case ? "" : "i");
    let src = GS.opt.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (GS.opt.word) {
      try { return new RegExp(`(?<![\\w$])(?:${src})(?![\\w$])`, flags); }
      catch (_) { src = `\\b(?:${src})\\b`; }
    }
    try { return new RegExp(src, flags); } catch (_) { return null; }
  }

  function parseFilter(raw) {
    const parts = String(raw || "").split(/[,\s]+/).filter(Boolean);
    if (!parts.length) return null;

    const toRe = (g) => {
      let src = "";
      for (const ch of g) {
        if (ch === "*") src += "[^/\\\\]*";
        else if (ch === "?") src += ".";
        else src += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      }
      src = src.replace(/\[\^\/\\\\\]\*\[\^\/\\\\\]\*/g, ".*");
      return { re: new RegExp("^" + src + "$", "i"), full: g.includes("/") };
    };

    const f = { include: [], exclude: [] };
    for (const p of parts) {
      const neg = p.startsWith("!");
      const g = neg ? p.slice(1) : p;
      if (!g) continue;

      const bare = !/[*?/]/.test(g);
      const rule = bare
        ? { re: new RegExp(g.replace(/[.+^${}()|[\]\\]/g, "\\$&"), "i"), full: true }
        : toRe(g);

      (neg ? f.exclude : f.include).push(rule);
    }
    return f;
  }

  function passesFilter(item, f) {
    if (GS.scope && !item.path.startsWith(GS.scope)) return false;
    if (!f) return true;
    const test = (x) => (x.full ? x.re.test(item.rel.replace(/\\/g, "/")) : x.re.test(item.name));
    if (f.exclude.some(test)) return false;
    return !f.include.length || f.include.some(test);
  }

  const view = { groups: [], drawnGroup: 0, drawnRow: 0, budget: 0, box: null, sentinel: null, observer: null };

  function resetView() {
    view.groups = [];
    view.drawnGroup = 0;
    view.drawnRow = 0;
    view.budget = PAGE_ROWS;
    view.box = null;
    view.sentinel?.remove();
    view.sentinel = null;
  }

  function drawMore() {
    if (!view.box) {
      view.box = document.createElement("div");
      view.box.className = "gs-list";
      GS.results.prepend(view.box);
    }
    let drew = false;
    while (view.drawnGroup < view.groups.length && view.budget > 0) {
      const g = view.groups[view.drawnGroup];
      let box = view.box.lastElementChild;
      if (view.drawnRow === 0) {
        box = gsGroup({ item: g.item, found: [] , total: g.count });
        view.box.appendChild(box);
      }
      const take = Math.min(view.budget, g.found.length - view.drawnRow);
      for (let i = 0; i < take; i++) box.appendChild(gsRow(g.item, g.found[view.drawnRow + i]));
      view.drawnRow += take;
      view.budget -= take;
      drew = drew || take > 0;
      if (view.drawnRow >= g.found.length) { view.drawnGroup++; view.drawnRow = 0; }
    }
    if (drew) syncRows();

    const more = view.drawnGroup < view.groups.length;
    if (more && !view.sentinel) {
      view.sentinel = document.createElement("div");
      view.sentinel.className = "gs-note gs-more";
      view.sentinel.textContent = "Scroll for more…";
      view.sentinel.addEventListener("click", () => { view.budget += PAGE_ROWS; drawMore(); });
      view.observer = view.observer || new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) { view.budget += PAGE_ROWS; drawMore(); }
      }, { root: GS.results, rootMargin: "200px" });
      view.observer.observe(view.sentinel);
    }
    if (view.sentinel) {
      if (more) view.box.after(view.sentinel);
      else { view.observer?.unobserve(view.sentinel); view.sentinel.remove(); view.sentinel = null; }
    }
  }

  function syncRows() {
    const cur = GS.rows[GS.at];
    GS.rows = Array.from(GS.results.querySelectorAll(".gs-group:not(.is-collapsed) > .gs-item"));
    GS.at = cur ? GS.rows.indexOf(cur) : -1;
  }

  function setNote(text) {
    let note = GS.results.querySelector(".gs-note.gs-summary");
    if (!note) {
      note = document.createElement("div");
      note.className = "gs-note gs-summary";
      GS.results.appendChild(note);
    }
    note.textContent = text;
    GS.results.appendChild(note);
  }

  async function gsRun(query) {
    const q = query.trim();
    const token = ++GS.token;
    GS.rows = []; GS.at = -1;
    resetView();

    if (q.length < 2) { gsClear(q ? "Type at least 2 characters" : ""); return; }
    if (!ex().root()) { gsClear("Open a folder first (Ctrl+O)"); return; }
    if (!ex().index().length) { gsClear("File index is empty — refresh the tree"); return; }
    touchCache();

    const re = gsMatcher(q);
    GS.input.classList.toggle("is-bad", !re);
    if (!re) { gsClear("Invalid regular expression"); return; }

    gsClear("");
    setNote("Searching…");

    const filter = parseFilter(GS.filter?.value);
    const index = ex().index();
    let hits = 0, kept = 0, scanned = 0, skipped = 0, files = 0;
    const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
    const summary = (done) => {
      const parts = [plural(hits, "match", "matches") + " in " + plural(files, "file", "files")];
      if (hits > kept) parts.push("first " + kept.toLocaleString() + " listed");
      if (skipped) parts.push(plural(skipped, "file", "files") + " over " + (MAX_FILE / 1024 / 1024) + " MB skipped");
      if (!done) parts.push("searching " + scanned + "/" + index.length + "…");
      return parts.join(" · ");
    };

    const items = index.filter((item) => !ex().isBinary(item.name) && passesFilter(item, filter));
    const load = async (item) => {
      try {
        const model = openModel(item.path);
        if (model) return { text: model.getValue() };
        if (!cache.has(item.path) && await fsx().sizeOf(item.path) > MAX_FILE) return { skip: true };
        return { text: await readCached(item.path) };
      } catch (_) {
        return { fail: true };
      }
    };
    const BATCH = 64;
    const batches = new Map();
    const loadBatch = async (list) => {
      const got = new Map();
      const need = [];
      for (const item of list) {
        const model = openModel(item.path);
        if (model) got.set(item.path, { text: model.getValue() });
        else if (cache.has(item.path)) got.set(item.path, { text: cache.get(item.path) });
        else need.push(item);
      }
      if (!need.length) return got;
      try {
        const read = await readMany(need.map((x) => x.path), MAX_FILE);
        need.forEach((item, i) => {
          const r = read[i] || { fail: true };
          if (typeof r.text === "string") remember(item.path, r.text);
          got.set(item.path, r);
        });
      } catch (_) {
        await Promise.all(need.map(async (item) => got.set(item.path, await load(item))));
      }
      return got;
    };
    const batch = (b) => {
      if (b * BATCH >= items.length) return null;
      if (!batches.has(b)) batches.set(b, loadBatch(items.slice(b * BATCH, b * BATCH + BATCH)));
      return batches.get(b);
    };

    for (let n = 0; n < items.length; n++) {
      if (token !== GS.token) return;
      const b = Math.floor(n / BATCH);
      batch(b + 1);
      const item = items[n];
      const got = (await batch(b)).get(item.path) || { fail: true };
      if (n % BATCH === BATCH - 1) batches.delete(b);
      if (got.skip) { skipped++; continue; }
      if (got.fail) continue;
      const text = got.text;

      scanned++;
      const lines = text.split(/\r?\n/);
      const found = [];
      let count = 0;

      for (let i = 0; i < lines.length; i++) {
        re.lastIndex = 0;
        let mt;
        while ((mt = re.exec(lines[i]))) {
          if (mt[0].length === 0) { re.lastIndex++; continue; }
          count++;
          if (kept < MAX_KEPT) { found.push({ line: i + 1, text: lines[i], at: mt.index, len: mt[0].length }); kept++; }
          if (!re.global) break;
        }
      }

      if (count) {
        hits += count;
        files++;
        view.groups.push({ item, found, count });
      }

      if (scanned % 25 === 0) {
        if (token !== GS.token) return;
        scanBar(scanned, index.length);
        drawMore();
        setNote(summary(false));
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (token !== GS.token) return;
    scanBar(1, 0);

    if (!hits) {
      gsClear(`No match for “${q}” · ${scanned}/${index.length} files scanned` +
        (skipped ? " · " + plural(skipped, "file", "files") + " over " + (MAX_FILE / 1024 / 1024) + " MB skipped" : ""));
      return;
    }
    drawMore();
    setNote(summary(true));
  }

  function gsGroup({ item, found, total }) {
    const box = document.createElement("div");
    box.className = "gs-group";

    const head = document.createElement("div");
    head.className = "gs-file-head";
    const icon = document.createElement("i");
    icon.className = "ic";
    icon.innerHTML = (window.Icons?.file ? window.Icons.file(item.name, 13) : window.Icons?.svg(window.Icons.forFile(item.name), 13)) || "";
    const where = document.createElement("span");
    where.className = "gs-where";
    where.textContent = item.rel;
    const count = document.createElement("span");
    count.className = "gs-count";
    count.textContent = total ?? found.length;
    head.append(icon, where, count);
    box.appendChild(head);

    for (const hit of found) box.appendChild(gsRow(item, hit));
    return box;
  }

  function gsRow(item, hit) {
    const row = document.createElement("div");
    row.className = "gs-item";
    row.dataset.path = item.path;
    row.dataset.line = String(hit.line);
    row.title = item.rel + ":" + hit.line;

    const no = document.createElement("span");
    no.className = "gs-line";
    no.textContent = hit.line;

    const body = document.createElement("div");
    body.className = "gs-snippet";

    const from = Math.max(0, hit.at - 40);
    const clipped = hit.text.slice(from, from + 200);
    const rel = hit.at - from;

    body.append(document.createTextNode((from > 0 ? "…" : "") + clipped.slice(0, rel)));
    const mark = document.createElement("b");
    mark.textContent = clipped.slice(rel, rel + hit.len);
    body.appendChild(mark);
    body.append(document.createTextNode(clipped.slice(rel + hit.len)));

    row.append(no, body);
    return row;
  }

  function gsFocus(i) {
    if (!GS.rows.length) return;
    if (i >= GS.rows.length && view.drawnGroup < view.groups.length) { view.budget += PAGE_ROWS; drawMore(); }
    GS.rows[GS.at]?.classList.remove("is-active");
    GS.at = Math.max(0, Math.min(GS.rows.length - 1, i));
    GS.rows[GS.at].classList.add("is-active");
    GS.rows[GS.at].scrollIntoView({ block: "nearest" });
  }

  async function gsOpen(row) {
    if (!row) return;
    gsFocus(GS.rows.indexOf(row));

    await ex().open(row.dataset.path);
    const line = Number(row.dataset.line) || 1;

    if (window.ui.markMatches) window.ui.markMatches(GS.input.value, line, GS.opt);

    const ed = window.editor;
    if (ed) {
      ed.revealLineInCenter(line);
      ed.setPosition({ lineNumber: line, column: 1 });
      ed.focus();
    }

  }

  function gsWire() {
    GS.bar = el("global-search-bar");
    GS.input = el("gs-input");
    GS.results = el("gs-results");
    el("gs-replace-toggle")?.addEventListener("click", () => replaceToggle());
    el("gs-replace-all")?.addEventListener("click", () => replaceAll());
    el("gs-replace-clear")?.addEventListener("click", () => {
      const box = el("gs-replace-input");
      if (box) { box.value = ""; box.focus(); }
    });
    el("gs-replace-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); replaceAll(); }
      if (e.key === "Escape") { e.preventDefault(); replaceToggle(false); }
    });
    try { if (localStorage.getItem("cooper.gs.replaceOpen") === "1") replaceToggle(true); } catch (_) {}
    GS.filter = el("gs-filter");
    if (!GS.bar || !GS.input || !GS.results) return;

    const filterRow = GS.bar.querySelector(".gs-filter-row");
    const filterBtn = el("gs-filter-toggle");

    const syncFilterBtn = () => {
      const on = filterRow?.classList.contains("is-open");
      filterBtn?.classList.toggle("is-on", !!on || !!GS.filter?.value.trim() || !!GS.scope);
    };
    window.ui.refreshSearchFilter = syncFilterBtn;

    window.ui.openSearchFilter = (show) => {
      filterRow?.classList.toggle("is-open", show !== false);
      syncFilterBtn();
    };

    try {
      if (localStorage.getItem("cooper.gs.filterOpen") === "1") window.ui.openSearchFilter(true);
    } catch (_) {}

    filterBtn?.addEventListener("click", () => {
      const show = !filterRow.classList.contains("is-open");
      window.ui.openSearchFilter(show);
      try { localStorage.setItem("cooper.gs.filterOpen", show ? "1" : "0"); } catch (_) {}
      if (show) GS.filter?.focus(); else GS.input.focus();
    });

    GS.filter?.addEventListener("input", () => {
      syncFilterBtn();
      clearTimeout(GS.timer);
      GS.timer = setTimeout(() => gsRun(GS.input.value), 280);
    });

    el("gs-scope-clear")?.addEventListener("click", () => {
      setScope(null);
      gsRun(GS.input.value);
      GS.input.focus();
    });

    el("gs-clear")?.addEventListener("click", () => {
      GS.input.value = "";
      GS.token++;
      gsClear("");
      window.ui.clearMatches?.();
      GS.input.focus();
    });
    el("gs-close")?.addEventListener("click", () => window.ui.toggleGlobalSearch());

    GS.input.addEventListener("input", () => {
      clearTimeout(GS.timer);
      GS.timer = setTimeout(() => gsRun(GS.input.value), 280);
    });

    GS.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); window.ui.toggleGlobalSearch(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const dir = e.key === "ArrowDown" ? 1 : -1;

        if (GS.rows.length && !e.altKey) { gsFocus(GS.at + dir); return; }
        const v = gsHistory.step(dir === 1 ? -1 : 1);
        if (v !== null) { GS.input.value = v; gsRun(v); }
      }
      else if (e.key === "Enter") {
        e.preventDefault();
        gsHistory.push(GS.input.value);
        if (GS.rows.length) gsOpen(GS.rows[GS.at < 0 ? 0 : GS.at]);
        else { clearTimeout(GS.timer); gsRun(GS.input.value); }
      }
    });

    GS.results.addEventListener("click", (e) => {
      const head = e.target.closest(".gs-file-head");
      if (head) { head.parentElement.classList.toggle("is-collapsed"); syncRows(); return; }
      const row = e.target.closest(".gs-item");
      if (row) gsOpen(row);
    });

    [["gs-case", "case"], ["gs-word", "word"], ["gs-regex", "regex"]].forEach(([id, key]) => {
      const b = el(id);
      if (!b) return;
      try { GS.opt[key] = localStorage.getItem("cooper.gs." + key) === "1"; } catch (_) {}
      b.classList.toggle("is-on", GS.opt[key]);
      b.addEventListener("click", () => {
        GS.opt[key] = !GS.opt[key];
        b.classList.toggle("is-on", GS.opt[key]);
        try { localStorage.setItem("cooper.gs." + key, GS.opt[key] ? "1" : "0"); } catch (_) {}
        gsRun(GS.input.value);
        GS.input.focus();
      });
    });
  }

  function setScope(dir) {
    const sep = dir && dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
    GS.scope = dir ? dir.replace(/[\\/]+$/, "") + sep : null;

    const chip = el("gs-scope");
    const name = el("gs-scope-name");
    if (!chip || !name) return;
    chip.style.display = dir ? "" : "none";
    if (dir) {
      name.textContent = fsx().baseName(dir);
      window.ui.openSearchFilter?.(true);
    }
  }

  function wire() {
    qoWire();
    gsWire();

    const toggle = window.ui.toggleGlobalSearch;
    if (typeof toggle === "function" && !toggle.__marks) {
      const wrapped = function () {
        const out = toggle.apply(this, arguments);
        if (GS.bar && GS.bar.style.display === "none") window.ui.clearMatches?.();
        return out;
      };
      wrapped.__marks = true;
      window.ui.toggleGlobalSearch = wrapped;
    }

    window.app.searchBuild = "search-v5";
  window.ui.quickOpen = qoOpen;

    document.addEventListener("cooper:folder-changed", () => {
      const hadScope = !!GS.scope;
      if (hadScope) setScope(null);
      if (GS.filter && GS.filter.value) { GS.filter.value = ""; GS.filter.dispatchEvent(new Event("input", { bubbles: true })); }
      let keepOpen = false;
      try { keepOpen = localStorage.getItem("cooper.gs.filterOpen") === "1"; } catch (_) {}
      if (hadScope && !keepOpen) window.ui.openSearchFilter?.(false);
      window.ui.refreshSearchFilter?.();
    });

    window.ui.searchInFolder = function (dir) {
      if (!dir) return;
      setScope(dir);
      if (GS.bar.style.display === "none") window.ui.toggleGlobalSearch();
      GS.input.focus();
      GS.input.select();
      if (GS.input.value.trim()) gsRun(GS.input.value);
    };
    window.ui.searchText = (q) => {
      if (!GS.bar) return;
      if (GS.bar.style.display === "none") window.ui.toggleGlobalSearch();
      GS.input.value = q || "";
      GS.input.focus();
      gsRun(GS.input.value);
    };
    window.ui.searchProject = (q) => {
      if (GS.input) { GS.input.value = q || ""; gsRun(GS.input.value); }
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
