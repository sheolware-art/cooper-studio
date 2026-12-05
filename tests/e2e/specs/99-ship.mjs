import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

const C = ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test"];

async function until(t, fn, arg, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

const stepBtn = (id, label) => '[...document.querySelectorAll("#ship-sheet .ship-step[data-step=\\"' + id + '\\"] .ship-step-actions button")].find((b) => b.textContent.trim() === ' + JSON.stringify(label) + ")";
const watchBtn = (label) => '[...document.querySelectorAll("#ship-sheet .ship-watch button")].find((b) => b.offsetParent && b.textContent.trim() === ' + JSON.stringify(label) + ")";
const stepState = (id) => 'document.querySelector("#ship-sheet .ship-step[data-step=\\"' + id + '\\"]")?.className || ""';

export async function setup(t, name, files) {
  const REPO = "cooper-test/" + name;
  const dir = t.dir(name, files);
  const bare = t.dir(name + "-remote", {});
  const g = (...a) => t.sh("git", a, dir).toString().trim();
  t.sh("git", ["init", "-q", "--bare", "-b", "main"], bare);
  g("init", "-q", "-b", "main");
  g("add", "-A"); g(...C, "commit", "-q", "-m", "first");
  g("config", "user.name", "Hen"); g("config", "user.email", "hen@farm.test");
  g("remote", "add", "origin", "https://github.com/" + REPO + ".git");
  g("remote", "set-url", "--push", "origin", bare);
  g("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  g("config", "url." + bare + ".insteadOf", "https://github.com/" + REPO + ".git");
  g("push", "-q", "origin", "main");
  g("fetch", "-q", "origin");
  t.github.linkBare(REPO, bare);
  await t.page(pageHelpers);
  await t.page(async ({ dir, token, key }) => {
    await window.__TAURI__.core.invoke("github_sign_in", { token });
    await app.github.reload?.();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode("edits");
    app.aiChat.newChat(true);
    app.ship?.stopWatching?.();
    localStorage.setItem("cooper.ship.auto", "0");
    await __t.openFolder(dir);
    const l = document.getElementById("left-panel");
    if (!l.classList.contains("open") || l.dataset.view !== "git") ui.togglePanel("git");
    await app.scm.refresh();
    await __t.sleep(400);
    return true;
  }, { dir, token: t.github.token, key: t.ai.key });
  t.ai.reset();
  return { dir, bare, g, REPO };
}

const PKG = JSON.stringify({ name: "hens", version: "1.0.0", scripts: { test: "node -e \"process.exit(0)\"" } }, null, 2) + "\n";

export default [
  {
    name: "Ship with a real mouse: one button reviews the changes with AI, runs the project's checks, makes a branch off main, commits, pushes and opens a pull request written by the AI",
    needs: ["git"],
    timeout: 300,
    async run(t) {
      const d = driver(t);
      const { dir, bare, g, REPO } = await setup(t, "ship-one", { "package.json": PKG, "cart.js": "export const total = (items) => items.length;\n" });
      fs.writeFileSync(path.join(dir, "cart.js"), "export const total = (items) => items.reduce((sum, i) => sum + i.price, 0);\n");
      fs.writeFileSync(path.join(dir, "eggs.js"), "export const eggs = 12;\n");
      t.ai.state.claude.push(
        { blocks: [reply.text("{\"summary\": \"The cart total now adds up the prices.\", \"issues\": []}")] },
        { blocks: [reply.text("feat/cart-total")] },
        { blocks: [reply.text("Add up prices in the cart total\n\nThe total counted items instead of adding their prices.")] },
        { blocks: [reply.text("{\"title\": \"Add up prices in the cart total\", \"body\": \"## What changed\\n- The cart total adds prices\\n\\n## How it was tested\\n- Tests pass\"}")] },
      );
      t.ok(await until(t, () => !!document.querySelector("#panel-git .scm-ship")), "the Git panel has a Ship button");
      await d.left('document.querySelector("#panel-git .scm-ship")');
      t.ok(await until(t, () => !!document.getElementById("ship-sheet")), "Ship opens over the Git panel");
      t.ok(await until(t, (s) => /is-ok/.test(new Function("return " + s)()), stepState("review"), 20000), "the AI review finds no problems: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(0, 400)));
      t.ok(await until(t, (s) => /is-ok/.test(new Function("return " + s)()), stepState("checks"), 60000), "the project's tests run and pass: " + await t.page(() => document.querySelector('#ship-sheet [data-step="checks"]')?.innerText));
      t.ok(await until(t, () => !!document.querySelector('#ship-sheet [data-step="branch"] input'), null, 20000), "on main it offers a new branch");
      t.eq(await t.page(() => document.querySelector('#ship-sheet [data-step="branch"] input').value), "feat/cart-total", "named by the AI");
      await d.left(stepBtn("branch", "Create branch"));
      t.ok(await until(t, () => !!document.querySelector('#ship-sheet [data-step="commit"] textarea'), null, 20000), "the commit step shows the message");
      t.eq(g("branch", "--show-current"), "feat/cart-total", "the branch is checked out");
      t.ok(/Add up prices in the cart total/.test(await t.page(() => document.querySelector('#ship-sheet [data-step="commit"] textarea').value)), "the AI wrote the commit message");
      t.ok(/2 files/.test(await t.page(() => document.querySelector('#ship-sheet [data-step="commit"] .ship-files')?.textContent || "")), "both changed files are in it");
      await d.left(stepBtn("commit", "Commit"));
      t.ok(await until(t, () => !!document.querySelector('#ship-sheet [data-step="pull"] input'), null, 30000), "after the push the pull request form opens: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(-600)));
      t.ok(/feat\/cart-total/.test(t.sh("git", ["--git-dir", bare, "branch"], dir).toString()), "the branch is on GitHub");
      t.eq(g("status", "--porcelain"), "", "nothing is left uncommitted");
      const form = await t.page(() => ({ title: document.querySelector('#ship-sheet [data-step="pull"] input').value, body: document.querySelector('#ship-sheet [data-step="pull"] textarea').value, base: document.querySelectorAll('#ship-sheet [data-step="pull"] input')[1].value }));
      t.eq(form.title, "Add up prices in the cart total");
      t.ok(/## What changed/.test(form.body), "the AI wrote the description");
      t.eq(form.base, "main");
      await d.left(stepBtn("pull", "Open pull request"));
      t.ok(await until(t, () => /is-ok/.test(document.querySelector('#ship-sheet [data-step="pull"]')?.className || ""), null, 15000), "the pull request is open");
      const created = (t.github.state.created || []).filter((c) => c.repo === REPO)[0];
      t.eq(created?.head, "feat/cart-total");
      t.eq(created?.base, "main");
      t.ok(/What changed/.test(created?.body || ""), "GitHub got the description");
      t.ok(await until(t, () => !!document.querySelector("#ship-sheet .ship-pr"), null, 15000), "Ship now follows the pull request");
      t.ok(await until(t, () => /#1/.test(document.getElementById("status-ship")?.textContent || "")), "and the status bar shows it");
      const prompts = t.ai.claudeRequests().map((r) => JSON.stringify(r.body.messages).slice(0, 400));
      t.ok(/Review this change/.test(prompts[0]) && /items.reduce/.test(JSON.stringify(t.ai.claudeRequests()[0].body)), "the review saw the diff");
      t.ok(/eggs = 12/.test(JSON.stringify(t.ai.claudeRequests()[0].body)), "and the new file");
      await t.page(() => { app.ship.stopWatching(); app.ship.close(); return true; });
    },
  },
  {
    name: "Ship stops at real problems: the AI review lists a serious issue with file and line, Fix with AI hands it to the assistant, and failing tests offer to fix or go on",
    needs: ["git"],
    timeout: 300,
    async run(t) {
      const d = driver(t);
      const failPkg = JSON.stringify({ name: "hens", version: "1.0.0", scripts: { test: "node -e \"process.exit(require('fs').readFileSync('cart.js','utf8').includes('TODO') ? 1 : 0)\"" } }, null, 2) + "\n";
      const { dir, REPO } = await setup(t, "ship-two", { "package.json": failPkg, "cart.js": "export const total = 1;\n" });
      fs.writeFileSync(path.join(dir, "cart.js"), "export const total = 1;\nconst key = \"sk-live-123\"; // TODO\n");
      t.ai.state.claude.push(
        { blocks: [reply.text("{\"summary\": \"Adds a key.\", \"issues\": [{\"severity\": \"high\", \"file\": \"cart.js\", \"line\": 2, \"problem\": \"A secret key is in the code\", \"fix\": \"Remove it\"}]}")] },
        { blocks: [reply.tool("write_file", { path: "cart.js", content: "export const total = 1;\n" })] },
        { blocks: [reply.text("I removed the key.")] },
        { blocks: [reply.text("{\"summary\": \"Nothing left.\", \"issues\": []}")] },
      );
      await d.left('document.querySelector("#panel-git .scm-ship")');
      t.ok(await until(t, () => /is-fail/.test(document.querySelector('#ship-sheet [data-step="review"]')?.className || ""), null, 20000), "the review stops on a serious issue");
      const issue = await t.page(() => document.querySelector('#ship-sheet [data-step="review"] .ship-issue')?.innerText || "");
      t.ok(/high/i.test(issue) && /cart\.js:2/.test(issue) && /secret key/.test(issue), "it shows severity, file:line and the problem: " + issue);
      await d.left('document.querySelector(\'#ship-sheet [data-step="review"] .ship-where\')');
      t.ok(await until(t, () => /cart\.js$/.test(app.explorer.active() || "") && editor.getPosition().lineNumber === 2), "clicking the place opens the file at the line");
      await d.left(stepBtn("review", "Fix with AI"));
      t.ok(await until(t, () => /is-ok/.test(document.querySelector('#ship-sheet [data-step="review"]')?.className || ""), null, 30000), "after the assistant fixes it the review passes: " + await t.page(() => document.querySelector('#ship-sheet [data-step="review"]')?.innerText));
      t.eq(fs.readFileSync(path.join(dir, "cart.js"), "utf8"), "export const total = 1;\n", "the assistant removed the key");
      const sent = t.ai.claudeRequests()[1];
      t.ok(/secret key/.test(JSON.stringify(sent?.body?.messages || [])), "the assistant got the findings");
      t.ok(await until(t, () => /is-(ok|fail|ask)/.test(document.querySelector('#ship-sheet [data-step="checks"]')?.className || ""), null, 60000), "then the checks run");
      t.ok(/is-ok/.test(await t.page(() => document.querySelector('#ship-sheet [data-step="checks"]')?.className || "")), "and pass without the TODO");
      t.ok(await until(t, (s) => !!new Function("return " + s)(), stepBtn("branch", "Stop"), 20000), "it goes on to the branch");
      await d.left(stepBtn("branch", "Stop"));
      t.ok(await until(t, () => !app.ship.state().running), "Stop ends the run");
      await t.page(() => { app.ship.close(); return true; });
      fs.writeFileSync(path.join(dir, "cart.js"), "export const total = 1; // TODO\n");
      t.ai.state.claude.push({ blocks: [reply.text("{\"summary\": \"A note.\", \"issues\": []}")] });
      await d.left('document.querySelector("#panel-git .scm-ship")');
      t.ok(await until(t, () => /is-fail/.test(document.querySelector('#ship-sheet [data-step="checks"]')?.className || "") && !!document.querySelector('#ship-sheet [data-step="checks"] .ship-step-actions button'), null, 60000), "failing tests stop the run");
      const card = await t.page(() => document.querySelector('#ship-sheet [data-step="checks"]')?.innerText || "");
      t.ok(/1 of 1 fail/.test(card) && /Fix with AI/.test(card) && /Go on anyway/.test(card) && /Run again/.test(card), "with Fix with AI, Run again and Go on anyway: " + card);
      await d.left(stepBtn("checks", "Stop"));
      t.ok(await until(t, () => !app.ship.state().running), "and Stop ends it");
      await t.page(() => { app.ship.close(); return true; });
    },
  },
  {
    name: "Ship follows the pull request's checks on GitHub: a failed job is explained from its log (the token never goes to the log server), runs again, is fixed by the AI and the fix is sent, then the checks turn green",
    needs: ["git"],
    timeout: 300,
    async run(t) {
      const d = driver(t);
      const { dir, g, REPO } = await setup(t, "ship-ci", { "package.json": PKG, "cart.js": "export const total = 1;\n" });
      await t.page(() => { localStorage.setItem("cooper.ship.auto", "1"); return true; });
      fs.writeFileSync(path.join(dir, "cart.js"), "export const total = (items) => items.length;\n");
      t.ai.state.claude.push(
        { blocks: [reply.text("{\"summary\": \"Count items.\", \"issues\": []}")] },
        { blocks: [reply.text("fix/total")] },
        { blocks: [reply.text("Count the items in the total")] },
        { blocks: [reply.text("{\"title\": \"Count the items\", \"body\": \"## What changed\\n- total counts items\"}")] },
      );
      await d.left('document.querySelector("#panel-git .scm-ship")');
      t.ok(await until(t, () => !!document.querySelector("#ship-sheet .ship-pr"), null, 60000), "with Go on its own it runs to the open pull request: " + await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(-500)));
      const sha = t.github.pull(REPO, 1).head.sha;
      t.eq(sha, g("rev-parse", "HEAD"), "GitHub sees the pushed commit");
      t.github.setChecks(sha, [
        { id: 501, name: "build", status: "completed", conclusion: "failure", html_url: "https://github.com/" + REPO + "/runs/501", details_url: "https://github.com/" + REPO + "/actions/runs/77/job/501", app: { slug: "github-actions" } },
        { id: 502, name: "lint", status: "completed", conclusion: "success", html_url: "https://github.com/" + REPO + "/runs/502", details_url: "https://github.com/" + REPO + "/actions/runs/77/job/502", app: { slug: "github-actions" } },
      ]);
      t.github.setLog(501, "2026-12-05T10:00:00.0000000Z Run npm test\n2026-12-05T10:00:01.0000000Z TypeError: items.length is not a function in cart.js\n##[error]Process completed with exit code 1.\n");
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, () => /1 of 2 failed/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "the checks show 1 of 2 failed");
      t.ok(await until(t, () => /✗/.test(document.getElementById("status-ship")?.textContent || "")), "the status bar turns red");
      t.ai.state.claude.push({ blocks: [reply.text("The tests failed because cart.js calls items.length as if it were a function.")] });
      await d.left(watchBtn("Why did it fail?"));
      t.ok(await until(t, () => /calls items.length as if it were a function/.test(document.querySelector("#ship-sheet .ship-explain")?.innerText || ""), null, 20000), "the AI explains the failure in plain words");
      t.ok(/TypeError: items.length is not a function/.test(JSON.stringify(t.ai.claudeRequests().at(-1).body)), "from the job's log");
      t.ok(!/2026-12-05T10:00:01/.test(JSON.stringify(t.ai.claudeRequests().at(-1).body)), "without the log's timestamps");
      t.ok((t.github.state.blobAuth || []).length > 0 && t.github.state.blobAuth.every((a) => a === ""), "the GitHub token is not sent to the log server: " + JSON.stringify(t.github.state.blobAuth));
      await d.left(watchBtn("Run again"));
      t.ok(await (async () => { for (let i = 0; i < 40; i++) { if (t.github.state.calls.some((c) => c.rerun === 77)) return true; await t.sleep(150); } return false; })(), "Run again asks GitHub to rerun the failed jobs of run 77");
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "cart.js", content: "export const total = (items) => items.length;\nexport const count = total;\n" })] },
        { blocks: [reply.text("I fixed cart.js.")] },
        { blocks: [reply.text("Fix the failing build")] },
      );
      await d.left(watchBtn("Fix with AI"));
      t.ok(await until(t, () => /unsent change/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || ""), null, 30000), "after the AI's fix Ship offers to send it: " + await t.page(() => document.querySelector("#ship-sheet .ship-watch")?.innerText.slice(-400)));
      t.ok(/build/.test(JSON.stringify(t.ai.claudeRequests().at(-3).body)) && /TypeError/.test(JSON.stringify(t.ai.claudeRequests().at(-3).body)), "the assistant got the check name and the log");
      await d.left(watchBtn("Send the changes"));
      t.ok(await until(t, () => /is-ok/.test(document.querySelector('#ship-sheet [data-step="push"]')?.className || ""), null, 30000), "the fix is committed and pushed: " + await t.page(() => document.querySelector("#ship-sheet .ship-steps")?.innerText));
      t.eq(g("log", "-1", "--format=%s"), "Fix the failing build", "with the AI's commit message");
      const fixed = g("rev-parse", "HEAD");
      t.github.setChecks(fixed, [
        { id: 503, name: "build", status: "completed", conclusion: "success", html_url: "x", details_url: "https://github.com/" + REPO + "/actions/runs/78/job/503", app: { slug: "github-actions" } },
        { id: 504, name: "lint", status: "completed", conclusion: "success", html_url: "x", details_url: "https://github.com/" + REPO + "/actions/runs/78/job/504", app: { slug: "github-actions" } },
      ]);
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, () => /all 2 passed/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "the new commit's checks pass");
      t.ok(await until(t, () => /✓/.test(document.getElementById("status-ship")?.textContent || "")), "and the status bar turns green");
      await t.page(() => { localStorage.setItem("cooper.ship.auto", "0"); app.ship.stopWatching(); app.ship.close(); return true; });
    },
  },
  {
    name: "Ship handles review and merge: a draft is marked ready, a review comment gets an AI reply and is resolved, changes requested lock Merge until approval, a real conflict with main is brought in and finished, then it merges, deletes the branch and goes back to main",
    needs: ["git"],
    timeout: 300,
    async run(t) {
      const d = driver(t);
      const { dir, bare, g, REPO } = await setup(t, "ship-merge", { "package.json": PKG, "cart.js": "export const total = 1;\n", "notes.txt": "hens\n" });
      await t.page(() => { localStorage.setItem("cooper.ship.auto", "1"); return true; });
      fs.writeFileSync(path.join(dir, "notes.txt"), "hens and ducks\n");
      t.ai.state.claude.push(
        { blocks: [reply.text("{\"summary\": \"Ducks.\", \"issues\": []}")] },
        { blocks: [reply.text("feat/ducks")] },
        { blocks: [reply.text("Add ducks to the notes")] },
        { blocks: [reply.text("{\"title\": \"Add ducks\", \"body\": \"## What changed\\n- ducks\"}")] },
      );
      await d.left('document.querySelector("#panel-git .scm-ship")');
      t.ok(await until(t, () => !!document.querySelector("#ship-sheet .ship-pr"), null, 60000), "the pull request is open");
      await t.page(() => { localStorage.setItem("cooper.ship.auto", "0"); return true; });
      const pr = t.github.pull(REPO, 1);
      Object.assign(pr, { draft: true, mergeable_state: "draft" });
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, (s) => !!new Function("return " + s)(), watchBtn("Ready for review")), "a draft offers Ready for review");
      await d.left(watchBtn("Ready for review"));
      t.ok(await until(t, () => !/Ready for review/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "") && /Merge/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "after it the Merge section shows");
      t.ok(t.github.state.calls.some((c) => c.graphql === "markPullRequestReadyForReview" && c.variables.id === "PR_1"), "through GitHub's GraphQL API");
      const box = t.github.talk(REPO, 1);
      box.review_comments.push({ id: 301, path: "notes.txt", line: 1, body: "Please write ducks with a capital D.", user: { login: "rev" }, diff_hunk: "@@ -1 +1 @@\n-hens\n+hens and ducks" });
      box.reviews.push({ id: 1, state: "CHANGES_REQUESTED", user: { login: "rev" }, body: "One small thing" });
      t.github.addThread(REPO, 1, { id: "T301", comment: 301 });
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, () => /Please write ducks/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "the review comment shows");
      t.ok(/rev asked for changes/.test(await t.page(() => document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "and that changes were asked for");
      t.ok(await t.page(() => document.querySelector("#ship-sheet .ship-merge")?.disabled === true), "Merge is locked while changes are requested");
      t.ok(/1 comment/.test(await t.page(() => document.getElementById("status-ship")?.textContent || "")), "the status bar counts the comment");
      await d.left('document.querySelector("#ship-sheet .ship-comment .ship-where")');
      t.ok(await until(t, () => /notes\.txt$/.test(app.explorer.active() || "")), "the comment's place opens in the editor");
      t.ai.state.claude.push({ blocks: [reply.text("Good catch, it now says Ducks.")] });
      await d.left(watchBtn("Reply"));
      t.ok(await until(t, () => /now says Ducks/.test(document.querySelector("#ship-sheet .ship-comment textarea")?.value || ""), null, 20000), "the AI drafts a reply you can edit");
      await d.left(watchBtn("Send reply"));
      t.ok(await (async () => { for (let i = 0; i < 60; i++) { if (t.github.state.calls.some((c) => c.reply === 301)) return true; await t.sleep(150); } return false; })(), "the reply goes to the comment's thread");
      await d.left(watchBtn("Resolve"));
      t.ok(await until(t, () => !/Please write ducks/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "Resolve closes the conversation");
      t.ok(t.github.state.calls.some((c) => c.graphql === "resolveReviewThread" && c.variables.id === "T301"), "on GitHub");
      box.reviews.push({ id: 2, state: "APPROVED", user: { login: "rev" }, body: "" });
      const work = t.dir("ship-merge-other", {});
      t.sh("git", ["clone", "-q", bare, work], work);
      fs.writeFileSync(path.join(work, "notes.txt"), "hens and geese\n");
      t.sh("git", ["-C", work, ...C, "commit", "-qam", "geese"], work);
      t.sh("git", ["-C", work, "push", "-q", "origin", "main"], work);
      Object.assign(pr, { mergeable: false, mergeable_state: "dirty" });
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, () => /rev approved/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || "")), "the approval shows");
      t.ok(await until(t, (s) => !!new Function("return " + s)(), watchBtn("Bring in main")), "a conflict with main offers to bring main in");
      await d.left(watchBtn("Bring in main"));
      t.ok(await until(t, () => /Conflicts in 1 file/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || ""), null, 30000), "the conflict shows with its file: " + await t.page(() => document.querySelector("#ship-sheet .ship-watch")?.innerText.slice(-400)));
      fs.writeFileSync(path.join(dir, "notes.txt"), "hens, Ducks and geese\n");
      await d.left(watchBtn("I fixed them · finish"));
      t.ok(await until(t, () => /is-ok/.test(document.querySelector('#ship-sheet [data-step="push"]')?.className || ""), null, 30000), "finishing commits the merge and pushes it");
      t.ok(/geese/.test(t.sh("git", ["--git-dir", bare, "show", "feat/ducks:notes.txt"], dir).toString()), "the branch on GitHub has main's change and yours");
      Object.assign(pr, { mergeable: true, mergeable_state: "behind" });
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, (s) => !!new Function("return " + s)(), watchBtn("Update the branch")), "a branch behind main offers Update the branch");
      await d.left(watchBtn("Update the branch"));
      t.ok(await (async () => { for (let i = 0; i < 60; i++) { if (t.github.state.calls.some((c) => c.updateBranch === 1)) return true; await t.sleep(150); } return false; })(), "GitHub is asked to update it");
      await d.left('document.querySelector("#ship-sheet .ship-refresh")');
      t.ok(await until(t, () => document.querySelector("#ship-sheet .ship-merge")?.disabled === false), "everything is ready and Merge unlocks");
      t.eq(await t.page(() => document.querySelector("#ship-sheet .ship-select")?.value), "squash", "squash is the default");
      await d.left('document.querySelector("#ship-sheet .ship-merge")');
      t.ok(await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex"), "it asks before merging");
      await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await (async () => { for (let i = 0; i < 60; i++) { if (t.github.state.calls.some((c) => c.merge === 1)) return true; await t.sleep(150); } return false; })(), "the merge goes to GitHub");
      const call = t.github.state.calls.find((c) => c.merge === 1);
      t.eq(call.method, "squash");
      t.eq(call.sha, t.github.pull(REPO, 1).head.sha, "with the head commit, so nothing newer is merged by mistake");
      t.ok(t.github.state.calls.some((c) => c.deleteBranch === "feat/ducks"), "and the branch is deleted on GitHub");
      t.ok(await until(t, (s) => !!new Function("return " + s)(), watchBtn("Back to main")), "Ship shows it merged and offers to go back to main");
      await d.left(watchBtn("Back to main"));
      t.ok(await until(t, () => !document.getElementById("ship-sheet"), null, 20000), "after going back Ship closes");
      t.eq(g("branch", "--show-current"), "main", "you are on main");
      t.eq(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "hens, Ducks and geese\n", "with the merged code");
      t.ok(!/feat\/ducks/.test(g("branch", "--list")), "the local branch is gone");
      t.ok(await t.page(() => !document.getElementById("status-ship")), "the status bar item is gone");
    },
  },
];
