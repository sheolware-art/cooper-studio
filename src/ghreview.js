(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const MAX_FILE_LINES = 500;
  const MAX_TEXT = 150000;
  const lineCache = new Map();

  function parseRemote(url) {
    const m = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url || "").trim());
    return m ? m[1] + "/" + m[2] : "";
  }

  async function repo() {
    const root = window.app.scm?.state?.repo || window.app.explorer?.root?.();
    if (!root) throw new Error("Open a project folder that is a git repository");
    for (const remote of ["origin", "upstream"]) {
      for (const args of [["config", "--get", "remote." + remote + ".url"], ["remote", "get-url", remote]]) {
        const r = await invoke("git_run", { cwd: root, args, input: null, timeout: 10 }).catch(() => null);
        const name = r?.code === 0 ? parseRemote(r.stdout) : "";
        if (name) return name;
      }
    }
    throw new Error("This project has no GitHub remote (git remote origin)");
  }

  function newLines(patch) {
    const lines = new Set();
    let n = 0;
    for (const l of String(patch || "").split("\n")) {
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
      if (h) { n = Number(h[1]); continue; }
      if (l.startsWith("-")) continue;
      if (l.startsWith("\\")) continue;
      lines.add(n);
      n++;
    }
    return lines;
  }

  function numbered(patch) {
    const out = [];
    let n = 0;
    for (const l of String(patch || "").split("\n")) {
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
      if (h) { n = Number(h[1]); out.push(l); continue; }
      if (l.startsWith("-")) { out.push("      " + l); continue; }
      if (l.startsWith("\\")) { out.push("      " + l); continue; }
      out.push(String(n).padStart(5) + " " + l);
      n++;
    }
    return out;
  }

  async function list() {
    const name = await repo();
    const pulls = await invoke("github_pr", { action: "list", repo: name, number: null, payload: null });
    return { repo: name, pulls: (pulls || []).map((p) => ({ number: p.number, title: p.title, author: p.user?.login || "", draft: !!p.draft, head: p.head?.ref || "", base: p.base?.ref || "", url: p.html_url, updated: p.updated_at })) };
  }

  async function read(number) {
    const name = await repo();
    const data = await invoke("github_pr", { action: "get", repo: name, number: Number(number), payload: null });
    const pr = data.pull || {};
    const files = data.files || [];
    lineCache.set(name + "#" + pr.number, new Map(files.map((f) => [f.filename, newLines(f.patch)])));
    const parts = [
      "# Pull request #" + pr.number + ": " + (pr.title || ""),
      "Repository: " + name + " · " + (pr.user?.login || "?") + " wants to merge " + (pr.head?.label || pr.head?.ref || "") + " into " + (pr.base?.ref || ""),
      "State: " + (pr.draft ? "draft" : pr.state || "") + " · " + files.length + " files changed, +" + (pr.additions ?? "?") + " −" + (pr.deletions ?? "?"),
      "Address: " + (pr.html_url || ""),
      "",
      "## Description",
      (pr.body || "(no description)").trim(),
      "",
      "## Changes",
      "Line numbers on the left are lines of the new file; comment only on those.",
    ];
    let size = parts.join("\n").length;
    let skipped = 0;
    for (const f of files) {
      const head = "\n### " + f.filename + " (" + f.status + (f.previous_filename ? " from " + f.previous_filename : "") + ", +" + f.additions + " −" + f.deletions + ")";
      if (!f.patch) { parts.push(head, "(no text diff: binary or too large)"); continue; }
      let body = numbered(f.patch);
      if (body.length > MAX_FILE_LINES) body = [...body.slice(0, MAX_FILE_LINES), "… " + (body.length - MAX_FILE_LINES) + " more lines in this file"];
      const block = head + "\n```diff\n" + body.join("\n") + "\n```";
      if (size + block.length > MAX_TEXT) { skipped++; continue; }
      size += block.length;
      parts.push(block);
    }
    if (skipped) parts.push("\n(" + skipped + " more files were left out because the pull request is large; read them in the project if needed.)");
    return { repo: name, number: pr.number, title: pr.title, text: parts.join("\n") };
  }

  const EVENTS = { comment: "COMMENT", approve: "APPROVE", request_changes: "REQUEST_CHANGES" };

  async function check(number, comments) {
    const name = await repo();
    let known = lineCache.get(name + "#" + Number(number));
    if (!known) { await read(number); known = lineCache.get(name + "#" + Number(number)); }
    const bad = [];
    for (const c of comments) {
      const lines = known.get(c.path);
      if (!lines) bad.push(c.path + " is not changed in this pull request");
      else if (!lines.has(Number(c.line))) bad.push(c.path + ":" + c.line + " is not a line of the diff");
    }
    if (bad.length) throw new Error("Some comments point outside the changes, fix them and try again: " + bad.slice(0, 8).join("; "));
    return name;
  }

  function normalize(input) {
    const verdict = String(input.verdict || "comment").toLowerCase();
    if (!EVENTS[verdict]) throw new Error("verdict must be comment, approve or request_changes");
    const summary = String(input.summary || "").trim();
    const comments = (Array.isArray(input.comments) ? input.comments : []).map((c) => ({ path: String(c.path || "").trim(), line: Number(c.line), body: String(c.body || "").trim() })).filter((c) => c.path && c.body);
    if (comments.some((c) => !Number.isInteger(c.line) || c.line < 1)) throw new Error("Every comment needs a line number from the diff");
    if (!summary && !comments.length) throw new Error("The review needs a summary or comments");
    if (verdict === "request_changes" && !summary) throw new Error("Asking for changes needs a summary");
    return { number: Number(input.number), verdict, summary, comments };
  }

  async function post(review) {
    const name = await check(review.number, review.comments);
    const res = await invoke("github_pr", {
      action: "review", repo: name, number: review.number,
      payload: { body: review.summary, event: EVENTS[review.verdict], comments: review.comments.map((c) => ({ path: c.path, line: c.line, side: "RIGHT", body: c.body })) },
    });
    return { url: res?.html_url || "", state: res?.state || "" };
  }

  async function reviewWithAI() {
    let found;
    try { found = await list(); } catch (e) { toast(errText(e), "err", 7000); return null; }
    if (!found.pulls.length) { toast("There are no open pull requests in " + found.repo, "info", 4000); return null; }
    const hit = await window.ui.pick("Review a pull request in " + found.repo, found.pulls.map((p) => ({ label: "#" + p.number + " " + p.title, detail: p.author + " · " + p.head + " → " + p.base + (p.draft ? " · draft" : ""), p })));
    if (!hit?.p) return null;
    window.app.aiChat?.open?.();
    const prompt = "Review pull request #" + hit.p.number + " (" + hit.p.title + ") in " + found.repo + ". Read it with read_pull_request, and look at the surrounding code in the project when it helps. Then write the review here: what the change does, and the problems you find, most important first, each with file and line. Finally post it with review_pull_request: a short summary, inline comments only for real problems, and the verdict you think is right. I will see it before it is posted.";
    await window.app.aiChat?.send?.(prompt);
    return hit.p;
  }

  window.app.ghReview = { repo, list, read, check, normalize, post, reviewWithAI, parseRemote, newLines };

  const wire = () => window.app.commands?.register?.({ id: "github.reviewPr", cat: "GitHub", title: "Review a pull request with AI…", run: reviewWithAI });
  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
