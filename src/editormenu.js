(function () {
  "use strict";

  window.app = window.app || {};

  const ex = () => window.app.explorer;
  const toast = (msg, kind, ms) => window.ui?.toast?.(msg, kind, ms);
  const icon = (name) => window.Icons?.svg?.(name, 13) || "";
  let current = null;

  function monacoKey(ed, id) {
    try {
      const ks = ed._standaloneKeybindingService;
      const first = ks?.getKeybindings?.().find((k) => k.command === id && k.resolvedKeybinding)?.resolvedKeybinding.getLabel();
      return first || ks?.lookupKeybinding(id)?.getLabel() || "";
    } catch (_) { return ""; }
  }

  function supported(ed, id) {
    const a = ed.getAction(id);
    try { return !!a && a.isSupported(); } catch (_) { return false; }
  }

  function selectedText(ed) {
    const model = ed.getModel();
    const sels = (ed.getSelections() || []).filter((s) => !s.isEmpty());
    if (!sels.length) return model.getLineContent(ed.getPosition().lineNumber) + model.getEOL();
    return sels.map((s) => model.getValueInRange(s)).join(model.getEOL());
  }

  function native(ed, verb) {
    ed.focus();
    try { return document.execCommand(verb); } catch (_) { return false; }
  }

  async function writeClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (_) {}
      ta.remove();
      return ok;
    }
  }

  async function copy(ed) {
    if (!(await writeClipboard(selectedText(ed)))) toast("Could not reach the clipboard", "err", 2500);
    ed.focus();
  }

  async function cut(ed) {
    const model = ed.getModel();
    if (!model) return;
    if (!(await writeClipboard(selectedText(ed)))) { toast("Could not reach the clipboard", "err", 2500); return; }
    const sels = (ed.getSelections() || []).filter((s) => !s.isEmpty());
    const ranges = sels.length ? sels : [(() => {
      const line = ed.getPosition().lineNumber;
      return line < model.getLineCount() ? new monaco.Range(line, 1, line + 1, 1) : new monaco.Range(Math.max(1, line - 1), line > 1 ? model.getLineMaxColumn(line - 1) : 1, line, model.getLineMaxColumn(line));
    })()];
    ed.pushUndoStop();
    ed.executeEdits("cut", ranges.map((range) => ({ range, text: "" })));
    ed.pushUndoStop();
    ed.focus();
  }

  async function paste(ed) {
    let text = "";
    try { text = await navigator.clipboard.readText(); } catch (_) {}
    if (!text) { ed.focus(); if (!native(ed, "paste")) toast("The clipboard is empty or out of reach", "info", 2500); return; }
    ed.focus();
    ed.trigger("menu", "paste", { text });
  }

  async function copyText(text, what) {
    if (await writeClipboard(text)) toast(what + " copied", "ok", 1500);
    else toast("Could not reach the clipboard", "err", 2500);
  }

  function revealPath(path) {
    window.ui.showLeft?.("explorer");
    ex()?.reveal?.(path);
  }

  async function runSelection(ed) {
    const model = ed?.getModel?.();
    if (!model || !window.app.runCommand) return;
    let text = (ed.getSelections() || []).filter((s) => !s.isEmpty()).map((s) => model.getValueInRange(s)).join("\n").trim();
    if (!text) {
      const line = ed.getPosition()?.lineNumber;
      text = line ? model.getLineContent(line).trim() : "";
    }
    if (!text) { window.ui.toast?.("Nothing to run: select some text or put the cursor on a line", "info", 3000); return; }
    if (!document.getElementById("bottom-panel")?.classList.contains("open")) window.ui.toggleBottomPanel?.("terminal");
    else window.ui.bottomView?.("terminal");
    await window.app.runCommand(text);
  }

  function action(ed, id) {
    return () => {
      ed.focus();
      const a = ed.getAction(id);
      const done = a ? a.run() : (ed._commandService?.executeCommand(id) ?? ed.trigger("menu", id, null));
      return Promise.resolve(done).catch((err) => console.warn("[Cooper] editor menu:", id, err?.message || err));
    };
  }

  const NEEDS = {
    "editor.action.revealDefinition": "editorHasDefinitionProvider",
    "editor.action.peekDefinition": "editorHasDefinitionProvider",
    "editor.action.revealDeclaration": "editorHasDeclarationProvider",
    "editor.action.goToTypeDefinition": "editorHasTypeDefinitionProvider",
    "editor.action.goToImplementation": "editorHasImplementationProvider",
    "editor.action.peekImplementation": "editorHasImplementationProvider",
    "editor.action.goToReferences": "editorHasReferenceProvider",
    "editor.action.referenceSearch.trigger": "editorHasReferenceProvider",
    "editor.action.quickFix": "editorHasCodeActionsProvider",
    "editor.action.refactor": "editorHasCodeActionsProvider",
    "editor.action.sourceAction": "editorHasCodeActionsProvider",
  };

  function available(ed, id) {
    if (supported(ed, id)) return true;
    const need = NEEDS[id];
    if (!need) return false;
    try { return !!ed._contextKeyService?.getContextKeyValue?.(need); } catch (_) { return false; }
  }

  function key(id) {
    return window.app.keys?.label?.(id) || "";
  }

  function items(ed) {
    const model = ed.getModel();
    if (model) window.app.lsp?.wake?.(model.getLanguageId());
    const readOnly = ed.getOption(monaco.editor.EditorOption.readOnly);
    const path = ex()?.active?.();
    const hasSel = !(ed.getSelections() || []).every((s) => s.isEmpty());
    const line = ed.getPosition()?.lineNumber;
    const out = [];
    const group = (list) => {
      const shown = list.filter(Boolean);
      if (!shown.length) return;
      if (out.length) out.push(null);
      out.push(...shown);
    };
    const mon = (id, label, ic) => available(ed, id) && { label, icon: ic, keys: monacoKey(ed, id), run: action(ed, id) };

    group([
      mon("editor.action.revealDefinition", "Go to definition", "chev-right"),
      mon("editor.action.revealDeclaration", "Go to declaration", "chev-right"),
      mon("editor.action.goToTypeDefinition", "Go to type definition", "chev-right"),
      mon("editor.action.goToImplementation", "Go to implementation", "chev-right"),
      mon("editor.action.goToReferences", "Find references", "search"),
    ]);
    group([
      mon("editor.action.peekDefinition", "Peek definition", "preview"),
      mon("editor.action.peekImplementation", "Peek implementation", "preview"),
      mon("editor.action.referenceSearch.trigger", "Peek references", "preview"),
      window.app.symbols && window.app.lsp?.can?.(model, "callHierarchyProvider") && { label: "Show calls to this function", icon: "list", keys: key("editor.incomingCalls"), run: () => window.app.symbols.calls("incoming") },
      window.app.symbols && window.app.lsp?.can?.(model, "documentSymbolProvider") && { label: "Go to a symbol in this file…", icon: "list", keys: monacoKey(ed, "editor.action.quickOutline") || "Ctrl+Shift+O", run: () => window.app.symbols.inFile() },
      !readOnly && mon("editor.action.rename", "Rename symbol", "rename"),
    ]);
    group([
      !readOnly && mon("editor.action.quickFix", "Quick fix…", "sparkles"),
      !readOnly && mon("editor.action.refactor", "Refactor…", "replace"),
      !readOnly && mon("editor.action.sourceAction", "Source action…", "file-code"),
    ]);
    group([
      !readOnly && { label: "Cut", icon: "cut", keys: "Ctrl+X", run: () => cut(ed) },
      { label: "Copy", icon: "copy", keys: "Ctrl+C", run: () => copy(ed) },
      !readOnly && { label: "Paste", icon: "paste", keys: "Ctrl+V", run: () => paste(ed) },
    ]);
    group([
      !readOnly && mon("editor.action.commentLine", "Toggle comment", "file-code"),
      !readOnly && mon("editor.action.changeAll", "Change all occurrences", "replace-all"),
      !readOnly && window.app.canFormat?.() && { label: "Format document", icon: "format", keys: key("edit.format") || monacoKey(ed, "editor.action.formatDocument"), run: () => window.app.formatCode() },
      !readOnly && hasSel && mon("editor.action.formatSelection", "Format selection", "format"),
      window.app.runCommand && { label: hasSel ? "Run selection in terminal" : "Run line in terminal", icon: "terminal", keys: key("term.runSelection"), run: () => runSelection(ed) },
    ]);
    const bpLines = (window.app.debug?.breakpoints?.()[path] || []).map((b) => b.line);
    const hunk = (window.app.gitGutter?.hunks?.() || []).some((h) => line >= h.start && line <= Math.max(h.start, h.end));
    group([
      window.app.debug && path && !ex()?.isUntitled?.(path) && {
        label: bpLines.includes(line) ? "Remove breakpoint" : "Add breakpoint",
        icon: "bug", keys: key("debug.toggleBreakpoint"), run: () => window.app.debug.toggleBreakpoint(),
      },
      window.app.debug && path && !ex()?.isUntitled?.(path) && !bpLines.includes(line) && { label: "Add conditional breakpoint…", icon: "bug", keys: "", run: () => window.app.debug.conditional() },
      window.app.debug && path && !ex()?.isUntitled?.(path) && { label: "Add logpoint…", icon: "bug", keys: "", run: () => window.app.debug.logpoint() },
      window.app.debug?.state?.().status === "stopped" && { label: "Run to cursor", icon: "play", keys: key("debug.runToCursor"), run: () => window.app.debug.runToCursor() },
      hunk && { label: "Show what changed here", icon: "branch", keys: "", run: () => window.app.gitGutter.peek() },
    ]);
    group([
      model && path && { label: "Split right", icon: "split", keys: key("view.splitRight"), run: () => ex().split() },
      ex()?.isSplit?.() && { label: "Move to the other side", icon: "split", keys: key("view.moveToOther"), run: () => ex().moveToOther() },
    ]);
    group([
      window.app.aiInline && model && !readOnly && { label: "Edit with AI…", icon: "sparkles", keys: key("ai.inlineEdit"), run: () => window.app.aiInline.start(ed) },
      window.app.aiChat && model && { label: "Ask AI…", icon: "sparkles", keys: key("view.ai"), run: () => window.app.aiChat.focusInput() },
      window.app.aiChat && model && { label: "Explain with AI", icon: "sparkles", keys: "", run: () => window.app.aiChat.explain() },
      window.app.aiChat && model && !readOnly && { label: "Fix with AI", icon: "sparkles", keys: "", run: () => window.app.aiChat.fix() },
    ]);
    group([
      model && path && !ex()?.isUntitled?.(path) && window.app.gitExtra && { label: "File history", icon: "history", keys: "", run: () => window.app.gitExtra.showHistory(path) },
      model && path && !ex()?.isUntitled?.(path) && window.app.workspace && { label: "Compare with a saved version…", icon: "history", keys: "", run: () => window.app.workspace.compareVersion(path) },
      model && path && !ex()?.isUntitled?.(path) && { label: "Reveal in file tree", icon: "folder-open", keys: "", run: () => revealPath(path) },
      model && path && !ex()?.isUntitled?.(path) && { label: "Copy path", icon: "link", keys: "", run: () => copyText(path, "Path") },
      { label: "Command palette", icon: "command", keys: key("view.palette"), run: () => window.ui?.togglePalette?.() },
    ]);
    return out;
  }

  function close() {
    if (!current) return;
    current.menu.remove();
    document.removeEventListener("mousedown", current.away, true);
    document.removeEventListener("keydown", current.keys, true);
    document.removeEventListener("wheel", current.away, true);
    window.removeEventListener("blur", close);
    current = null;
  }

  function open(ed, x, y) {
    menuAt(x, y, items(ed), { focus: ed, cls: "editor-menu" });
  }

  function placeMenu(menu, x, y) {
    menu.style.left = "0px";
    menu.style.top = "0px";
    menu.style.maxHeight = "";
    const room = window.innerHeight - 16;
    if (menu.offsetHeight > room) {
      menu.style.maxHeight = Math.floor(room) + "px";
      menu.style.overflowY = "auto";
    }
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + "px";
  }

  function menuAt(x, y, list, opts = {}) {
    close();
    list = (list || []).filter((i, n, a) => i || (n > 0 && a[n - 1] && n < a.length - 1));
    if (!list.some(Boolean)) return null;
    const menu = document.createElement("div");
    menu.className = "context-menu editor-menu" + (opts.cls && opts.cls !== "editor-menu" ? " " + opts.cls : "");
    if (opts.title) {
      const head = document.createElement("div");
      head.className = "menu-head";
      head.textContent = opts.title;
      menu.appendChild(head);
    }
    const rows = [];
    for (const item of list) {
      if (!item) {
        const sep = document.createElement("div");
        sep.className = "menu-separator";
        menu.appendChild(sep);
        continue;
      }
      const row = document.createElement("div");
      row.className = "menu-item" + (item.disabled ? " is-disabled" : "") + (item.danger ? " danger" : "") + (item.on ? " is-active" : "");
      if (item.id) row.dataset.id = item.id;
      row.innerHTML = icon(item.icon);
      if (item.color && row.firstElementChild) row.firstElementChild.style.color = item.color;
      const label = document.createElement("span");
      label.textContent = item.label;
      row.appendChild(label);
      if (item.keys) {
        const k = document.createElement("span");
        k.className = "menu-key";
        k.textContent = item.keys;
        row.appendChild(k);
      }
      const fire = (e) => {
        e.preventDefault();
        if (item.disabled) return;
        close();
        try { Promise.resolve(item.run()).catch((err) => console.error("[Cooper] editor menu:", err)); }
        catch (err) { console.error("[Cooper] editor menu:", err); }
      };
      row.addEventListener("mousedown", (e) => { if (e.button === 0) fire(e); else e.preventDefault(); });
      row.addEventListener("mouseenter", () => mark(rows.indexOf(row)));
      row._fire = fire;
      rows.push(row);
      menu.appendChild(row);
    }
    document.body.appendChild(menu);
    placeMenu(menu, x, y);

    let at = -1;
    function mark(i) {
      at = i;
      rows.forEach((r, n) => r.classList.toggle("is-hot", n === i));
    }
    const away = (e) => { if (!menu.contains(e.target)) close(); };
    const keys = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); opts.focus?.focus?.(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        const step = e.key === "ArrowDown" ? 1 : -1;
        mark(at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length);
        return;
      }
      if (e.key === "Enter" && at >= 0) { e.stopPropagation(); rows[at]._fire(e); return; }
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) close();
    };
    current = { menu, away, keys, editor: opts.focus || null };
    setTimeout(() => {
      if (current?.menu !== menu) return;
      document.addEventListener("mousedown", away, true);
    }, 0);
    document.addEventListener("keydown", keys, true);
    document.addEventListener("wheel", away, true);
    window.addEventListener("blur", close);
    return menu;
  }

  function atCursor(ed) {
    const pos = ed.getPosition();
    const box = ed.getDomNode().getBoundingClientRect();
    const p = pos && ed.getScrolledVisiblePosition(pos);
    open(ed, box.left + (p ? p.left : 40), box.top + (p ? p.top + p.height : 40));
  }

  let lastEditor = null;

  function wire(ed) {
    if (ed._cooperMenu) return;
    ed._cooperMenu = true;
    ed.onDidFocusEditorText?.(() => { lastEditor = ed; });
    ed.updateOptions({ contextmenu: false });
    ed.onContextMenu((e) => {
      const be = e.event.browserEvent;
      be.preventDefault();
      const pos = e.target.position;
      if (pos) {
        const inside = (ed.getSelections() || []).some((s) => s.containsPosition(pos));
        if (!inside) ed.setPosition(pos);
      }
      ed.focus();
      open(ed, be.clientX, be.clientY);
    });
    ed.onKeyDown((e) => {
      const be = e.browserEvent;
      if (be.key === "ContextMenu" || (be.key === "F10" && be.shiftKey && !be.ctrlKey && !be.altKey)) {
        e.preventDefault();
        e.stopPropagation();
        atCursor(ed);
      }
    });
  }

  window.ui = window.ui || {};
  window.ui.menuAt = menuAt;
  window.app = window.app || {};
  window.app.runSelectionInTerminal = () => {
    const all = window.app.editors?.() || [];
    const ed = all.find((x) => x.hasTextFocus?.()) || (all.includes(lastEditor) ? lastEditor : null) || window.editor;
    return runSelection(ed);
  };
  window.ui.closeMenu = close;
  window.app.editorMenu = { run: (id, ed = window.editor) => (ed ? action(ed, id)() : Promise.resolve()), open: (x, y) => window.editor && open(window.editor, x, y), atCursor: () => window.editor && atCursor(window.editor), close, isOpen: () => !!current, items: () => (window.editor ? items(window.editor).map((i) => i && i.label) : []) };

  const start = () => window.app.onEditor(wire);
  if (window.editor && window.monaco) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
