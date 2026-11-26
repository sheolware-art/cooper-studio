(function () {
  "use strict";

  window.app = window.app || {};

  const ex = () => window.app.explorer;
  const T = () => window.app.aiTools;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const enabled = () => window.app.config?.aiReviewChanges !== false;
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const MAX_LINES = 50000;
  const SHOW_OLD = 12;
  const BAR_PX = 24;

  // path -> { base: string[] (the file as it was before the assistant's unreviewed changes, one entry per line),
  //           isNew, cache: { model, version, list }, ours: [[versionBefore, versionAfter]] }
  const files = new Map();
  const views = new Map();
  const rejected = new Map();
  const notes = new Map();

  // Problems a second reviewer found, shown on the block they belong to.
  function notesFor(path, h) {
    const list = notes.get(path) || [];
    const top = h.bl ? h.b + 1 : h.b;
    const bottom = h.bl ? h.b + h.bl : h.b + 1;
    return list.filter((x) => x.line >= top && x.line <= bottom);
  }
  const watched = new WeakSet();
  let applying = 0;
  let timer = 0;

  const lines = (text) => String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const rel = (p) => T()?.rel?.(p) || p;
  const editors = () => (window.app.editors?.() || []).filter(Boolean);

  function modelOf(path) {
    if (!window.monaco) return null;
    const m = monaco.editor.getModel(monaco.Uri.file(path));
    return m && !m.isDisposed() ? m : null;
  }

  function pathOf(model) {
    if (!model || model.isDisposed?.() || model.uri.scheme !== "file") return null;
    const key = model.uri.toString();
    for (const p of files.keys()) if (monaco.Uri.file(p).toString() === key) return p;
    return null;
  }

  function compute(f, model) {
    const cur = model.getLinesContent();
    if (cur.length > MAX_LINES || f.base.length > MAX_LINES) return [];
    const diff = window.app.gitGutter?.diff;
    if (!diff) return [];
    return diff(f.base, cur).map((h) => ({ a: h.a, al: h.al, b: h.b, bl: h.bl, old: f.base.slice(h.a, h.a + h.al) }));
  }

  function hunks(path, model) {
    const f = files.get(path);
    if (!f || !model) return [];
    const version = model.getVersionId();
    if (f.cache && f.cache.model === model && f.cache.version === version) return f.cache.list;
    const list = compute(f, model);
    f.cache = { model, version, list };
    return list;
  }

  const same = (x, y) => x.a === y.a && x.b === y.b && x.al === y.al && x.bl === y.bl;
  const kindOf = (h) => (h.al === 0 ? "added" : h.bl === 0 ? "removed" : "changed");

  function emit() {
    document.dispatchEvent(new CustomEvent("cooper:ai-review"));
  }

  function changed(ms = 60) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const ed of editors()) render(ed);
      emit();
    }, ms);
  }

  function watch(model) {
    if (!model || watched.has(model)) return;
    watched.add(model);
    model.onDidChangeContent((e) => onContent(model, e));
    model.onWillDispose(() => {
      const path = pathOf(model);
      if (path && !hunks(path, model).length) { files.delete(path); emit(); }
    });
  }

  // Keep edits the user makes outside the assistant's blocks out of the review: they go into the base too,
  // so only the assistant's changes are offered for accept or reject.
  function onContent(model, e) {
    const path = pathOf(model);
    if (!path) return;
    const f = files.get(path);
    const now = model.getAlternativeVersionId();
    const last = f.altVersion;
    f.altVersion = now;
    const pre = f.cache && f.cache.model === model ? f.cache.list : null;
    const c = e.changes.length === 1 ? e.changes[0] : null;
    const ours = f.ours.some(([x, y]) => (x === last && y === now) || (y === last && x === now));
    const whole = c && c.rangeOffset === 0 && c.text.length === model.getValueLength();
    if (pre && c && !applying && !ours && !e.isFlush && !whole) rebase(f, pre, c);
    // Reloaded from disk while nothing was waiting for review: whatever changed it was not the assistant.
    if (e.isFlush && pre && !pre.length) f.base = model.getLinesContent();
    f.cache = null;
    hunks(path, model);
    changed(120);
  }

  function rebase(f, list, c) {
    const s = c.range.startLineNumber;
    const e = c.range.endLineNumber;
    let offset = 0;
    for (const h of list) {
      const top = h.b + 1;
      const bottom = h.b + h.bl;
      if (h.bl > 0 && e >= top && s <= bottom) return false;
      if (h.bl === 0 && s <= h.b && e >= h.b + 1) return false;
      if ((h.bl > 0 ? bottom : h.b) < s) offset += h.al - h.bl;
    }
    const bs = s - 1 + offset;
    const be = e - 1 + offset;
    if (bs < 0 || be >= f.base.length) return false;
    const text = f.base[bs].slice(0, c.range.startColumn - 1) + c.text.replace(/\r\n?/g, "\n") + f.base[be].slice(c.range.endColumn - 1);
    f.base.splice(bs, be - bs + 1, ...text.split("\n"));
    return true;
  }

  function track(name, p) {
    if (!enabled() || !p || !window.monaco) return;
    if (name === "rename_file") {
      const f = files.get(p.path);
      if (f) { files.delete(p.path); f.cache = null; files.set(p.to, f); changed(); }
      return;
    }
    if (name === "delete_file") { if (files.delete(p.path)) changed(); return; }
    if (!p.path || typeof p.after !== "string") return;
    const f = files.get(p.path);
    if (f) f.cache = null;
    else { notes.delete(p.path); files.set(p.path, { base: p.before == null ? [""] : lines(p.before), isNew: p.before == null, cache: null, ours: [], altVersion: null }); }
    const model = modelOf(p.path);
    if (model) {
      watch(model);
      files.get(p.path).altVersion = model.getAlternativeVersionId();
      hunks(p.path, model);
    }
    changed();
  }

  // ---- editor view ----

  function viewOf(ed) {
    let v = views.get(ed);
    if (v) return v;
    v = { decos: ed.createDecorationsCollection([]), zones: [], key: "", bar: null, path: null, list: [] };
    views.set(ed, v);
    ed.onDidDispose?.(() => { v.bar?.remove(); views.delete(ed); });
    return v;
  }

  function button(label, name, title, run, cls) {
    const b = el("button", "ai-review-btn" + (cls ? " " + cls : ""));
    b.type = "button";
    if (name) b.innerHTML = icon(name, 12).replace(/>\s+</g, "><");
    if (label) b.append(document.createTextNode(label));
    if (title) b.title = title;
    b.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(); });
    return b;
  }

  function zoneNode(ed, path, h, i, n) {
    const node = el("div", "ai-review-zone is-" + kindOf(h));
    const bar = el("div", "ai-review-zone-bar");
    const what = kindOf(h) === "added" ? "Added by AI" : kindOf(h) === "removed" ? "Removed by AI" : "Changed by AI";
    const count = (h.bl ? "+" + h.bl : "") + (h.bl && h.al ? " " : "") + (h.al ? "−" + h.al : "");
    const found = notesFor(path, h);
    const chips = found.map((x) => {
      const chip = el("span", "ai-review-note is-" + x.severity, (x.severity === "bug" ? "⚠ " : "? ") + x.message);
      chip.title = "Second reviewer: " + x.message;
      return chip;
    });
    bar.append(
      el("span", "ai-review-zone-title", what + " · " + count + (n > 1 ? " · " + (i + 1) + " of " + n : "")),
      ...chips,
      el("span", "ai-review-spacer"),
      button("Reject", "undo", "Put these lines back the way they were (Alt+N)", () => rejectHunk(path, h, ed), "is-reject"),
      button("Accept", "check", "Keep this change (Alt+Y)", () => acceptHunk(path, h), "is-accept"),
    );
    node.append(bar);
    if (h.al) {
      const pre = el("pre", "ai-review-old");
      const shown = h.old.slice(0, SHOW_OLD);
      pre.textContent = shown.join("\n") + (h.old.length > shown.length ? "\n… " + (h.old.length - shown.length) + " more lines" : "");
      const font = ed.getOption(monaco.editor.EditorOption.fontInfo);
      pre.style.lineHeight = ed.getOption(monaco.editor.EditorOption.lineHeight) + "px";
      pre.style.fontSize = font.fontSize + "px";
      pre.style.fontFamily = font.fontFamily;
      node.append(pre);
    }
    node.addEventListener("mousedown", (e) => e.stopPropagation());
    return node;
  }

  function zoneHeight(ed, h) {
    if (!h.al) return BAR_PX;
    const lh = ed.getOption(monaco.editor.EditorOption.lineHeight);
    const rows = Math.min(h.al, SHOW_OLD) + (h.al > SHOW_OLD ? 1 : 0);
    return BAR_PX + rows * lh + 4;
  }

  function clearZones(ed, v) {
    if (!v.zones.length) return;
    const ids = v.zones;
    v.zones = [];
    try { ed.changeViewZones((acc) => { for (const id of ids) acc.removeZone(id); }); } catch (_) {}
  }

  function render(ed) {
    const v = viewOf(ed);
    const model = ed.getModel();
    const path = enabled() ? pathOf(model) : null;
    if (path) watch(model);
    const list = path ? hunks(path, model) : [];
    const key = path && list.length ? path + "|" + ed.getOption(monaco.editor.EditorOption.lineHeight) + "|" + JSON.stringify(list) + "|" + JSON.stringify(notes.get(path) || []) : "";
    v.path = list.length ? path : null;
    v.list = list;
    if (key !== v.key) {
      v.key = key;
      clearZones(ed, v);
      v.decos.set(list.filter((h) => h.bl > 0).map((h) => ({
        range: new monaco.Range(h.b + 1, 1, h.b + h.bl, 1),
        options: {
          isWholeLine: true,
          className: "ai-review-added",
          overviewRuler: { color: "#5fbf7f99", position: monaco.editor.OverviewRulerLane.Center },
          minimap: { color: "#5fbf7f99", position: monaco.editor.MinimapPosition.Inline },
        },
      })));
      if (list.length) {
        ed.changeViewZones((acc) => {
          v.zones = list.map((h, i) => acc.addZone({ afterLineNumber: h.b, heightInPx: zoneHeight(ed, h), domNode: zoneNode(ed, path, h, i, list.length) }));
        });
      }
    }
    paintBar(ed, v);
  }

  function currentIndex(ed, list) {
    if (!list.length) return -1;
    const line = ed.getPosition()?.lineNumber || 1;
    const at = list.findIndex((h) => (h.bl ? line >= h.b + 1 && line <= h.b + h.bl : line >= h.b && line <= h.b + 1));
    if (at >= 0) return at;
    const next = list.findIndex((h) => h.b + 1 >= line);
    return next >= 0 ? next : list.length - 1;
  }

  function paintBar(ed, v) {
    if (!v.list.length) { if (v.bar) v.bar.style.display = "none"; return; }
    if (!v.bar) {
      const bar = el("div", "ai-review-float");
      const label = el("span", "ai-review-float-label");
      const prev = button("", "chev-up", "Previous change to review", () => step(ed, -1));
      const next = button("", "chev-down", "Next change to review", () => step(ed, 1));
      const rejectAll = button("Reject all", "undo", "Put the whole file back the way it was before the AI changed it (Alt+Shift+N)", () => rejectFile(pathOfEditor(ed), ed), "is-reject");
      const acceptAll = button("Accept all", "check", "Keep every change in this file (Alt+Shift+Y)", () => acceptFile(pathOfEditor(ed)), "is-accept");
      bar.append(label, prev, next, el("span", "ai-review-sep"), rejectAll, acceptAll);
      bar.addEventListener("mousedown", (e) => e.stopPropagation());
      const host = ed.getContainerDomNode();
      if (getComputedStyle(host).position === "static") host.style.position = "relative";
      host.append(bar);
      v.bar = bar;
      v.label = label;
      ed.onDidChangeCursorPosition(() => { const w = views.get(ed); if (w?.list.length) paintBar(ed, w); });
    }
    const i = currentIndex(ed, v.list);
    v.label.textContent = "AI changes · " + (i + 1) + " of " + v.list.length;
    v.bar.style.display = "";
  }

  function pathOfEditor(ed) {
    return pathOf(ed?.getModel?.());
  }

  function step(ed, dir) {
    const v = views.get(ed);
    const list = v?.list || [];
    if (!list.length) { toast("No AI changes to review in this file", "info", 1800); return; }
    const line = ed.getPosition()?.lineNumber || 1;
    const starts = list.map((h) => h.b + 1);
    let i = dir > 0 ? starts.findIndex((s) => s > line) : starts.map((s, k) => [s, k]).reverse().find(([s]) => s < line)?.[1] ?? -1;
    if (i < 0) i = dir > 0 ? 0 : list.length - 1;
    const h = list[i];
    const at = Math.max(1, Math.min(h.b + 1, ed.getModel().getLineCount()));
    ed.setPosition({ lineNumber: at, column: 1 });
    ed.revealLinesInCenterIfOutsideViewport(Math.max(1, h.b), at + Math.max(h.bl, 1));
    ed.focus();
    paintBar(ed, v);
  }

  // ---- actions ----

  function fresh(path, model, h) {
    return hunks(path, model).find((x) => same(x, h)) || null;
  }

  function acceptHunk(path, h) {
    const f = files.get(path);
    const model = modelOf(path);
    const cur = f && model && fresh(path, model, h);
    if (!cur) { changed(0); return false; }
    const now = model.getLinesContent();
    f.base = f.base.slice(0, cur.a).concat(now.slice(cur.b, cur.b + cur.bl), f.base.slice(cur.a + cur.al));
    f.cache = null;
    if (!hunks(path, model).length) files.delete(path);
    window.app.sound?.play?.("ok");
    changed(0);
    return true;
  }

  function revertEdit(model, h) {
    const eol = model.getEOL();
    const count = model.getLineCount();
    const max = (n) => model.getLineMaxColumn(n);
    if (h.al && h.bl) return { range: new monaco.Range(h.b + 1, 1, h.b + h.bl, max(h.b + h.bl)), text: h.old.join(eol) };
    if (!h.al) {
      if (h.b + h.bl < count) return { range: new monaco.Range(h.b + 1, 1, h.b + h.bl + 1, 1), text: "" };
      if (h.b > 0) return { range: new monaco.Range(h.b, max(h.b), h.b + h.bl, max(h.b + h.bl)), text: "" };
      return { range: new monaco.Range(1, 1, count, max(count)), text: "" };
    }
    if (h.b < count) return { range: new monaco.Range(h.b + 1, 1, h.b + 1, 1), text: h.old.join(eol) + eol };
    return { range: new monaco.Range(count, max(count), count, max(count)), text: eol + h.old.join(eol) };
  }

  async function applyReject(path, list, ed) {
    const f = files.get(path);
    const model = modelOf(path);
    if (!f || !model || !list.length) return false;
    const edits = list.map((h) => ({ ...revertEdit(model, h), forceMoveMarkers: true }));
    const before = model.getAlternativeVersionId();
    applying++;
    try {
      if (ed && ed.getModel() === model) {
        ed.pushUndoStop();
        ed.executeEdits("ai-review", edits);
        ed.pushUndoStop();
      } else {
        model.pushStackElement();
        model.pushEditOperations([], edits, () => null);
        model.pushStackElement();
      }
    } finally {
      applying--;
    }
    f.ours.push([before, model.getAlternativeVersionId()]);
    f.altVersion = model.getAlternativeVersionId();
    rejected.set(path, (rejected.get(path) || 0) + list.length);
    if (f.isNew && model.getValue() === "") {
      files.delete(path);
      try {
        await T().restore({ path, before: null });
        toast("Moved " + rel(path) + " to the trash", "ok", 2500);
      } catch (err) {
        toast("Could not remove " + rel(path) + ": " + String(err?.message || err), "warn", 5000);
      }
      changed(0);
      return true;
    }
    try {
      if (!(await ex()?.applyText?.(path, model.getValue()))) throw new Error("the file is not open");
    } catch (err) {
      toast("Could not save " + rel(path) + ": " + String(err?.message || err), "warn", 5000);
    }
    changed(0);
    return true;
  }

  function rejectHunk(path, h, ed) {
    const model = modelOf(path);
    const cur = model && fresh(path, model, h);
    if (!cur) { changed(0); return Promise.resolve(false); }
    return applyReject(path, [cur], ed);
  }

  async function ensureModel(path) {
    let model = modelOf(path);
    if (!model) {
      try { await window.app.openFile?.(path, { quiet: true }); } catch (_) {}
      model = modelOf(path);
    }
    return model;
  }

  function acceptFile(path) {
    if (!path || !files.has(path)) return false;
    files.delete(path);
    window.app.sound?.play?.("ok");
    changed(0);
    return true;
  }

  async function rejectFile(path, ed) {
    if (!path || !files.has(path)) return false;
    const model = await ensureModel(path);
    if (!model) { toast("Open " + rel(path) + " to review it", "info"); return false; }
    const list = hunks(path, model);
    if (!list.length) { files.delete(path); changed(0); return false; }
    const editor = ed && ed.getModel() === model ? ed : editors().find((x) => x.getModel() === model);
    return applyReject(path, list, editor);
  }

  async function count(path) {
    if (!files.has(path)) return 0;
    const model = modelOf(path);
    if (model) return hunks(path, model).length;
    const f = files.get(path);
    const now = await T()?.current?.(path);
    if (now == null || !files.has(path)) return 0;
    const diff = window.app.gitGutter?.diff;
    return diff ? diff(f.base, lines(now)).length : 0;
  }

  function activeHunk() {
    const ed = window.editor;
    const path = pathOfEditor(ed);
    if (!path) return null;
    const list = hunks(path, ed.getModel());
    const i = currentIndex(ed, list);
    return i >= 0 ? { ed, path, h: list[i] } : null;
  }

  function takeNote() {
    if (!rejected.size) return "";
    const parts = [...rejected].map(([p, n]) => rel(p) + " (" + n + (n === 1 ? " block" : " blocks") + ")");
    rejected.clear();
    return "The user reviewed your file changes and rejected some of them: " + parts.join(", ") + ". Those lines are back to how they were before your change. Read these files again before you edit them, and do not make the rejected changes again unless the user asks.";
  }

  function clearAll() {
    files.clear();
    notes.clear();
    changed(0);
  }

  function note(path, line, severity, message) {
    if (!path || !line || !files.has(path)) return false;
    const list = notes.get(path) || [];
    if (!list.some((x) => x.line === line && x.message === message)) list.push({ line: Number(line), severity: severity === "risk" ? "risk" : "bug", message: String(message) });
    notes.set(path, list);
    changed(0);
    return true;
  }

  function registerCommands() {
    const C = window.app.commands;
    if (!C?.register) return;
    const has = () => !!activeHunk();
    C.register({ id: "ai.review.accept", cat: "AI", title: "Accept this AI change", when: has, run: () => { const a = activeHunk(); if (a) acceptHunk(a.path, a.h); } });
    C.register({ id: "ai.review.reject", cat: "AI", title: "Reject this AI change", when: has, run: () => { const a = activeHunk(); if (a) return rejectHunk(a.path, a.h, a.ed); } });
    C.register({ id: "ai.review.acceptFile", cat: "AI", title: "Accept all AI changes in this file", when: has, run: () => acceptFile(pathOfEditor(window.editor)) });
    C.register({ id: "ai.review.rejectFile", cat: "AI", title: "Reject all AI changes in this file", when: has, run: () => rejectFile(pathOfEditor(window.editor), window.editor) });
    C.register({ id: "ai.review.next", cat: "AI", title: "Go to next AI change to review", when: has, run: () => step(window.editor, 1) });
    C.register({ id: "ai.review.prev", cat: "AI", title: "Go to previous AI change to review", when: has, run: () => step(window.editor, -1) });
    C.register({ id: "ai.review.acceptAll", cat: "AI", title: "Accept all AI changes in every file", when: () => files.size > 0, run: clearAll });
  }

  function start() {
    registerCommands();
    window.app.onEditor?.((ed) => {
      ed.onDidChangeModel(() => render(ed));
      render(ed);
    });
    document.addEventListener("cooper:setting", (e) => {
      if (e.detail?.key === "aiReviewChanges" && !e.detail.value) clearAll();
    });
    document.addEventListener("cooper:folder-changed", clearAll);
  }

  window.app.aiReview = {
    track,
    note,
    notes: (path) => (notes.get(path) || []).map((x) => ({ ...x })),
    count,
    pending: () => [...files.keys()].filter((p) => { const m = modelOf(p); return !m || hunks(p, m).length > 0; }),
    hunks: (path) => {
      const model = modelOf(path);
      return model ? hunks(path, model).map((h) => ({ ...h, old: [...h.old] })) : [];
    },
    accept: (path, index) => { const m = modelOf(path); const h = m && hunks(path, m)[index ?? 0]; return h ? acceptHunk(path, h) : false; },
    reject: (path, index) => { const m = modelOf(path); const h = m && hunks(path, m)[index ?? 0]; return h ? rejectHunk(path, h, editors().find((x) => x.getModel() === m)) : Promise.resolve(false); },
    acceptFile,
    rejectFile,
    acceptAll: clearAll,
    next: () => step(window.editor, 1),
    prev: () => step(window.editor, -1),
    takeNote,
    refresh: () => changed(0),
  };

  if (window.editor && window.monaco) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
