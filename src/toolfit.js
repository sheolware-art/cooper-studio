(function () {
  "use strict";

  window.ui = window.ui || {};

  const FOLD = ["btn-preview", "btn-format", "btn-diff", "btn-split", "btn-debug", "btn-run", "btn-redo", "btn-undo", "btn-addons", "btn-term", "btn-open", "btn-save", "btn-search", "btn-tests", "btn-git"];
  const CUSTOM = ["btn-explorer", "btn-git", "btn-tests", "btn-search", "btn-open", "btn-save", "btn-term", "btn-undo", "btn-redo", "btn-run", "btn-debug", "btn-split", "btn-diff", "btn-format", "btn-preview", "btn-addons"];
  let row = null;
  let more = null;
  let busy = false;

  const NAMES = {
    "btn-explorer": "Files", "btn-git": "Source control", "btn-tests": "Tests", "btn-search": "Search in project",
    "btn-open": "Open folder", "btn-save": "Save", "btn-term": "Terminal", "btn-undo": "Undo (Ctrl+Z)", "btn-redo": "Redo (Ctrl+Y)",
    "btn-run": "Run this file (Ctrl+F5)", "btn-debug": "Debug this file (F5)", "btn-split": "Split editor (Ctrl+\\)",
    "btn-diff": "Compare changes (Ctrl+Shift+D)", "btn-format": "Format", "btn-preview": "Preview", "btn-addons": "Add-ons",
  };
  const titleOf = (b) => b.getAttribute("title") || b.dataset.tip || b.dataset.promoTitle || NAMES[b.id] || b.id;
  const nameOf = (b) => (NAMES[b.id] || titleOf(b)).replace(/\s*·.*$/, "").replace(/\s*\([^)]*\)\s*$/, "");
  const labelOf = (b) => titleOf(b).replace(/\s*·.*$/, "").replace(/\s*\([^)]*\)\s*$/, "");
  const keysOf = (b) => { const k = (titleOf(b).match(/\(([^)]+)\)/) || [])[1] || ""; return /^(Ctrl|Alt|Shift|Meta|F\d+)[^\s]*$/.test(k) ? k : ""; };
  const shown = () => [...row.querySelectorAll(":scope > button, :scope > .toolbar > button")].filter((n) => n.offsetParent);
  const off = (b) => b.style.display === "none";

  function overflowing() {
    const r = row.getBoundingClientRect();
    if (!r.width) return false;
    const pad = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    const items = shown();
    if (!items.length) return false;
    return Math.min(...items.map((n) => n.getBoundingClientRect().left)) < r.left + pad - 0.5;
  }

  function fit() {
    if (!row || busy) return;
    busy = true;
    row.classList.remove("is-compact");
    for (const id of FOLD) document.getElementById(id)?.classList.remove("tool-folded");
    more.hidden = true;
    if (overflowing()) row.classList.add("is-compact");
    if (overflowing()) {
      more.hidden = false;
      for (const id of FOLD) {
        if (!overflowing()) break;
        const b = document.getElementById(id);
        if (!b || off(b)) continue;
        b.classList.add("tool-folded");
      }
    }
    more.classList.toggle("has-mark", FOLD.some((id) => { const b = document.getElementById(id); return b?.classList.contains("tool-folded") && b.classList.contains("has-update"); }));
    busy = false;
  }

  function openMenu() {
    const items = FOLD.map((id) => document.getElementById(id)).filter((b) => b?.classList.contains("tool-folded") && !off(b));
    if (!items.length || !window.ui.menuAt) return;
    const r = more.getBoundingClientRect();
    window.ui.menuAt(r.left, r.bottom + 4, items.map((b) => ({
      label: labelOf(b),
      icon: b.querySelector("[data-icon]")?.dataset.icon || undefined,
      keys: keysOf(b),
      on: b.classList.contains("active"),
      run: () => b.click(),
    })), { cls: "tool-more-menu" });
  }

  const hiddenTools = () => { const h = window.app?.aiControl?.toolbarState?.().hidden; return Array.isArray(h) ? h : []; };
  const choices = () => [...CUSTOM.map((id) => document.getElementById(id)), ...document.querySelectorAll(".toolbar .tool-btn.is-custom")].filter(Boolean);

  function setHidden(id, hide) {
    try { window.app.aiControl?.toolbarChange?.(hide ? { hide: [id] } : { show: [id] }); }
    catch (e) { window.ui.toast?.(String(e?.message || e), "warn", 4000); }
    fit();
  }

  function resetHidden() {
    const list = hiddenTools();
    if (list.length) {
      try { window.app.aiControl?.toolbarChange?.({ show: list }); } catch (_) {}
    }
    fit();
  }

  function customize(x, y) {
    if (!window.ui.menuAt) return;
    const hidden = hiddenTools();
    if (x == null) { const r = row.getBoundingClientRect(); x = r.right - 260; y = r.bottom + 4; }
    window.ui.menuAt(x, y, [
      ...choices().map((b) => ({
        label: nameOf(b),
        icon: b.querySelector("[data-icon]")?.dataset.icon || undefined,
        on: !hidden.includes(b.id),
        run: () => setHidden(b.id, !hidden.includes(b.id)),
      })),
      null,
      { label: "Reset the toolbar", icon: "rotate", disabled: !hidden.length, run: () => resetHidden() },
    ], { title: "Show in the toolbar", cls: "tool-custom-menu" });
  }

  function wire() {
    row = document.querySelector(".tabbar.tool-row");
    const bar = row?.querySelector(".toolbar");
    if (!row || !bar) return;
    more = document.createElement("button");
    more.type = "button";
    more.className = "tool-btn tool-more";
    more.id = "btn-more";
    more.title = "More tools";
    more.hidden = true;
    more.innerHTML = window.Icons?.svg?.("list", 15) || "…";
    more.addEventListener("click", openMenu);
    bar.insertBefore(more, document.getElementById("btn-settings"));
    row.addEventListener("contextmenu", (e) => {
      if (e.target.closest("#btn-open, #btn-save")) return;
      e.preventDefault();
      customize(e.clientX, e.clientY);
    });
    setTimeout(fit, 0);
    if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(fit)).observe(row);
    window.addEventListener("resize", () => requestAnimationFrame(fit));
    document.addEventListener("cooper:layout", () => requestAnimationFrame(fit));
    fit();
  }

  window.ui.fitToolbar = () => fit();
  window.ui.customizeToolbar = (x, y) => customize(x, y);
  window.ui.foldedTools = () => FOLD.filter((id) => document.getElementById(id)?.classList.contains("tool-folded"));

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
