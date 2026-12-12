(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const repoDir = () => window.app.scm?.state?.repo || window.app.explorer?.root?.();

  async function git(args, timeout = 30) {
    const r = await invoke("git_run", { cwd: repoDir(), args, input: null, timeout });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || "git failed").trim().split("\n").slice(-2).join(" "));
    return r.stdout.trim();
  }

  async function form(defaults) {
    return new Promise((resolve) => {
      document.getElementById("pr-modal")?.remove();
      const wrap = el("div", "modal-overlay center");
      wrap.id = "pr-modal";
      const box = el("div", "modal-box pr-box");
      const head = el("div", "modal-header");
      head.append(el("span", null, "Create pull request · " + defaults.repo));
      const body = el("div", "modal-body pr-body");
      const row = (label, input, hint) => {
        const f = el("label", "gh-field");
        f.append(el("span", "gh-label", label), input);
        if (hint) f.append(el("span", "gh-hint", hint));
        body.append(f);
        return input;
      };
      const title = row("Title", Object.assign(el("input", "modal-field themed-input"), { value: defaults.title }));
      const base = row("Into branch", Object.assign(el("input", "modal-field themed-input"), { value: defaults.base }), defaults.head + " → this branch");
      const text = row("Description", Object.assign(el("textarea", "modal-field themed-input pr-text"), { value: defaults.body }));
      const draftWrap = el("label", "pr-draft");
      const draft = Object.assign(el("input"), { type: "checkbox" });
      draftWrap.append(draft, document.createTextNode(" Open it as a draft"));
      body.append(draftWrap);
      const foot = el("div", "modal-footer");
      const done = (value) => { wrap.remove(); document.removeEventListener("keydown", onKey, true); resolve(value); };
      const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); } };
      const cancel = el("button", "modal-btn", "Cancel");
      cancel.type = "button";
      cancel.addEventListener("click", () => done(null));
      const go = el("button", "modal-btn primary", "Create");
      go.type = "button";
      go.addEventListener("click", () => {
        if (!title.value.trim()) { title.focus(); toast("Give the pull request a title", "warn"); return; }
        if (!base.value.trim()) { base.focus(); return; }
        done({ title: title.value.trim(), base: base.value.trim(), body: text.value, draft: draft.checked });
      });
      foot.append(cancel, go);
      box.append(head, body, foot);
      wrap.append(box);
      document.body.append(wrap);
      wrap.style.display = "flex";
      document.addEventListener("keydown", onKey, true);
      setTimeout(() => { title.focus(); title.select(); }, 30);
    });
  }

  async function create() {
    if (!repoDir()) { toast("Open a project that is a git repository first", "info"); return null; }
    let repo;
    try { repo = await window.app.ghReview.repo(); } catch (e) { toast(errText(e), "info", 6000); return null; }
    const signed = await invoke("github_status").then((s) => !!s?.signed_in).catch(() => false);
    if (!signed) {
      const ok = await window.ui.confirm("Creating a pull request needs you to be signed in to GitHub. Sign in now?", "Sign in");
      if (!ok || !(await window.app.github.signIn())) return null;
    }
    let info;
    try { info = await invoke("github_pr", { action: "info", repo, number: null, payload: null }); } catch (e) { toast(errText(e), "err", 7000); return null; }
    const main = info?.default_branch || "main";
    let head;
    try { head = await git(["branch", "--show-current"]); } catch (e) { toast(errText(e), "err"); return null; }
    if (!head) { toast("You are not on a branch · switch to one first", "info", 5000); return null; }
    if (head === main) {
      const name = await window.ui.prompt("You are on " + main + ". A pull request needs its own branch. Name for a new branch with your commits:", "", "Create branch");
      if (!name) return null;
      try { await git(["checkout", "-b", name.trim()]); head = name.trim(); } catch (e) { toast(errText(e), "err", 6000); return null; }
      const upstream = await git(["rev-parse", "--abbrev-ref", main + "@{u}"]).catch(() => "");
      if (upstream && await git(["merge-base", "--is-ancestor", upstream, "HEAD"]).then(() => true).catch(() => false)) await git(["branch", "-f", main, upstream]).catch(() => {});
    }
    const dirty = await git(["status", "--porcelain"]).catch(() => "");
    if (dirty) {
      const go = await window.ui.confirm("Some changes are not committed yet, so they will not be in the pull request. Continue anyway?", "Continue");
      if (!go) return null;
    }
    toast("Pushing " + head + "…", "info", 2500);
    try {
      const up = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => "");
      await invoke("git_run", { cwd: repoDir(), args: up ? ["push"] : ["push", "-u", "origin", head], input: null, timeout: 300 }).then((r) => { if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-2).join(" ")); });
    } catch (e) {
      toast("Could not push " + head + ": " + errText(e), "err", 9000);
      return null;
    }
    await window.app.scm?.refresh?.();
    const commits = await git(["log", "--format=%s", "origin/" + main + ".." + head]).catch(() => git(["log", "--format=%s", "-n", "20"]).catch(() => ""));
    const list = commits.split("\n").filter(Boolean);
    const values = await form({ repo, head, base: main, title: list[list.length - 1] || head, body: list.length > 1 ? list.reverse().map((s) => "- " + s).join("\n") : "" });
    if (!values) return null;
    try {
      const pr = await invoke("github_pr", { action: "create", repo, number: null, payload: { title: values.title, head, base: values.base, body: values.body, draft: values.draft } });
      const open = await window.ui.confirm("Pull request #" + pr.number + " is open: " + pr.title, "Open on GitHub");
      if (open) invoke("github_open", { url: pr.html_url }).catch(() => {});
      return pr;
    } catch (e) {
      toast("GitHub did not create it: " + errText(e), "err", 9000);
      return null;
    }
  }

  window.app.commands?.register?.({ id: "git.createPullRequest", cat: "Git", title: "Create pull request…", run: create });
  window.app.ghPullRequest = { create };
})();
