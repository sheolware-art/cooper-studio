(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const cfg = () => window.app.config || {};
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();

  const git = (cwd, args, input, timeout) => TA().core.invoke("git_run", { cwd, args, input: input ?? null, timeout: timeout ?? 30 });
  const fileModel = (ed) => {
    const m = ed?.getModel?.();
    return m && m.uri.scheme === "file" ? m : null;
  };
  const changed = () => document.dispatchEvent(new CustomEvent("cooper:git-changed"));

  function ago(seconds) {
    const s = Math.max(0, Date.now() / 1000 - seconds);
    const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
    for (const [name, size] of units) if (s >= size) { const n = Math.floor(s / size); return n + " " + name + (n === 1 ? "" : "s") + " ago"; }
    return "just now";
  }

  function repoRoot() {
    return window.app.scm?.state?.repo || ex()?.root?.() || null;
  }

  function conflicts(model) {
    const out = [];
    const n = model.getLineCount();
    let cur = null;
    for (let i = 1; i <= n; i++) {
      const line = model.getLineContent(i);
      if (line.startsWith("<<<<<<<")) cur = { start: i, current: line.slice(7).trim() || "current", base: 0, mid: 0, end: 0 };
      else if (cur && !cur.mid && line.startsWith("|||||||")) cur.base = i;
      else if (cur && !cur.mid && /^=======\s*$/.test(line)) cur.mid = i;
      else if (cur && cur.mid && line.startsWith(">>>>>>>")) { cur.end = i; cur.incoming = line.slice(7).trim() || "incoming"; out.push(cur); cur = null; }
    }
    return out;
  }

  const linesOf = (model, from, to) => {
    const out = [];
    for (let i = from; i <= to; i++) out.push(model.getLineContent(i));
    return out;
  };

  function resolve(model, start, choice) {
    const c = conflicts(model).find((x) => x.start === start);
    if (!c) return false;
    const mine = linesOf(model, c.start + 1, (c.base || c.mid) - 1);
    const theirs = linesOf(model, c.mid + 1, c.end - 1);
    const keep = choice === "current" ? mine : choice === "incoming" ? theirs : choice === "both" ? [...mine, ...theirs] : choice === "none" ? [] : null;
    if (!keep) return false;
    const eol = model.getEOL();
    const last = c.end === model.getLineCount();
    const range = last
      ? new monaco.Range(c.start, 1, c.end, model.getLineMaxColumn(c.end))
      : new monaco.Range(c.start, 1, c.end + 1, 1);
    const text = keep.length ? keep.join(eol) + (last ? "" : eol) : "";
    model.pushStackElement();
    model.pushEditOperations([], [{ range, text }], () => null);
    model.pushStackElement();
    paintConflicts(model);
    if (!conflicts(model).length) toast("No conflicts left in " + model.uri.path.split("/").pop() + " · save it, then stage it to mark it resolved", "info", 6000);
    return true;
  }

  function resolveAll(model, choice) {
    let n = 0;
    for (let c = conflicts(model)[0]; c; c = conflicts(model)[0]) {
      if (!resolve(model, c.start, choice)) break;
      n++;
    }
    return n;
  }

  const conflictDecos = new WeakMap();
  let lensEmitter = null;

  function paintConflicts(model) {
    if (!model || model.isDisposed?.() || model.getLineCount() > 100000) return;
    const list = conflicts(model);
    const decos = [];
    const whole = (from, to, cls, ruler) => {
      if (to < from) return;
      decos.push({ range: new monaco.Range(from, 1, to, 1), options: { isWholeLine: true, className: cls, ...(ruler ? { overviewRuler: { color: ruler, position: monaco.editor.OverviewRulerLane.Full } } : {}) } });
    };
    for (const c of list) {
      whole(c.start, c.start, "cf-head cf-head-current", "rgba(74, 222, 128, 0.8)");
      whole(c.start + 1, (c.base || c.mid) - 1, "cf-current");
      if (c.base) { whole(c.base, c.base, "cf-head cf-head-base"); whole(c.base + 1, c.mid - 1, "cf-base"); }
      whole(c.mid, c.mid, "cf-sep");
      whole(c.mid + 1, c.end - 1, "cf-incoming");
      whole(c.end, c.end, "cf-head cf-head-incoming", "rgba(96, 165, 250, 0.8)");
    }
    const old = conflictDecos.get(model) || [];
    if (!old.length && !decos.length) return;
    conflictDecos.set(model, model.deltaDecorations(old, decos));
    lensEmitter?.fire();
  }

  function step(dir) {
    const ed = window.editor;
    const model = fileModel(ed);
    if (!model) return;
    const list = conflicts(model);
    if (!list.length) { toast("There are no merge conflicts in this file", "info", 3000); return; }
    const line = ed.getPosition().lineNumber;
    const next = dir > 0 ? list.find((c) => c.start > line) || list[0] : [...list].reverse().find((c) => c.start < line) || list[list.length - 1];
    ed.setPosition({ lineNumber: next.start, column: 1 });
    ed.revealLineInCenter(next.start);
    ed.focus();
  }

  const blame = { decos: new WeakMap(), timer: 0, seq: 0, cache: new Map(), noRepo: new Set() };

  function clearBlame(ed) {
    const old = blame.decos.get(ed);
    if (old?.ids.length && old.model && !old.model.isDisposed()) old.model.deltaDecorations(old.ids, []);
    blame.decos.delete(ed);
  }

  function paintBlame(ed, model, decos) {
    const old = blame.decos.get(ed);
    if (old && old.model !== model) clearBlame(ed);
    const prev = old && old.model === model ? old.ids : [];
    blame.decos.set(ed, { model, ids: ed.getModel() === model ? ed.deltaDecorations(prev, decos) : model.deltaDecorations(prev, decos) });
  }

  async function blameLine(path, model, line) {
    const dir = fsx().dirName(path);
    if (blame.noRepo.has(dir)) return null;
    const key = path + "\u0000" + model.getVersionId() + "\u0000" + line;
    if (blame.cache.has(key)) return blame.cache.get(key);
    const r = await git(dir, ["blame", "--porcelain", "--contents", "-", "-L", line + "," + line, "--", fsx().baseName(path)], model.getValue(), 20);
    if (r.code !== 0) {
      if (/not a git repository/i.test(r.stderr)) blame.noRepo.add(dir);
      return null;
    }
    const lines = r.stdout.split("\n");
    const sha = (lines[0] || "").split(" ")[0];
    const field = (name) => (lines.find((l) => l.startsWith(name + " ")) || "").slice(name.length + 1);
    const info = /^0+$/.test(sha)
      ? { sha, mine: true, author: "You", when: "", summary: "Not committed yet" }
      : { sha, mine: false, author: field("author"), email: field("author-mail").replace(/[<>]/g, ""), time: Number(field("author-time")), when: ago(Number(field("author-time"))), summary: field("summary") };
    if (blame.cache.size > 400) blame.cache.clear();
    blame.cache.set(key, info);
    return info;
  }

  function blameText(b) {
    return b.mine ? "You · not committed yet" : b.author + ", " + b.when + " · " + b.summary;
  }

  async function showBlame(ed) {
    const seq = ++blame.seq;
    const model = fileModel(ed);
    if (!model || cfg().gitBlame === false || model.getLineCount() > 50000 || ed.getContainerDomNode?.()?.closest?.(".monaco-diff-editor")) { clearBlame(ed); return; }
    const sel = ed.getSelection();
    if (sel && sel.startLineNumber !== sel.endLineNumber) { clearBlame(ed); return; }
    const line = ed.getPosition()?.lineNumber;
    if (!line) return;
    let b = null;
    try { b = await blameLine(model.uri.fsPath, model, line); } catch (_) { b = null; }
    if (seq !== blame.seq || ed.getModel() !== model || ed.getPosition()?.lineNumber !== line) return;
    if (!b) { paintBlame(ed, model, []); return; }
    const col = model.getLineMaxColumn(line);
    const hover = b.mine ? "This line has changes that are not committed yet" : "**" + b.summary.replace(/[*_`[\]]/g, "\\$&") + "**\n\n" + b.author + (b.email ? " <" + b.email + ">" : "") + " · " + new Date(b.time * 1000).toLocaleString() + " (" + b.when + ")\n\n`" + b.sha.slice(0, 10) + "`";
    paintBlame(ed, model, [{
      range: new monaco.Range(line, col, line, col),
      options: { after: { content: " " + blameText(b), inlineClassName: "blame-ghost" }, hoverMessage: { value: hover }, showIfCollapsed: true },
    }]);
    ed.__cooperBlame = b;
  }

  function scheduleBlame(ed, ms = 350) {
    clearTimeout(blame.timer);
    blame.timer = setTimeout(() => showBlame(ed), ms);
  }

  async function history(path) {
    path = path || fileModel(window.editor)?.uri.fsPath;
    if (!path) { toast("Open a file first", "info", 3000); return null; }
    const dir = fsx().dirName(path);
    const r = await git(dir, ["-c", "core.quotePath=false", "log", "--follow", "-n", "300", "--format=%x1e%H%x1f%an%x1f%at%x1f%s", "--name-only", "--", fsx().baseName(path)]);
    if (r.code !== 0) throw new Error(/not a git repository/i.test(r.stderr) ? "This file is not in a git repository" : r.stderr.trim() || "git log failed");
    return r.stdout.split("\x1e").filter((x) => x.trim()).map((chunk) => {
      const [head, ...rest] = chunk.split("\n");
      const [sha, author, at, subject] = head.split("\x1f");
      return { sha, author, time: Number(at), when: ago(Number(at)), subject, file: rest.map((x) => x.trim()).filter(Boolean)[0] || "" };
    });
  }

  async function showHistory(path) {
    path = path || fileModel(window.editor)?.uri.fsPath;
    let list;
    let gone = false;
    const away = (e) => { if (e.key === "Escape") gone = true; };
    window.addEventListener("keydown", away, true);
    try { list = await history(path); } catch (e) { toast(errText(e), "info", 5000); return null; } finally { window.removeEventListener("keydown", away, true); }
    if (!list || gone) return null;
    if (!list.length) { toast("This file has no commits yet", "info", 4000); return null; }
    const name = fsx().baseName(path);
    const hit = await window.ui.pick("History of " + name + " · pick a version to compare with your file", list.map((c) => ({ label: c.subject || "(no message)", detail: c.sha.slice(0, 7) + " · " + c.author + " · " + c.when + (c.file && fsx().baseName(c.file) !== name ? " · was " + c.file : ""), c })));
    if (!hit?.c) return null;
    await compareWith(path, hit.c);
    return hit.c;
  }

  async function compareWith(path, c) {
    const old = await git(fsx().dirName(path), ["show", c.sha + ":" + (c.file || "./" + fsx().baseName(path))]);
    if (old.code !== 0) { toast("Could not read " + fsx().baseName(path) + " at " + c.sha.slice(0, 7) + ": " + old.stderr.trim(), "err", 6000); return false; }
    await window.app.openFile(path);
    window.ui.diffAgainst?.(old.stdout, c.sha.slice(0, 7) + " " + (c.subject || "").slice(0, 60) + "  ⟷  Working tree");
    return true;
  }

  async function stashes() {
    const root = repoRoot();
    if (!root) return [];
    const r = await git(root, ["stash", "list", "--format=%gd%x1f%s%x1f%at"]);
    if (r.code !== 0) return [];
    return r.stdout.split("\n").filter(Boolean).map((l) => {
      const [ref, message, at] = l.split("\x1f");
      return { ref, message: message.replace(/^On [^:]+: /, "").replace(/^WIP on [^:]+: /, "WIP: "), when: ago(Number(at)) };
    });
  }

  function unsaved() {
    return (ex()?.openPaths?.() || []).filter((p) => ex()?.isDirty?.(p));
  }

  async function stashPush(message, untracked = true) {
    const root = repoRoot();
    if (!root) throw new Error("Open a folder that is a git repository");
    const dirty = unsaved();
    if (dirty.length) throw new Error("Save your files first: " + dirty.map((p) => fsx().baseName(p)).slice(0, 4).join(", "));
    const args = ["stash", "push"];
    if (untracked) args.push("--include-untracked");
    if (message) args.push("-m", message);
    const r = await git(root, args, null, 120);
    if (r.code !== 0) throw new Error(r.stderr.trim() || "git stash failed");
    if (/No local changes to save/i.test(r.stdout + r.stderr)) throw new Error("There are no changes to stash");
    changed();
    return r.stdout.trim();
  }

  async function stashDo(action, ref) {
    const root = repoRoot();
    if (!root) throw new Error("Open a folder that is a git repository");
    if (action !== "drop") {
      const dirty = unsaved();
      if (dirty.length) throw new Error("Save your files first: " + dirty.map((p) => fsx().baseName(p)).slice(0, 4).join(", "));
    }
    const r = await git(root, ["stash", action, ref || "stash@{0}"], null, 120);
    if (r.code !== 0) {
      changed();
      throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-3).join(" ") || "git stash " + action + " failed");
    }
    changed();
    return r.stdout.trim();
  }

  async function pickStash(verb) {
    const list = await stashes();
    if (!list.length) { toast("There are no stashes", "info", 3000); return null; }
    const hit = await window.ui.pick(verb + " which stash?", list.map((s) => ({ label: s.message || s.ref, detail: s.ref + " · " + s.when, s })));
    return hit?.s || null;
  }

  async function guarded(fn, done) {
    try {
      const out = await fn();
      if (out !== null && out !== undefined && done) toast(done, "info", 4000);
      return out;
    } catch (e) {
      toast(errText(e), "err", 7000);
      return null;
    }
  }

  function commands() {
    const C = window.app.commands;
    const hasModel = () => !!fileModel(window.editor);
    const inConflict = () => { const m = fileModel(window.editor); return !!m && conflicts(m).length > 0; };
    const all = (choice) => () => { const m = fileModel(window.editor); const n = m ? resolveAll(m, choice) : 0; if (n) toast("Resolved " + n + " conflict" + (n === 1 ? "" : "s"), "info", 3000); };
    C?.register?.({ id: "merge.next", cat: "Merge", title: "Go to the next conflict", when: hasModel, run: () => step(1) });
    C?.register?.({ id: "merge.prev", cat: "Merge", title: "Go to the previous conflict", when: hasModel, run: () => step(-1) });
    C?.register?.({ id: "merge.allCurrent", cat: "Merge", title: "Accept all current changes", when: inConflict, run: all("current") });
    C?.register?.({ id: "merge.allIncoming", cat: "Merge", title: "Accept all incoming changes", when: inConflict, run: all("incoming") });
    C?.register?.({ id: "merge.allBoth", cat: "Merge", title: "Accept both changes everywhere", when: inConflict, run: all("both") });
    C?.register?.({ id: "git.toggleBlame", cat: "Git", title: "Toggle line blame", run: () => window.app.updateConfig("gitBlame", cfg().gitBlame === false) });
    C?.register?.({ id: "git.fileHistory", cat: "Git", title: "Show the history of this file", when: hasModel, run: () => showHistory() });
    C?.register?.({ id: "git.stash", cat: "Git", title: "Stash changes…", run: async () => {
      const msg = await window.ui.prompt("Stash message (optional)", "", "Stash");
      if (msg === null || msg === undefined) return;
      await guarded(() => stashPush(String(msg).trim(), true), "Changes stashed");
    } });
    C?.register?.({ id: "git.stashApply", cat: "Git", title: "Apply a stash…", run: async () => { const s = await pickStash("Apply"); if (s) await guarded(() => stashDo("apply", s.ref), "Stash applied"); } });
    C?.register?.({ id: "git.stashPop", cat: "Git", title: "Pop a stash…", run: async () => { const s = await pickStash("Pop"); if (s) await guarded(() => stashDo("pop", s.ref), "Stash applied and removed"); } });
    C?.register?.({ id: "git.stashDrop", cat: "Git", title: "Drop a stash…", run: async () => {
      const s = await pickStash("Drop");
      if (!s || !(await window.ui.confirm("Delete the stash \"" + (s.message || s.ref) + "\"? Its changes are lost.", "Drop"))) return;
      await guarded(() => stashDo("drop", s.ref), "Stash dropped");
    } });
  }

  function lenses() {
    if (lensEmitter || !monaco.languages.registerCodeLensProvider) return;
    lensEmitter = new monaco.Emitter();
    monaco.editor.registerCommand("cooper.conflict", (_, uri, start, choice) => {
      const model = monaco.editor.getModel(monaco.Uri.parse(uri));
      if (model) resolve(model, start, choice);
    });
    monaco.languages.registerCodeLensProvider("*", {
      onDidChange: lensEmitter.event,
      provideCodeLenses(model) {
        const uri = model.uri.toString();
        const lenses = conflicts(model).flatMap((c) => [["current", "Accept current"], ["incoming", "Accept incoming"], ["both", "Accept both"]].map(([choice, title]) => ({
          range: new monaco.Range(c.start, 1, c.start, 1), command: { id: "cooper.conflict", title, arguments: [uri, c.start, choice] },
        })));
        return { lenses, dispose() {} };
      },
      resolveCodeLens: (_, lens) => lens,
    });
  }

  function hook(ed) {
    const paint = () => { const m = ed.getModel(); if (m) paintConflicts(m); };
    let t = 0;
    ed.onDidChangeModel(() => { paint(); scheduleBlame(ed, 150); });
    ed.onDidChangeModelContent(() => { clearTimeout(t); t = setTimeout(paint, 200); clearBlame(ed); scheduleBlame(ed, 900); });
    ed.onDidChangeCursorPosition(() => scheduleBlame(ed));
    paint();
    scheduleBlame(ed, 300);
  }

  function wire() {
    lenses();
    commands();
    window.app.onEditor?.(hook);
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "gitBlame") for (const ed of window.app.editors()) { if (e.detail.value === false) clearBlame(ed); else scheduleBlame(ed, 0); } });
    document.addEventListener("cooper:git-changed", () => { blame.cache.clear(); blame.noRepo.clear(); });
    document.addEventListener("cooper:folder-changed", () => { blame.cache.clear(); blame.noRepo.clear(); });
    document.addEventListener("cooper:disk-changed", () => { blame.cache.clear(); for (const ed of window.app.editors()) { const m = ed.getModel(); if (m) paintConflicts(m); } });
  }

  window.app.gitExtra = {
    conflicts, resolve, resolveAll, step, history, showHistory, compareWith, stashes, stashPush, stashDo,
    blameLine: (ed) => { const e = ed || window.editor; const m = fileModel(e); return m ? blameLine(m.uri.fsPath, m, e.getPosition().lineNumber) : null; },
    blameShown: (ed) => {
      const e = ed || window.editor;
      const m = e?.getModel();
      const held = blame.decos.get(e);
      const ids = held && held.model === m ? held.ids : [];
      const d = ids.map((id) => m?.getDecorationOptions?.(id)).find(Boolean);
      return d?.after?.content?.trim() || "";
    },
  };

  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
