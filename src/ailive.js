(function () {
  "use strict";

  window.app = window.app || {};

  const WRITERS = { write_file: "content", edit_file: "new_str" };
  const MARK_MS = 8000;
  const LINE_MS = 6000;
  const enabled = () => window.app.config?.aiFollowEdits !== false;
  const ex = () => window.app.explorer;

  function field(partial, key) {
    const m = new RegExp('"' + key + '"\\s*:\\s*"').exec(partial);
    if (!m) return null;
    let out = "";
    let i = m.index + m[0].length;
    while (i < partial.length) {
      const c = partial[i];
      if (c === '"') return { text: out, done: true };
      if (c !== "\\") { out += c; i++; continue; }
      const n = partial[i + 1];
      if (n === undefined) break;
      if (n === "u") {
        const hex = partial.slice(i + 2, i + 6);
        if (hex.length < 4) break;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
        continue;
      }
      out += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[n] ?? n;
      i += 2;
    }
    return { text: out, done: false };
  }

  let live = null;

  function close() {
    if (!live) return;
    clearTimeout(live.timer);
    live.editor?.dispose();
    live.model?.dispose();
    live.node.remove();
    live = null;
  }

  function open(index, name, path) {
    close();
    const host = document.getElementById("editor-groups");
    if (!host || !window.monaco) return null;
    const node = document.createElement("div");
    node.className = "ai-live";
    const head = document.createElement("div");
    head.className = "ai-live-head";
    const dot = document.createElement("span");
    dot.className = "ai-live-dot";
    const label = document.createElement("span");
    label.className = "ai-live-label";
    const file = String(path).split(/[\\/]/).pop();
    label.textContent = (name === "edit_file" ? "AI is changing " : "AI is writing ") + file;
    const where = document.createElement("span");
    where.className = "ai-live-path";
    where.textContent = window.app.aiTools?.rel?.(path) || path;
    const count = document.createElement("span");
    count.className = "ai-live-count";
    head.append(dot, label, where, count);
    const body = document.createElement("div");
    body.className = "ai-live-body";
    node.append(head, body);
    host.append(node);
    const lang = ex()?.languageFor?.(file) || "plaintext";
    const model = monaco.editor.createModel("", lang);
    const editor = monaco.editor.create(body, {
      model, readOnly: true, domReadOnly: true, minimap: { enabled: false }, scrollBeyondLastLine: false, automaticLayout: true,
      lineNumbers: "on", renderLineHighlight: "none", contextmenu: false, folding: false, fontSize: window.app.config?.fontSize || 13,
      fontFamily: window.editor?.getOption?.(monaco.editor.EditorOption.fontFamily),
    });
    live = { index, name, path, node, head, label, count, model, editor, shown: "", timer: null, base: null };
    if (name === "edit_file") {
      const open = monaco.editor.getModel(monaco.Uri.file(path));
      if (open) live.base = open.getValue();
      else window.app.fsx?.readText(path).then((t) => { if (live && live.path === path) live.base = t; }).catch(() => {});
    }
    return live;
  }

  function input(index, name, partial) {
    if (!enabled() || !(name in WRITERS)) return;
    if (!document.getElementById("right-panel")?.classList.contains("open")) return;
    const p = field(partial, "path");
    const body = field(partial, WRITERS[name]);
    if (!p?.done || !body) return;
    const path = window.app.aiTools?.resolve?.(p.text) || p.text;
    if (!live || live.index !== index || live.path !== path) {
      if (!open(index, name, path)) return;
    }
    let text = body.text;
    let focus = null;
    if (name === "edit_file") {
      const old = field(partial, "old_str");
      const at = old?.done && old.text && live.base != null ? live.base.indexOf(old.text) : -1;
      if (at >= 0) {
        text = live.base.slice(0, at) + body.text + live.base.slice(at + old.text.length);
        focus = at + body.text.length;
      }
    }
    if (text === live.shown) return;
    const m = live.model;
    const prev = live.shown;
    let k = 0;
    const max = Math.min(prev.length, text.length);
    while (k < max && prev.charCodeAt(k) === text.charCodeAt(k)) k++;
    const from = m.getPositionAt(k);
    const end = m.getFullModelRange().getEndPosition();
    m.applyEdits([{ range: new monaco.Range(from.lineNumber, from.column, end.lineNumber, end.column), text: text.slice(k) }]);
    live.shown = text;
    const lines = m.getLineCount();
    live.count.textContent = name === "edit_file" && focus != null ? "line " + m.getPositionAt(focus).lineNumber : lines + (lines === 1 ? " line" : " lines");
    if (focus != null) live.editor.revealLineInCenterIfOutsideViewport(m.getPositionAt(focus).lineNumber, monaco.editor.ScrollType.Immediate);
    else live.editor.revealLine(lines, monaco.editor.ScrollType.Immediate);
  }

  function stop(index) {
    if (!live || live.index !== index) return;
    live.node.classList.add("is-done");
    live.label.textContent = (live.name === "edit_file" ? "AI changed " : "AI wrote ") + String(live.path).split(/[\\/]/).pop();
    clearTimeout(live.timer);
    live.timer = setTimeout(close, 30000);
  }

  function changedLines(before, after) {
    const a = String(before ?? "").split("\n");
    const b = String(after ?? "").split("\n");
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let ea = a.length - 1;
    let eb = b.length - 1;
    while (ea >= start && eb >= start && a[ea] === b[eb]) { ea--; eb--; }
    if (eb < start) return [];
    const mid = a.slice(start, ea + 1);
    const nb = b.slice(start, eb + 1);
    if (mid.length * nb.length > 2_000_000) return [[start + 1, eb + 1]];
    const w = mid.length + 1;
    const dp = new Uint32Array((nb.length + 1) * w);
    for (let i = nb.length - 1; i >= 0; i--) {
      for (let j = mid.length - 1; j >= 0; j--) {
        dp[i * w + j] = nb[i] === mid[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    const added = [];
    let i = 0, j = 0;
    while (i < nb.length) {
      if (j < mid.length && nb[i] === mid[j]) { i++; j++; }
      else if (j < mid.length && dp[(i + 1) * w + j] < dp[i * w + j + 1]) j++;
      else { added.push(start + i + 1); i++; }
    }
    const ranges = [];
    for (const n of added) {
      const last = ranges[ranges.length - 1];
      if (last && n === last[1] + 1) last[1] = n; else ranges.push([n, n]);
    }
    return ranges;
  }

  function highlight(path, before, after) {
    const ed = window.editor;
    const model = ed?.getModel?.();
    if (!model || model.uri.scheme !== "file" || (model.uri.fsPath || "") !== path && !String(path).endsWith(model.uri.path)) return [];
    const ranges = before == null ? [] : changedLines(before, after);
    if (!ranges.length) return [];
    const ids = model.deltaDecorations([], ranges.map(([s, e]) => ({
      range: new monaco.Range(s, 1, e, 1),
      options: { isWholeLine: true, className: "ai-changed-line", linesDecorationsClassName: "ai-changed-gutter", overviewRuler: { color: "#3fb95080", position: monaco.editor.OverviewRulerLane.Left } },
    })));
    ed.revealLineInCenterIfOutsideViewport(ranges[0][0]);
    setTimeout(() => { if (!model.isDisposed()) model.deltaDecorations(ids, []); }, LINE_MS);
    return ranges;
  }

  const marks = new Map();
  function paintMarks() {
    let style = document.getElementById("ai-touched-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "ai-touched-style";
      document.head.append(style);
    }
    const rules = [];
    for (const [path, kind] of marks) {
      const sel = '#panel-explorer [data-path="' + CSS.escape(path) + '"]';
      rules.push(sel + " > .file-label { color: #3fb950 !important; animation: ai-touched 1.2s ease-out 2; }");
      rules.push(sel + " > .file-label::after { content: '" + (kind === "new" ? "new" : "edited") + "'; margin-left: 6px; font-size: 10px; color: #3fb950; opacity: 0.8; }");
    }
    style.textContent = rules.join("\n");
  }

  function mark(path, kind) {
    marks.set(path, kind);
    paintMarks();
    const row = document.querySelector('#panel-explorer [data-path="' + CSS.escape(path) + '"]');
    row?.scrollIntoView?.({ block: "nearest" });
    setTimeout(() => { if (marks.get(path) === kind) { marks.delete(path); paintMarks(); } }, MARK_MS);
  }

  async function done(path, info = {}) {
    if (live && (live.path === path || !info.keepLive)) close();
    if (!enabled() && !info.keepLive) return { lines: [] };
    mark(path, info.kind || (info.before == null ? "new" : "edited"));
    if (info.markOnly) return { lines: [] };
    await new Promise((r) => requestAnimationFrame(r));
    return { lines: highlight(path, info.before, info.after) };
  }

  window.app.aiLive = { input, stop, done, close, field, changedLines, marks: () => new Map(marks), shown: () => (live ? { path: live.path, text: live.model.getValue(), done: live.node.classList.contains("is-done") } : null) };
})();
