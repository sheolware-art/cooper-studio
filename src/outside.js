(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const SELF_MS = 4000;
  const BURST = 8;
  const MAX_BYTES = 1024 * 1024;
  const CACHE_MAX = 300;

  let session = false;
  const self = new Map();
  const cache = new Map();
  let queue = Promise.resolve();

  const on = () => session || window.app.config?.followOutside === true;
  const norm = (p) => String(p || "").replace(/\\/g, "/");

  function remember(path, text) {
    if (text == null || text.length > MAX_BYTES) return;
    cache.delete(path);
    cache.set(path, text);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  function wrapWrites() {
    const f = fsx();
    if (!f || f.__outside) return;
    for (const name of ["writeText", "writeDoc", "rename", "copyFile", "mkdir", "remove"]) {
      const fn = f[name];
      if (typeof fn !== "function") continue;
      f[name] = function (a, b, ...rest) {
        const now = Date.now();
        self.set(a, now);
        if (name === "rename" || name === "copyFile") self.set(b, now);
        return fn.call(this, a, b, ...rest);
      };
    }
    f.__outside = true;
  }

  function mine(path) {
    const at = self.get(path);
    if (at && Date.now() - at < SELF_MS) return true;
    if (at) self.delete(path);
    return false;
  }

  async function git(args) {
    const root = ex()?.root?.();
    if (!root) return null;
    const r = await invoke("git_run", { cwd: root, args, input: null, timeout: 10 }).catch(() => null);
    return r && r.code === 0 ? r.stdout : null;
  }

  function rel(path) {
    const root = norm(ex()?.root?.()).replace(/\/+$/, "");
    const p = norm(path);
    return root && p.startsWith(root + "/") ? p.slice(root.length + 1) : null;
  }

  async function earlier(path) {
    if (cache.has(path)) return { before: cache.get(path), kind: "edited" };
    const r = rel(path);
    if (!r) return { before: null, kind: "edited" };
    const status = await git(["status", "--porcelain", "--untracked-files=all", "--", r]);
    if (status == null) return { before: null, kind: "edited" };
    if (/^(\?\?|A )/m.test(status)) return { before: null, kind: "new" };
    const indexed = await git(["show", ":" + r]);
    return { before: indexed, kind: "edited" };
  }

  async function show(path, before, after, kind) {
    const keep = document.activeElement;
    const inTerminal = !!keep?.closest?.(".xterm, .term-live-pane, #term-input, #term-multi");
    const restore = () => { if (keep && keep !== document.body && keep.isConnected && document.activeElement !== keep && (inTerminal || keep.closest?.("#panel-ai"))) keep.focus?.(); };
    window.ui?.showFilesBeside?.();
    restore();
    try { await window.app.openFile(path, { quiet: true, keepFocus: inTerminal || !!keep?.closest?.("#panel-ai") }); } catch (_) { restore(); return; }
    restore();
    await window.app.aiLive?.done(path, { before, after, kind, keepLive: true });
    restore();
  }

  async function handleNew(paths) {
    const open = new Set(ex()?.openPaths?.() || []);
    const files = [];
    for (const p of paths) {
      if (open.has(p) || mine(p)) continue;
      if (ex()?.isBinary?.(fsx().baseName(p))) continue;
      const st = await fsx().stat(p);
      if (!st || st.isDirectory || !st.isFile || st.size > MAX_BYTES) continue;
      files.push(p);
    }
    if (!files.length) return;
    const root = ex()?.root?.();
    if (root) {
      const r = await invoke("git_run", { cwd: root, args: ["check-ignore", "--stdin"], input: files.join("\n") + "\n", timeout: 10 }).catch(() => null);
      if (r && r.code === 0) {
        const ignored = new Set(r.stdout.split("\n").map((x) => x.trim()).filter(Boolean).map(norm));
        for (let i = files.length - 1; i >= 0; i--) if (ignored.has(norm(files[i])) || ignored.has(rel(files[i]))) files.splice(i, 1);
      }
    }
    if (!files.length) return;
    if (files.length > BURST) {
      for (const p of files) window.app.aiLive?.done?.(p, { kind: "edited", keepLive: true, markOnly: true });
      toast(files.length + " files changed outside Cooper", "info", 3500);
      return;
    }
    for (const p of files) {
      let after;
      try { after = await fsx().readText(p); } catch (_) { continue; }
      const { before, kind } = await earlier(p);
      remember(p, after);
      await show(p, before, after, kind);
    }
  }

  async function handleReloaded(list) {
    for (const f of list) {
      if (mine(f.path)) continue;
      remember(f.path, f.after);
      await show(f.path, f.before, f.after, "edited");
    }
  }

  function wire() {
    wrapWrites();
    document.addEventListener("cooper:disk-changed", (e) => {
      if (!on()) return;
      const paths = (e.detail?.paths || []).slice();
      queue = queue.then(() => handleNew(paths)).catch(() => {});
    });
    document.addEventListener("cooper:disk-reloaded", (e) => {
      if (!on()) return;
      const list = (e.detail?.files || []).slice();
      queue = queue.then(() => handleReloaded(list)).catch(() => {});
    });
    document.addEventListener("cooper:folder-changed", () => { cache.clear(); self.clear(); });
  }

  window.app.outside = {
    on,
    session: (v) => { session = !!v; return session; },
    idle: () => queue.then(() => true),
  };

  if (window.editor && window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
