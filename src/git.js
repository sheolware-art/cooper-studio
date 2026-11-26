(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;

  const MAX_ENTRIES = 4000;

  let state = new Map();
  let branch = "";
  let disabled = false;
  let busy = false;
  let pending = false;
  let timer = 0;

  async function run(args, cwd) {
    if (!TA()?.core?.invoke) return null;
    try {
      return await TA().core.invoke("git_run", { cwd, args, input: null, timeout: 30 });
    } catch (err) {
      return { code: -1, stdout: "", stderr: "command not found: " + err };
    }
  }

  function classify(code) {
    const x = code[0];
    const y = code[1];

    if (code === "??") return "new";
    if (x === "D" || y === "D") return "deleted";
    if (x === "R" || y === "R") return "renamed";
    if (x === "A") return "added";
    if (x !== " " && x !== "?") return "staged";
    return "modified";
  }

  function parse(text, root) {
    const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
    const map = new Map();
    let head = "";
    const lines = String(text).split(/\r?\n/);

    for (const line of lines) {
      if (!line.trim()) continue;

      if (line.startsWith("## ")) {
        head = line.slice(3).split("...")[0].replace(/^No commits yet on /, "").trim();
        continue;
      }
      if (map.size >= MAX_ENTRIES) break;

      const code = line.slice(0, 2);
      let rel = line.slice(3).trim();
      if (rel.includes(" -> ")) rel = rel.split(" -> ").pop();
      rel = rel.replace(/^"|"$/g, "");
      if (!rel) continue;

      const clean = rel.replace(/\/+$/, "");
      const native = sep === "\\" ? clean.replace(/\//g, "\\") : clean;
      map.set(root + sep + native, classify(code));
    }
    return { map, head };
  }

  const RANK = { deleted: 1, renamed: 2, staged: 3, added: 4, new: 5, modified: 6 };

  function folderMarks() {
    const root = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    const out = new Map();
    if (!root) return out;
    for (const [path, status] of state) {
      let dir = path.replace(/[\\/][^\\/]*$/, "");
      while (dir.length > root.length && dir.startsWith(root)) {
        const was = out.get(dir);
        if (!was || (RANK[status] || 0) > (RANK[was] || 0)) out.set(dir, status);
        const up = dir.replace(/[\\/][^\\/]*$/, "");
        if (up === dir) break;
        dir = up;
      }
    }
    return out;
  }

  function paint() {
    const rows = document.querySelectorAll("#file-tree .file-item[data-path]");
    const folders = folderMarks();
    for (const row of rows) {
      const status = state.get(row.dataset.path);
      if (status) row.dataset.git = status;
      else row.removeAttribute("data-git");
      const inside = row.dataset.kind === "dir" && !status ? folders.get(row.dataset.path) : null;
      if (inside) row.dataset.gitIn = inside;
      else row.removeAttribute("data-git-in");
    }

    const badge = document.getElementById("git-branch");
    if (badge) {
      badge.textContent = branch || "";
      badge.style.display = branch ? "" : "none";
      badge.title = branch ? branch + " · " + state.size + " changes" : "";
    }
  }

  async function refresh() {
    if (disabled) return;

    const root = ex()?.root?.();
    if (!root) { state = new Map(); branch = ""; paint(); return; }

    if (busy) { pending = true; return; }
    busy = true;

    try {
      const res = await run(["-c", "core.quotePath=false", "--no-optional-locks", "status", "--porcelain", "-b", "--untracked-files=all"], root);
      if (!res) return;
      if (ex()?.root?.() !== root) { pending = true; return; }

      const err = String(res.stderr || "");
      if (/not a git repository|command not found|is not recognized/i.test(err)) {
        disabled = true;
        state = new Map();
        branch = "";
        paint();
        return;
      }

      const parsed = parse(res.stdout || "", root.replace(/[\\/]+$/, ""));
      state = parsed.map;
      branch = parsed.head;
      paint();
      document.dispatchEvent(new CustomEvent("cooper:git-changed", { detail: { root, branch } }));
    } finally {
      busy = false;
      if (pending) { pending = false; refresh(); }
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(refresh, delay || 400);
  }

  window.app.refreshGit = () => { disabled = false; return refresh(); };
  window.app.scheduleGit = schedule;
  window.app.gitStatusOf = (path) => state.get(path) || null;
  window.app.gitBranch = () => branch;
  window.app.gitBuild = "git-v3";

  function hook() {
    const prevRefresh = window.app.refreshExplorer;
    if (typeof prevRefresh === "function" && !prevRefresh.gitWrapped) {
      const wrapped = async function () {
        const out = await prevRefresh.apply(this, arguments);
        disabled = false;
        schedule(120);
        return out;
      };
      wrapped.gitWrapped = true;
      window.app.refreshExplorer = wrapped;
    }

    const prevSave = window.app.saveFile;
    if (typeof prevSave === "function" && !prevSave.gitWrapped) {
      const wrapped = async function () {
        const out = await prevSave.apply(this, arguments);
        schedule(300);
        return out;
      };
      wrapped.gitWrapped = true;
      window.app.saveFile = wrapped;
    }

    const prevOpen = window.app.openFolder;
    if (typeof prevOpen === "function" && !prevOpen.gitWrapped) {
      const wrapped = async function () {
        const out = await prevOpen.apply(this, arguments);
        disabled = false;
        schedule(200);
        return out;
      };
      wrapped.gitWrapped = true;
      window.app.openFolder = wrapped;
    }

    const tree = document.getElementById("file-tree");
    if (tree && window.MutationObserver && !hook.observing) {
      hook.observing = true;
      let paintTimer = 0;
      new MutationObserver(() => {
        clearTimeout(paintTimer);
        paintTimer = setTimeout(paint, 60);
      }).observe(tree, { childList: true, subtree: true });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    hook();
    schedule(900);
  });
})();
