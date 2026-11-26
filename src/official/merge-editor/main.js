const M = cooper.monaco;
const gx = () => cooper.app.gitExtra;
const ex = () => cooper.app.explorer;
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
let view = null;

cooper.style(`
.me-view { position: absolute; inset: 0; z-index: 30; display: flex; flex-direction: column; background: var(--bg-1, #16161a); color: var(--text, #ddd); font-size: 12px; }
.me-head { display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-bottom: 1px solid var(--border, #333); background: var(--bg-chrome, #111); flex-wrap: wrap; }
.me-title { font-weight: 600; margin-right: auto; }
.me-count { color: var(--text-muted, #888); margin: 0 4px; }
.me-top { flex: 0 0 42%; display: flex; min-height: 0; border-bottom: 1px solid var(--border, #333); }
.me-pane { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.me-pane + .me-pane { border-left: 1px solid var(--border, #333); }
.me-label { padding: 4px 10px; font-size: 11px; color: var(--text-muted, #888); background: var(--bg-chrome, #111); display: flex; gap: 8px; align-items: center; }
.me-label b { color: var(--text, #ddd); font-weight: 600; }
.me-ed { flex: 1; min-height: 0; }
.me-result { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.me-ours-line { background: rgba(64, 160, 255, 0.13); }
.me-theirs-line { background: rgba(80, 200, 120, 0.13); }
.me-ours-bar { border-left: 3px solid rgba(64, 160, 255, 0.9); margin-left: 3px; }
.me-theirs-bar { border-left: 3px solid rgba(80, 200, 120, 0.9); margin-left: 3px; }
.me-done { padding: 8px 10px; color: #81c784; }
`);

const status = cooper.statusItem({ text: "", tooltip: "Open the merge editor", onClick: () => open() });
status.style.display = "none";

function sides(model) {
  const lines = model.getLinesContent();
  const ours = [], theirs = [], blocks = [];
  let mode = 0, block = null;
  lines.forEach((line, i) => {
    if (line.startsWith("<<<<<<<")) { mode = 1; block = { result: i + 1, ours: [ours.length + 1, ours.length], theirs: [theirs.length + 1, theirs.length], current: line.slice(7).trim() }; return; }
    if (mode && line.startsWith("|||||||")) { mode = 2; return; }
    if (mode && /^=======\s*$/.test(line)) { mode = 3; return; }
    if (mode && line.startsWith(">>>>>>>")) { block.incoming = line.slice(7).trim(); block.ours[1] = ours.length; block.theirs[1] = theirs.length; blocks.push(block); mode = 0; block = null; return; }
    if (mode === 1) ours.push(line);
    else if (mode === 3) theirs.push(line);
    else if (mode === 0) { ours.push(line); theirs.push(line); }
  });
  return { ours: ours.join(model.getEOL()), theirs: theirs.join(model.getEOL()), blocks };
}

function deco(from, to, kind) {
  if (to < from) return { range: new M.Range(from, 1, from, 1), options: { isWholeLine: true, linesDecorationsClassName: "me-" + kind + "-bar" } };
  return { range: new M.Range(from, 1, to, 1), options: { isWholeLine: true, className: "me-" + kind + "-line", linesDecorationsClassName: "me-" + kind + "-bar", overviewRuler: { color: kind === "ours" ? "rgba(64,160,255,.7)" : "rgba(80,200,120,.7)", position: 4 } } };
}

function sync() {
  if (!view) return;
  const s = sides(view.model);
  view.blocks = s.blocks;
  if (view.ours.getValue() !== s.ours) view.ours.setValue(s.ours);
  if (view.theirs.getValue() !== s.theirs) view.theirs.setValue(s.theirs);
  view.oursDecos = view.left.deltaDecorations(view.oursDecos || [], s.blocks.map((b) => deco(b.ours[0], b.ours[1], "ours")));
  view.theirsDecos = view.right.deltaDecorations(view.theirsDecos || [], s.blocks.map((b) => deco(b.theirs[0], b.theirs[1], "theirs")));
  const n = s.blocks.length;
  if (s.blocks[0]) {
    view.node.querySelector(".me-ours-name").textContent = s.blocks[0].current || "current";
    view.node.querySelector(".me-theirs-name").textContent = s.blocks[0].incoming || "incoming";
  }
  const at = current();
  view.node.querySelector(".me-count").textContent = n ? "Conflict " + (at >= 0 ? at + 1 : "–") + " of " + n : "No conflicts left";
  view.node.querySelectorAll(".me-pick").forEach((b) => { b.disabled = !n; });
  view.node.querySelector(".me-complete").disabled = !!n;
  view.node.querySelector(".me-complete").classList.toggle("is-primary", !n);
}

function current() {
  if (!view?.blocks?.length) return -1;
  const line = view.result.getPosition()?.lineNumber || 1;
  const list = gx().conflicts(view.model);
  const i = list.findIndex((c) => line >= c.start && line <= c.end);
  return i;
}

function go(i) {
  const list = gx().conflicts(view.model);
  if (!list.length) return;
  const k = ((i % list.length) + list.length) % list.length;
  const c = list[k];
  view.result.setPosition({ lineNumber: c.start + 1, column: 1 });
  view.result.revealLineInCenter(c.start);
  const b = view.blocks[k];
  if (b) { view.left.revealLineInCenter(b.ours[0]); view.right.revealLineInCenter(b.theirs[0]); }
  view.result.focus();
  sync();
}

