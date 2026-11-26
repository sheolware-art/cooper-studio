(function () {
  "use strict";

  window.app = window.app || {};
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || "") || /Macintosh/.test(navigator.userAgent || "");
  window.app.isMac = mac;

  const SIGN = { Ctrl: "⌘", Meta: "⌃", Alt: "⌥", Shift: "⇧" };

  function convert(text) {
    if (!text) return text;
    return String(text).replace(/\b((?:(?:Ctrl|Alt|Shift|Meta)\+)+)([^\s,·)]+)/g, (_, mods, key) => mods.split("+").filter(Boolean).map((m) => SIGN[m] || m).join("") + key);
  }
  const label = (text) => (mac ? convert(text) : text);
  window.app.keyLabel = label;
  window.app.macKeyLabel = convert;

  const invoke = window.__TAURI__?.core?.invoke;
  if (invoke && /Linux/.test(navigator.platform || navigator.userAgent || "") && navigator.clipboard?.writeText) {
    const plain = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text) => {
      try { await invoke("clipboard_set_text", { text: String(text) }); }
      catch (_) { return plain(text); }
    };
  }

  if (!mac) return;

  function fix(node) {
    if (node.nodeType !== 1) return;
    for (const n of [node, ...node.querySelectorAll("[title], [data-tip], .menu-key, .palette-key, .kbd, kbd")]) {
      if (n.title && /(Ctrl|Alt|Shift)\+/.test(n.title)) n.title = label(n.title);
      if (n.dataset?.tip && /(Ctrl|Alt|Shift)\+/.test(n.dataset.tip)) n.dataset.tip = label(n.dataset.tip);
      if (n !== node || n.matches?.(".menu-key, .palette-key, .kbd, kbd")) {
        if (n.matches?.(".menu-key, .palette-key, .kbd, kbd") && /(Ctrl|Alt|Shift)\+/.test(n.textContent)) n.textContent = label(n.textContent);
      }
    }
  }

  function start() {
    document.documentElement.classList.add("is-mac");
    fix(document.body);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "attributes") fix(m.target);
        else m.addedNodes.forEach(fix);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title", "data-tip"] });
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
