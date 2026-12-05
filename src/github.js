(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args || {});
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 14) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const PARENT_KEY = "cooper.clone.parent";

  const gh = { signed_in: false, login: "", name: "", store: "", loaded: false };
  const remoteCache = new Map();

  function redraw() { window.app.scm?.render?.(); }

  async function load() {
    try { Object.assign(gh, await invoke("github_status")); } catch (_) {}
    gh.loaded = true;
    redraw();
  }

  async function git(args, cwd, timeout) {
    return invoke("git_run", { cwd, args, input: null, timeout: timeout || 60 });
  }

  function errText(err) {
    return String(err?.message || err || "Something went wrong").trim();
  }

  const baseName = (p) => String(p || "").split(/[\\/]/).filter(Boolean).pop() || "";

  function githubPath(url) {
    const m = String(url || "").trim().match(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
    return m ? m[1] : null;
  }

  async function githubRemote(repo) {
    if (!repo) return null;
    if (remoteCache.has(repo)) return remoteCache.get(repo);
    remoteCache.set(repo, null);
    try {
      const raw = await git(["config", "--get-regexp", "^remote\\..*\\.url$"], repo);
      const lines = raw.code === 0 ? raw.stdout.split("\n").map((l) => { const [key, url] = l.trim().split(/\s+/); return [String(key || "").replace(/^remote\./, "").replace(/\.url$/, ""), url]; }) : [];
      const r = await git(["remote", "-v"], repo);
      for (const line of r.stdout.split("\n")) lines.push(line.split(/\s+/));
      for (const [name, url] of lines) {
        const path = githubPath(url);
        if (path) { remoteCache.set(repo, { name, path }); break; }
      }
    } catch (_) {}
    redraw();
    return remoteCache.get(repo);
  }

  function modal({ title, build, ok, onOk }) {
    return new Promise((resolve) => {
      const overlay = el("div", "modal-overlay center gh-modal");
      const box = el("div", "modal-box gh-box");
      const body = el("div", "modal-body");
      body.append(el("div", "gh-title", title));
      const error = el("div", "gh-error");
      const footer = el("div", "modal-footer");
      const cancel = el("button", "modal-btn", "Cancel");
      const go = el("button", "modal-btn primary", ok);
      cancel.type = go.type = "button";
      footer.append(cancel, go);
      const parts = build(body) || {};
      body.append(error);
      box.append(body, footer);
      overlay.append(box);
      (document.getElementById("custom-prompt-modal")?.parentElement || document.body).append(overlay);
      overlay.style.display = "flex";
      let busy = false;
      const close = (value) => {
        overlay.remove();
        document.removeEventListener("keydown", keys, true);
        resolve(value);
      };
      const submit = async () => {
        if (busy) return;
        busy = true;
        go.disabled = cancel.disabled = true;
        const label = go.textContent;
        go.textContent = parts.busyLabel || "Working…";
        error.textContent = "";
        try {
          const value = await onOk(parts);
          if (value !== undefined) { close(value); return; }
        } catch (err) {
          error.textContent = errText(err);
        }
        busy = false;
        go.disabled = cancel.disabled = false;
        go.textContent = label;
      };
      const keys = (e) => {
        if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); close(null); }
        else if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type !== "checkbox") { e.preventDefault(); e.stopPropagation(); submit(); }
      };
      document.addEventListener("keydown", keys, true);
      cancel.addEventListener("click", () => close(null));
      go.addEventListener("click", submit);
      overlay.addEventListener("mousedown", (e) => { if (e.target === overlay && !busy) close(null); });
      setTimeout(() => (parts.focus || go).focus(), 30);
    });
  }

  function field(label, input) {
    const wrap = el("label", "gh-field");
    wrap.append(el("span", "gh-label", label), input);
    return wrap;
  }

  function input(type, cls, placeholder, value) {
    const i = el("input", "modal-field " + (cls || ""));
    i.type = type;
    i.autocomplete = "off";
    i.spellcheck = false;
    if (placeholder) i.placeholder = placeholder;
    if (value != null) i.value = value;
    return i;
  }

  async function signIn() {
    const status = await modal({
      title: "Sign in to GitHub",
      ok: "Sign in",
      build(body) {
        body.append(el("p", "gh-text", "Cooper uses a personal access token to push, pull, publish and clone without the terminal. The token is kept in your system keyring."));
        const link = el("button", "gh-link", "Create a token on GitHub");
        link.type = "button";
        link.addEventListener("click", () => invoke("github_open_token_page").catch((e) => toast(errText(e), "err")));
        body.append(link);
        body.append(el("p", "gh-hint", "Classic tokens need the repo, workflow and gist scopes. Fine-grained tokens need Contents (read and write) and, for publishing, Administration access."));
        const token = input("password", "gh-token", "ghp_… or github_pat_…");
        body.append(field("Token", token));
        return { focus: token, token, busyLabel: "Checking…" };
      },
      async onOk({ token }) {
        if (!token.value.trim()) throw new Error("Paste a token first");
        return invoke("github_sign_in", { token: token.value });
      },
    });
    if (!status) return false;
    Object.assign(gh, status);
    remoteCache.clear();
    redraw();
    toast("Signed in to GitHub as @" + gh.login, "ok");
    if (gh.store === "file") toast("No system keyring answered · the token is kept in a private file in the app data folder", "warn", 7000);
    return true;
  }

  async function signOut() {
    const ok = await window.ui.confirm?.("Sign out of GitHub? The token is removed from this computer (it stays valid on GitHub until you delete it there).", "Sign out");
    if (!ok) return;
    try { Object.assign(gh, await invoke("github_sign_out")); } catch (e) { toast(errText(e), "err"); return; }
    redraw();
    toast("Signed out of GitHub", "info");
  }

  async function needSignIn() {
    if (gh.signed_in) return true;
    return signIn();
  }

  function slug(name) {
    return String(name || "").trim().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "project";
  }

  async function publish() {
    const root = ex()?.root?.();
    if (!root) { toast("Open a folder to publish it", "info"); return; }
    if (!(await needSignIn())) return;

    const top = await git(["rev-parse", "--show-toplevel"], root).catch(() => null);
    const repo = top?.code === 0 ? top.stdout.trim() : null;
    const existing = repo && (await githubRemote(repo));
    if (existing) {
      toast("Already on GitHub as " + existing.path, "info", 4000);
      return;
    }
    const hasHead = repo ? (await git(["rev-parse", "--verify", "-q", "HEAD"], repo)).code === 0 : false;

    const result = await modal({
      title: "Publish to GitHub",
      ok: "Publish",
      build(body) {
        const name = input("text", "", "repository-name", slug(baseName(repo || root)));
        const desc = input("text", "", "Optional");
        const priv = el("input");
        priv.type = "checkbox";
        priv.checked = true;
        const privRow = el("label", "gh-check");
        privRow.append(priv, document.createTextNode(" Private repository"));
        body.append(field("Name", name), field("Description", desc), privRow);
        const steps = [];
        if (!repo) steps.push("This folder becomes a git repository.");
        if (!hasHead) steps.push("All files are committed as \"Initial commit\".");
        steps.push("A new repository is created under @" + gh.login + " and this branch is pushed to it.");
        const list = el("ul", "gh-steps");
        for (const s of steps) list.append(el("li", null, s));
        body.append(list);
        return { focus: name, name, desc, priv, busyLabel: "Publishing…" };
      },
      async onOk({ name, desc, priv }) {
        const repoName = name.value.trim();
        if (!/^[\w.-]+$/.test(repoName)) throw new Error("Repository names can use letters, digits, - _ and . only");
        let dir = repo;
        if (!dir) {
          const r = await git(["init"], root);
          if (r.code !== 0) throw new Error(r.stderr);
          dir = root;
        }
        if (!hasHead) {
          const email = await git(["config", "user.email"], dir);
          if (email.code !== 0 || !email.stdout.trim()) {
            await git(["config", "user.name", gh.name || gh.login], dir);
            await git(["config", "user.email", gh.login + "@users.noreply.github.com"], dir);
          }
          const add = await git(["add", "-A"], dir, 300);
          if (add.code !== 0) throw new Error(add.stderr);
          const commit = await invoke("git_run", { cwd: dir, args: ["commit", "--allow-empty", "-F", "-"], input: "Initial commit", timeout: 300 });
          if (commit.code !== 0) throw new Error(commit.stderr || commit.stdout);
        }
        const remotes = (await git(["remote"], dir)).stdout.split("\n").map((s) => s.trim()).filter(Boolean);
        const remote = !remotes.includes("origin") ? "origin" : !remotes.includes("github") ? "github" : null;
        if (!remote) throw new Error("This repository already has remotes named origin and github");
        const made = await invoke("github_create_repo", { name: repoName, private: priv.checked, description: desc.value.trim() || null });
        const add = await git(["remote", "add", remote, made.clone_url], dir);
        if (add.code !== 0) throw new Error(add.stderr);
        const push = await git(["push", "-u", remote, "HEAD"], dir, 600);
        if (push.code !== 0) throw new Error("The repository " + made.full_name + " was created, but pushing failed: " + (push.stderr || push.stdout).trim());
        return made;
      },
    });
    if (!result) return;
    remoteCache.clear();
    await window.app.scm?.refresh?.();
    window.app.refreshGit?.();
    toast("Published to github.com/" + result.full_name, "ok", 5000);
    if (result.html_url && (await window.ui.confirm?.("Published to github.com/" + result.full_name + ". Open it in the browser?", "Open"))) {
      invoke("github_open", { url: result.html_url }).catch((e) => toast(errText(e), "err"));
    }
  }

  function nameFromUrl(url) {
    const clean = String(url || "").trim().replace(/[\\/]+$/, "").replace(/\.git$/i, "");
    return slug(clean.split(/[\\/:]/).filter(Boolean).pop() || "");
  }

  async function clone() {
    let parent = "";
    try { parent = localStorage.getItem(PARENT_KEY) || ""; } catch (_) {}
    const root = ex()?.root?.();
    if (!parent && root) parent = root.replace(/[\\/][^\\/]+[\\/]?$/, "");

    const target = await modal({
      title: "Clone repository",
      ok: "Clone",
      build(body) {
        const url = input("text", "gh-url", "https://github.com/owner/name.git");
        body.append(field("Repository URL", url));
        if (gh.signed_in) {
          const filter = input("text", "gh-filter", "Filter your repositories");
          const list = el("div", "gh-repos");
          list.append(el("div", "gh-repos-empty", "Loading your repositories…"));
          body.append(filter, list);
          let repos = [];
          const draw = () => {
            const q = filter.value.trim().toLowerCase();
            list.replaceChildren();
            const shown = repos.filter((r) => !q || r.full_name.toLowerCase().includes(q)).slice(0, 200);
            if (!shown.length) list.append(el("div", "gh-repos-empty", repos.length ? "No match" : "No repositories"));
            for (const r of shown) {
              const row = el("button", "gh-repo");
              row.type = "button";
              row.append(el("span", "gh-repo-name", r.full_name));
              if (r.private) row.append(el("span", "gh-repo-tag", "private"));
              if (r.description) row.title = r.description;
              row.addEventListener("click", () => {
                url.value = r.clone_url;
                list.querySelectorAll(".gh-repo.is-on").forEach((n) => n.classList.remove("is-on"));
                row.classList.add("is-on");
              });
              row.addEventListener("dblclick", () => body.closest(".modal-box").querySelector(".modal-btn.primary").click());
              list.append(row);
            }
          };
          filter.addEventListener("input", draw);
          invoke("github_repos").then((r) => { repos = r; draw(); }).catch((e) => {
            list.replaceChildren(el("div", "gh-repos-empty", errText(e)));
          });
        } else {
          const hint = el("p", "gh-hint", "Public repositories clone without signing in. ");
          const link = el("button", "gh-link", "Sign in for private ones");
          link.type = "button";
          link.addEventListener("click", async () => {
            body.closest(".gh-modal").querySelector(".modal-btn:not(.primary)").click();
            if (await signIn()) clone();
          });
          hint.append(link);
          body.append(hint);
        }
        const where = el("div", "gh-where");
        const path = el("span", "gh-where-path", parent || "Choose a folder…");
        const change = el("button", "modal-btn", "Change…");
        change.type = "button";
        change.addEventListener("click", async () => {
          const picked = await TA().dialog.open({ directory: true, multiple: false, title: "Clone into", defaultPath: parent || undefined });
          if (picked) { parent = String(picked); path.textContent = parent; }
        });
        where.append(path, change);
        body.append(field("Clone into", where));
        return { focus: url, url, busyLabel: "Cloning…" };
      },
      async onOk({ url }) {
        const value = url.value.trim();
        if (!value) throw new Error("Enter a repository URL");
        if (value.startsWith("-")) throw new Error("That is not a repository URL");
        if (!parent) {
          const picked = await TA().dialog.open({ directory: true, multiple: false, title: "Clone into" });
          if (!picked) return undefined;
          parent = String(picked);
        }
        const name = nameFromUrl(value);
        const dest = fsx()?.joinPath ? fsx().joinPath(parent, name) : parent.replace(/[\\/]$/, "") + "/" + name;
        const r = await git(["clone", "--", value, name], parent, 600);
        if (r.code !== 0) {
          const text = (r.stderr || r.stdout).trim();
          if (/already exists and is not an empty directory/i.test(text)) throw new Error(name + " already exists in " + parent);
          if (/terminal prompts disabled|could not read Username|Authentication failed/i.test(text)) throw new Error(gh.signed_in ? "GitHub refused access to this repository" : "This repository needs signing in to GitHub");
          throw new Error(text.split("\n").slice(-2).join(" "));
        }
        try { localStorage.setItem(PARENT_KEY, parent); } catch (_) {}
        return dest;
      },
    });
    if (!target) return;
    toast("Cloned into " + target, "ok", 3500);
    await window.app.openFolder?.(target);
  }

  function openOnGitHub(path) {
    invoke("github_open", { url: "https://github.com/" + path }).catch((e) => toast(errText(e), "err"));
  }

  function action(label, name, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""));
    b.type = "button";
    b.innerHTML = icon(name, 13);
    b.append(el("span", null, label));
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  function box(repo) {
    const wrap = el("div", "scm-github");
    const head = el("div", "scm-github-head");
    const ic = el("i", "ic");
    ic.innerHTML = icon("github", 14);
    head.append(ic, el("span", "scm-github-title", "GitHub"));
    if (gh.signed_in) {
      const who = el("span", "scm-github-user", "@" + gh.login);
      who.title = (gh.name ? gh.name + " · " : "") + (gh.store === "file" ? "token in a private file" : "token in the system keyring");
      head.append(who);
    }
    wrap.append(head);
    const row = el("div", "scm-github-actions");
    if (!gh.signed_in) {
      wrap.append(el("div", "scm-github-text", "Sign in to push, pull and publish without the terminal."));
      row.append(action("Sign in", "github", signIn, true), action("Clone…", "install", clone));
    } else {
      const remote = repo ? (remoteCache.has(repo) ? remoteCache.get(repo) : (githubRemote(repo), null)) : null;
      if (remote) {
        const link = el("button", "scm-github-repo", remote.path);
        link.type = "button";
        link.title = "Open on GitHub";
        link.addEventListener("click", () => openOnGitHub(remote.path));
        wrap.append(link);
      } else if (ex()?.root?.()) {
        row.append(action("Publish…", "arrow-up", publish, true));
      }
      row.append(action("Clone…", "install", clone), action("Sign out", "x", signOut));
    }
    wrap.append(row);
    return wrap;
  }

  window.app.github = {
    box,
    signIn,
    signOut,
    publish,
    clone,
    state: () => ({ ...gh }),
    reload: load,
    forgetRemotes: () => remoteCache.clear(),
  };

  document.addEventListener("cooper:folder-changed", () => remoteCache.clear());
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load, { once: true });
  else load();
})();
