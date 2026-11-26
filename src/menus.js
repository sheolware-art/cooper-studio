(function () {
  "use strict";

  window.app = window.app || {};

  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);

  function field(target) {
    const f = target?.closest?.("input, textarea, [contenteditable=''], [contenteditable='true']");
    if (!f || f.closest(".monaco-editor")) return null;
    if (f.tagName === "INPUT" && !/^(text|search|url|email|password|number|tel|)$/i.test(f.type || "")) return null;
    return f;
  }

  function fieldMenu(e, f) {
    const editable = !f.readOnly && !f.disabled;
    const isInput = f.tagName === "INPUT" || f.tagName === "TEXTAREA";
    const selected = isInput ? (f.selectionStart ?? 0) !== (f.selectionEnd ?? 0) : !!String(window.getSelection?.() || "");
    const secret = f.type === "password";
    const run = (verb) => () => { f.focus(); try { document.execCommand(verb); } catch (_) {} };
    const paste = async () => {
      f.focus();
      let text = "";
      try { text = await navigator.clipboard.readText(); } catch (_) { toast("Could not reach the clipboard", "err", 2500); return; }
      if (!text) return;
      if (isInput) {
        const a = f.selectionStart ?? f.value.length, b = f.selectionEnd ?? a;
        f.setRangeText(text, a, b, "end");
        f.dispatchEvent(new Event("input", { bubbles: true }));
      } else document.execCommand("insertText", false, text);
    };
    window.ui.menuAt(e.clientX, e.clientY, [
      editable && { label: "Cut", icon: "cut", keys: "Ctrl+X", disabled: !selected || secret, run: run("cut") },
      { label: "Copy", icon: "copy", keys: "Ctrl+C", disabled: !selected || secret, run: run("copy") },
      editable && { label: "Paste", icon: "paste", keys: "Ctrl+V", run: paste },
      null,
      { label: "Select all", icon: "list", keys: "Ctrl+A", run: () => { f.focus(); if (isInput) f.select(); else document.execCommand("selectAll"); } },
    ].filter((x) => x !== false && x !== undefined), { focus: f, cls: "field-menu" });
  }

  function textMenu(e, text) {
    const short = text.length > 40 ? text.slice(0, 40) + "…" : text;
    window.ui.menuAt(e.clientX, e.clientY, [
      { label: "Copy", icon: "copy", keys: "Ctrl+C", run: () => navigator.clipboard.writeText(text).then(() => toast("Copied", "ok", 1200)).catch(() => toast("Could not reach the clipboard", "err", 2500)) },
      window.app.aiChat && { label: "Ask AI about “" + short.replace(/\s+/g, " ") + "”", icon: "sparkles", run: () => { window.app.aiChat.open?.(); window.app.aiChat.focusInput?.("About this:\n" + text + "\n\n"); } },
      window.ui.searchText && { label: "Search in the project", icon: "search", run: () => window.ui.searchText(text.split("\n")[0].slice(0, 200)) },
    ].filter((x) => x !== false && x !== undefined), { cls: "text-menu" });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const shown = (n) => getComputedStyle(n).display !== "none" && n.getBoundingClientRect().height > 0;
    const open = [...document.querySelectorAll(".modal-overlay")].filter(shown);
    if (!open.length) return;
    const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest(".modal-overlay") || open[open.length - 1];
    const list = [...top.querySelectorAll("button, input, select, textarea, a[href], [tabindex]")].filter((n) => !n.disabled && n.tabIndex >= 0 && shown(n));
    e.preventDefault();
    e.stopPropagation();
    if (!list.length) return;
    const at = list.indexOf(document.activeElement);
    const next = at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + list.length) % list.length;
    list[next].focus();
  }, true);

  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (!window.ui?.menuAt) return;
    const f = field(e.target);
    if (f) { fieldMenu(e, f); return; }
    const text = String(window.getSelection?.() || "").trim();
    if (text) textMenu(e, text);
  });

  window.app.menus = { fieldMenu, textMenu };
})();
