(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const TAGS = ["TODO", "FIXME", "HACK", "XXX", "BUG"];
  const FIND = /\b(TODO|FIXME|HACK|XXX|BUG)\b(?:\([^)]*\))?:?\s*(.*)$/;
  const MAX_FILES = 6000;
  const MAX_SIZE = 1024 * 1024;
  const MAX_ITEMS = 5000;
  const state = { items: [], root: "", busy: false, done: false, filter: "", seq: 0, error: "", collapsed: new Set() };

  const norm = (p) => String(p || "").replace(/\\/g, "/");
  const rel = (p) => {
    const r = norm(state.root).replace(/\/+$/, "") + "/";
    const n = norm(p);
    return n.startsWith(r) ? n.slice(r.length) : n;
  };

  function itemsOf(path, text) {
    const out = [];
    const lines = String(text).split("\n");
    for (let i = 0; i < lines.length && out.length < 500; i++) {
      const m = FIND.exec(lines[i]);
      if (m) out.push({ path, line: i + 1, tag: m[1], text: m[2].replace(/\s*(\*\/|-->)\s*$/, "").trim() });
    }
    return out;
  }

  async function withRg(root) {
    const r = await invoke("proc_run", { program: "rg", args: ["--line-number", "--no-heading", "--with-filename", "--color", "never", "--max-columns", "400", "--max-filesize", "1M", "-e", "\\b(TODO|FIXME|HACK|XXX|BUG)\\b", "--", root], cwd: root, timeout: 60 });
    if (r.code > 1) throw new Error(r.stderr || "rg failed");
    const out = [];
    for (const line of r.stdout.split("\n")) {
      const m = /^(.*?):(\d+):(.*)$/.exec(line);
      if (!m) continue;
      const hit = FIND.exec(m[3]);
      if (hit) out.push({ path: m[1], line: Number(m[2]), tag: hit[1], text: hit[2].replace(/\s*(\*\/|-->)\s*$/, "").trim() });
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  }

  async function withIndex() {
    const out = [];
    const files = (ex()?.index?.() || []).slice(0, MAX_FILES);
    for (const f of files) {
      const path = typeof f === "string" ? f : f.path;
      if (!path || (await fsx().sizeOf(path).catch(() => 0)) > MAX_SIZE) continue;
      let text;
      try { text = await fsx().readText(path); } catch (_) { continue; }
      if (text.includes("\u0000")) continue;
      out.push(...itemsOf(path, text));
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  }

  async function scan() {
    const root = ex()?.root?.() || "";
    const seq = ++state.seq;
    state.root = root;
    if (!root) { state.items = []; state.done = true; paint(); return []; }
    state.busy = true;
    state.error = "";
    paint();
    let items = [];
    try {
      items = await withRg(root).catch(() => withIndex());
    } catch (e) {
      state.error = String(e?.message || e);
    }
    if (seq !== state.seq) return state.items;
    items.sort((a, b) => rel(a.path).localeCompare(rel(b.path)) || a.line - b.line);
    state.items = items;
    state.busy = false;
    state.done = true;
    paint();
    return items;
  }

  function updateFile(path, text) {
    if (!state.done || !state.root || !norm(path).startsWith(norm(state.root).replace(/\/+$/, "") + "/")) return;
    const fresh = itemsOf(path, text);
    state.items = state.items.filter((x) => norm(x.path) !== norm(path)).concat(fresh);
    state.items.sort((a, b) => rel(a.path).localeCompare(rel(b.path)) || a.line - b.line);
    paint();
  }

  async function reveal(item) {
    await window.app.openFile(item.path);
    const ed = window.editor;
    const m = ed?.getModel();
    if (!m || norm(m.uri.fsPath || m.uri.path) !== norm(item.path)) return;
    const line = Math.min(item.line, m.getLineCount());
    ed.setPosition({ lineNumber: line, column: 1 });
    ed.revealLineInCenterIfOutsideViewport(line);
    ed.focus();
  }

  function shownItems() {
    const q = state.filter.trim().toLowerCase();
    return q ? state.items.filter((x) => (x.tag + " " + x.text + " " + rel(x.path)).toLowerCase().includes(q)) : state.items;
  }

  function host() {
    let h = document.getElementById("todo-content");
    if (!h) {
      const panel = document.getElementById("bottom-panel");
      if (!panel) return null;
      h = el("div", "todo-content");
      h.id = "todo-content";
      const anchor = document.getElementById("debug-content") || document.getElementById("problems-content");
      if (anchor) anchor.after(h); else panel.append(h);
    }
    return h;
  }

  function paint() {
    const count = document.getElementById("todo-count");
    if (count) { count.textContent = String(state.items.length); count.style.display = state.items.length ? "" : "none"; }
    const h = host();
    if (!h) return;
    h.replaceChildren();
    if (state.busy && !state.items.length) { h.append(el("div", "todo-empty", "Looking for TODO, FIXME, HACK, XXX and BUG notes…")); return; }
    if (state.error) h.append(el("div", "todo-empty", state.error));
    if (!state.root) { h.append(el("div", "todo-empty", "Open a folder to see its TODO notes.")); return; }
    const list = shownItems();
    if (!list.length) { h.append(el("div", "todo-empty", state.filter ? "No notes match the filter." : "No TODO, FIXME, HACK, XXX or BUG notes in this project.")); return; }
    const groups = new Map();
    for (const it of list) { if (!groups.has(it.path)) groups.set(it.path, []); groups.get(it.path).push(it); }
    for (const [path, items] of groups) {
      const head = el("div", "todo-file" + (state.collapsed.has(path) ? " is-collapsed" : ""));
      head.append(el("span", "todo-file-name", rel(path)), el("span", "panel-count", String(items.length)));
      head.addEventListener("click", () => { if (state.collapsed.has(path)) state.collapsed.delete(path); else state.collapsed.add(path); paint(); });
      h.append(head);
      if (state.collapsed.has(path)) continue;
      for (const it of items) {
        const row = el("div", "todo-row");
        row.dataset.path = it.path;
        row.dataset.line = String(it.line);
        row.append(el("span", "todo-tag is-" + it.tag.toLowerCase(), it.tag), el("span", "todo-text", it.text || "(no text)"), el("span", "todo-line", ":" + it.line));
        row.addEventListener("click", () => reveal(it));
        h.append(row);
      }
    }
  }

  function wire() {
    const filter = document.getElementById("todo-filter");
    filter?.addEventListener("input", () => { state.filter = filter.value; paint(); });
    document.getElementById("todo-refresh")?.addEventListener("click", () => scan());
    document.querySelector('.panel-view[data-view="todo"]')?.addEventListener("click", () => { if (!state.done && !state.busy) scan(); });
    document.addEventListener("cooper:bottom-view", (e) => { if (e.detail?.view === "todo" && !state.done && !state.busy) scan(); });
    document.addEventListener("cooper:folder-changed", () => { state.items = []; state.done = false; state.collapsed.clear(); paint(); if (document.getElementById("bottom-panel")?.dataset.view === "todo") scan(); });
    document.addEventListener("cooper:saved", (e) => { if (e.detail?.path != null && typeof e.detail.text === "string") updateFile(e.detail.path, e.detail.text); });
    host();
    paint();
    const register = () => window.app.commands?.register?.({ id: "todo.show", cat: "View", title: "Show TODO notes", run: () => window.app.todo.show() });
    if (window.app.commands?.register) register(); else document.addEventListener("cooper:editor-ready", register, { once: true });
  }

  window.app.todo = {
    scan,
    items: () => state.items.map((x) => ({ ...x, rel: rel(x.path) })),
    show: () => { window.ui?.bottomView?.("todo"); if (!state.done && !state.busy) scan(); },
    _find: (text) => itemsOf("", text).map((x) => x.tag + ":" + x.text),
    tags: TAGS.slice(),
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
