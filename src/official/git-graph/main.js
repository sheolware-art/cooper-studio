const ROW = 26;
const LANE = 14;
const COLORS = ["#4fc3f7", "#f06292", "#aed581", "#ffb74d", "#ba68c8", "#4db6ac", "#e57373", "#90a4ae", "#fff176", "#7986cb"];
const LIMIT = 600;
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const ex = () => cooper.app.explorer;
let view = null;

cooper.style(`
.gg-view { position: absolute; inset: 0; z-index: 30; display: flex; flex-direction: column; background: var(--bg-1, #16161a); color: var(--text, #ddd); font-size: 12px; }
.gg-head { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--border, #333); background: var(--bg-chrome, #111); }
.gg-title { font-weight: 600; flex: 1; }
.gg-head input { width: 220px; }
.gg-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.gg-list { flex: 1; min-height: 0; overflow: auto; }
.gg-row { display: flex; align-items: center; height: ${ROW}px; padding-right: 10px; cursor: pointer; white-space: nowrap; }
.gg-row:hover { background: rgba(255, 255, 255, 0.04); }
.gg-row.is-on { background: rgba(var(--accent-rgb, 80, 180, 220), 0.16); }
.gg-row svg { flex: 0 0 auto; }
.gg-msg { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gg-ref { display: inline-block; margin-right: 5px; padding: 0 6px; border-radius: 9px; font-size: 10.5px; line-height: 16px; border: 1px solid currentColor; }
.gg-ref.is-head { background: rgba(var(--accent-rgb, 80, 180, 220), 0.25); }
.gg-ref.is-tag { color: #ffd54f; }
.gg-ref.is-remote { opacity: 0.75; }
.gg-meta { margin-left: 12px; color: var(--text-muted, #888); font-size: 11px; flex: 0 0 auto; }
.gg-hash { font-family: var(--font-mono, monospace); color: var(--text-muted, #888); margin-left: 10px; font-size: 11px; }
.gg-detail { flex: 0 0 45%; min-height: 120px; display: flex; border-top: 1px solid var(--border, #333); }
.gg-detail[hidden] { display: none; }
.gg-info { flex: 0 0 300px; overflow: auto; padding: 10px; border-right: 1px solid var(--border, #333); }
.gg-info h4 { margin: 0 0 6px; font-size: 13px; white-space: pre-wrap; }
.gg-info .gg-who { color: var(--text-muted, #888); margin-bottom: 10px; }
.gg-file { display: flex; gap: 8px; padding: 3px 6px; border-radius: 4px; cursor: pointer; }
.gg-file:hover, .gg-file.is-on { background: rgba(255, 255, 255, 0.06); }
.gg-st { width: 12px; font-weight: 700; }
.gg-st.A { color: #81c784; } .gg-st.D { color: #e57373; } .gg-st.M { color: #ffb74d; } .gg-st.R { color: #64b5f6; }
.gg-diff { flex: 1; min-width: 0; }
.gg-empty { padding: 20px; color: var(--text-muted, #888); }
`);

async function git(args, timeout = 60) {
  const cwd = ex()?.root?.();
  if (!cwd) throw new Error("Open a folder first");
  const r = await cooper.invoke("git_run", { cwd, args, input: null, timeout });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "git failed").trim().split("\n").slice(-2).join(" "));
  return r.stdout;
}

async function commits(all) {
  const out = await git(["log", all ? "--all" : "HEAD", "--date-order", "-n", String(LIMIT), "--format=%H%x1f%P%x1f%an%x1f%at%x1f%s%x1f%D%x1e"]);
  return out.split("\x1e").map((s) => s.replace(/^\n/, "")).filter(Boolean).map((s) => {
    const [hash, parents, author, at, subject, refs] = s.split("\x1f");
    return { hash, parents: parents ? parents.split(" ") : [], author, at: Number(at) * 1000, subject, refs: refs ? refs.split(", ").filter(Boolean) : [] };
  });
}

