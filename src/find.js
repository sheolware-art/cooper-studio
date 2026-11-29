

(function () {
  "use strict";

  window.ui = window.ui || {};

  const el = (id) => document.getElementById(id);

  let box, input, replaceInput, counter;
  let matches = [];
  const WORD_SEP = "~!@#$%^&*()-=+[{]}\\|;:'\",.<>/?";
  const opt = { case: false, word: false, regex: false };
  const LIMIT = 2000;
  let hist = null;
  let at = -1;
  const marks = new WeakMap();
  let timer = null;
  let ignoreChange = false;
  let scope = null;

  const model = () => window.editor?.getModel?.() || null;
  const open = () => box && box.style.display !== "none";

  function find(keepIndex) {
    const m = model();
    const q = input?.value || "";

    if (!m || !q) { clear(); return; }

    try {
      matches = m.findMatches(q, scopeRange() || false, opt.regex, opt.case, opt.word ? WORD_SEP : null, opt.regex, LIMIT);
      input?.classList.remove("is-bad");
    } catch (_) {
      matches = [];
      input?.classList.add("is-bad");
    }
    if (!keepIndex || at >= matches.length) at = matches.length ? 0 : -1;

    paint();
    count();
  }

  function paint() {
    const m = model();
    if (!m) return;

    const mark = (mt, i, pos) => ({
      range: mt.range,
      options: {
        className: pos === monaco.editor.MinimapPosition.Inline
          ? (i === at ? "cooper-find-box cooper-find-box-current" : "cooper-find-box")
          : undefined,
        inlineClassName: pos === monaco.editor.MinimapPosition.Inline
          ? (i === at ? "cooper-find cooper-find-current" : "cooper-find")
          : undefined,
        minimap: { color: i === at ? "#fffbc8" : "#ffe14d", position: pos },
        overviewRuler: {
          color: i === at ? "#fffbc8" : "#ffe14d",
          position: monaco.editor.OverviewRulerLane.Center,
        },
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    });

    const HALO = ["", "99", "55", "2a"];
    const lineCount = m.getLineCount();
    const glow = matches.length <= 300;

    const next = [];
    matches.forEach((mt, i) => {
      next.push(mark(mt, i, monaco.editor.MinimapPosition.Inline));
      next.push(mark(mt, i, monaco.editor.MinimapPosition.Gutter));
      if (!glow) return;

      const base = i === at ? "#fffbc8" : "#ffe14d";
      const line = mt.range.startLineNumber;

      for (let d = 1; d < HALO.length; d++) {
        for (const ln of [line - d, line + d]) {
          if (ln < 1 || ln > lineCount) continue;
          next.push({
            range: new monaco.Range(ln, 1, ln, 1),
            options: {
              minimap: { color: base + HALO[d], position: monaco.editor.MinimapPosition.Gutter },
              stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            },
          });
        }
      }
    });

    const ids = m.deltaDecorations(marks.get(m) || [], next);
    marks.set(m, ids);
  }

  function count() {
    if (!counter) return;
    const typed = !!input?.value;

    const total = matches.length + (matches.length >= LIMIT ? "+" : "");
    counter.textContent = matches.length ? `${at + 1}/${total}` : (typed ? "0/0" : "");
    counter.classList.toggle("is-empty", typed && !matches.length);
  }

  function clear(target) {
    const m = target || model();
    matches = [];
    at = -1;
    if (m && marks.get(m)?.length) marks.set(m, m.deltaDecorations(marks.get(m), []));
    count();
  }

  function go(step) {
    if (!matches.length) { find(); if (!matches.length) return; }
    at = (at + step + matches.length) % matches.length;
    reveal();
  }

  function reveal() {
    const ed = window.editor;
    const r = matches[at]?.range;
    if (!ed || !r) return;
    paint();
    count();
    ed.setSelection(r);
    ed.revealRangeInCenterIfOutsideViewport(r, monaco.editor.ScrollType.Smooth);
  }

  function expand(tpl, mt) {
    if (!opt.regex || !mt || !mt.matches) return tpl;
    return tpl.replace(/\$(\$|&|\d{1,2})/g, (whole, g) => {
      if (g === "$") return "$";
      if (g === "&") return mt.matches[0] ?? "";
      return mt.matches[Number(g)] ?? "";
    });
  }

  function replaceOne() {
    const ed = window.editor;
    const mt = matches[at];
    if (!ed || !mt) return;

    ignoreChange = true;
    ed.executeEdits("cooper-find", [{
      range: mt.range, text: expand(replaceInput.value, mt), forceMoveMarkers: true,
    }]);
    ignoreChange = false;

    const keep = at;
    find(false);
    if (matches.length) { at = Math.min(keep, matches.length - 1); reveal(); }
  }

  function replaceAll() {
    const ed = window.editor;
    if (!ed || !matches.length) return;

    ignoreChange = true;
    ed.executeEdits("cooper-find", matches.map((mt) => ({
      range: mt.range, text: expand(replaceInput.value, mt), forceMoveMarkers: true,
    })));
    ignoreChange = false;

    const n = matches.length;
    find(false);
    window.ui.toast?.(`${n} replaced`, "ok");
  }

  function scopeRange() {
    if (!scope) return null;
    if (scope.model !== model() || scope.model.isDisposed()) { dropScope(); return null; }
    return scope.model.getDecorationRange(scope.id);
  }

  function dropScope() {
    if (scope && !scope.model.isDisposed()) scope.model.deltaDecorations([scope.id], []);
    scope = null;
    el("find-sel")?.classList.remove("is-on");
  }

  function setScope(on) {
    if (!on) { dropScope(); find(false); return; }
    const m = model();
    const sel = window.editor?.getSelection?.();
    if (!m || !sel || sel.isEmpty()) { window.ui.toast?.("Select the text to search in first", "info", 2500); return; }
    dropScope();
    const [id] = m.deltaDecorations([], [{ range: sel, options: { className: "cooper-find-scope", stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges } }]);
    scope = { model: m, id };
    el("find-sel")?.classList.add("is-on");
    find(false);
  }

  window.ui.findInSelection = (on) => setScope(on === undefined ? !scope : !!on);

  function show() {
    if (!box) return;
    box.style.display = "";

    const sel = window.editor?.getSelection?.();
    const picked = sel && !sel.isEmpty() ? model()?.getValueInRange(sel) : "";
    if (picked && !picked.includes("\n")) input.value = picked;
    if (picked && picked.includes("\n")) setScope(true);

    input.focus();
    input.select();
    find(false);
  }

  function hide() {
    if (!box) return;
    hist?.push(input?.value);
    box.style.display = "none";
    dropScope();
    clear();
    window.editor?.focus();
  }

  window.ui.toggleFind = () => (open() ? hide() : show());
  window.ui.findStep = (dir) => (open() ? go(dir) : show());
  window.ui.findKey = () => (document.activeElement === input ? go(1) : show());
  window.ui.showReplace = () => { show(); replaceInput?.focus(); replaceInput?.select(); };

  function setFlags(flags) {
    if (!flags) return;
    for (const key of ["case", "word", "regex"]) {
      if (typeof flags[key] !== "boolean" || opt[key] === flags[key]) continue;
      opt[key] = flags[key];
      el("find-" + key)?.classList.toggle("is-on", flags[key]);
      try { localStorage.setItem("cooper.find." + key, flags[key] ? "1" : "0"); } catch (_) {}
    }
  }

  window.ui.markMatches = function (query, line, flags) {
    const q = String(query || "").trim();
    if (!q || !model()) return;

    setFlags(flags);
    if (input) input.value = q;

    find(false);
    if (!matches.length) return;

    const i = line ? matches.findIndex((mt) => mt.range.startLineNumber === line) : 0;
    at = i >= 0 ? i : 0;
    reveal();
  };

  window.ui.clearMatches = () => clear();
  window.app.findBuild = "find-v3";

  function wire() {
    box = el("find-replace-widget");
    input = el("find-input");
    replaceInput = el("replace-input");
    counter = el("find-count");
    if (!box || !input) return;

    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => find(false), 120);
    });

    hist = window.ui.searchHistory?.("find") || null;

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const v = hist?.step(e.key === "ArrowUp" ? 1 : -1);
        if (v != null) { input.value = v; find(false); }
      }
      else if (e.key === "Enter") { e.preventDefault(); hist?.push(input.value); go(e.shiftKey ? -1 : 1); }
      else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "l") { e.preventDefault(); setScope(!scope); }
      else if (e.key === "Escape") { e.preventDefault(); hide(); }
    });

    replaceInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); (e.ctrlKey || e.metaKey) ? replaceAll() : replaceOne(); }
      else if (e.key === "Escape") { e.preventDefault(); hide(); }
    });

    [["find-case", "case"], ["find-word", "word"], ["find-regex", "regex"]].forEach(([id, key]) => {
      const b = el(id);
      if (!b) return;
      try { opt[key] = localStorage.getItem("cooper.find." + key) === "1"; } catch (_) {}
      b.classList.toggle("is-on", opt[key]);
      b.addEventListener("click", () => {
        opt[key] = !opt[key];
        b.classList.toggle("is-on", opt[key]);
        try { localStorage.setItem("cooper.find." + key, opt[key] ? "1" : "0"); } catch (_) {}
        find(false);
        input.focus();
      });
    });

    if (el("find-sel") && window.Icons?.svg) el("find-sel").innerHTML = window.Icons.svg("text", 13);
    el("find-sel")?.addEventListener("click", () => { setScope(!scope); input.focus(); });
    el("find-clear")?.addEventListener("click", () => {
      input.value = "";
      clear();
      input.focus();
    });

    el("replace-clear")?.addEventListener("click", () => {
      if (replaceInput) { replaceInput.value = ""; replaceInput.focus(); }
    });

    el("find-next")?.addEventListener("click", () => go(1));
    el("find-prev")?.addEventListener("click", () => go(-1));
    el("find-close")?.addEventListener("click", hide);
    el("replace-one")?.addEventListener("click", replaceOne);
    el("replace-all")?.addEventListener("click", replaceAll);
  }

  function hookEditor(ed) {
    if (!ed || ed.__cooperFind) return;
    ed.__cooperFind = true;

    ed.onDidChangeModelContent(() => {
      if (!open() || ignoreChange || ed !== window.editor) return;
      clearTimeout(timer);
      timer = setTimeout(() => find(true), 150);
    });

    let prev = ed.getModel();
    ed.onDidChangeModel(() => {
      if (prev && !(window.app.editors?.() || []).some((e) => e !== ed && e.getModel() === prev)) clear(prev);
      prev = ed.getModel();
      if (open() && ed === window.editor) find(false);
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && open()) {
      hide();
    }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();

  const hookAll = () => (window.app.onEditor ? window.app.onEditor(hookEditor) : hookEditor(window.editor));
  if (window.editor) hookAll();
  else document.addEventListener("cooper:editor-ready", hookAll, { once: true });
  document.addEventListener("cooper:editor-focus", () => { if (open()) find(false); });
})();
