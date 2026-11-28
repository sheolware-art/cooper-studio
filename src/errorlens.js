(function () {
  "use strict";

  window.app = window.app || {};

  const cfg = () => window.app.config || {};
  const MAX = 160;
  const collections = new WeakMap();
  let timer = 0;

  const level = () => (["off", "errors", "warnings", "all"].includes(cfg().editorInlineErrors) ? cfg().editorInlineErrors : "errors");

  function wanted(sev) {
    const S = monaco.MarkerSeverity;
    const l = level();
    if (l === "off") return false;
    if (l === "errors") return sev >= S.Error;
    if (l === "warnings") return sev >= S.Warning;
    return sev >= S.Info;
  }

  function lines(model) {
    const best = new Map();
    for (const m of monaco.editor.getModelMarkers({ resource: model.uri })) {
      if (!wanted(m.severity)) continue;
      const line = m.startLineNumber;
      const had = best.get(line);
      if (!had || m.severity > had.severity) best.set(line, m);
    }
    return best;
  }

  function paint(ed) {
    const model = ed?.getModel?.();
    if (!model || model.isDisposed?.()) return;
    let col = collections.get(ed);
    if (!col) { col = ed.createDecorationsCollection([]); collections.set(ed, col); }
    if (level() === "off") { col.set([]); return; }
    const S = monaco.MarkerSeverity;
    const decos = [];
    for (const [line, m] of lines(model)) {
      if (line < 1 || line > model.getLineCount()) continue;
      const kind = m.severity === S.Error ? "error" : m.severity === S.Warning ? "warning" : "info";
      let text = String(m.message || "").split("\n")[0].trim();
      if (!text) continue;
      if (text.length > MAX) text = text.slice(0, MAX - 1) + "…";
      const end = model.getLineMaxColumn(line);
      decos.push({ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: "error-lens-line is-" + kind } });
      decos.push({
        range: new monaco.Range(line, end, line, end),
        options: {
          showIfCollapsed: true,
          after: { content: "    " + text, inlineClassName: "error-lens-text is-" + kind, cursorStops: monaco.editor.InjectedTextCursorStops?.None },
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });
    }
    col.set(decos);
  }

  const editors = () => (window.monaco?.editor?.getEditors?.() || []).filter((e) => e.getModel?.());

  function all() {
    clearTimeout(timer);
    timer = setTimeout(() => { for (const ed of editors()) paint(ed); }, 120);
  }

  function shown(ed = window.editor) {
    const col = ed && collections.get(ed);
    const model = ed?.getModel?.();
    if (!col || !model) return [];
    const byLine = new Map();
    for (const r of col.getRanges()) {
      const d = model.getDecorationsInRange(r).find((x) => x.options.after?.inlineClassName?.startsWith("error-lens-text"));
      if (d && !byLine.has(r.startLineNumber)) byLine.set(r.startLineNumber, { line: r.startLineNumber, text: d.options.after.content.trim(), kind: (/is-(\w+)/.exec(d.options.after.inlineClassName) || [])[1] });
    }
    return [...byLine.values()].sort((a, b) => a.line - b.line);
  }

  function start() {
    monaco.editor.onDidChangeMarkers(all);
    window.app.onEditor?.((ed) => { ed.onDidChangeModel(() => paint(ed)); paint(ed); });
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "editorInlineErrors") all(); });
    all();
  }

  window.app.errorLens = { refresh: all, shown, level };

  if (window.editor && window.monaco) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
