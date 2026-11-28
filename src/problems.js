(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const el = (id) => document.getElementById(id);
  const ex = () => window.app.explorer;
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";

  const MAX_ROWS = 2000;
  const SEV = { error: 8, warning: 4, info: 2 };

  const state = {
    files: [],
    counts: { error: 0, warning: 0, info: 0 },
    show: { error: true, warning: true, info: true },
    filter: "",
    collapsed: new Set(),
  };
  let timer = 0;

  const sevName = (s) => (s >= 8 ? "error" : s >= 4 ? "warning" : s >= 2 ? "info" : "hint");

  function fromLsp(d) {
    const s = d.severity ?? 1;
    return {
      sev: s === 1 ? 8 : s === 2 ? 4 : s === 3 ? 2 : 1,
      message: String(d.message || ""),
      source: d.source || "",
      code: d.code == null ? "" : String(typeof d.code === "object" ? d.code.value : d.code),
      line: d.range.start.line + 1, col: d.range.start.character + 1,
      endLine: d.range.end.line + 1, endCol: d.range.end.character + 1,
    };
  }

  function fromMarker(m) {
    return {
      sev: m.severity,
      message: String(m.message || ""),
      source: m.source || (m.owner && !/^cooper/.test(m.owner) ? m.owner : ""),
      code: m.code == null ? "" : String(typeof m.code === "object" ? m.code.value : m.code),
      line: m.startLineNumber, col: m.startColumn, endLine: m.endLineNumber, endCol: m.endColumn,
    };
  }

  function collect() {
    if (!window.monaco) return;
    const byUri = new Map();
    const root = ex()?.root?.() || "";

    const tabPath = new Map();
    for (const p of ex()?.openPaths?.() || []) {
      if (!ex().isUntitled?.(p)) tabPath.set(monaco.Uri.file(p).toString(), p);
    }

    const add = (uri, path, item) => {
      if (item.sev < 2) return;
      let f = byUri.get(uri);
      if (!f) { f = { path, items: [] }; byUri.set(uri, f); }
      f.items.push(item);
    };

    const covered = new Set();
    for (const model of monaco.editor.getModels()) {
      if (model.uri.scheme !== "file" || model.isDisposed()) continue;
      const uri = model.uri.toString();
      covered.add(uri);
      const path = tabPath.get(uri) || model.uri.fsPath;
      for (const m of monaco.editor.getModelMarkers({ resource: model.uri })) add(uri, path, fromMarker(m));
    }

    const lsp = window.app.lsp?.diagnostics?.();
    if (lsp) {
      for (const [path, d] of lsp) {
        const uri = monaco.Uri.file(path).toString();
        if (covered.has(uri)) continue;
        for (const x of d.list || []) add(uri, path, { ...fromLsp(x), source: x.source || d.client || "" });
      }
    }

    const checks = window.app.diagnostics?.found?.();
    if (checks) {
      for (const [path, markers] of checks) {
        const uri = monaco.Uri.file(path).toString();
        if (covered.has(uri)) continue;
        for (const m of markers) add(uri, path, fromMarker(m));
      }
    }

    const fsx = window.app.fsx;
    const counts = { error: 0, warning: 0, info: 0 };
    const files = [];
    for (const f of byUri.values()) {
      if (!f.items.length) continue;
      f.items.sort((a, b) => b.sev - a.sev || a.line - b.line || a.col - b.col);
      for (const it of f.items) counts[sevName(it.sev)]++;
      f.name = fsx?.baseName ? fsx.baseName(f.path) : String(f.path).split(/[\\/]/).pop();
      const under = root && ex().isUnder(f.path, root);
      f.rel = under ? f.path.slice(root.replace(/[\\/]+$/, "").length + 1) : f.path;
      f.dir = f.rel.slice(0, Math.max(0, f.rel.length - f.name.length)).replace(/[\\/]$/, "");
      f.errors = f.items.filter((i) => i.sev >= 8).length;
      files.push(f);
    }
    files.sort((a, b) => b.errors - a.errors || a.rel.localeCompare(b.rel));
    state.files = files;
    state.counts = counts;
    paintTree();
  }

  function treeMarks() {
    const root = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    const files = new Map();
    const dirs = new Map();
    for (const f of state.files) {
      const errors = f.items.filter((i) => i.sev >= 8).length;
      const warnings = f.items.filter((i) => i.sev === 4).length;
      if (!errors && !warnings) continue;
      const level = errors ? "error" : "warning";
      files.set(f.path, { level, count: errors || warnings });
      if (!root || !ex().isUnder?.(f.path, root)) continue;
      let dir = f.path.replace(/[\\/][^\\/]*$/, "");
      while (dir.length > root.length) {
        if (dirs.get(dir) !== "error") dirs.set(dir, level);
        const up = dir.replace(/[\\/][^\\/]*$/, "");
        if (up === dir) break;
        dir = up;
      }
    }
    return { files, dirs };
  }

  function paintTree() {
    const tree = el("file-tree");
    if (!tree) return;
    const { files, dirs } = treeMarks();
    for (const row of tree.querySelectorAll(".file-item[data-path]")) {
      const hit = row.dataset.kind === "dir" ? null : files.get(row.dataset.path);
      const inside = row.dataset.kind === "dir" ? dirs.get(row.dataset.path) : null;
      const level = hit?.level || inside || "";
      if (level) { if (row.dataset.problems !== level) row.dataset.problems = level; }
      else if (row.dataset.problems) row.removeAttribute("data-problems");
      let badge = row.querySelector(":scope > .file-prob");
      const text = hit ? String(hit.count > 99 ? "99+" : hit.count) : "";
      if (text) {
        if (!badge) { badge = document.createElement("span"); badge.className = "file-prob"; row.appendChild(badge); }
        if (badge.textContent !== text) badge.textContent = text;
        const title = hit.count + " " + (hit.level === "error" ? (hit.count === 1 ? "error" : "errors") : (hit.count === 1 ? "warning" : "warnings"));
        if (badge.title !== title) badge.title = title;
      } else if (badge) badge.remove();
    }
  }

  function watchTree() {
    const tree = el("file-tree");
    if (!tree || !window.MutationObserver || watchTree.on) return;
    watchTree.on = true;
    let timer = 0;
    new MutationObserver((list) => {
      if (list.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && n.classList?.contains("file-prob")))) return;
      clearTimeout(timer);
      timer = setTimeout(paintTree, 80);
    }).observe(tree, { childList: true, subtree: true });
  }

  function sevIcon(sev) {
    const name = sevName(sev);
    const i = document.createElement("i");
    i.className = "ic prob-sev prob-" + name;
    i.innerHTML = icon(name === "error" ? "error" : name === "warning" ? "warning" : "info", 13);
    return i;
  }

  function paintStatus() {
    const { error, warning } = state.counts;
    const s = el("status-errors");
    if (s) {
      const show = !!ex()?.root?.() || error || warning;
      s.style.display = show ? "" : "none";
      s.classList.toggle("has-errors", !!error);
      s.classList.toggle("has-warnings", !error && !!warning);
      s.innerHTML = icon("error", 12) + "<span>" + error + "</span>" + icon("warning", 12) + "<span>" + warning + "</span>";
      s.title = error + " errors, " + warning + " warnings · click for the problems list (Ctrl+Shift+M)";
    }
    const badge = el("problems-count");
    if (badge) {
      const total = error + warning + state.counts.info;
      badge.textContent = total > 999 ? "999+" : String(total);
      badge.style.display = total ? "" : "none";
      badge.classList.toggle("has-errors", !!error);
    }
    for (const b of document.querySelectorAll(".problems-sev")) {
      const name = b.dataset.sev;
      b.innerHTML = icon(name === "info" ? "info" : name, 12) + "<span>" + state.counts[name] + "</span>";
      b.classList.toggle("is-on", state.show[name]);
    }
  }

  function matches(f, it, q) {
    if (!q) return true;
    return it.message.toLowerCase().includes(q) || f.rel.toLowerCase().includes(q)
      || it.source.toLowerCase().includes(q) || it.code.toLowerCase().includes(q);
  }

  function visibleOpen() {
    const panel = el("bottom-panel");
    return !!panel?.classList.contains("open") && panel.dataset.view === "problems";
  }

  function render() {
    paintStatus();
    const host = el("problems-content");
    if (!host || !visibleOpen()) return;

    const keep = host.scrollTop;
    host.replaceChildren();
    const q = state.filter.trim().toLowerCase();
    let shown = 0;
    let hidden = 0;
    const frag = document.createDocumentFragment();

    for (const f of state.files) {
      const items = f.items.filter((it) => state.show[sevName(it.sev)] && matches(f, it, q));
      if (!items.length) continue;

      const head = document.createElement("div");
      head.className = "prob-file" + (state.collapsed.has(f.path) ? " is-collapsed" : "");
      head.dataset.path = f.path;
      const chev = document.createElement("i");
      chev.className = "ic prob-chev";
      chev.innerHTML = icon("chev-down", 12);
      const fic = document.createElement("i");
      fic.className = "ic prob-file-icon";
      fic.innerHTML = (window.Icons?.file ? window.Icons.file(f.name, 14) : window.Icons?.svg(window.Icons.forFile(f.name), 14)) || "";
      const name = Object.assign(document.createElement("span"), { className: "prob-file-name", textContent: f.name });
      const dir = Object.assign(document.createElement("span"), { className: "prob-file-dir", textContent: f.dir });
      const count = Object.assign(document.createElement("span"), { className: "panel-count", textContent: String(items.length) });
      head.append(chev, fic, name, dir, count);
      head.title = f.path;
      frag.appendChild(head);

      if (state.collapsed.has(f.path)) continue;
      for (const it of items) {
        if (shown >= MAX_ROWS) { hidden++; continue; }
        shown++;
        const row = document.createElement("div");
        row.className = "prob-row";
        row.dataset.path = f.path;
        row.dataset.line = String(it.line);
        row.dataset.col = String(it.col);
        row.dataset.endLine = String(it.endLine);
        row.dataset.endCol = String(it.endCol);
        const msg = Object.assign(document.createElement("span"), { className: "prob-msg", textContent: it.message.split("\n")[0] });
        const src = Object.assign(document.createElement("span"), {
          className: "prob-src",
          textContent: [it.source, it.code ? "(" + it.code + ")" : ""].filter(Boolean).join(" "),
        });
        const at = Object.assign(document.createElement("span"), { className: "prob-at", textContent: "[Ln " + it.line + ", Col " + it.col + "]" });
        const fix = document.createElement("button");
        fix.type = "button";
        fix.className = "icon-btn prob-ai";
        fix.title = "Fix with AI";
        fix.innerHTML = window.Icons?.svg?.("sparkles", 12) || "";
        fix.addEventListener("click", (e) => {
          e.stopPropagation();
          window.app.aiChat?.fixProblem({ path: f.path, line: it.line, col: it.col, message: it.message, source: it.source });
        });
        row.append(sevIcon(it.sev), msg, src, at, fix);
        row.title = it.message;
        row.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const rel = ex()?.root?.() && f.path.startsWith(ex().root()) ? f.path.slice(ex().root().length + 1) : f.path;
          const copy = (text) => navigator.clipboard.writeText(text).then(() => window.ui?.toast?.("Copied", "ok", 1200)).catch(() => {});
          window.ui?.menuAt?.(e.clientX, e.clientY, [
            { label: "Go to problem", icon: "chev-right", run: () => reveal(row) },
            { label: "Show quick fixes", icon: "warning", run: async () => { await reveal(row); await window.app.editorMenu?.run("editor.action.quickFix"); } },
            window.app.aiChat && { label: "Fix with AI", icon: "sparkles", run: () => window.app.aiChat.fixProblem({ path: f.path, line: it.line, col: it.col, message: it.message, source: it.source }) },
            null,
            { label: "Copy message", icon: "copy", run: () => copy(it.message) },
            { label: "Copy with location", icon: "copy", run: () => copy(rel + ":" + it.line + ":" + it.col + " " + it.message + (it.source ? " (" + it.source + (it.code ? " " + it.code : "") + ")" : "")) },
          ].filter((x) => x !== false && x !== undefined), { cls: "prob-menu" });
        });
        frag.appendChild(row);
      }
    }

    if (!frag.childNodes.length) {
      const empty = document.createElement("div");
      empty.className = "prob-empty";
      empty.textContent = state.files.length
        ? "No problems match the filter"
        : "No problems have been detected" + (ex()?.root?.() ? "" : " · open a folder to check its files");
      host.appendChild(empty);
    } else {
      host.appendChild(frag);
      if (hidden) {
        host.appendChild(Object.assign(document.createElement("div"), { className: "prob-empty", textContent: hidden + " more not shown · narrow the filter" }));
      }
    }
    host.scrollTop = keep;
  }

  let paintedFiles = "";

  function refresh() {
    collect();
    const sig = JSON.stringify(state.files);
    if (sig === paintedFiles) { paintStatus(); return; }
    paintedFiles = sig;
    render();
  }

  function schedule(ms = 200) {
    clearTimeout(timer);
    timer = setTimeout(refresh, ms);
  }

  async function reveal(row) {
    const path = row.dataset.path;
    await window.app.openFile(path);
    const ed = window.editor;
    const m = ed?.getModel();
    if (!m || m.uri.toString() !== monaco.Uri.file(path).toString()) return;
    const range = new monaco.Range(
      Number(row.dataset.line), Number(row.dataset.col),
      Number(row.dataset.endLine), Number(row.dataset.endCol)
    );
    ed.setSelection(range);
    ed.revealRangeInCenterIfOutsideViewport(range);
    ed.focus();
  }

  function wire() {
    const host = el("problems-content");
    if (!host) return;

    host.addEventListener("click", (e) => {
      const head = e.target.closest(".prob-file");
      if (head) {
        const p = head.dataset.path;
        if (state.collapsed.has(p)) state.collapsed.delete(p); else state.collapsed.add(p);
        render();
        return;
      }
      const row = e.target.closest(".prob-row");
      if (row) {
        host.querySelectorAll(".prob-row.is-active").forEach((r) => r.classList.remove("is-active"));
        row.classList.add("is-active");
        reveal(row);
      }
    });

    const filter = el("problems-filter");
    filter?.addEventListener("input", () => { state.filter = filter.value; render(); });
    filter?.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape" && filter.value) { filter.value = ""; state.filter = ""; render(); }
    });

    for (const b of document.querySelectorAll(".problems-sev")) {
      b.addEventListener("click", () => { state.show[b.dataset.sev] = !state.show[b.dataset.sev]; render(); });
    }
    el("problems-collapse")?.addEventListener("click", () => {
      const all = state.files.every((f) => state.collapsed.has(f.path));
      state.collapsed = all ? new Set() : new Set(state.files.map((f) => f.path));
      render();
    });

    el("status-errors")?.addEventListener("click", () => window.ui.toggleBottomPanel("problems"));

    document.addEventListener("cooper:bottom-view", () => render());
    document.addEventListener("cooper:diagnostics", () => schedule());
    document.addEventListener("cooper:problems", () => schedule());
    document.addEventListener("cooper:folder-changed", () => { state.collapsed.clear(); schedule(50); });
    watchTree();
    paintStatus();
  }

  function watchMonaco() {
    monaco.editor.onDidChangeMarkers(() => schedule());
    monaco.editor.onWillDisposeModel(() => schedule());
    schedule(50);
  }

  window.app.problems = {
    refresh,
    counts: () => ({ ...state.counts }),
    list: () => state.files.map((f) => ({ path: f.path, items: f.items.map((i) => ({ ...i, severity: sevName(i.sev) })) })),
  };
  window.app.problemsBuild = "problems-v1";

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
  if (window.monaco && window.editor) watchMonaco();
  else document.addEventListener("cooper:editor-ready", watchMonaco, { once: true });
})();
