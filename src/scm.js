(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 14) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const LETTER = { M: "M", A: "A", D: "D", R: "R", C: "C", T: "T", U: "U", "?": "U" };
  const WORD = { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", T: "type changed", U: "conflict", "?": "untracked" };

  const state = {
    root: null, repo: null, missing: false, notRepo: false,
    branch: "", detached: false, upstream: "", ahead: 0, behind: 0, hasHead: true,
    staged: [], changes: [], conflicts: [], busy: "", loaded: false,
  };
  let host = null;
  let refreshTimer = 0;

  async function git(args, opts = {}) {
    const cwd = opts.cwd || state.repo || ex()?.root?.();
    return TA().core.invoke("git_run", { cwd, args, input: opts.input ?? null, timeout: opts.timeout ?? 60 });
  }

  const full = (rel) => {
    const native = String(rel).split("/").reduce((acc, part) => fsx().joinPath(acc, part), state.repo);
    return native;
  };

  function parse(out) {
    const s = { branch: "", detached: false, upstream: "", ahead: 0, behind: 0, hasHead: true, staged: [], changes: [], conflicts: [] };
    const parts = out.split("\0");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      if (p.startsWith("# branch.oid ")) { s.hasHead = p.slice(13) !== "(initial)"; continue; }
      if (p.startsWith("# branch.head ")) { s.branch = p.slice(14); s.detached = s.branch === "(detached)"; continue; }
      if (p.startsWith("# branch.upstream ")) { s.upstream = p.slice(18); continue; }
      if (p.startsWith("# branch.ab ")) {
        const m = /\+(\d+) -(\d+)/.exec(p);
        if (m) { s.ahead = Number(m[1]); s.behind = Number(m[2]); }
        continue;
      }
      let m;
      if ((m = /^1 (.)(.) \S+ \S+ \S+ \S+ \S+ \S+ (.*)$/.exec(p))) {
        add(s, m[1], m[2], m[3]);
      } else if ((m = /^2 (.)(.) \S+ \S+ \S+ \S+ \S+ \S+ \S+ (.*)$/.exec(p))) {
        const orig = parts[++i];
        add(s, m[1], m[2], m[3], orig);
      } else if ((m = /^u (.)(.) \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ (.*)$/.exec(p))) {
        s.conflicts.push({ rel: m[3], code: "U" });
      } else if (p.startsWith("? ")) {
        s.changes.push({ rel: p.slice(2), code: "?" });
      }
    }
    const byName = (a, b) => a.rel.localeCompare(b.rel);
    s.staged.sort(byName);
    s.changes.sort(byName);
    s.conflicts.sort(byName);
    return s;
  }

  function add(s, x, y, rel, orig) {
    if (x !== ".") s.staged.push({ rel, code: x, orig });
    if (y !== ".") s.changes.push({ rel, code: y, orig });
  }

  let inflight = null;
  let queued = null;

  function refresh() {
    if (inflight) {
      if (!queued) queued = inflight.catch(() => {}).then(() => { queued = null; return refresh(); });
      return queued;
    }
    inflight = refreshOnce().finally(() => { inflight = null; });
    return inflight;
  }

  async function refreshOnce() {
    if (!host) return;
    const root = ex()?.root?.();
    state.root = root;
    if (!root || !TA()?.core?.invoke) { state.repo = null; render(); return; }

    if (!state.repo || !String(root).startsWith(state.repo)) {
      let top;
      try { top = await git(["rev-parse", "--show-toplevel"], { cwd: root }); }
      catch (err) { state.missing = /No such file|not found|cannot find|program not found/i.test(String(err)); state.repo = null; render(); return; }
      state.missing = false;
      state.notRepo = top.code !== 0;
      state.repo = top.code === 0 ? top.stdout.trim().replace(/\//g, root.includes("\\") ? "\\" : "/") : null;
      if (!state.repo) { render(); return; }
    }

    const res = await git(["-c", "core.quotePath=false", "--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]);
    if (res.code !== 0) {
      state.notRepo = /not a git repository/i.test(res.stderr);
      if (state.notRepo) state.repo = null;
      render();
      return;
    }
    Object.assign(state, parse(res.stdout), { loaded: true, notRepo: false });
    state.stashes = await (window.app.gitExtra?.stashes?.() || Promise.resolve([])).catch(() => []);
    if (sigOf() !== paintedSig) render();
  }

  function schedule(ms = 250) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, ms);
  }

  function visible() {
    const left = document.getElementById("left-panel");
    return !!left?.classList.contains("open") && left.dataset.view === "git";
  }

  function button(name, title, run, cls = "") {
    const b = el("button", "icon-btn scm-act " + cls);
    b.type = "button";
    b.title = title;
    b.innerHTML = icon(name, 14);
    if (state.busy && !cls.includes("is-busy")) b.disabled = true;
    b.addEventListener("click", (e) => { e.stopPropagation(); run(e); });
    return b;
  }

  let paintedSig = null;
  const sigOf = () => JSON.stringify(state, (k, v) => (k === "draft" ? undefined : v));

  function render() {
    if (!host) return;
    if (!visible()) { paintedSig = null; return; }
    paintedSig = sigOf();
    const box = document.getElementById("scm-message");
    const typing = box && document.activeElement === box ? { from: box.selectionStart, to: box.selectionEnd, top: box.scrollTop } : null;
    const scrolled = [...host.querySelectorAll("*")].find((n) => n.scrollTop > 0 && n !== box);
    const scrollKey = scrolled?.className || "";
    const scrollTop = scrolled?.scrollTop || 0;
    const hostTop = host.scrollTop;
    const shipSheet = host.querySelector(":scope > .ship");
    host.replaceChildren();
    const wrap = el("div", "scm");
    const finish = () => {
      const gh = window.app.github?.box?.(state.repo);
      if (gh) wrap.append(gh);
      host.append(wrap);
      if (shipSheet) host.append(shipSheet);
      host.scrollTop = hostTop;
      if (scrollKey) { const again = host.querySelector("." + String(scrollKey).trim().split(/\s+/).join(".")); if (again) again.scrollTop = scrollTop; }
      const fresh = typing && document.getElementById("scm-message");
      if (fresh) {
        fresh.focus();
        fresh.setSelectionRange(typing.from, typing.to);
        fresh.scrollTop = typing.top;
      }
    };

    if (!state.root) {
      wrap.append(el("div", "empty", "Open a folder to see its changes"));
      finish();
      return;
    }
    if (state.missing) {
      const box = el("div", "empty scm-init");
      box.append(el("div", null, "git is not installed"));
      if (window.app.addons) {
        const get = el("button", "modal-btn primary", "Get Git in Add-ons");
        get.addEventListener("click", () => window.app.addons.show("tool-git"));
        box.append(get);
      }
      wrap.append(box);
      host.append(wrap);
      return;
    }
    if (!state.repo) {
      const box = el("div", "empty scm-init");
      box.append(el("div", null, "This folder is not a git repository"));
      const init = el("button", "modal-btn primary", "Initialize repository");
      init.type = "button";
      init.addEventListener("click", () => act("init", async () => {
        const r = await git(["init"], { cwd: state.root });
        if (r.code !== 0) throw new Error(r.stderr);
        state.repo = null;
        toast("Repository created", "ok");
      }));
      box.append(init);
      wrap.append(box);
      finish();
      return;
    }

    const top = el("div", "scm-top");
    const br = el("button", "scm-branch");
    br.type = "button";
    br.title = state.upstream ? "Branch · tracks " + state.upstream : "Branch · click to switch or create";
    br.innerHTML = icon("branch", 13);
    br.append(el("span", "scm-branch-name", state.detached ? "detached HEAD" : state.branch || "—"));
    if (state.ahead || state.behind) {
      br.append(el("span", "scm-ab", (state.behind ? "↓" + state.behind + " " : "") + (state.ahead ? "↑" + state.ahead : "")));
    }
    br.addEventListener("click", (e) => branchMenu(e.currentTarget));
    const actions = el("div", "scm-actions");
    const syncTitle = state.upstream
      ? "Sync with " + state.upstream + (state.behind || state.ahead ? " · pull " + state.behind + ", push " + state.ahead : " · up to date")
      : "Sync: publish this branch";
    actions.append(
      button("refresh", syncTitle, () => act("sync", sync), "scm-sync" + (state.busy === "sync" ? " is-busy" : "") + (state.ahead || state.behind || !state.upstream ? " has-work" : "")),
      button("arrow-down", "Pull", () => act("pull", pull), state.busy === "pull" ? "is-busy" : ""),
      button("arrow-up", "Push", () => act("push", push), state.busy === "push" ? "is-busy" : ""),
      button("install", "Fetch", () => act("fetch", fetch), state.busy === "fetch" ? "is-busy" : ""),
      button("ship", "Ship: review, check, commit, push and open a pull request", () => window.app.ship?.start?.(), "scm-ship"),
      button("git", "Create pull request on GitHub", () => window.app.ghPullRequest?.create?.()),
      button(state.tree ? "list" : "folder", state.tree ? "Show changes as a list" : "Show changes as a tree", () => { state.tree = !state.tree; saveTree(); render(); }, "scm-view"),
      button("settings", "More: undo last commit, branches, stash", (e) => moreMenu(e.currentTarget)),
      button("rotate", "Refresh", () => refresh()),
    );
    top.append(br, actions);
    wrap.append(top);

    const commit = el("div", "scm-commit");
    const msg = el("textarea", "scm-message");
    msg.id = "scm-message";
    msg.rows = 3;
    msg.placeholder = "Commit message · Ctrl+Enter to commit";
    msg.value = state.draft || "";
    msg.addEventListener("input", () => { state.draft = msg.value; });
    msg.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); act("commit", commitNow); return; }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.ctrlKey && historyStep(msg, e.key === "ArrowUp" ? 1 : -1)) e.preventDefault();
    });
    const row = el("div", "scm-commit-row");
    const amendLabel = el("label", "scm-amend");
    const amend = el("input");
    amend.type = "checkbox";
    amend.id = "scm-amend";
    amend.checked = !!state.amend;
    amend.disabled = !state.hasHead;
    amend.addEventListener("change", async () => {
      state.amend = amend.checked;
      if (amend.checked && !msg.value.trim()) {
        const last = await git(["log", "-1", "--format=%B"]);
        if (last.code === 0) { msg.value = last.stdout.trim(); state.draft = msg.value; }
      }
    });
    amendLabel.append(amend, document.createTextNode(" Amend last commit"));
    const write = button("sparkles", "Write the message with AI", () => act("message", () => aiMessage(msg)), "scm-ai" + (state.busy === "message" ? " is-busy" : ""));
    const go = el("button", "modal-btn primary scm-commit-btn", state.busy === "commit" ? "Committing…" : "Commit");
    go.type = "button";
    go.disabled = !!state.busy;
    go.addEventListener("click", () => act("commit", commitNow));
    const review = button("search", "Review my changes with AI before committing", () => act("review", aiReview), "scm-review" + (state.busy === "review" ? " is-busy" : ""));
    row.append(amendLabel, review, write, go);
    commit.append(msg, row);
    wrap.append(commit);

    const lists = el("div", "scm-lists");
    if (state.conflicts.length) lists.append(section("Merge conflicts", state.conflicts, "conflict"));
    if (state.staged.length) lists.append(section("Staged changes", state.staged, "staged"));
    lists.append(section("Changes", state.changes, "changes"));
    if (state.stashes?.length) lists.append(stashSection(state.stashes));
    if (!state.staged.length && !state.changes.length && !state.conflicts.length) {
      lists.append(el("div", "empty", state.loaded ? "No changes · working tree is clean" : "Loading…"));
    }
    wrap.append(lists);
    finish();
  }

  function section(title, items, kind) {
    const box = el("div", "scm-section");
    const head = el("div", "scm-section-head");
    head.append(el("span", "scm-section-title", title), el("span", "scm-count", String(items.length)));
    const tools = el("span", "scm-section-tools");
    if (kind === "staged") tools.append(button("minus", "Unstage all", () => act("unstage", () => unstage(items))));
    if (kind === "changes" && items.length) {
      tools.append(
        button("undo", "Discard all changes", () => act("discard", () => discard(items))),
        button("save", "Stash all changes", () => window.app.commands.exec("git.stash")),
        button("plus", "Stage all", () => act("stage", () => stage(items))),
      );
    }
    head.append(tools);
    box.append(head);
    if (kind === "changes" && !items.length) return box;
    const limit = shownBy.get(kind) || SHOW_ROWS;
    const budget = { left: limit };
    if (state.tree) treeRows(box, items, kind, budget);
    else for (const it of items.slice(0, limit)) box.append(rowFor(it, kind));
    if (state.tree ? budget.cut : items.length > limit) {
      const more = el("div", "scm-row scm-more", state.tree ? "Show more changes…" : "Show " + Math.min(items.length - limit, MORE_ROWS) + " more of " + (items.length - limit) + " hidden…");
      more.addEventListener("click", () => { shownBy.set(kind, limit + MORE_ROWS); render(); });
      box.append(more);
    }
    return box;
  }

  const SHOW_ROWS = 500;
  const MORE_ROWS = 2000;
  const shownBy = new Map();

  function treeRows(box, items, kind, budget = { left: Infinity }) {
    const root = { dirs: new Map(), files: [] };
    for (const it of items) {
      const parts = it.rel.split("/");
      parts.pop();
      let node = root;
      for (const part of parts) {
        if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
        node = node.dirs.get(part);
      }
      node.files.push(it);
    }
    const walk = (node, depth, prefix) => {
      for (const [name, child] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (budget.left <= 0) { budget.cut = true; return; }
        let label = name;
        let at = child;
        let path = prefix + name;
        while (!at.files.length && at.dirs.size === 1) {
          const [n2, c2] = [...at.dirs][0];
          label += "/" + n2;
          path += "/" + n2;
          at = c2;
        }
        const key = kind + ":" + path;
        const shut = treeClosed.has(key);
        const row = el("div", "scm-row scm-folder" + (shut ? "" : " is-open"));
        row.style.paddingLeft = (10 + depth * 12) + "px";
        const chev = el("i", "ic scm-chev");
        chev.innerHTML = icon("chev-right", 12);
        const ic = el("i", "ic scm-file-icon");
        ic.innerHTML = icon(shut ? "folder" : "folder-open", 14);
        const count = el("span", "scm-dir", String(countOf(at)));
        row.append(chev, ic, el("span", "scm-name", label), count);
        row.dataset.folder = path;
        row.title = path;
        row.addEventListener("click", () => { if (treeClosed.has(key)) treeClosed.delete(key); else treeClosed.add(key); render(); });
        box.append(row);
        if (!shut) walk(at, depth + 1, path + "/");
      }
      for (const it of node.files) {
        if (budget.left-- <= 0) { budget.cut = true; return; }
        const row = rowFor(it, kind);
        row.style.paddingLeft = (10 + depth * 12 + 14) + "px";
        row.querySelector(".scm-dir")?.replaceChildren();
        box.append(row);
      }
    };
    walk(root, 0, "");
  }

  const treeClosed = new Set();
  const countOf = (node) => node.files.length + [...node.dirs.values()].reduce((n, c) => n + countOf(c), 0);

  function saveTree() {
    try { localStorage.setItem("cooper.scm.tree", state.tree ? "1" : "0"); } catch (_) {}
  }

  const HISTORY_KEY = "cooper.scm.messages";
  const hist = { at: -1, draft: "" };

  function messages() {
    try { const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); return Array.isArray(list) ? list : []; } catch (_) { return []; }
  }

  function rememberMessage(text) {
    const t = String(text || "").trim();
    if (!t) return;
    const list = [t, ...messages().filter((m) => m !== t)].slice(0, 30);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch (_) {}
    hist.at = -1;
  }

  function historyStep(box, dir) {
    const list = messages();
    if (!list.length) return false;
    const before = box.value.slice(0, box.selectionStart);
    const after = box.value.slice(box.selectionEnd);
    if (dir > 0 && before.includes("\n")) return false;
    if (dir < 0 && after.includes("\n")) return false;
    if (dir < 0 && hist.at < 0) return false;
    if (hist.at < 0) hist.draft = box.value;
    hist.at = Math.max(-1, Math.min(list.length - 1, hist.at + dir));
    box.value = hist.at < 0 ? hist.draft : list[hist.at];
    state.draft = box.value;
    const end = dir > 0 ? 0 : box.value.length;
    box.setSelectionRange(end, end);
    return true;
  }

  async function sync() {
    if (!state.hasHead) { toast("Make a first commit before syncing", "warn"); return; }
    if (state.upstream) {
      await fetch();
      await refresh();
      if (state.behind) await pull();
      await refresh();
    }
    if (!state.upstream || state.ahead) await push();
    else toast("In sync with " + state.upstream, "ok", 2500);
  }

  async function undoLastCommit() {
    if (!state.hasHead) { toast("There is no commit to undo", "info"); return; }
    const last = await git(["log", "-1", "--format=%s%x00%B"]);
    const [subject, body] = String(last.stdout || "").split("\0");
    const pushed = state.upstream && !state.ahead;
    const ok = await window.ui.confirm(
      "Undo the last commit “" + (subject || "").trim() + "”? Its changes stay staged and the message comes back so you can commit again." +
      (pushed ? " It is already on " + state.upstream + ", so pushing again later needs a force push." : ""),
      "Undo commit"
    );
    if (!ok) return;
    const parent = await git(["rev-parse", "--verify", "-q", "HEAD~1"]);
    if (parent.code === 0) await check(await git(["reset", "--soft", "HEAD~1"]));
    else await check(await git(["update-ref", "-d", "HEAD"]));
    state.draft = String(body || subject || "").trim();
    state.amend = false;
    toast("Last commit undone · its changes are staged", "ok", 3500);
  }

  async function renameBranch() {
    if (state.detached || !state.branch) { toast("Not on a branch", "info"); return; }
    const name = await window.ui.prompt("New name for " + state.branch, state.branch, "Rename");
    if (!name || name.trim() === state.branch) return;
    await check(await git(["branch", "-m", name.trim()]));
    toast("Branch renamed to " + name.trim(), "ok");
  }

  async function deleteBranch(anchor) {
    const r = await git(["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
    const list = r.stdout.split("\n").map((x) => x.trim()).filter((x) => x && x !== state.branch);
    if (!list.length) { toast("There is no other branch to delete", "info"); return; }
    window.app.statusMenu?.(anchor, "Delete a branch", list.map((name) => ({ label: name, run: () => act("branch", async () => {
      if (!(await window.ui.confirm("Delete the branch " + name + "?", "Delete"))) return;
      const soft = await git(["branch", "-d", name]);
      if (soft.code !== 0) {
        if (!/not fully merged/i.test(soft.stderr)) throw new Error(soft.stderr);
        if (!(await window.ui.confirm(name + " has commits that are not merged anywhere. Delete it anyway? Those commits are lost.", "Delete anyway"))) return;
        await check(await git(["branch", "-D", name]));
      }
      toast("Branch " + name + " deleted", "ok");
    }) })), "below");
  }

  function moreMenu(anchor) {
    window.app.statusMenu?.(anchor, "Git", [
      { label: "Sync (pull, then push)", run: () => act("sync", sync) },
      { label: "Undo last commit", run: () => act("undo", undoLastCommit) },
      { label: "Stash all changes", run: () => window.app.commands.exec("git.stash") },
      { label: "Rename this branch…", run: () => act("branch", renameBranch) },
      { label: "Delete a branch…", run: () => deleteBranch(anchor) },
      { label: state.tree ? "Show changes as a list" : "Show changes as a tree", run: () => { state.tree = !state.tree; saveTree(); render(); } },
    ], "below");
  }

  function stashSection(list) {
    const box = el("div", "scm-section scm-stashes");
    const head = el("div", "scm-section-head");
    head.append(el("span", "scm-section-title", "Stashes"), el("span", "scm-count", String(list.length)), el("span", "scm-section-tools"));
    box.append(head);
    const X = window.app.gitExtra;
    const run = (verb, s, done) => act("stash", async () => {
      if (verb === "drop" && !(await window.ui.confirm("Delete the stash \"" + (s.message || s.ref) + "\"? Its changes are lost.", "Drop"))) return;
      await X.stashDo(verb, s.ref);
      toast(done, "info", 3000);
    });
    for (const s of list) {
      const row = el("div", "scm-row scm-stash-row");
      row.dataset.ref = s.ref;
      const ic = el("i", "ic scm-file-icon");
      ic.innerHTML = icon("save", 14);
      const tools = el("span", "scm-row-tools");
      tools.append(
        button("check", "Apply (keep the stash)", () => run("apply", s, "Stash applied")),
        button("undo", "Pop (apply and remove)", () => run("pop", s, "Stash applied and removed")),
        button("trash", "Drop", () => run("drop", s, "Stash dropped")),
      );
      row.append(ic, el("span", "scm-name", s.message || s.ref), el("span", "scm-dir", s.when), tools);
      row.title = s.ref + " · " + s.message;
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        window.ui?.menuAt?.(e.clientX, e.clientY, [
          { label: "Apply (keep the stash)", icon: "check", run: () => run("apply", s, "Stash applied") },
          { label: "Pop (apply and remove)", icon: "undo", run: () => run("pop", s, "Stash applied and removed") },
          null,
          { label: "Drop", icon: "trash", danger: true, run: () => run("drop", s, "Stash dropped") },
        ], { title: s.message || s.ref, cls: "scm-menu" });
      });
      box.append(row);
    }
    return box;
  }

  function rowFor(it, kind) {
    const row = el("div", "scm-row");
    row.dataset.rel = it.rel;
    const name = it.rel.split("/").pop();
    const dir = it.rel.slice(0, it.rel.length - name.length).replace(/\/$/, "");
    const ic = el("i", "ic scm-file-icon");
    ic.innerHTML = (window.Icons?.file ? window.Icons.file(name, 14) : window.Icons?.svg(window.Icons.forFile(name), 14)) || "";
    const label = el("span", "scm-name", name);
    const where = el("span", "scm-dir", it.orig ? it.orig + " → " : dir);
    const tools = el("span", "scm-row-tools");
    if (kind === "staged") {
      tools.append(button("file", "Open file", () => openFile(it)), button("minus", "Unstage", () => act("unstage", () => unstage([it]))));
    } else if (kind === "conflict") {
      tools.append(button("file", "Open file", () => openFile(it)), button("check", "Mark as resolved (stage)", () => act("stage", () => stage([it]))));
    } else {
      tools.append(
        button("file", "Open file", () => openFile(it)),
        button("undo", it.code === "?" ? "Delete untracked file (to trash)" : "Discard changes", () => act("discard", () => discard([it]))),
        button("plus", "Stage", () => act("stage", () => stage([it]))),
      );
    }
    const code = el("span", "scm-code scm-code-" + (it.code === "?" ? "new" : it.code), LETTER[it.code] || it.code);
    code.title = WORD[it.code] || it.code;
    row.append(ic, label, where, tools, code);
    row.title = it.rel + " · " + (WORD[it.code] || it.code);
    row.addEventListener("click", () => openDiff(it, kind));
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const path = full(it.rel);
      const gone = it.code === "D";
      const copy = (text) => navigator.clipboard.writeText(text).then(() => toast("Copied", "ok", 1200)).catch(() => {});
      window.ui?.menuAt?.(e.clientX, e.clientY, [
        !gone && { label: "Open file", icon: "file", run: () => openFile(it) },
        !gone && it.code !== "?" && { label: "Open changes", icon: "diff", run: () => openDiff(it, kind) },
        null,
        kind === "changes" && { label: "Stage", icon: "plus", run: () => act("stage", () => stage([it])) },
        kind === "conflict" && { label: "Mark as resolved (stage)", icon: "check", run: () => act("stage", () => stage([it])) },
        kind === "staged" && { label: "Unstage", icon: "minus", run: () => act("unstage", () => unstage([it])) },
        kind === "changes" && { label: it.code === "?" ? "Delete untracked file" : "Discard changes", icon: "undo", danger: true, run: () => act("discard", () => discard([it])) },
        null,
        !gone && { label: "Reveal in file tree", icon: "folder-open", run: async () => {
          window.ui.showLeft?.("explorer");
          await ex()?.reveal?.(path);
          ex()?.select?.([path], path);
        } },
        !gone && window.app.gitExtra && it.code !== "?" && { label: "File history", icon: "history", run: () => window.app.gitExtra.showHistory(path) },
        { label: "Copy path", icon: "link", run: () => copy(path) },
        { label: "Copy relative path", icon: "link", run: () => copy(it.rel) },
      ].filter((x) => x !== false && x !== undefined), { title: it.rel.split("/").pop() + " · " + (WORD[it.code] || it.code), cls: "scm-menu" });
    });
    return row;
  }

  async function act(name, fn) {
    if (state.busy) return;
    state.busy = name;
    render();
    try {
      await fn();
    } catch (err) {
      const text = String(err?.message || err).trim();
      if (text) toast(text.split("\n").slice(-3).join(" ").slice(0, 300), "err", 8000);
    } finally {
      state.busy = "";
      await refresh();
      window.app.refreshGit?.();
    }
  }

  const rels = (items) => items.map((i) => i.rel);

  async function aiMessage(msg) {
    if (!window.app.aiChat) throw new Error("The AI assistant is not available");
    let diff = (await git(["diff", "--cached", "--no-color", "--stat", "--patch", "-U2"], { timeout: 60 })).stdout;
    if (!diff.trim()) {
      diff = (await git(["diff", "--no-color", "--stat", "--patch", "-U2"], { timeout: 60 })).stdout;
      if (!diff.trim()) { toast("There are no changes to describe", "info"); return; }
      toast("Nothing is staged · describing all changes", "info", 3000);
    }
    if (diff.length > 60000) diff = diff.slice(0, 60000) + "\n[diff cut here]";
    const text = await window.app.aiChat.commitMessage(diff, (partial) => {
      const box = document.getElementById("scm-message");
      if (box) box.value = partial;
    });
    state.draft = text;
    const box = document.getElementById("scm-message");
    if (box) box.value = text;
  }

  async function aiReview() {
    if (!window.app.aiChat) throw new Error("The AI assistant is not available");
    let staged = true;
    let diff = (await git(["diff", "--cached", "--no-color", "--stat", "--patch", "-U3"], { timeout: 60 })).stdout;
    if (!diff.trim()) {
      staged = false;
      diff = (await git(["diff", "--no-color", "--stat", "--patch", "-U3"], { timeout: 60 })).stdout;
    }
    const fresh = state.changes.filter((i) => i.code === "?").map((i) => i.rel);
    if (!diff.trim() && !fresh.length) { toast("There are no changes to review", "info"); return; }
    if (diff.length > 80000) diff = diff.slice(0, 80000) + "\n[diff cut here; use the git tool for the rest]";
    window.app.aiChat.reviewChanges(diff, staged, fresh);
  }

  async function check(r) {
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || "git failed").trim());
    return r;
  }

  async function stage(items) {
    await check(await git(["add", "-A", "--", ...rels(items)]));
  }

  async function unstage(items) {
    if (state.hasHead) await check(await git(["restore", "--staged", "--", ...rels(items)]));
    else await check(await git(["rm", "--cached", "-r", "-q", "--", ...rels(items)]));
  }

  async function discard(items) {
    const tracked = items.filter((i) => i.code !== "?");
    const untracked = items.filter((i) => i.code === "?");
    const what = items.length === 1 ? items[0].rel : items.length + " files";
    const ok = await window.ui.confirm(
      untracked.length && !tracked.length
        ? `Delete ${what}? ${untracked.length === 1 ? "It is" : "They are"} not tracked by git and will go to the trash.`
        : `Discard the changes in ${what}? Unsaved edits in open tabs are dropped too.${untracked.length ? " Untracked files go to the trash." : ""}`,
      "Discard"
    );
    if (!ok) return;
    if (tracked.length) await check(await git(["restore", "--worktree", "--", ...rels(tracked)]));
    if (untracked.length) await TA().core.invoke("move_to_trash", { paths: untracked.map((i) => full(i.rel)) });
    const paths = items.map((i) => full(i.rel));
    for (const p of paths) {
      if (!(ex()?.openPaths?.() || []).includes(p)) continue;
      if (untracked.some((u) => full(u.rel) === p)) await ex().close(p, { force: true });
    }
    await ex()?.reload?.(paths.filter((p) => (ex()?.openPaths?.() || []).includes(p)), { force: true });
    await window.app.refreshExplorer?.();
  }

  async function ensureIdentity() {
    const name = await git(["config", "user.name"]);
    const mail = await git(["config", "user.email"]);
    if (name.stdout.trim() && mail.stdout.trim()) return true;
    const who = await window.ui.prompt("Your name for commits (saved in git's global settings)", name.stdout.trim(), "Next");
    if (!who) return false;
    const email = await window.ui.prompt("Your e-mail for commits", mail.stdout.trim(), "Save");
    if (!email) return false;
    await check(await git(["config", "--global", "user.name", who]));
    await check(await git(["config", "--global", "user.email", email]));
    return true;
  }

  async function commitNow() {
    const box = document.getElementById("scm-message");
    const message = (box?.value || "").trim();
    const amend = !!document.getElementById("scm-amend")?.checked;
    if (!message && !amend) { toast("Write a commit message first", "warn"); box?.focus(); return; }
    if (!state.staged.length && !amend) {
      if (!state.changes.length && !state.conflicts.length) { toast("Nothing to commit", "info"); return; }
      const ok = await window.ui.confirm("Nothing is staged. Stage all changes and commit them?", "Stage all and commit");
      if (!ok) return;
      await check(await git(["add", "-A"]));
    }
    if (!(await ensureIdentity())) return;
    if (ex()?.openPaths?.().some((p) => ex().isDirty(p))) {
      toast("Some open files have unsaved changes; they are not part of this commit", "warn", 6000);
    }
    const args = ["commit", "-F", "-"];
    if (amend) args.push("--amend");
    const r = await git(args, { input: message || (await git(["log", "-1", "--format=%B"])).stdout, timeout: 300 });
    await check(r);
    rememberMessage(message);
    state.draft = "";
    state.amend = false;
    toast(amend ? "Last commit amended" : "Committed", "ok");
  }

  const AUTH = /terminal prompts disabled|could not read (Username|Password)|Authentication failed|Permission denied \(publickey|Host key verification failed|askpass|BatchMode|could not read from remote repository/i;

  async function githubSignIn(text, label) {
    const gh = window.app.github;
    if (!gh || !/github\.com/i.test(text) || gh.state().signed_in) return false;
    const ok = await window.ui.confirm(label + " needs you to be signed in to GitHub. Sign in now?", "Sign in");
    return ok ? gh.signIn() : false;
  }

  async function remoteOp(args, label, retried) {
    const r = await git(args, { timeout: 300 });
    if (r.code === 0) return r;
    const text = (r.stderr || r.stdout).trim();
    if (AUTH.test(text) && !retried && (await githubSignIn(text, label))) return remoteOp(args, label, true);
    if (AUTH.test(text)) {
      const ok = await window.ui.confirm(label + " needs your credentials. Run it in the terminal, where git can ask for them?", "Open in terminal");
      if (ok) await window.app.runCommand?.("git " + args.map(shellWord).join(" "), { cwd: state.repo });
      return null;
    }
    throw new Error(text);
  }

  function shellWord(a) {
    return /^[\w./:@=+-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'";
  }

  async function remotes() {
    const r = await git(["remote"]);
    return r.code === 0 ? r.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  }

  async function push() {
    if (!state.hasHead) { toast("Make a first commit before pushing", "warn"); return; }
    let list = await remotes();
    if (!list.length) {
      const url = await window.ui.prompt("This repository has no remote. Remote URL (for example https://github.com/you/project.git)", "", "Add remote");
      if (!url) return;
      await check(await git(["remote", "add", "origin", url]));
      list = ["origin"];
    }
    const args = state.upstream ? ["push"] : ["push", "-u", list.includes("origin") ? "origin" : list[0], "HEAD"];
    if (await remoteOp(args, "Push")) toast("Pushed", "ok");
  }

  async function pull(retried) {
    if (!state.upstream) { toast("This branch has no upstream to pull from yet · push it first", "warn", 5000); return; }
    const r = await git(["pull", "--ff-only"], { timeout: 300 });
    if (r.code === 0) { toast("Up to date with " + state.upstream, "ok"); afterCheckout(); return; }
    const text = (r.stderr || r.stdout).trim();
    if (AUTH.test(text) && retried !== true && (await githubSignIn(text, "Pull"))) return pull(true);
    if (AUTH.test(text)) {
      const ok = await window.ui.confirm("Pull needs your credentials. Run it in the terminal, where git can ask for them?", "Open in terminal");
      if (ok) await window.app.runCommand?.("git pull --ff-only", { cwd: state.repo });
      return;
    }
    if (/Not possible to fast-forward|diverge/i.test(text)) {
      throw new Error("Your branch and " + state.upstream + " have both changed. Merge or rebase them in the terminal (git pull --rebase or git pull --no-rebase).");
    }
    throw new Error(text);
  }

  async function fetch() {
    if (!(await remotes()).length) { toast("No remote to fetch from", "info"); return; }
    if (await remoteOp(["fetch", "--all", "--prune"], "Fetch")) toast("Fetched", "ok", 2000);
  }

  async function afterCheckout() {
    const open = ex()?.openPaths?.() || [];
    await ex()?.reload?.(open);
    await window.app.refreshExplorer?.();
  }

  async function branchMenu(anchor) {
    const r = await git(["for-each-ref", "--format=%(refname:short)%09%(HEAD)%09%(refname)", "refs/heads", "refs/remotes"]);
    const local = [];
    const remote = [];
    for (const line of r.stdout.split("\n")) {
      const [name, head, ref] = line.split("\t");
      if (!name) continue;
      if (ref?.startsWith("refs/heads/")) local.push({ name, current: head === "*" });
      else if (!name.endsWith("/HEAD") && name.includes("/")) remote.push({ name });
    }
    const items = [{ label: "+ Create new branch…", run: () => act("branch", async () => {
      const name = await window.ui.prompt("New branch name (starts from " + (state.branch || "HEAD") + ")", "", "Create");
      if (!name) return;
      await check(await git(["switch", "-c", name.trim()]));
      toast("Switched to new branch " + name.trim(), "ok");
    }) }, { label: "✎ Rename this branch…", run: () => act("branch", renameBranch) }, { label: "✕ Delete a branch…", run: () => deleteBranch(anchor) }];
    for (const b of local) {
      items.push({ label: b.name, on: b.current, run: () => b.current || act("branch", async () => {
        await check(await git(["switch", b.name]));
        await afterCheckout();
        toast("Switched to " + b.name, "ok");
      }) });
    }
    for (const b of remote) {
      const short = b.name.split("/").slice(1).join("/");
      if (local.some((l) => l.name === short)) continue;
      items.push({ label: b.name + "  (remote)", run: () => act("branch", async () => {
        await check(await git(["switch", "--track", b.name]));
        await afterCheckout();
        toast("Switched to " + short, "ok");
      }) });
    }
    window.app.statusMenu?.(anchor, "Branches", items, "below");
  }

  async function openFile(it) {
    if (it.code === "D") { toast(it.rel + " is deleted", "info"); return; }
    await window.app.openFile(full(it.rel));
  }

  async function openDiff(it, kind) {
    if (it.code === "D") {
      const old = await git(["show", "HEAD:" + it.rel]);
      toast(it.rel + " is deleted" + (old.code === 0 ? " · it had " + old.stdout.split("\n").length + " lines" : ""), "info", 4000);
      return;
    }
    await window.app.openFile(full(it.rel));
    if (it.code === "?" || it.code === "A" || !state.hasHead) return;
    const base = it.orig || it.rel;
    const old = await git(["show", "HEAD:" + base]);
    if (old.code !== 0) return;
    window.ui.diffAgainst?.(old.stdout, (kind === "staged" ? "HEAD" : "Last commit (HEAD)") + "  ⟷  " + (kind === "staged" ? "Staged / editor" : "Working tree"));
  }

  function wire() {
    host = document.getElementById("panel-git");
    if (!host) return;
    render();
    document.addEventListener("cooper:left-view", (e) => { if (e.detail?.view === "git" && e.detail.open) refresh(); });
    document.addEventListener("cooper:git-changed", () => { if (visible()) schedule(150); });
    document.addEventListener("cooper:folder-changed", () => { state.repo = null; state.loaded = false; state.draft = ""; if (visible()) schedule(100); else render(); });
    window.addEventListener("focus", () => { if (visible()) schedule(100); });
    document.getElementById("git-branch")?.addEventListener("click", () => {
      if (!visible()) window.ui.togglePanel("git");
    });
  }

  try { state.tree = localStorage.getItem("cooper.scm.tree") === "1"; } catch (_) {}

  window.app.scm = {
    refresh, state, render,
    sync: () => act("sync", sync),
    undoLastCommit: () => act("undo", undoLastCommit),
    renameBranch: () => act("branch", renameBranch),
    deleteBranch: (anchor) => deleteBranch(anchor || document.querySelector("#panel-git .scm-branch")),
    setTree: (on) => { state.tree = !!on; saveTree(); render(); },
    pull: () => act("pull", pull),
    push: () => act("push", push),
    fetch: () => act("fetch", fetch),
    commit: () => act("commit", commitNow),
    stageAll: () => act("stage", () => stage(state.changes)),
    branchMenu: () => { const b = document.querySelector("#panel-git .scm-branch"); if (b) branchMenu(b); },
    init: () => document.querySelector("#panel-git .scm-init button")?.click(),
  };
  window.app.scmBuild = "scm-v1";

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
