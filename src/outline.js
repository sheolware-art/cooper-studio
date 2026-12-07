(function () {
  "use strict";

  window.app = window.app || {};

  const KEY = "cooper.outline.open";
  const BADGE = { 2: "M", 3: "N", 4: "P", 5: "C", 6: "m", 7: "p", 8: "f", 9: "c", 10: "E", 11: "I", 12: "ƒ", 13: "v", 14: "K", 15: "s", 16: "#", 17: "b", 18: "a", 19: "o", 20: "k", 22: "e", 23: "S", 24: "ev", 25: "op", 26: "T" };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const icon = (name, size) => window.Icons?.svg?.(name, size) || "";

  const S = { box: null, list: null, tree: [], model: null, version: -1, closed: new Set(), rows: [], timer: 0, cursorTimer: 0, seq: 0, query: "", filter: null };
  const SORTS = { position: "By position", name: "By name", kind: "By kind" };
  const sortMode = () => { try { const v = localStorage.getItem("cooper.outline.sort"); return SORTS[v] ? v : "position"; } catch (_) { return "position"; } };

  function shaped(nodes) {
    const mode = sortMode();
    const q = S.query.trim().toLowerCase();
    const cmp = mode === "name" ? (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true })
      : mode === "kind" ? (a, b) => (a.kind || 0) - (b.kind || 0) || a.name.localeCompare(b.name)
      : (a, b) => a.range.start.line - b.range.start.line;
    const go = (list) => {
      const out = [];
      for (const n of list) {
        const kids = go(n.children || []);
        const hit = !q || n.name.toLowerCase().includes(q);
        if (hit || kids.length) out.push({ ...n, children: kids, hit: q && hit });
      }
      return out.sort(cmp);
    };
    return go(nodes);
  }

  const isOpen = () => {
    try { return localStorage.getItem(KEY) !== "0"; } catch (_) { return true; }
  };
  const visible = () => {
    const left = document.getElementById("left-panel");
    return !!S.box && isOpen() && !!left?.classList.contains("open") && (left.dataset.view || "explorer") === "explorer";
  };
  const fileModel = () => {
    const m = window.editor?.getModel?.();
    return m && m.uri.scheme === "file" ? m : null;
  };

  function fromMonaco(list) {
    const conv = (r) => ({ start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 } });
    const map = (n) => ({ name: n.name, detail: n.detail || "", kind: (n.kind ?? 12) + 1, range: conv(n.range), selectionRange: conv(n.selectionRange || n.range), children: (n.children || []).map(map) });
    return (list || []).map(map);
  }

  function markdown(model) {
    const out = [];
    const stack = [];
    let fence = false;
    const lines = model.getLinesContent();
    lines.forEach((text, i) => {
      if (/^\s*(```|~~~)/.test(text)) { fence = !fence; return; }
      if (fence) return;
      const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text);
      if (!h) return;
      const level = h[1].length;
      const node = { name: h[2], detail: "", kind: 15, level, range: { start: { line: i, character: 0 }, end: { line: i, character: text.length } }, children: [] };
      node.selectionRange = node.range;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      (stack.length ? stack[stack.length - 1].children : out).push(node);
      stack.push(node);
    });
    const close = (nodes, endLine) => {
      nodes.forEach((n, k) => {
        const next = k + 1 < nodes.length ? nodes[k + 1].range.start.line - 1 : endLine;
        n.range = { start: n.range.start, end: { line: Math.max(n.range.start.line, next), character: 0 } };
        close(n.children, n.range.end.line);
      });
    };
    close(out, lines.length - 1);
    return out;
  }

  async function symbolsOf(model) {
    const lang = model.getLanguageId();
    if (lang === "markdown" || lang === "mdx") return markdown(model);
    const lsp = window.app.lsp;
    const client = lsp?.clients?.().find((c) => c.state === "ready" && model.uri.fsPath.startsWith(c.root || ""));
    if (client && lsp.symbols) {
      try {
        const t = await Promise.race([lsp.symbols(model), new Promise((r) => setTimeout(() => r(null), 4000))]);
        if (Array.isArray(t)) return t;
      } catch (_) {}
    }
    const svc = window.editor?._commandService;
    if (svc) {
      try {
        const r = await svc.executeCommand("_executeDocumentSymbolProvider", model.uri);
        if (Array.isArray(r)) return fromMonaco(r);
      } catch (_) {}
    }
    return null;
  }

  function keyOf(n, path) {
    return path + "/" + n.name + ":" + n.kind;
  }

  function render() {
    if (!S.list) return;
    S.list.replaceChildren();
    S.rows = [];
    S.here = null;
    const model = S.model;
    if (!model) { S.list.append(el("div", "outline-empty", "Open a file to see its outline")); return; }
    const lang = model.getLanguageId();
    if ((S.tree == null || !S.tree.length) && window.app.lsp?.asleep?.(lang)) {
      if (S.asked) { window.app.lsp.wake(lang); S.wokeAt = Date.now(); S.version = null; later(50); return; }
      const wake = el("button", "outline-wake", "Show the symbols of this file");
      wake.type = "button";
      wake.addEventListener("click", () => { S.asked = true; S.wokeAt = Date.now(); window.app.lsp.wake(lang); S.version = null; later(50); });
      S.list.append(wake);
      return;
    }
    if ((S.tree == null || !S.tree.length) && Date.now() - (S.wokeAt || 0) < 5000) { S.list.append(el("div", "outline-empty", "Reading the symbols…")); S.version = null; later(250); return; }
    if (S.tree == null) { S.list.append(el("div", "outline-empty", "No outline for " + lang + " files · install its language server in Add-ons")); return; }
    if (!S.tree.length) { S.list.append(el("div", "outline-empty", "No symbols in this file")); return; }
    const nodes = shaped(S.tree);
    if (!nodes.length) { S.list.append(el("div", "outline-empty", "No symbol matches “" + S.query.trim() + "”")); return; }
    const filtering = !!S.query.trim();
    const walk = (nodes, depth, path) => {
      for (const n of nodes) {
        const key = keyOf(n, path);
        const kids = n.children || [];
        const shut = !filtering && S.closed.has(key);
        S.rows.push({ n, key, kids, shut, depth, row: null, text: (BADGE[n.kind] || "•") + n.name + (n.detail || "") });
        if (kids.length && !shut) walk(kids, depth + 1, key);
      }
    };
    walk(nodes, 0, "");
    S.top = el("div", "outline-pad");
    S.bottom = el("div", "outline-pad");
    S.list.append(S.top, S.bottom);
    S.span = [0, 0];
    paint();
    markCursor();
  }

  function drawRow(r) {
    const { n, key, kids, shut, depth } = r;
    const row = el("div", "outline-row");
    row.style.paddingLeft = 6 + depth * 12 + "px";
    row.dataset.key = key;
    const chev = el("span", "outline-chev" + (kids.length ? "" : " is-leaf"));
    if (kids.length) chev.innerHTML = icon(shut ? "chev-right" : "chev-down", 11);
    const badge = el("span", "crumb-kind k" + (n.kind || 0), BADGE[n.kind] || "•");
    const name = el("span", "outline-name");
    const q = S.query.trim().toLowerCase();
    const at = n.hit ? n.name.toLowerCase().indexOf(q) : -1;
    if (at >= 0) name.append(n.name.slice(0, at), el("mark", null, n.name.slice(at, at + q.length)), n.name.slice(at + q.length));
    else name.textContent = n.name;
    row.append(chev, badge, name);
    if (n.detail) row.append(el("span", "outline-detail", n.detail));
    row.title = n.name + " · line " + (n.selectionRange.start.line + 1);
    row.addEventListener("click", (e) => {
      if (e.target.closest(".outline-chev") && kids.length) {
        if (S.closed.has(key)) S.closed.delete(key); else S.closed.add(key);
        render();
        return;
      }
      jump(n);
    });
    if (r === S.here) row.classList.add("is-here");
    r.row = row;
    return row;
  }

  const ROW = 22;
  function paint() {
    if (!S.top?.isConnected) return;
    const total = S.rows.length;
    const view = S.list.clientHeight || 600;
    const from = Math.max(0, Math.floor(S.list.scrollTop / ROW) - 20);
    const to = Math.min(total, Math.ceil((S.list.scrollTop + view) / ROW) + 20);
    if (from === S.span[0] && to === S.span[1] && S.top.nextSibling !== S.bottom) return;
    for (let i = S.span[0]; i < S.span[1]; i++) if (i < from || i >= to) { S.rows[i]?.row?.remove(); if (S.rows[i]) S.rows[i].row = null; }
    let at = S.top;
    for (let i = from; i < to; i++) {
      const r = S.rows[i];
      if (!r.row) at.after(drawRow(r));
      at = r.row;
    }
    S.span = [from, to];
    S.top.style.height = from * ROW + "px";
    S.bottom.style.height = (total - to) * ROW + "px";
  }

  function jump(n) {
    const ed = window.editor;
    if (!ed) return;
    const r = n.selectionRange || n.range;
    const line = r.start.line + 1;
    ed.setPosition({ lineNumber: line, column: r.start.character + 1 });
    ed.revealLineInCenterIfOutsideViewport(line);
    ed.focus();
  }

  function markCursor() {
    const pos = window.editor?.getPosition?.();
    if (!pos || !S.rows.length) return;
    const l = pos.lineNumber - 1;
    let best = null;
    for (const r of S.rows) {
      const g = r.n.range;
      if (l >= g.start.line && l <= g.end.line) best = r;
    }
    if (best === S.here) return;
    S.here?.row?.classList.remove("is-here");
    S.here = best;
    if (!best) return;
    best.row?.classList.add("is-here");
    cancelAnimationFrame(S.scrollFrame);
    S.scrollFrame = requestAnimationFrame(() => {
      if (S.here !== best || !S.list) return;
      const list = S.list;
      const top = S.rows.indexOf(best) * ROW;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
      paint();
    });
  }

  async function refresh() {
    if (!visible()) return;
    const model = fileModel();
    const seq = ++S.seq;
    if (!model) { S.model = null; S.tree = []; render(); return; }
    if (model === S.model && model.getVersionId() === S.version) { markCursor(); return; }
    if (model !== S.model && S.list) {
      S.list.replaceChildren(el("div", "outline-empty", "Reading symbols…"));
      S.rows = [];
      S.here = null;
    }
    const tree = await symbolsOf(model);
    if (seq !== S.seq) return;
    if (model !== S.model) S.closed.clear();
    S.model = model;
    S.version = model.getVersionId();
    S.tree = tree;
    render();
  }

  function later(ms = 400) {
    clearTimeout(S.timer);
    S.timer = setTimeout(refresh, ms);
  }

  function setOpen(open, asked) {
    if (open && asked) { S.asked = true; const lang = window.editor?.getModel?.()?.getLanguageId?.(); if (lang && window.app.lsp?.asleep?.(lang)) { window.app.lsp.wake(lang); S.wokeAt = Date.now(); } }
    try { localStorage.setItem(KEY, open ? "1" : "0"); } catch (_) {}
    S.box?.classList.toggle("is-collapsed", !open);
    S.box?.querySelector(".outline-head")?.setAttribute("aria-expanded", String(open));
    const chev = S.box?.querySelector(".outline-head .outline-head-chev");
    if (chev) chev.innerHTML = icon(open ? "chev-down" : "chev-right", 12);
    if (open) { S.version = -1; later(0); }
  }

  function build() {
    const panel = document.getElementById("panel-explorer");
    const tree = document.getElementById("file-tree");
    if (!panel || !tree || document.getElementById("outline")) return;
    const box = el("section", "outline");
    box.id = "outline";
    const head = el("button", "outline-head");
    head.type = "button";
    head.title = "Symbols in the open file";
    head.append(el("span", "outline-head-chev"), el("span", "outline-head-title", "OUTLINE"));
    const collapse = el("span", "outline-head-act");
    collapse.title = "Collapse all";
    collapse.innerHTML = icon("chev-up", 12);
    collapse.addEventListener("click", (e) => {
      e.stopPropagation();
      for (const r of S.rows) if (r.kids.length) S.closed.add(r.key);
      render();
    });
    const find = el("span", "outline-head-act");
    find.title = "Filter symbols by name";
    find.innerHTML = icon("search", 12);
    find.addEventListener("click", (e) => { e.stopPropagation(); if (!isOpen()) setOpen(true, true); showFilter(!S.filter || S.filter.hidden); });
    const sort = el("span", "outline-head-act");
    const paintSort = () => { sort.title = "Sort: " + SORTS[sortMode()].toLowerCase() + " · click to change"; };
    sort.innerHTML = icon("list", 12);
    paintSort();
    sort.addEventListener("click", (e) => {
      e.stopPropagation();
      const order = Object.keys(SORTS);
      const next = order[(order.indexOf(sortMode()) + 1) % order.length];
      try { localStorage.setItem("cooper.outline.sort", next); } catch (_) {}
      paintSort();
      sort.classList.toggle("is-on", next !== "position");
      window.ui?.toast?.("Outline: " + SORTS[next].toLowerCase(), "info", 1500);
      render();
    });
    sort.classList.toggle("is-on", sortMode() !== "position");
    head.append(find, sort, collapse);
    head.addEventListener("click", () => setOpen(!isOpen(), true));
    const filter = el("input", "outline-filter themed-input");
    filter.type = "text";
    filter.placeholder = "Filter symbols…";
    filter.hidden = true;
    filter.spellcheck = false;
    filter.addEventListener("input", () => { S.query = filter.value; render(); });
    filter.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); showFilter(false); }
      else if (e.key === "Enter") { e.preventDefault(); const first = S.rows.find((r) => r.n.hit) || S.rows[0]; if (first) jump(first.n); }
      else if (e.key === "ArrowDown") { e.preventDefault(); S.list.querySelector(".outline-row")?.focus(); }
    });
    S.filter = filter;
    const list = el("div", "outline-list");
    box.append(head, filter, list);
    tree.after(box);
    S.box = box;
    S.list = list;
    list.addEventListener("scroll", () => { cancelAnimationFrame(S.paintFrame); S.paintFrame = requestAnimationFrame(paint); }, { passive: true });
    setOpen(isOpen());
  }

  function wire() {
    build();
    const hook = (ed) => {
      ed.onDidChangeModel(() => later(250));
      ed.onDidChangeModelContent(() => later(700));
      ed.onDidChangeCursorPosition(() => { clearTimeout(S.cursorTimer); S.cursorTimer = setTimeout(() => { if (visible()) markCursor(); }, 120); });
    };
    if (window.editor) hook(window.editor);
    monaco.editor.onDidCreateEditor?.((ed) => { if (ed !== window.editor && ed.getContainerDomNode?.()?.closest?.(".editor-group")) hook(ed); });
    document.addEventListener("cooper:folder-changed", () => { S.model = null; S.version = -1; later(300); });
    document.addEventListener("cooper:left-view", () => later(50));
    const left = document.getElementById("left-panel");
    if (left) new MutationObserver(() => later(50)).observe(left, { attributes: true, attributeFilter: ["class", "data-view"] });
    const retry = { model: null, until: 0 };
    setInterval(() => {
      const model = fileModel();
      if (!model || !visible() || (S.tree && S.tree.length)) return;
      if (retry.model !== model) { retry.model = model; retry.until = Date.now() + 30000; }
      if (Date.now() > retry.until) return;
      S.version = -1;
      refresh();
    }, 2500);
    later(300);
  }

  function showFilter(on) {
    if (!S.filter) return;
    S.filter.hidden = !on;
    if (on) { S.filter.focus(); S.filter.select(); }
    else { S.filter.value = ""; S.query = ""; render(); }
  }

  window.app.outline = {
    refresh: () => { S.version = -1; return refresh(); }, open: (v) => setOpen(v, true), isOpen, symbolsOf,
    filter: (q) => { showFilter(true); S.filter.value = String(q || ""); S.query = S.filter.value; render(); },
    sort: (mode) => { if (SORTS[mode]) { try { localStorage.setItem("cooper.outline.sort", mode); } catch (_) {} render(); } return sortMode(); },
    state: () => ({ open: isOpen(), rows: S.rows.map((r) => r.text) }),
  };

  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
