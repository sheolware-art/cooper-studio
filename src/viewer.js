(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 14) || "";

  const HEX_BYTES = 64 * 1024;
  const HEAD_BYTES = 256 * 1024;
  const EDITOR_LIMIT = 64 * 1024 * 1024;
  const MEDIA_LIMIT = 200 * 1024 * 1024;

  function dropMediaUrl(st) {
    const old = st.mediaUrl;
    st.mediaUrl = null;
    if (old) setTimeout(() => URL.revokeObjectURL(old), 3000);
  }

  function stopMedia(box) {
    for (const m of box.querySelectorAll("audio, video")) {
      try { m.pause(); } catch (_) {}
    }
  }

  const states = new Map();
  let token = 0;

  function defaultPane() {
    return document.querySelector('.editor-group[data-group="0"]') || document.querySelector(".split-container");
  }

  function stateFor(opts = {}) {
    const pane = opts.pane || defaultPane();
    if (!pane) return null;
    let st = states.get(pane);
    if (!st) {
      st = { pane, host: null, current: null, pending: null, timer: 0, mediaUrl: null, editor: null };
      states.set(pane, st);
    }
    if (opts.editor) st.editor = opts.editor;
    return st;
  }

  const editorOf = (st) => st.editor || window.editor;

  function syncBodyFlag() {
    document.body.classList.toggle("viewer-on", [...states.values()].some((s) => s.host && !s.host.hidden));
  }

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    const units = ["KB", "MB", "GB", "TB"];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + " " + units[i];
  }
  window.app.formatBytes = formatBytes;

  function urlOf(path, bust) {
    const base = TA().core.convertFileSrc(path, "cooperfile");
    return bust ? base + "?v=" + bust : base;
  }

  async function head(path, bytes) {
    const res = await fetch(urlOf(path, Date.now()), { headers: { Range: "bytes=0-" + (bytes - 1) } });
    if (!res.ok && res.status !== 206) throw new Error("read failed (" + res.status + ")");
    return new Uint8Array(await res.arrayBuffer());
  }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function ensureHost(st) {
    if (st.host && st.host.isConnected) return st.host;
    st.host = el("div", "viewer");
    if (st.pane === defaultPane()) st.host.id = "viewer-host";
    st.host.hidden = true;
    st.pane.appendChild(st.host);
    return st.host;
  }

  async function openExternal(path) {
    try { await TA().core.invoke("open_path", { path }); }
    catch (err) { toast("Could not open it: " + (err?.message || err), "err", 6000); }
  }

  function actionButton(label, iconName, run) {
    const b = el("button", "viewer-btn");
    b.type = "button";
    b.innerHTML = icon(iconName, 13);
    b.append(document.createTextNode(label));
    b.addEventListener("click", run);
    return b;
  }

  function header(entry, meta, extra = []) {
    const bar = el("div", "viewer-bar");
    const ic = el("i", "ic viewer-icon");
    ic.innerHTML = (window.Icons?.file ? window.Icons.file(entry.name, 16) : window.Icons?.svg(window.Icons.forFile(entry.name), 16)) || "";
    const title = el("span", "viewer-title", entry.name);
    const info = el("span", "viewer-meta", meta);
    const actions = el("span", "viewer-actions");
    for (const b of extra) actions.append(b);
    actions.append(actionButton("Open with system app", "folder-open", () => openExternal(entry.path)));
    bar.append(ic, title, info, actions);
    return bar;
  }

  function problem(text, entry) {
    const box = el("div", "viewer-note");
    box.append(el("div", null, text));
    const b = actionButton("Open with system app", "folder-open", () => openExternal(entry.path));
    b.classList.add("primary");
    box.append(b);
    return box;
  }

  function showImage(entry, body, bar, bust) {
    const stage = el("div", "viewer-stage viewer-checker is-fit");
    const img = el("img", "viewer-image");
    img.alt = entry.name;
    img.draggable = false;
    img.src = urlOf(entry.path, bust);
    img.addEventListener("load", () => {
      bar.querySelector(".viewer-meta").textContent =
        img.naturalWidth + " × " + img.naturalHeight + " px · " + formatBytes(entry.size);
    });
    img.addEventListener("error", () => body.replaceChildren(problem("This image could not be shown.", entry)));
    stage.addEventListener("click", () => stage.classList.toggle("is-fit"));
    stage.title = "Click to switch between fit and actual size";
    stage.append(img);
    body.append(stage);
  }

  function showPdf(entry, body, bust) {
    const frame = el("iframe", "viewer-frame");
    frame.src = urlOf(entry.path, bust);
    frame.title = entry.name;
    body.append(frame);
  }

  async function showMedia(st, entry, body, bar, kind, bust, my) {
    if (entry.size > MEDIA_LIMIT) {
      body.append(problem("This " + kind + " is " + formatBytes(entry.size) + ", too large to play here.", entry));
      return;
    }
    let src;
    try {
      const res = await fetch(urlOf(entry.path, bust || Date.now()));
      if (!res.ok) throw new Error("read failed (" + res.status + ")");
      const blob = await res.blob();
      if (st.current?.token !== my) return;
      dropMediaUrl(st);
      st.mediaUrl = URL.createObjectURL(blob);
      src = st.mediaUrl;
    } catch (err) {
      if (st.current?.token === my) body.append(problem("Could not read the file: " + (err?.message || err), entry));
      return;
    }
    const stage = el("div", "viewer-stage viewer-media");
    const media = el(kind);
    media.controls = true;
    media.preload = "metadata";
    media.src = src;
    media.className = "viewer-" + kind;
    media.addEventListener("loadedmetadata", () => {
      const d = media.duration;
      const time = Number.isFinite(d) ? Math.floor(d / 60) + ":" + String(Math.floor(d % 60)).padStart(2, "0") : "";
      const dims = kind === "video" && media.videoWidth ? media.videoWidth + " × " + media.videoHeight + " · " : "";
      bar.querySelector(".viewer-meta").textContent = dims + (time ? time + " · " : "") + formatBytes(entry.size);
    });
    media.addEventListener("error", () => {
      body.replaceChildren(problem("This " + kind + " format cannot be played here (the system may lack its codec).", entry));
    });
    stage.append(media);
    body.append(stage);
  }

  async function showFont(st, entry, body, bust, my) {
    const family = "cooper-preview-" + my;
    try {
      const face = new FontFace(family, "url(" + JSON.stringify(urlOf(entry.path, bust)) + ")");
      await face.load();
      if (st.current?.token !== my) return;
      document.fonts.add(face);
    } catch (_) {
      if (st.current?.token === my) body.replaceChildren(problem("This font could not be loaded.", entry));
      return;
    }
    const sheet = el("div", "viewer-font");
    sheet.style.fontFamily = "'" + family + "', sans-serif";
    sheet.append(el("div", "viewer-font-glyphs", "ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ\nabcçdefgğhıijklmnoöprsştuüvyz\n0123456789 !?&@#%(){}[]<>=+-*/"));
    for (const size of [12, 16, 24, 36, 56]) {
      const line = el("div", "viewer-font-line", "Pijamalı hasta yağız şoföre çabucak güvendi. The quick brown fox jumps over the lazy dog.");
      line.style.fontSize = size + "px";
      line.dataset.size = size + "px";
      sheet.append(line);
    }
    body.append(sheet);
  }

  function hexDump(bytes) {
    const out = [];
    const hex = (n) => n.toString(16).padStart(2, "0");
    for (let off = 0; off < bytes.length; off += 16) {
      const row = bytes.subarray(off, off + 16);
      let h = "";
      let a = "";
      for (let i = 0; i < 16; i++) {
        if (i < row.length) {
          h += hex(row[i]) + (i === 7 ? "  " : " ");
          a += row[i] >= 32 && row[i] < 127 ? String.fromCharCode(row[i]) : "·";
        } else {
          h += i === 7 ? "    " : "   ";
        }
      }
      out.push(off.toString(16).padStart(8, "0") + "  " + h + " " + a);
    }
    return out.join("\n");
  }

  async function showHex(st, entry, body, bar, my) {
    let bytes;
    try { bytes = await head(entry.path, HEX_BYTES); }
    catch (err) { body.replaceChildren(problem("Could not read the file: " + (err?.message || err), entry)); return; }
    if (st.current?.token !== my) return;
    bar.querySelector(".viewer-meta").textContent = "binary · " + formatBytes(entry.size) +
      (entry.size > bytes.length ? " · first " + formatBytes(bytes.length) + " shown" : "");
    const pre = el("pre", "viewer-text viewer-hex", hexDump(bytes));
    body.append(pre);
  }

  async function showLarge(st, entry, body, bar, my) {
    let bytes;
    try { bytes = await head(entry.path, HEAD_BYTES); }
    catch (err) { body.replaceChildren(problem("Could not read the file: " + (err?.message || err), entry)); return; }
    if (st.current?.token !== my) return;
    if (bytes.includes(0)) {
      entry.viewer = "hex";
      window.app.refreshStatusBar?.();
      bar.remove();
      return draw(st, entry, { reload: true });
    }
    let text = new TextDecoder("utf-8").decode(bytes);
    if (entry.size > bytes.length) {
      const cut = text.lastIndexOf("\n");
      if (cut > 0) text = text.slice(0, cut + 1);
    }
    const note = el("div", "viewer-banner",
      entry.size > EDITOR_LIMIT
        ? "This file is " + formatBytes(entry.size) + ", too large for the editor. Its start is shown read-only."
        : "This file is " + formatBytes(entry.size) + ". Its start is shown read-only; open it in the editor to edit it (editing large files can be slow).");
    body.append(note, el("pre", "viewer-text", text));
  }

  function show(entry, opts = {}) {
    const st = stateFor(opts);
    if (!st) return;
    const box = ensureHost(st);
    editorOf(st)?.updateOptions({ readOnly: true });
    box.hidden = false;
    syncBodyFlag();
    if (st.current?.path !== entry.path) stopMedia(box);
    st.pending = { entry, opts: { ...opts, reload: opts.reload || st.pending?.opts.reload } };
    clearTimeout(st.timer);
    st.timer = setTimeout(() => {
      const p = st.pending;
      st.pending = null;
      if (p) draw(st, p.entry, p.opts);
    }, 60);
  }

  async function draw(st, entry, opts = {}) {
    const box = ensureHost(st);
    if (!opts.reload && st.current?.path === entry.path && st.current.kind === entry.viewer && !box.hidden && box.childElementCount) return;

    const my = ++token;
    st.current = { path: entry.path, kind: entry.viewer, token: my };
    const bust = opts.reload ? String(Date.now()) : "";

    editorOf(st)?.updateOptions({ readOnly: true });
    box.hidden = false;
    syncBodyFlag();
    stopMedia(box);
    window.app.terminalDock?.release(box);
    box.replaceChildren();
    box.dataset.kind = entry.viewer;
    if (entry.viewer === "terminal") {
      if (window.app.terminalDock) box.append(window.app.terminalDock.mount());
      window.app.refreshStatusBar?.();
      return;
    }

    const extra = [];
    if (entry.viewer === "large" && entry.size <= EDITOR_LIMIT) {
      extra.push(actionButton("Open in editor", "file-code", () => window.app.openFile(entry.path, { force: true })));
    }
    const bar = header(entry, formatBytes(entry.size), extra);
    const body = el("div", "viewer-body");
    box.append(bar, body);

    const kind = entry.viewer;
    if (kind === "image") showImage(entry, body, bar, bust);
    else if (kind === "pdf") showPdf(entry, body, bust);
    else if (kind === "audio" || kind === "video") await showMedia(st, entry, body, bar, kind, bust, my);
    else if (kind === "font") await showFont(st, entry, body, bust, my);
    else if (kind === "large") await showLarge(st, entry, body, bar, my);
    else if (kind === "notebook") await window.app.notebook.render(st, entry, body, bar, my);
    else await showHex(st, entry, body, bar, my);
    window.app.refreshStatusBar?.();
  }

  function hide(pane) {
    const st = states.get(pane || defaultPane());
    if (!st || !st.host || st.host.hidden) { syncBodyFlag(); return; }
    token++;
    st.current = null;
    clearTimeout(st.timer);
    st.pending = null;
    stopMedia(st.host);
    dropMediaUrl(st);
    window.app.terminalDock?.release(st.host);
    st.host.replaceChildren();
    st.host.hidden = true;
    syncBodyFlag();
    editorOf(st)?.updateOptions({ readOnly: false });
  }

  function forget(pane) {
    hide(pane);
    const st = states.get(pane);
    st?.host?.remove();
    states.delete(pane);
  }

  window.app.viewer = { show, hide, forget, current: (pane) => states.get(pane || defaultPane())?.current || null };
  window.app.viewerBuild = "viewer-v1";
})();
