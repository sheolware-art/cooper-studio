(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const el = (id) => document.getElementById(id);
  const ex = () => window.app.explorer;
  const cfg = () => window.app.config || {};
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);

  const RECENT_KEY = "cooper.palette.recent";
  const RECENT_MAX = 8;

  const P = {
    modal: null, input: null, list: null,
    results: [], at: 0,
    pick: null,
    back: null,
  };

  const active = () => ex()?.active?.() || null;
  const activeFile = () => { const p = active(); return p && !ex().isUntitled?.(p) ? p : null; };
  const activeText = () => { const p = activeFile(); return p && !ex().viewerOf?.(p) ? p : null; };
  const model = () => (active() && !ex().viewerOf?.(active()) ? window.editor?.getModel?.() : null);
  const hasRoot = () => !!ex()?.root?.();

  function showLeft(view) {
    const left = el("left-panel");
    if (!left?.classList.contains("open") || left.dataset.view !== view) window.ui.togglePanel(view);
  }

  function toggleSetting(key, label) {
    return {
      title: () => (cfg()[key] ? "Turn off " : "Turn on ") + label,
      run: () => {
        const on = !cfg()[key];
        window.app.updateConfig(key, on);
        window.app.syncControls?.();
        toast(label.charAt(0).toUpperCase() + label.slice(1) + (on ? " on" : " off"), "info", 1600);
      },
    };
  }

  function fontStep(step) {
    const focus = document.activeElement;
    const panel = document.getElementById("bottom-panel");
    if (panel?.classList.contains("open") && panel.dataset.view === "terminal" && focus?.closest?.("#bottom-panel")) {
      const now = Number(cfg().terminalFontSize || 12);
      const size = step ? Math.min(32, Math.max(8, now + step)) : 12;
      window.app.updateConfig("terminalFontSize", size);
      window.app.syncControls?.();
      toast("Terminal font size: " + size + " px", "info", 1400);
      return;
    }
    const base = 12;
    const size = step ? Number(cfg().fontSize || base) + step : base;
    window.app.updateConfig("fontSize", size);
    window.app.syncControls?.();
    toast("Font size: " + cfg().fontSize + " px", "info", 1400);
  }

  async function chooseLanguage() {
    const m = model();
    if (!m) return;
    const now = m.getLanguageId();
    const langs = monaco.languages.getLanguages()
      .map((l) => ({ label: (l.aliases && l.aliases[0]) || l.id, detail: l.id + ((l.extensions || []).length ? "  ·  " + l.extensions.slice(0, 4).join(" ") : ""), value: l.id, on: l.id === now }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const pick = await window.ui.pick("Language of this file", langs);
    if (!pick || pick.value === now) return;
    monaco.editor.setModelLanguage(m, pick.value);
    window.app.refreshStatusBar?.();
  }

  async function chooseEncoding() {
    const path = active();
    if (!path) return;
    const fsx = window.app.fsx;
    const now = ex().encodingOf(path);
    const pick = await window.ui.pick("Save with encoding", Object.keys(fsx.encodings).map((enc) => ({
      label: fsx.encodingName(enc), value: enc, on: enc === now,
    })));
    if (!pick || pick.value === now) return;
    ex().setEncoding(path, pick.value);
    window.app.refreshStatusBar?.();
    toast("Saving will write " + fsx.encodingName(pick.value), "info", 3000);
  }

  async function chooseEol() {
    const m = model();
    if (!m) return;
    const crlf = m.getEOL() === "\r\n";
    const pick = await window.ui.pick("Line endings", [
      { label: "LF", detail: "Linux, macOS", value: false, on: !crlf },
      { label: "CRLF", detail: "Windows", value: true, on: crlf },
    ]);
    if (!pick || pick.value === crlf) return;
    m.pushEOL(pick.value ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
    window.app.refreshStatusBar?.();
  }

  async function chooseFrom(placeholder, labels, key) {
    const now = cfg()[key];
    const pick = await window.ui.pick(placeholder, Object.entries(labels).map(([id, label]) => ({ label, value: id, on: id === now })));
    if (!pick) return;
    window.app.updateConfig(key, pick.value);
    window.app.syncControls?.();
  }

  async function openRecent() {
    const list = (window.app.recentProjects?.() || []).filter((p) => p !== ex()?.root?.());
    const fsx = window.app.fsx;
    const pick = await window.ui.pick("Open recent project", list.map((p) => ({ label: fsx.baseName(p), detail: p, value: p })));
    if (pick) window.app.openFolder(pick.value);
  }

  async function copyPath() {
    const p = activeFile();
    if (!p) return;
    try { await navigator.clipboard.writeText(p); toast("Path copied", "ok", 1500); }
    catch (_) { toast("Could not copy the path", "err"); }
  }

  function revealActive() {
    const p = activeFile();
    if (!p) return;
    showLeft("explorer");
    ex().reveal(p);
  }

  function gitReady() { return !!window.app.scm?.state?.repo; }

  function scmDo(name) {
    return async () => {
      showLeft("git");
      await window.app.scm.refresh();
      await window.app.scm[name]();
    };
  }

  const COMMANDS = [
    { id: "file.new", cat: "File", title: "New file", keys: "Ctrl+N", run: () => window.app.newFile() },
    { id: "file.openFolder", cat: "File", title: "Open folder…", keys: "Ctrl+O", run: () => window.app.openFolder() },
    { id: "file.openRecent", cat: "File", title: "Open recent project…", when: () => (window.app.recentProjects?.() || []).some((p) => p !== ex()?.root?.()), run: openRecent },
    { id: "file.goto", cat: "File", title: "Go to file…", keys: "Ctrl+P", when: hasRoot, run: () => window.ui.toggleQuickOpen() },
    { id: "file.save", cat: "File", title: "Save", keys: "Ctrl+S", when: active, run: () => window.app.saveFile() },
    { id: "file.saveAs", cat: "File", title: "Save as…", keys: "Ctrl+Shift+S", when: active, run: () => window.app.saveAs() },
    { id: "file.close", cat: "File", title: "Close tab", keys: "Ctrl+W", when: active, run: () => (window.app.isPinned?.(active()) ? toast("This tab is pinned · unpin it to close it", "info", 2500) : ex().closeTab(active())) },
    { id: "nav.back", cat: "Go", title: "Go back (to where you were before a jump)", keys: "Alt+Left", run: () => window.app.nav?.back() },
    { id: "nav.forward", cat: "Go", title: "Go forward", keys: "Alt+Right", run: () => window.app.nav?.forward() },
    { id: "file.pin", cat: "File", title: "Pin or unpin this tab", when: active, run: () => window.app.togglePin?.(active()) },
    { id: "file.revert", cat: "File", title: "Revert file (throw away unsaved changes)", when: active, run: () => window.app.revertFile?.(active()) },
    { id: "file.reopen", cat: "File", title: "Reopen closed tab", keys: "Ctrl+Shift+T", run: () => window.app.reopenClosed() },
    { id: "file.nextTab", cat: "File", title: "Next tab", keys: "Ctrl+Tab", hidden: true, run: () => window.app.cycleTab?.(1) },
    { id: "file.prevTab", cat: "File", title: "Previous tab", keys: "Ctrl+Shift+Tab", hidden: true, run: () => window.app.cycleTab?.(-1) },
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
      id: "file.tab" + n, cat: "File", title: "Go to tab " + n, hidden: true,
      run: () => { const p = (ex()?.tabPaths?.() || [])[n - 1]; if (p) window.app.openFile(p); },
    })),
    { id: "file.tabLast", cat: "File", title: "Go to last tab", hidden: true,
      run: () => { const all = ex()?.tabPaths?.() || []; if (all.length) window.app.openFile(all[all.length - 1]); } },
    { id: "view.splitRight", cat: "View", title: "Split editor right", keys: "Ctrl+\\", when: active, run: () => ex().split() },
    { id: "view.splitDown", cat: "View", title: "Split editor down", when: active, run: () => ex().splitDown?.() },
    { id: "view.flipSplit", cat: "View", title: "Flip the split: side by side or top and bottom", when: () => !!ex()?.isSplit?.(), run: () => ex().flipSplit?.() },
    { id: "view.moveToOther", cat: "View", title: "Move tab to the other side", when: active, run: () => ex().moveToOther() },
    { id: "view.focusOther", cat: "View", title: "Focus the other side", when: () => ex()?.isSplit?.(), run: () => ex().focusOther() },
    { id: "view.joinGroups", cat: "View", title: "Close split (keep tabs)", when: () => ex()?.isSplit?.(), run: () => ex().joinGroups() },
    { id: "file.copyPath", cat: "File", title: "Copy path of this file", when: activeFile, run: copyPath },
    { id: "file.reveal", cat: "File", title: "Show this file in the file tree", when: () => { const p = activeFile(); return p && hasRoot() && ex().isUnder(p, ex().root()); }, run: revealActive },
    { id: "file.closeFolder", cat: "File", title: "Close folder", when: hasRoot, run: () => window.app.closeFolder() },
    { id: "file.clean", cat: "File", title: "Clean build files…", when: hasRoot, run: () => window.app.cleanBuildFiles?.() },

    { id: "edit.undo", cat: "Edit", title: "Undo", keys: "Ctrl+Z", when: model, run: () => window.app.undo() },
    { id: "files.undo", cat: "Files", title: "Undo the last file operation (rename, move, delete, new, paste)", run: () => window.fileOps?.undo?.() },
    { id: "files.redo", cat: "Files", title: "Redo the file operation you undid", run: () => window.fileOps?.redo?.() },
    { id: "edit.redo", cat: "Edit", title: "Redo", keys: "Ctrl+Y", when: model, run: () => window.app.redo() },
    { id: "edit.find", cat: "Edit", title: "Find in file", keys: "Ctrl+F", when: model, run: () => window.ui.findKey?.() },
    { id: "edit.replace", cat: "Edit", title: "Replace in file", keys: "Ctrl+H", when: model, run: () => window.ui.showReplace?.() },
    { id: "edit.findNext", cat: "Edit", title: "Find next", keys: "F3", hidden: true, run: () => window.ui.findStep?.(1) },
    { id: "edit.findPrev", cat: "Edit", title: "Find previous", keys: "Shift+F3", hidden: true, run: () => window.ui.findStep?.(-1) },
    { id: "edit.search", cat: "Edit", title: "Search in project", keys: "Ctrl+Shift+F", when: hasRoot, run: () => window.ui.toggleGlobalSearch() },
    { id: "edit.gotoLine", cat: "Edit", title: "Go to line…", keys: "Ctrl+G", when: model, run: () => { window.editor.focus(); return window.editor.getAction("editor.action.gotoLine")?.run(); } },
    { id: "edit.format", cat: "Edit", title: "Format document", when: () => model() && window.app.canFormat?.(), run: () => window.app.formatCode() },
    { id: "edit.language", cat: "Edit", title: "Change language of this file…", when: model, run: chooseLanguage },
    { id: "edit.encoding", cat: "Edit", title: "Change file encoding…", when: active, run: chooseEncoding },
    { id: "edit.eol", cat: "Edit", title: "Change line endings…", when: model, run: chooseEol },

    { id: "view.files", cat: "View", title: "Toggle file tree", keys: "Ctrl+B", run: () => window.ui.togglePanel("explorer") },
    { id: "view.git", cat: "View", title: "Toggle source control", keys: "Ctrl+Shift+G", run: () => window.ui.togglePanel("git") },
    { id: "view.terminal", cat: "View", title: "Toggle terminal", keys: "Ctrl+`", run: () => window.ui.toggleTerminal() },
    { id: "term.new", cat: "Terminal", title: "New terminal", keys: "Ctrl+Shift+`", run: () => window.app.terminalKeys?.("new") },
    { id: "term.claudeCode", cat: "Terminal", title: "Start Claude Code (uses your Claude plan)", run: () => window.app.aiConnect?.openClaudeCode?.() },
    { id: "term.split", cat: "Terminal", title: "Split terminal (add one beside, up to 4)", keys: "Ctrl+Shift+5", run: () => window.app.terminalKeys?.("split") },
    { id: "term.unsplit", cat: "Terminal", title: "Show one terminal (join the split)", run: () => window.app.terminalKeys?.("unsplit") },
    { id: "term.stack", cat: "Terminal", title: "Stack the split terminals / put them side by side", run: () => window.app.terminalKeys?.("stack") },
    { id: "term.next", cat: "Terminal", title: "Next terminal tab", keys: "Ctrl+PageDown", run: () => window.app.terminalKeys?.("next") },
    { id: "term.prev", cat: "Terminal", title: "Previous terminal tab", keys: "Ctrl+PageUp", run: () => window.app.terminalKeys?.("prev") },
    { id: "term.close", cat: "Terminal", title: "Close terminal tab", keys: "Ctrl+Shift+W", run: () => window.app.terminalKeys?.("close") },
    { id: "term.clear", cat: "Terminal", title: "Clear terminal", keys: "Ctrl+L", run: () => window.app.terminalKeys?.("clear") },
    { id: "view.panelMax", cat: "View", title: "Maximize the bottom panel / restore its size", run: () => window.ui.toggleBottomMax() },
    { id: "term.toEditor", cat: "Terminal", title: "Move the terminal into an editor tab", run: () => window.app.terminalDock?.toEditor() },
    { id: "term.toPanel", cat: "Terminal", title: "Move the terminal back to the bottom panel", run: () => window.app.terminalDock?.toPanel() },
    { id: "term.prevCommand", cat: "Terminal", title: "Go to the previous command", keys: "Ctrl+Up", run: () => window.app.terminalKeys?.("prevCommand") },
    { id: "term.nextCommand", cat: "Terminal", title: "Go to the next command", keys: "Ctrl+Down", run: () => window.app.terminalKeys?.("nextCommand") },
    { id: "term.rename", cat: "Terminal", title: "Rename terminal tab…", keys: "Ctrl+Shift+R", run: () => window.app.terminalKeys?.("rename") },
    { id: "term.runSelection", cat: "Terminal", title: "Run selected text in terminal (or the current line)", keys: "Ctrl+Alt+Enter", run: () => window.app.runSelectionInTerminal?.() },
    { id: "view.problems", cat: "View", title: "Toggle problems", keys: "Ctrl+Shift+M", run: () => window.ui.toggleBottomPanel("problems") },
    { id: "view.settings", cat: "View", title: "Toggle settings", keys: "Ctrl+,", run: () => window.ui.toggleRightPanel() },
    { id: "view.addons", cat: "View", title: "Add-ons: install or remove extra programs", run: () => window.app.addons?.show() },
    { id: "view.ai", cat: "View", title: "Toggle AI assistant", keys: "Ctrl+J", run: () => window.app.aiChat?.toggle() },
    { id: "ai.inlineEdit", cat: "AI", title: "Edit selection with AI…", keys: "Ctrl+I", when: model, run: () => window.app.aiInline?.start() },
    { id: "ai.instructions", cat: "AI", title: "Edit project instructions (AGENTS.md)", when: hasRoot, run: () => window.app.aiChat?.createInstructions() },
    { id: "ai.thinkFast", cat: "AI", title: "Thinking depth: Fast", run: () => { window.app.updateConfig("aiThinking", "fast"); window.app.syncControls?.(); } },
    { id: "ai.thinkBalanced", cat: "AI", title: "Thinking depth: Balanced", run: () => { window.app.updateConfig("aiThinking", "balanced"); window.app.syncControls?.(); } },
    { id: "ai.thinkDeep", cat: "AI", title: "Thinking depth: Deep", run: () => { window.app.updateConfig("aiThinking", "deep"); window.app.syncControls?.(); } },
    { id: "ai.web", cat: "AI", ...toggleSetting("aiWebSearch", "Claude web search") },
    { id: "ai.guide", cat: "AI", title: "AI setup guide", run: () => window.app.aiGuide?.show() },
    { id: "ai.suggest", cat: "AI", ...toggleSetting("aiInlineSuggest", "AI suggestions while typing") },
    { id: "ai.voice", cat: "AI", title: "Voice input (start / stop)", keys: "Ctrl+M", run: () => window.app.aiChat?.voice() },
    { id: "ai.history", cat: "AI", title: "Chat history", run: () => window.app.aiChat?.showHistory() },
    { id: "ai.newChat", cat: "AI", title: "New chat", run: () => { window.app.aiChat?.newChat(); window.app.aiChat?.open(); } },
    { id: "ai.explain", cat: "AI", title: "Explain the selected code", when: model, run: () => window.app.aiChat?.explain() },
    { id: "ai.fix", cat: "AI", title: "Fix bugs in the selected code", when: model, run: () => window.app.aiChat?.fix() },
    { id: "ai.stop", cat: "AI", title: "Stop the assistant", when: () => window.app.aiChat?.state().busy, run: () => window.app.aiChat?.stop() },
    { id: "ai.key", cat: "AI", title: "Set Claude API key…", run: () => window.app.aiChat?.keyDialog() },
    { id: "view.zen", cat: "View", title: "Toggle zen mode", keys: "Ctrl+Alt+Z", run: () => window.app.zen?.toggle() },
    { id: "view.palette", cat: "View", title: "Command palette", keys: "Ctrl+Shift+P", hidden: true, run: () => window.ui.togglePalette() },
    { id: "view.diff", cat: "View", title: "Compare changes", keys: "Ctrl+Shift+D", when: activeText, run: () => window.ui.toggleDiff?.() },
    { id: "view.diffInline", cat: "View", title: "Compare: switch between side by side and inline", when: () => !!window.ui.diffOpen?.(), run: () => window.ui.toggleDiffInline?.() },
    { id: "view.preview", cat: "View", title: "Toggle live preview", when: model, run: () => window.ui.toggleLivePreview() },
    { id: "view.shortcuts", cat: "View", title: "Keyboard shortcuts", run: () => window.ui.showShortcuts?.() },
    { id: "view.fontUp", cat: "View", title: "Increase font size", keys: "Ctrl++", run: () => fontStep(1) },
    { id: "view.fontDown", cat: "View", title: "Decrease font size", keys: "Ctrl+-", run: () => fontStep(-1) },
    { id: "view.fontReset", cat: "View", title: "Reset font size", keys: "Ctrl+0", run: () => fontStep(0) },
    { id: "view.wrap", cat: "View", ...toggleSetting("wordWrap", "word wrap") },
    { id: "view.minimap", cat: "View", ...toggleSetting("minimap", "minimap") },
    { id: "view.lineNumbers", cat: "View", ...toggleSetting("lineNumbers", "line numbers") },
    { id: "view.sticky", cat: "View", ...toggleSetting("stickyScroll", "sticky scroll") },
    { id: "view.brackets", cat: "View", ...toggleSetting("bracketPairColorization", "bracket pair colors") },
    { id: "view.sounds", cat: "View", ...toggleSetting("sounds", "sounds") },
    { id: "view.matchBrackets", cat: "View", ...toggleSetting("matchBrackets", "matching bracket highlight") },
    { id: "view.theme", cat: "View", title: "Color theme…", run: () => chooseFrom("Color theme", window.app.themeLabels?.() || {}, "theme") },
    { id: "view.editorTheme", cat: "View", title: "Editor theme…", run: () => chooseFrom("Editor theme", window.app.editorThemeLabels?.() || {}, "editorTheme") },

    { id: "save.auto", cat: "Settings", ...toggleSetting("autoSave", "auto save") },
    { id: "save.format", cat: "Settings", ...toggleSetting("formatOnSave", "format on save") },

    { id: "run.file", cat: "Run", title: "Run this file", keys: "Ctrl+F5", when: active, run: () => window.app.runCode() },
    { id: "view.customizeToolbar", cat: "View", title: "Customize the toolbar…", run: () => window.ui.customizeToolbar?.() },
    { id: "run.stop", cat: "Run", title: "Stop the running command", run: () => window.app.stopCommand?.() },
    { id: "run.clear", cat: "Run", title: "Clear terminal", run: () => window.ui.clearOutput?.() },

    { id: "git.commit", cat: "Git", title: "Commit…", when: gitReady, run: async () => {
      showLeft("git");
      await window.app.scm.refresh();
      const box = el("scm-message");
      if (box?.value.trim()) await window.app.scm.commit();
      else box?.focus();
    } },
    { id: "git.stageAll", cat: "Git", title: "Stage all changes", when: () => gitReady() && window.app.scm.state.changes.length, run: scmDo("stageAll") },
    { id: "git.nextChange", cat: "Git", title: "Go to next change in this file", when: model, run: () => window.app.gitGutter?.next() },
    { id: "git.prevChange", cat: "Git", title: "Go to previous change in this file", when: model, run: () => window.app.gitGutter?.prev() },
    { id: "git.peekChange", cat: "Git", title: "Show what changed here", when: model, run: () => window.app.gitGutter?.peek() },
    { id: "git.clone", cat: "Git", title: "Clone repository…", run: () => window.app.github?.clone() },
    { id: "git.publish", cat: "Git", title: "Publish to GitHub…", when: hasRoot, run: () => window.app.github?.publish() },
    { id: "git.signIn", cat: "Git", title: () => (window.app.github?.state().signed_in ? "Sign out of GitHub" : "Sign in to GitHub…"), run: () => (window.app.github?.state().signed_in ? window.app.github.signOut() : window.app.github?.signIn()) },
    { id: "git.pull", cat: "Git", title: "Pull", when: gitReady, run: scmDo("pull") },
    { id: "git.push", cat: "Git", title: "Push", when: gitReady, run: scmDo("push") },
    { id: "git.fetch", cat: "Git", title: "Fetch", when: gitReady, run: scmDo("fetch") },
    { id: "git.sync", cat: "Git", title: "Sync (pull, then push)", when: gitReady, run: scmDo("sync") },
    { id: "git.undoCommit", cat: "Git", title: "Undo last commit (keep its changes staged)", when: gitReady, run: scmDo("undoLastCommit") },
    { id: "git.renameBranch", cat: "Git", title: "Rename this branch…", when: gitReady, run: scmDo("renameBranch") },
    { id: "git.deleteBranch", cat: "Git", title: "Delete a branch…", when: gitReady, run: scmDo("deleteBranch") },
    { id: "git.stageChange", cat: "Git", title: "Stage the change under the cursor", when: model, run: () => window.app.gitGutter?.stageAt() },
    { id: "git.branch", cat: "Git", title: "Switch or create branch…", when: gitReady, run: scmDo("branchMenu") },
    { id: "git.init", cat: "Git", title: "Initialize repository", when: () => hasRoot() && window.app.scm?.state && !window.app.scm.state.repo && !window.app.scm.state.missing,
      run: async () => { showLeft("git"); await window.app.scm.refresh(); window.app.scm.init(); } },

    { id: "debug.start", cat: "Debug", title: "Start debugging / Continue", run: () => window.app.debug?.start() },
    { id: "debug.stop", cat: "Debug", title: "Stop debugging", when: () => window.app.debug?.live(), run: () => window.app.debug?.stop() },
    { id: "debug.restart", cat: "Debug", title: "Restart debugging", when: () => window.app.debug?.live(), run: () => window.app.debug?.restart() },
    { id: "debug.pause", cat: "Debug", title: "Pause", when: () => window.app.debug?.live(), run: () => window.app.debug?.pause() },
    { id: "debug.stepOver", cat: "Debug", title: "Step over", when: () => window.app.debug?.live(), run: () => window.app.debug?.stepOver() },
    { id: "debug.stepInto", cat: "Debug", title: "Step into", when: () => window.app.debug?.live(), run: () => window.app.debug?.stepInto() },
    { id: "debug.stepOut", cat: "Debug", title: "Step out", when: () => window.app.debug?.live(), run: () => window.app.debug?.stepOut() },
    { id: "debug.toggleBreakpoint", cat: "Debug", title: "Toggle breakpoint", when: model, run: () => window.app.debug?.toggleBreakpoint() },
    { id: "debug.conditional", cat: "Debug", title: "Add conditional breakpoint…", when: model, run: () => window.app.debug?.conditional() },
    { id: "debug.removeAll", cat: "Debug", title: "Remove all breakpoints", run: () => window.app.debug?.removeAll() },
    { id: "debug.show", cat: "Debug", title: "Show debug panel", run: () => window.ui.bottomView("debug") },
    { id: "lsp.restart", cat: "Language server", title: "Restart language servers", when: () => !!window.app.lsp, run: () => { window.app.lsp.restart(); toast("Language servers restarting", "info", 2000); } },
  ];

  const COVERED = new Set([
    "editor.action.gotoLine", "editor.action.formatDocument", "actions.find", "editor.action.startFindReplaceAction",
    "editor.action.quickCommand", "undo", "redo",
  ]);

  function keyLabel(id) {
    try {
      return window.editor?._standaloneKeybindingService?.lookupKeybinding(id)?.getLabel() || "";
    } catch (_) { return ""; }
  }

  function editorCommands() {
    const ed = window.editor;
    if (!ed || !model()) return [];
    let actions = [];
    try { actions = ed.getSupportedActions(); } catch (_) { return []; }
    return actions
      .filter((a) => a.label && !COVERED.has(a.id))
      .map((a) => ({
        id: "monaco:" + a.id, cat: "Editor", title: a.label, keys: keyLabel(a.id),
        run: () => { ed.focus(); return a.run(); },
      }));
  }

  function recent() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").filter((x) => typeof x === "string"); }
    catch (_) { return []; }
  }

  function remember(id) {
    try {
      const list = recent().filter((x) => x !== id);
      list.unshift(id);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
    } catch (_) {}
  }

  function available() {
    const out = [];
    for (const c of COMMANDS) {
      if (c.hidden) continue;
      let ok = true;
      try { ok = !c.when || !!c.when(); } catch (_) { ok = false; }
      if (!ok) continue;
      out.push({ ...c, title: typeof c.title === "function" ? c.title() : c.title });
    }
    return out.concat(editorCommands());
  }

  function textOf(item) {
    return P.pick ? item.label + (item.detail ? " " + item.detail : "") : item.cat + ": " + item.title;
  }

  let liveSeq = 0;

  function search(query) {
    const q = query.trim();
    if (P.pick?.live) {
      const seq = ++liveSeq;
      const pick = P.pick;
      clearTimeout(P.liveTimer);
      P.liveTimer = setTimeout(async () => {
        let items = [];
        try { items = (await pick.live(q)) || []; } catch (e) { items = [{ label: String(e?.message || e), disabled: true }]; }
        if (seq !== liveSeq || P.pick !== pick) return;
        const fuzzy = window.app.fuzzy;
        P.results = items.slice(0, 200).map((item) => ({ item, hits: q && fuzzy ? (fuzzy(q, item.label)?.hits || []) : [] }));
        P.at = 0;
        render();
      }, q ? 120 : 0);
      return;
    }
    const items = P.pick ? P.pick.items : available();
    const fuzzy = window.app.fuzzy;

    if (!q) {
      if (P.pick) {
        P.results = items.map((item) => ({ item, hits: [] }));
        const on = P.results.findIndex((r) => r.item.on);
        P.at = on > 0 ? on : 0;
      } else {
        const order = recent();
        const byId = new Map(items.map((c) => [c.id, c]));
        const first = order.map((id) => byId.get(id)).filter(Boolean);
        const seen = new Set(first.map((c) => c.id));
        P.results = first.map((item) => ({ item, hits: [], recent: true }))
          .concat(items.filter((c) => !seen.has(c.id)).map((item) => ({ item, hits: [] })));
        P.at = 0;
      }
    } else {
      const out = [];
      for (const item of items) {
        const text = textOf(item);
        const m = fuzzy ? fuzzy(q, text) : (text.toLowerCase().includes(q.toLowerCase()) ? { score: 0, hits: [] } : null);
        if (m && P.pick) {
          const name = String(item.label || "").trim().toLowerCase();
          const low = q.toLowerCase();
          if (name === low) m.score += 5000;
          else if (name.startsWith(low)) m.score += 1000;
        }
        if (m) out.push({ item, hits: m.hits, score: m.score + (item.cat === "Editor" ? -6 : 0) });
      }
      out.sort((a, b) => b.score - a.score);
      P.results = out.slice(0, 200);
      P.at = 0;
    }
    render();
  }

  function render() {
    P.list.replaceChildren();
    if (!P.results.length) {
      const empty = document.createElement("div");
      empty.className = "quick-empty";
      empty.textContent = P.pick ? (P.pick.empty || "No match") : "No matching command";
      P.list.appendChild(empty);
      return;
    }

    const highlight = window.app.highlight;
    const frag = document.createDocumentFragment();
    P.results.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = "quick-item palette-item" + (i === P.at ? " is-active" : "") + (r.item.on ? " is-current" : "");
      row.dataset.index = String(i);

      const text = document.createElement("div");
      text.className = "quick-text";
      const name = document.createElement("span");
      name.className = "quick-name";
      const label = textOf(r.item);
      if (P.pick) {
        const main = r.item.label;
        const hits = r.hits.filter((h) => h < main.length);
        name.appendChild(highlight ? highlight(main, hits) : document.createTextNode(main));
        text.appendChild(name);
        if (r.item.detail) {
          const sub = document.createElement("span");
          sub.className = "quick-path";
          sub.textContent = r.item.detail;
          text.appendChild(sub);
        }
      } else {
        name.appendChild(highlight ? highlight(label, r.hits) : document.createTextNode(label));
        text.appendChild(name);
      }
      row.appendChild(text);

      const side = document.createElement("span");
      side.className = "palette-side";
      if (r.recent && i < RECENT_MAX) side.appendChild(Object.assign(document.createElement("span"), { className: "palette-tag", textContent: "recent" }));
      if (r.item.on) side.appendChild(Object.assign(document.createElement("span"), { className: "palette-tag", textContent: "current" }));
      const bound = window.app.keys?.label(r.item.id);
      const shown = bound != null ? bound : r.item.keys;
      if (shown) {
        String(shown).split(" ").forEach((chord, n) => {
          if (n) side.appendChild(Object.assign(document.createElement("span"), { className: "palette-then" }));
          for (const part of chord.split(/\+(?!$)/)) {
            side.appendChild(Object.assign(document.createElement("kbd"), { textContent: window.app.isMac ? ({ Ctrl: "⌘", Alt: "⌥", Shift: "⇧", Meta: "⌃" }[part] || part) : part }));
          }
        });
      }
      row.appendChild(side);
      frag.appendChild(row);
    });
    P.list.appendChild(frag);
    P.list.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }

  function open(query = "", pick = null) {
    if (!P.modal) return;
    if (P.pick && P.pick !== pick) { const r = P.pick.resolve; P.pick = null; r(null); }
    if (P.modal.style.display !== "flex") P.back = document.activeElement;
    P.pick = pick;
    P.modal.style.display = "flex";
    P.modal.classList.toggle("is-pick", !!pick);
    P.input.placeholder = pick ? pick.placeholder : "Type a command…";
    P.input.value = query;
    P.input.focus();
    search(query);
    if (!pick && window.app.scm?.refresh) {
      const scm = window.app.scm.state;
      const before = scm && [scm.repo, scm.changes?.length].join("|");
      Promise.resolve(window.app.scm.refresh()).then(() => {
        const now = scm && [scm.repo, scm.changes?.length].join("|");
        if (now !== before && P.modal.style.display === "flex" && !P.pick) search(P.input.value);
      }).catch(() => {});
    }
  }

  function close(restore = true) {
    if (!P.modal || P.modal.style.display !== "flex") return;
    P.modal.style.display = "none";
    if (P.pick) { const r = P.pick.resolve; P.pick = null; r(null); }
    if (restore) {
      const back = P.back;
      P.back = null;
      if (back && document.contains(back) && back !== document.body && back.getClientRects().length) back.focus?.();
      else window.editor?.focus();
    }
  }

  async function choose(i) {
    const r = P.results[i];
    if (!r) return;
    if (P.pick) {
      if (r.item.disabled) return;
      const resolve = P.pick.resolve;
      P.pick = null;
      close();
      resolve(r.item);
      return;
    }
    const cmd = r.item;
    close();
    remember(cmd.id);
    try {
      await cmd.run();
    } catch (err) {
      console.error("[Cooper] command failed:", cmd.id, err);
      toast(cmd.title + " failed: " + (err?.message || err), "err", 6000);
    }
  }

  window.ui.pick = function (placeholder, items) {
    return new Promise((resolve) => {
      if (!P.modal) { resolve(null); return; }
      const back = P.back;
      open("", { placeholder, items: items || [], resolve });
      if (back) P.back = back;
    });
  };

  window.ui.pickLive = function (placeholder, live, empty) {
    return new Promise((resolve) => {
      if (!P.modal) { resolve(null); return; }
      const back = P.back;
      open("", { placeholder, items: [], live, empty, resolve });
      if (back) P.back = back;
    });
  };

  window.ui.commandPalette = (query) => open(query || "");
  window.ui.togglePalette = () => (P.modal?.style.display === "flex" ? close() : open(""));
  const titleOf = (c) => (typeof c.title === "function" ? c.title() : c.title);

  window.app.commands = {
    list: () => available().map((c) => ({ id: c.id, title: c.cat + ": " + c.title, keys: c.keys || "" })),
    all: () => COMMANDS.map((c) => ({ id: c.id, cat: c.cat, title: titleOf(c), keys: c.keys || "", hidden: !!c.hidden }))
      .concat(editorCommands().map((c) => ({ id: c.id, cat: c.cat, title: c.title, keys: c.keys || "", editor: true }))),
    exec: async (id) => {
      const c = COMMANDS.find((x) => x.id === id) || editorCommands().find((x) => x.id === id);
      if (!c) return false;
      try { await c.run(); }
      catch (err) { console.error("[Cooper] command failed:", id, err); toast(titleOf(c) + " failed: " + (err?.message || err), "err", 6000); }
      return true;
    },
    run: async (id) => {
      const c = available().find((x) => x.id === id);
      if (!c) return false;
      remember(id);
      await c.run();
      return true;
    },
    register(cmd) {
      if (!cmd?.id || !cmd.run) return;
      const at = COMMANDS.findIndex((c) => c.id === cmd.id);
      if (at >= 0) COMMANDS[at] = cmd; else COMMANDS.push(cmd);
    },
    unregister(id) {
      const at = COMMANDS.findIndex((c) => c.id === id);
      if (at >= 0) COMMANDS.splice(at, 1);
    },
  };
  window.app.paletteBuild = "palette-v1";

  function wire() {
    P.modal = el("command-palette-modal");
    P.input = el("command-palette-input");
    P.list = el("command-palette-list");
    if (!P.modal || !P.input || !P.list) return;

    P.input.addEventListener("input", () => search(P.input.value));
    P.input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); P.at = Math.min(P.results.length - 1, P.at + 1); render(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); P.at = Math.max(0, P.at - 1); render(); }
      else if (e.key === "PageDown") { e.preventDefault(); P.at = Math.min(P.results.length - 1, P.at + 10); render(); }
      else if (e.key === "PageUp") { e.preventDefault(); P.at = Math.max(0, P.at - 10); render(); }
      else if (e.key === "Enter") { e.preventDefault(); choose(P.at); }
    });
    P.list.addEventListener("mousedown", (e) => e.preventDefault());
    P.list.addEventListener("click", (e) => {
      const row = e.target.closest(".quick-item");
      if (row) choose(Number(row.dataset.index));
    });
    P.modal.addEventListener("mousedown", (e) => { if (e.target === P.modal) close(); });

  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
