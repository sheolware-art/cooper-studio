

(function () {
  "use strict";

  window.ui = window.ui || {};
  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const el = (id) => document.getElementById(id);
  const log = (t, kind) => window.ui.log?.(t, kind);
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);

  const MAX_TABS = 8;
  const LONG_COMMAND_MS = 15000;
  const sessions = [];
  let activeId = 0;
  let nextId = 1;

  function makeSession(title) {
    if (sessions.length >= MAX_TABS) { toast("At most " + MAX_TABS + " tabs", "warn"); return active(); }

    const id = nextId++;
    const view = document.createElement("div");
    view.className = "term-view";
    view.dataset.id = String(id);
    const pane = document.createElement("div");
    pane.className = "term-pane";
    pane.dataset.id = String(id);
    view.appendChild(pane);
    el("output-content")?.appendChild(view);
    view.addEventListener("mousedown", () => { if (split.on && activeId !== id) setActive(id); });

    const s = {
      id, pane, view,
      title: title || "shell " + id,
      cwd: null, shell: null, history: [], historyAt: 0, historyKey: null,
      running: null, desktopRun: false, pt: null,
    };
    historyOf(s);
    sessions.push(s);
    s.pane.addEventListener("contextmenu", (e) => outputMenu(e, s));
    setActive(id);
    if (restoreTabs.done) saveTabs();
    window.ui.logTo?.(pane, "Cooper Studio terminal ready.", "info");
    return s;
  }

  function active() {
    return sessions.find((s) => s.id === activeId) || sessions[0] || null;
  }

  const MAX_SPLIT = 4;
  const split = { on: false, ids: [], rows: false, cast: false };

  function castTargets(ses) {
    if (!split.on || !split.cast) return [];
    return visible().filter((x) => x !== ses);
  }

  function visible() {
    if (!split.on) return [active()].filter(Boolean);
    return split.ids.map((id) => sessions.find((s) => s.id === id)).filter(Boolean);
  }

  function showViews() {
    const shown = visible();
    const out = el("output-content");
    out?.classList.toggle("is-split", split.on);
    out?.classList.toggle("is-stacked", split.on && split.rows);
    out?.classList.toggle("is-cast", split.on && split.cast);
    for (const s of sessions) {
      s.view.style.display = shown.includes(s) ? "" : "none";
      s.view.classList.toggle("is-active", split.on && s.id === activeId);
    }
    if (split.on && out) {
      for (const s of shown) out.appendChild(s.view);
    }
    PTY()?.applyView();
  }

  function afterSplit() {
    showViews();
    renderTabs();
    paintPrompt();
    saveTabs();
    requestAnimationFrame(() => {
      PTY()?.resizeAll?.();
      window.ui.termFollow?.();
      const s = active();
      if (s?.pt?.live) PTY().focusLive(s);
      else focusLine();
    });
  }

  function freeSession(except) {
    return sessions.find((s) => !except.includes(s.id) && !s.running && !s.pt?.live);
  }

  function addSplit() {
    const base = active();
    if (!base) return;
    if (split.on && split.ids.length >= MAX_SPLIT) { toast("At most " + MAX_SPLIT + " terminals side by side", "warn"); return; }
    const taken = split.on ? split.ids : [base.id];
    let next = freeSession(taken);
    if (!next) {
      if (sessions.length >= MAX_TABS) { toast("At most " + MAX_TABS + " tabs", "warn"); return; }
      const keep = { on: split.on, ids: split.ids.slice(), active: activeId };
      next = makeSession();
      split.on = keep.on;
      split.ids = keep.ids;
      activeId = keep.active;
    }
    if (!split.on) { split.on = true; split.ids = [base.id]; }
    const at = split.ids.indexOf(activeId);
    split.ids.splice(at < 0 ? split.ids.length : at + 1, 0, next.id);
    activeId = next.id;
    afterSplit();
  }

  function unsplitOne(id) {
    if (!split.on || !split.ids.includes(id)) return;
    split.ids = split.ids.filter((x) => x !== id);
    if (split.ids.length < 2) { split.on = false; split.ids = []; split.cast = false; }
    else if (activeId === id) activeId = split.ids[0];
    afterSplit();
  }

  function setSplit(on) {
    if (on === split.on) return;
    if (on) { addSplit(); return; }
    split.on = false;
    split.ids = [];
    split.cast = false;
    afterSplit();
  }

  function setCast(on) {
    split.cast = !!on && split.on;
    renderTabs();
    showViews();
    if (split.cast) toast("Commands and keys now go to all " + visible().length + " split terminals", "info", 3000);
  }

  function setStacked(rows) {
    split.rows = !!rows;
    afterSplit();
  }

  window.ui.toggleTerminal = function () {
    if (window.app.terminalDock?.docked()) { window.app.terminalDock.show(); return; }
    window.ui.toggleBottomPanel("terminal");
    requestAnimationFrame(() => {
      if (!panelOpen()) { window.editor?.focus?.(); return; }
      const s = active();
      if (s?.pt?.live) PTY().focusLive(s);
      else focusLine();
    });
  };

  function setActive(id) {
    const picked = sessions.find((x) => x.id === id);
    if (picked?.bell) { picked.bell = false; clearTimeout(picked.bellTimer); }
    if (split.on && !split.ids.includes(id)) {
      const slot = split.ids.indexOf(activeId);
      split.ids[slot < 0 ? 1 : slot] = id;
    }
    activeId = id;
    showViews();
    renderTabs();
    syncControls();
    paintPrompt();
    const s = active();
    if (panelOpen()) wake(s);
    if (s?.pt?.live) PTY().focusLive(s);
    else focusLine();
  }

  async function closeSession(id) {
    const s = sessions.find((x) => x.id === id);
    if (!s) return;
    if (s.running) {
      const ok = await window.ui.confirm(s.title + " is still running. Stop it and close the tab?", "Stop and close");
      if (!ok) return;
    }
    const cmd = s.running;
    PTY()?.kill(s);
    if (cmd) { s.running = null; cmd.resolve?.(); }
    s.desktopRun = false;
    syncSuppress();

    window.ui.termDrop?.(s.pane);
    s.view.remove();
    sessions.splice(sessions.indexOf(s), 1);
    saveOutputs();
    if (split.on && split.ids.includes(id)) {
      split.ids = split.ids.filter((x) => x !== id);
      if (split.ids.length < 2) { split.on = false; split.ids = []; split.cast = false; }
      else if (activeId === id) activeId = split.ids[0];
      showViews();
    }
    saveTabs();
    if (!sessions.length) { makeSession(); return; }
    if (activeId === id) setActive(sessions[sessions.length - 1].id);
    else renderTabs();
  }

  function renderTabs() {
    const strip = el("term-tabs");
    if (!strip) return;
    const sig = JSON.stringify([activeId, split.on, split.rows, split.cast, split.ids, sessions.map((s) => [s.id, s.title, !!s.named, !!s.running, s.program || "", !!s.bell, s.color || "", s.icon || ""])]);
    if (strip.dataset.sig === sig && strip.childElementCount && !dragTab) return;
    strip.dataset.sig = sig;
    strip.innerHTML = "";

    for (const s of sessions) {
      const tab = document.createElement("div");
      tab.className = "term-tab" + (s.id === activeId ? " active" : "") + (s.running ? " busy" : "") + (split.on && split.ids.includes(s.id) ? " in-split" : "");
      tab.addEventListener("click", () => setActive(s.id));
      tab.addEventListener("contextmenu", (e) => tabMenu(e, s));

      if (s.color) tab.style.setProperty("--tab-color", s.color);
      tab.classList.toggle("has-color", !!s.color);
      if (s.icon || s.color) {
        const ic = document.createElement("i");
        ic.className = "term-tab-ic";
        ic.innerHTML = window.Icons?.svg?.(s.icon || "terminal", 11) || "";
        tab.appendChild(ic);
      }
      const name = document.createElement("span");
      name.textContent = s.title;
      const proc = s.running && s.program && s.program !== String(s.title).split(/\s+/)[0] ? s.program : "";
      name.title = (s.named ? s.title : s.title + " · double-click to rename") + (s.program && s.running ? "\nRunning: " + s.program : "");
      tab.appendChild(name);
      if (proc) {
        const p = document.createElement("em");
        p.className = "term-tab-proc";
        p.textContent = proc;
        tab.appendChild(p);
      }
      if (s.bell) {
        const b = document.createElement("i");
        b.className = "term-tab-bell";
        b.title = "The program rang the bell";
        b.innerHTML = window.Icons?.svg?.("bell", 11) || "";
        tab.appendChild(b);
      }
      tab.addEventListener("dblclick", (e) => { e.preventDefault(); renameInline(s, tab, name); });
      tab.draggable = true;
      tab.addEventListener("dragstart", (e) => {
        dragTab = s;
        tab.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(s.id));
      });
      tab.addEventListener("dragend", () => { dragTab = null; strip.dataset.sig = ""; renderTabs(); });
      tab.addEventListener("dragover", (e) => {
        if (!dragTab || dragTab === s) return;
        e.preventDefault();
        const r = tab.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        tab.classList.toggle("drop-before", !after);
        tab.classList.toggle("drop-after", after);
      });
      tab.addEventListener("dragleave", () => tab.classList.remove("drop-before", "drop-after"));
      tab.addEventListener("drop", (e) => {
        if (!dragTab || dragTab === s) return;
        e.preventDefault();
        const r = tab.getBoundingClientRect();
        moveTab(dragTab, s, e.clientX > r.left + r.width / 2);
      });

      if (sessions.length > 1) {
        const x = document.createElement("button");
        x.className = "term-tab-close";
        x.title = "Close";
        x.textContent = "×";
        x.addEventListener("click", (e) => { e.stopPropagation(); closeSession(s.id); });
        tab.appendChild(x);
      }
      strip.appendChild(tab);
    }

    const tools = document.createElement("span");
    tools.className = "term-tab-tools";
    strip.appendChild(tools);
    const add = document.createElement("button");
    add.className = "term-tab-add";
    add.title = "New terminal";
    add.textContent = "+";
    add.addEventListener("click", () => makeSession());
    tools.appendChild(add);

    const tool = (cls, icon, title, run) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.title = title;
      b.innerHTML = window.Icons?.svg?.(icon, 13) || "⫼";
      b.addEventListener("click", run);
      tools.appendChild(b);
      return b;
    };
    const full = split.on && split.ids.length >= MAX_SPLIT;
    const cut = tool("term-tab-split" + (split.on ? " is-on" : ""), split.rows ? "split-rows" : "split",
      full ? "At most " + MAX_SPLIT + " terminals side by side" : "Split: add a terminal " + (split.rows ? "below" : "beside") + " (Ctrl+Shift+5)", () => addSplit());
    cut.disabled = full;
    if (split.on) {
      tool("term-tab-dir", split.rows ? "split" : "split-rows", split.rows ? "Put the split terminals side by side" : "Stack the split terminals", () => setStacked(!split.rows));
      tool("term-tab-join", "split-join", "Show one terminal", () => setSplit(false));
      const cast = tool("term-tab-cast" + (split.cast ? " is-on" : ""), "broadcast", split.cast ? "Typing goes to every split terminal · click to type in one only" : "Type in every split terminal at once", () => setCast(!split.cast));
      cast.setAttribute("aria-pressed", String(split.cast));
    }
  }

  function histKey() {
    return "cooper.term.history:" + (ex()?.root?.() || "global");
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(histKey());
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.slice(-200) : [];
    } catch (_) { return []; }
  }

  function saveHistory(list) {
    try { localStorage.setItem(histKey(), JSON.stringify(list.slice(-200))); } catch (_) {}
  }

  function historyOf(s) {
    const key = histKey();
    if (s.historyKey !== key) {
      s.historyKey = key;
      s.history = loadHistory();
      s.historyAt = s.history.length;
    }
    return s.history;
  }

  async function completePath(input, ses) {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const head = value.slice(0, caret);
    const tail = value.slice(caret);

    const token = (/([^\s]*)$/.exec(head) || ["", ""])[1];
    const cut = Math.max(token.lastIndexOf("/"), token.lastIndexOf("\\"));
    const dirPart = cut >= 0 ? token.slice(0, cut + 1) : "";
    const prefix = cut >= 0 ? token.slice(cut + 1) : token;

    const base = workDir(ses);
    if (!base) return;

    let dir = base;
    if (dirPart) {
      dir = /^([a-zA-Z]:[\\/]|[\\/])/.test(dirPart) ? dirPart : fsx().joinPath(base, dirPart);
    }

    let entries;
    try { entries = await fsx().readDir(dir); } catch (_) { return; }

    const hits = entries
      .filter((e) => e.name.toLowerCase().startsWith(prefix.toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!hits.length) return;

    let completion;
    if (hits.length === 1) {
      completion = hits[0].name + (hits[0].isDirectory ? "/" : "");
    } else {
      let common = hits[0].name;
      for (const h of hits) {
        let i = 0;
        while (i < common.length && i < h.name.length && common[i].toLowerCase() === h.name[i].toLowerCase()) i++;
        common = common.slice(0, i);
      }
      completion = common;
      if (common.length === prefix.length) {
        logTo(ses, hits.slice(0, 40).map((h) => h.name + (h.isDirectory ? "/" : "")).join("   "), "dim");
      }
    }

    const newHead = head.slice(0, head.length - token.length) + dirPart + completion;
    input.value = newHead + tail;
    const at = newHead.length;
    input.setSelectionRange?.(at, at);
  }

  function bottomButton() {
    const scroller = el("output-content");
    if (!scroller || bottomButton.done) return;
    bottomButton.done = true;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "term-bottom";
    btn.title = "Back to bottom";
    btn.textContent = "↓";
    btn.addEventListener("click", () => {
      if (window.ui.termFollow) window.ui.termFollow();
      else scroller.scrollTop = scroller.scrollHeight;
      btn.classList.remove("show");
    });
    scroller.parentNode?.appendChild(btn);

    scroller.addEventListener("scroll", () => {
      const away = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      btn.classList.toggle("show", away > 80);
    });
  }

  async function pasteGuard(event, ses, input) {
    const text = (event.clipboardData?.getData("text") || "").replace(/\r\n?/g, "\n");
    if (!text.includes("\n")) return;

    event.preventDefault();
    const body = text.replace(/^\n+/, "").replace(/\s+$/, "");
    if (!body.trim()) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;

    if (!body.includes("\n")) {
      input.value = input.value.slice(0, start) + body + input.value.slice(end);
      const at = start + body.length;
      input.setSelectionRange?.(at, at);
      input.dispatchEvent(new Event("input"));
      return;
    }

    if (ses?.running && !ses.pt?.live) {
      for (const line of body.split("\n")) PTY().write(ses, line + "\r");
      input.value = "";
      return;
    }

    const head = input.value.slice(0, start) + body;
    openMulti(head + input.value.slice(end), head.length);
  }

  const multi = { el: null };

  function multiOpen() {
    return !!multi.el && multi.el.style.display !== "none";
  }

  function focusLine() {
    if (multiOpen()) multi.el.focus();
    else el("term-input")?.focus();
  }

  function fitMulti() {
    const box = multi.el;
    if (!box) return;
    box.style.height = "auto";
    const line = parseFloat(getComputedStyle(box).lineHeight) || 18;
    box.style.height = Math.min(box.scrollHeight + 2, line * 12 + 8) + "px";
  }

  function openMulti(text, caret) {
    const input = el("term-input");
    if (!input) return;
    if (!multi.el) {
      const box = document.createElement("textarea");
      box.id = "term-multi";
      box.className = "term-multi";
      box.rows = 1;
      box.spellcheck = false;
      box.setAttribute("autocomplete", "off");
      box.style.display = "none";
      box.title = "Enter runs every line as one command · Shift+Enter adds a line · Esc cancels";
      input.insertAdjacentElement("afterend", box);
      box.addEventListener("input", fitMulti);
      box.addEventListener("keydown", (e) => multiKey(e, box));
      multi.el = box;
    }
    const box = multi.el;
    window.app.termLine?.close();
    clearSuggestion();
    input.value = "";
    input.style.display = "none";
    box.style.display = "";
    box.value = text;
    el("term-section")?.classList.add("has-multi");
    fitMulti();
    box.focus();
    const at = caret ?? text.length;
    box.setSelectionRange(at, at);
  }

  function closeMulti(keep) {
    if (!multiOpen()) return;
    const input = el("term-input");
    const text = multi.el.value;
    multi.el.value = "";
    multi.el.style.display = "none";
    el("term-section")?.classList.remove("has-multi");
    input.style.display = "";
    if (keep && !text.includes("\n")) input.value = text;
    input.focus();
    input.dispatchEvent(new Event("input"));
  }

  function multiKey(e, box) {
    if (e.isComposing) return;
    const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey) {
      e.preventDefault();
      const line = box.value.replace(/^\n+/, "").replace(/\s+$/, "");
      if (!line.trim()) return;
      closeMulti(false);
      submit(active(), line);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeMulti(true);
    } else if (e.ctrlKey && !e.altKey && !e.shiftKey && lower === "c" && box.selectionStart === box.selectionEnd) {
      e.preventDefault();
      closeMulti(false);
    } else if (e.key === "Backspace" && !box.value) {
      e.preventDefault();
      closeMulti(false);
    }
  }

  window.app.termMulti = { open: (text) => openMulti(String(text ?? "")), close: () => closeMulti(false), isOpen: multiOpen };

  let dragTab = null;

  function moveTab(moving, target, after) {
    const from = sessions.indexOf(moving);
    if (from < 0) return;
    sessions.splice(from, 1);
    const at = sessions.indexOf(target) + (after ? 1 : 0);
    sessions.splice(at, 0, moving);
    if (split.on) split.ids.sort((a, b) => sessions.findIndex((x) => x.id === a) - sessions.findIndex((x) => x.id === b));
    showViews();
    renderTabs();
    saveTabs();
    saveOutputs();
  }

  function renameTo(s, value) {
    const clean = String(value || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (clean) { s.title = clean; s.named = true; }
    else { s.named = false; s.title = "shell " + s.id; }
    renderTabs();
    saveTabs();
  }

  function renameInline(s, tab, name) {
    const input = document.createElement("input");
    input.className = "term-tab-rename";
    input.value = s.named ? s.title : "";
    input.placeholder = s.title;
    input.spellcheck = false;
    name.replaceWith(input);
    tab.draggable = false;
    input.focus();
    input.select();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const strip = el("term-tabs");
      if (strip) strip.dataset.sig = "";
      if (keep) renameTo(s, input.value || (s.named ? "" : s.title));
      else renderTabs();
      focusLine();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("click", (e) => e.stopPropagation());
  }

  const TAB_COLORS = [
    ["Red", "#ff6b6b"], ["Orange", "#ffa94d"], ["Yellow", "#ffd166"], ["Green", "#63e6a4"],
    ["Cyan", "#5ccfff"], ["Blue", "#6ea8ff"], ["Purple", "#b197fc"], ["Pink", "#ff6bcb"],
  ];
  const TAB_ICONS = [
    ["Terminal", "terminal"], ["Run", "play"], ["Server", "dev"], ["Debug", "bug"], ["Tests", "flask"],
    ["Git", "git"], ["Install", "install"], ["AI", "sparkles"], ["Folder", "folder"],
    ["Python", "python"], ["JavaScript", "js"], ["Rust", "rust"],
  ];

  function setLook(s, look) {
    if ("color" in look) s.color = look.color || null;
    if ("icon" in look) s.icon = look.icon || null;
    renderTabs();
    saveTabs();
  }

  function colorMenu(x, y, s) {
    window.ui.menuAt(x, y, [
      { label: "No color", icon: "x", on: !s.color, run: () => setLook(s, { color: null }) },
      null,
      ...TAB_COLORS.map(([label, color]) => ({ label, icon: "swatch", color, on: s.color === color, run: () => setLook(s, { color }) })),
    ], { title: "Tab color · " + s.title, cls: "term-menu" });
  }

  function iconMenu(x, y, s) {
    window.ui.menuAt(x, y, [
      { label: "No icon", icon: "x", on: !s.icon, run: () => setLook(s, { icon: null }) },
      null,
      ...TAB_ICONS.map(([label, icon]) => ({ label, icon, on: s.icon === icon, run: () => setLook(s, { icon }) })),
    ], { title: "Tab icon · " + s.title, cls: "term-menu" });
  }

  function tabMenu(event, s) {
    event.preventDefault();
    const options = Object.keys(SHELLS).filter((k) => SHELLS[k].os === FAMILY && (!installedShells || installedShells.includes(k)));
    const key = (id) => window.app.keys?.label?.(id) || "";
    const useShell = (value) => {
      if ((s.shell || null) === value) return;
      s.shell = value;
      saveTabs();
      if (s.running) {
        toast("This tab switches to " + (value || "the default shell") + " after the running command", "info", 3500);
        s.restartShell = true;
        return;
      }
      PTY()?.kill(s);
      logTo(s, "shell: " + (value || "default"), "info");
      if (panelOpen()) wake(s);
      toast("This tab: " + (value || "default shell"), "ok", 2200);
    };
    const items = [
      { label: "Rename…", icon: "rename", keys: key("term.rename"), run: async () => {
        const v = await window.ui.prompt("Tab name (empty: name it after the last command)", s.named ? s.title : "", "Rename");
        if (v != null) renameTo(s, v);
      } },
      { label: "Color…", icon: "swatch", color: s.color || undefined, run: () => colorMenu(event.clientX, event.clientY, s) },
      { label: "Icon…", icon: s.icon || "terminal", run: () => iconMenu(event.clientX, event.clientY, s) },
      null,
      { label: "New terminal", icon: "plus", keys: key("term.new"), run: () => { const n = makeSession(); setActive(n.id); } },
      { label: "Claude Code (your Claude plan)", icon: "sparkles", run: () => window.app.aiConnect?.openClaudeCode?.() },
      (!split.on || split.ids.length < MAX_SPLIT) && { label: split.on ? "Add to the split" : "Split with another terminal", icon: "split", keys: key("term.split"), run: () => { setActive(s.id); addSplit(); } },
      split.on && split.ids.includes(s.id) && { label: "Take out of the split", icon: "split-join", run: () => unsplitOne(s.id) },
      split.on && { label: split.rows ? "Split side by side" : "Stack the split", icon: split.rows ? "split" : "split-rows", run: () => setStacked(!split.rows) },
      split.on && { label: "Show one terminal", icon: "split-join", run: () => setSplit(false) },
      window.app.terminalDock && (window.app.terminalDock.docked()
        ? { label: "Move back to the bottom panel", icon: "arrow-down", run: () => window.app.terminalDock.toPanel() }
        : { label: "Move into an editor tab", icon: "split", run: () => window.app.terminalDock.toEditor() }),
      s.running && { label: "Stop the running command", icon: "stop", keys: "Ctrl+C", run: () => stopSession(s) },
      null,
      { label: "Close", icon: "x", keys: key("term.close"), run: () => closeSession(s.id) },
      sessions.length > 1 && { label: "Close other tabs", icon: "x", run: async () => { for (const x of sessions.slice()) if (x !== s) await closeSession(x.id); } },
      null,
      { label: "Default shell (from settings)", icon: "terminal", on: (s.shell || null) === null, run: () => useShell(null) },
      ...options.map((k) => ({ label: SHELLS[k].label || k, icon: "terminal", on: (s.shell || null) === k, run: () => useShell(k) })),
    ];
    window.ui.menuAt(event.clientX, event.clientY, items.filter((x) => x !== false && x !== undefined), { title: s.title + " · " + (SHELLS[s.shell]?.label || s.shell || "default shell"), cls: "term-menu" });
  }

  const KEEP_FOLDERS = 24;
  const KEEP_OUTPUT_FOLDERS = 6;
  const USED_KEY = "cooper.term.used";

  function touchFolder() {
    const root = ex()?.root?.();
    if (!root) return;
    try {
      const map = JSON.parse(localStorage.getItem(USED_KEY) || "{}") || {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || "";
        const m = /^cooper\.term\.(?:history|tabs):(.+?)(?::out)?$/.exec(k);
        if (m && m[1] !== "global" && !(m[1] in map)) map[m[1]] = 0;
      }
      map[root] = Date.now();
      const roots = Object.keys(map).sort((a, b) => map[b] - map[a]);
      roots.forEach((r, i) => {
        if (i >= KEEP_OUTPUT_FOLDERS) localStorage.removeItem("cooper.term.tabs:" + r + ":out");
        if (i >= KEEP_FOLDERS) {
          localStorage.removeItem("cooper.term.tabs:" + r);
          localStorage.removeItem("cooper.term.history:" + r);
          delete map[r];
        }
      });
      localStorage.setItem(USED_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  window.app.termTouchFolder = touchFolder;

  function tabsKey() {
    return "cooper.term.tabs:" + (ex()?.root?.() || "global");
  }

  function saveTabs() {
    try {
      const list = sessions.map((s) => ({ title: s.title, named: !!s.named, cwd: s.cwd, shell: s.shell || null, color: s.color || null, icon: s.icon || null }));
      localStorage.setItem(tabsKey(), JSON.stringify(list.slice(0, MAX_TABS)));
    } catch (_) {}
  }

  const KEEP_CARDS = 30;
  const KEEP_BYTES = 150000;
  let outTimer = 0;

  function outKey() {
    return tabsKey() + ":out";
  }

  function saveOutputs() {
    clearTimeout(outTimer);
    outTimer = setTimeout(() => {
      try {
        if (window.app.config?.termRestore === false) { localStorage.removeItem(outKey()); return; }
        const root = ex()?.root?.() || "";
        localStorage.setItem(outKey(), JSON.stringify(sessions.slice(0, MAX_TABS).map((s) => (s.saved || []).filter((c) => (c.root || "") === root))));
      } catch (_) {}
    }, 400);
  }

  function keepCard(e) {
    const { card, command, cwd, code } = e.detail || {};
    if (!card || !command) return;
    const s = sessions.find((x) => x.pane.contains(card));
    if (!s) return;
    let text = card.querySelector(".term-card-body")?.innerText || "";
    if (text.length > 40000) text = "…\n" + text.slice(-40000);
    const took = card.querySelector(".term-card-time")?.textContent || "";
    s.saved = (s.saved || []).concat({ command, cwd, code: code ?? null, took, text, root: ex()?.root?.() || "" }).slice(-KEEP_CARDS);
    while (s.saved.length > 1 && JSON.stringify(s.saved).length > KEEP_BYTES) s.saved.shift();
    saveOutputs();
  }

  function restoreOutputs() {
    if (window.app.config?.termRestore === false) return;
    let list = [];
    try { list = JSON.parse(localStorage.getItem(outKey()) || "[]"); } catch (_) { return; }
    if (!Array.isArray(list)) return;
    list.forEach((cards, i) => {
      const s = sessions[i];
      if (!s || !Array.isArray(cards) || !cards.length || s.saved?.length) return;
      s.saved = cards.slice(-KEEP_CARDS);
      window.ui.logTo?.(s.pane, "Output from the last session", "info");
      for (const c of s.saved) {
        window.ui.termBegin?.(s.pane, { command: c.command, cwd: c.cwd || "" });
        if (c.text) window.ui.logTo?.(s.pane, c.text.replace(/\n?$/, "\n"), "out");
        window.ui.termEnd?.(s.pane, { code: c.code, took: c.took, restored: true });
      }
    });
  }

  function forgetOutput(s) {
    if (!s) return;
    s.saved = [];
    saveOutputs();
  }

  function restoreTabs() {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(tabsKey()) || "[]"); } catch (_) { return false; }
    if (!Array.isArray(list) || !list.length) { restoreOutputs(); return false; }
    if (list.length < 2) {
      const first = sessions[0];
      if (first && list[0]) { first.color = list[0].color || null; first.icon = list[0].icon || null; renderTabs(); }
      restoreOutputs();
      return false;
    }

    for (const item of list.slice(1)) {
      const s = makeSession(item.title);
      s.named = !!item.named;
      if (item.cwd) s.cwd = item.cwd;
      if (item.shell) s.shell = item.shell;
      s.color = item.color || null;
      s.icon = item.icon || null;
    }
    if (sessions[0] && list[0]) {
      const first = sessions[0];
      first.title = list[0].title || first.title;
      first.named = !!list[0].named;
      first.color = list[0].color || null;
      first.icon = list[0].icon || null;
      if (!first.pt) {
        first.cwd = list[0].cwd || null;
        first.shell = list[0].shell || null;
      }
    }
    setActive(sessions[0].id);
    restoreOutputs();
    return true;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied", "ok", 1800);
    } catch (_) {
      const box = document.createElement("textarea");
      box.value = text;
      box.style.position = "fixed";
      box.style.opacity = "0";
      document.body.appendChild(box);
      box.select();
      try { document.execCommand("copy"); toast("Copied", "ok", 1800); }
      catch (err) { toast("Could not copy", "err", 3000); }
      box.remove();
    }
  }

  async function saveOutput(s) {
    const text = s.pane.innerText || s.pane.textContent || "";
    if (!text.trim()) { toast("Nothing to save", "warn"); return; }

    try {
      const path = await TA()?.dialog?.save?.({
        title: "Save output",
        defaultPath: workDir(s) ? fsx().joinPath(workDir(s), "terminal.log") : "terminal.log",
        filters: [{ name: "Log", extensions: ["log", "txt"] }],
      });
      if (!path) return;
      await fsx().writeText(path, text);
      toast("Saved: " + fsx().baseName(path), "ok", 3000);
    } catch (err) {
      console.error("[Cooper] output save failed:", err);
      toast("Could not save", "err", 3500);
    }
  }

  function outputMenu(event, s) {
    event.preventDefault();
    const selection = String(window.getSelection?.() || "");
    const key = (id) => window.app.keys?.label?.(id) || "";
    const pasteToInput = async () => {
      const input = el("term-input");
      if (!input) return;
      let text = "";
      try { text = await window.app.readClipboard(); } catch (_) { toast("Could not reach the clipboard", "err", 2500); return; }
      const at = input.selectionStart ?? input.value.length;
      input.value = input.value.slice(0, at) + text + input.value.slice(input.selectionEnd ?? at);
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    window.ui.menuAt(event.clientX, event.clientY, [
      { label: "Copy", icon: "copy", keys: "Ctrl+C", run: () => copyText(selection), disabled: !selection.trim() },
      { label: "Paste", icon: "paste", keys: "Ctrl+V", run: pasteToInput },
      { label: "Copy all", icon: "copy", run: () => copyText(s.pane.innerText || s.pane.textContent || "") },
      null,
      { label: "Find…", icon: "search", keys: "Ctrl+F", run: () => findToggle(true) },
      { label: "Clear", icon: "broom", keys: key("term.clear"), run: () => window.ui.clearOutput() },
      { label: "Save to file…", icon: "save", run: () => saveOutput(s) },
      null,
      window.app.aiChat && { label: "Ask AI about this output", icon: "sparkles", run: () => { window.app.aiChat.open?.(); window.app.aiChat.focusInput?.("@terminal "); } },
      null,
      { label: "New terminal", icon: "plus", keys: key("term.new"), run: () => { const n = makeSession(); setActive(n.id); } },
      { label: "Claude Code (your Claude plan)", icon: "sparkles", run: () => window.app.aiConnect?.openClaudeCode?.() },
      (!split.on || split.ids.length < MAX_SPLIT) && { label: split.on ? "Add to the split" : "Split terminal", icon: "split", keys: key("term.split"), run: () => { setActive(s.id); addSplit(); } },
      split.on && { label: split.rows ? "Split side by side" : "Stack the split", icon: split.rows ? "split" : "split-rows", run: () => setStacked(!split.rows) },
      split.on && { label: "Show one terminal", icon: "split-join", run: () => setSplit(false) },
    ].filter((x) => x !== false && x !== undefined), { cls: "term-menu" });
  }

  let findHits = [];
  let findAt = -1;
  const findOpts = { caseSensitive: false, word: false, regex: false };
  const canPaint = () => !!(window.CSS?.highlights && window.Highlight);

  function findCount(text, bad) {
    const count = el("term-find-count");
    if (count) count.textContent = text;
    el("term-find-input")?.classList.toggle("is-bad", !!bad);
  }

  function paintHits() {
    if (!canPaint()) return;
    const all = new window.Highlight();
    const now = new window.Highlight();
    findHits.forEach((h, i) => (i === findAt ? now : all).add(h.range));
    window.CSS.highlights.set("term-find", all);
    window.CSS.highlights.set("term-find-current", now);
  }

  function liveSearch() {
    const live = active()?.pt?.live;
    return live?.search ? live : null;
  }

  function liveOpts() {
    return {
      caseSensitive: findOpts.caseSensitive, wholeWord: findOpts.word, regex: findOpts.regex,
      decorations: { matchBackground: "#ffd16655", matchBorder: "#ffd16600", matchOverviewRuler: "#ffd166", activeMatchBackground: "#ffa62bd9", activeMatchBorder: "#ffa62b00", activeMatchColorOverviewRuler: "#ffa62b" },
    };
  }

  function hookLive(live) {
    if (live.findHooked) return;
    live.findHooked = true;
    live.search.onDidChangeResults?.((r) => {
      if (liveSearch() !== live) return;
      findCount(r && r.resultCount ? (r.resultIndex >= 0 ? r.resultIndex + 1 : "?") + "/" + r.resultCount : "0");
    });
  }

  function liveFind(live, query, dir) {
    hookLive(live);
    if (!query || !query.trim()) { live.search.clearDecorations(); findCount("0"); return; }
    if (findOpts.regex) { try { new RegExp(query); } catch (_) { live.search.clearDecorations(); findCount("bad regex", true); return; } }
    findCount("0");
    const opts = liveOpts();
    const hit = dir > 0 ? live.search.findNext(query, opts) : live.search.findPrevious(query, dir === 0 ? { ...opts, incremental: true } : opts);
    if (!hit) findCount("0");
  }

  function findStep(dir) {
    const live = liveSearch();
    if (live) { liveFind(live, el("term-find-input")?.value || "", dir); return; }
    findGo(findAt + dir);
  }

  function findClear() {
    try { liveSearch()?.search.clearDecorations(); } catch (_) {}
    for (const h of findHits) h.line.classList.remove("term-hit", "term-hit-current");
    findHits = [];
    findAt = -1;
    if (canPaint()) { window.CSS.highlights.delete("term-find"); window.CSS.highlights.delete("term-find-current"); }
    findCount("0");
  }

  function findPattern(query) {
    const body = findOpts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wrapped = findOpts.word ? "(?<![\\p{L}\\p{N}_])(?:" + body + ")(?![\\p{L}\\p{N}_])" : body;
    return new RegExp(wrapped, "gu" + (findOpts.caseSensitive ? "" : "i"));
  }

  function lineRanges(line, re) {
    const nodes = [];
    let text = "";
    const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { nodes.push({ n, at: text.length }); text += n.nodeValue; }
    const spot = (pos, end) => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const { n, at } = nodes[i];
        if (pos > at || (pos === at && !end) || i === 0) return [n, Math.min(n.nodeValue.length, pos - at)];
      }
      return null;
    };
    const out = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) && out.length < 500) {
      if (!m[0].length) { re.lastIndex++; continue; }
      const a = spot(m.index, false);
      const b = spot(m.index + m[0].length, true);
      if (!a || !b) continue;
      const range = document.createRange();
      range.setStart(a[0], a[1]);
      range.setEnd(b[0], b[1]);
      out.push(range);
    }
    return out;
  }

  function findRun(query) {
    const live = liveSearch();
    if (live) {
      for (const h of findHits) h.line.classList.remove("term-hit", "term-hit-current");
      findHits = [];
      findAt = -1;
      liveFind(live, query, 0);
      return;
    }
    findClear();
    const s = active();
    if (!s || !query || !query.trim()) return;

    let re;
    try { re = findPattern(query); } catch (_) { findCount("bad regex", true); return; }
    for (const line of s.pane.querySelectorAll(".log-line")) {
      for (const range of lineRanges(line, re)) {
        line.classList.add("term-hit");
        findHits.push({ line, range });
        if (findHits.length >= 5000) break;
      }
      if (findHits.length >= 5000) break;
    }
    if (!findHits.length) { findCount("0"); return; }
    findGo(findHits.length - 1);
  }

  function findGo(index) {
    if (!findHits.length) return;
    if (findAt >= 0 && findHits[findAt]) findHits[findAt].line.classList.remove("term-hit-current");
    findAt = (index + findHits.length) % findHits.length;
    const { line } = findHits[findAt];
    line.closest(".term-card.collapsed")?.classList.remove("collapsed");
    line.classList.add("term-hit-current");
    line.scrollIntoView({ block: "center" });
    paintHits();
    findCount((findAt + 1) + "/" + findHits.length);
  }

  function findOption(name) {
    findOpts[name] = !findOpts[name];
    syncFindButtons();
    findRun(el("term-find-input")?.value || "");
  }

  function syncFindButtons() {
    for (const [name, id] of [["caseSensitive", "term-find-case"], ["word", "term-find-word"], ["regex", "term-find-regex"]]) {
      const b = el(id);
      if (!b) continue;
      b.classList.toggle("is-on", findOpts[name]);
      b.setAttribute("aria-pressed", String(findOpts[name]));
    }
  }

  window.app.termFindOptions = (opts) => {
    if (opts) { Object.assign(findOpts, opts); syncFindButtons(); findRun(el("term-find-input")?.value || ""); }
    return { ...findOpts, hits: findHits.length, at: findAt };
  };

  function findToggle(open) {
    const bar = el("term-find");
    if (!bar) return;
    const show = open ?? bar.style.display === "none";
    bar.style.display = show ? "" : "none";
    if (show) { el("term-find-input")?.focus(); el("term-find-input")?.select(); }
    else {
      findClear();
      const s = active();
      if (s?.pt?.live) PTY().focusLive(s);
      else focusLine();
    }
  }

  window.app.termFind = findToggle;

  function elapsed(ms) {
    if (ms < 1000) return ms + " ms";
    if (ms < 60000) return (ms / 1000).toFixed(1) + " s";
    const m = Math.floor(ms / 60000);
    const sec = Math.round((ms % 60000) / 1000);
    return m + " min " + sec + " s";
  }

  function logTo(s, text, kind) {
    window.ui.logTo?.(s?.pane || el("output-content"), text, kind);
  }

  function workDir(s) {
    const sess = s || active();
    return sess?.cwd || ex()?.root?.() || null;
  }

  window.app.terminalPane = () => active()?.pane || null;
  window.app.terminalSessions = () => sessions.slice();
  window.app.newTerminal = () => makeSession();
  window.app.splitTerminal = (on) => setSplit(on === undefined ? !split.on : !!on);
  function terminalShown() {
    const dock = window.app.terminalDock;
    if (dock?.docked()) return dock.shown();
    return panelOpen() && (document.querySelector(".panel-view.is-active")?.dataset.view || "terminal") === "terminal";
  }

  window.app.terminalShownChanged = () => {
    const s = active();
    if (!s || !terminalShown()) return;
    wake(s);
    PTY()?.resizeAll?.();
    window.ui.termFollow?.(s.pane);
    if (s.pt?.live) PTY().focusLive(s);
    else focusLine();
  };

  function sessionAt(x, y) {
    if (split.on) {
      for (const s of visible()) {
        const r = s.view.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return s;
      }
    }
    return active();
  }

  function overTerminal(x, y) {
    if (!terminalShown()) return false;
    for (const node of [el("output-content"), el("term-input")?.closest(".terminal-input-area"), el("term-tabs")]) {
      const r = node?.getBoundingClientRect();
      if (r && r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  function insertPaths(s, paths) {
    if (!s || !paths?.length) return false;
    const text = paths.map((p) => quotePath(p, s)).join(" ");
    if (s.pt?.live) {
      PTY().write(s, text + " ");
      PTY().focusLive(s);
      return true;
    }
    if (s.id !== activeId) setActive(s.id);
    const input = el("term-input");
    if (!input) return false;
    const at = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, at);
    const after = input.value.slice(input.selectionEnd ?? at);
    const glue = before && !/\s$/.test(before) ? " " : "";
    input.value = before + glue + text + " " + after.replace(/^\s+/, "");
    const caret = (before + glue + text + " ").length;
    input.focus();
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input"));
    return true;
  }

  window.app.terminalDropAt = (x, y, over) => {
    const inside = overTerminal(x, y);
    el("term-section")?.classList.toggle("is-term-drop", !!over && inside);
    return inside;
  };

  window.app.terminalDrop = (paths, x, y) => {
    el("term-section")?.classList.remove("is-term-drop");
    return insertPaths(x == null ? active() : sessionAt(x, y), paths);
  };

  function wireTreeDrops() {
    for (const node of [el("output-content"), el("term-input")?.closest(".terminal-input-area")]) {
      if (!node || node.dataset.drops) continue;
      node.dataset.drops = "1";
      node.addEventListener("dragover", (e) => {
        if (![...(e.dataTransfer?.types || [])].includes("text/plain") || e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        el("term-section")?.classList.add("is-term-drop");
      });
      node.addEventListener("dragleave", (e) => { if (!node.contains(e.relatedTarget)) el("term-section")?.classList.remove("is-term-drop"); });
      node.addEventListener("drop", (e) => {
        const path = e.dataTransfer?.getData("text/plain") || "";
        el("term-section")?.classList.remove("is-term-drop");
        if (!/^(\/|[A-Za-z]:[\\/])/.test(path) || path.includes("\n")) return;
        e.preventDefault();
        insertPaths(sessionAt(e.clientX, e.clientY), [path]);
      });
    }
  }

  window.app.terminalKeys = (what) => {
    const s = active();
    const at = sessions.indexOf(s);
    if (what === "new") {
      if (!panelOpen()) window.ui.toggleBottomPanel("terminal");
      else window.ui.bottomView?.("terminal");
      makeSession();
    } else if (what === "split") {
      if (!panelOpen()) window.ui.toggleBottomPanel("terminal");
      addSplit();
    } else if (what === "unsplit") {
      setSplit(false);
    } else if (what === "stack") {
      if (split.on) setStacked(!split.rows);
    } else if (what === "next" && sessions.length > 1) setActive(sessions[(at + 1) % sessions.length].id);
    else if (what === "prev" && sessions.length > 1) setActive(sessions[(at - 1 + sessions.length) % sessions.length].id);
    else if (what === "close" && s) closeSession(s.id);
    else if (what === "clear") window.ui.clearOutput?.();
    else if ((what === "prevCommand" || what === "nextCommand") && s) window.ui.termJump?.(s.pane, what === "prevCommand" ? -1 : 1);
    else if (what === "rename" && s) {
      const tab = el("term-tabs")?.children[at];
      const name = tab?.querySelector("span");
      if (tab && name) renameInline(s, tab, name);
    }
  };
  let wheelAt = 0;
  document.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !e.target?.closest?.("#output-content, .term-live-pane")) return;
    e.preventDefault();
    e.stopPropagation();
    if (Date.now() - wheelAt < 80 || !e.deltaY) return;
    wheelAt = Date.now();
    const now = Number(window.app.config.terminalFontSize || 12);
    const size = Math.min(32, Math.max(8, now + (e.deltaY < 0 ? 1 : -1)));
    if (size === now) return;
    window.app.updateConfig("terminalFontSize", size);
    window.app.syncControls?.();
    toast("Terminal font size: " + size + " px", "info", 1400);
  }, { passive: false, capture: true });

  window.app.renameTerminal = (id, name) => { const s = sessions.find((x) => x.id === id); if (s) renameTo(s, name); };
  window.app.moveTerminal = (id, toIndex) => { const s = sessions.find((x) => x.id === id); const t = sessions[toIndex]; if (s && t && s !== t) moveTab(s, t, sessions.indexOf(t) > sessions.indexOf(s)); };
  window.app.terminalSplit = () => (split.on ? split.ids.slice() : null);
  window.app.terminalSplitStacked = () => split.on && split.rows;
  window.app.addTerminalSplit = () => addSplit();
  window.app.stackTerminalSplit = (on) => setStacked(on === undefined ? !split.rows : !!on);

  const PTY = () => window.app.pty;
  function hasShell() { return !!PTY()?.available?.(); }

  function panelOpen() {
    const dock = window.app.terminalDock;
    if (dock?.docked()) return dock.shown();
    return !!el("bottom-panel")?.classList.contains("open");
  }

  function wake(s) {
    if (!s || s.pt || !hasShell()) return;
    PTY().ensure(s).catch((err) => {
      console.error("[Cooper] terminal:", err);
      logTo(s, "could not start the shell: " + (err?.message || err), "err");
    });
  }

  function shortDir(dir) {
    const root = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    const d = String(dir || "").replace(/[\\/]+$/, "");
    if (!d) return "";
    const base = root ? fsx().baseName(root) : "";
    if (root && d === root) return base;
    if (root && d.startsWith(root)) return base + "/" + d.slice(root.length + 1).replace(/\\/g, "/");
    return fsx().baseName(d);
  }

  function paintPrompt() {
    const host = document.querySelector(".terminal-input-area .prompt");
    if (!host) return;
    const s = active();
    const dir = shortDir(workDir(s)) || "~";
    const branch = window.app.gitBranch?.() || "";
    host.replaceChildren();

    const d = document.createElement("span");
    d.className = "prompt-dir";
    d.textContent = dir;
    host.appendChild(d);

    if (branch) {
      const b = document.createElement("span");
      b.className = "prompt-branch";
      b.innerHTML = (window.Icons?.svg?.("git", 11) || "") + "<span></span>";
      b.lastChild.textContent = branch;
      host.appendChild(b);
    }

    const chev = document.createElement("span");
    chev.className = "prompt-chev";
    chev.innerHTML = window.Icons?.svg?.("chev-right", 12) || "›";
    host.appendChild(chev);
  }

  window.app.paintPrompt = paintPrompt;

  const UA = navigator.userAgent || "";
  const OS = /Windows/i.test(UA) ? "windows" : "linux";
  const FAMILY = OS === "windows" ? "windows" : "unix";

  const SHELLS = {
    powershell: { os: "windows", label: "Windows PowerShell" },
    pwsh:       { os: "windows", label: "PowerShell 7" },
    cmd:        { os: "windows", label: "Command Prompt" },
    gitbash:    { os: "windows", label: "Git Bash" },
    wsl:        { os: "windows", label: "WSL (Linux)" },

    zsh:        { os: "unix" },
    bash:       { os: "unix" },
    fish:       { os: "unix" },
    sh:         { os: "unix" },
  };

  let systemShell = "";
  let installedShells = null;

  function platformDefault() {
    const name = String(systemShell).split(/[\\/]/).pop().replace(/\.exe$/i, "").toLowerCase();
    if (SHELLS[name] && SHELLS[name].os === FAMILY) return name;
    if (name === "pwsh") return "powershell";
    return OS === "windows" ? "powershell" : "bash";
  }

  function chosenShell(session) {
    const own = session?.shell;
    if (own && SHELLS[own] && SHELLS[own].os === FAMILY) return own;
    const want = window.app.config.shell;
    return SHELLS[want] && SHELLS[want].os === FAMILY ? want : null;
  }

  function resolveShell(session) {
    if (session?.pt?.kind && SHELLS[session.pt.kind]) return session.pt.kind;
    return chosenShell(session) || platformDefault();
  }

  function quotePath(path, session) {
    let p = String(path);
    const choice = chosenShell(session) || platformDefault();
    const drive = /^([A-Za-z]):[\\/](.*)$/.exec(p);
    if (drive && (choice === "gitbash" || choice === "wsl")) {
      p = (choice === "wsl" ? "/mnt/" : "/") + drive[1].toLowerCase() + "/" + drive[2].replace(/\\/g, "/");
    }
    const shell = choice === "gitbash" || choice === "wsl" ? "bash" : resolveShell(session);
    if (shell === "cmd") return '"' + p.replace(/"/g, "") + '"';
    if (shell === "powershell") return "'" + p.replace(/'/g, "''") + "'";
    const body = shell === "fish" ? p.replace(/\\/g, "\\\\") : p;
    return "'" + body.replace(/'/g, "'\\''") + "'";
  }

  function cdPrefix(dir, session) {
    const shell = resolveShell(session);
    const q = quotePath(dir, session);
    if (shell === "cmd") return "cd /d " + q + " && ";
    if (shell === "powershell") return "Set-Location -LiteralPath " + q + "; ";
    return "cd " + q + " && ";
  }

  function sameDir(a, b) {
    const n = (p) => String(p || "").replace(/[\\/]+$/, "");
    return !!a && !!b && n(a) === n(b);
  }

  function syncControls() {
    const s = active();
    const on = !!s?.running;
    const live = !!s?.pt?.live;

    const input = el("term-input");
    if (input) {
      const secret = on && !live && s.pt?.mode && s.pt.mode.canonical && !s.pt.mode.echo;
      input.type = secret ? "password" : "text";
      input.placeholder = live
        ? "interactive program · type in the terminal above · Ctrl+C stops"
        : secret
          ? "password · hidden while you type · Enter sends"
          : on
            ? "write to the running process · Enter sends · Ctrl+C stops"
            : "Run a command…";
    }

    const btn = document.querySelector(".btn-run-terminal");
    if (!btn) return;
    btn.classList.toggle("is-stop", on);
    btn.title = on ? "Stop (Ctrl+C)" : "Run code";
    btn.onclick = on ? () => stopSession(active()) : () => window.app.runCode();

    const icon = btn.querySelector(".ic");
    if (icon) {
      icon.dataset.icon = on ? "stop" : "play";
      icon.innerHTML = window.Icons?.svg(on ? "stop" : "play", 12) || "";
    }
    for (const node of btn.childNodes) {
      if (node.nodeType === 3 && node.nodeValue.trim()) { node.nodeValue = on ? " Stop" : " Run"; break; }
    }
  }

  function syncSuppress() {
    window.app.suppressPreview = sessions.some((x) => x.desktopRun);
  }

  function setBusy() {
    renderTabs();
    syncControls();
  }

  function ring(s) {
    if (!s || s.bellAt && Date.now() - s.bellAt < 300) return;
    s.bellAt = Date.now();
    s.bell = true;
    renderTabs();
    clearTimeout(s.bellTimer);
    const seen = s.id === activeId && terminalShown();
    if (seen) s.bellTimer = setTimeout(() => { s.bell = false; renderTabs(); }, 4000);
  }

  function finishCommand(s, cmd, code) {
    s.desktopRun = false;
    s.program = null;
    syncSuppress();
    if (cmd.silent) return;

    const took = cmd.startedAt ? elapsed(Date.now() - cmd.startedAt) : "";
    const stopped = !!cmd.stopped;
    const paused = !stopped && !!cmd.pausedAt && Date.now() - cmd.pausedAt < 5000;
    if (cmd.remember !== false && (code === 0 || (stopped && Date.now() - cmd.startedAt > 3000))) {
      rememberRun(cmd.line, cmd.dir);
    }
    const drawn = window.ui.termEnd?.(s.pane, { code, took, stopped, paused });
    if (!stopped && !paused && cmd.startedAt && Date.now() - cmd.startedAt > LONG_COMMAND_MS) {
      window.app.aiKit?.notify(code === 0 ? "Command finished" : "Command failed (exit " + code + ")", cmd.line + (took ? " · " + took : ""), code === 0 ? "ok" : "err", "termNotify");
    }
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      if (s.running === cmd) s.running = null;
      setBusy();
      cmd.resolve?.();
      if (ex()?.root?.()) ex().refresh();
      window.ui.checkDevServer?.();
    };
    if (drawn?.then) { drawn.then(settle, settle); setTimeout(settle, 3000); }
    else settle();
  }

  async function run(line, { cwd, session, desktop, remember = true } = {}) {
    if (!hasShell()) {
      toast("Terminal backend is missing — run Cooper Studio as the desktop app", "err", 7000);
      logTo(active(), "terminal backend not available", "err");
      return null;
    }

    let s = session || active();
    const remote = window.app.remote?.active?.();
    if (remote && !session && (!s || s.remote || s.local !== true)) {
      s = sessions.find((x) => x.local && !x.running && !x.pt?.cmd && !x.pt?.outbox?.length) || makeSession("run on " + remote.name);
      s.local = true;
      s.named = true;
    }
    if (!s) s = makeSession();

    const busyTab = (x) => !!(x.running || x.pt?.cmd || x.pt?.outbox?.length || x.pt?.live);
    const briefly = (x) => !x.pt?.live && ((x.running && x.running.remember === false && Date.now() - x.running.startedAt < 5000) || (!x.running && !!x.pt?.outbox?.length));
    if (busyTab(s) && briefly(s)) {
      const end = Date.now() + 3000;
      while (Date.now() < end && busyTab(s)) await new Promise((r) => setTimeout(r, 50));
    }
    if (busyTab(s)) {
      const free = sessions.find((x) => x !== s && !busyTab(x) && !x.remote === !s.remote);
      if (free) {
        toast("“" + s.title + "” is busy · ran it in “" + free.title + "”", "info", 3000);
        s = free;
        setActive(s.id);
      } else if (sessions.length >= MAX_TABS) {
        toast("All " + MAX_TABS + " terminal tabs are busy · stop or close one first", "warn", 5000);
        return null;
      } else {
        s = makeSession();
        toast("Started in a new tab", "ok", 2500);
      }
    }

    if (!panelOpen()) window.ui.toggleBottomPanel("terminal");
    else window.ui.bottomView?.("terminal");

    const here = workDir(s);
    const dir = cwd || here || null;
    let sendLine = line;
    if (!remote) sendLine = await window.app.claudeNote?.(line).catch(() => line) || line;
    if (remote && !s.remote) {
      const w = await TA().core.invoke("remote_wrap", { line, cwd: dir || ex()?.root?.() || "" }).catch(() => null);
      if (w) sendLine = window.app.shellCommandLine(s, { args: [w.program, ...w.args] });
    }
    const text = cwd && !sameDir(cwd, here) ? cdPrefix(cwd, s) + sendLine : sendLine;

    if (!s.named) s.title = line.split(/\s+/).slice(0, 2).join(" ").slice(0, 18) || ("shell " + s.id);
    saveTabs();

    const cmd = { line, dir, label: shortDir(dir), desktop: !!desktop, remember, startedAt: Date.now(), stopped: false };
    s.done = new Promise((resolve) => { cmd.resolve = resolve; });
    s.running = cmd;
    s.desktopRun = !!desktop;
    syncSuppress();
    setBusy();

    try {
      await PTY().send(s, text, { cmd });
    } catch (err) {
      console.error("[Cooper] terminal:", err);
      window.ui.termBegin?.(s.pane, { command: line, cwd: dir || "", label: cmd.label });
      logTo(s, "could not start the shell: " + (err?.message || err), "err");
      window.ui.termEnd?.(s.pane, { code: -1, error: String(err?.message || err) });
      s.running = null;
      s.desktopRun = false;
      syncSuppress();
      setBusy();
      cmd.resolve();
    }
    return s;
  }

  function quiet(s, text) {
    if (!s?.pt) return;
    PTY().send(s, text, { silent: true }).catch(() => {});
  }

  async function stopSession(s) {
    const cmd = s?.running;
    if (!cmd) return;
    cmd.stopped = true;
    PTY().write(s, "\x03");
    setTimeout(() => { if (s.running === cmd) PTY().signal(s, "TERM"); }, 1500);
    setTimeout(() => { if (s.running === cmd) PTY().signal(s, "KILL"); }, 3500);
  }

  const stop = () => stopSession(active());

  window.app.runningCommands = function () {
    return sessions.filter((s) => s.running).map((s) => s.title);
  };

  window.app.stopAllCommands = async function () {
    for (const s of sessions) PTY()?.kill(s);
  };

  let projectCache = null;
  const CACHE_MS = 4000;

  async function readJson(path) {
    try { return JSON.parse(await fsx().readText(path)); } catch (_) { return null; }
  }

  async function readSoft(path) {
    try { return await fsx().readText(path); } catch (_) { return ""; }
  }

  async function listNames(dir) {
    try { return new Set((await fsx().readDir(dir)).map((i) => i.name)); } catch (_) { return new Set(); }
  }

  async function listDirs(dir) {
    try { return (await fsx().readDir(dir)).filter((i) => i.isDirectory).map((i) => i.name); } catch (_) { return []; }
  }

  async function rootNames() {
    return listNames(ex().root());
  }

  function pmFor(names) {
    if (names.has("pnpm-lock.yaml")) return "pnpm";
    if (names.has("yarn.lock")) return "yarn";
    if (names.has("bun.lockb") || names.has("bun.lock")) return "bun";
    return "npm";
  }

  const pmRun = (pm, name) => {
    if (pm !== "bun" && (name === "start" || name === "test")) return `${pm} ${name}`;
    return pm === "yarn" ? `yarn ${name}` : pm === "bun" ? `bun run ${name}` : `${pm} run ${name}`;
  };

  const GRADLE = FAMILY === "windows" ? "gradlew.bat" : "./gradlew";

  const WEB_FRAMEWORKS = [
    ["next", "Next.js"], ["nuxt", "Nuxt"], ["@sveltejs/kit", "SvelteKit"], ["astro", "Astro"],
    ["@angular/core", "Angular"], ["@remix-run/dev", "Remix"], ["gatsby", "Gatsby"],
    ["react-scripts", "Create React App"], ["@vue/cli-service", "Vue CLI"], ["vite", "Vite"],
    ["@nestjs/core", "NestJS"], ["express", "Express"], ["fastify", "Fastify"], ["hono", "Hono"], ["koa", "Koa"],
  ];

  const RUN_SCRIPTS = ["dev", "start:dev", "develop", "start", "serve", "preview", "watch"];
  const BUILD_SCRIPT = /^(build|compile|dist|package|bundle|export|generate|release|pack|make)(:|$)/i;
  const TEST_SCRIPT = /^(test|tests|e2e|spec|lint|typecheck|type-check|check|format|fmt|coverage)(:|$)/i;
  const SETUP_SCRIPT = /^(install|setup|bootstrap|prepare|postinstall|preinstall)$/i;

  async function inspect(dir, rel) {
    const names = await listNames(dir);
    const join = (n) => fsx().joinPath(dir, n);
    const pm = pmFor(names);
    const pkg = names.has("package.json") ? await readJson(join("package.json")) : null;
    const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
    const scripts = pkg?.scripts || {};
    const has = (d) => Object.prototype.hasOwnProperty.call(deps, d);
    const hasLike = (re) => Object.keys(deps).some((d) => re.test(d));
    const scriptWith = (re) => Object.keys(scripts).find((n) => re.test(String(scripts[n] || "")));
    const firstScript = (list) => list.find((n) => typeof scripts[n] === "string");

    const P = { rel, dir, names, pm, kind: "none", label: "", command: null, eco: "", run: [], build: [], setup: [], other: [] };
    const add = (bucket, cmd, eco) => {
      if (!cmd || P[bucket].some((o) => o.cmd === cmd)) return;
      P[bucket].push({ cmd, eco: eco || "" });
    };
    const pick = (kind, label, command, eco) => {
      if (P.command || !command) return;
      P.kind = kind;
      P.label = label;
      P.command = command;
      P.eco = eco || "";
      add("run", command);
    };

    if (pkg) add("setup", pm + " install", "node");

    if (names.has("src-tauri") || hasLike(/^@tauri-apps\//)) {
      const dev = scriptWith(/tauri\s+dev/);
      const build = scriptWith(/tauri\s+build/);
      const cmd = dev ? pmRun(pm, dev)
        : scripts.tauri ? pmRun(pm, "tauri dev")
        : pkg ? "npx tauri dev"
        : "cargo tauri dev";
      pick("desktop", "Tauri", cmd, pkg ? "node" : "rust");
      if (pkg) add("run", "npx tauri dev");
      add("run", "cargo tauri dev");
      add("build", build ? pmRun(pm, build) : scripts.tauri ? pmRun(pm, "tauri build") : pkg ? "npx tauri build" : "cargo tauri build");
    }

    if (has("electron") || hasLike(/^(electron-vite|@electron-forge\/cli|electron-builder)$/)) {
      const dev = scriptWith(/electron-forge\s+start|electron-vite\s+dev|electron\s+\.|\belectron\s/);
      const cmd = dev ? pmRun(pm, dev) : firstScript(["dev", "start"]) ? pmRun(pm, firstScript(["dev", "start"])) : "npx electron .";
      pick("desktop", "Electron", cmd, "node");
      add("run", "npx electron .");
      const pack = scriptWith(/electron-builder|electron-forge\s+(make|package)|electron-packager/);
      if (pack) add("build", pmRun(pm, pack));
    }

    if (names.has("pubspec.yaml")) {
      const spec = await readSoft(join("pubspec.yaml"));
      if (/^\s*flutter\s*:/m.test(spec) || /sdk:\s*flutter/.test(spec)) {
        const target = FAMILY === "windows" && names.has("windows") ? "windows"
          : FAMILY !== "windows" && names.has("linux") ? "linux" : "";
        pick("desktop", "Flutter", target ? "flutter run -d " + target : "flutter run", "flutter");
        add("run", "flutter run");
        if (names.has("web")) add("run", "flutter run -d chrome");
        add("run", "flutter run --release" + (target ? " -d " + target : ""));
        if (target) add("build", "flutter build " + target);
        if (names.has("web")) add("build", "flutter build web");
        if (names.has("android")) add("build", "flutter build apk");
        add("build", "flutter test");
        add("build", "flutter analyze");
        add("setup", "flutter pub get", "flutter");
        add("other", "flutter clean");
        add("other", "flutter doctor");
      } else {
        pick("native", "Dart", "dart run", "dart");
        add("build", "dart test");
        add("setup", "dart pub get", "dart");
      }
    }

    if (has("expo")) {
      pick("mobile", "Expo", scripts.start ? pmRun(pm, "start") : "npx expo start", "node");
      add("run", "npx expo start");
    } else if (has("react-native")) {
      pick("mobile", "React Native", scripts.start ? pmRun(pm, "start") : "npx react-native start", "node");
      add("run", "npx react-native run-android");
    }

    if (pkg) {
      const fw = WEB_FRAMEWORKS.find(([d]) => has(d));
      const main = firstScript(RUN_SCRIPTS);
      let cmd = main ? pmRun(pm, main) : null;
      if (!cmd && pkg.main && names.has(String(pkg.main).split(/[\\/]/)[0])) cmd = "node " + pkg.main;
      pick("web", fw ? fw[1] : pkg.name || "Node", cmd, "node");
      for (const n of Object.keys(scripts)) {
        if (n === "tauri" && /^\s*tauri\s*$/.test(String(scripts[n]))) continue;
        const c = pmRun(pm, n);
        if (RUN_SCRIPTS.includes(n)) add("run", c);
        else if (BUILD_SCRIPT.test(n) || TEST_SCRIPT.test(n)) add("build", c);
        else if (SETUP_SCRIPT.test(n)) continue;
        else add("other", c);
      }
    }

    for (const f of ["deno.json", "deno.jsonc"]) {
      if (!names.has(f)) continue;
      const cfg = await readJson(join(f));
      const tasks = Object.keys(cfg?.tasks || {});
      const main = ["dev", "start", "serve"].find((t) => tasks.includes(t));
      pick("web", "Deno", main ? "deno task " + main : names.has("main.ts") ? "deno run -A main.ts" : null);
      for (const t of tasks) add(/^(dev|start|serve)$/.test(t) ? "run" : "other", "deno task " + t);
    }

    if (names.has("Cargo.toml") && !names.has("src-tauri")) {
      const toml = await readSoft(join("Cargo.toml"));
      if (/^\s*\[package\]/m.test(toml) || !/^\s*\[workspace\]/m.test(toml)) pick("native", "Rust", "cargo run", "rust");
      add("run", "cargo run");
      add("run", "cargo run --release");
      add("build", "cargo build");
      add("build", "cargo build --release");
      add("build", "cargo test");
      add("build", "cargo check");
      add("build", "cargo clippy");
      add("setup", "cargo fetch", "rust");
    }

    if (names.has("go.mod")) {
      let cmd = names.has("main.go") ? "go run ." : null;
      if (!cmd && names.has("cmd")) {
        const subs = await listDirs(join("cmd"));
        if (subs.length) cmd = "go run ./cmd/" + subs[0];
      }
      pick("native", "Go", cmd || "go run .", "go");
      add("build", "go build ./...");
      add("build", "go test ./...");
      add("build", "go vet ./...");
      add("setup", "go mod download", "go");
      add("other", "go mod tidy");
    }

    const pyFiles = ["main.py", "app.py", "run.py", "server.py", "manage.py", "streamlit_app.py"].filter((f) => names.has(f));
    const pyProject = names.has("requirements.txt") || names.has("pyproject.toml") || names.has("Pipfile") || pyFiles.length;
    if (pyProject) {
      const reqs = ((await readSoft(join("requirements.txt"))) + "\n" + (await readSoft(join("pyproject.toml"))) + "\n" + (await readSoft(join("Pipfile")))).toLowerCase();
      const uv = names.has("uv.lock");
      const poetry = /\[tool\.poetry\]/.test(reqs) || names.has("poetry.lock");
      const py = (file) => (uv ? "uv run " : poetry ? "poetry run python " : PY + " ") + file;
      let app = names.has("main.py") ? "main" : names.has("app.py") ? "app" : null;
      if (!app && names.has("app") && (await fsx().exists(fsx().joinPath(join("app"), "main.py")))) app = "app.main";

      if (names.has("manage.py")) {
        pick("web", "Django", py("manage.py") + " runserver", "python");
        add("other", py("manage.py") + " migrate");
        add("other", py("manage.py") + " makemigrations");
      }
      if (/\bfastapi\b/.test(reqs) && app) pick("web", "FastAPI", (uv ? "uv run " : poetry ? "poetry run " : "") + "uvicorn " + app + ":app --reload", "python");
      if (/\bflask\b/.test(reqs)) pick("web", "Flask", (uv ? "uv run " : poetry ? "poetry run " : "") + "flask --app " + (app || "app") + " run --debug", "python");
      if (/\bstreamlit\b/.test(reqs)) {
        const file = ["streamlit_app.py", "app.py", "main.py"].find((f) => names.has(f));
        if (file) pick("web", "Streamlit", (uv ? "uv run " : "") + "streamlit run " + file, "python");
      }
      const file = ["main.py", "app.py", "run.py", "server.py"].find((f) => names.has(f));
      if (file) {
        pick("native", "Python", py(file), "python");
        add("run", py(file));
      }
      if (/\bpytest\b/.test(reqs) || names.has("tests") || names.has("pytest.ini")) add("build", (uv ? "uv run " : poetry ? "poetry run " : "") + "pytest");
      if (uv) add("setup", "uv sync", "python");
      else if (poetry) add("setup", "poetry install", "python");
      else if (names.has("requirements.txt")) add("setup", PY + " -m pip install -r requirements.txt", "python");
      else if (names.has("Pipfile")) add("setup", "pipenv install", "python");
    }

    if ([...names].some((n) => /\.(csproj|fsproj|vbproj|sln)$/i.test(n))) {
      let target = "";
      if (![...names].some((n) => /\.(csproj|fsproj|vbproj)$/i.test(n))) {
        for (const d of await listDirs(dir)) {
          if (/test/i.test(d)) continue;
          const proj = [...(await listNames(join(d)))].find((n) => /\.(csproj|fsproj|vbproj)$/i.test(n));
          if (proj) { target = d + "/" + proj; break; }
        }
      }
      const flag = target ? ' --project "' + target + '"' : "";
      pick("native", ".NET", "dotnet run" + flag, "dotnet");
      add("run", "dotnet watch run" + flag);
      add("build", "dotnet build");
      add("build", "dotnet test");
      add("setup", "dotnet restore", "dotnet");
    }

    if (names.has("pom.xml")) {
      const pom = await readSoft(join("pom.xml"));
      const boot = pom.includes("spring-boot");
      pick(boot ? "web" : "native", boot ? "Spring Boot" : "Maven", boot ? "mvn spring-boot:run" : "mvn compile exec:java", "maven");
      add("build", "mvn package");
      add("build", "mvn test");
      add("setup", "mvn dependency:resolve", "maven");
    }

    if (names.has("gradlew") || names.has("build.gradle") || names.has("build.gradle.kts")) {
      const tool = names.has("gradlew") ? GRADLE : "gradle";
      const text = (await readSoft(join("build.gradle"))) + (await readSoft(join("build.gradle.kts")));
      const boot = text.includes("org.springframework.boot");
      pick(boot ? "web" : "native", boot ? "Spring Boot" : "Gradle", tool + (boot ? " bootRun" : " run"), "gradle");
      add("build", tool + " build");
      add("build", tool + " test");
    }

    if (names.has("artisan")) {
      pick("web", "Laravel", "php artisan serve", "php");
      add("other", "php artisan migrate");
    } else if (names.has("index.php")) {
      pick("web", "PHP", "php -S localhost:8000", "php");
    }
    if (names.has("composer.json")) {
      add("setup", "composer install", "php");
      const cj = await readJson(join("composer.json"));
      for (const n of Object.keys(cj?.scripts || {})) add("other", "composer run " + n);
    }

    if (names.has("Gemfile")) {
      const gems = await readSoft(join("Gemfile"));
      if (/['"]rails['"]/.test(gems)) pick("web", "Rails", names.has("bin") ? "bin/rails server" : "bundle exec rails server", "ruby");
      else if (names.has("config.ru")) pick("web", "Rack", "bundle exec rackup", "ruby");
      add("build", "bundle exec rake test");
      add("setup", "bundle install", "ruby");
    }

    if (names.has("mix.exs")) {
      const mix = await readSoft(join("mix.exs"));
      pick(mix.includes(":phoenix") ? "web" : "native", mix.includes(":phoenix") ? "Phoenix" : "Elixir", mix.includes(":phoenix") ? "mix phx.server" : "mix run", "elixir");
      add("build", "mix test");
      add("setup", "mix deps.get", "elixir");
    }

    if (names.has("Package.swift")) {
      pick("native", "Swift", "swift run", "swift");
      add("build", "swift build");
      add("build", "swift test");
    }

    if (names.has("build.zig")) {
      pick("native", "Zig", "zig build run");
      add("build", "zig build");
      add("build", "zig build test");
    }

    if (names.has("CMakeLists.txt")) {
      add("build", "cmake -S . -B build");
      add("build", "cmake --build build");
    }

    if (names.has("docker-compose.yml") || names.has("docker-compose.yaml") || names.has("compose.yaml") || names.has("compose.yml")) {
      pick("web", "Docker Compose", "docker compose up");
      add("other", "docker compose up --build");
      add("other", "docker compose down");
    } else if (names.has("Dockerfile")) {
      add("other", "docker build -t app .");
    }

    if (names.has("Makefile") || names.has("makefile")) {
      const text = await readSoft(join(names.has("Makefile") ? "Makefile" : "makefile"));
      const targets = [...new Set([...text.matchAll(/^([a-zA-Z][\w.-]*)\s*:(?!=)/gm)].map((m) => m[1]))];
      const main = ["run", "dev", "start", "serve"].find((t) => targets.includes(t));
      if (main) pick("native", "Make", "make " + main);
      for (const t of targets.slice(0, 8)) add(/^(run|dev|start|serve)$/.test(t) ? "run" : "other", "make " + t);
    }

    for (const f of ["justfile", "Justfile", ".justfile"]) {
      if (!names.has(f)) continue;
      const text = await readSoft(join(f));
      for (const m of [...text.matchAll(/^([a-zA-Z][\w-]*)\s*:/gm)].slice(0, 8)) add("other", "just " + m[1]);
    }

    if (names.has("Taskfile.yml") || names.has("Taskfile.yaml")) {
      const text = await readSoft(join(names.has("Taskfile.yml") ? "Taskfile.yml" : "Taskfile.yaml"));
      const block = text.split(/^tasks\s*:/m)[1] || "";
      for (const m of [...block.matchAll(/^ {2}([\w:-]+)\s*:/gm)].slice(0, 8)) add("other", "task " + m[1]);
    }

    if (!P.command && names.has("index.html")) pick("web", "Static site", "__preview__");

    if (!P.command) {
      for (const f of ["index.js", "server.js", "app.js", "main.js", "index.ts", "server.ts", "main.ts"]) {
        if (!names.has(f)) continue;
        pick("native", "Node", (f.endsWith(".ts") ? await tsRunner() + " " : "node ") + f, "node");
        break;
      }
    }

    return P;
  }

  function hasMarkers(names) {
    return ["package.json", "Cargo.toml", "pubspec.yaml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts",
      "requirements.txt", "pyproject.toml", "manage.py", "composer.json", "Gemfile", "mix.exs", "Package.swift",
      "build.zig", "deno.json", "deno.jsonc", "src-tauri", "CMakeLists.txt", "Makefile"].some((n) => names.has(n)) ||
      [...names].some((n) => /\.(csproj|fsproj|sln)$/i.test(n));
  }

  async function detectProject(force) {
    const root = ex().root();
    if (!root) return null;
    if (!force && projectCache && projectCache.root === root && Date.now() - projectCache.at < CACHE_MS) return projectCache;

    const main = await inspect(root, "");
    const subs = [];
    if (!hasMarkers(main.names)) {
      const heavy = window.app.HEAVY_FOLDERS || [];
      const dirs = (await listDirs(root)).filter((d) => !d.startsWith(".") && !heavy.includes(d)).slice(0, 24);
      for (const d of dirs) {
        const sub = await inspect(fsx().joinPath(root, d), d);
        if (sub.command) subs.push(sub);
      }
      const weight = (p) => (p.kind === "desktop" ? 0 : /^(frontend|client|web|app|ui|desktop)$/i.test(p.rel) ? 1 : p.kind === "web" ? 2 : 3);
      subs.sort((a, b) => weight(a) - weight(b) || a.rel.localeCompare(b.rel));
    }

    const lead = main.command ? main : subs[0] || main;
    const setup = lead.setup.find((s) => s.eco && s.eco === lead.eco) || lead.setup[0];
    const info = {
      root,
      at: Date.now(),
      kind: lead.kind,
      label: lead.label + (lead.rel ? " · " + lead.rel : ""),
      command: lead.command,
      cwd: lead.rel || "",
      setup: setup ? { cmd: setup.cmd, cwd: lead.rel || "" } : null,
      main,
      subs,
    };
    projectCache = info;
    return info;
  }

  window.app.detectProject = detectProject;
  window.app.shellBuild = "term-v5";
  window.app.forgetProject = () => { projectCache = null; };

  const startKey = () => "cooper.start:" + (ex().root() || "");
  const customKey = () => "cooper.cmds:" + (ex().root() || "");
  const runsKey = () => "cooper.runs:" + (ex().root() || "");

  function customCommands() {
    try {
      const list = JSON.parse(localStorage.getItem(customKey())) || [];
      return Array.isArray(list) ? list.filter((c) => typeof c === "string" && c.trim()) : [];
    } catch (_) { return []; }
  }

  function saveCustom(list) {
    try { localStorage.setItem(customKey(), JSON.stringify(list.slice(0, 20))); } catch (_) {}
  }

  function savedStart() {
    let raw = null;
    try { raw = localStorage.getItem(startKey()); } catch (_) {}
    if (!raw) return null;
    if (raw.startsWith("{")) {
      try {
        const v = JSON.parse(raw);
        return v && typeof v.cmd === "string" ? { cmd: v.cmd, cwd: v.cwd || "" } : null;
      } catch (_) { return null; }
    }
    return { cmd: raw, cwd: "" };
  }

  function rememberStart(choice) {
    try {
      if (!choice) localStorage.removeItem(startKey());
      else localStorage.setItem(startKey(), JSON.stringify({ cmd: choice.cmd, cwd: choice.cwd || "" }));
    } catch (_) {}
  }

  const RUNNERS = /^(npm|pnpm|yarn|bun|bunx|npx|node|deno|tsx|ts-node|vite|next|nuxt|ng|expo|electron|tauri|cargo|rustc|go|python3?|py|pip3?|poetry|uv|pipenv|flask|uvicorn|gunicorn|django-admin|streamlit|pytest|dotnet|flutter|dart|mvn|gradle|gradlew(\.bat)?|java|kotlin|make|just|task|docker|docker-compose|podman|composer|php|bundle|rails|rake|ruby|mix|elixir|swift|zig|cmake|ninja|bash|sh|pwsh|powershell)(\s|$)/i;

  function looksRunnable(line) {
    const t = String(line || "").trim();
    if (!t || t.length > 300 || /[\r\n]/.test(t)) return false;
    return RUNNERS.test(t) || /^(\.{1,2}[\\/]|[a-zA-Z]:[\\/]|\/)\S+/.test(t) || /^(bin|scripts)[\\/]\S+/.test(t);
  }

  function recentRuns() {
    try {
      const list = JSON.parse(localStorage.getItem(runsKey())) || [];
      return Array.isArray(list) ? list.filter((r) => r && typeof r.cmd === "string") : [];
    } catch (_) { return []; }
  }

  function rememberRun(cmd, dir) {
    const root = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    if (!root || !looksRunnable(cmd)) return;
    let cwd = "";
    const d = String(dir || "").replace(/[\\/]+$/, "");
    if (d && d !== root) {
      if (!d.startsWith(root)) return;
      cwd = d.slice(root.length + 1).replace(/\\/g, "/");
    }
    const list = recentRuns().filter((r) => !(r.cmd === cmd && (r.cwd || "") === cwd));
    list.unshift({ cmd, cwd });
    try { localStorage.setItem(runsKey(), JSON.stringify(list.slice(0, 8))); } catch (_) {}
  }

  function cwdPath(rel) {
    const root = ex().root();
    if (!rel) return root;
    return String(rel).split("/").filter(Boolean).reduce((acc, part) => fsx().joinPath(acc, part), root);
  }

  const sameChoice = (a, b) => !!a && !!b && a.cmd === b.cmd && (a.cwd || "") === (b.cwd || "");

  function describe(choice) {
    if (!choice) return "";
    if (choice.cmd === "__file__") return "the open file";
    if (choice.cmd === "__preview__") return "preview of index.html" + (choice.cwd ? " in " + choice.cwd : "");
    return choice.cmd + (choice.cwd ? "  (in " + choice.cwd + ")" : "");
  }

  async function startOptions() {
    const root = ex().root();
    if (!root) return { info: null, sections: [] };

    const info = await detectProject(true);
    const sections = [];
    const seen = [];
    const section = (title) => {
      const s = { title, items: [] };
      sections.push(s);
      return s;
    };
    const push = (s, item) => {
      if (!item?.cmd) return;
      const choice = { cmd: item.cmd, cwd: item.cwd || "" };
      if (seen.some((c) => sameChoice(c, choice))) return;
      seen.push(choice);
      s.items.push({ ...item, cwd: choice.cwd });
    };

    const top = section("");
    if (info?.command) {
      push(top, {
        cmd: info.command,
        cwd: info.cwd,
        label: "Auto: " + describe({ cmd: info.command, cwd: info.cwd }),
        hint: info.label,
        auto: true,
      });
    }

    const lead = info?.main?.command ? info.main : info?.subs?.[0] || info?.main;
    const buckets = [["Run", "run"], ["Build & test", "build"], ["Setup", "setup"], ["More", "other"]];
    if (lead) {
      for (const [title, key] of buckets) {
        const s = section(title);
        for (const o of lead[key]) push(s, { cmd: o.cmd, cwd: lead.rel, label: o.cmd, hint: lead.rel || "" });
      }
    }

    const others = (info?.subs || []).filter((p) => p !== lead);
    if (others.length) {
      const s = section("Other folders");
      for (const p of others) {
        push(s, { cmd: p.command, cwd: p.rel, label: describe({ cmd: p.command, cwd: "" }), hint: p.rel + " · " + p.label });
        for (const o of p.run.slice(0, 2)) push(s, { cmd: o.cmd, cwd: p.rel, label: o.cmd, hint: p.rel });
      }
    }

    const mine = section("Your commands");
    for (const c of customCommands()) push(mine, { cmd: c, cwd: "", label: c, custom: true });

    const recent = section("Recent");
    for (const r of recentRuns()) push(recent, { cmd: r.cmd, cwd: r.cwd || "", label: r.cmd, hint: r.cwd || "", recent: true });

    const end = section("");
    push(end, { cmd: "__file__", cwd: "", label: "Run the open file" });
    end.items.push({ cmd: "__new__", cwd: "", label: "+ Add a command…", adder: true });

    return { info, sections: sections.filter((s) => s.items.length) };
  }

  window.app.startOptions = startOptions;

  async function refreshStartTitle() {
    const btn = el("btn-start-project");
    const install = el("btn-install");
    const chosen = savedStart();
    const info = ex().root() ? await detectProject() : null;

    if (btn) {
      const what = chosen ? describe(chosen) : info?.command ? describe({ cmd: info.command, cwd: info.cwd }) : "the open file";
      const tip = "Start: " + what + (chosen ? "  ·  picked from the list" : info?.command ? "  ·  auto (" + info.label + ")" : "");
      btn.dataset.tip = tip;
      btn.removeAttribute("title");
    }
    if (install) {
      const tip = info?.setup ? "Install: " + describe(info.setup) : "Install dependencies";
      install.dataset.tip = tip;
      install.removeAttribute("title");
    }
  }

  window.app.refreshStartTitle = refreshStartTitle;

  let menuClosedAt = 0;

  function placeMenu(menu, anchor) {
    const box = anchor.getBoundingClientRect();
    menu.style.visibility = "hidden";
    document.body.appendChild(menu);

    const below = window.innerHeight - box.bottom - 12;
    const above = box.top - 12;
    const natural = menu.getBoundingClientRect().height;
    const down = natural <= below || below >= above;
    const room = Math.max(120, down ? below : above);
    if (natural > room) menu.style.maxHeight = Math.floor(room) + "px";

    const r = menu.getBoundingClientRect();
    const left = Math.min(box.left, window.innerWidth - r.width - 8);
    const top = down ? box.bottom + 4 : Math.max(8, box.top - r.height - 4);
    menu.style.left = Math.round(Math.max(8, left)) + "px";
    menu.style.top = Math.round(top) + "px";
    menu.style.visibility = "";
  }

  window.app.chooseStart = async function (anchorEl) {
    const existing = document.getElementById("start-menu");
    if (existing) { existing.remove(); return; }
    if (Date.now() - menuClosedAt < 250) return;
    if (!ex().root()) { toast("Open a folder first (Ctrl+O)", "warn"); return; }

    const { sections } = await startOptions();
    const saved = savedStart();

    const menu = document.createElement("div");
    menu.id = "start-menu";
    menu.className = "context-menu";

    const head = document.createElement("div");
    head.className = "start-menu-head";
    const autoItem = sections[0]?.items.find((i) => i.auto);
    head.textContent = "Start runs: " + (saved ? describe(saved) : autoItem ? describe(autoItem) + " (auto)" : "the open file");
    head.title = head.textContent;
    menu.appendChild(head);

    const anchor = anchorEl || document.getElementById("btn-start-pick");
    const close = () => {
      menu.remove();
      anchor?.classList.remove("is-open");
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
    };
    const outside = (e) => {
      if (menu.contains(e.target)) return;
      menuClosedAt = anchor && anchor.contains(e.target) ? Date.now() : 0;
      close();
    };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };

    for (const s of sections) {
      if (s.title) {
        const title = document.createElement("div");
        title.className = "start-menu-head";
        title.style.cssText = "margin-top:4px;padding:6px 10px 3px;border-bottom:none;text-transform:uppercase;letter-spacing:.6px;font-size:9px;";
        title.textContent = s.title;
        menu.appendChild(title);
      } else if (menu.children.length > 1) {
        const sep = document.createElement("div");
        sep.className = "menu-separator";
        menu.appendChild(sep);
      }

      for (const opt of s.items) {
        const row = document.createElement("div");
        row.className = "menu-item";
        const isOn = opt.auto ? !saved : sameChoice(saved, opt);
        if (isOn) row.classList.add("is-active");
        if (opt.recent) row.classList.add("is-recent");

        const text = document.createElement("span");
        text.textContent = opt.label;
        text.title = opt.cmd.startsWith("__") ? opt.label : opt.cmd + (opt.cwd ? "  ·  in " + opt.cwd : "");
        row.appendChild(text);

        if (opt.hint) {
          const hint = document.createElement("span");
          hint.textContent = opt.hint;
          hint.style.cssText = "flex:0 0 auto;margin-left:10px;font-size:10px;opacity:.55;font-family:var(--font-mono);";
          row.appendChild(hint);
        }

        if (opt.custom) {
          const del = document.createElement("button");
          del.className = "start-del";
          del.title = "Remove";
          del.textContent = "×";
          del.addEventListener("click", (e) => {
            e.stopPropagation();
            saveCustom(customCommands().filter((c) => c !== opt.cmd));
            if (sameChoice(savedStart(), opt)) rememberStart(null);
            row.remove();
            refreshStartTitle();
          });
          row.appendChild(del);
        }

        row.addEventListener("click", async () => {
          close();

          if (opt.adder) {
            const suggestion = saved?.cmd && !saved.cmd.startsWith("__") ? saved.cmd : autoItem?.cmd && !autoItem.cmd.startsWith("__") ? autoItem.cmd : "npm run dev";
            const cmd = (await window.ui.prompt?.("Command to run with Start", suggestion, "Add"))?.trim();
            if (!cmd) return;
            saveCustom([cmd, ...customCommands().filter((c) => c !== cmd)]);
            rememberStart({ cmd, cwd: "" });
            refreshStartTitle();
            window.app.startProject();
            return;
          }

          rememberStart(opt.auto ? null : { cmd: opt.cmd, cwd: opt.cwd });
          refreshStartTitle();
          window.app.startProject();
        });
        if (!opt.adder) row.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const plain = !opt.cmd.startsWith("__");
          const dir = () => (opt.cwd ? cwdPath(opt.cwd) : ex().root());
          const choice = opt.auto ? null : { cmd: opt.cmd, cwd: opt.cwd };
          const items = [
            { label: "Run and make it the Start command", icon: "play", run: () => { close(); rememberStart(choice); refreshStartTitle(); window.app.startProject(); } },
            plain && { label: "Run once", icon: "play", run: () => { close(); run(opt.cmd, { cwd: dir() }); } },
            plain && { label: "Run in a new terminal", icon: "terminal", run: () => { close(); const n = makeSession(opt.label.slice(0, 30)); n.named = true; setActive(n.id); run(opt.cmd, { cwd: dir(), session: n }); } },
            { label: "Make it the Start command", icon: "check", disabled: isOn, run: () => { close(); rememberStart(choice); refreshStartTitle(); toast("Start now runs: " + describe(opt), "ok", 2500); } },
            plain && { label: "Debug it", icon: "bug", run: () => { close(); rememberStart(choice); refreshStartTitle(); window.app.debugProject(); } },
            null,
            plain && { label: "Copy command", icon: "copy", run: () => { close(); copyText(opt.cmd); } },
            opt.custom && { label: "Edit…", icon: "rename", run: async () => {
              close();
              const next = (await window.ui.prompt?.("Command to run with Start", opt.cmd, "Save"))?.trim();
              if (!next || next === opt.cmd) return;
              saveCustom(customCommands().map((c) => (c === opt.cmd ? next : c)));
              if (sameChoice(savedStart(), opt)) rememberStart({ cmd: next, cwd: "" });
              refreshStartTitle();
            } },
            opt.custom && { label: "Remove", icon: "trash", danger: true, run: () => {
              close();
              saveCustom(customCommands().filter((c) => c !== opt.cmd));
              if (sameChoice(savedStart(), opt)) rememberStart(null);
              refreshStartTitle();
            } },
          ];
          window.ui.menuAt(e.clientX, e.clientY, items.filter((x) => x !== false && x !== undefined && x !== ""), { title: opt.label.slice(0, 50), cls: "start-item-menu" });
        });
        menu.appendChild(row);
      }
    }

    const tasks = [
      ...(window.app.workspace?.tasks?.() || []).map((t) => ({ label: t.label, hint: "tasks.json", run: () => window.app.workspace.runTask(t.label) })),
      ...(window.app.extensions?.tasks?.() || []).map((t) => ({ label: t.label, hint: "extension", run: () => window.app.commands.exec(t.id) })),
    ];
    if (tasks.length) {
      const title = document.createElement("div");
      title.className = "start-menu-head";
      title.style.cssText = "margin-top:4px;padding:6px 10px 3px;border-bottom:none;text-transform:uppercase;letter-spacing:.6px;font-size:9px;";
      title.textContent = "Tasks";
      menu.appendChild(title);
      for (const t of tasks) {
        const row = document.createElement("div");
        row.className = "menu-item start-task";
        const text = document.createElement("span");
        text.textContent = t.label;
        const hint = document.createElement("span");
        hint.textContent = t.hint;
        hint.style.cssText = "flex:0 0 auto;margin-left:10px;font-size:10px;opacity:.55;font-family:var(--font-mono);";
        row.append(text, hint);
        row.addEventListener("click", () => { close(); Promise.resolve(t.run()).catch((err) => toast(String(err?.message || err), "err", 6000)); });
        menu.appendChild(row);
      }
    }

    placeMenu(menu, anchor || document.getElementById("btn-start-project"));
    anchor?.classList.add("is-open");
    setTimeout(() => {
      document.addEventListener("mousedown", outside, true);
      document.addEventListener("keydown", onKey, true);
      window.addEventListener("resize", close);
    }, 0);
  };

  function debugWrap(cmd) {
    const isScript = /^(npm|pnpm|yarn|bun)\b/.test(cmd);
    const shell = resolveShell(active());
    const withEnv = (pairs, line) => shell === "powershell"
      ? pairs.map(([k, v]) => `$env:${k}='${v}'; `).join("") + line
      : shell === "cmd"
        ? pairs.map(([k, v]) => `set "${k}=${v}"&& `).join("") + line
        : shell === "fish"
          ? "env " + pairs.map(([k, v]) => `${k}='${v}' `).join("") + line
          : pairs.map(([k, v]) => `${k}='${v}' `).join("") + line;

    if (/electron/i.test(cmd)) {
      const flagged = (isScript ? cmd + " --" : cmd) + " --inspect=5858 --remote-debugging-port=9222";
      return {
        cmd: withEnv([["ELECTRON_ENABLE_LOGGING", "1"], ["ELECTRON_ENABLE_STACK_DUMPING", "1"], ["NODE_ENV", "development"]], flagged),
        note: "Electron · console goes to the terminal · main 5858 · renderer localhost:9222",
      };
    }

    if (/tauri/i.test(cmd)) {
      return {
        cmd: withEnv([["RUST_BACKTRACE", "full"], ["RUST_LOG", "debug"], ["WEBKIT_DISABLE_COMPOSITING_MODE", "1"]], cmd),
        note: "Tauri · full backtrace · verbose log · right click in the window to Inspect",
      };
    }

    if (/^cargo\b/i.test(cmd)) {
      return { cmd: withEnv([["RUST_BACKTRACE", "full"], ["RUST_LOG", "debug"]], cmd), note: "Rust · full backtrace · RUST_LOG=debug" };
    }

    if (/manage\.py/i.test(cmd)) {
      return { cmd: withEnv([["DJANGO_DEBUG", "1"], ["PYTHONFAULTHANDLER", "1"]], cmd.replace(/^python3?/i, (x) => x + " -X dev -u")), note: "Django · dev mode · error pages on" };
    }

    if (/uvicorn/i.test(cmd)) {
      const extra = (/--reload\b/.test(cmd) ? "" : " --reload") + (/--log-level\b/.test(cmd) ? "" : " --log-level debug");
      return { cmd: cmd + extra, note: "FastAPI · auto reload · verbose log" };
    }

    if (/flask/i.test(cmd)) {
      return { cmd: withEnv([["FLASK_DEBUG", "1"], ["FLASK_ENV", "development"]], cmd), note: "Flask · debugger on" };
    }

    if (/^python/i.test(cmd)) {
      return { cmd: withEnv([["PYTHONFAULTHANDLER", "1"]], cmd.replace(/^python3?/i, (x) => x + " -X dev -u")), note: "Python · dev mode · unbuffered output · crash traces" };
    }

    if (/^node\s/i.test(cmd)) {
      return { cmd: cmd.replace(/^node/i, "node --inspect --trace-warnings"), note: "Node · debugger on 9229 · warning traces" };
    }

    if (/^deno\s+run/i.test(cmd)) {
      return { cmd: cmd.replace(/^deno\s+run/i, "deno run --inspect-wait"), note: "Deno · debugger waiting" };
    }

    if (/^deno\b/i.test(cmd)) {
      return { cmd: withEnv([["DENO_LOG", "debug"]], cmd), note: "Deno · verbose log" };
    }

    if (/^go\s/i.test(cmd)) {
      return { cmd: withEnv([["GOTRACEBACK", "all"]], cmd), note: "Go · all stack traces" };
    }

    if (/^dotnet\b/i.test(cmd)) {
      return { cmd: withEnv([["DOTNET_ENVIRONMENT", "Development"], ["ASPNETCORE_ENVIRONMENT", "Development"]], cmd), note: ".NET · development environment" };
    }

    if (/gradlew|mvn/i.test(cmd)) {
      return { cmd: cmd + " --debug", note: "Java · verbose build log" };
    }

    if (/artisan|php/i.test(cmd)) {
      return { cmd: withEnv([["APP_DEBUG", "true"], ["APP_ENV", "local"]], cmd), note: "PHP · debugging on" };
    }

    if (/rails|bundle/i.test(cmd)) {
      return { cmd: withEnv([["RAILS_ENV", "development"], ["RUBY_DEBUG_OPEN", "true"]], cmd), note: "Ruby · development env · debugger" };
    }

    if (/flutter/i.test(cmd)) {
      return { cmd: cmd + " --debug --verbose", note: "Flutter · debug build" };
    }

    if (isScript) {
      return { cmd: withEnv([["NODE_ENV", "development"], ["NODE_OPTIONS", "--trace-warnings"]], cmd), note: "Node project · development env · warning traces" };
    }

    return { cmd, note: "No extra flags for this project, the command runs as is" };
  }

  function guessKind(cmd) {
    if (/\b(tauri|electron)\b|^flutter\s+run\b/i.test(cmd)) return "desktop";
    if (/^(cargo\s+run|go\s+run|dotnet\s+run|swift\s+run|zig\s+build\s+run|dart\s+run)\b/i.test(cmd)) return "native";
    return "web";
  }

  async function previewSite(dir) {
    const file = fsx().joinPath(dir, "index.html");
    if (!(await fsx().exists(file))) { toast("index.html not found", "warn"); return; }
    await ex().open(file);
    const frame = el("live-preview-frame");
    if (!frame || frame.style.display === "none") window.ui.toggleLivePreview();
  }

  async function resolveStart() {
    const chosen = savedStart();
    const info = await detectProject();
    const pickd = chosen || (info?.command ? { cmd: info.command, cwd: info.cwd } : null);
    if (!pickd) return { pickd: null, info, kind: "none" };
    const kind = chosen ? guessKind(pickd.cmd) : info.kind;
    return { pickd, info, kind, chosen };
  }

  async function startDir(pickd) {
    if (!pickd?.cwd) return ex().root();
    const dir = cwdPath(pickd.cwd);
    if (await fsx().exists(dir)) return dir;
    toast("Folder not found: " + pickd.cwd + " · Start is back to auto", "warn", 6000);
    rememberStart(null);
    refreshStartTitle();
    return null;
  }

  window.app.debugProject = async function () {
    if (!ex().root()) { toast("Open a folder first (Ctrl+O)", "warn"); return; }
    const ses = active() || makeSession();
    const { pickd, kind } = await resolveStart();

    let base = null;
    let dir = ex().root();

    if (!pickd || pickd.cmd === "__file__") {
      const path = ex()?.active?.();
      if (!path) { toast("Open a file first", "warn"); return; }
      const ext = fsx().extOf(path);
      const quoted = quotePath(path, ses);
      base = ext === "py" ? `${PY} ${quoted}`
           : ext === "js" || ext === "mjs" ? `node ${quoted}`
           : ext === "go" ? `go run ${quoted}`
           : null;
      if (!base) return window.app.runCode();
    } else if (pickd.cmd === "__preview__") {
      toast("A static site has nothing to debug · use Preview", "info");
      return;
    } else {
      base = pickd.cmd;
      dir = await startDir(pickd);
      if (!dir) return;
    }

    const { cmd, note } = debugWrap(base);
    logTo(ses, "debug mode", "cmd");
    logTo(ses, note, "info");
    if (cmd !== base) logTo(ses, "normal: " + base, "out");

    return run(cmd, { session: ses, cwd: dir, desktop: kind === "desktop" || kind === "native", remember: false });
  };

  window.app.startProject = async function () {
    if (!ex().root()) return window.app.runCode();
    const { pickd, info, kind, chosen } = await resolveStart();
    if (!pickd || pickd.cmd === "__file__") return window.app.runCode();

    const dir = await startDir(pickd);
    if (!dir) return;
    if (pickd.cmd === "__preview__") return previewSite(dir);

    if (kind === "desktop") {
      const frame = el("live-preview-frame");
      if (frame && frame.style.display !== "none") window.ui.toggleLivePreview();
      toast((chosen ? "The app" : info.label + " app") + " will open in its own window", "ok", 4000);
    }
    return run(pickd.cmd, { cwd: dir, desktop: kind === "desktop" || kind === "native" });
  };

  window.app.installDeps = async function () {
    if (!ex().root()) { toast("Open a folder first (Ctrl+O)", "warn"); return; }
    const info = await detectProject(true);
    if (!info?.setup) { toast("Nothing to install for this project", "info"); return; }
    const dir = info.setup.cwd ? cwdPath(info.setup.cwd) : ex().root();
    return run(info.setup.cmd, { cwd: dir });
  };

  window.app.runNpm = function (cmd) {
    if (cmd === "install") return window.app.installDeps();
    const line = cmd === "start" ? "npm start" : `npm run ${cmd}`;
    return run(line);
  };

  const PY = FAMILY === "windows" ? "python" : "python3";

  async function cargoDir(path) {
    const root = String(ex().root() || "").replace(/[\\/]+$/, "");
    let dir = fsx().dirName(path);
    while (dir && dir.length >= root.length) {
      try { if (await fsx().exists(fsx().joinPath(dir, "Cargo.toml"))) return dir; } catch (_) {}
      const up = fsx().dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return null;
  }

  async function csprojDir(path) {
    const root = String(ex().root() || "").replace(/[\\/]+$/, "");
    let dir = fsx().dirName(path);
    while (dir && dir.length >= root.length) {
      try { if ((await fsx().readDir(dir)).some((e) => /\.(cs|fs)proj$/i.test(e.name))) return dir; } catch (_) {}
      const up = fsx().dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return null;
  }

  function thenRun(first, second, session) {
    return resolveShell(session) === "powershell" ? `${first}; if ($LASTEXITCODE -eq 0) { ${second} }` : `${first} && ${second}`;
  }

  function exeCall(path, session) {
    const q = quotePath(path, session);
    return resolveShell(session) === "powershell" ? "& " + q : q;
  }

  let tsCmd = null;

  async function tsRunner() {
    if (tsCmd) return tsCmd;
    let v = [];
    try {
      const node = (await TA().core.invoke("lsp_which", { names: ["node"], check: [] })).node;
      const r = node && await TA().core.invoke("proc_run", { program: node, args: ["--version"], cwd: "", timeout: 20 });
      v = String(r?.stdout || "").trim().replace(/^v/, "").split(".").map(Number);
    } catch (_) {}
    const [major, minor] = v;
    const quiet = major === 22 || major === 23 ? " --disable-warning=ExperimentalWarning" : "";
    if (major > 23 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18)) tsCmd = "node" + quiet;
    else if (major === 23 || (major === 22 && minor >= 6)) tsCmd = "node --experimental-strip-types" + quiet;
    else tsCmd = "npx tsx";
    return tsCmd;
  }

  async function compiler(names) {
    let found = {};
    try { found = await TA().core.invoke("lsp_which", { names, check: [] }); } catch (_) {}
    return names.find((n) => found[n]) || null;
  }

  async function jsRuntime(path) {
    const root = String(ex().root() || "").replace(/[\\/]+$/, "");
    let dir = fsx().dirName(path);
    while (dir && dir.length >= root.length) {
      for (const [file, tool] of [["deno.json", "deno"], ["deno.jsonc", "deno"], ["bun.lock", "bun"], ["bun.lockb", "bun"]]) {
        if (await fsx().exists(fsx().joinPath(dir, file)).catch(() => false)) return tool;
      }
      if (await fsx().exists(fsx().joinPath(dir, "package.json")).catch(() => false)) return null;
      const up = fsx().dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return null;
  }

  async function toolPath(names) {
    const hit = await compiler(names);
    if (hit) return hit;
    const st = await TA().core.invoke("tools_status").catch(() => null);
    return names.map((n) => st?.launch?.[n]?.command).find(Boolean) || null;
  }

  async function documentLine(path, ext, session) {
    const dir = fsx().dirName(path);
    const file = quotePath(fsx().baseName(path), session);
    const pdf = path.replace(/\.[^.\\/]+$/, ".pdf");
    if (ext === "typ") {
      const typst = await toolPath(["typst"]);
      if (!typst) { toast("The Typst compiler was not found. Install it from Add-ons.", "err", 7000); return null; }
      return { line: cdPrefix(dir, session) + exeCall(typst, session) + " compile " + file, pdf };
    }
    const tex = await compiler(["latexmk", "tectonic", "pdflatex"]);
    if (!tex) { toast("LaTeX was not found. Install TeX Live, MiKTeX or Tectonic first.", "err", 7000); return null; }
    const args = tex === "latexmk" ? " -pdf -interaction=nonstopmode -file-line-error " : tex === "pdflatex" ? " -interaction=nonstopmode -file-line-error " : " ";
    return { line: cdPrefix(dir, session) + tex + args + file, pdf };
  }

  async function openFreshPdf(pdf, since) {
    const info = await fsx().stat(pdf).catch(() => null);
    const when = info?.mtime ? new Date(info.mtime).getTime() : 0;
    if (when && when >= since - 1000) await window.app.openFile(pdf);
  }

  async function compiledLine(path, ext, session) {
    const quoted = quotePath(path, session);
    const stem = fsx().baseName(path).replace(/\.[^.]+$/, "");
    const out = (name) => TA().core.invoke("debug_build_dir").then((d) => fsx().joinPath(d, name));

    if (ext === "c" || ext === "cpp" || ext === "cc" || ext === "cxx") {
      const cpp = ext !== "c";
      const cc = await compiler(cpp ? ["c++", "g++", "clang++"] : ["cc", "gcc", "clang"]);
      if (!cc) { toast("No " + (cpp ? "C++" : "C") + " compiler was found. Install GCC or Clang first.", "err", 7000); return null; }
      const exe = await out(stem + (FAMILY === "windows" ? ".exe" : ""));
      return thenRun(`${cc} ${quoted} -o ${quotePath(exe, session)}`, exeCall(exe, session), session);
    }
    if (["f90", "f95", "f03", "f08", "f", "for"].includes(ext)) {
      const fc = await compiler(["gfortran", "flang", "flang-new"]);
      if (!fc) { toast("No Fortran compiler was found. Install gfortran first.", "err", 7000); return null; }
      const exe = await out(stem + (FAMILY === "windows" ? ".exe" : ""));
      return thenRun(`${fc} ${quoted} -o ${quotePath(exe, session)}`, exeCall(exe, session), session);
    }
    if (ext === "kt") {
      if (!(await compiler(["kotlinc"]))) { toast("kotlinc was not found. Install the Kotlin compiler to run .kt files.", "err", 7000); return null; }
      const jar = await out(stem + ".jar");
      return thenRun(`kotlinc ${quoted} -include-runtime -d ${quotePath(jar, session)}`, `java -jar ${quotePath(jar, session)}`, session);
    }
    if (ext === "cs") {
      const proj = await csprojDir(path);
      return proj ? `dotnet run --project ${quotePath(proj, session)}` : `dotnet run ${quoted}`;
    }
    if (ext === "fs") {
      const proj = await csprojDir(path);
      if (!proj) { toast("An .fs file runs inside an .fsproj project · F# scripts (.fsx) run on their own", "warn", 6000); return null; }
      return `dotnet run --project ${quotePath(proj, session)}`;
    }
    if (ext === "scala" || ext === "sc") {
      const tool = await compiler(["scala-cli", "scala"]);
      if (!tool) { toast("Scala was not found. Install it with Coursier (cs setup) first.", "err", 7000); return null; }
      return `${tool} run ${quoted}`;
    }
    if (ext === "clj" || ext === "cljc") {
      const tool = await compiler(["clojure", "bb"]);
      if (!tool) { toast("Clojure was not found. Install the Clojure CLI or Babashka first.", "err", 7000); return null; }
      return tool === "bb" ? `bb ${quoted}` : `clojure -M ${quoted}`;
    }
    if (ext === "gleam") {
      const root = String(ex().root() || "").replace(/[\\/]+$/, "");
      let dir = fsx().dirName(path);
      while (dir && dir.length >= root.length && !(await fsx().exists(fsx().joinPath(dir, "gleam.toml")).catch(() => false))) {
        const up = fsx().dirName(dir);
        if (!up || up === dir) { dir = ""; break; }
        dir = up;
      }
      if (!dir || dir.length < root.length) { toast("Gleam code runs inside a project · no gleam.toml was found above this file", "warn", 6000); return null; }
      return cdPrefix(dir, session) + "gleam run";
    }
    return null;
  }

  function isVFile(path) {
    const model = window.monaco?.editor?.getModel?.(window.monaco.Uri.file(path));
    if (model?.getLanguageId?.() === "v") return true;
    const text = model?.getValue?.() ?? window.editor?.getModel?.()?.getValue?.() ?? "";
    return ex()?.languageFor?.(window.app.fsx.baseName(path), text) === "v";
  }

  window.app.runCode = async function () {
    const path = ex().active();
    if (!path) { toast("Open a file first", "warn"); return; }
    if (ex().isUntitled?.(path)) { toast("Save the file first (Ctrl+S)", "warn"); return; }

    const ext = window.app.fsx.extOf(path);

    if (ext === "html" || ext === "htm") { window.ui.toggleLivePreview(); return; }

    const quoted = quotePath(path, active());

    if (ext === "rs") {
      const dir = await cargoDir(path);
      if (!dir) { toast("No Cargo.toml found for this file", "warn"); return; }
      return run("cargo run", { cwd: dir });
    }

    if (ext === "typ" || ext === "tex") {
      if (ex().isDirty?.(path)) await window.app.saveFile();
      const doc = await documentLine(path, ext, active());
      if (!doc) return;
      const since = Date.now();
      const s = await run(doc.line);
      s?.done?.then(() => openFreshPdf(doc.pdf, since)).catch(() => {});
      return s;
    }

    if (["c", "cpp", "cc", "cxx", "kt", "cs", "fs", "scala", "sc", "clj", "cljc", "gleam", "f90", "f95", "f03", "f08", "f", "for"].includes(ext)) {
      if (ex().isDirty?.(path)) await window.app.saveFile();
      const built = await compiledLine(path, ext, active());
      return built ? run(built) : undefined;
    }

    if (["js", "mjs", "cjs", "ts", "mts", "cts"].includes(ext)) {
      const rt = await jsRuntime(path);
      if (rt) {
        const bin = await toolPath([rt]);
        if (!bin) { toast((rt === "deno" ? "Deno" : "Bun") + " was not found. Install it from Add-ons.", "err", 7000); return; }
        return run(exeCall(bin, active()) + (rt === "deno" ? " run " : " ") + quoted);
      }
    }

    const line =
      ext === "js" || ext === "mjs" || ext === "cjs" ? `node ${quoted}` :
      ext === "ts" || ext === "mts" || ext === "cts" ? `${await tsRunner()} ${quoted}` :
      ext === "py"                                   ? `${PY} ${quoted}` :
      ext === "go"                                   ? `go run ${quoted}` :
      ext === "ps1"                                  ? `powershell -NoProfile -ExecutionPolicy Bypass -File ${quoted}` :
      ext === "java"                                 ? `java ${quoted}` :
      ext === "kts"                                  ? `kotlinc -script ${quoted}` :
      ext === "rb"                                   ? `ruby ${quoted}` :
      ext === "php"                                  ? `php ${quoted}` :
      ext === "dart"                                 ? `dart run ${quoted}` :
      ext === "lua"                                  ? `lua ${quoted}` :
      ext === "zig"                                  ? `zig run ${quoted}` :
      ext === "sh" || ext === "bash"                 ? `bash ${quoted}` :
      ext === "zsh"                                  ? `zsh ${quoted}` :
      ext === "fish"                                 ? `fish ${quoted}` :
      ext === "pl"                                   ? `perl ${quoted}` :
      ext === "swift"                                ? `swift ${quoted}` :
      ext === "exs" || ext === "ex"                  ? `elixir ${quoted}` :
      ext === "r"                                    ? `Rscript ${quoted}` :
      ext === "jl"                                   ? `julia ${quoted}` :
      ext === "hs"                                   ? `runghc ${quoted}` :
      ext === "mojo"                                 ? `mojo run ${quoted}` :
      ext === "ml"                                   ? `ocaml ${quoted}` :
      ext === "nim"                                  ? `nim r ${quoted}` :
      ext === "odin"                                 ? `odin run ${quoted} -file` :
      ext === "d"                                    ? `rdmd ${quoted}` :
      ext === "cr"                                   ? `crystal run ${quoted}` :
      ext === "groovy"                               ? `groovy ${quoted}` :
      ext === "rkt"                                  ? `racket ${quoted}` :
      ext === "escript"                              ? `escript ${quoted}` :
      ext === "fsx"                                  ? `dotnet fsi ${quoted}` :
      ext === "vsh" || (ext === "v" && isVFile(path)) ? `v run ${quoted}` :
      ext === "lean"                                 ? `lean --run ${quoted}` :
      ext === "luau"                                 ? `luau ${quoted}` :
      ext === "nu"                                   ? `nu ${quoted}` :
      ext === "wat"                                  ? `wasmtime ${quoted}` :
      ext === "cue"                                  ? `cue eval ${quoted}` :
      null;

    if (!line) { toast("Don't know how to run ." + ext + " files", "warn"); return; }
    return run(line);
  };

  window.app.runCommand = run;
  window.app.newTerminal = (title) => makeSession(title);
  window.app.stopTerminalCommand = (s) => stopSession(s);
  window.app.shellCommandLine = (session, { cwd, env, args }) => {
    const shell = resolveShell(session);
    const q = (a) => quotePath(a, session);
    const vars = Object.entries(env || {}).filter(([k, v]) => v != null && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
    let prefix = "";
    if (vars.length) {
      if (shell === "powershell") prefix = vars.map(([k, v]) => "$env:" + k + "=" + q(v) + "; ").join("");
      else if (shell === "cmd") prefix = vars.map(([k, v]) => 'set "' + k + "=" + String(v).replace(/"/g, "") + '" && ').join("");
      else prefix = "env " + vars.map(([k, v]) => k + "=" + q(v)).join(" ") + " ";
    }
    const parts = (args || []).map(q);
    if (shell === "powershell" && parts.length) parts[0] = "& " + parts[0];
    return (cwd ? cdPrefix(cwd, session) : "") + prefix + parts.join(" ");
  };
  window.app.runCommandSession = async (line, opts) => (await run(line, opts)) || active();
  window.app.stopCommand = stop;

  let wired = false;

  function keyBytes(e) {
    const k = e.key;
    if (e.ctrlKey && e.altKey && k.length === 1) return k;
    if (e.ctrlKey && !e.altKey && !e.metaKey && k.length === 1) {
      const c = k.toLowerCase().charCodeAt(0);
      if (c >= 97 && c <= 122) return String.fromCharCode(c - 96);
      return { "[": "\x1b", "\\": "\x1c", "]": "\x1d", " ": "\x00", "/": "\x1f" }[k] || null;
    }
    if (k === "Tab" && e.shiftKey) return "\x1b[Z";
    const map = {
      Enter: "\r", Backspace: "\x7f", Tab: "\t", Escape: "\x1b",
      ArrowUp: "\x1b[A", ArrowDown: "\x1b[B", ArrowRight: "\x1b[C", ArrowLeft: "\x1b[D",
      Home: "\x1b[H", End: "\x1b[F", Delete: "\x1b[3~", Insert: "\x1b[2~", PageUp: "\x1b[5~", PageDown: "\x1b[6~",
    };
    if (map[k]) return (e.altKey ? "\x1b" : "") + map[k];
    if (k.length === 1 && !e.metaKey) return (e.altKey ? "\x1b" : "") + k;
    return null;
  }

  function interrupt(ses) {
    const cmd = ses.running;
    if (cmd) cmd.interruptAt = Date.now();
    PTY().write(ses, "\x03");
  }

  function diagnose(ses) {
    logTo(ses, "cooper version", "cmd");
    logTo(ses, "Cooper Studio — " + [window.app.shellBuild, window.app.ptyBuild, window.app.terminalBuild].join(" · "), "out");
    logTo(ses, "platform: " + FAMILY + " · shell: " + (ses.pt?.shell || resolveShell(ses)) +
      (ses.pt ? " (" + (ses.pt.integrated ? "integrated" : "plain") + ")" : " (not started)") +
      " · dir: " + (workDir(ses) || "-"), "out");
    logTo(ses, "modules: " + [window.app.searchBuild || "search missing", window.app.findBuild || "find missing"].join(" · "), "out");
    (async () => {
      const info = await detectProject(true);
      const chosen = savedStart();
      logTo(ses, "project: " + (info?.label || "-") + " (" + (info?.kind || "-") + ")", "out");
      logTo(ses, "Start runs: " + (chosen ? describe(chosen) : info?.command ? describe({ cmd: info.command, cwd: info.cwd }) : "the open file"), "out");
      logTo(ses, "Install runs: " + (info?.setup ? describe(info.setup) : "-"), "out");
    })();
  }

  let suggestion = null;

  function clearSuggestion() {
    suggestion?.hint?.remove();
    suggestion = null;
  }

  const RISKY = [
    [/\brm\s+(-[a-zA-Z]*[rRf][a-zA-Z]*\s+)+/, "it deletes files"],
    [/\b(Remove-Item\b[^|;]*-Recurse|rmdir\s+\/s|del\s+\/[sq])/i, "it deletes files"],
    [/\bsudo\b|\bdoas\b|\brunas\b/, "it runs as administrator"],
    [/\b(mkfs(\.\w+)?|fdisk|parted|wipefs|diskpart|format\s+[a-z]:)\b/i, "it changes disks"],
    [/\bdd\s+[^|;]*\bof=/, "it writes raw data to a file or disk"],
    [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|push\s+[^|;]*(--force|-f\b)|checkout\s+--\s|restore\s)/, "it throws away git work"],
    [/\b(curl|wget|iwr|Invoke-WebRequest)\b[^|]*\|\s*(sudo\s+)?(ba|z|fi)?sh\b|\biex\b/i, "it runs a script from the internet"],
    [/\bchmod\s+(-R\s+)?[0-7]*777\b|\bchown\s+-R\b/, "it changes permissions widely"],
    [/(^|[^>])>\s*(\/dev\/sd|\/etc\/|~\/\.)/, "it overwrites a system or settings file"],
    [/\b(shutdown|reboot|poweroff|halt)\b|Stop-Computer|Restart-Computer/i, "it turns the computer off or restarts it"],
    [/:\(\)\s*\{\s*:\|:&\s*\};:/, "it is a fork bomb"],
  ];
  function riskOf(cmd) {
    for (const [re, why] of RISKY) if (re.test(cmd)) return why;
    return "";
  }
  window.app.commandRisk = riskOf;

  async function askCommand(ses, question, input) {
    const AI = window.app.ai;
    if (!AI) return;
    const ready = await AI.readiness().catch(() => ({ ok: false }));
    if (!ready.ok) {
      toast("Connect an AI model in the AI panel (Models) to turn a description into a command", "info", 5000);
      input.value = "# " + question;
      return;
    }
    clearSuggestion();
    const area = input.closest(".terminal-input-area");
    const hint = document.createElement("span");
    hint.className = "term-ai-hint is-busy";
    hint.textContent = "Asking the AI for a command…";
    area?.appendChild(hint);
    suggestion = { hint, question };
    const before = input.placeholder;
    input.placeholder = "";
    const shell = resolveShell(ses);
    const label = SHELLS[chosenShell(ses) || shell]?.label || shell;
    const os = FAMILY === "windows" ? "Windows" : /Mac/i.test(navigator.platform) ? "macOS" : "Linux";
    let recent = "";
    try { recent = String(window.app.aiTools?.terminalText?.({ commands: 3, max_chars: 4000 }) || ""); } catch (_) {}
    if (/has no tabs|not available/i.test(recent)) recent = "";
    try {
      const raw = await AI.complete(
        "Request: " + question + "\n\nShell: " + label + " on " + os + "\nCurrent folder: " + (workDir(ses) || "unknown") +
          (recent.trim() ? "\n\nWhat the terminal showed lately (use it when the request refers to it, like \"fix that error\"):\n" + recent.trim() : ""),
        {
          system: "You turn a request into ONE shell command for the given shell and system. Reply with only the command on a single line: no explanation, no quotes around it, no code fences. Join steps with the shell's own operators when several are needed. When the request is unclear, prefer a safe, read-only command. Do not use sudo unless it is truly required.",
          override: { maxTokens: 400, thinking: "fast" },
        }
      );
      const cmd = String(raw || "").replace(/```[a-z]*\n?/gi, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0]?.replace(/^\$\s+/, "") || "";
      if (!cmd || suggestion?.hint !== hint) { if (!cmd) toast("The AI did not suggest a command", "info"); clearSuggestion(); return; }
      input.value = cmd;
      input.focus();
      input.setSelectionRange(cmd.length, cmd.length);
      input.dispatchEvent(new Event("input"));
      hint.classList.remove("is-busy");
      const risk = riskOf(cmd);
      hint.classList.toggle("is-risky", !!risk);
      hint.textContent = risk ? "AI suggestion · check it first: " + risk + " · Enter runs it · Esc clears" : "AI suggestion · Enter runs it · Esc clears";
      hint.title = "From: " + question;
      const drop = () => { if (input.value !== cmd) { input.removeEventListener("input", drop); clearSuggestion(); } };
      input.addEventListener("input", drop);
    } catch (err) {
      clearSuggestion();
      toast(String(err?.message || err), "err", 6000);
      input.value = "# " + question;
    } finally {
      input.placeholder = before;
    }
  }

  function submit(ses, line) {
    const input = el("term-input");
    if (!ses || !input) return;
    historyOf(ses).push(line);
    ses.historyAt = ses.history.length;
    saveHistory(ses.history);
    window.app.termLine?.remember(ses, line);
    input.value = "";
    window.app.termLine?.refresh();

    if (line === "clear" || line === "cls") { window.ui.clearOutput(); return; }
    if (line === "cooper version") { diagnose(ses); return; }
    if (/^#\s*\S/.test(line) && !line.includes("\n")) { askCommand(ses, line.replace(/^#\s*/, ""), input); return; }
    clearSuggestion();
    run(line, { session: ses });
    for (const other of castTargets(ses)) {
      if (other.pt?.live || other.running) PTY().write(other, line + "\r");
      else run(line, { session: other });
    }
  }

  function onKey(e, input) {
    const ses = active();
    if (!ses || e.isComposing) return;
    const pt = ses.pt;
    const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (pt?.live) {
      const bytes = keyBytes(e);
      if (!bytes) return;
      e.preventDefault();
      PTY().write(ses, bytes);
      for (const other of castTargets(ses)) if (other.pt?.live) PTY().write(other, bytes);
      PTY().focusLive(ses);
      return;
    }

    if (ses.running) {
      window.app.termLine?.close();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && lower === "f") { e.preventDefault(); findToggle(true); return; }
      if ((e.ctrlKey && !e.shiftKey && lower === "l") || (e.metaKey && lower === "k")) { e.preventDefault(); window.ui.clearOutput(); return; }

      if (pt?.mode && !pt.mode.canonical) {
        const bytes = keyBytes(e);
        if (!bytes) return;
        e.preventDefault();
        if (input.value) { PTY().write(ses, input.value); input.value = ""; }
        PTY().goLive(ses);
        PTY().write(ses, bytes);
        PTY().focusLive(ses);
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        PTY().write(ses, input.value + "\r");
        for (const other of castTargets(ses)) if (other.running || other.pt?.live) PTY().write(other, input.value + "\r");
        input.value = "";
      } else if (e.ctrlKey && !e.altKey && lower === "c") {
        if (input.selectionStart !== input.selectionEnd && input.type !== "password") return;
        e.preventDefault();
        input.value = "";
        interrupt(ses);
      } else if (e.ctrlKey && !e.altKey && lower === "d") {
        e.preventDefault();
        if (input.value) { PTY().write(ses, input.value); input.value = ""; }
        PTY().write(ses, "\x04");
      } else if (e.ctrlKey && !e.altKey && (lower === "z" || e.key === "\\")) {
        e.preventDefault();
        PTY().write(ses, lower === "z" ? "\x1a" : "\x1c");
      } else if (e.key === "Tab" || e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        if (!input.value) PTY().write(ses, keyBytes(e));
      } else if (e.key === "Escape" && !input.value) {
        e.preventDefault();
        PTY().write(ses, "\x1b");
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && lower === "k") {
      e.preventDefault();
      if (!/^#/.test(input.value)) input.value = "# " + input.value.replace(/^\s+/, "");
      input.setSelectionRange(input.value.length, input.value.length);
      input.dispatchEvent(new Event("input"));
      if (input.value.trim() === "#") toast("Describe what you want to do, then press Enter and the AI writes the command", "info", 3500);
      return;
    }

    if (window.app.termLine?.handleKey(e, ses)) return;

    if (e.key === "Escape" && suggestion) {
      e.preventDefault();
      input.value = "";
      input.dispatchEvent(new Event("input"));
      clearSuggestion();
      return;
    }
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const at = input.selectionStart ?? input.value.length;
      const head = input.value.slice(0, at) + "\n";
      openMulti(head + input.value.slice(input.selectionEnd ?? at), head.length);

    } else if (e.key === "Enter") {
      e.preventDefault();
      const line = input.value.trim();
      if (!line) return;
      submit(ses, line);

    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!historyOf(ses).length) return;
      ses.historyAt = Math.max(0, ses.historyAt - 1);
      input.value = ses.history[ses.historyAt] || "";

    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      ses.historyAt = Math.min(historyOf(ses).length, ses.historyAt + 1);
      input.value = ses.history[ses.historyAt] || "";

    } else if (e.ctrlKey && !e.altKey && lower === "c") {
      if (input.selectionStart !== input.selectionEnd) return;
      e.preventDefault();
      input.value = "";
      ses.historyAt = ses.history.length;
      window.app.termLine?.close();
      window.app.termLine?.refresh();

    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && lower === "f") {
      e.preventDefault();
      findToggle(true);

    } else if ((e.ctrlKey && !e.shiftKey && lower === "l") || (e.metaKey && lower === "k")) {
      e.preventDefault();
      window.ui.clearOutput();

    } else if (e.key === "Tab") {
      e.preventDefault();
      completePath(input, ses);
    }
  }

  function hookEngine() {
    const P = PTY();
    if (!P) return;
    const h = P.hooks;
    h.sessions = () => sessions;
    h.activeSession = () => active();
    h.visibleSessions = () => visible();
    h.shellFor = (s) => chosenShell(s);
    h.cwdFor = (s) => (s.remote ? ex()?.root?.() : s.cwd || ex()?.root?.()) || null;
    h.remoteFor = async (s) => {
      if (s.local || s.remote === false) return null;
      if (s.remote) return s.remote;
      const r = await TA().core.invoke("remote_terminal", { cwd: s.cwd || ex()?.root?.() || "" }).catch(() => null);
      s.remote = r || false;
      if (r) { s.title = s.named ? s.title : "remote " + s.id; renderTabs(); }
      return r;
    };
    h.onSpawn = (s) => {
      renderTabs();
      window.app.termLine?.warm(s);
    };
    h.onDispatch = (s, item, tracked) => {
      if (!item.cmd) return;
      item.cmd.startedAt = Date.now();
      window.ui.termBegin?.(s.pane, { command: item.cmd.line, cwd: item.cmd.dir || "", label: item.cmd.label });
      if (tracked) return;
      window.ui.termEnd?.(s.pane, { detached: true });
      if (s.running === item.cmd) s.running = null;
      s.desktopRun = false;
      syncSuppress();
      setBusy();
      item.cmd.resolve?.();
    };
    h.onStart = (s, item) => { if (item?.cmd) item.cmd.startedAt = Date.now(); };
    h.onEnd = (s, item, code) => {
      if (item.cmd) {
        const cmd = item.cmd;
        if (cmd.interruptAt && Date.now() - cmd.interruptAt < 2500) cmd.stopped = true;
        if (item.pausedAt) cmd.pausedAt = item.pausedAt;
        finishCommand(s, cmd, code);
      }
      if (s.restartShell && !s.running) {
        s.restartShell = false;
        setTimeout(() => {
          if (s.running || s.pt?.cmd) return;
          PTY().kill(s);
          if (panelOpen()) wake(s);
        }, 0);
      }
    };
    h.onCwd = (s) => {
      saveTabs();
      if (s === active()) paintPrompt();
    };
    h.onMode = (s, mode) => {
      const program = (s.running && mode?.busy && mode.program) || null;
      if (program !== (s.program || null)) { s.program = program; renderTabs(); }
      if (s === active()) syncControls();
    };
    h.onBell = (s) => ring(s);
    h.onNotify = (s, title, body) => {
      const head = title || "Message from " + (s.program || s.title || "the terminal");
      ring(s);
      if (!window.app.aiKit?.notify(head, body || title, "ok", "termProgramNotify")) toast(head + (body && body !== head ? " · " + body : ""), "info", 5000);
    };
    h.onClipboard = (s, text) => toast("Copied to the clipboard by " + (s.program || "the program") + " (" + text.length + " characters)", "info", 2500);
    h.onFullScreen = (s, on) => roomFor(on);
    h.onView = () => syncControls();
    h.focusLine = () => focusLine();
    h.onExit = (s, code, pending) => {
      logTo(s, "shell exited" + (code ? " (code " + code + ")" : "") + " · the next command starts a new one", "info");
      renderTabs();
      syncControls();
      for (const item of pending) PTY().send(s, item.text, item).catch(() => {});
    };
    P.defaultShell().then((v) => { systemShell = v || ""; });
    window.__TAURI__?.core?.invoke("pty_shells").then((list) => {
      installedShells = Array.isArray(list) ? list : null;
      for (const opt of document.querySelectorAll("#cfg-shell option")) {
        if (opt.value !== "auto" && installedShells && SHELLS[opt.value]?.os === FAMILY) opt.hidden = !installedShells.includes(opt.value);
      }
    }).catch(() => {});
  }

  const room = { grown: null, before: "" };

  function roomFor(on) {
    const style = document.documentElement.style;
    if (on && window.app.terminalDock?.docked()) return;
    if (on) {
      if (room.grown) return;
      const panel = el("bottom-panel");
      const want = Math.round(window.innerHeight * 0.66);
      if (!panel || panel.getBoundingClientRect().height >= want - 4) return;
      room.before = style.getPropertyValue("--term-h");
      room.grown = want + "px";
      style.setProperty("--term-h", room.grown);
      return;
    }
    if (!room.grown || sessions.some((x) => x.pt?.live?.reason === "alt")) return;
    if (style.getPropertyValue("--term-h") === room.grown) {
      if (room.before) style.setProperty("--term-h", room.before);
      else style.removeProperty("--term-h");
    }
    room.grown = null;
    window.app.scheduleLayout?.();
  }

  function hookPanel() {
    const toggle = window.ui.toggleBottomPanel;
    if (typeof toggle !== "function" || toggle.__pty) return;
    const wrapped = function () {
      const out = toggle.apply(this, arguments);
      if (panelOpen() && el("bottom-panel").dataset.view !== "problems") {
        const s = active();
        wake(s);
        setTimeout(() => {
          PTY()?.resizeAll();
          if (s?.pt?.live) PTY().focusLive(s);
        }, 350);
      }
      return out;
    };
    wrapped.__pty = true;
    window.ui.toggleBottomPanel = wrapped;

    const update = window.app.updateConfig;
    if (typeof update === "function" && !update.__pty) {
      const next = function (key) {
        const out = update.apply(this, arguments);
        if (key === "shell") {
          for (const s of sessions) {
            if (s.shell || !s.pt) continue;
            if (s.running) { s.restartShell = true; continue; }
            PTY().kill(s);
            if (s === active() && panelOpen()) wake(s);
          }
        }
        if (key === "terminalFont" || key === "terminalFontSize") {
          setTimeout(() => PTY()?.restyle?.(), 50);
        }
        return out;
      };
      next.__pty = true;
      window.app.updateConfig = next;
    }
  }

  function followFolder(root) {
    const under = (p) => !!p && !!ex()?.isUnder?.(p, root);
    for (const s of sessions) {
      if (!s.pt) {
        if (s.cwd && !under(s.cwd)) s.cwd = null;
        continue;
      }
      if (s.running || s.pt.outbox.length || under(s.cwd)) continue;
      quiet(s, "cd " + quotePath(root, s));
    }
  }

  function wire() {
    if (wired) return;
    const input = el("term-input");
    if (!input) return;
    wired = true;

    hookEngine();
    wireTreeDrops();
    document.addEventListener("cooper:term-card-end", keepCard);
    const clear = window.ui.clearOutput;
    if (clear && !clear.wrapped) {
      window.ui.clearOutput = function () {
        forgetOutput(active());
        return clear.apply(this, arguments);
      };
      window.ui.clearOutput.wrapped = true;
    }
    hookPanel();

    input.addEventListener("keydown", (e) => onKey(e, input));
    window.app.termLine?.attach({
      input,
      host: input.closest(".terminal-input-area"),
      active: () => active(),
      kind: (s) => s?.pt?.kind || resolveShell(s),
      cwd: (s) => workDir(s),
      busy: (s) => !!s?.running || !!s?.pt?.live,
      localHistory: (s) => historyOf(s),
      fallback: (field, s) => completePath(field, s),
      openMulti: (text) => openMulti(text),
    });
    input.addEventListener("focus", () => {
      const s = active();
      if (s?.pt?.live) PTY().focusLive(s);
    });

    bottomButton();
    input.addEventListener("beforeinput", (e) => {
      if (/^insertFromPaste/.test(e.inputType || "") && middlePaste.at && Date.now() - middlePaste.at < 600) e.preventDefault();
    });
    input.addEventListener("paste", (e) => {
      if (middlePaste.at && Date.now() - middlePaste.at < 600) { e.preventDefault(); return; }
      pasteGuard(e, active(), input);
    });
    const middlePaste = (e) => {
      if (e.button !== 1 || !window.app.config?.termCopyOnSelect) return;
      if (e.target.closest?.(".term-live-pane, .xterm")) return;
      e.preventDefault();
      middlePaste.at = Date.now();
      const s = active();
      navigator.clipboard?.readText?.().then((t) => {
        if (!t) return;
        if (s?.pt?.live) { PTY().write(s, t); PTY().focusLive(s); return; }
        const at = input.selectionStart ?? input.value.length;
        input.value = input.value.slice(0, at) + t + input.value.slice(input.selectionEnd ?? at);
        input.focus();
        input.setSelectionRange(at + t.length, at + t.length);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }).catch(() => {});
    };
    el("output-content")?.addEventListener("mousedown", middlePaste);
    input.addEventListener("mousedown", middlePaste);
    for (const type of ["mouseup", "auxclick"]) {
      for (const node of [el("output-content"), input]) {
        node?.addEventListener(type, (e) => {
          if (e.button !== 1 || !window.app.config?.termCopyOnSelect || e.target.closest?.(".term-live-pane, .xterm")) return;
          e.preventDefault();
          middlePaste.at = Date.now();
        });
      }
    }
    el("output-content")?.addEventListener("mouseup", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest?.("button, a, input, textarea, select, .log-link, .log-url, .term-live-pane, .xterm")) return;
      setTimeout(() => {
        const sel = window.getSelection?.();
        if (sel && !sel.isCollapsed && String(sel).trim()) {
          if (window.app.config?.termCopyOnSelect) navigator.clipboard?.writeText(String(sel)).catch(() => {});
          return;
        }
        const s = active();
        if (s?.pt?.live) PTY().focusLive(s);
        else focusLine();
      }, 0);
    });

    const findInput = el("term-find-input");
    findInput?.addEventListener("input", () => findRun(findInput.value));
    for (const [id, name] of [["term-find-case", "caseSensitive"], ["term-find-word", "word"], ["term-find-regex", "regex"]]) {
      const b = el(id);
      b?.addEventListener("mousedown", (e) => e.preventDefault());
      b?.addEventListener("click", () => { findOption(name); findInput?.focus(); });
    }
    findInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        const name = k === "c" ? "caseSensitive" : k === "w" ? "word" : k === "r" ? "regex" : "";
        if (name) { e.preventDefault(); findOption(name); }
      }
      if (e.key === "Escape") { e.preventDefault(); findToggle(false); }
    });
    el("term-find-next")?.addEventListener("click", () => findStep(1));
    el("term-find-prev")?.addEventListener("click", () => findStep(-1));
    el("term-find-close")?.addEventListener("click", () => findToggle(false));

    if (!restoreTabs.done) {
      makeSession();
      restoreTabs.done = true;
      if (ex()?.root?.()) restoreTabs();
      else {
        const once = (e) => {
          if (!e.detail?.root) return;
          document.removeEventListener("cooper:folder-changed", once);
          if (sessions.length === 1 && !sessions[0].running && !sessions[0].pt) restoreTabs();
        };
        document.addEventListener("cooper:folder-changed", once);
      }
    }
    touchFolder();
    document.addEventListener("cooper:folder-changed", (e) => {
      paintPrompt();
      if (e.detail?.root) touchFolder();
      if (e.detail?.root) followFolder(e.detail.root);
    });

    setBusy();
    refreshStartTitle();
    paintPrompt();
    el("term-input")?.addEventListener("focus", () => paintPrompt());
    const badge = el("git-branch");
    if (badge && window.MutationObserver) {
      new MutationObserver(() => paintPrompt()).observe(badge, { childList: true, characterData: true, subtree: true, attributes: true });
    }
    el("btn-start-project")?.addEventListener("mouseenter", refreshStartTitle);
    el("btn-install")?.addEventListener("mouseenter", refreshStartTitle);

    const sel = el("cfg-shell");
    if (sel) {
      sel.querySelectorAll("option[data-os]").forEach((o) => {
        if (o.dataset.os !== FAMILY) o.remove();
      });
      const cur = window.app.config.shell;
      if (cur !== "auto" && !(SHELLS[cur] && SHELLS[cur].os === FAMILY)) {
        window.app.updateConfig("shell", "auto");
      }
      window.app.syncControls?.();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