function layout(list) {
  const lanes = [];
  for (const c of list) {
    const before = lanes.slice();
    let col = lanes.indexOf(c.hash);
    if (col < 0) { col = lanes.indexOf(null); if (col < 0) col = lanes.length; lanes[col] = c.hash; }
    for (let i = 0; i < lanes.length; i++) if (i !== col && lanes[i] === c.hash) lanes[i] = null;
    lanes[col] = c.parents[0] || null;
    for (const p of c.parents.slice(1)) {
      if (lanes.includes(p)) continue;
      let free = lanes.indexOf(null);
      if (free < 0) free = lanes.length;
      lanes[free] = p;
    }
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    c.col = col;
    c.before = before;
    c.after = lanes.slice();
  }
  return Math.max(1, ...list.map((c) => Math.max(c.before.length, c.after.length, c.col + 1)));
}

function graph(c, width) {
  const x = (i) => 8 + i * LANE;
  const mid = ROW / 2;
  const parts = [];
  const line = (x1, y1, x2, y2, color) => parts.push(`<path d="M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}" stroke="${color}" stroke-width="1.6" fill="none"/>`);
  c.before.forEach((h, i) => {
    if (!h) return;
    if (h === c.hash) line(x(i), 0, x(c.col), mid, COLORS[i % COLORS.length]);
    else {
      const j = c.after.indexOf(h);
      if (j >= 0) line(x(i), 0, x(j), ROW, COLORS[j % COLORS.length]);
    }
  });
  for (const p of c.parents) {
    const j = c.after.indexOf(p);
    if (j >= 0) line(x(c.col), mid, x(j), ROW, COLORS[j % COLORS.length]);
  }
  const color = COLORS[c.col % COLORS.length];
  parts.push(`<circle cx="${x(c.col)}" cy="${mid}" r="${c.parents.length > 1 ? 3.2 : 4}" fill="${c.parents.length > 1 ? "var(--bg-1, #16161a)" : color}" stroke="${color}" stroke-width="1.8"/>`);
  return `<svg width="${width}" height="${ROW}" viewBox="0 0 ${width} ${ROW}">${parts.join("")}</svg>`;
}

function ago(ms) {
  const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
  const units = [[31536000, "year"], [2592000, "month"], [604800, "week"], [86400, "day"], [3600, "hour"], [60, "minute"]];
  for (const [n, w] of units) if (s >= n) { const k = Math.floor(s / n); return k + " " + w + (k > 1 ? "s" : "") + " ago"; }
  return "just now";
}

