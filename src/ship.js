(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const AI = () => window.app.ai;
  const chat = () => window.app.aiChat;
  const ex = () => window.app.explorer;
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const AUTO_KEY = "cooper.ship.auto";
  const WATCH_KEY = "cooper.ship.watch";
  const FAST_MS = 20000;
  const SLOW_MS = 60000;
  const MAX_FIX_ROUNDS = 3;

  class Stop extends Error {}

  const S = {
    sheet: null, body: null, steps: [], running: false, ctx: null,
    auto: (() => { try { return localStorage.getItem(AUTO_KEY) === "1"; } catch (_) { return false; } })(),
    watch: null, view: null, timer: 0, polling: false, seen: null, explain: new Map(), drafts: new Map(), busy: "", info: null, infoFor: "",
  };

  const root = () => window.app.scm?.state?.repo || ex()?.root?.() || "";

  async function git(args, opts = {}) {
    const r = await invoke("git_run", { cwd: opts.cwd || S.ctx?.root || root(), args, input: opts.input ?? null, timeout: opts.timeout || 60 });
    if (opts.raw) return r;
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || "git failed").trim().split("\n").slice(-3).join(" "));
    return String(r.stdout || "").trim();
  }

  const gh = (action, number, payload, repo) => invoke("github_pr", { action, repo: repo || S.ctx?.gh || S.watch?.gh, number: number ?? null, payload: payload ?? null });

  async function aiReady() {
    if (!AI()?.readiness) return false;
    try { return !!(await AI().readiness())?.ok; } catch (_) { return false; }
  }

  function json(text) {
    const s = String(text || "");
    const a = s.indexOf("{");
    const b = s.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(s.slice(a, b + 1)); } catch (_) { return null; }
  }

  async function ask(prompt, system) {
    return AI().complete(prompt, system ? { system } : {});
  }

  function trim(text, max) {
    const s = String(text || "");
    return s.length > max ? s.slice(0, max) + "\n[cut here]" : s;
  }

  async function chatIdle(ms = 1800000) {
    const end = Date.now() + ms;
    while (chat()?.state?.().busy && Date.now() < end) await new Promise((r) => setTimeout(r, 400));
  }

  async function fixWithAI(prompt, display) {
    const c = chat();
    if (!c) throw new Error("The AI assistant is not available");
    if (c.state?.().mode === "chat") toast("The assistant is in Chat only mode, so it can only explain. Pick Ask first or Auto-edit in the AI panel to let it change files.", "warn", 8000);
    c.open?.();
    await chatIdle();
    const sent = await c.send(prompt, display ? { display } : {});
    await chatIdle();
    return sent !== false;
  }

  function openAt(path, line) {
    const r = S.ctx?.root || root();
    if (!path || !r) return;
    const full = /^([a-zA-Z]:[\\/]|\/)/.test(path) ? path : window.app.fsx.joinPath(r, path);
    window.app.openFile?.(full).then(() => {
      if (line && window.editor) { window.editor.revealLineInCenter(line); window.editor.setPosition({ lineNumber: line, column: 1 }); window.editor.focus(); }
    }).catch(() => {});
  }

  function openUrl(url) {
    if (url) invoke("github_open", { url }).catch((e) => toast(errText(e), "err"));
  }

  function button(label, name, run, cls = "") {
    const b = el("button", "gh-btn ship-btn " + cls);
    b.type = "button";
    if (name) b.innerHTML = icon(name, 12);
    b.append(el("span", null, label));
    b.addEventListener("click", (e) => { e.stopPropagation(); run(e); });
    return b;
  }

  function readAuto() {
    try { S.auto = localStorage.getItem(AUTO_KEY) === "1"; } catch (_) {}
    const box = S.sheet?.querySelector(".ship-auto input");
    if (box) box.checked = S.auto;
  }

  function mount() {
    const host = document.getElementById("panel-git");
    if (!host) return null;
    readAuto();
    if (S.sheet?.isConnected) return S.sheet;
    const sheet = el("div", "ship");
    sheet.id = "ship-sheet";
    const head = el("div", "ship-head");
    const back = el("button", "icon-btn ship-back");
    back.type = "button";
    back.title = "Back to the changes";
    back.innerHTML = icon("chev-left", 14);
    back.addEventListener("click", close);
    const title = el("span", "ship-title");
    title.innerHTML = icon("ship", 14);
    title.append(el("span", null, "Ship"));
    const auto = el("label", "ship-auto");
    auto.title = "On: it goes on by itself and stops only when something needs you. Off: it waits for your OK at every step.";
    const box = el("input");
    box.type = "checkbox";
    box.checked = S.auto;
    box.addEventListener("change", () => {
      S.auto = box.checked;
      try { localStorage.setItem(AUTO_KEY, S.auto ? "1" : "0"); } catch (_) {}
      if (S.auto) for (const st of S.steps) st.autoPick?.();
    });
    auto.append(box, document.createTextNode(" Go on its own"));
    head.append(back, title, auto);
    const body = el("div", "ship-body");
    sheet.append(head, body);
    host.append(sheet);
    S.sheet = sheet;
    S.body = body;
    return sheet;
  }

  function close() {
    S.sheet?.remove();
    S.sheet = null;
    S.body = null;
    if (!S.running) S.steps = [];
    window.app.scm?.render?.();
  }

  function isOpen() {
    return !!S.sheet?.isConnected;
  }

  function step(id, title) {
    const card = el("div", "ship-step is-wait");
    card.dataset.step = id;
    const head = el("div", "ship-step-head");
    const mark = el("span", "ship-mark");
    const name = el("span", "ship-step-title", title);
    const note = el("span", "ship-step-note");
    head.append(mark, name, note);
    const body = el("div", "ship-step-body");
    const acts = el("div", "ship-step-actions");
    card.append(head, body, acts);
    const st = {
      id, card, body,
      set(state, text) {
        card.className = "ship-step is-" + state;
        mark.textContent = { wait: "·", run: "", ok: "✓", warn: "!", fail: "✗", skip: "–", ask: "?" }[state] ?? "";
        if (text != null) note.textContent = text;
        st.state = state;
      },
      fill(...nodes) { body.replaceChildren(...nodes.filter(Boolean)); },
      choose(choices) {
        acts.replaceChildren();
        if (st.state !== "fail" && st.state !== "warn") st.set("ask");
        return new Promise((resolve) => {
          const done = (value) => { acts.replaceChildren(); st.autoPick = null; resolve(value); };
          for (const c of choices) acts.append(button(c.label, c.icon, () => done(c.value), c.primary ? "is-primary" : ""));
          const auto = choices.find((c) => c.auto);
          st.autoPick = auto ? () => done(auto.value) : null;
          if (S.auto && auto) setTimeout(() => st.autoPick?.(), 350);
        });
      },
      clearActions() { acts.replaceChildren(); },
    };
    S.steps.push(st);
    S.body?.querySelector(".ship-steps")?.append(card);
    return st;
  }

  async function gate(st, choices) {
    const v = await st.choose(choices);
    if (v === "stop") { st.set("fail", "Stopped"); throw new Stop(); }
    return v;
  }

  async function context() {
    const r = root();
    if (!r) throw new Error("Open a project folder first");
    const top = await git(["rev-parse", "--show-toplevel"], { cwd: r }).catch(() => "");
    if (!top) throw new Error("This folder is not a git repository · use Initialize repository in the Git panel first");
    const ctx = { root: r, top };
    S.ctx = ctx;
    ctx.gh = await window.app.ghReview.repo().catch(() => "");
    const remotes = (await git(["remote"]).catch(() => "")).split("\n").map((x) => x.trim()).filter(Boolean);
    ctx.remote = remotes.includes("origin") ? "origin" : remotes[0] || "";
    ctx.branch = await git(["branch", "--show-current"]).catch(() => "");
    ctx.signed = await invoke("github_status").then((s) => !!s?.signed_in).catch(() => false);
    return ctx;
  }

  async function needGitHub(ctx, st) {
    if (!ctx.gh) {
      st.set("fail", "No GitHub repository");
      st.fill(el("div", "ship-text", "This project is not on GitHub yet. Publish it first, then ship."));
      const v = await st.choose([{ label: "Publish on GitHub…", icon: "github", value: "publish", primary: true }, { label: "Stop", value: "stop" }]);
      if (v !== "publish") throw new Stop();
      await window.app.github?.publish?.();
      ctx.gh = await window.app.ghReview.repo().catch(() => "");
      if (!ctx.gh) throw new Stop();
      const remotes = (await git(["remote"]).catch(() => "")).split("\n").map((x) => x.trim()).filter(Boolean);
      ctx.remote = remotes.includes("origin") ? "origin" : remotes[0] || "";
    }
    if (!ctx.signed) {
      st.set("ask", "Sign in to GitHub");
      st.fill(el("div", "ship-text", "Opening pull requests and following their checks needs you to be signed in to GitHub."));
      const v = await st.choose([{ label: "Sign in", icon: "github", value: "in", primary: true }, { label: "Stop", value: "stop" }]);
      if (v !== "in" || !(await window.app.github?.signIn?.())) throw new Stop();
      ctx.signed = true;
    }
    const info = await gh("info", null, null, ctx.gh);
    ctx.base = info?.default_branch || "main";
    ctx.info = info;
    ctx.owner = ctx.gh.split("/")[0];
  }

  async function changedText(ctx) {
    const parts = [];
    const remoteBase = ctx.remote ? ctx.remote + "/" + ctx.base : "";
    const hasBase = remoteBase && (await git(["rev-parse", "--verify", "-q", remoteBase], { raw: true })).code === 0;
    if (hasBase && ctx.branch && ctx.branch !== ctx.base) {
      const committed = await git(["diff", "--no-color", "-U3", remoteBase + "...HEAD"], { timeout: 60 }).catch(() => "");
      if (committed) parts.push(committed);
    } else {
      const unpushed = await git(["diff", "--no-color", "-U3", "@{u}", "HEAD"], { timeout: 60 }).catch(() => "");
      if (unpushed) parts.push(unpushed);
    }
    const working = await git(["diff", "--no-color", "-U3", "HEAD"], { timeout: 60 }).catch(() => "");
    if (working) parts.push(working);
    const fresh = (await git(["ls-files", "--others", "--exclude-standard"]).catch(() => "")).split("\n").filter(Boolean).slice(0, 12);
    for (const rel of fresh) {
      const text = await window.app.fsx.readText(window.app.fsx.joinPath(ctx.top, rel)).catch(() => null);
      if (text != null && text.length < 30000 && !text.includes("\u0000")) parts.push("New file " + rel + ":\n" + text);
      else parts.push("New file " + rel + " (not shown)");
    }
    return trim(parts.join("\n\n"), 90000);
  }

  async function aheadCount(ctx) {
    const up = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => "");
    if (up) return Number(await git(["rev-list", "--count", up + "..HEAD"]).catch(() => "0")) || 0;
    const remoteBase = ctx.remote ? ctx.remote + "/" + ctx.base : "";
    if (remoteBase && (await git(["rev-parse", "--verify", "-q", remoteBase], { raw: true })).code === 0) {
      return Number(await git(["rev-list", "--count", remoteBase + "..HEAD"]).catch(() => "0")) || 0;
    }
    return Number(await git(["rev-list", "--count", "HEAD"]).catch(() => "0")) || 0;
  }

  async function openPull(ctx) {
    if (!ctx.branch || ctx.branch === ctx.base) return null;
    const list = await gh("find", null, { owner: ctx.owner, branch: ctx.branch }).catch(() => []);
    return (Array.isArray(list) ? list : []).find((p) => p.state === "open") || null;
  }

  async function stepStart(ctx) {
    const st = step("start", "Get ready");
    st.set("run", "Looking at the project…");
    await needGitHub(ctx, st);
    ctx.dirty = (await git(["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean);
    ctx.ahead = await aheadCount(ctx);
    ctx.pull = await openPull(ctx);
    const dirtyFiles = ex()?.openPaths?.().filter((p) => ex().isDirty(p)) || [];
    if (dirtyFiles.length) {
      st.set("ask", dirtyFiles.length + " unsaved " + (dirtyFiles.length === 1 ? "file" : "files"));
      st.fill(el("div", "ship-text", "Some open files have unsaved changes: " + dirtyFiles.map((p) => ex().nameOf?.(p) || p.split(/[\\/]/).pop()).slice(0, 5).join(", ") + ". Save them so they are shipped too?"));
      const v = await gate(st, [{ label: "Save all", icon: "save", value: "save", primary: true, auto: true }, { label: "Leave them out", value: "skip" }, { label: "Stop", value: "stop" }]);
      if (v === "save") {
        for (const p of dirtyFiles) { ex().activate?.(p); await window.app.saveFile?.(); }
        ctx.dirty = (await git(["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean);
      }
    }
    if (!ctx.dirty.length && !ctx.ahead && ctx.branch && ctx.pull) {
      st.set("ok", "Nothing new · pull request #" + ctx.pull.number + " is open");
      return "watch";
    }
    if (!ctx.dirty.length && !ctx.ahead) {
      st.set("ok", "Nothing to ship");
      st.fill(el("div", "ship-text", "There are no changes and no commits that GitHub does not have yet."));
      return "none";
    }
    const bits = [];
    if (ctx.dirty.length) bits.push(ctx.dirty.length + (ctx.dirty.length === 1 ? " changed file" : " changed files"));
    if (ctx.ahead) bits.push(ctx.ahead + (ctx.ahead === 1 ? " commit to send" : " commits to send"));
    st.set("ok", bits.join(" · ") + " · " + ctx.gh);
    return "go";
  }

  function issueList(issues) {
    const list = el("div", "ship-issues");
    for (const it of issues) {
      const row = el("div", "ship-issue is-" + (["high", "medium", "low"].includes(it.severity) ? it.severity : "low"));
      const sev = el("span", "ship-sev", it.severity || "low");
      const where = el("button", "ship-where", (it.file || "") + (it.line ? ":" + it.line : ""));
      where.type = "button";
      where.title = "Open it in the editor";
      where.addEventListener("click", () => openAt(it.file, Number(it.line) || 0));
      const text = el("div", "ship-issue-text", it.problem || "");
      if (it.fix) text.append(el("div", "ship-issue-fix", "Fix: " + it.fix));
      row.append(sev, it.file ? where : el("span"), text);
      list.append(row);
    }
    return list;
  }

  async function stepReview(ctx) {
    const st = step("review", "Review the changes");
    if (!(await aiReady())) { st.set("skip", "No AI model is set up · skipped"); return; }
    for (let round = 1; ; round++) {
      st.set("run", round > 1 ? "Looking again…" : "The AI is reading the changes…");
      st.fill();
      const diff = await changedText(ctx);
      ctx.diff = diff;
      let res = null;
      try {
        res = json(await ask("Review this change before it is pushed and a pull request is opened. Look only for real problems: bugs, crashes, security holes, keys or passwords in the code, data loss, a broken build, leftover debug code. Ignore style and taste. Answer only with JSON, no Markdown: {\"summary\": \"one short sentence on what the change does\", \"issues\": [{\"severity\": \"high|medium|low\", \"file\": \"path/from/the/repo/root\", \"line\": 12, \"problem\": \"what is wrong\", \"fix\": \"how to fix it\"}]}. Use an empty issues list when it is ready to ship.\n\n" + diff));
      } catch (e) {
        st.set("warn", "The review failed: " + errText(e));
        if ((await gate(st, [{ label: "Go on without it", value: "go", primary: true, auto: true }, { label: "Stop", value: "stop" }])) === "go") return;
      }
      if (!res) {
        st.set("warn", "The AI did not answer in a form Cooper understands");
        if ((await gate(st, [{ label: "Go on", value: "go", primary: true, auto: true }, { label: "Try again", value: "again" }, { label: "Stop", value: "stop" }])) === "go") return;
        continue;
      }
      ctx.summary = String(res.summary || "");
      const issues = (Array.isArray(res.issues) ? res.issues : []).filter((x) => x && (x.problem || x.file));
      ctx.issues = issues;
      if (!issues.length) {
        st.set("ok", "No problems found");
        st.fill(ctx.summary ? el("div", "ship-text", ctx.summary) : null);
        return;
      }
      const high = issues.filter((x) => x.severity === "high").length;
      st.set(high ? "fail" : "warn", issues.length + (issues.length === 1 ? " thing to look at" : " things to look at") + (high ? " · " + high + " serious" : ""));
      st.fill(ctx.summary ? el("div", "ship-text", ctx.summary) : null, issueList(issues));
      const choices = [{ label: "Fix with AI", icon: "sparkles", value: "fix", primary: true }, { label: "Go on anyway", value: "go", auto: !high }, { label: "Stop", value: "stop" }];
      if (round > MAX_FIX_ROUNDS) choices.shift();
      const v = await gate(st, choices);
      if (v === "go") { st.set("warn", "Shipped with " + issues.length + " open " + (issues.length === 1 ? "point" : "points")); return; }
      st.set("run", "The AI is fixing it in the AI panel…");
      await fixWithAI("Before this change is shipped, a review found these problems. Fix them in the code, then say briefly what you changed.\n\n" + issues.map((x, i) => (i + 1) + ". [" + (x.severity || "low") + "] " + (x.file ? x.file + (x.line ? ":" + x.line : "") + " · " : "") + x.problem + (x.fix ? " (suggested fix: " + x.fix + ")" : "")).join("\n"), "Fix the review findings before shipping");
      ctx.dirty = (await git(["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean);
    }
  }

  async function stepChecks(ctx) {
    const st = step("checks", "Run the project's checks");
    const V = window.app.aiVerify;
    if (!V) { st.set("skip", "Not available"); return; }
    if (!V.trusted()) { st.set("skip", "This folder is not trusted, so Cooper runs no commands in it"); return; }
    const checks = await V.detect(ctx.top);
    if (!checks.length) {
      st.set("skip", "No tests or checks found");
      st.fill(el("div", "ship-text", "Cooper looks for test, lint and type-check scripts (package.json, Cargo, Go, Python, Makefile). You can list your own in .cooper/checks.json."));
      return;
    }
    for (let round = 1; ; round++) {
      st.set("run", "Running " + checks.length + (checks.length === 1 ? " check" : " checks") + "…");
      const card = V.card({ checks, results: [], running: true, round });
      st.fill(card.el);
      const got = [];
      const results = await V.run(ctx.top, checks, { onResult: (r) => { got.push(r); card.set({ checks, results: got.slice(), running: got.length < checks.length, round }); } });
      card.set({ checks, results, running: false, round, final: true });
      ctx.checkResults = results;
      const failed = results.filter((r) => !r.ok);
      if (!failed.length) { st.set("ok", "All " + results.length + " pass"); return; }
      st.set("fail", failed.length + " of " + results.length + " fail");
      const choices = [{ label: "Fix with AI", icon: "sparkles", value: "fix", primary: true }, { label: "Run again", icon: "refresh", value: "again" }, { label: "Go on anyway", value: "go" }, { label: "Stop", value: "stop" }];
      if (round > MAX_FIX_ROUNDS) choices.shift();
      const v = await gate(st, choices);
      if (v === "go") { st.set("warn", failed.length + " failing · shipped anyway"); return; }
      if (v === "fix") {
        st.set("run", "The AI is fixing it in the AI panel…");
        await fixWithAI(V.report(results, round), "Fix the failing checks before shipping");
      }
    }
  }

  function branchName(text) {
    const s = String(text || "").trim().split("\n")[0].replace(/[`'"]/g, "").toLowerCase()
      .replace(/[^a-z0-9/._-]+/g, "-").replace(/-+/g, "-").replace(/\/+/g, "/").replace(/^[-/.]+|[-/.]+$/g, "").replace(/\.\.+/g, ".").slice(0, 60);
    return s && !s.endsWith(".lock") ? s : "";
  }

  async function stepBranch(ctx) {
    const st = step("branch", "Branch");
    if (ctx.branch && ctx.branch !== ctx.base) { st.set("ok", "On " + ctx.branch); return; }
    st.set("run", "Thinking of a name…");
    let name = "";
    if (await aiReady()) {
      name = branchName(await ask("Suggest a short git branch name for this change: lowercase words joined with hyphens, at most five words, with a prefix such as fix/, feat/, docs/ or chore/ when one fits. Answer with the name only.\n\n" + trim(ctx.diff || (await changedText(ctx)), 20000)).catch(() => ""));
    }
    if (!name) { const d = new Date(); name = "ship-" + d.toISOString().slice(0, 10) + "-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0"); }
    for (;;) {
      st.set("ask", ctx.branch ? "You are on " + ctx.base + " · a pull request needs its own branch" : "No branch is checked out");
      const input = el("input", "modal-field themed-input ship-input");
      input.value = name;
      input.spellcheck = false;
      st.fill(el("div", "ship-text", "New branch for these changes:"), input);
      const v = await gate(st, [{ label: "Create branch", icon: "branch", value: "make", primary: true, auto: true }, { label: "Stop", value: "stop" }]);
      if (v !== "make") continue;
      name = branchName(input.value) || name;
      const ok = await git(["check-ref-format", "--branch", name], { raw: true });
      if (ok.code !== 0) { toast("\"" + name + "\" cannot be a branch name", "warn"); continue; }
      const made = await git(["switch", "-c", name], { raw: true });
      if (made.code !== 0) { toast(errText((made.stderr || made.stdout).trim()), "err", 7000); continue; }
      ctx.branch = name;
      st.set("ok", "Created " + name);
      st.fill();
      await window.app.scm?.refresh?.();
      return;
    }
  }

  async function identity() {
    const name = await git(["config", "user.name"]).catch(() => "");
    const mail = await git(["config", "user.email"]).catch(() => "");
    if (name && mail) return true;
    const who = await window.ui.prompt("Your name for commits (saved in git's global settings)", name, "Next");
    if (!who) return false;
    const email = await window.ui.prompt("Your e-mail for commits", mail, "Save");
    if (!email) return false;
    await git(["config", "--global", "user.name", who]);
    await git(["config", "--global", "user.email", email]);
    return true;
  }

  async function writeMessage(ctx) {
    if (await aiReady()) {
      const text = await chat()?.commitMessage?.(trim(await git(["diff", "--no-color", "--stat", "--patch", "-U2", "HEAD"], { timeout: 60 }).catch(() => "") + "\n" + (await git(["ls-files", "--others", "--exclude-standard"]).catch(() => "")), 60000)).catch(() => "");
      if (text && text.trim()) return text.trim();
    }
    const files = ctx.dirty.map((l) => l.slice(3).trim()).filter(Boolean);
    return "Update " + (files.length === 1 ? files[0] : files.length + " files");
  }

  async function commitAll(ctx, st, label) {
    ctx.dirty = (await git(["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean);
    if (!ctx.dirty.length) { st.set("skip", "Nothing new to commit"); return false; }
    st.set("run", "Writing the commit message…");
    const msg = el("textarea", "modal-field themed-input ship-message");
    msg.rows = 4;
    msg.value = await writeMessage(ctx);
    const files = el("div", "ship-files", ctx.dirty.length + (ctx.dirty.length === 1 ? " file: " : " files: ") + ctx.dirty.map((l) => l.slice(3).trim()).slice(0, 6).join(", ") + (ctx.dirty.length > 6 ? " …" : ""));
    st.set("ask", "Commit " + ctx.dirty.length + (ctx.dirty.length === 1 ? " file" : " files"));
    st.fill(files, msg);
    for (;;) {
      const v = await gate(st, [{ label: label || "Commit", icon: "check", value: "commit", primary: true, auto: true }, { label: "Stop", value: "stop" }]);
      if (v !== "commit") continue;
      if (!msg.value.trim()) { toast("Write a commit message first", "warn"); msg.focus(); continue; }
      if (!(await identity())) continue;
      st.set("run", "Committing…");
      await git(["add", "-A"]);
      const r = await git(["commit", "-F", "-"], { input: msg.value.trim(), timeout: 300, raw: true });
      if (r.code !== 0) { st.set("fail", "git refused the commit"); st.fill(el("pre", "ship-pre", (r.stderr || r.stdout).trim().slice(-2000))); continue; }
      st.set("ok", msg.value.trim().split("\n")[0]);
      st.fill();
      await window.app.scm?.refresh?.();
      return true;
    }
  }

  async function stepCommit(ctx) {
    const st = step("commit", "Commit");
    await commitAll(ctx, st);
  }

  async function pushNow(ctx, st) {
    for (;;) {
      st.set("run", "Sending " + ctx.branch + " to GitHub…");
      const up = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => "");
      const args = up && up.endsWith("/" + ctx.branch) ? ["push"] : ["push", "-u", ctx.remote || "origin", ctx.branch];
      const r = await git(args, { timeout: 300, raw: true });
      if (r.code === 0) {
        ctx.sha = await git(["rev-parse", "HEAD"]).catch(() => "");
        st.set("ok", "Sent to " + (ctx.remote || "origin") + "/" + ctx.branch);
        st.fill();
        await window.app.scm?.refresh?.();
        return;
      }
      const text = (r.stderr || r.stdout || "").trim();
      st.set("fail", /rejected|non-fast-forward|fetch first/i.test(text) ? "GitHub has newer commits on this branch" : "The push failed");
      st.fill(el("pre", "ship-pre", text.slice(-1500)));
      const choices = [{ label: "Try again", icon: "refresh", value: "again", primary: true }, { label: "Stop", value: "stop" }];
      if (/rejected|non-fast-forward|fetch first/i.test(text)) choices.unshift({ label: "Pull and try again", icon: "arrow-down", value: "pull", primary: true });
      const v = await gate(st, choices);
      if (v === "pull") {
        const p = await git(["pull", "--no-rebase", "--no-edit", ctx.remote || "origin", ctx.branch], { timeout: 300, raw: true });
        if (p.code !== 0) { toast("The pull stopped: " + errText((p.stderr || p.stdout).trim().split("\n").slice(-2).join(" ")), "err", 9000); }
      }
    }
  }

  async function stepPush(ctx) {
    const st = step("push", "Send to GitHub");
    await pushNow(ctx, st);
  }

  async function prText(ctx) {
    const remoteBase = (ctx.remote || "origin") + "/" + ctx.base;
    const commits = await git(["log", "--format=%s%n%b%n---", remoteBase + "..HEAD"]).catch(() => git(["log", "--format=%s", "-n", "15"]).catch(() => ""));
    const stat = await git(["diff", "--stat", remoteBase + "...HEAD"]).catch(() => "");
    const checks = (ctx.checkResults || []).map((r) => (r.ok ? "passed: " : "failed: ") + r.name + " (" + r.command + ")").join("\n");
    const subjects = commits.split("\n---").map((b) => b.trim().split("\n")[0]).filter(Boolean);
    const fallback = { title: subjects[subjects.length - 1] || ctx.branch, body: subjects.length > 1 ? subjects.slice().reverse().map((x) => "- " + x).join("\n") : "" };
    if (!(await aiReady())) return fallback;
    const res = json(await ask("Write the title and description of a GitHub pull request for this change. Answer only with JSON: {\"title\": \"short title, at most 70 characters, no trailing period\", \"body\": \"Markdown\"}. The body has these sections: '## What changed' (a few bullets), '## Why' (only if the commits or code make it clear), '## How it was tested' (from the check results below; say plainly if nothing was run). Do not invent facts.\n\nCommits:\n" + trim(commits, 8000) + "\n\nFiles:\n" + trim(stat, 4000) + "\n\nCheck results:\n" + (checks || "no checks were run") + "\n\nReview summary: " + (ctx.summary || "none") + "\n\nDiff:\n" + trim(ctx.diff || "", 40000)).catch(() => ""));
    return res && res.title ? { title: String(res.title).slice(0, 120), body: String(res.body || "") } : fallback;
  }

  async function stepPull(ctx) {
    const st = step("pull", "Pull request");
    ctx.pull = ctx.pull || (await openPull(ctx));
    if (ctx.pull) { st.set("ok", "#" + ctx.pull.number + " is updated"); return ctx.pull; }
    st.set("run", "Writing the title and description…");
    const text = await prText(ctx);
    const title = el("input", "modal-field themed-input ship-input");
    title.value = text.title;
    const body = el("textarea", "modal-field themed-input ship-message ship-pr-body");
    body.rows = 8;
    body.value = text.body;
    const base = el("input", "modal-field themed-input ship-input");
    base.value = ctx.base;
    const draftWrap = el("label", "ship-check");
    const draft = el("input");
    draft.type = "checkbox";
    draftWrap.append(draft, document.createTextNode(" Open it as a draft"));
    const row = (label, input) => { const f = el("label", "ship-field"); f.append(el("span", "ship-label", label), input); return f; };
    st.set("ask", ctx.branch + " → " + ctx.base);
    st.fill(row("Title", title), row("Into", base), row("Description", body), draftWrap);
    for (;;) {
      const v = await gate(st, [{ label: "Open pull request", icon: "pull", value: "open", primary: true, auto: true }, { label: "Stop", value: "stop" }]);
      if (v !== "open") continue;
      if (!title.value.trim()) { toast("Give the pull request a title", "warn"); title.focus(); continue; }
      st.set("run", "Opening the pull request…");
      try {
        const pr = await gh("create", null, { title: title.value.trim(), head: ctx.branch, base: base.value.trim() || ctx.base, body: body.value, draft: draft.checked });
        ctx.pull = pr;
        st.set("ok", "#" + pr.number + " " + pr.title);
        const link = el("button", "ship-link", pr.html_url);
        link.type = "button";
        link.addEventListener("click", () => openUrl(pr.html_url));
        st.fill(link);
        return pr;
      } catch (e) {
        st.set("fail", "GitHub did not open it");
        st.fill(el("div", "ship-text", errText(e)), row("Title", title), row("Into", base), row("Description", body), draftWrap);
      }
    }
  }

  function compact(steps) {
    steps.classList.add("is-compact");
    for (const card of steps.querySelectorAll(".ship-step")) {
      const head = card.querySelector(".ship-step-head");
      if (!head || head.dataset.toggle) continue;
      head.dataset.toggle = "1";
      head.title = "Show or hide the details";
      head.addEventListener("click", () => card.classList.toggle("is-shown"));
    }
  }

  async function ship() {
    if (S.running) { open(); return; }
    mount();
    if (!S.body) return;
    S.running = true;
    S.steps = [];
    S.body.replaceChildren();
    const steps = el("div", "ship-steps");
    S.body.append(steps);
    const watchBox = el("div", "ship-watch");
    S.body.append(watchBox);
    try {
      const ctx = await context();
      const go = await stepStart(ctx);
      if (go === "go") {
        await stepReview(ctx);
        await stepChecks(ctx);
        await stepBranch(ctx);
        await stepCommit(ctx);
        await stepPush(ctx);
        await stepPull(ctx);
      }
      if (ctx.pull) {
        if (go === "go") compact(steps);
        follow({ gh: ctx.gh, number: ctx.pull.number, branch: ctx.branch, root: ctx.root, base: ctx.base, remote: ctx.remote, title: ctx.pull.title, url: ctx.pull.html_url });
        await poll(true);
      }
    } catch (e) {
      if (!(e instanceof Stop)) {
        const st = S.steps[S.steps.length - 1] || step("error", "Ship");
        st.set("fail", errText(e));
      }
    } finally {
      S.running = false;
      window.app.scm?.render?.();
      paintStatus();
    }
  }

  function open() {
    mount();
    if (!S.body) return;
    if (!S.running && !S.body.querySelector(".ship-steps")) {
      S.body.replaceChildren(el("div", "ship-steps"), el("div", "ship-watch"));
      if (S.watch && sameRepo()) {
        poll(true);
      } else {
        const intro = el("div", "ship-intro");
        intro.append(el("div", "ship-text", "Ship reviews your changes, runs the project's checks, commits, sends them to GitHub and opens a pull request. Then it follows the pull request's checks and comments until you merge it."));
        intro.append(button("Ship my changes", "ship", ship, "is-primary"));
        S.body.querySelector(".ship-steps").append(intro);
      }
    }
  }

  function sameRepo() {
    return !!S.watch && S.watch.root === root();
  }

  function saveWatch() {
    try {
      const all = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
      if (S.watch) all[S.watch.root] = S.watch;
      localStorage.setItem(WATCH_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  function dropWatch() {
    try {
      const all = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
      if (S.watch) delete all[S.watch.root];
      localStorage.setItem(WATCH_KEY, JSON.stringify(all));
    } catch (_) {}
    S.watch = null;
    S.view = null;
    clearTimeout(S.timer);
    paintStatus();
  }

  function loadWatch() {
    try {
      const all = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
      S.watch = all[root()] || null;
    } catch (_) { S.watch = null; }
    S.view = null;
    S.seen = null;
    paintStatus();
    schedule(2000);
  }

  function follow(w) {
    S.watch = { ...w, since: Date.now() };
    S.seen = null;
    saveWatch();
    paintStatus();
  }

  function schedule(ms) {
    clearTimeout(S.timer);
    if (!S.watch) return;
    S.timer = setTimeout(() => poll(false), ms ?? (isOpen() ? FAST_MS : SLOW_MS));
  }

  function summarize(view) {
    const runs = view.checks.runs;
    const failed = runs.filter((r) => r.bad);
    const pending = runs.filter((r) => r.pending);
    return { failed: failed.length, pending: pending.length, total: runs.length, state: view.pull.merged ? "merged" : view.pull.state, comments: view.threads.filter((t) => !t.resolved).length + view.talk.length, sha: view.pull.head?.sha || "" };
  }

  function notify(title, body) {
    window.app.aiKit?.notify?.(title, body, true, "aiNotify");
  }

  function compareAndTell(prev, now) {
    if (!prev) return;
    const n = "#" + (S.watch?.number || "");
    if (now.state === "merged" && prev.state !== "merged") { notify("Pull request " + n + " is merged", S.watch?.title || ""); return; }
    if (prev.pending && !now.pending && now.total) {
      if (now.failed) notify("Checks failed on " + n, now.failed + " of " + now.total + " failed · open Ship in Cooper to see why");
      else notify("Checks passed on " + n, "All " + now.total + " passed");
    }
    if (now.comments > prev.comments) notify("New comment on " + n, "Open Ship in Cooper to answer it");
  }

  function checkRuns(raw) {
    const out = [];
    for (const c of raw?.check_runs || []) {
      const pending = c.status !== "completed";
      const bad = !pending && ["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"].includes(c.conclusion);
      const run = /\/actions\/runs\/(\d+)/.exec(c.details_url || c.html_url || "")?.[1];
      out.push({ kind: "check", id: c.id, name: c.name, pending, bad, conclusion: pending ? c.status : c.conclusion, url: c.html_url || c.details_url, run: run ? Number(run) : 0, actions: (c.app?.slug || "") === "github-actions" || /\/actions\/runs\//.test(c.details_url || c.html_url || ""), summary: c.output?.summary || c.output?.title || "" });
    }
    for (const s of raw?.statuses || []) {
      out.push({ kind: "status", id: s.id, name: s.context, pending: s.state === "pending", bad: s.state === "failure" || s.state === "error", conclusion: s.state, url: s.target_url, summary: s.description || "" });
    }
    return out;
  }

  async function threadsOf(w, comments) {
    if (!comments.length) return new Map();
    const [owner, name] = w.gh.split("/");
    const q = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{id isResolved comments(first:1){nodes{databaseId}}}}}}}";
    try {
      const data = await gh("graphql", null, { query: q, variables: { owner, name, number: w.number } }, w.gh);
      const map = new Map();
      for (const t of data?.repository?.pullRequest?.reviewThreads?.nodes || []) {
        const first = t.comments?.nodes?.[0]?.databaseId;
        if (first) map.set(first, { id: t.id, resolved: !!t.isResolved });
      }
      return map;
    } catch (_) { return new Map(); }
  }

  async function poll(now) {
    if (S.polling) { S.again = S.again || !!now; return; }
    if (!S.watch) return;
    if (!sameRepo()) { schedule(); return; }
    S.polling = true;
    const w = S.watch;
    try {
      const pull = await gh("pull", w.number, null, w.gh);
      if (S.infoFor !== w.gh) { S.info = await gh("info", null, null, w.gh).catch(() => null); S.infoFor = w.gh; }
      const sha = pull.head?.sha || "";
      const [checksRaw, talkRaw] = await Promise.all([
        sha ? gh("checks", null, { sha }, w.gh).catch(() => ({ check_runs: [], statuses: [] })) : Promise.resolve({ check_runs: [], statuses: [] }),
        gh("comments", w.number, null, w.gh).catch(() => ({ review_comments: [], comments: [], reviews: [] })),
      ]);
      const inline = talkRaw.review_comments || [];
      const roots = inline.filter((c) => !c.in_reply_to_id);
      const threadInfo = await threadsOf(w, roots);
      const threads = roots.map((c) => ({ root: c, replies: inline.filter((r) => r.in_reply_to_id === c.id), node: threadInfo.get(c.id)?.id || "", resolved: !!threadInfo.get(c.id)?.resolved }));
      const me = window.app.github?.state?.().login || "";
      const talk = (talkRaw.comments || []).filter((c) => c.user?.login !== me && !/\[bot\]$/.test(c.user?.login || ""));
      const reviews = (talkRaw.reviews || []).filter((r) => r.state && r.state !== "COMMENTED" && r.state !== "PENDING");
      const latest = new Map();
      for (const r of reviews) latest.set(r.user?.login, r);
      const view = { pull, checks: { runs: checkRuns(checksRaw) }, threads, talk, reviews: [...latest.values()], local: await localState(w) };
      const sum = summarize(view);
      compareAndTell(S.seen, sum);
      S.seen = sum;
      S.view = view;
      w.title = pull.title;
      w.url = pull.html_url;
      saveWatch();
      if (isOpen() && !S.running) drawWatch();
      else if (isOpen()) drawWatch();
      paintStatus();
    } catch (e) {
      if (now && isOpen()) {
        const box = S.body?.querySelector(".ship-watch");
        if (box) box.replaceChildren(el("div", "ship-text is-err", "Could not read pull request #" + w.number + ": " + errText(e)));
      }
    } finally {
      S.polling = false;
      const v = S.view;
      if (S.again) { S.again = false; setTimeout(() => poll(true), 0); }
      else if (v && (v.pull.merged || v.pull.state === "closed")) { clearTimeout(S.timer); }
      else schedule();
    }
  }

  async function localState(w) {
    const branch = await git(["branch", "--show-current"], { cwd: w.root }).catch(() => "");
    const dirty = (await git(["status", "--porcelain"], { cwd: w.root }).catch(() => "")).split("\n").filter(Boolean).length;
    const conflicts = (await git(["diff", "--name-only", "--diff-filter=U"], { cwd: w.root }).catch(() => "")).split("\n").filter(Boolean);
    const merging = (await git(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: w.root, raw: true }).catch(() => ({ code: 1 }))).code === 0;
    const ahead = await git(["rev-list", "--count", "@{u}..HEAD"], { cwd: w.root }).then(Number).catch(() => 0);
    return { branch, dirty, conflicts, merging, ahead: ahead || 0, onBranch: branch === w.branch };
  }

  function section(title, iconName, state) {
    const box = el("div", "ship-sec" + (state ? " is-" + state : ""));
    const head = el("div", "ship-sec-head");
    head.innerHTML = icon(iconName, 13);
    head.append(el("span", "ship-sec-title", title));
    box.append(head);
    return box;
  }

  function drawWatch() {
    const box = S.body?.querySelector(".ship-watch");
    const v = S.view;
    const w = S.watch;
    if (!box || !v || !w) return;
    const keepScroll = S.body.scrollTop;
    box.replaceChildren();
    const p = v.pull;
    const head = el("div", "ship-pr");
    const title = el("button", "ship-pr-title");
    title.type = "button";
    title.title = "Open on GitHub";
    title.innerHTML = icon("pull", 14);
    title.append(el("span", null, "#" + p.number + " " + (p.title || "")));
    title.addEventListener("click", () => openUrl(p.html_url));
    const state = p.merged ? "Merged" : p.state === "closed" ? "Closed" : p.draft ? "Draft" : "Open";
    head.append(title, el("span", "ship-badge is-" + state.toLowerCase(), state));
    const refresh = el("button", "icon-btn ship-refresh");
    refresh.type = "button";
    refresh.title = "Check GitHub now";
    refresh.innerHTML = icon("refresh", 13);
    let pressed = false;
    refresh.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; pressed = true; poll(true); });
    refresh.addEventListener("click", () => { if (!pressed) poll(true); pressed = false; });
    head.append(refresh);
    box.append(head, el("div", "ship-sub", (p.head?.ref || w.branch) + " → " + (p.base?.ref || w.base)));
    if (p.merged || p.state === "closed") {
      box.append(doneSection(v));
    } else {
      box.append(checksSection(v), talkSection(v), localSection(v), mergeSection(v));
    }
    S.body.scrollTop = keepScroll;
  }

  function checksSection(v) {
    const runs = v.checks.runs;
    const failed = runs.filter((r) => r.bad);
    const pending = runs.filter((r) => r.pending);
    const sec = section(!runs.length ? "Checks · none on GitHub" : failed.length ? "Checks · " + failed.length + " of " + runs.length + " failed" : pending.length ? "Checks · " + pending.length + " running" : "Checks · all " + runs.length + " passed", "flask", !runs.length ? "" : failed.length ? "fail" : pending.length ? "run" : "ok");
    if (!runs.length) { sec.append(el("div", "ship-text", "This repository has no GitHub Actions or other checks for this pull request.")); return sec; }
    for (const r of runs) {
      const row = el("div", "ship-run" + (r.bad ? " is-fail" : r.pending ? " is-run" : " is-ok"));
      row.append(el("span", "ship-mark", r.bad ? "✗" : r.pending ? "" : "✓"));
      const name = el("button", "ship-run-name", r.name);
      name.type = "button";
      name.title = "Open on GitHub";
      name.addEventListener("click", () => openUrl(r.url));
      row.append(name, el("span", "ship-run-state", r.conclusion || ""));
      sec.append(row);
      if (r.bad) {
        const acts = el("div", "ship-row-actions");
        const explained = S.explain.get(r.id);
        if (explained) {
          const out = el("div", "ship-explain");
          out.append(el("div", "ship-text", explained.text));
          sec.append(out);
        }
        acts.append(button(explained ? "Explain again" : "Why did it fail?", "sparkles", () => explainRun(r)));
        acts.append(button("Fix with AI", "sparkles", () => fixRun(r), "is-primary"));
        if (r.run) acts.append(button("Run again", "refresh", () => rerun(r)));
        sec.append(acts);
      }
    }
    return sec;
  }

  async function logOf(r) {
    if (r.kind === "check" && r.actions) {
      try { return String((await gh("job_log", null, { id: r.id }, S.watch.gh)).text || ""); } catch (e) { return "(Cooper could not read the log: " + errText(e) + ")\n" + (r.summary || ""); }
    }
    return r.summary || "(this check does not share a log)";
  }

  function tail(log, lines = 160) {
    const clean = String(log || "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, "");
    return clean.split("\n").slice(-lines).join("\n");
  }

  async function busyDo(name, fn) {
    if (S.busy) return;
    S.busy = name;
    paintBusy();
    try { await fn(); } catch (e) { if (!(e instanceof Stop)) toast(errText(e), "err", 8000); } finally { S.busy = ""; paintBusy(); }
  }

  function paintBusy() {
    S.sheet?.classList.toggle("is-busy", !!S.busy);
    const note = S.sheet?.querySelector(".ship-busy");
    if (S.busy && S.sheet) {
      const n = note || el("div", "ship-busy");
      n.textContent = S.busy;
      if (!note) S.sheet.querySelector(".ship-head")?.after(n);
    } else note?.remove();
  }

  function explainRun(r) {
    return busyDo("Reading the log of " + r.name + "…", async () => {
      const log = tail(await logOf(r));
      if (!(await aiReady())) { S.explain.set(r.id, { text: log.split("\n").slice(-25).join("\n") }); drawWatch(); return; }
      const text = await ask("A check called \"" + r.name + "\" failed on GitHub for a pull request. Here is the end of its log. Explain in two or three plain sentences what failed and the most likely cause, for someone who is not an expert. No Markdown.\n\n" + log);
      S.explain.set(r.id, { text: text.trim(), log });
      drawWatch();
    });
  }

  function fixRun(r) {
    return busyDo("The AI is fixing " + r.name + "…", async () => {
      const log = S.explain.get(r.id)?.log || tail(await logOf(r));
      await ensureBranch();
      await fixWithAI("The check \"" + r.name + "\" failed on GitHub for pull request #" + S.watch.number + " (branch " + S.watch.branch + "). Find the cause in this project and fix it in the code (not by weakening the check, unless the check itself is wrong). When you are done, say what you changed in one or two sentences.\n\nEnd of the log:\n```\n" + log + "\n```", "Fix the failing check " + r.name);
      await poll(true);
    });
  }

  function rerun(r) {
    return busyDo("Asking GitHub to run it again…", async () => {
      await gh("rerun", null, { run_id: r.run }, S.watch.gh);
      toast("GitHub runs the failed jobs again", "ok");
      setTimeout(() => poll(true), 3000);
    });
  }

  async function ensureBranch() {
    const w = S.watch;
    const branch = await git(["branch", "--show-current"], { cwd: w.root }).catch(() => "");
    if (branch === w.branch) return;
    const dirty = (await git(["status", "--porcelain"], { cwd: w.root }).catch(() => "")).trim();
    if (dirty) throw new Error("You are on " + (branch || "no branch") + " with unsaved work. Commit or stash it, then switch to " + w.branch + " to change this pull request.");
    const ok = await window.ui.confirm("This pull request is on the branch " + w.branch + ", but you are on " + (branch || "no branch") + ". Switch to " + w.branch + "?", "Switch");
    if (!ok) throw new Stop();
    await git(["switch", w.branch], { cwd: w.root });
    await window.app.scm?.refresh?.();
    await ex()?.reload?.(ex()?.openPaths?.() || []);
  }

  function talkSection(v) {
    const open = v.threads.filter((t) => !t.resolved);
    const changes = v.reviews.filter((r) => r.state === "CHANGES_REQUESTED");
    const approved = v.reviews.filter((r) => r.state === "APPROVED");
    const count = open.length + v.talk.length;
    const sec = section(count ? "Comments · " + count + " to look at" : "Comments · none open", "comment", changes.length ? "fail" : count ? "warn" : approved.length ? "ok" : "");
    for (const r of approved) sec.append(el("div", "ship-review is-ok", "✓ " + (r.user?.login || "Someone") + " approved"));
    for (const r of changes) sec.append(el("div", "ship-review is-fail", "✗ " + (r.user?.login || "Someone") + " asked for changes" + (r.body ? ": " + r.body.split("\n")[0].slice(0, 160) : "")));
    for (const t of open) sec.append(threadCard(t));
    for (const c of v.talk.slice(-5)) sec.append(talkCard(c));
    if (!count && !v.reviews.length) sec.append(el("div", "ship-text", "No comments yet. Cooper tells you when someone writes one."));
    return sec;
  }

  function threadCard(t) {
    const c = t.root;
    const card = el("div", "ship-comment");
    const top = el("div", "ship-comment-head");
    top.append(el("span", "ship-who", "@" + (c.user?.login || "?")));
    const line = c.line || c.original_line || 0;
    const where = el("button", "ship-where", (c.path || "") + (line ? ":" + line : ""));
    where.type = "button";
    where.title = "Open it in the editor";
    where.addEventListener("click", () => openAt(c.path, line));
    top.append(where);
    card.append(top, el("div", "ship-comment-body", c.body || ""));
    for (const r of t.replies.slice(-2)) card.append(el("div", "ship-reply", "@" + (r.user?.login || "?") + ": " + (r.body || "")));
    const draft = S.drafts.get(c.id);
    if (draft != null) {
      const box = el("textarea", "modal-field themed-input ship-message");
      box.rows = 3;
      box.value = draft;
      box.addEventListener("input", () => S.drafts.set(c.id, box.value));
      card.append(box);
      const acts = el("div", "ship-row-actions");
      acts.append(button("Send reply", "check", () => sendReply(t, box.value), "is-primary"), button("Cancel", null, () => { S.drafts.delete(c.id); drawWatch(); }));
      card.append(acts);
      return card;
    }
    const acts = el("div", "ship-row-actions");
    acts.append(button("Fix with AI", "sparkles", () => fixComment(t), "is-primary"), button("Reply", "comment", () => draftReply(t)));
    if (t.node) acts.append(button("Resolve", "check", () => resolve(t)));
    card.append(acts);
    return card;
  }

  function talkCard(c) {
    const card = el("div", "ship-comment");
    const top = el("div", "ship-comment-head");
    top.append(el("span", "ship-who", "@" + (c.user?.login || "?")));
    card.append(top, el("div", "ship-comment-body", c.body || ""));
    const acts = el("div", "ship-row-actions");
    acts.append(button("Fix with AI", "sparkles", () => fixTalk(c), "is-primary"));
    card.append(acts);
    return card;
  }

  function fixComment(t) {
    const c = t.root;
    return busyDo("The AI is working on the comment…", async () => {
      await ensureBranch();
      await fixWithAI("A reviewer commented on pull request #" + S.watch.number + " at " + (c.path || "?") + (c.line ? " line " + c.line : "") + ":\n\n> " + String(c.body || "").split("\n").join("\n> ") + "\n\nThe code they commented on:\n```diff\n" + (c.diff_hunk || "") + "\n```\n\nMake the change they ask for. If you think the request is wrong, change nothing and explain why. End with one or two sentences on what you did.", "Answer the review comment of @" + (c.user?.login || "?"));
      await draftReply(t, true);
    });
  }

  function fixTalk(c) {
    return busyDo("The AI is working on the comment…", async () => {
      await ensureBranch();
      await fixWithAI("Someone commented on pull request #" + S.watch.number + ":\n\n> " + String(c.body || "").split("\n").join("\n> ") + "\n\nIf it asks for a change in the code, make it. If not, change nothing and explain. End with one or two sentences on what you did.", "Answer the comment of @" + (c.user?.login || "?"));
      await poll(true);
    });
  }

  function lastAnswer() {
    const list = chat()?.history?.() || [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.role !== "assistant") continue;
      const text = typeof m.content === "string" ? m.content : (m.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
      if (text.trim()) return text.trim();
    }
    return "";
  }

  async function draftReply(t, afterFix) {
    const c = t.root;
    let text = "";
    if (await aiReady()) {
      const did = afterFix ? lastAnswer() : "";
      text = (await ask("Write a short, friendly reply (one to three sentences, no Markdown headings) to this code review comment" + (did ? ", saying what was changed. What was done:\n" + trim(did, 3000) : "") + ".\n\nComment by @" + (c.user?.login || "?") + " on " + (c.path || "") + ":\n" + (c.body || "")).catch(() => "")).trim();
    }
    S.drafts.set(c.id, text || (afterFix ? "Done, thanks!" : ""));
    drawWatch();
  }

  function sendReply(t, text) {
    return busyDo("Sending the reply…", async () => {
      if (!String(text || "").trim()) { toast("Write the reply first", "warn"); return; }
      await gh("reply", S.watch.number, { id: t.root.id, body: text.trim() }, S.watch.gh);
      S.drafts.delete(t.root.id);
      toast("Reply sent", "ok");
      await poll(true);
    });
  }

  function resolve(t) {
    return busyDo("Resolving the conversation…", async () => {
      await gh("graphql", null, { query: "mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id isResolved}}}", variables: { id: t.node } }, S.watch.gh);
      toast("Conversation resolved", "ok");
      await poll(true);
    });
  }

  function localSection(v) {
    const l = v.local;
    if (!l.onBranch) {
      const sec = section("Your copy", "branch", "");
      sec.append(el("div", "ship-text", "You are on " + (l.branch || "no branch") + ". The pull request is on " + S.watch.branch + "."));
      const acts = el("div", "ship-row-actions");
      acts.append(button("Switch to " + S.watch.branch, "branch", () => busyDo("Switching…", async () => { await ensureBranch(); await poll(true); })));
      sec.append(acts);
      return sec;
    }
    if (l.merging || l.conflicts.length) return conflictSection(v);
    if (!l.dirty && !l.ahead) return el("span");
    const sec = section(l.dirty ? l.dirty + " unsent " + (l.dirty === 1 ? "change" : "changes") : l.ahead + " unsent " + (l.ahead === 1 ? "commit" : "commits"), "arrow-up", "warn");
    sec.append(el("div", "ship-text", "These are on your computer but not in the pull request yet."));
    const acts = el("div", "ship-row-actions");
    acts.append(button("Send the changes", "ship", sendChanges, "is-primary"));
    sec.append(acts);
    return sec;
  }

  function sendChanges() {
    return busyDo("Sending the changes…", async () => {
      await ensureBranch();
      const w = S.watch;
      const ctx = { root: w.root, top: w.root, gh: w.gh, branch: w.branch, base: w.base, remote: w.remote || "origin", owner: w.gh.split("/")[0] };
      S.ctx = ctx;
      ctx.dirty = (await git(["status", "--porcelain"]).catch(() => "")).split("\n").filter(Boolean);
      const steps = S.body?.querySelector(".ship-steps");
      if (steps) steps.replaceChildren();
      S.steps = [];
      if (ctx.dirty.length) await commitAll(ctx, step("commit", "Commit the fix"), "Commit");
      await pushNow(ctx, step("push", "Send to GitHub"));
      await poll(true);
    });
  }

  function conflictSection(v) {
    const l = v.local;
    const sec = section(l.conflicts.length ? "Conflicts in " + l.conflicts.length + (l.conflicts.length === 1 ? " file" : " files") : "Finish the merge", "warning", l.conflicts.length ? "fail" : "warn");
    for (const f of l.conflicts) {
      const b = el("button", "ship-where", f);
      b.type = "button";
      b.addEventListener("click", () => openAt(f, 0));
      sec.append(b);
    }
    const acts = el("div", "ship-row-actions");
    if (l.conflicts.length) acts.append(button("Resolve with AI", "sparkles", () => resolveConflicts(l.conflicts), "is-primary"));
    acts.append(button(l.conflicts.length ? "I fixed them · finish" : "Finish and send", "check", finishMerge, l.conflicts.length ? "" : "is-primary"), button("Cancel the merge", "x", abortMerge));
    sec.append(acts);
    return sec;
  }

  function updateBranch(v) {
    return busyDo("Bringing " + (v.pull.base?.ref || "the main branch") + " into this branch…", async () => {
      await ensureBranch();
      const w = S.watch;
      const base = v.pull.base?.ref || w.base;
      const remote = w.remote || "origin";
      const dirty = (await git(["status", "--porcelain"], { cwd: w.root }).catch(() => "")).trim();
      if (dirty) throw new Error("Commit or send your local changes first, then update the branch.");
      const f = await git(["fetch", remote, base], { cwd: w.root, timeout: 300, raw: true });
      if (f.code !== 0) throw new Error((f.stderr || f.stdout).trim().split("\n").slice(-2).join(" "));
      if (!(await identity())) return;
      const m = await git(["merge", "--no-edit", remote + "/" + base], { cwd: w.root, timeout: 300, raw: true });
      await window.app.scm?.refresh?.();
      await ex()?.reload?.(ex()?.openPaths?.() || []);
      if (m.code !== 0) {
        toast("There are conflicts · resolve them, then finish", "warn", 7000);
        await poll(true);
        return;
      }
      const ctx = { root: w.root, top: w.root, gh: w.gh, branch: w.branch, base, remote, owner: w.gh.split("/")[0] };
      S.ctx = ctx;
      const steps = S.body?.querySelector(".ship-steps");
      if (steps) steps.replaceChildren();
      S.steps = [];
      await pushNow(ctx, step("push", "Send the updated branch"));
      await poll(true);
    });
  }

  function resolveConflicts(files) {
    return busyDo("The AI is resolving the conflicts…", async () => {
      await fixWithAI("A git merge stopped with conflicts in these files:\n" + files.map((f) => "- " + f).join("\n") + "\n\nOpen each file, resolve every conflict (the blocks between <<<<<<<, ======= and >>>>>>>) so that both sides' intent is kept, and remove all the conflict markers. Do not change anything else and do not commit. Then say in one or two sentences how you resolved each file.", "Resolve the merge conflicts");
      await poll(true);
    });
  }

  function finishMerge() {
    return busyDo("Finishing the merge…", async () => {
      const w = S.watch;
      const files = (await git(["diff", "--name-only", "--diff-filter=U"], { cwd: w.root }).catch(() => "")).split("\n").filter(Boolean);
      for (const f of files) {
        const text = await window.app.fsx.readText(window.app.fsx.joinPath(w.root, f)).catch(() => "");
        if (/^(<{7}|={7}|>{7})( |$)/m.test(text)) throw new Error(f + " still has conflict markers (<<<<<<< ======= >>>>>>>). Resolve them first.");
      }
      await git(["add", "-A"], { cwd: w.root });
      const merging = (await git(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: w.root, raw: true })).code === 0;
      if (merging) {
        const c = await git(["commit", "--no-edit"], { cwd: w.root, timeout: 300, raw: true });
        if (c.code !== 0) throw new Error((c.stderr || c.stdout).trim().split("\n").slice(-2).join(" "));
      }
      const ctx = { root: w.root, top: w.root, gh: w.gh, branch: w.branch, base: w.base, remote: w.remote || "origin", owner: w.gh.split("/")[0] };
      S.ctx = ctx;
      const steps = S.body?.querySelector(".ship-steps");
      if (steps) steps.replaceChildren();
      S.steps = [];
      await pushNow(ctx, step("push", "Send the merged branch"));
      await window.app.scm?.refresh?.();
      await poll(true);
    });
  }

  function abortMerge() {
    return busyDo("Cancelling the merge…", async () => {
      const ok = await window.ui.confirm("Cancel the merge? Your branch goes back to how it was before it.", "Cancel the merge");
      if (!ok) return;
      await git(["merge", "--abort"], { cwd: S.watch.root });
      await window.app.scm?.refresh?.();
      await ex()?.reload?.(ex()?.openPaths?.() || []);
      await poll(true);
    });
  }

  function mergeSection(v) {
    const p = v.pull;
    const runs = v.checks.runs;
    const failed = runs.filter((r) => r.bad).length;
    const pending = runs.filter((r) => r.pending).length;
    const changes = v.reviews.some((r) => r.state === "CHANGES_REQUESTED");
    const ms = p.mergeable_state || "unknown";
    const sec = section("Merge", "merge", "");
    const acts = el("div", "ship-row-actions");
    if (p.draft) {
      sec.append(el("div", "ship-text", "This pull request is a draft. Mark it ready when you want people to review and merge it."));
      acts.append(button("Ready for review", "check", () => ready(p), "is-primary"));
      sec.append(acts);
      return sec;
    }
    if (p.mergeable === false || ms === "dirty") {
      sec.className = "ship-sec is-fail";
      sec.append(el("div", "ship-text", (p.base?.ref || "The main branch") + " has changed in the same places, so GitHub cannot merge it. Bring " + (p.base?.ref || "it") + " into this branch and resolve the conflicts."));
      acts.append(button("Bring in " + (p.base?.ref || "main"), "arrow-down", () => updateBranch(v), "is-primary"));
      sec.append(acts);
      return sec;
    }
    if (ms === "behind") {
      sec.append(el("div", "ship-text", (p.base?.ref || "The main branch") + " has newer commits. This repository wants the branch up to date before it is merged."));
      acts.append(button("Update the branch", "arrow-down", () => busyDo("Updating the branch on GitHub…", async () => { await gh("update_branch", p.number, null, S.watch.gh); toast("GitHub is updating the branch", "ok"); setTimeout(() => poll(true), 3000); }), "is-primary"));
      sec.append(acts);
      return sec;
    }
    const why = [];
    if (pending) why.push(pending + (pending === 1 ? " check is" : " checks are") + " still running");
    if (failed) why.push(failed + (failed === 1 ? " check failed" : " checks failed"));
    if (changes) why.push("a reviewer asked for changes");
    if (ms === "blocked") why.push("GitHub's rules for this branch are not met yet (for example a required review)");
    if (p.mergeable == null || ms === "unknown") why.push("GitHub is still working out whether it can be merged");
    sec.className = "ship-sec" + (why.length ? " is-warn" : " is-ok");
    sec.append(el("div", "ship-text", why.length ? "Not ready yet: " + why.join("; ") + "." : "Everything is ready. Cooper never merges on its own; it is your call."));
    const info = S.info || S.ctx?.info || {};
    const methods = [["squash", "Squash and merge", info.allow_squash_merge !== false], ["merge", "Create a merge commit", info.allow_merge_commit !== false], ["rebase", "Rebase and merge", info.allow_rebase_merge !== false]].filter((m) => m[2]);
    const pick = el("select", "ship-select themed-input");
    for (const [value, label] of methods) { const o = el("option", null, label); o.value = value; pick.append(o); }
    const del = el("label", "ship-check");
    const delBox = el("input");
    delBox.type = "checkbox";
    delBox.checked = true;
    del.append(delBox, document.createTextNode(" Delete the branch afterwards"));
    const go = button("Merge", "merge", () => merge(p, pick.value, delBox.checked, why.length), "is-primary ship-merge");
    if (failed || changes || ms === "blocked") go.disabled = true;
    acts.append(go);
    sec.append(pick, del, acts);
    return sec;
  }

  function ready(p) {
    return busyDo("Marking it ready for review…", async () => {
      await gh("graphql", null, { query: "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}", variables: { id: p.node_id } }, S.watch.gh);
      toast("Ready for review", "ok");
      await poll(true);
    });
  }

  function merge(p, method, deleteBranch, notReady) {
    return busyDo("Merging #" + p.number + "…", async () => {
      const ok = await window.ui.confirm((notReady ? "Not everything is ready yet. " : "") + "Merge pull request #" + p.number + " into " + (p.base?.ref || "the main branch") + "?", "Merge");
      if (!ok) return;
      await gh("merge", p.number, { merge_method: method, sha: p.head?.sha || "" }, S.watch.gh);
      const w = S.watch;
      if (deleteBranch) await gh("delete_branch", null, { branch: w.branch }, w.gh).catch((e) => toast("The branch stays on GitHub: " + errText(e), "warn", 6000));
      w.deleteLocal = !!deleteBranch;
      saveWatch();
      toast("Merged #" + p.number, "ok");
      notify("Pull request #" + p.number + " is merged", p.title || "");
      await poll(true);
    });
  }

  function doneSection(v) {
    const p = v.pull;
    const w = S.watch;
    const sec = section(p.merged ? "Merged" : "Closed without merging", p.merged ? "merge" : "x", p.merged ? "ok" : "");
    const l = v.local;
    sec.append(el("div", "ship-text", p.merged ? "#" + p.number + " is in " + (p.base?.ref || w.base) + "." + (l.onBranch ? " Go back to " + (p.base?.ref || w.base) + " and get the merged code?" : "") : "This pull request was closed."));
    const acts = el("div", "ship-row-actions");
    if (p.merged && l.onBranch) acts.append(button("Back to " + (p.base?.ref || w.base), "arrow-down", () => cleanUp(v), "is-primary"));
    acts.append(button("Done", "check", () => { dropWatch(); open(); close(); }));
    sec.append(acts);
    return sec;
  }

  function cleanUp(v) {
    return busyDo("Getting the merged code…", async () => {
      const w = S.watch;
      const base = v.pull.base?.ref || w.base;
      const dirty = (await git(["status", "--porcelain"], { cwd: w.root }).catch(() => "")).trim();
      if (dirty) throw new Error("You have changes that are not committed. Commit or stash them first.");
      await git(["switch", base], { cwd: w.root });
      const p = await git(["pull", "--ff-only", w.remote || "origin", base], { cwd: w.root, timeout: 300, raw: true });
      const updated = p.code === 0;
      if (!updated) toast("Could not update " + base + ": " + errText((p.stderr || p.stdout).trim().split("\n").slice(-1)[0]), "warn", 8000);
      if (w.deleteLocal) {
        const d = await git(["branch", "-D", w.branch], { cwd: w.root, raw: true });
        if (d.code !== 0) toast("The local branch " + w.branch + " stays: " + errText((d.stderr || "").trim()), "warn", 6000);
      }
      await git(["fetch", "--prune", w.remote || "origin"], { cwd: w.root, timeout: 120, raw: true }).catch(() => {});
      await window.app.scm?.refresh?.();
      await ex()?.reload?.(ex()?.openPaths?.() || []);
      await window.app.refreshExplorer?.();
      if (updated) toast("You are on " + base + " with the merged code", "ok");
      dropWatch();
      close();
    });
  }

  function paintStatus() {
    const bar = document.querySelector(".status-bar .status-left");
    if (!bar) return;
    let item = document.getElementById("status-ship");
    if (!S.watch || !sameRepo()) { item?.remove(); return; }
    if (!item) {
      item = el("span", "status-pick status-ship");
      item.id = "status-ship";
      item.addEventListener("click", () => { if (!document.getElementById("left-panel")?.classList.contains("open") || document.getElementById("left-panel")?.dataset.view !== "git") window.ui.togglePanel("git"); open(); });
      bar.append(item);
    }
    const s = S.seen;
    const mark = !s ? "" : s.state === "merged" ? "merged" : s.failed ? "✗" : s.pending ? "●" : s.total ? "✓" : "";
    item.className = "status-pick status-ship" + (!s ? "" : s.state === "merged" ? " is-merged" : s.failed ? " is-fail" : s.pending ? " is-run" : " is-ok");
    item.innerHTML = icon("pull", 12);
    item.append(el("span", null, "#" + S.watch.number + (mark ? " " + mark : "") + (s?.comments ? " · " + s.comments + (s.comments === 1 ? " comment" : " comments") : "")));
    item.title = "Pull request #" + S.watch.number + (S.watch.title ? " · " + S.watch.title : "") + (s ? " · " + (s.state === "merged" ? "merged" : s.failed ? s.failed + " checks failed" : s.pending ? "checks running" : s.total ? "checks passed" : "no checks") : "") + " · click to open Ship";
  }

  function wire() {
    window.app.commands?.register?.({ id: "git.ship", cat: "Git", title: "Ship changes: review, check, commit, push and open a pull request", run: () => { if (!document.getElementById("left-panel")?.classList.contains("open") || document.getElementById("left-panel")?.dataset.view !== "git") window.ui.togglePanel("git"); open(); ship(); } });
    window.app.commands?.register?.({ id: "git.shipStatus", cat: "Git", title: "Show the shipped pull request", run: () => { if (!document.getElementById("left-panel")?.classList.contains("open") || document.getElementById("left-panel")?.dataset.view !== "git") window.ui.togglePanel("git"); open(); } });
    document.addEventListener("cooper:folder-changed", () => { close(); loadWatch(); });
    loadWatch();
  }

  window.app.ship = {
    start: ship, open, close, isOpen, poll: () => poll(true), state: () => ({ running: S.running, auto: S.auto, watch: S.watch ? { ...S.watch } : null, view: S.view, steps: S.steps.map((s) => ({ id: s.id, state: s.state })) }),
    stopWatching: dropWatch,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
