import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

const REPO = process.env.COOPER_REAL_GITHUB_REPO || "sheolware-art/cooper-studio";

function token() {
  const base = process.env.COOPER_E2E_SEED_DATA;
  for (const p of [path.join(base || "", "com.cooper.studio", "github-token"), path.join(base || "", "github-token")]) {
    try { return fs.readFileSync(p, "utf8").trim(); } catch (_) {}
  }
  return "";
}

async function gh(method, url, body) {
  const r = await fetch("https://api.github.com" + url, { method, headers: { Authorization: "Bearer " + token(), Accept: "application/vnd.github+json", "User-Agent": "cooper-e2e" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: r.status, json, text };
}

const stepBtn = (id, label) => '[...document.querySelectorAll("#ship-sheet .ship-step[data-step=\\"' + id + '\\"] .ship-step-actions button")].find((b) => b.textContent.trim() === ' + JSON.stringify(label) + ")";
const watchBtn = (label) => '[...document.querySelectorAll("#ship-sheet .ship-watch button")].find((b) => b.offsetParent && b.textContent.trim() === ' + JSON.stringify(label) + ")";
const stepState = (id) => 'document.querySelector("#ship-sheet .ship-step[data-step=\\"' + id + '\\"]")?.className || ""';

async function until(t, fn, arg, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(200);
  }
  return false;
}

function need(t) {
  if (!process.env.COOPER_REAL_GITHUB) t.skip("real GitHub only (COOPER_REAL_GITHUB=1)");
  if (!token()) t.skip("no GitHub token in the seeded profile");
}

const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const branch = "cooper-test-" + stamp;
let ROOT = "";

export default [
  {
    name: "real GitHub: the signed-in account is shown and its repositories include the test repository",
    timeout: 120,
    async run(t) {
      need(t);
      const r = await t.page(async () => {
        await app.github.refresh?.();
        const repos = await window.__TAURI__.core.invoke("github_repos");
        return { state: app.github.state(), names: repos.map((x) => x.full_name) };
      }, null, 60000);
      t.eq(r.state.signed_in, true, JSON.stringify(r.state));
      t.ok(r.state.login.length > 0, "login shown");
      t.ok(r.names.includes(REPO), "repo list has " + REPO + ": " + r.names.slice(0, 20).join(", "));
    },
  },
  {
    name: "real GitHub: Clone opens the test repository, even when it is still empty",
    timeout: 180,
    async run(t) {
      need(t);
      const parent = t.dir("real-clone");
      const r = await t.page(async ({ parent, want }) => {
        localStorage.setItem("cooper.clone.parent", parent);
        const done = app.github.clone();
        await __t.until(() => [...document.querySelectorAll(".gh-modal .gh-repo-name")].some((n) => n.textContent === want), 30000);
        const filter = document.querySelector(".gh-modal .gh-filter");
        filter.value = want.split("/")[1];
        filter.dispatchEvent(new Event("input"));
        const row = [...document.querySelectorAll(".gh-modal .gh-repo")].find((x) => x.querySelector(".gh-repo-name")?.textContent === want);
        row.click();
        document.querySelector(".gh-modal .modal-btn.primary").click();
        let err = "";
        await Promise.race([done, __t.until(() => (err = document.querySelector(".gh-modal .gh-error")?.textContent || ""), 90000).catch(() => null)]);
        await __t.until(() => app.explorer.root()?.endsWith(want.split("/")[1]), 30000).catch(() => null);
        return { root: app.explorer.root(), err, toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent) };
      }, { parent, want: REPO }, 150000);
      t.eq(r.err, "", JSON.stringify(r));
      t.eq(r.root, path.join(parent, REPO.split("/")[1]), JSON.stringify(r));
      t.ok(fs.existsSync(path.join(r.root, ".git")), "a git repository");
      ROOT = r.root;
    },
  },
  {
    name: "real GitHub: a commit is pushed from the Git panel and GitHub has it",
    timeout: 180,
    async run(t) {
      need(t);
      if (!ROOT) t.skip("the clone test did not run");
      const root = ROOT;
      const g = (...a) => t.sh("git", a, root).toString().trim();
      let empty = false;
      try { g("rev-parse", "--verify", "-q", "HEAD"); } catch (_) { empty = true; }
      if (empty) g("checkout", "-q", "-b", "main");
      fs.writeFileSync(path.join(root, "README.md"), "# Cooper Studio\n\nA free, open source code editor with an AI assistant, by Sheolware.\n");
      fs.writeFileSync(path.join(root, "cooper-test.txt"), "pushed by Cooper's end-to-end test at " + stamp + "\n");
      const r = await t.page(async () => {
        await app.scm.refresh();
        await app.scm.stageAll();
        const box = document.querySelector("#panel-git textarea, #panel-git .scm-message");
        if (box) { box.value = "Test push from Cooper"; box.dispatchEvent(new Event("input", { bubbles: true })); }
        await app.scm.commit();
        await __t.sleep(800);
        await app.scm.push();
        await __t.sleep(1500);
        await app.scm.refresh();
        return { toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent), ahead: app.scm.state.ahead, branch: app.scm.state.branch };
      }, null, 150000);
      const head = g("rev-parse", "HEAD");
      const remote = await gh("GET", "/repos/" + REPO + "/commits/" + (r.branch || "main"));
      t.eq(remote.json?.sha, head, "GitHub has the commit: " + JSON.stringify(r) + " " + remote.status + " " + remote.text.slice(0, 200));
    },
  },
  {
    name: "real GitHub: a pull request is opened, listed, commented on, merged and its branch deleted",
    timeout: 240,
    async run(t) {
      need(t);
      if (!ROOT) t.skip("the clone test did not run");
      const root = ROOT;
      const g = (...a) => t.sh("git", a, root).toString().trim();
      g("checkout", "-q", "-b", branch);
      fs.appendFileSync(path.join(root, "cooper-test.txt"), "a change for the pull request\n");
      g("add", "-A");
      g("-c", "user.name=Cooper test", "-c", "user.email=test@cooper.invalid", "commit", "-q", "-m", "Change for the test pull request");
      const r = await t.page(async ({ repo, branch }) => {
        const I = (action, number, payload) => window.__TAURI__.core.invoke("github_pr", { action, repo, number, payload });
        const out = {};
        await app.scm.refresh();
        await app.scm.push();
        await __t.sleep(1500);
        const pr = await I("create", null, { title: "Cooper test pull request", head: branch, base: "main", body: "Opened by Cooper's end-to-end test.", draft: false });
        out.number = pr.number;
        out.list = (await I("list")).map((p) => p.number);
        { const got = await I("get", pr.number); out.get = got.pull?.title; out.files = got.files?.map((f) => f.filename); }
        out.find = await I("find", null, { owner: repo.split("/")[0], branch }).then((x) => x?.number ?? (Array.isArray(x) ? x[0]?.number : null)).catch((e) => "err " + e);
        await I("comment", pr.number, { body: "A comment from Cooper's test." });
        out.comments = await I("comments", pr.number).then((x) => JSON.stringify(x).includes("A comment from Cooper")).catch((e) => "err " + e);
        out.checks = await I("checks", pr.number).then(() => "ok").catch((e) => "err " + e);
        await __t.sleep(2000);
        out.merge = await I("merge", pr.number, { merge_method: "squash" }).then(() => "ok").catch((e) => "err " + e);
        out.del = await I("delete_branch", null, { branch }).then(() => "ok").catch((e) => "err " + e);
        return out;
      }, { repo: REPO, branch }, 200000);
      t.ok(r.number > 0, JSON.stringify(r));
      t.ok(r.list.includes(r.number), "listed");
      t.eq(r.get, "Cooper test pull request");
      t.eq(r.comments, true, "comment posted");
      t.eq(r.merge, "ok", JSON.stringify(r));
      t.eq(r.del, "ok", JSON.stringify(r));
      const pr = await gh("GET", "/repos/" + REPO + "/pulls/" + r.number);
      t.eq(pr.json?.merged, true, "GitHub says merged");
      const b = await gh("GET", "/repos/" + REPO + "/branches/" + branch);
      t.eq(b.status, 404, "branch gone");
      t.log?.("PR " + JSON.stringify(r));
      console.log("REAL find=" + r.find + " checks=" + r.checks);
    },
  },
  {
    name: "real GitHub: with a real mouse the Git panel's pull request button makes a branch from main, pushes it and opens the pull request on GitHub",
    timeout: 240,
    async run(t) {
      need(t);
      if (!ROOT) t.skip("the clone test did not run");
      const d = driver(t);
      if (!d) t.skip("needs --headless");
      const root = ROOT;
      const g = (...a) => t.sh("git", a, root).toString().trim();
      g("checkout", "-q", "main");
      g("pull", "-q", "--ff-only", "origin", "main");
      fs.appendFileSync(path.join(root, "cooper-test.txt"), "a change from the mouse test\n");
      g("-c", "user.name=Cooper test", "-c", "user.email=test@cooper.invalid", "commit", "-q", "-am", "Mouse test change");
      const name = "cooper-mouse-" + stamp;
      await t.page(pageHelpers);
      await t.page(async () => {
        const l = document.getElementById("left-panel");
        if (!l.classList.contains("open") || l.dataset.view !== "git") ui.togglePanel("git");
        await app.scm.refresh();
        await __t.sleep(500);
        return true;
      });
      const btn = '[...document.querySelectorAll("#panel-git .scm-act")].find((b) => (b.title || b.dataset.tip) === "Create pull request on GitHub")';
      t.ok(await until(t, new Function("return !!" + btn)), "the Git panel has a pull request button");
      await d.left(btn);
      t.ok(await until(t, () => document.getElementById("custom-prompt-modal")?.style.display === "flex" || !!document.querySelector(".modal-overlay input:focus")), "on main it asks for a new branch");
      await d.type(name);
      await d.key("Return");
      t.ok(await until(t, () => !!document.getElementById("pr-modal"), undefined, 40000), "the form opens after the push: " + await t.page(() => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join(" | ")));
      t.eq(g("rev-parse", "main"), g("rev-parse", "origin/main"), "main goes back to GitHub's main, the commits live on the new branch");
      const filled = await t.page(() => { const f = [...document.querySelectorAll("#pr-modal .modal-field")]; return { title: f[0].value, base: f[1].value, body: f[2].value }; });
      t.eq(filled.base, "main");
      t.ok(/Mouse test change/.test(filled.title + filled.body), JSON.stringify(filled));
      await d.key("ctrl+a");
      await d.type("Cooper mouse test pull request");
      await d.left('[...document.querySelectorAll("#pr-modal .modal-btn")].find((b) => b.textContent === "Create")');
      t.ok(await until(t, () => /Pull request #\d+ is open/.test(document.getElementById("custom-confirm-modal")?.textContent || ""), undefined, 40000), "Cooper says it is open: " + await t.page(() => (document.getElementById("custom-confirm-modal")?.textContent || "") + " | " + [...document.querySelectorAll(".toast, #pr-modal .gh-error, #pr-modal .modal-error")].map((x) => x.textContent).join(" | ")));
      const number = Number(/#(\d+)/.exec(await t.page(() => document.getElementById("custom-confirm-modal").textContent))[1]);
      await d.left('document.getElementById("custom-confirm-cancel")');
      const pr = await gh("GET", "/repos/" + REPO + "/pulls/" + number);
      t.eq({ title: pr.json?.title, head: pr.json?.head?.ref, base: pr.json?.base?.ref, state: pr.json?.state }, { title: "Cooper mouse test pull request", head: name, base: "main", state: "open" }, "GitHub has the pull request");
      await gh("PATCH", "/repos/" + REPO + "/pulls/" + number, { state: "closed" });
      await gh("DELETE", "/repos/" + REPO + "/git/refs/heads/" + name);
      await t.page(async () => { await __t.closeAll(); ui.togglePanel("git"); return true; });
    },
  },
  {
    name: "real GitHub: Ship with a real mouse reviews, checks, branches, commits, pushes, opens the pull request, merges it on GitHub and goes back to main",
    timeout: 360,
    async run(t) {
      need(t);
      if (!ROOT) t.skip("the clone test did not run");
      const d = driver(t);
      if (!d) t.skip("needs --headless");
      const root = ROOT;
      const g = (...a) => t.sh("git", a, root).toString().trim();
      g("checkout", "-q", "main");
      g("pull", "-q", "--ff-only", "origin", "main");
      g("config", "user.name", "Cooper test");
      g("config", "user.email", "test@cooper.invalid");
      const br = "feat/cart-" + stamp;
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "cooper-studio-test", version: "1.0.0", scripts: { test: "node -e \"process.exit(0)\"" } }, null, 2) + "\n");
      fs.writeFileSync(path.join(root, "cart.js"), "export const total = (items) => items.reduce((sum, i) => sum + i.price, 0);\nexport const shipped = \"" + stamp + "\";\n");
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.text("{\"summary\": \"Adds a cart total.\", \"issues\": []}")] },
        { blocks: [reply.text(br)] },
        { blocks: [reply.text("Add a cart total\n\nAdds up the item prices.")] },
        { blocks: [reply.text("{\"title\": \"Add a cart total (Ship test)\", \"body\": \"## What changed\\n- A cart total\\n\\nOpened by Cooper's Ship test.\"}")] },
      );
      await t.page(pageHelpers);
      await t.page(async ({ key }) => {
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.ship?.stopWatching?.();
        localStorage.setItem("cooper.ship.auto", "0");
        const l = document.getElementById("left-panel");
        if (!l.classList.contains("open") || l.dataset.view !== "git") ui.togglePanel("git");
        await app.scm.refresh();
        await __t.sleep(400);
        return true;
      }, { key: t.ai.key });
      t.ok(await until(t, () => !!document.querySelector("#panel-git .scm-ship")), "the Git panel has a Ship button");
      await d.left('document.querySelector("#panel-git .scm-ship")');
      t.ok(await until(t, (s) => /is-ok/.test(new Function("return " + s)()), stepState("review"), 30000), "review ok: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(0, 500)));
      t.ok(await until(t, (s) => /is-ok/.test(new Function("return " + s)()), stepState("checks"), 90000), "checks ok: " + await t.page(() => document.querySelector('#ship-sheet [data-step="checks"]')?.innerText));
      t.ok(await until(t, () => !!document.querySelector('#ship-sheet [data-step="branch"] input'), null, 30000), "offers a branch");
      await d.left(stepBtn("branch", "Create branch"));
      t.ok(await until(t, () => !!document.querySelector('#ship-sheet [data-step="commit"] textarea'), null, 30000), "commit step");
      await d.left(stepBtn("commit", "Commit"));
      t.ok(await until(t, () => !!document.querySelector('#ship-sheet [data-step="pull"] input'), null, 60000), "pushed, PR form: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(-600)));
      const remoteBranch = await gh("GET", "/repos/" + REPO + "/branches/" + encodeURIComponent(br));
      t.eq(remoteBranch.status, 200, "the branch is on GitHub");
      await d.left(stepBtn("pull", "Open pull request"));
      t.ok(await until(t, () => /is-ok/.test(document.querySelector('#ship-sheet [data-step="pull"]')?.className || ""), null, 30000), "the pull request is open: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(-600)));
      const list = await gh("GET", "/repos/" + REPO + "/pulls?state=open&head=" + REPO.split("/")[0] + ":" + encodeURIComponent(br));
      const pr = list.json?.[0];
      t.eq(pr?.title, "Add a cart total (Ship test)", "GitHub has it");
      t.ok(/Ship test/.test(pr?.body || ""), "with the AI description");
      t.ok(await until(t, () => !!document.querySelector("#ship-sheet .ship-pr"), null, 30000), "Ship follows it");
      t.ok(await until(t, () => new RegExp("#\\d+").test(document.getElementById("status-ship")?.textContent || "")), "status bar shows it");
      let ready = false;
      for (let i = 0; i < 20 && !ready; i++) {
        await d.left('document.querySelector("#ship-sheet .ship-refresh")').catch(() => null);
        ready = !!(await until(t, () => document.querySelector("#ship-sheet .ship-merge")?.disabled === false, null, 4000));
      }
      t.ok(ready, "Merge unlocks: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(-800)));
      await d.left('document.querySelector("#ship-sheet .ship-merge")');
      t.ok(await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex"), "asks before merging");
      await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await until(t, (s) => !!new Function("return " + s)(), watchBtn("Back to main"), 40000), "merged, offers Back to main: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(-600)));
      const after = await gh("GET", "/repos/" + REPO + "/pulls/" + pr.number);
      t.eq(after.json?.merged, true, "GitHub says merged");
      await d.left(watchBtn("Back to main"));
      t.ok(await until(t, () => !document.getElementById("ship-sheet"), null, 30000), "Ship closes");
      t.eq(g("branch", "--show-current"), "main", "back on main");
      t.ok(fs.readFileSync(path.join(root, "cart.js"), "utf8").includes(stamp), "with the merged code");
      const gone = await gh("GET", "/repos/" + REPO + "/branches/" + encodeURIComponent(br));
      if (gone.status !== 404) await gh("DELETE", "/repos/" + REPO + "/git/refs/heads/" + br);
      t.eq(gone.status, 404, "the branch was deleted on GitHub");
      await t.page(async () => { app.ship?.stopWatching?.(); await __t.closeAll(); return true; });
    },
  },
  {
    name: "real GitHub: a pull request is listed and read with numbered diff lines, a review with an inline comment is posted, and asking for changes on your own pull request gives a clear answer",
    timeout: 180,
    async run(t) {
      need(t);
      if (!ROOT) t.skip("the clone test did not run");
      const root = ROOT;
      const g = (...a) => t.sh("git", a, root).toString().trim();
      g("checkout", "-q", "main");
      g("pull", "-q", "--ff-only", "origin", "main");
      const br = "cooper-review-" + stamp;
      g("checkout", "-q", "-b", br);
      fs.writeFileSync(path.join(root, "eggs.js"), "const hens = 3;\nlet eggs = 0;\nfunction count() {\n  return eggs * hens\n}\n");
      g("add", "-A");
      g("-c", "user.name=Cooper test", "-c", "user.email=test@cooper.invalid", "commit", "-q", "-m", "Count eggs");
      await t.page(async () => { await app.scm.refresh(); await app.scm.push(); await __t.sleep(1500); return true; }, null, 120000);
      const made = await gh("POST", "/repos/" + REPO + "/pulls", { title: "Count eggs (review test)", head: br, base: "main", body: "Adds an egg counter." });
      t.eq(made.status, 201, made.text.slice(0, 300));
      const number = made.json.number;
      try {
        const r = await t.page(async (number) => {
          const out = {};
          const found = await app.ghReview.list();
          out.repo = found.repo;
          out.listed = found.pulls.some((p) => p.number === number);
          const read = await app.ghReview.read(number);
          out.text = read.text;
          out.outside = await app.ghReview.check(number, [{ path: "eggs.js", line: 40, body: "x" }]).then(() => "ok").catch((e) => String(e.message || e));
          out.comment = await app.ghReview.post(app.ghReview.normalize({ number, verdict: "comment", summary: "Looks fine, one nit.", comments: [{ path: "eggs.js", line: 4, body: "Missing semicolon." }] })).then((x) => x.state).catch((e) => "err " + (e.message || e));
          out.request = await app.ghReview.post(app.ghReview.normalize({ number, verdict: "request_changes", summary: "Please add the semicolon." })).then((x) => "ok " + x.state).catch((e) => "err " + (e.message || e));
          return out;
        }, number, 120000);
        t.eq(r.repo, REPO);
        t.eq(r.listed, true, "the pull request is listed");
        t.ok(/Count eggs \(review test\)/.test(r.text) && /4 \+  return eggs \* hens/.test(r.text), r.text.slice(0, 800));
        t.ok(/eggs\.js:40 is not a line of the diff/.test(r.outside), r.outside);
        t.eq(r.comment, "COMMENTED", "the review with an inline comment is posted: " + r.comment);
        const reviews = await gh("GET", "/repos/" + REPO + "/pulls/" + number + "/comments");
        t.ok((reviews.json || []).some((c) => c.path === "eggs.js" && c.line === 4 && /semicolon/.test(c.body)), "GitHub has the inline comment");
        console.log("REAL request_changes on own PR: " + r.request);
        t.ok(/^ok/.test(r.request) || /own pull request/i.test(r.request), "asking for changes on your own pull request: " + r.request);
      } finally {
        await gh("PATCH", "/repos/" + REPO + "/pulls/" + number, { state: "closed" });
        await gh("DELETE", "/repos/" + REPO + "/git/refs/heads/" + br);
        g("checkout", "-q", "main");
      }
    },
  },
];