function refBadge(r) {
  const head = r.startsWith("HEAD -> ");
  const name = head ? r.slice(8) : r;
  const tag = name.startsWith("tag: ");
  const b = el("span", "gg-ref" + (head || name === "HEAD" ? " is-head" : "") + (tag ? " is-tag" : "") + (/\//.test(name) && !tag ? " is-remote" : ""), tag ? name.slice(5) : name);
  return b;
}

function close() {
  if (!view) return;
  view.diff?.dispose();
  view.models?.forEach((m) => m.dispose());
  view.node.remove();
  view = null;
}

async function showFile(c, f, row) {
  view.node.querySelectorAll(".gg-file.is-on").forEach((n) => n.classList.remove("is-on"));
  row.classList.add("is-on");
  const parent = c.parents[0];
  const read = async (rev, p) => { try { return await git(["show", rev + ":" + p]); } catch (_) { return ""; } };
  const [before, after] = await Promise.all([
    parent && f.status !== "A" ? read(parent, f.old || f.path) : "",
    f.status !== "D" ? read(c.hash, f.path) : "",
  ]);
  const lang = cooper.monaco.languages.getLanguages().find((l) => (l.extensions || []).some((e) => f.path.toLowerCase().endsWith(e)))?.id || "plaintext";
  view.models?.forEach((m) => m.dispose());
  view.models = [cooper.monaco.editor.createModel(before, lang), cooper.monaco.editor.createModel(after, lang)];
  if (!view.diff) {
    view.diff = cooper.monaco.editor.createDiffEditor(view.node.querySelector(".gg-diff"), { readOnly: true, automaticLayout: true, renderSideBySide: true, minimap: { enabled: false }, scrollBeyondLastLine: false });
  }
  view.diff.setModel({ original: view.models[0], modified: view.models[1] });
}

async function select(c, row) {
  view.node.querySelectorAll(".gg-row.is-on").forEach((n) => n.classList.remove("is-on"));
  row.classList.add("is-on");
  view.current = c;
  const detail = view.node.querySelector(".gg-detail");
  detail.hidden = false;
  const info = detail.querySelector(".gg-info");
  info.replaceChildren(el("div", "gg-empty", "Loading…"));
  try {
    const [body, files] = await Promise.all([
      git(["show", "-s", "--format=%B%x1f%an <%ae>%x1f%ad", c.hash]),
      git(["diff-tree", "--no-commit-id", "-r", "-M", "--name-status", ...(c.parents.length ? [] : ["--root"]), ...(c.parents.length > 1 ? ["-m", "--first-parent"] : []), c.hash]),
    ]);
    if (view?.current !== c) return;
    const [message, who, when] = body.split("\x1f");
    info.replaceChildren(el("h4", null, message.trim()), el("div", "gg-who", who + " · " + (when || "").trim() + " · " + c.hash.slice(0, 10)));
    const list = files.split("\n").filter(Boolean).map((l) => {
      const p = l.split("\t");
      const status = p[0][0];
      return status === "R" ? { status, old: p[1], path: p[2] } : { status, path: p[1] };
    });
    if (!list.length) info.append(el("div", "gg-empty", "No file changes"));
    let first = null;
    for (const f of list) {
      const r = el("div", "gg-file");
      r.append(el("span", "gg-st " + f.status, f.status), el("span", null, f.old ? f.old + " → " + f.path : f.path));
      r.addEventListener("click", () => showFile(c, f, r));
      info.append(r);
      first = first || [f, r];
    }
    if (first) showFile(c, ...first);
  } catch (e) {
    info.replaceChildren(el("div", "gg-empty", String(e.message || e)));
  }
}

async function act(label, args, after) {
  try {
    await git(args, 120);
    cooper.toast(label, "info", 3000);
  } catch (e) {
    cooper.toast(String(e.message || e), "err", 8000);
  }
  await cooper.app.scm?.refresh?.();
  cooper.app.refreshExplorer?.();
  if (after !== false) render();
}

function menu(c, e) {
  e.preventDefault();
  const short = c.hash.slice(0, 8);
  const branches = c.refs.map((r) => r.replace(/^HEAD -> /, "")).filter((r) => r && r !== "HEAD" && !r.startsWith("tag: ") && !r.includes("/"));
  cooper.ui.menuAt(e.clientX, e.clientY, [
    ...branches.map((b) => ({ label: "Check out " + b, icon: "branch", run: () => act("Switched to " + b, ["checkout", b]) })),
    { label: "Check out this commit", icon: "branch", run: async () => { if (await cooper.ui.confirm("Check out " + short + "? You will not be on a branch until you switch back.", "Check out")) act("Checked out " + short, ["checkout", c.hash]); } },
    { label: "Create branch here…", icon: "plus", run: async () => { const name = await cooper.ui.prompt("New branch at " + short, "", "Create and switch"); if (name) act("Created " + name, ["checkout", "-b", name.trim(), c.hash]); } },
    null,
    { label: "Cherry-pick", icon: "copy", run: async () => { if (await cooper.ui.confirm("Apply the changes of " + short + " (" + c.subject + ") on top of your branch?", "Cherry-pick")) act("Cherry-picked " + short, ["cherry-pick", ...(c.parents.length > 1 ? ["-m", "1"] : []), c.hash]); } },
    { label: "Revert", icon: "undo", run: async () => { if (await cooper.ui.confirm("Make a new commit that undoes " + short + " (" + c.subject + ")?", "Revert")) act("Reverted " + short, ["revert", "--no-edit", ...(c.parents.length > 1 ? ["-m", "1"] : []), c.hash]); } },
    null,
    { label: "Copy hash", icon: "copy", run: () => navigator.clipboard.writeText(c.hash) },
    { label: "Copy message", icon: "copy", run: () => navigator.clipboard.writeText(c.subject) },
  ], { title: short + " · " + c.subject.slice(0, 50) });
}

async function render() {
  if (!view) return;
  const list = view.node.querySelector(".gg-list");
  const filter = view.node.querySelector("input").value.trim().toLowerCase();
  let data;
  try { data = await commits(view.all); } catch (e) { list.replaceChildren(el("div", "gg-empty", /not a git repository/i.test(String(e.message)) ? "This folder is not a git repository" : String(e.message || e))); return; }
  if (!view) return;
  const lanes = layout(data);
  const width = 16 + lanes * LANE;
  list.replaceChildren();
  if (!data.length) { list.append(el("div", "gg-empty", "No commits yet")); return; }
  const frag = document.createDocumentFragment();
  for (const c of data) {
    if (filter && !(c.subject + " " + c.author + " " + c.hash + " " + c.refs.join(" ")).toLowerCase().includes(filter)) continue;
    const row = el("div", "gg-row");
    row.dataset.hash = c.hash;
    row.insertAdjacentHTML("afterbegin", graph(c, width));
    const msg = el("span", "gg-msg");
    c.refs.forEach((r) => msg.append(refBadge(r)));
    msg.append(document.createTextNode(c.subject));
    row.append(msg, el("span", "gg-meta", c.author + " · " + ago(c.at)), el("span", "gg-hash", c.hash.slice(0, 7)));
    row.title = c.subject;
    row.addEventListener("click", () => select(c, row));
    row.addEventListener("contextmenu", (e) => menu(c, e));
    frag.append(row);
  }
  list.append(frag);
  if (data.length >= LIMIT) list.append(el("div", "gg-empty", "Showing the newest " + LIMIT + " commits"));
}

function open() {
  if (!ex()?.root?.()) { cooper.toast("Open a folder first", "warn"); return; }
  if (view) { render(); return; }
  const host = document.getElementById("editor-groups")?.parentElement || document.body;
  const node = el("div", "gg-view");
  const head = el("div", "gg-head");
  const title = el("span", "gg-title", "Git graph · " + ex().root().split(/[\\/]/).pop());
  const search = el("input", "themed-input");
  search.placeholder = "Filter commits (message, author, hash)…";
  const all = el("label", null);
  const box = el("input");
  box.type = "checkbox";
  box.checked = true;
  all.append(box, document.createTextNode(" All branches"));
  const refresh = el("button", "gh-btn", "Refresh");
  const shut = el("button", "gh-btn", "Close");
  head.append(title, search, all, refresh, shut);
  const body = el("div", "gg-body");
  const list = el("div", "gg-list");
  const detail = el("div", "gg-detail");
  detail.hidden = true;
  detail.append(el("div", "gg-info"), el("div", "gg-diff"));
  body.append(list, detail);
  node.append(head, body);
  host.append(node);
  view = { node, all: true, models: [] };
  let t = 0;
  search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(render, 200); });
  box.addEventListener("change", () => { view.all = box.checked; render(); });
  refresh.addEventListener("click", render);
  shut.addEventListener("click", close);
  node.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.target.closest(".monaco-editor")) close(); });
  render();
}

cooper.command({ id: "show", title: "Git: Show graph", keys: "Ctrl+Alt+G", run: open });
cooper.on("cooper:folder-changed", close);

const addButton = () => {
  const row = document.querySelector("#panel-git .scm-act")?.parentElement;
  if (!row || row.querySelector(".gg-open")) return;
  const b = el("button", "icon-btn scm-act gg-open");
  b.type = "button";
  b.title = "Git graph (Ctrl+Alt+G)";
  b.innerHTML = cooper.app.Icons?.svg?.("git", 14) || window.Icons?.svg?.("git", 14) || "G";
  b.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  row.prepend(b);
};
const panel = document.getElementById("panel-git");
const watch = panel ? new MutationObserver(addButton) : null;
watch?.observe(panel, { childList: true, subtree: true });
addButton();

cooper.app.gitGraph = { open, close, render, isOpen: () => !!view };

return () => {
  watch?.disconnect();
  document.querySelectorAll(".gg-open").forEach((b) => b.remove());
  close();
  delete cooper.app.gitGraph;
};
