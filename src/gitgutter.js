(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";

  const MAX_LINES = 50000;
  const MAX_EDITS = 4000;

  const originals = new Map();
  const decorations = new WeakMap();
  const hunksOf = new WeakMap();
  let timer = 0;
  let peek = null;

  function pathOf(model) {
    if (!model || model.uri.scheme !== "file") return null;
    const p = model.uri.fsPath;
    return (ex()?.openPaths?.() || []).find((o) => !ex().isUntitled?.(o) && monaco.Uri.file(o).toString() === model.uri.toString()) || p;
  }

  async function original(path) {
    if (originals.has(path)) return originals.get(path);
    const job = (async () => {
      try {
        const r = await TA().core.invoke("git_run", {
          cwd: fsx().dirName(path), args: ["show", ":./" + fsx().baseName(path)], input: null, timeout: 20,
        });
        return r.code === 0 ? r.stdout : null;
      } catch (_) {
        return null;
      }
    })();
    originals.set(path, job);
    return job;
  }

  function split(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    return lines;
  }

  function diff(a, b) {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length, endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const A = a.slice(start, endA), B = b.slice(start, endB);
    if (!A.length && !B.length) return [];
    if (!A.length || !B.length) return [{ a: start, al: A.length, b: start, bl: B.length }];

    const n = A.length, m = B.length, max = n + m, offset = max;
    const v = new Int32Array(2 * max + 2);
    const trace = [];
    let found = -1;
    for (let d = 0; d <= Math.min(max, MAX_EDITS); d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && A[x] === B[y]) { x++; y++; }
        v[offset + k] = x;
        if (x >= n && y >= m) { found = d; break; }
      }
      if (found >= 0) break;
    }
    if (found < 0) return [{ a: start, al: A.length, b: start, bl: B.length }];

    const ops = [];
    let x = n, y = m;
    for (let d = found; d > 0; d--) {
      const prev = trace[d];
      const k = x - y;
      const down = k === -d || (k !== d && prev[offset + k - 1] < prev[offset + k + 1]);
      const pk = down ? k + 1 : k - 1;
      const px = prev[offset + pk], py = px - pk;
      while (x > px && y > py) { x--; y--; }
      if (down) ops.push({ t: "ins", a: x, b: py });
      else ops.push({ t: "del", a: px, b: y });
      x = px; y = py;
    }
    ops.reverse();

    const blocks = [];
    for (const op of ops) {
      const last = blocks[blocks.length - 1];
      const ai = op.t === "del" ? op.a : op.a;
      const bi = op.t === "ins" ? op.b : op.b;
      if (last && last.a + last.al === ai && last.b + last.bl === bi) {
        if (op.t === "del") last.al++; else last.bl++;
      } else {
        blocks.push({ a: ai, al: op.t === "del" ? 1 : 0, b: bi, bl: op.t === "ins" ? 1 : 0 });
      }
    }
    return blocks.map((h) => ({ a: h.a + start, al: h.al, b: h.b + start, bl: h.bl }));
  }

  function hunks(orig, model) {
    const a = split(orig);
    const b = model.getLinesContent();
    if (b.length > 1 && b[b.length - 1] === "") b.pop();
    if (a.length > MAX_LINES || b.length > MAX_LINES) return [];
    return diff(a, b).map((h) => ({
      a: h.a, al: h.al, bl: h.bl,
      kind: h.al === 0 ? "added" : h.bl === 0 ? "deleted" : "modified",
      start: h.bl === 0 ? Math.max(1, h.b) : h.b + 1,
      end: h.bl === 0 ? Math.max(1, h.b) : h.b + h.bl,
      atTop: h.bl === 0 && h.b === 0,
      old: a.slice(h.a, h.a + h.al),
    }));
  }

  function paint(model, list) {
    const M = monaco.editor;
    const colors = { added: "#4ade80", modified: "#5b9dff", deleted: "#ff5f5f" };
    const decos = list.map((h) => ({
      range: new monaco.Range(h.start, 1, h.end, 1),
      options: {
        isWholeLine: true,
        linesDecorationsClassName: "cooper-gutter cooper-gutter-" + h.kind + (h.atTop ? " is-top" : ""),
        overviewRuler: { color: colors[h.kind], position: M.OverviewRulerLane.Left },
        minimap: { color: colors[h.kind], position: M.MinimapPosition.Gutter },
      },
    }));
    const old = decorations.get(model) || [];
    decorations.set(model, model.deltaDecorations(old, decos));
    hunksOf.set(model, list);
  }

  function clear(model) {
    if (!model || model.isDisposed()) return;
    const old = decorations.get(model);
    if (old?.length) decorations.set(model, model.deltaDecorations(old, []));
    hunksOf.set(model, []);
  }

  async function update(model) {
    if (!model || model.isDisposed() || !window.monaco) return;
    const path = pathOf(model);
    if (!path || ex()?.viewerOf?.(path)) { clear(model); return; }
    const orig = await original(path);
    if (model.isDisposed()) return;
    if (orig == null) { clear(model); return; }
    paint(model, hunks(orig, model));
    if (peek && peek.model === model) refreshPeek();
  }

  function schedule(ms = 250) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const seen = new Set();
      for (const ed of window.app.editors?.() || [window.editor]) {
        const m = ed?.getModel();
        if (m && !seen.has(m)) { seen.add(m); update(m); }
      }
    }, ms);
  }

  function forget(paths) {
    if (!paths) originals.clear();
    else for (const p of paths) originals.delete(p);
    schedule(100);
  }

  function hunkAt(model, line) {
    return (hunksOf.get(model) || []).find((h) => line >= h.start && line <= h.end) || null;
  }

  function closePeek() {
    if (!peek) return;
    const p = peek;
    peek = null;
    try { p.editor.changeViewZones((acc) => acc.removeZone(p.zone)); } catch (_) {}
  }

  function button(label, name, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cooper-peek-btn";
    b.innerHTML = icon(name, 12);
    b.append(document.createTextNode(label));
    b.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(); });
    return b;
  }

  function openPeek(editor, h) {
    closePeek();
    const model = editor.getModel();
    const list = hunksOf.get(model) || [];
    const index = list.indexOf(h);

    const node = document.createElement("div");
    node.className = "cooper-peek cooper-peek-" + h.kind;
    const bar = document.createElement("div");
    bar.className = "cooper-peek-bar";
    const title = document.createElement("span");
    title.className = "cooper-peek-title";
    title.textContent = (h.kind === "added" ? "Added lines" : h.kind === "deleted" ? "Deleted lines" : "Changed lines") +
      " · " + (index + 1) + " of " + list.length;
    const tools = document.createElement("span");
    tools.className = "cooper-peek-tools";
    tools.append(
      button("Stage", "plus", () => stageHunk(editor, h)),
      button("Revert", "undo", () => revert(editor, h)),
      button("", "chev-up", () => step(editor, -1, h.start)),
      button("", "chev-down", () => step(editor, 1, h.end)),
      button("", "x", closePeek),
    );
    tools.children[0].title = "Stage only this change for the next commit";
    tools.children[2].title = "Previous change";
    tools.children[3].title = "Next change";
    tools.children[4].title = "Close (Esc)";
    bar.append(title, tools);
    node.append(bar);

    const body = document.createElement("pre");
    body.className = "cooper-peek-old";
    body.textContent = h.old.length ? h.old.join("\n") : "(nothing here before: these lines are new)";
    node.append(body);
    node.addEventListener("mousedown", (e) => e.stopPropagation());
    node.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });

    const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight);
    const shown = Math.min(Math.max(h.old.length, 1), 12);
    const heightInPx = Math.round(shown * lineHeight * 0.95 + 44);
    let zone = null;
    editor.changeViewZones((acc) => {
      zone = acc.addZone({ afterLineNumber: h.atTop ? 0 : h.end, heightInPx, domNode: node });
    });
    peek = { editor, model, zone, start: h.start, kind: h.kind };
    editor.revealLinesInCenterIfOutsideViewport(h.start, h.end + shown);
  }

  function refreshPeek() {
    if (!peek) return;
    const { editor, model, start } = peek;
    const h = hunkAt(model, start) || (hunksOf.get(model) || []).find((x) => Math.abs(x.start - start) <= 1);
    if (!h) { closePeek(); return; }
    openPeek(editor, h);
  }

  function revert(editor, h) {
    const model = editor.getModel();
    if (!model) return;
    const eol = model.getEOL();
    const lines = model.getLineCount();
    let range, text;
    if (h.kind === "added") {
      range = h.end < lines
        ? new monaco.Range(h.start, 1, h.end + 1, 1)
        : new monaco.Range(Math.max(1, h.start - 1), h.start > 1 ? model.getLineMaxColumn(h.start - 1) : 1, h.end, model.getLineMaxColumn(h.end));
      text = "";
    } else if (h.kind === "deleted") {
      if (h.atTop) { range = new monaco.Range(1, 1, 1, 1); text = h.old.join(eol) + eol; }
      else { const c = model.getLineMaxColumn(h.start); range = new monaco.Range(h.start, c, h.start, c); text = eol + h.old.join(eol); }
    } else {
      range = new monaco.Range(h.start, 1, h.end, model.getLineMaxColumn(h.end));
      text = h.old.join(eol);
    }
    closePeek();
    editor.pushUndoStop();
    editor.executeEdits("cooper-git-revert", [{ range, text, forceMoveMarkers: true }]);
    editor.pushUndoStop();
    editor.focus();
    update(model);
  }

  async function stageHunk(editor, h) {
    const model = editor.getModel();
    const path = pathOf(model);
    if (!model || !path) return;
    const orig = await original(path);
    if (orig == null) { toast("This file is not tracked by git yet · stage the whole file in the Git panel", "info", 4000); return; }
    const crlf = /\r\n/.test(orig);
    const endsWithEol = /\n$/.test(orig);
    const a = split(orig);
    const b = model.getLinesContent();
    const added = h.bl ? b.slice(h.start - 1, h.start - 1 + h.bl) : [];
    const next = a.slice(0, h.a).concat(added, a.slice(h.a + h.al));
    const text = next.join(crlf ? "\r\n" : "\n") + (endsWithEol && next.length ? (crlf ? "\r\n" : "\n") : "");
    const cwd = fsx().dirName(path);
    const name = fsx().baseName(path);
    const run = (args, input) => TA().core.invoke("git_run", { cwd, args, input: input ?? null, timeout: 20 });
    try {
      const top = await run(["rev-parse", "--show-toplevel"]);
      const root = String(top.stdout || "").trim();
      const listed = await run(["ls-files", "-s", "--", name]);
      const mode = (String(listed.stdout || "").trim().split(/\s+/)[0]) || "100644";
      const hash = await run(["hash-object", "-w", "--stdin", "--path", name], text);
      if (hash.code !== 0) throw new Error(hash.stderr || "hash-object failed");
      const rel = root && path.startsWith(root) ? path.slice(root.length + 1).replace(/\\/g, "/") : name;
      const upd = await TA().core.invoke("git_run", { cwd: root || cwd, args: ["update-index", "--add", "--cacheinfo", mode + "," + String(hash.stdout).trim() + "," + rel], input: null, timeout: 20 });
      if (upd.code !== 0) throw new Error(upd.stderr || "update-index failed");
      closePeek();
      forget([path]);
      window.app.scheduleGit?.(100);
      document.dispatchEvent(new CustomEvent("cooper:git-changed"));
      toast("Staged this change", "ok", 2000);
    } catch (err) {
      toast("Could not stage the change: " + String(err?.message || err).slice(0, 140), "err", 5000);
    }
  }

  function step(editor, dir, from) {
    const model = editor?.getModel();
    const list = hunksOf.get(model) || [];
    if (!list.length) { toast("No changes in this file", "info", 1800); return; }
    const line = from ?? editor.getPosition()?.lineNumber ?? 1;
    let next = dir > 0 ? list.find((h) => h.start > line) : [...list].reverse().find((h) => h.end < line);
    if (!next) next = dir > 0 ? list[0] : list[list.length - 1];
    editor.setPosition({ lineNumber: next.start, column: 1 });
    editor.revealLineInCenterIfOutsideViewport(next.start);
    if (peek) openPeek(editor, next);
  }

  function wireEditor(editor) {
    if (!editor || editor.__cooperGutter) return;
    editor.__cooperGutter = true;
    editor.onDidChangeModel(() => { closePeek(); schedule(30); });
    editor.onDidChangeModelContent(() => schedule(300));
    editor.onMouseDown((e) => {
      if (e.target.type !== monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS) return;
      const line = e.target.position?.lineNumber;
      const h = line && hunkAt(editor.getModel(), line);
      if (!h) return;
      if (peek && peek.start === h.start) closePeek();
      else openPeek(editor, h);
    });
    editor.onKeyDown((e) => {
      if (peek && e.keyCode === monaco.KeyCode.Escape) { closePeek(); e.preventDefault(); e.stopPropagation(); }
    });
    schedule(50);
  }

  function start() {
    window.app.onEditor ? window.app.onEditor(wireEditor) : wireEditor(window.editor);
    document.addEventListener("cooper:git-changed", () => forget());
    document.addEventListener("cooper:folder-changed", () => { closePeek(); forget(); });
    document.addEventListener("cooper:disk-changed", (e) => {
      if ((e.detail?.paths || []).some((p) => /[\\/]\.git([\\/]|$)/.test(p))) forget();
      else schedule(200);
    });
    window.addEventListener("focus", () => forget());
  }

  window.app.gitGutter = {
    next: () => step(window.editor, 1),
    prev: () => step(window.editor, -1),
    peek: () => {
      const ed = window.editor;
      const h = hunkAt(ed?.getModel(), ed?.getPosition()?.lineNumber);
      if (h) openPeek(ed, h); else step(ed, 1);
    },
    hunks: () => (hunksOf.get(window.editor?.getModel()) || []).map((h) => ({ ...h })),
    stageAt: (line) => {
      const ed = window.editor;
      const h = hunkAt(ed?.getModel(), line ?? ed?.getPosition()?.lineNumber);
      return h ? stageHunk(ed, h) : Promise.resolve(toast("No change on this line", "info", 1800));
    },
    refresh: () => forget(),
    diff,
  };
  window.app.gitGutterBuild = "gutter-v1";

  if (window.editor && window.monaco) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
