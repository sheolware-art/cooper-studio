(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const STORE = "cooper.keys";
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";

  const DEFAULTS = {
    "file.new": ["Ctrl+N"],
    "file.openFolder": ["Ctrl+O"],
    "file.goto": ["Ctrl+P"],
    "file.save": ["Ctrl+S"],
    "file.saveAs": ["Ctrl+Shift+S"],
    "file.close": ["Ctrl+W"],
    "file.reopen": ["Ctrl+Shift+T"],
    "file.nextTab": ["Ctrl+Tab"],
    "file.prevTab": ["Ctrl+Shift+Tab"],
    "file.tab1": ["Ctrl+1"], "file.tab2": ["Ctrl+2"], "file.tab3": ["Ctrl+3"], "file.tab4": ["Ctrl+4"],
    "file.tab5": ["Ctrl+5"], "file.tab6": ["Ctrl+6"], "file.tab7": ["Ctrl+7"], "file.tab8": ["Ctrl+8"],
    "file.tabLast": ["Ctrl+9"],
    "edit.find": ["Ctrl+F"],
    "edit.findNext": ["F3"],
    "edit.findPrev": ["Shift+F3"],
    "edit.replace": ["Ctrl+H"],
    "run.file": ["Ctrl+F5"],
    "debug.start": ["F5"],
    "debug.stop": ["Shift+F5"],
    "debug.restart": ["Ctrl+Shift+F5"],
    "debug.pause": ["F6"],
    "debug.stepOver": ["F10"],
    "debug.stepInto": ["F11"],
    "debug.stepOut": ["Shift+F11"],
    "debug.toggleBreakpoint": ["F9"],
    "git.nextChange": ["Alt+F5"],
    "git.prevChange": ["Alt+Shift+F5"],
    "edit.search": ["Ctrl+Shift+F"],
    "edit.gotoLine": ["Ctrl+G"],
    "editor.symbolsInProject": ["Ctrl+T"],
    "task.build": ["Ctrl+Shift+B"],
    "window.new": ["Ctrl+Shift+N"],
    "editor.incomingCalls": ["Alt+Shift+H"],
    "view.palette": ["Ctrl+Shift+P", "F1"],
    "nav.back": ["Alt+Left", "Ctrl+Alt+-"],
    "nav.forward": ["Alt+Right"],
    "view.ai": ["Ctrl+J"],
    "ai.inlineEdit": ["Ctrl+I"],
    "ai.review.accept": ["Alt+Y"],
    "ai.review.reject": ["Alt+N"],
    "ai.review.acceptFile": ["Alt+Shift+Y"],
    "ai.review.rejectFile": ["Alt+Shift+N"],
    "ai.voice": ["Ctrl+M"],
    "view.splitRight": ["Ctrl+\\"],
    "view.files": ["Ctrl+B"],
    "view.zen": ["Ctrl+Alt+Z"],
    "view.git": ["Ctrl+Shift+G"],
    "view.terminal": ["Ctrl+`"],
    "term.new": ["Ctrl+Shift+`"],
    "term.split": ["Ctrl+Shift+5"],
    "term.next": ["Ctrl+PageDown"],
    "term.prev": ["Ctrl+PageUp"],
    "term.close": ["Ctrl+Shift+W"],
    "term.clear": ["Ctrl+L"],
    "term.rename": ["Ctrl+Shift+R"],
    "term.prevCommand": ["Ctrl+Up"],
    "term.nextCommand": ["Ctrl+Down"],
    "term.runSelection": ["Ctrl+Alt+Enter"],
    "view.problems": ["Ctrl+Shift+M"],
    "view.settings": ["Ctrl+,"],
    "view.diff": ["Ctrl+Shift+D"],
    "view.shortcuts": [],
    "view.fontUp": ["Ctrl+=", "Ctrl++"],
    "view.fontDown": ["Ctrl+-", "Ctrl+_"],
    "view.fontReset": ["Ctrl+0"],
    "tree.copy": ["Ctrl+C"],
    "tree.cut": ["Ctrl+X"],
    "tree.paste": ["Ctrl+V"],
    "tree.delete": ["Delete"],
    "tree.rename": ["F2"],
    "tree.openSide": ["Ctrl+Enter"],
    "tree.undo": ["Ctrl+Z"],
    "tree.redo": ["Ctrl+Shift+Z", "Ctrl+Y"],
  };

  const LOCAL = {
    "tree.copy": "File tree: Copy",
    "tree.cut": "File tree: Cut",
    "tree.paste": "File tree: Paste",
    "tree.delete": "File tree: Delete",
    "tree.rename": "File tree: Rename",
    "tree.openSide": "File tree: Open to the side",
    "tree.undo": "File tree: Undo the last file operation",
    "tree.redo": "File tree: Redo",
  };
  const HANDLED_ELSEWHERE = new Set(Object.keys(LOCAL));
  const NOT_IN_FIELDS = new Set(["nav.back", "nav.forward", "file.new", "file.close", "file.tab1", "file.tab2", "file.tab3", "file.tab4",
    "file.tab5", "file.tab6", "file.tab7", "file.tab8", "file.tabLast",
    "edit.find", "edit.findNext", "edit.findPrev", "edit.replace", "edit.gotoLine"]);
  const FIND_KEYS = new Set(["edit.find", "edit.findNext", "edit.findPrev", "edit.replace"]);
  const IN_TERMINAL = new Set(["view.terminal", "view.palette", "term.new", "term.split", "term.next", "term.prev", "term.close", "view.fontUp", "view.fontDown", "view.fontReset"]);
  const TERMINAL_ONLY = new Set(["term.next", "term.prev", "term.close", "term.clear", "term.rename", "term.prevCommand", "term.nextCommand"]);

  let overrides = {};
  try { overrides = JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch (_) { overrides = {}; }
  let byCombo = new Map();

  const NAMED = {
    " ": "Space", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
    Escape: "Esc", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Insert: "Insert",
    Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
  };
  const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "Super", "Hyper", "CapsLock"]);
  const CODE_PUNCT = { Backquote: "`" };

  function fromEvent(e) {
    if (!e || MODIFIER_KEYS.has(e.key)) return "";
    let key;
    let shift = e.shiftKey;
    const code = e.code || "";
    let m;
    if ((m = /^Key([A-Z])$/.exec(code))) key = m[1];
    else if ((m = /^Digit(\d)$/.exec(code)) && !e.shiftKey) key = m[1];
    else if (/^F\d{1,2}$/.test(e.key)) key = e.key;
    else if (NAMED[e.key]) key = NAMED[e.key];
    else if (e.key === "Dead" || e.key === "Unidentified") key = CODE_PUNCT[code] || "";
    else if (e.key && e.key.length === 1) {
      key = e.key.toUpperCase();
      shift = false;
    }
    if (!key) return "";
    return [ctrlOf(e) && "Ctrl", e.altKey && "Alt", shift && "Shift", metaOf(e) && "Meta", key].filter(Boolean).join("+");
  }

  const MAC = !!window.app?.isMac;
  function ctrlOf(e) { return MAC ? e.metaKey : e.ctrlKey; }
  function metaOf(e) { return MAC ? e.ctrlKey : e.metaKey; }

  const US_PUNCT = {
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
    Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
  };

  function candidates(e) {
    const first = fromEvent(e);
    if (!first) return [];
    const us = US_PUNCT[e.code];
    if (e.shiftKey) {
      const base = us || (/^Digit(\d)$/.exec(e.code || "") || [])[1];
      if (!base) return [first];
      const shifted = [ctrlOf(e) && "Ctrl", e.altKey && "Alt", "Shift", metaOf(e) && "Meta", base].filter(Boolean).join("+");
      return shifted === first ? [first] : [first, shifted];
    }
    if (!us) return [first];
    const alt = [ctrlOf(e) && "Ctrl", e.altKey && "Alt", metaOf(e) && "Meta", us].filter(Boolean).join("+");
    return alt === first ? [first] : [first, alt];
  }

  function hasModifier(combo) { return /^(Ctrl|Alt|Meta)\+/.test(combo) || /(^|\+)(Ctrl|Alt|Meta)\+/.test(combo); }
  const standalone = (combo) => /^(Shift\+)?(F\d{1,2}|Esc|Delete|Insert|Home|End|PageUp|PageDown)$/.test(combo);

  const MONACO_NAMES = {
    UpArrow: "Up", DownArrow: "Down", LeftArrow: "Left", RightArrow: "Right", Escape: "Esc",
  };
  const MONACO_CODES = {
    Up: "UpArrow", Down: "DownArrow", Left: "LeftArrow", Right: "RightArrow", Esc: "Escape",
    Enter: "Enter", Space: "Space", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Insert: "Insert",
    Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
    "`": "Backquote", "-": "Minus", "=": "Equal", "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash",
    ";": "Semicolon", "'": "Quote", ",": "Comma", ".": "Period", "/": "Slash",
  };

  function fromMonacoLabel(label) {
    if (!label || label.includes(" ")) return null;
    const parts = label.split("+");
    const key = parts.pop();
    const has = (m) => parts.includes(m);
    const name = MONACO_NAMES[key] || (key.length === 1 ? key.toUpperCase() : key);
    return [has("Ctrl") && "Ctrl", has("Alt") && "Alt", has("Shift") && "Shift", (has("Meta") || has("Super") || has("Windows")) && "Meta", name]
      .filter(Boolean).join("+");
  }

  function toMonaco(combo) {
    if (!window.monaco || !combo) return null;
    const parts = combo.split("+");
    let key = parts.pop();
    if (key === "" && combo.endsWith("++")) { key = "+"; parts.pop(); }
    const K = monaco.KeyMod;
    let mods = 0;
    if (parts.includes("Ctrl")) mods |= K.CtrlCmd;
    if (parts.includes("Shift")) mods |= K.Shift;
    if (parts.includes("Alt")) mods |= K.Alt;
    if (parts.includes("Meta")) mods |= K.WinCtrl;
    let name = null;
    if (/^[A-Z]$/.test(key)) name = "Key" + key;
    else if (/^\d$/.test(key)) name = "Digit" + key;
    else if (/^F\d{1,2}$/.test(key)) name = key;
    else name = MONACO_CODES[key] || null;
    const code = name ? monaco.KeyCode[name] : undefined;
    return code === undefined ? null : (mods | code);
  }

  const monacoDefaults = new Map();
  let monacoRules = [];

  function captureMonacoDefaults() {
    const ks = window.editor?._standaloneKeybindingService;
    if (!ks?.getKeybindings || monacoDefaults.size) return;
    for (const item of ks.getKeybindings()) {
      if (!item.command || item.command.startsWith("-")) continue;
      const combo = fromMonacoLabel(item.resolvedKeybinding?.getLabel());
      if (!combo) continue;
      const id = "monaco:" + item.command;
      const list = monacoDefaults.get(id) || [];
      if (!list.includes(combo)) list.push(combo);
      monacoDefaults.set(id, list);
    }
  }

  function applyMonaco() {
    if (!window.monaco?.editor?.addKeybindingRule) return;
    captureMonacoDefaults();
    for (const d of monacoRules) { try { d.dispose(); } catch (_) {} }
    monacoRules = [];
    const add = (rule) => { try { monacoRules.push(monaco.editor.addKeybindingRule(rule)); } catch (_) {} };

    const userCombos = new Map();
    for (const [id, list] of Object.entries(overrides)) for (const c of list) userCombos.set(c, id);

    for (const [id, defaults] of monacoDefaults) {
      const cmd = id.slice(7);
      const own = overrides[id];
      for (const c of defaults) {
        const takenElsewhere = userCombos.has(c) && userCombos.get(c) !== id;
        if ((own && !own.includes(c)) || takenElsewhere) {
          const kb = toMonaco(c);
          if (kb != null) add({ keybinding: kb, command: "-" + cmd });
        }
      }
      if (own) {
        for (const c of own) {
          if (defaults.includes(c)) continue;
          const kb = toMonaco(c);
          if (kb != null) add({ keybinding: kb, command: cmd });
        }
      }
    }
    for (const [id, own] of Object.entries(overrides)) {
      if (!id.startsWith("monaco:") || monacoDefaults.has(id)) continue;
      for (const c of own) {
        const kb = toMonaco(c);
        if (kb != null) add({ keybinding: kb, command: id.slice(7) });
      }
    }
  }

  const ADDED = new Map();
  const addedFor = (id) => { for (const m of ADDED.values()) if (m[id]) return m[id]; return null; };

  function effective(id) {
    if (!id) return [];
    if (overrides[id]) return overrides[id];
    if (addedFor(id)) return addedFor(id);
    if (DEFAULTS[id]) return DEFAULTS[id];
    if (id.startsWith("monaco:")) { captureMonacoDefaults(); return monacoDefaults.get(id) || []; }
    return [];
  }

  function rebuild() {
    byCombo = new Map();
    const ids = new Set([...Object.keys(DEFAULTS), ...Object.keys(overrides), ...[...ADDED.values()].flatMap((m) => Object.keys(m))]);
    for (const id of ids) {
      if (id.startsWith("monaco:")) continue;
      for (const c of effective(id)) {
        const list = byCombo.get(c) || [];
        list.push(id);
        byCombo.set(c, list);
      }
    }
  }

  function save() {
    try {
      if (Object.keys(overrides).length) localStorage.setItem(STORE, JSON.stringify(overrides));
      else localStorage.removeItem(STORE);
    } catch (_) {}
    rebuild();
    applyMonaco();
    document.dispatchEvent(new CustomEvent("cooper:keys-changed"));
  }

  function set(id, combos) {
    const list = (combos || []).filter(Boolean);
    const def = effectiveDefault(id);
    if (list.length === def.length && list.every((c, i) => c === def[i])) delete overrides[id];
    else overrides[id] = list;
    save();
  }

  function effectiveDefault(id) {
    if (addedFor(id)) return addedFor(id);
    if (DEFAULTS[id]) return DEFAULTS[id];
    if (id.startsWith("monaco:")) { captureMonacoDefaults(); return monacoDefaults.get(id) || []; }
    return [];
  }

  function usersOf(combo, except) {
    const out = [];
    for (const id of byCombo.get(combo) || []) if (id !== except) out.push(id);
    captureMonacoDefaults();
    const monacoIds = new Set([...monacoDefaults.keys(), ...Object.keys(overrides).filter((k) => k.startsWith("monaco:"))]);
    for (const id of monacoIds) {
      if (id === except) continue;
      if (effective(id).includes(combo)) out.push(id);
    }
    return out;
  }

  rebuild();

  const api = {
    is: (e, id) => {
      const list = effective(id);
      return candidates(e).some((c) => list.includes(c));
    },
    combos: effective,
    defaults: effectiveDefault,
    label: (id) => (id ? (effective(id)[0] || "") : null),
    fromEvent,
    set,
    reset: (id) => { delete overrides[id]; save(); },
    resetAll: () => { overrides = {}; save(); },
    isCustom: (id) => Object.prototype.hasOwnProperty.call(overrides, id),
    usersOf,
    addDefaults: (owner, map) => { ADDED.set(owner, map); rebuild(); applyMonaco(); document.dispatchEvent(new CustomEvent("cooper:keys-changed")); },
    removeDefaults: (owner) => { if (ADDED.delete(owner)) { rebuild(); applyMonaco(); document.dispatchEvent(new CustomEvent("cooper:keys-changed")); } },
  };
  window.app.keys = api;

  function inTextField() {
    const f = document.activeElement;
    return !!f && (f.tagName === "INPUT" || (f.tagName === "TEXTAREA" && !f.closest(".monaco-editor")) || f.isContentEditable);
  }

  let chordStarts = null;
  let chordUntil = 0;

  function chordPrefixes() {
    if (chordStarts) return chordStarts;
    const ks = window.editor?._standaloneKeybindingService;
    if (!ks?.getKeybindings) return new Set();
    chordStarts = new Set();
    for (const item of ks.getKeybindings()) {
      const label = item.resolvedKeybinding?.getLabel() || "";
      if (label.includes(" ")) {
        const first = fromMonacoLabel(label.split(" ")[0]);
        if (first) chordStarts.add(first);
      }
    }
    return chordStarts;
  }

  const dialogOpen = () => ["custom-confirm-modal", "custom-prompt-modal"]
    .some((id) => document.getElementById(id)?.style.display === "flex");

  window.addEventListener("keydown", (e) => {
    if (recording || e.isComposing) return;
    const focus = document.activeElement;
    const inEditor = !!focus?.closest?.(".monaco-editor");
    const all = candidates(e);
    if (!all.length) return;

    if (inEditor && Date.now() < chordUntil) { chordUntil = 0; return; }
    if (inEditor && all.some((c) => chordPrefixes().has(c)) && !all.some((c) => byCombo.has(c))) {
      chordUntil = Date.now() + 3000;
      return;
    }

    const combo = all.find((c) => byCombo.has(c));
    if (!combo || (!hasModifier(combo) && !standalone(combo))) return;
    if (dialogOpen()) return;
    const inTerminal = !!focus?.closest?.(".term-live-pane, .xterm");
    const inFind = !!focus?.closest?.("#find-replace-widget");
    const atTerminal = inTerminal || focus?.id === "term-input" || focus?.id === "term-multi" || !!focus?.closest?.("#output-content, #term-tabs");

    for (const id of byCombo.get(combo)) {
      if (HANDLED_ELSEWHERE.has(id)) continue;
      if (inTerminal && !IN_TERMINAL.has(id)) continue;
      if (TERMINAL_ONLY.has(id) && !atTerminal) continue;
      if (NOT_IN_FIELDS.has(id) && inTextField() && !(inFind && FIND_KEYS.has(id))) continue;
      e.preventDefault();
      e.stopPropagation();
      window.app.commands?.exec(id);
      return;
    }
  }, true);

  if (window.editor) applyMonaco();
  else document.addEventListener("cooper:editor-ready", () => setTimeout(applyMonaco, 0), { once: true });

  let recording = null;

  function titleFor(id, all) {
    if (LOCAL[id]) return LOCAL[id];
    const c = all.find((x) => x.id === id);
    return c ? (c.cat ? c.cat + ": " : "") + c.title : id;
  }

  function chips(list) {
    const box = document.createElement("span");
    box.className = "keys-chips";
    if (!list.length) {
      box.append(Object.assign(document.createElement("span"), { className: "keys-none", textContent: "—" }));
      return box;
    }
    list.forEach((combo, n) => {
      if (n) box.append(Object.assign(document.createElement("span"), { className: "keys-or", textContent: "or" }));
      const group = document.createElement("span");
      group.className = "keys-combo";
      for (const part of combo.split(/\+(?!$)/)) group.append(Object.assign(document.createElement("kbd"), { textContent: part }));
      box.append(group);
    });
    return box;
  }

  function iconButton(name, title, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon-btn keys-act";
    b.title = title;
    b.innerHTML = icon(name, 13);
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  function stopRecording() {
    if (!recording) return;
    window.removeEventListener("keydown", recording.onKey, true);
    recording.row.classList.remove("is-recording");
    recording = null;
  }

  async function record(id, row, all, redraw) {
    stopRecording();
    row.classList.add("is-recording");
    const slot = row.querySelector(".keys-chips");
    slot.replaceChildren(Object.assign(document.createElement("span"), { className: "keys-wait", textContent: "Press the new shortcut · Esc to cancel" }));

    const onKey = async (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { stopRecording(); redraw(); return; }
      const combo = fromEvent(e);
      if (!combo) return;
      if (!hasModifier(combo) && !standalone(combo) && !LOCAL[id]) {
        slot.querySelector(".keys-wait").textContent = combo + " alone would get in the way of typing · add Ctrl or Alt";
        return;
      }
      if (id.startsWith("monaco:") && toMonaco(combo) == null) {
        slot.querySelector(".keys-wait").textContent = combo + " cannot be used for an editor action · try another";
        return;
      }
      stopRecording();
      const others = usersOf(combo, id);
      if (others.length) {
        const names = others.slice(0, 3).map((o) => "“" + titleFor(o, all) + "”").join(", ");
        const ok = await window.ui.confirm(combo + " is used by " + names + ". Use it for “" + titleFor(id, all) + "” instead?", "Use it here");
        if (!ok) { redraw(); return; }
        for (const o of others) set(o, effective(o).filter((c) => c !== combo));
      }
      set(id, [combo]);
      redraw();
    };
    recording = { id, row, onKey };
    window.addEventListener("keydown", onKey, true);
  }

  window.ui.showShortcuts = function () {
    document.querySelector(".shortcut-modal")?.remove();
    stopRecording();

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay center shortcut-modal keys-modal";
    const box = document.createElement("div");
    box.className = "modal-box";

    const head = document.createElement("div");
    head.className = "modal-header";
    head.innerHTML = "<span>Keyboard shortcuts</span>";
    const search = document.createElement("input");
    search.type = "text";
    search.className = "themed-input keys-search";
    search.placeholder = "Search commands or keys…";
    search.autocomplete = "off";
    const showEditor = document.createElement("label");
    showEditor.className = "keys-toggle";
    const editorBox = document.createElement("input");
    editorBox.type = "checkbox";
    showEditor.append(editorBox, document.createTextNode(" Editor actions"));

    const tools = document.createElement("div");
    tools.className = "keys-tools";
    tools.append(search, showEditor);

    const body = document.createElement("div");
    body.className = "modal-body shortcut-body keys-body";

    const foot = document.createElement("div");
    foot.className = "modal-footer";
    const resetAll = document.createElement("button");
    resetAll.className = "modal-btn";
    resetAll.textContent = "Reset all";
    const close = document.createElement("button");
    close.className = "modal-btn primary";
    close.textContent = "Close";
    foot.append(resetAll, close);

    box.append(head, tools, body, foot);
    overlay.append(box);
    (document.querySelector(".app-shell") || document.body).appendChild(overlay);

    const draw = () => {
      const keepScroll = body.scrollTop;
      body.replaceChildren();
      const all = window.app.commands?.all?.() || [];
      const q = search.value.trim().toLowerCase();
      const rows = [];
      const seen = new Set();
      for (const c of all) {
        if (seen.has(c.id) || (c.editor && !editorBox.checked && !q)) continue;
        seen.add(c.id);
        rows.push({ id: c.id, cat: c.editor ? "Editor" : c.cat || "Other", title: titleFor(c.id, all) });
      }
      for (const id of Object.keys(LOCAL)) rows.push({ id, cat: "File tree", title: LOCAL[id] });

      const groups = new Map();
      for (const r of rows) {
        const combos = effective(r.id);
        if (q && !r.title.toLowerCase().includes(q) && !combos.some((c) => c.toLowerCase().includes(q))) continue;
        if (!groups.has(r.cat)) groups.set(r.cat, []);
        groups.get(r.cat).push({ ...r, combos });
      }

      for (const [cat, list] of groups) {
        body.append(Object.assign(document.createElement("div"), { className: "shortcut-group", textContent: cat }));
        for (const r of list) {
          const row = document.createElement("div");
          row.className = "shortcut-row keys-row" + (api.isCustom(r.id) ? " is-custom" : "");
          row.dataset.id = r.id;
          const label = Object.assign(document.createElement("span"), { className: "shortcut-label", textContent: r.title.replace(/^[^:]+: /, "") });
          const actions = document.createElement("span");
          actions.className = "keys-actions";
          actions.append(iconButton("rename", "Change shortcut", () => record(r.id, row, all, draw)));
          if (r.combos.length) actions.append(iconButton("x", "Remove shortcut", () => { set(r.id, []); draw(); }));
          if (api.isCustom(r.id)) actions.append(iconButton("undo", "Back to default (" + (effectiveDefault(r.id).join(" or ") || "none") + ")", () => { api.reset(r.id); draw(); }));
          row.append(label, chips(r.combos), actions);
          row.addEventListener("dblclick", () => record(r.id, row, all, draw));
          body.append(row);
        }
      }

      if (!q) {
        for (const [group, items] of window.app.fixedShortcuts?.() || []) {
          body.append(Object.assign(document.createElement("div"), { className: "shortcut-group", textContent: group + " (fixed)" }));
          for (const [combo, label] of items) {
            const row = document.createElement("div");
            row.className = "shortcut-row keys-row is-fixed";
            row.append(
              Object.assign(document.createElement("span"), { className: "shortcut-label", textContent: label }),
              Object.assign(document.createElement("span"), { className: "keys-chips keys-fixed", textContent: combo }),
              Object.assign(document.createElement("span"), { className: "keys-actions" }),
            );
            body.append(row);
          }
        }
      }
      if (!body.childNodes.length) body.append(Object.assign(document.createElement("div"), { className: "gs-note", textContent: "No command or shortcut matches" }));
      body.scrollTop = keepScroll;
    };

    const hide = () => {
      stopRecording();
      overlay.remove();
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (e) => { if (e.key === "Escape" && !recording) { e.preventDefault(); hide(); } };

    search.addEventListener("input", draw);
    search.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape" && !recording) { e.preventDefault(); hide(); } });
    editorBox.addEventListener("change", draw);
    resetAll.addEventListener("click", async () => {
      if (!Object.keys(overrides).length) { toast("All shortcuts are already the defaults", "info"); return; }
      if (await window.ui.confirm("Put every shortcut back to its default?", "Reset all")) { api.resetAll(); draw(); }
    });
    close.addEventListener("click", hide);
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) hide(); });
    document.addEventListener("keydown", onKey);
    draw();
    search.focus();
  };

  window.app.keysBuild = "keys-v1";
})();
