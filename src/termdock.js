(function () {
  "use strict";

  window.app = window.app || {};

  const PATH = "cooper:terminal";
  const el = (id) => document.getElementById(id);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const state = { docked: false, shown: false, box: null, bar: null, moving: false };

  function park() {
    let p = el("term-park");
    if (!p) {
      p = document.createElement("div");
      p.id = "term-park";
      p.hidden = true;
      document.body.append(p);
    }
    return p;
  }

  function button(icon, title, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "panel-btn";
    b.title = title;
    b.innerHTML = window.Icons?.svg?.(icon, 12) || "";
    b.addEventListener("click", run);
    return b;
  }

  function box() {
    if (state.box) return state.box;
    const b = document.createElement("div");
    b.id = "term-dock";
    b.className = "term-dock";
    const bar = document.createElement("div");
    bar.className = "term-dock-bar";
    const tools = document.createElement("span");
    tools.className = "term-dock-tools";
    tools.append(
      button("trash", "Clear", () => window.ui.clearOutput?.()),
      button("arrow-down", "Move the terminal back to the bottom panel", () => toPanel()),
    );
    bar.append(tools);
    b.append(bar);
    state.box = b;
    state.bar = bar;
    park().append(b);
    return b;
  }

  function settle() {
    requestAnimationFrame(() => window.app.terminalShownChanged?.());
  }

  function mount() {
    const b = box();
    const tabs = el("term-tabs");
    const section = el("term-section");
    if (tabs && tabs.parentElement !== state.bar) state.bar.prepend(tabs);
    if (section && section.parentElement !== b) b.append(section);
    state.shown = true;
    settle();
    return b;
  }

  function release(host) {
    if (!state.box || !host?.contains(state.box)) return;
    park().append(state.box);
    state.shown = false;
  }

  function restore() {
    const panel = el("bottom-panel");
    const header = panel?.querySelector(".panel-header");
    const tabs = el("term-tabs");
    const section = el("term-section");
    const note = el("term-docked-note");
    if (header && tabs && tabs.parentElement !== header) header.insertBefore(tabs, header.querySelector(".panel-controls"));
    if (panel && note && section && section.parentElement !== panel) note.after(section);
  }

  async function show() {
    if (!state.docked) {
      window.ui.bottomView?.("terminal");
      return;
    }
    if (window.app.explorer?.openPaths?.().includes(PATH)) window.app.explorer.activate(PATH);
    else await window.app.explorer?.openSpecial?.(PATH, "Terminal", "terminal");
    if (state.shown) settle();
  }

  async function toEditor() {
    if (state.moving) return;
    if (state.docked) { await show(); return; }
    if (!window.app.explorer?.openSpecial) return;
    state.moving = true;
    try {
      const panel = el("bottom-panel");
      if (panel?.classList.contains("open") && panel.dataset.view === "terminal") window.ui.toggleBottomPanel();
      window.ui.toggleBottomMax?.(false);
      state.docked = true;
      document.body.classList.add("term-in-editor");
      mount();
      await window.app.explorer.openSpecial(PATH, "Terminal", "terminal");
    } finally {
      state.moving = false;
    }
  }

  function back() {
    state.docked = false;
    state.shown = false;
    document.body.classList.remove("term-in-editor");
    restore();
  }

  async function toPanel() {
    if (!state.docked || state.moving) return;
    state.moving = true;
    try {
      back();
      if (window.app.explorer?.openPaths?.().includes(PATH)) await window.app.explorer.closeTab?.(PATH);
      window.ui.bottomView?.("terminal");
      settle();
    } finally {
      state.moving = false;
    }
  }

  function closed() {
    if (!state.docked || state.moving) return;
    back();
    toast("The terminal is back in the bottom panel (Ctrl+`)", "info", 3000);
  }

  window.app.terminalDock = {
    PATH,
    docked: () => state.docked,
    shown: () => state.docked && state.shown,
    toEditor,
    toPanel,
    toggle: () => (state.docked ? toPanel() : toEditor()),
    show,
    mount,
    release,
    closed,
  };
})();