function accept(choice) {
  const list = gx().conflicts(view.model);
  if (!list.length) return;
  let i = current();
  if (i < 0) i = 0;
  gx().resolve(view.model, list[i].start, choice);
  sync();
  if (gx().conflicts(view.model).length) go(i);
}

function acceptAll(choice) {
  gx().resolveAll(view.model, choice);
  sync();
}

async function complete() {
  const path = view.path;
  if (gx().conflicts(view.model).length) return;
  await ex().activate?.(path);
  await cooper.app.saveFile();
  try {
    const rootDir = ex().root();
    const rel = path.startsWith(rootDir) ? path.slice(rootDir.length).replace(/^[\\/]+/, "") : path;
    const r = await cooper.invoke("git_run", { cwd: rootDir, args: ["add", "--", rel], input: null, timeout: 30 });
    if (r.code !== 0) throw new Error(r.stderr || "git add failed");
    cooper.toast(path.split(/[\\/]/).pop() + " is merged and staged", "info", 4000);
  } catch (e) {
    cooper.toast("Saved, but could not stage it: " + (e.message || e), "warn", 7000);
  }
  await cooper.app.scm?.refresh?.();
  close();
}

function close() {
  if (!view) return;
  view.sub?.dispose();
  view.cursor?.dispose();
  view.left.dispose();
  view.right.dispose();
  view.result.dispose();
  view.ours.dispose();
  view.theirs.dispose();
  view.node.remove();
  view = null;
  paintStatus();
}

function open() {
  const ed = cooper.editor();
  const model = ed?.getModel?.();
  const path = ex()?.active?.();
  if (!model || !path || model.uri.scheme !== "file") { cooper.toast("Open a file with merge conflicts first", "info"); return; }
  if (!gx().conflicts(model).length) { cooper.toast("There are no merge conflicts in this file", "info", 3000); return; }
  close();
  const host = document.getElementById("editor-groups")?.parentElement || document.body;
  const node = el("div", "me-view");
  const head = el("div", "me-head");
  const btn = (label, run, cls = "") => { const b = el("button", "gh-btn " + cls, label); b.type = "button"; b.addEventListener("click", run); return b; };
  head.append(
    el("span", "me-title", "Merge · " + path.split(/[\\/]/).pop()),
    btn("◀", () => go(current() - 1)), el("span", "me-count"), btn("▶", () => go(current() + 1)),
    btn("Accept current", () => accept("current"), "me-pick"), btn("Accept incoming", () => accept("incoming"), "me-pick"), btn("Accept both", () => accept("both"), "me-pick"),
    btn("All current", () => acceptAll("current"), "me-pick"), btn("All incoming", () => acceptAll("incoming"), "me-pick"),
    btn("Complete merge", complete, "me-complete"), btn("Close", close),
  );
  const top = el("div", "me-top");
  const pane = (cls, title) => {
    const p = el("div", "me-pane");
    const lab = el("div", "me-label");
    lab.append(el("span", null, title), el("b", cls));
    const host = el("div", "me-ed");
    p.append(lab, host);
    top.append(p);
    return host;
  };
  const leftHost = pane("me-ours-name", "Current (yours):");
  const rightHost = pane("me-theirs-name", "Incoming:");
  const res = el("div", "me-result");
  const lab = el("div", "me-label");
  lab.append(el("span", null, "Result · edit it freely, it is the file itself"));
  const resHost = el("div", "me-ed");
  res.append(lab, resHost);
  node.append(head, top, res);
  host.append(node);
  const lang = model.getLanguageId();
  const opts = { readOnly: true, automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false, fontSize: cooper.app.config?.fontSize };
  const s = sides(model);
  const ours = M.editor.createModel(s.ours, lang);
  const theirs = M.editor.createModel(s.theirs, lang);
  view = {
    node, path, model, ours, theirs,
    left: M.editor.create(leftHost, { ...opts, model: ours }),
    right: M.editor.create(rightHost, { ...opts, model: theirs }),
    result: M.editor.create(resHost, { ...opts, readOnly: false, model, minimap: { enabled: false } }),
  };
  view.sub = model.onDidChangeContent(() => { clearTimeout(view.t); view.t = setTimeout(sync, 120); });
  view.cursor = view.result.onDidChangeCursorPosition(() => sync());
  node.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.target.closest(".suggest-widget")) close(); });
  sync();
  go(0);
  paintStatus();
}

function paintStatus() {
  const m = cooper.editor()?.getModel?.();
  const n = m && m.uri.scheme === "file" ? gx()?.conflicts(m).length || 0 : 0;
  status.style.display = n && !view ? "" : "none";
  status.textContent = "⚠ " + n + " conflict" + (n === 1 ? "" : "s") + " · Merge editor";
}

cooper.command({ id: "open", title: "Merge: Open the merge editor", run: open });
const ed = cooper.editor();
const subs = [ed?.onDidChangeModel(paintStatus), ed?.onDidChangeModelContent(() => { clearTimeout(subs.t); subs.t = setTimeout(paintStatus, 300); })];
paintStatus();

cooper.app.mergeEditor = { open, close, accept, acceptAll, complete, isOpen: () => !!view, sides };

return () => {
  subs.forEach((s) => s?.dispose?.());
  close();
  delete cooper.app.mergeEditor;
};
