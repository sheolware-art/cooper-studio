(function () {
  "use strict";

  // Background tasks that work in their own copy of the project: a git worktree in Cooper's data folder.
  // The copy starts from the project as it is now (uncommitted changes and new files included), so the
  // task cannot disturb the user's files. When it ends, its changes are shown, and Apply brings them
  // into the project as a patch (and into the block-by-block review), or Discard throws the copy away.

  window.app = window.app || {};

  const fsx = () => window.app.fsx;
  const TA = () => window.__TAURI__;
  const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const NO_HOOKS = ["-c", "core.hooksPath=.cooper-no-hooks"];
  const AUTHOR = ["-c", "user.name=Cooper", "-c", "user.email=cooper@localhost", "-c", "commit.gpgsign=false"];
  const MAX_UNTRACKED = 5000;
  const STALE_MS = 24 * 3600 * 1000;

  // Tools a task may use in its copy. The others work on the open editor or the open project, not on the copy.
  const TOOLS = new Set(["list_files", "read_file", "write_file", "edit_file", "rename_file", "delete_file", "search", "run_command", "git", "read_web_page"]);
  const EDITS = new Set(["write_file", "edit_file", "rename_file", "delete_file"]);

  async function git(cwd, args, timeout = 120) {
    const r = await TA().core.invoke("git_run", { cwd, args, input: null, timeout });
    return { code: r.code, out: String(r.stdout || ""), err: String(r.stderr || "") };
  }

  async function baseDir() {
    const dir = await TA().path.appDataDir();
    return fsx().joinPath(dir, "worktrees");
  }

  async function check(root) {
    if (!root) return { ok: false, reason: "No folder is open" };
    let top;
    try { top = await git(root, ["rev-parse", "--show-toplevel"]); } catch (err) { return { ok: false, reason: String(err?.message || err) }; }
    if (top.code !== 0) return { ok: false, reason: "The project is not a git repository, so the task cannot get its own copy" };
    const head = await git(root, ["rev-parse", "--verify", "-q", "HEAD"]);
    if (head.code !== 0) return { ok: false, reason: "The git repository has no commits yet, so the task cannot get its own copy" };
    const prefix = (await git(root, ["rev-parse", "--show-prefix"])).out.trim();
    return { ok: true, top: top.out.trim(), prefix };
  }

  async function create(root, id) {
    const c = await check(root);
    if (!c.ok) throw new Error(c.reason);
    const dir = await baseDir();
    await fsx().mkdir(dir).catch(() => {});
    const name = (norm(c.top).split("/").pop() || "project").replace(/[^\w.-]+/g, "-") + "-" + id;
    const path = fsx().joinPath(dir, name);
    const add = await git(c.top, [...NO_HOOKS, "worktree", "add", "--detach", path, "HEAD"], 300);
    if (add.code !== 0) throw new Error("Could not make a copy of the project: " + (add.err || add.out).trim());
    const sub = c.prefix.replace(/\/+$/, "");
    const wt = { id, path, top: c.top, root, prefix: c.prefix, wroot: sub ? fsx().joinPath(path, sub) : path, start: null, patch: fsx().joinPath(dir, name + ".patch") };
    try {
      const d = await git(c.top, ["diff", "HEAD", "--binary", "--output=" + wt.patch]);
      if (d.code === 0 && (await fsx().sizeOf(wt.patch)) > 0) {
        const a = await git(path, ["apply", "--binary", "--whitespace=nowarn", wt.patch]);
        if (a.code !== 0) throw new Error("Could not bring your uncommitted changes into the copy: " + (a.err || a.out).trim());
      }
      const u = await git(c.top, ["ls-files", "--others", "--exclude-standard", "-z"]);
      for (const f of u.out.split("\0").filter(Boolean).slice(0, MAX_UNTRACKED)) {
        const to = fsx().joinPath(path, f);
        try {
          await fsx().mkdir(fsx().dirName(to));
          await fsx().copyFile(fsx().joinPath(c.top, f), to);
        } catch (_) {}
      }
      await git(path, ["add", "-A"]);
      const ci = await git(path, [...NO_HOOKS, ...AUTHOR, "commit", "-q", "--no-verify", "--allow-empty", "-m", "Cooper: starting point"]);
      if (ci.code !== 0) throw new Error("Could not prepare the copy: " + (ci.err || ci.out).trim());
      wt.start = (await git(path, ["rev-parse", "HEAD"])).out.trim();
    } catch (err) {
      await remove(wt).catch(() => {});
      throw err;
    }
    return wt;
  }

  const under = (p, dir) => { const a = norm(p), b = norm(dir); return a === b || a.startsWith(b + "/"); };

  function toCopy(wt, p) {
    const raw = String(p ?? "").trim();
    if (!raw || raw === ".") return wt.wroot;
    if (raw.startsWith("~")) return raw;
    if (!/^([a-zA-Z]:[\\/]|[\\/])/.test(raw)) return fsx().joinPath(wt.wroot, raw);
    if (under(raw, wt.path)) return raw;
    if (under(raw, wt.root)) return norm(wt.wroot) + norm(raw).slice(norm(wt.root).length);
    if (under(raw, wt.top)) return norm(wt.path) + norm(raw).slice(norm(wt.top).length);
    return raw;
  }

  // Paths the assistant gives (relative, or inside the user's project) point into the copy instead.
  function mapInput(wt, name, input) {
    const out = { ...(input || {}) };
    for (const k of ["path", "to", "from", "cwd"]) if (k in out && out[k] != null) out[k] = toCopy(wt, out[k]);
    if ((name === "search" || name === "list_files") && !out.path) out.path = wt.wroot;
    if (name === "run_command" && !out.cwd) out.cwd = wt.wroot;
    if (EDITS.has(name)) {
      for (const k of ["path", "to", "from"]) {
        if (out[k] != null && !under(out[k], wt.path)) throw new Error("This task works in its own copy of the project, so it can only change files inside the copy. Use paths relative to the project.");
      }
    }
    return out;
  }

  function mapOutput(wt, text) {
    if (typeof text !== "string") return text;
    let t = text;
    for (const w of new Set([wt.wroot, norm(wt.wroot), String(wt.wroot).replace(/\//g, "\\")])) {
      t = t.split(w + "/").join("").split(w + "\\").join("").split(w).join(".");
    }
    return t;
  }

  // The project path a file in the copy stands for, so project rules still match it.
  function projectPath(wt, path) {
    if (!under(path, wt.wroot)) return null;
    const rest = norm(path).slice(norm(wt.wroot).length).replace(/^\//, "");
    return rest ? fsx().joinPath(wt.root, rest) : wt.root;
  }

  function mainPath(wt, topRel) {
    const p = String(topRel);
    if (wt.prefix && p.startsWith(wt.prefix)) return fsx().joinPath(wt.root, p.slice(wt.prefix.length));
    if (!wt.prefix) return fsx().joinPath(wt.root, p);
    return fsx().joinPath(wt.top, p);
  }

  async function changes(wt) {
    await git(wt.path, ["add", "-A"]);
    const num = await git(wt.path, ["diff", "--cached", "--no-renames", "--numstat", "-z", wt.start]);
    const st = await git(wt.path, ["diff", "--cached", "--no-renames", "--name-status", "-z", wt.start]);
    const status = new Map();
    const parts = st.out.split("\0").filter((x) => x !== "");
    for (let i = 0; i + 1 < parts.length; i += 2) status.set(parts[i + 1], parts[i][0]);
    const files = [];
    for (const rec of num.out.split("\0").filter(Boolean)) {
      const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(rec);
      if (!m) continue;
      files.push({ path: m[3], status: status.get(m[3]) || "M", added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]), binary: m[1] === "-" });
    }
    let text = (await git(wt.path, ["diff", "--cached", "--no-renames", "--no-color", wt.start])).out;
    if (text.length > 200000) text = text.slice(0, 200000) + "\n[… the rest of the changes is not shown]";
    await git(wt.path, ["diff", "--cached", "--no-renames", "--binary", "--output=" + wt.patch, wt.start]);
    return { files, text };
  }

  async function readMaybe(path) {
    try {
      const open = window.app.explorer?.textOf?.(path);
      if (open != null) return open;
      return await fsx().readText(path);
    } catch (_) { return null; }
  }

  async function apply(wt) {
    const ch = await changes(wt);
    if (!ch.files.length) return { ok: true, files: [], conflicts: false };
    const before = new Map();
    for (const f of ch.files) if (f.status !== "A" && !f.binary) before.set(f.path, await readMaybe(mainPath(wt, f.path)));
    let r = await git(wt.top, ["apply", "--binary", "--whitespace=nowarn", wt.patch], 300);
    let conflicts = false;
    let note = "";
    if (r.code !== 0) {
      const r3 = await git(wt.top, ["apply", "--binary", "--3way", "--whitespace=nowarn", wt.patch], 300);
      note = (r3.err || r3.out).trim();
      if (r3.code !== 0 && !/conflict/i.test(note)) return { ok: false, error: note || (r.err || r.out).trim(), files: ch.files };
      conflicts = r3.code !== 0;
    }
    const paths = ch.files.map((f) => mainPath(wt, f.path));
    try { await window.app.refreshExplorer?.(); } catch (_) {}
    try { await window.app.explorer?.reload?.(paths); } catch (_) {}
    window.app.gitGutter?.refresh?.();
    window.app.scm?.refresh?.();
    for (const f of ch.files) {
      if (f.status === "D" || f.binary) continue;
      const path = mainPath(wt, f.path);
      const after = await readMaybe(path);
      if (after == null) continue;
      window.app.aiReview?.track("write_file", { path, before: f.status === "A" ? null : before.get(f.path) ?? null, after });
    }
    return { ok: true, files: ch.files, conflicts, note };
  }

  async function remove(wt) {
    if (!wt) return;
    try { await git(wt.top, ["worktree", "remove", "--force", wt.path]); } catch (_) {}
    try { if (await fsx().exists(wt.path)) await fsx().remove(wt.path, true); } catch (_) {}
    try { await git(wt.top, ["worktree", "prune"]); } catch (_) {}
    try { if (await fsx().exists(wt.patch)) await fsx().remove(wt.patch); } catch (_) {}
  }

  // Copies left behind by an earlier session (tasks are not kept across restarts) are removed after a day.
  async function cleanup(root, keep) {
    const c = await check(root).catch(() => ({ ok: false }));
    if (!c.ok) return 0;
    const dir = await baseDir();
    const list = await git(c.top, ["worktree", "list", "--porcelain"]);
    let removed = 0;
    for (const line of list.out.split("\n")) {
      if (!line.startsWith("worktree ")) continue;
      const path = line.slice(9).trim();
      if (!under(path, dir) || (keep && keep.has(norm(path)))) continue;
      const info = await fsx().stat(path);
      const time = info?.mtime ? new Date(info.mtime).getTime() : 0;
      if (time && Date.now() - time < STALE_MS) continue;
      await remove({ top: c.top, path, patch: path + ".patch" });
      removed++;
    }
    return removed;
  }

  window.app.aiWorktree = { TOOLS, check, create, mapInput, mapOutput, projectPath, mainPath, changes, apply, remove, cleanup };
})();
