(function () {
  "use strict";

  window.app = window.app || {};

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  let grid = null;
  let select = null;
  let queued = false;

  function card(opt) {
    const id = opt.value;
    const sw = window.app.editorThemeSwatch?.(id) || { bg: "#1e1e1e", fg: "#d4d4d4", keyword: "#d4d4d4", string: "#d4d4d4", func: "#d4d4d4" };
    const b = el("button", "theme-card");
    b.type = "button";
    b.dataset.theme = id;
    b.title = opt.textContent;
    const preview = el("span", "theme-card-preview");
    preview.style.background = sw.bg;
    const line = (parts) => {
      const row = el("span", "theme-card-line");
      for (const [w, c] of parts) {
        const bar = el("i");
        bar.style.width = w + "%";
        bar.style.background = c;
        row.append(bar);
      }
      return row;
    };
    preview.append(line([[22, sw.keyword], [34, sw.func], [18, sw.fg]]), line([[14, sw.fg], [44, sw.string]]), line([[30, sw.keyword], [24, sw.fg]]));
    b.append(preview, el("span", "theme-card-name", opt.textContent));
    b.addEventListener("click", () => {
      if (select.value === id) return;
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      mark();
    });
    return b;
  }

  function mark() {
    if (!grid || !select) return;
    const current = window.app.config?.editorTheme || select.value;
    for (const b of grid.querySelectorAll(".theme-card")) {
      const on = b.dataset.theme === current;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  function render() {
    queued = false;
    if (!select || !grid) return;
    grid.replaceChildren();
    const row = el("div", "theme-cards");
    for (const o of select.querySelectorAll("option")) row.append(card(o));
    grid.append(row);
    mark();
  }

  const later = () => {
    if (queued) return;
    queued = true;
    setTimeout(render, 0);
  };

  function wire() {
    select = document.getElementById("cfg-editortheme");
    if (!select || grid) return;
    grid = el("div", "theme-grid");
    grid.id = "editor-theme-grid";
    const item = select.closest(".setting-item");
    item.classList.add("has-theme-grid");
    item.after(grid);
    select.classList.add("is-replaced");
    select.tabIndex = -1;
    new MutationObserver(later).observe(select, { childList: true, subtree: true });
    select.addEventListener("change", mark);
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "editorTheme") mark(); });
    render();
  }

  window.app.themePicker = { render, cards: () => [...(grid?.querySelectorAll(".theme-card") || [])].map((b) => ({ id: b.dataset.theme, name: b.textContent, on: b.classList.contains("is-on") })) };

  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
