import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const C = ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test"];

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(150);
  }
  return false;
}

export default [
  {
    name: "create a pull request with a real mouse: from main it offers a new branch, pushes it, fills the title and the commit list, and GitHub gets the right head, base, body and draft flag",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = t.dir("prrepo", { "a.txt": "one\n" });
      const bare = t.dir("prrepo-remote", {});
      const g = (...a) => t.sh("git", a, dir).toString().trim();
      t.sh("git", ["init", "-q", "--bare", "-b", "main"], bare);
      g("init", "-q", "-b", "main");
      g("add", "-A"); g(...C, "commit", "-q", "-m", "first");
      g("remote", "add", "origin", "https://github.com/cooper-test/coop.git");
      g("remote", "set-url", "--push", "origin", bare);
      g("push", "-q", "origin", "main");
      g("update-ref", "refs/remotes/origin/main", "main");
      fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n"); g(...C, "commit", "-q", "-am", "add the second egg");
      fs.writeFileSync(path.join(dir, "b.txt"), "b\n"); g("add", "-A"); g(...C, "commit", "-q", "-m", "lay a new file");
      await t.page(pageHelpers);
      await t.page(async ({ dir, token }) => {
        await window.__TAURI__.core.invoke("github_sign_in", { token });
        await app.github.refresh?.();
        await __t.openFolder(dir);
        const l = document.getElementById("left-panel");
        if (!l.classList.contains("open") || l.dataset.view !== "git") ui.togglePanel("git");
        await app.scm.refresh();
        await __t.sleep(500);
        return true;
      }, { dir, token: t.github.token });
      t.ok(await until(t, () => [...document.querySelectorAll("#panel-git .scm-act")].some((b) => (b.title || b.dataset.tip) === "Create pull request on GitHub")), "the Git panel has a pull request button");
      await d.left('[...document.querySelectorAll("#panel-git .scm-act")].find((b) => (b.title || b.dataset.tip) === "Create pull request on GitHub")');
      t.ok(await until(t, () => document.getElementById("custom-prompt-modal")?.style.display === "flex" || !!document.querySelector(".modal-overlay input:focus")), "on main it asks for a new branch: " + await t.page(() => JSON.stringify({ modals: [...document.querySelectorAll(".modal-overlay")].filter((m) => getComputedStyle(m).display !== "none").map((m) => (m.id || "") + ":" + m.textContent.trim().slice(0, 120)), toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent.trim()), signed: app.github.state().signed_in })));
      await d.type("more-eggs");
      await d.key("Return");
      t.ok(await until(t, () => !!document.getElementById("pr-modal"), undefined, 20000), "the form opens after the push: " + await t.page(() => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join(" | ")));
      t.eq(g("branch", "--show-current"), "more-eggs", "the new branch is checked out");
      t.ok(/more-eggs/.test(t.sh("git", ["--git-dir", bare, "branch"], dir).toString()), "and pushed");
      const filled = await t.page(() => { const f = [...document.querySelectorAll("#pr-modal .modal-field")]; return { title: f[0].value, base: f[1].value, body: f[2].value, focus: document.activeElement === f[0] }; });
      t.eq(filled.base, "main", "the base is the default branch");
      t.ok(/add the second egg|lay a new file/.test(filled.title), "the title comes from the commits: " + filled.title);
      t.ok(/- add the second egg/.test(filled.body) && /- lay a new file/.test(filled.body), "the description lists the commits: " + filled.body);
      t.eq(filled.focus, true, "the title has the cursor");
      await d.key("ctrl+a");
      await d.type("More eggs for the farm");
      await d.left('document.querySelector("#pr-modal .pr-draft input")');
      await d.left('[...document.querySelectorAll("#pr-modal .modal-btn")].find((b) => b.textContent === "Create")');
      t.ok(await until(t, () => /Pull request #\d+ is open/.test(document.getElementById("custom-confirm-modal")?.textContent || "")), "Cooper says it is open: " + JSON.stringify(await t.page(() => ({ toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent), confirm: document.getElementById("custom-confirm-modal")?.textContent || "", pr: !!document.getElementById("pr-modal"), btns: [...document.querySelectorAll("#pr-modal .modal-btn")].map((b) => b.textContent + (b.disabled ? "(off)" : "")), draft: document.querySelector("#pr-modal .pr-draft input")?.checked, title: document.querySelector("#pr-modal .modal-field")?.value }))) + " gh=" + JSON.stringify(t.github.state.created || null));
      const made = t.github.state.created?.[0] || {};
      t.eq({ repo: made.repo, title: made.title, head: made.head, base: made.base, draft: made.draft }, { repo: "cooper-test/coop", title: "More eggs for the farm", head: "more-eggs", base: "main", draft: true }, "GitHub got the pull request");
      t.ok(/lay a new file/.test(made.body || ""), "with the description");
      await d.left('document.getElementById("custom-confirm-cancel")');
      await t.page(async () => { await window.__TAURI__.core.invoke("github_sign_out"); await __t.closeAll(); ui.togglePanel("git"); return true; });
    },
  },
];
