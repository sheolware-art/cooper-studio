(function () {
  "use strict";

  // Pull requests reviewed by themselves (like Cursor's Bugbot), while Cooper is open: every new or updated
  // pull request of the open GitHub project is read by the second reviewer, and you get a notification and
  // a list of what it found. Nothing goes to GitHub until you press Post as review.

  window.app = window.app || {};

  const cfg = () => window.app.config || {};
  const K = () => window.app.aiKit;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const EVERY = 10 * 60 * 1000;
  const STORE = "cooper.prbot.";
  const KEEP = 30;

  const enabled = () => cfg().aiPrAutoReview === true;
  let timer = 0;
  let running = null;
  let sheet = null;
  const listeners = new Set();

  function load(repo) {
    try { return JSON.parse(localStorage.getItem(STORE + repo) || "null") || { seen: {}, results: [] }; } catch (_) { return { seen: {}, results: [] }; }
  }
  function save(repo, data) {
    data.results = data.results.slice(0, KEEP);
    try { localStorage.setItem(STORE + repo, JSON.stringify(data)); } catch (_) {}
  }

  let current = { repo: "", data: { seen: {}, results: [] } };

  // Looks for new or updated pull requests and reviews them, one after another.
  async function tick() {
    if (!enabled() || running) return running;
    running = (async () => {
      let found;
      try { found = await window.app.ghReview.list(); } catch (_) { return []; }
      const data = load(found.repo);
      current = { repo: found.repo, data };
      const done = [];
      for (const p of found.pulls) {
        if (p.draft || data.seen[p.number] === p.updated) continue;
        const result = await reviewOne(found.repo, p).catch((err) => ({ number: p.number, title: p.title, url: p.url, updated: p.updated, error: errText(err), at: Date.now() }));
        data.seen[p.number] = p.updated;
        data.results = [result, ...data.results.filter((r) => r.number !== p.number)];
        save(found.repo, data);
        done.push(result);
        tell(result);
        paint();
      }
      return done;
    })().finally(() => { running = null; });
    return running;
  }

  async function reviewOne(repo, p) {
    const pr = await window.app.ghReview.read(p.number);
    const r = await window.app.aiReviewer.review([], { diff: pr.text, request: "Pull request #" + p.number + " in " + repo + ": " + p.title });
    if (!r) throw new Error("No reviewer model is available");
    return { number: p.number, title: p.title, url: p.url, updated: p.updated, reviewer: r.reviewer, findings: r.findings, at: Date.now(), posted: "" };
  }

  function tell(r) {
    for (const fn of listeners) { try { fn(r); } catch (_) {} }
    if (r.error) return;
    const n = r.findings.length;
    const text = "#" + r.number + " " + r.title + ": " + (n ? n + (n === 1 ? " problem found" : " problems found") : "no problems found");
    K()?.notify?.("Pull request reviewed", text, n ? "warn" : "ok");
    toast("Reviewed pull request " + text + (n ? " · open Pull request reviews" : ""), n ? "warn" : "info", 6000);
  }

  async function postReview(r) {
    const bugs = r.findings.filter((f) => f.severity === "bug").length;
    const summary = "Automatic review by Cooper Studio (" + r.reviewer + "): " + (r.findings.length ? r.findings.length + (r.findings.length === 1 ? " possible problem." : " possible problems.") : "no problems found.");
    const review = {
      number: r.number,
      verdict: bugs ? "request_changes" : "comment",
      summary,
      comments: r.findings.filter((f) => f.file && f.line).map((f) => ({ path: f.file, line: f.line, body: "**" + f.severity + "**: " + f.message })),
    };
    let res;
    try {
      res = await window.app.ghReview.post(review);
    } catch (err) {
      // A finding on a line outside the diff cannot be a comment on it: put them all in the summary instead.
      res = await window.app.ghReview.post({ ...review, comments: [], summary: summary + "\n\n" + r.findings.map((f) => "- `" + f.file + (f.line ? ":" + f.line : "") + "` **" + f.severity + "**: " + f.message).join("\n") });
    }
    r.posted = res?.url || "posted";
    save(current.repo, current.data);
    toast("Posted the review on #" + r.number, "ok", 3000);
    paint();
    return res;
  }

  function restart() {
    clearInterval(timer);
    timer = 0;
    if (!enabled()) return;
    timer = setInterval(() => tick(), EVERY);
    setTimeout(() => tick(), 3000);
  }

  // ---- the list in the AI panel ----

  function row(r) {
    const box = el("div", "ai-task " + (r.error ? "is-failed" : "is-done"));
    const head = el("div", "ai-task-head");
    head.append(el("span", "ai-task-title", "#" + r.number + " " + r.title), el("span", "ai-task-state", r.posted ? "Posted" : r.error ? "Failed" : r.findings.length ? r.findings.length + (r.findings.length === 1 ? " problem" : " problems") : "No problems"));
    box.append(head);
    box.append(el("div", "ai-task-meta", (r.reviewer || "") + " · " + new Date(r.at).toLocaleString()));
    if (r.error) box.append(el("div", "ai-tool-err", r.error));
    for (const f of r.findings || []) {
      const line = el("div", "ai-reviewer-row is-" + f.severity);
      line.append(el("span", "ai-reviewer-sev", f.severity), el("span", "ai-reviewer-where", f.file + (f.line ? ":" + f.line : "")), el("span", "ai-reviewer-msg", f.message));
      box.append(line);
    }
    const foot = el("div", "ai-task-foot");
    const b = (label, run, cls) => { const x = el("button", "ai-code-btn" + (cls ? " " + cls : ""), label); x.type = "button"; x.addEventListener("click", run); foot.append(x); };
    if (r.url) b("Open on GitHub", () => window.__TAURI__.core.invoke("github_open", { url: r.url }).catch(() => {}));
    if (!r.error && !r.posted) b("Post as review", async () => {
      if (!(await window.ui.confirm("Post this review on pull request #" + r.number + " on GitHub? Everyone who can see the pull request will see it.", "Post"))) return;
      try { await postReview(r); } catch (err) { toast("Could not post the review: " + errText(err), "err", 7000); }
    }, "ai-prbot-post");
    b("Review again", async () => { current.data.seen[r.number] = ""; save(current.repo, current.data); await tick(); });
    box.append(foot);
    return box;
  }

  function paint() {
    if (!sheet) return;
    const body = sheet.querySelector(".ai-sheet-body");
    body.replaceChildren();
    body.append(el("div", "ai-sheet-lead", "Pull request reviews" + (current.repo ? " · " + current.repo : "")));
    body.append(el("div", "ai-section-note", enabled()
      ? "While Cooper is open, every new or updated pull request is reviewed by the second reviewer. Nothing is posted to GitHub until you press Post as review."
      : "Turn on Settings → AI → Review new pull requests to have them reviewed by themselves."));
    const btn = el("button", "ai-code-btn", running ? "Checking…" : "Check now");
    btn.type = "button";
    btn.addEventListener("click", async () => { const was = enabled(); if (!was) { toast("Turn on Review new pull requests in Settings → AI first", "info"); return; } await tick(); paint(); });
    body.append(btn);
    const list = current.data.results || [];
    if (!list.length) body.append(el("div", "ai-empty-text ai-hist-empty", "No pull request has been reviewed yet."));
    for (const r of list) body.append(row(r));
  }

  async function show() {
    window.app.aiChat?.open?.();
    const wrap = document.querySelector("#panel-ai .ai");
    if (!wrap) return;
    window.app.aiTasks?.close?.();
    close();
    try { const repo = await window.app.ghReview.repo(); current = { repo, data: load(repo) }; } catch (_) {}
    sheet = el("div", "ai-sheet ai-prbot");
    const head = el("div", "ai-sheet-head");
    const back = el("button", "icon-btn");
    back.type = "button";
    back.innerHTML = icon("chev-left", 14);
    back.addEventListener("click", close);
    head.append(back, el("span", "ai-sheet-title", "Pull request reviews"));
    sheet.append(head, el("div", "ai-sheet-body"));
    wrap.append(sheet);
    wrap.classList.add("has-sheet");
    paint();
  }

  function close() {
    if (!sheet) return;
    sheet.parentElement?.classList.remove("has-sheet");
    sheet.remove();
    sheet = null;
  }

  function wire() {
    window.app.commands?.register?.({ id: "github.prReviews", cat: "GitHub", title: "Pull request reviews", run: show });
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "aiPrAutoReview") restart(); });
    document.addEventListener("cooper:folder-changed", () => { current = { repo: "", data: { seen: {}, results: [] } }; restart(); });
    restart();
  }

  window.app.ghBot = { tick, show, close, post: postReview, results: () => (current.data.results || []).map((r) => ({ ...r })), on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, enabled };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
