(function () {
  "use strict";

  window.ui = window.ui || {};
  window.app = window.app || {};

  const el = (id) => document.getElementById(id);
  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);

  let diffEditor = null;
  let originalModel = null;
  let openPath = null;
  let mode = null;
  let opening = false;

  const box = () => el("diff-view-container");
  const host = () => el("editor-groups") || el("monaco-container");
  const isOpen = () => !!diffEditor;

  function paintButton() {
    el("btn-diff")?.classList.toggle("active", isOpen());
  }

  function options() {
    const base = window.app.editorOptions?.() || {
      fontSize: window.app.config?.fontSize || 14,
      fontFamily: window.app.config?.fontFamily,
    };
    return {
      ...base,
      automaticLayout: false,
      readOnly: false,
      originalEditable: false,
      renderSideBySide: !window.app.config?.diffInline,
      renderOverviewRuler: true,
      ignoreTrimWhitespace: false,
      renderIndicators: true,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
    };
  }

  async function headText(path) {
    const root = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    const Command = window.__TAURI__?.shell?.Command;
    if (!root || !Command || !String(path).startsWith(root)) return null;

    const rel = String(path).slice(root.length + 1).replace(/\\/g, "/");
    const win = /Windows/i.test(navigator.userAgent);
    const [program, args] = win
      ? ["cmd", ["/C", 'git --no-pager show "HEAD:%COOPER_REL%"']]
      : ["sh", ["-c", 'git --no-pager show "HEAD:$COOPER_REL"']];
    try {
      const res = await Command.create(program, args, { cwd: root, env: { COOPER_REL: rel } }).execute();
      if (res.code !== 0) return null;
      return String(res.stdout ?? "");
    } catch (_) {
      return null;
    }
  }

  const sameText = (a, b) => String(a).replace(/\r\n/g, "\n") === String(b).replace(/\r\n/g, "\n");

  function paintMode() {
    const b = box()?.querySelector(".diff-mode");
    if (!b) return;
    const inline = !!window.app.config?.diffInline;
    b.textContent = inline ? "Side by side" : "Inline";
    b.title = inline ? "Show the two versions side by side" : "Show the changes in one column";
  }

  function setInline(on) {
    window.app.updateConfig?.("diffInline", !!on);
    diffEditor?.updateOptions({ renderSideBySide: !on });
    diffEditor?.layout();
    paintMode();
  }

  function label(text) {
    const wrap = box();
    if (!wrap) return;
    const bar = document.createElement("div");
    bar.className = "diff-bar";
    const mode = document.createElement("button");
    mode.type = "button";
    mode.className = "diff-mode";
    mode.addEventListener("click", () => setInline(!window.app.config?.diffInline));
    const tag = document.createElement("div");
    tag.className = "diff-label";
    tag.textContent = text;
    bar.append(mode, tag);
    wrap.appendChild(bar);
    paintMode();
  }

  function revealFirst() {
    const d = diffEditor;
    if (!d) return;
    let sub = null;
    let done = false;
    const go = () => {
      if (done || d !== diffEditor) return;
      const changes = d.getLineChanges?.();
      if (!changes) return;
      done = true;
      sub?.dispose?.();
      if (!changes.length) return;
      const first = changes[0];
      d.getModifiedEditor().revealLineInCenter(Math.max(1, first.modifiedStartLineNumber || first.modifiedEndLineNumber || 1));
    };
    sub = d.onDidUpdateDiff?.(go) || null;
    go();
  }

  async function open() {
    if (opening) return;
    const path = ex()?.active?.();
    const model = window.editor?.getModel?.();
    if (!path || !model) {
      toast("Open a file first", "warn");
      return;
    }

    opening = true;
    try {
      let disk;
      try {
        disk = await fsx().readText(path);
      } catch (err) {
        console.warn("[Cooper] diff read failed:", err);
        toast("Could not read the file from disk", "err");
        return;
      }

      let original = disk;
      let kind = "saved";
      if (sameText(disk, model.getValue())) {
        const head = await headText(path);
        if (head == null || sameText(head, model.getValue())) {
          toast("No changes: the file matches the saved copy" + (head == null ? "" : " and the last commit"), "info", 3500);
          return;
        }
        original = head;
        kind = "head";
      }

      const wrap = box();
      const editorHost = host();
      if (!wrap || !editorHost || !window.monaco) return;
      if (window.editor?.getModel?.() !== model) return;

      originalModel = monaco.editor.createModel(original, model.getLanguageId());

      editorHost.style.display = "none";
      wrap.style.display = "block";
      wrap.style.position = "relative";

      diffEditor = monaco.editor.createDiffEditor(wrap, options());
      diffEditor.setModel({ original: originalModel, modified: model });
      openPath = path;
      mode = kind;

      const escape = "!findWidgetVisible && !suggestWidgetVisible && !inSnippetMode && !parameterHintsVisible && !editorHasMultipleSelections";
      diffEditor.getModifiedEditor().addCommand(monaco.KeyCode.Escape, close, escape);
      diffEditor.getOriginalEditor().addCommand(monaco.KeyCode.Escape, close, escape);

      label(kind === "head" ? "Last commit (HEAD)  ⟷  Editor" : "Saved file  ⟷  Editor");
      diffEditor.layout();
      revealFirst();
      diffEditor.getModifiedEditor().focus();
      paintButton();
    } finally {
      opening = false;
    }
  }

  function close() {
    const wrap = box();
    const editorHost = host();

    if (diffEditor) {
      diffEditor.setModel(null);
      diffEditor.dispose();
      diffEditor = null;
    }
    if (originalModel) {
      originalModel.dispose();
      originalModel = null;
    }
    openPath = null;
    mode = null;

    if (wrap) { wrap.style.display = "none"; wrap.innerHTML = ""; }
    if (editorHost) editorHost.style.display = "";

    window.app.scheduleLayout?.();
    window.editor?.focus();
    paintButton();
  }

  async function refreshSaved() {
    if (!isOpen() || mode !== "saved" || !originalModel) return;
    const path = openPath;
    try {
      const disk = await fsx().readText(path);
      if (isOpen() && openPath === path && originalModel && !sameText(originalModel.getValue(), disk)) {
        originalModel.setValue(disk);
      }
    } catch (_) {}
  }

  async function compareWith(original, title) {
    if (isOpen()) close();
    const path = ex()?.active?.();
    const model = window.editor?.getModel?.();
    const wrap = box();
    const editorHost = host();
    if (!path || !model || !wrap || !editorHost || !window.monaco) return;

    originalModel = monaco.editor.createModel(String(original ?? ""), model.getLanguageId());
    editorHost.style.display = "none";
    wrap.style.display = "block";
    wrap.style.position = "relative";
    diffEditor = monaco.editor.createDiffEditor(wrap, options());
    diffEditor.setModel({ original: originalModel, modified: model });
    openPath = path;
    mode = "custom";
    const escape = "!findWidgetVisible && !suggestWidgetVisible && !inSnippetMode && !parameterHintsVisible && !editorHasMultipleSelections";
    diffEditor.getModifiedEditor().addCommand(monaco.KeyCode.Escape, close, escape);
    diffEditor.getOriginalEditor().addCommand(monaco.KeyCode.Escape, close, escape);
    label(title || "Original  ⟷  Editor");
    diffEditor.layout();
    revealFirst();
    diffEditor.getModifiedEditor().focus();
    paintButton();
  }

  window.ui.diffAgainst = compareWith;

  window.ui.toggleDiff = function () {
    const path = window.app.explorer?.active?.();
    if (!isOpen() && path && window.app.explorer.viewerOf?.(path)) {
      window.ui.toast?.("Compare works on text files", "info");
      return;
    }
    isOpen() ? close() : open();
  };

  window.ui.closeDiff = close;
  window.ui.toggleDiffInline = () => setInline(!window.app.config?.diffInline);
  window.ui.diffOpen = isOpen;
  window.app.refreshDiff = refreshSaved;

  window.addEventListener("resize", () => diffEditor?.layout());

  if (window.ResizeObserver) {
    let frame = 0;
    const watchBox = () => {
      const wrap = box();
      if (!wrap || watchBox.done) return;
      watchBox.done = true;
      new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => diffEditor?.layout());
      }).observe(wrap);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchBox);
    else watchBox();
  }

  function hook() {
    const prevSave = window.app.saveFile;
    if (typeof prevSave === "function" && !prevSave.diffWrapped) {
      const wrapped = async function () {
        const out = await prevSave.apply(this, arguments);
        refreshSaved();
        return out;
      };
      wrapped.diffWrapped = true;
      window.app.saveFile = wrapped;
    }

    const prevUpdate = window.app.updateConfig;
    if (typeof prevUpdate === "function" && !prevUpdate.diffWrapped) {
      const wrapped = function () {
        const out = prevUpdate.apply(this, arguments);
        if (diffEditor) diffEditor.updateOptions(options());
        return out;
      };
      wrapped.diffWrapped = true;
      window.app.updateConfig = wrapped;
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hook);
  else hook();

  document.addEventListener("cooper:editor-ready", () => {
    const hook = (ed) => ed.onDidChangeModel(() => {
      if (isOpen() && ex()?.active?.() !== openPath) close();
    });
    window.app.onEditor ? window.app.onEditor(hook) : hook(window.editor);
  }, { once: true });

  window.app.diffBuild = "diff-v2";
})();
