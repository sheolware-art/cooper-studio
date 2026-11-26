(function () {
  "use strict";

  window.app = window.app || {};

  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const win = () => window.__TAURI__?.window?.getCurrentWindow?.();
  let on = false;
  let madeFull = false;

  function relayout() {
    for (const ed of window.app.editors?.() || []) ed?.layout?.();
    window.dispatchEvent(new Event("resize"));
  }

  async function enter() {
    if (on) return;
    on = true;
    document.documentElement.classList.add("zen");
    madeFull = false;
    if (window.app.config?.zenFullScreen !== false) {
      try {
        const w = win();
        if (w && !(await w.isFullscreen())) { await w.setFullscreen(true); madeFull = true; }
      } catch (_) {}
    }
    requestAnimationFrame(relayout);
    setTimeout(relayout, 250);
    window.editor?.focus?.();
    toast("Zen mode · Esc or Ctrl+Alt+Z to leave", "info", 2500);
    document.dispatchEvent(new CustomEvent("cooper:zen", { detail: { on: true } }));
  }

  async function leave() {
    if (!on) return;
    on = false;
    document.documentElement.classList.remove("zen");
    if (madeFull) {
      madeFull = false;
      try { await win()?.setFullscreen(false); } catch (_) {}
    }
    requestAnimationFrame(relayout);
    setTimeout(relayout, 250);
    document.dispatchEvent(new CustomEvent("cooper:zen", { detail: { on: false } }));
  }

  const toggle = () => (on ? leave() : enter());

  function busyWithEsc() {
    const visible = (n) => !!n && getComputedStyle(n).display !== "none" && getComputedStyle(n).visibility !== "hidden" && n.getBoundingClientRect().height > 0;
    if ([...document.querySelectorAll(".modal-overlay, .context-menu, #find-replace-widget, .quick-open")].some(visible)) return true;
    if ([...document.querySelectorAll(".monaco-editor .suggest-widget.visible, .monaco-editor .find-widget.visible, .monaco-editor .rename-box, .monaco-editor .parameter-hints-widget.visible, .monaco-editor .peekview-widget")].some(visible)) return true;
    if (window.editor?.getSelections?.()?.length > 1) return true;
    return false;
  }

  document.addEventListener("keydown", (e) => {
    if (!on || e.key !== "Escape") return;
    if (busyWithEsc()) return;
    e.preventDefault();
    leave();
  }, true);

  function wrap(name) {
    const fn = window.ui?.[name];
    if (typeof fn !== "function" || fn.__zen) return;
    const wrapped = function (...args) {
      if (on) leave();
      return fn.apply(this, args);
    };
    wrapped.__zen = true;
    window.ui[name] = wrapped;
  }

  function wire() {
    ["togglePanel", "toggleRightPanel", "toggleBottomPanel", "toggleTerminal", "showLeft", "toggleGlobalSearch"].forEach(wrap);
  }

  window.app.zen = { enter, leave, toggle, on: () => on };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(wire, 0), { once: true });
  else setTimeout(wire, 0);
  document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
