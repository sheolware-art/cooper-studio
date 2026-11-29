(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const el = (id) => document.getElementById(id);
  const ex = () => window.app.explorer;
  const base = (p) => String(p || "").split(/[\\/]/).filter(Boolean).pop() || "";
  let timer = 0;
  let navTimer = 0;
  let last = "";

  function paint() {
    const root = ex()?.root?.();
    const path = ex()?.active?.();
    const project = root ? base(root) : "";
    const file = path ? base(path) : "";
    const dirty = !!(path && ex()?.isDirty?.(path));
    const label = el("command-center-label");
    if (label) label.textContent = project || "Search files and commands";
    const title = [file && (dirty ? "● " : "") + file, project, "Cooper Studio"].filter(Boolean).join(" — ");
    if (title === last) return;
    last = title;
    document.title = title;
    try { window.__TAURI__?.window?.getCurrentWindow?.()?.setTitle?.(title)?.catch?.(() => {}); } catch (_) {}
  }

  const soon = () => { clearTimeout(timer); timer = setTimeout(paint, 120); };

  function navState(detail) {
    const s = detail || window.app.nav?.state?.() || { back: false, forward: false };
    const back = el("btn-back");
    const forward = el("btn-forward");
    if (back) back.disabled = !s.back;
    if (forward) forward.disabled = !s.forward;
  }

  const navLater = () => { clearTimeout(navTimer); navTimer = setTimeout(() => navState(), 250); };

  function hook(ed) {
    if (!ed || ed.__cooperTitle) return;
    ed.__cooperTitle = true;
    ed.onDidChangeModel?.(() => { soon(); navLater(); });
    ed.onDidChangeModelContent?.(soon);
    ed.onDidChangeCursorPosition?.(navLater);
  }

  function wire() {
    el("version-badge")?.addEventListener("click", () => {
      window.ui.openSettings?.("update-check");
      window.app.update?.check?.(true);
    });
    for (const name of ["cooper:editor-focus", "cooper:folder-changed", "cooper:saved", "cooper:disk-reloaded"]) document.addEventListener(name, soon);
    el("tab-row")?.addEventListener("click", soon, true);
    document.addEventListener("cooper:nav", (e) => navState(e.detail));
    document.addEventListener("cooper:editor-ready", () => {
      for (const ed of window.monaco?.editor?.getEditors?.() || []) hook(ed);
      window.monaco?.editor?.onDidCreateEditor?.(hook);
      paint();
      navState();
    }, { once: true });
    paint();
  }

  window.ui.paintTitle = paint;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
