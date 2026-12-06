(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const SYSTEM = "You edit code inside the Cooper Studio editor. You receive a file excerpt with a marked selection and an instruction. Reply with only the code that replaces the selection: no explanation, no Markdown fences, no line numbers. Keep the indentation style of the surrounding code and do not repeat code outside the selection.";

  let cur = null;

  function fullLines(model, sel) {
    let startLine = sel.startLineNumber;
    let endLine = sel.endLineNumber;
    if (!sel.isEmpty() && sel.endColumn === 1 && endLine > startLine) endLine--;
    return new monaco.Range(startLine, 1, endLine, model.getLineMaxColumn(endLine));
  }

  function clean(text, original) {
    let t = String(text || "");
    const fence = t.match(/^\s*```[\w+#.-]*\s*\n([\s\S]*?)\n?```\s*$/);
    if (fence) t = fence[1];
    t = t.replace(/^\s*\n/, "").replace(/\s+$/, "");
    const base = (original.split(/\r?\n/).find((l) => l.trim()) || "").match(/^[ \t]*/)[0];
    const lines = t.split(/\r?\n/);
    const first = lines.find((l) => l.trim()) || "";
    if (base && !/^[ \t]/.test(first)) t = lines.map((l) => (l.trim() ? base + l : l)).join("\n");
    const eol = original.includes("\r\n") ? "\r\n" : "\n";
    if (eol === "\r\n") t = t.replace(/\r?\n/g, "\r\n");
    return t;
  }

  function prompt(model, range, oldText, instruction) {
    const lang = model.getLanguageId();
    const path = window.app.explorer?.active?.() || "untitled";
    const rel = window.app.aiTools?.rel?.(path) || path;
    const from = Math.max(1, range.startLineNumber - 80);
    const to = Math.min(model.getLineCount(), range.endLineNumber + 40);
    const before = range.startLineNumber > from ? model.getValueInRange(new monaco.Range(from, 1, range.startLineNumber - 1, model.getLineMaxColumn(range.startLineNumber - 1))) : "";
    const after = to > range.endLineNumber ? model.getValueInRange(new monaco.Range(range.endLineNumber + 1, 1, to, model.getLineMaxColumn(to))) : "";
    return [
      "File: " + rel + " (" + lang + ")",
      "",
      "Excerpt, with the selection between <selection> and </selection>:",
      "",
      before,
      "<selection>",
      oldText,
      "</selection>",
      after,
      "",
      "Instruction: " + instruction,
      "",
      "Reply with only the new code for the selection.",
    ].join("\n");
  }

  function buildWidget() {
    const node = el("div", "ai-inline");
    const row = el("div", "ai-inline-row");
    const ic = el("span", "ai-inline-icon");
    ic.innerHTML = icon("sparkles", 13);
    const input = el("input", "ai-inline-input");
    input.type = "text";
    input.spellcheck = false;
    input.placeholder = "Describe the change · Enter to run · Esc to cancel";
    const status = el("span", "ai-inline-status");
    const accept = el("button", "ai-inline-btn is-accept", "Accept");
    const reject = el("button", "ai-inline-btn", "Reject");
    accept.type = reject.type = "button";
    accept.title = "Keep the change (Ctrl+Enter)";
    reject.title = "Undo the change (Esc)";
    row.append(ic, input, status, reject, accept);
    node.append(row);
    node.addEventListener("mousedown", (e) => e.stopPropagation());
    node.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
    return { node, input, status, accept, reject };
  }

  function clearView(c) {
    try {
      c.ed.changeViewZones((acc) => {
        if (c.zone) acc.removeZone(c.zone);
        for (const z of c.oldZones || []) acc.removeZone(z);
      });
    } catch (_) {}
    try { c.decos?.clear(); } catch (_) {}
    try { c.target?.clear(); } catch (_) {}
    c.listener?.dispose();
  }

  function setState(c, state, text) {
    c.state = state;
    c.w.node.dataset.state = state;
    c.w.status.textContent = text || "";
    c.w.accept.style.display = state === "review" ? "" : "none";
    c.w.reject.style.display = state === "review" ? "" : "none";
    c.w.input.placeholder = state === "review" ? "Refine the change · Enter to run again" : "Describe the change · Enter to run · Esc to cancel";
  }

  function targetRange(c) {
    const r = c.target?.getRanges?.()[0];
    return r || c.range;
  }

  function lineDiff(a, b) {
    const n = a.length;
    const m = b.length;
    if (n * m > 250000) return null;
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) ops.push(["same", i++, j++]);
      else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) ops.push(["del", i++, j]);
      else ops.push(["add", i, j++]);
    }
    return ops;
  }

  function changes(oldText, newText, start) {
    const a = oldText.replace(/\r\n/g, "\n").split("\n");
    const b = newText.replace(/\r\n/g, "\n").split("\n");
    const gone = [];
    const added = [];
    const ops = oldText.trim() ? lineDiff(a, b) : null;
    if (!ops) {
      if (oldText.trim()) gone.push({ at: start, lines: a });
      for (let k = 0; k < b.length; k++) added.push(start + k);
      return { gone, added };
    }
    let run = null;
    for (const [op, i, j] of ops) {
      if (op === "del") {
        if (!run) { run = { at: start + j, lines: [] }; gone.push(run); }
        run.lines.push(a[i]);
        continue;
      }
      run = null;
      if (op === "add") added.push(start + j);
    }
    return { gone, added };
  }

  function zoneHeight(c, lines) {
    return Math.round(Math.min(lines.length, 15) * c.ed.getOption(monaco.editor.EditorOption.lineHeight) + 6);
  }

  function showOld(c, gone) {
    c.ed.changeViewZones((acc) => {
      for (const z of c.oldZones || []) acc.removeZone(z);
      c.oldZones = [];
      const lh = c.ed.getOption(monaco.editor.EditorOption.lineHeight);
      const font = c.ed.getOption(monaco.editor.EditorOption.fontInfo);
      for (const g of gone) {
        const shown = g.lines.slice(0, 14);
        const pre = el("pre", "ai-inline-old");
        pre.textContent = shown.join("\n") + (g.lines.length > shown.length ? "\n… " + (g.lines.length - shown.length) + " more lines" : "");
        pre.style.lineHeight = lh + "px";
        pre.style.fontSize = font.fontSize + "px";
        pre.style.fontFamily = font.fontFamily;
        c.oldZones.push(acc.addZone({ afterLineNumber: g.at - 1, heightInPx: zoneHeight(c, g.lines), domNode: pre }));
      }
    });
  }

  function markNew(c, range, added) {
    c.decos?.clear();
    c.target?.clear();
    const opts = { isWholeLine: true, className: "ai-inline-added", linesDecorationsClassName: "ai-inline-added-gutter" };
    c.decos = c.ed.createDecorationsCollection(added.map((l) => ({ range: new monaco.Range(l, 1, l, 1), options: opts })));
    c.target = c.ed.createDecorationsCollection([{ range, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }]);
  }

  function replace(c, range, text) {
    const model = c.ed.getModel();
    model.pushStackElement();
    c.ed.executeEdits("ai-inline", [{ range, text, forceMoveMarkers: true }]);
    model.pushStackElement();
    const lines = text.split(/\r?\n/).length;
    const endLine = range.startLineNumber + lines - 1;
    return new monaco.Range(range.startLineNumber, 1, endLine, model.getLineMaxColumn(endLine));
  }

  async function run(c) {
    const instruction = c.w.input.value.trim();
    if (!instruction || c.state === "working") return;
    const ready = await AI().readiness().catch(() => ({ ok: false }));
    if (!ready.ok) { toast("Connect an AI model first (AI panel → Models)", "warn", 4000); window.app.aiChat?.connections?.(); return; }
    const model = c.ed.getModel();
    if (c.state === "review") {
      c.range = replace(c, targetRange(c), c.oldText);
      markTarget(c, c.range);
      showOld(c, []);
    }
    setState(c, "working", "Writing…");
    c.handle = { id: null, stopped: false };
    let text;
    try {
      text = await AI().complete(prompt(model, c.range, c.oldText, instruction), { system: SYSTEM, handle: c.handle });
    } catch (err) {
      if (cur !== c) return;
      if (c.handle.stopped || /Stopped/.test(String(err?.message))) { setState(c, "idle", ""); c.w.input.focus(); return; }
      setState(c, "idle", "");
      toast(String(err?.message || err), "err", 7000);
      c.w.input.focus();
      return;
    }
    if (cur !== c) return;
    const next = clean(text, c.oldText);
    if (!next.trim()) { setState(c, "idle", "The model returned nothing"); c.w.input.focus(); return; }
    if (next === c.oldText) { setState(c, "idle", "No change suggested"); c.w.input.focus(); return; }
    const range = replace(c, targetRange(c), next);
    const diff = changes(c.oldText, next, range.startLineNumber);
    markNew(c, range, diff.added);
    showOld(c, diff.gone);
    setState(c, "review", "");
    c.w.accept.focus({ preventScroll: true });
    const top = c.ed.getTopForLineNumber(range.startLineNumber);
    const lead = diff.gone.find((g) => g.at === range.startLineNumber);
    const above = 40 + (lead ? zoneHeight(c, lead.lines) : 0);
    const view = c.ed.getLayoutInfo().height;
    const want = Math.max(0, top - above - 8);
    if (want < c.ed.getScrollTop() || want > c.ed.getScrollTop() + view - above - 40) c.ed.setScrollTop(want);
  }

  function markTarget(c, range) {
    c.decos?.clear();
    c.target?.clear();
    c.decos = c.ed.createDecorationsCollection([{ range, options: { isWholeLine: true, className: "ai-inline-target" } }]);
    c.target = c.ed.createDecorationsCollection([{ range, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }]);
  }

  function finish(keep) {
    const c = cur;
    if (!c) return;
    cur = null;
    c.keys?.dispose();
    if (c.state === "working" && c.handle) { c.handle.stopped = true; AI().cancel(c.handle.id); }
    if (!keep && c.state === "review") {
      try { replace(c, targetRange(c), c.oldText); } catch (_) {}
    }
    clearView(c);
    c.ed.focus();
    if (keep && c.state === "review") window.app.sound?.play?.("ok");
  }

  function start(ed = window.editor) {
    const model = ed?.getModel?.();
    if (!model) { toast("Open a file to edit with AI", "info"); return false; }
    if (ed.getOption(monaco.editor.EditorOption.readOnly)) { toast("This file is read-only", "info"); return false; }
    if (cur) finish(cur.state === "review");
    const range = fullLines(model, ed.getSelection());
    const w = buildWidget();
    const c = { ed, model, range, oldText: model.getValueInRange(range), w, state: "idle", zone: null, oldZones: [] };
    cur = c;
    markTarget(c, range);
    ed.changeViewZones((acc) => {
      c.zone = acc.addZone({ afterLineNumber: range.startLineNumber - 1, heightInPx: 40, domNode: w.node });
    });
    c.listener = ed.onDidChangeModel(() => { if (cur === c) finish(c.state === "review"); });
    c.keys = ed.onKeyDown((e) => {
      if (cur !== c || c.state !== "idle" || document.activeElement === w.input) return;
      const key = e.browserEvent?.key || "";
      if (key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      w.input.focus();
      w.input.value += key;
    });
    w.input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && c.state === "review") { e.preventDefault(); finish(true); }
      else if (e.key === "Enter") { e.preventDefault(); run(c); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    for (const b of [w.accept, w.reject]) {
      b.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); finish(false); }
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true); }
      });
    }
    w.accept.addEventListener("click", () => finish(true));
    w.reject.addEventListener("click", () => finish(false));
    setState(c, "idle", "");
    ed.revealLineInCenterIfOutsideViewport(range.startLineNumber);
    const grab = (n = 0) => {
      if (cur !== c || c.state !== "idle" || document.activeElement === w.input) return;
      if (w.input.isConnected && w.input.offsetParent) w.input.focus();
      if (document.activeElement !== w.input && n < 40) setTimeout(() => grab(n + 1), 25);
    };
    setTimeout(grab, 0);
    return true;
  }

  window.app.aiInline = {
    start,
    accept: () => finish(true),
    reject: () => finish(false),
    state: () => (cur ? { state: cur.state, text: cur.w.input.value } : null),
    type: (text) => { if (cur) cur.w.input.value = text; },
    run: () => cur && run(cur),
  };
})();
