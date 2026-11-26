import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function find(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === name) return p;
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const hit = find(p, name);
      if (hit) return hit;
    }
  }
  return null;
}

const gitOut = (args) => spawnSync("git", args, { encoding: "utf8" }).stdout.trim();

export default [
  {
    name: "signing in checks the token, keeps it private and shows the account in the git panel",
    async run(t) {
      const dir = t.dir("signin", { "a.txt": "a\n" });
      const r = await t.page(async ({ dir, token }) => {
        await __t.openFolder(dir);
        if (document.getElementById("left-panel").dataset.view !== "git" || !document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("git");
        await __t.until(() => document.querySelector("#panel-git .scm-github"), 5000);
        const before = document.querySelector("#panel-git .scm-github").textContent;
        const done = app.github.signIn();
        await __t.until(() => document.querySelector(".gh-modal .gh-token"), 3000);
        const field = document.querySelector(".gh-modal .gh-token");
        const ok = document.querySelector(".gh-modal .modal-btn.primary");
        field.value = "ghp_wrongToken";
        ok.click();
        await __t.until(() => document.querySelector(".gh-modal .gh-error")?.textContent, 15000);
        const wrong = document.querySelector(".gh-modal .gh-error").textContent;
        field.value = token;
        ok.click();
        const signed = await done;
        await __t.sleep(200);
        const after = document.querySelector("#panel-git .scm-github").textContent;
        return { before, wrong, signed, after, state: app.github.state(), type: field.type };
      }, { dir, token: t.github.token }, 60000);
      t.ok(r.before.includes("Sign in"), r.before);
      t.ok(/did not accept/.test(r.wrong), r.wrong);
      t.eq(r.signed, true);
      t.ok(r.after.includes("@cooper-test"), r.after);
      t.eq(r.state.signed_in, true);
      t.eq(r.state.store, "file");
      t.eq(r.type, "password");
      const file = find(t.root, "github-token");
      t.ok(file, "token file");
      t.eq(fs.readFileSync(file, "utf8"), t.github.token);
      t.eq(fs.statSync(file).mode & 0o777, 0o600);
      t.ok(t.github.state.requests.every((q) => !q.url.includes(t.github.token)), "token never in a URL");
    },
  },
  {
    name: "Publish to GitHub turns a plain folder into a pushed private repository",
    async run(t) {
      const dir = t.dir("publish", { "main.py": "print('hi')\n", "README.md": "# demo\n" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        const done = app.github.publish();
        await __t.until(() => document.querySelector(".gh-modal input.modal-field"), 5000);
        const name = document.querySelector(".gh-modal input.modal-field");
        const steps = [...document.querySelectorAll(".gh-modal .gh-steps li")].map((li) => li.textContent);
        name.value = "demo-app";
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await __t.answerConfirm(false, 30000);
        await done;
        await __t.sleep(300);
        const box = document.querySelector("#panel-git .scm-github")?.textContent || "";
        return { steps, box, error: document.querySelector(".gh-modal .gh-error")?.textContent || "" };
      }, dir, 60000);
      t.eq(r.error, "");
      t.eq(r.steps.length, 3);
      const made = t.github.state.repos.find((x) => x.full_name === "cooper-test/demo-app");
      t.ok(made, "repository created");
      t.eq(made.private, true);
      t.eq(gitOut(["--git-dir", made.clone_url, "log", "--format=%s", "main"]), "Initial commit");
      t.eq(gitOut(["--git-dir", made.clone_url, "ls-tree", "--name-only", "main"]).split("\n").sort(), ["README.md", "main.py"]);
      t.eq(gitOut(["-C", dir, "remote", "get-url", "origin"]), made.clone_url);
      t.eq(gitOut(["--git-dir", made.clone_url, "log", "--format=%ae", "main"]), "test@cooper.invalid");
    },
  },
  {
    name: "Clone lists your repositories, clones the chosen one and opens it",
    async run(t) {
      const seeded = t.github.addRepo("seeded-app", { "app.js": "console.log(1);\n" });
      const parent = t.dir("clone-parent");
      const r = await t.page(async ({ parent, want }) => {
        localStorage.setItem("cooper.clone.parent", parent);
        const done = app.github.clone();
        await __t.until(() => [...document.querySelectorAll(".gh-modal .gh-repo-name")].some((n) => n.textContent === want), 15000);
        const names = [...document.querySelectorAll(".gh-modal .gh-repo-name")].map((n) => n.textContent);
        const filter = document.querySelector(".gh-modal .gh-filter");
        filter.value = "seeded";
        filter.dispatchEvent(new Event("input"));
        const rows = [...document.querySelectorAll(".gh-modal .gh-repo")];
        rows[0].click();
        const url = document.querySelector(".gh-modal .gh-url").value;
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await done;
        await __t.until(() => app.explorer.root()?.endsWith("seeded-app"), 15000);
        await __t.sleep(300);
        return { names, shown: rows.length, url, root: app.explorer.root() };
      }, { parent, want: seeded.full_name }, 60000);
      t.ok(r.names.includes("cooper-test/seeded-app"), JSON.stringify(r.names));
      t.eq(r.shown, 1);
      t.eq(r.url, seeded.clone_url);
      t.eq(r.root, path.join(parent, "seeded-app"));
      t.eq(fs.readFileSync(path.join(parent, "seeded-app", "app.js"), "utf8"), "console.log(1);\n");
    },
  },
  {
    name: "signing out removes the token from this computer",
    async run(t) {
      const r = await t.page(async () => {
        const done = app.github.signOut();
        await __t.answerConfirm(true, 5000);
        await done;
        await __t.sleep(200);
        return { state: app.github.state(), box: document.querySelector("#panel-git .scm-github")?.textContent || "" };
      });
      t.eq(r.state.signed_in, false);
      t.ok(r.box.includes("Sign in"), r.box);
      t.eq(find(t.root, "github-token"), null);
    },
  },
];
