(function () {
  "use strict";

  window.app = window.app || {};

  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const MAX = 60;
  const FAR = 10;
  const H = { list: [], at: -1, busy: false, last: new WeakMap() };

  function pathOf(model) {
    if (!model || model.uri.scheme !== "file") return null;
    const uri = model.uri.toString();
    return (ex()?.openPaths?.() || []).find((o) => !ex().isUntitled?.(o) && monaco.Uri.file(o).toString() === uri) || model.uri.fsPath;
  }

  function here(ed) {
    const model = ed?.getModel?.();
    const path = pathOf(model);
    const pos = ed?.getPosition?.();
    return path && pos ? { path, line: pos.lineNumber, column: pos.column } : null;
  }

  const notify = () => document.dispatchEvent(new CustomEvent("cooper:nav", { detail: { back: H.at > 0 || (H.at === 0 && !same(H.list[0], here(window.editor))), forward: H.at < H.list.length - 1 } }));

  const same = (a, b) => !!a && !!b && a.path === b.path && Math.abs(a.line - b.line) < 3;

  function push(entry) {
    if (!entry || H.busy) return;
    if (same(H.list[H.at], entry)) { H.list[H.at] = entry; return; }
    H.list.length = H.at + 1;
    H.list.push(entry);
    if (H.list.length > MAX) H.list.splice(0, H.list.length - MAX);
    H.at = H.list.length - 1;
    notify();
  }

  function wire(ed) {
    if (!ed || ed.__cooperNav) return;
    ed.__cooperNav = true;
    ed.onDidChangeModel(() => {
      const prev = H.last.get(ed);
      if (prev) push(prev);
      setTimeout(() => {
        const now = here(ed);
        if (!now) return;
        H.last.set(ed, now);
        push(now);
      }, 0);
    });
    ed.onDidChangeCursorPosition((e) => {
      const now = here(ed);
      if (!now) return;
      if (e.source === "modelChange" || e.source === "restoreState") return;
      const prev = H.last.get(ed);
      H.last.set(ed, now);
      if (H.busy || !prev || prev.path !== now.path) return;
      if (e.source === "keyboard") return;
      if (Math.abs(now.line - prev.line) < FAR) return;
      push(prev);
      push(now);
    });
  }

  async function go(entry) {
    H.busy = true;
    try {
      if (!(await window.app.fsx?.exists?.(entry.path).catch(() => true))) return false;
      await window.app.openFile(entry.path);
      const ed = window.editor;
      if (!ed || pathOf(ed.getModel()) !== entry.path) return false;
      const line = Math.min(entry.line, ed.getModel().getLineCount());
      ed.setPosition({ lineNumber: line, column: entry.column });
      ed.revealPositionInCenterIfOutsideViewport({ lineNumber: line, column: entry.column });
      ed.focus();
      H.last.set(ed, here(ed));
      return true;
    } finally {
      setTimeout(() => { H.busy = false; }, 0);
    }
  }

  async function step(dir) {
    const now = here(window.editor);
    if (dir < 0 && now && !same(H.list[H.at], now)) {
      push(now);
    }
    let next = H.at + dir;
    while (next >= 0 && next < H.list.length) {
      const target = H.list[next];
      if (!same(target, now)) {
        H.at = next;
        if (await go(target)) { notify(); return true; }
        H.list.splice(next, 1);
        if (dir > 0) next = Math.min(next, H.list.length); else next = Math.min(next - 1, H.list.length - 1);
        H.at = Math.max(-1, Math.min(H.at, H.list.length - 1));
        continue;
      }
      next += dir;
    }
    notify();
    toast(dir < 0 ? "Nothing further back" : "Nothing further forward", "info", 1500);
    return false;
  }

  window.app.nav = {
    back: () => step(-1),
    forward: () => step(1),
    list: () => H.list.map((e, i) => ({ file: e.path.split(/[\\/]/).pop(), line: e.line, here: i === H.at })),
    state: () => ({ back: H.at > 0 || (H.at === 0 && !same(H.list[0], here(window.editor))), forward: H.at < H.list.length - 1 }),
  };

  document.addEventListener("mouseup", (e) => {
    if (e.button === 3) { e.preventDefault(); step(-1); }
    else if (e.button === 4) { e.preventDefault(); step(1); }
  });
  document.addEventListener("cooper:folder-changed", () => { H.list = []; H.at = -1; notify(); });

  function start() {
    if (window.app.onEditor) window.app.onEditor(wire);
    else wire(window.editor);
  }

  if (window.editor && window.monaco) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
