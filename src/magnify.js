(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const SPAN = 9;
  const WIDTH = 420;

  let box = null;
  let minimap = null;
  let scheduled = false;
  let pending = null;
  let lastLine = -1;
  let token = 0;

  function config() {
    return window.app.config || {};
  }

  function ensureBox() {
    if (box && box.isConnected) return box;

    box = document.createElement("div");
    box.className = "minimap-zoom";
    box.innerHTML = '<div class="minimap-zoom-head"></div><div class="minimap-zoom-body"></div>';
    document.querySelector(".editor-card")?.appendChild(box);
    return box;
  }

  function editorFor(node) {
    return (window.app.editors?.() || []).find((e) => e.getDomNode()?.contains(node)) || window.editor;
  }

  function lineAt(event) {
    const editor = editorFor(minimap);
    const model = editor?.getModel?.();
    if (!model || !minimap) return 0;

    const rect = minimap.getBoundingClientRect();
    if (!rect.height) return 0;

    const total = model.getLineCount();
    const y = event.clientY;
    const clamp = (n) => Math.max(1, Math.min(total, Math.round(n)));

    const slider = minimap.querySelector(".minimap-slider");
    const ranges = editor.getVisibleRanges?.() || [];

    if (slider && ranges.length) {
      const sRect = slider.getBoundingClientRect();
      const first = ranges[0].startLineNumber;
      const last = ranges[ranges.length - 1].endLineNumber;
      const span = Math.max(1, last - first + 1);

      if (sRect.height > 2 && sRect.height < rect.height - 2) {
        const perPixel = span / sRect.height;
        return clamp(first + (y - sRect.top) * perPixel);
      }
    }

    return clamp(((y - rect.top) / rect.height) * total);
  }

  async function paint(line) {
    const model = editorFor(minimap)?.getModel?.();
    if (!model) return;

    const total = model.getLineCount();
    const from = Math.max(1, line - SPAN);
    const to = Math.min(total, line + SPAN);

    const head = box.querySelector(".minimap-zoom-head");
    const body = box.querySelector(".minimap-zoom-body");
    head.textContent = "line " + line + " / " + total;

    const text = [];
    for (let n = from; n <= to; n++) text.push(model.getLineContent(n));

    const mine = ++token;
    let html;
    try {
      html = await monaco.editor.colorize(text.join("\n"), model.getLanguageId(), {
        tabSize: model.getOptions?.().tabSize || 2,
      });
    } catch (_) {
      html = text.map((t) => t.replace(/[<>&]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[ch]))).join("<br>");
    }
    if (mine !== token) return;

    const rows = html.split(/<br\/?>/);
    body.innerHTML = "";

    for (let i = 0; i < rows.length && from + i <= to; i++) {
      const row = document.createElement("div");
      row.className = "minimap-zoom-line" + (from + i === line ? " is-current" : "");

      const num = document.createElement("span");
      num.className = "minimap-zoom-num";
      num.textContent = from + i;

      const code = document.createElement("span");
      code.className = "minimap-zoom-code";
      code.innerHTML = rows[i] || "&nbsp;";

      row.append(num, code);
      body.appendChild(row);
    }
  }

  function place(event) {
    const card = document.querySelector(".editor-card");
    if (!card) return;

    const cardRect = card.getBoundingClientRect();
    const mapRect = minimap.getBoundingClientRect();
    const height = box.offsetHeight || 220;

    let top = event.clientY - cardRect.top - height / 2;
    top = Math.max(8, Math.min(cardRect.height - height - 8, top));

    box.style.top = top + "px";
    box.style.left = Math.max(8, mapRect.left - cardRect.left - WIDTH - 10) + "px";
    box.style.width = WIDTH + "px";
  }

  function onMove(event) {
    if (config().minimap === false || config().minimapZoom === false) return hide();

    pending = { clientY: event.clientY, clientX: event.clientX };
    if (scheduled) return;
    scheduled = true;

    const run = () => {
      scheduled = false;
      const event2 = pending;
      if (!event2) return;

      const line = lineAt(event2);
      if (!line) return;

      ensureBox();
      box.classList.add("open");
      place(event2);
      if (line !== lastLine) {
        lastLine = line;
        paint(line);
      }
    };

    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function hide() {
    lastLine = -1;
    pending = null;
    if (box) box.classList.remove("open");
  }

  function onClick(event) {
    if (event.button !== 0 || event.target.closest?.(".minimap-slider")) return;
    const line = lineAt(event);
    const editor = editorFor(minimap);
    if (!line || !editor) return;
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column: 1 });
    editor.focus();
  }

  function watch() {
    const host = document.getElementById("editor-groups") || document.getElementById("monaco-container");
    if (!host) return;

    const within = (event) => event.target.closest?.(".minimap");

    host.addEventListener("mousemove", (event) => {
      const found = within(event);
      if (!found) { if (minimap) hide(); return; }
      minimap = found;
      onMove(event);
    });
    host.addEventListener("mouseleave", hide);
    host.addEventListener("mousedown", (event) => {
      const found = within(event);
      if (!found) return;
      minimap = found;
      onClick(event);
    }, true);
    window.app.minimapZoomReady = true;
  }

  document.addEventListener("cooper:editor-ready", () => setTimeout(watch, 120), { once: true });
  window.app.hideMinimapZoom = hide;
  window.app.minimapZoomBuild = "zoom-v1";
})();
