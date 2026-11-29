import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(100);
  }
  return null;
}

export function gitProject(base) {
  const dir = makeProject(base, { rich: true });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: "2026-11-27T10:00:00", GIT_COMMITTER_DATE: "2026-11-27T10:00:00" };
  const git = (cwd, ...a) => execFileSync("git", a, { cwd, env, stdio: "ignore" });
  const remote = path.join(base, "hen-shop-remote.git");
  const mate = path.join(base, "hen-shop-mate");
  fs.rmSync(remote, { recursive: true, force: true });
  fs.rmSync(mate, { recursive: true, force: true });
  git(base, "clone", "-q", "--bare", dir, remote);
  git(dir, "remote", "add", "origin", remote);
  git(dir, "fetch", "-q", "origin");
  git(dir, "branch", "-q", "-u", "origin/main", "main");
  git(dir, "switch", "-q", "feature/coupons");
  const prices = path.join(dir, "src/prices.js");
  const original = fs.readFileSync(prices, "utf8");
  fs.writeFileSync(prices, original.replace("export const VAT = 0.2;", "export const VAT = 0.18;"));
  git(dir, "commit", "-q", "-am", "Lower VAT for coupon orders");
  git(dir, "switch", "-q", "main");
  git(dir, "push", "-q", "origin", "feature/checkout", "feature/coupons");
  git(base, "clone", "-q", remote, mate);
  git(mate, "config", "user.name", "Ada");
  git(mate, "config", "user.email", "ada@hen-shop.example");
  fs.appendFileSync(path.join(mate, "README.md"), "- Free delivery on Sundays\n");
  git(mate, "commit", "-q", "-am", "Add free delivery on Sundays");
  git(mate, "push", "-q", "origin", "main");
  fs.writeFileSync(prices, original.replace("export const VAT = 0.2;", "export const VAT = 0.21;"));
  const cart = path.join(dir, "src/cart.js");
  fs.writeFileSync(cart, fs.readFileSync(cart, "utf8")
    .replace("export function total(items) {", "export function total(items = []) {")
    .replace("return cart.filter((i) => i.id !== id);", "return cart.filter((item) => item.id !== id);"));
  fs.appendFileSync(path.join(dir, "src/app.js"), "console.log(\"debug: shop started\");\n");
  fs.writeFileSync(path.join(dir, "docs/ideas.md"), "# Ideas\n\n- Gift cards\n- Egg subscriptions\n");
  const plain = path.join(base, "egg-timer");
  fs.rmSync(plain, { recursive: true, force: true });
  fs.mkdirSync(path.join(plain, "src"), { recursive: true });
  fs.writeFileSync(path.join(plain, "README.md"), "# Egg timer\n\nBoils the perfect egg.\n");
  fs.writeFileSync(path.join(plain, "src", "timer.js"), "export const soft = 6 * 60;\nexport const hard = 10 * 60;\n");
  return { dir, plain };
}

export default [
  {
    name: "git promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const base = path.dirname(t.dir("promo-base", {}));
      const { dir, plain } = gitProject(base);
      const panel = 'document.getElementById("panel-git")';
      const byTitle = (title, scope = panel) => "(" + scope + ".querySelector('[title=" + JSON.stringify(title) + "],[data-promo-title=" + JSON.stringify(title) + "]'))";
      const byTitleStart = (title, scope = panel) => "([..." + scope + ".querySelectorAll('[title],[data-promo-title]')].find((n) => (n.getAttribute('title') || n.dataset.promoTitle || '').startsWith(" + JSON.stringify(title) + ")))";
      const section = (name) => '[...document.querySelectorAll("#panel-git .scm-section")].find((s) => (s.querySelector(".scm-section-title")?.textContent || "") === ' + JSON.stringify(name) + ")";
      const rowIn = (name, rel) => "(" + section(name) + '?.querySelector(".scm-row[data-rel=\\"' + rel + '\\"]"))';
      const menuItem = (label) => '[...document.querySelectorAll(".context-menu .menu-item")].filter((n) => n.getBoundingClientRect().height > 0).find((n) => n.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
      const shown = (expr, ms = 4000) => until(t, new Function("try { const n = " + expr + "; return !!n && n.getBoundingClientRect().height > 0; } catch (_) { return false; }"), null, ms);
      const prompt = async (text) => {
        await until(t, () => document.getElementById("custom-prompt-modal")?.style.display === "flex", null, 4000);
        await t.sleep(250);
        await s.key("ctrl+a");
        await s.type(text, 55);
        await t.sleep(250);
        await s.key("Return");
        await t.sleep(500);
      };
      const confirmOk = async () => {
        await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 4000);
        await t.sleep(600);
        await s.click('document.getElementById("custom-confirm-ok")');
        await t.sleep(400);
      };
      const settled = async () => { await until(t, () => !window.app.scm?.state?.busy && !document.querySelector("#panel-git .is-busy"), null, 12000); await t.sleep(250); };
      const more = async (label) => {
        for (let i = 0; i < 3; i++) {
          await settled();
          await s.click(byTitleStart("More: undo last commit"));
          if (await shown(menuItem(label), 1500)) break;
          await s.key("Escape");
        }
        await pick(label);
      };
      const message = async (text, { append = false } = {}) => {
        await settled();
        await s.click('document.getElementById("scm-message")');
        await t.page((append) => { const m = document.getElementById("scm-message"); m.focus(); if (append) m.setSelectionRange(m.value.length, m.value.length); else m.select(); return true; }, append);
        await t.sleep(150);
        await s.type(text, 35);
        await t.sleep(250);
      };
      const commitKey = async () => {
        await s.key("ctrl+Return");
        if (await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 2500)) {
          await t.sleep(700);
          await s.click('document.getElementById("custom-confirm-ok")');
        }
        await settled();
      };
      const gitCli = (...a) => { try { execFileSync("git", a, { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, stdio: "ignore" }); return true; } catch (_) { return false; } };
      const rowAct = async (name, rel, title) => { await s.point(rowIn(name, rel), { dx: -60, ms: 200 }); await t.sleep(150); await s.click(byTitle(title, rowIn(name, rel))); };
      const headAct = async (name, title) => { await s.point("(" + section(name) + ').querySelector(".scm-section-head")', { ms: 200 }); await t.sleep(150); await s.click(byTitle(title, "(" + section(name) + ")")); };
      const pick = async (label) => { await shown(menuItem(label), 3000); await t.sleep(250); await s.click(menuItem(label)); };

      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("shell", "bash");
        const right = document.getElementById("right-panel");
        if (right.classList.contains("open")) right.classList.remove("open");
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open")) ui.togglePanel("explorer");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        await app.openFile(dir + "/src/cart.js");
        await __t.sleep(900);
        return true;
      }, dir);
      const s = await stage(t);
      await t.page(() => { document.getElementById("left-panel").style.setProperty("--left-panel-w", "330px"); window.app.scheduleLayout?.(); return true; });
      await t.sleep(600);
      const park = () => s.glide(2400, 1150, 160);

      const rec = s.record(path.join(OUT, "git-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1500, 900, 10);

      await s.scene({ title: "Every change in one place.", sub: "Modified, new and deleted files, with their letters.", keys: [["Ctrl", "Shift", "G"]] }, async () => {
        await s.click('document.getElementById("btn-git")');
        await shown(section("Changes"), 5000);
        await t.sleep(400);
        for (const rel of ["src/cart.js", "src/prices.js", "docs/ideas.md"]) await s.point(rowIn("Changes", rel), { dx: -40, ms: 220 });
        await t.sleep(700);
      });

      await s.scene({ title: "Fetch and pull.", sub: "See what your team pushed, then bring it in.", keys: [["↓"]] }, async () => {
        await s.click(byTitle("Fetch"));
        await settled();
        await until(t, () => /↓/.test(document.querySelector("#panel-git .scm-branch")?.textContent || ""), null, 6000);
        await s.point('document.querySelector("#panel-git .scm-branch")', { ms: 220 });
        await t.sleep(900);
        await s.click(byTitle("Pull"));
        await settled();
        await t.sleep(1200);
      });

      await s.scene({ title: "Review every change.", sub: "Click a file to see its diff side by side." }, async () => {
        await s.click(rowIn("Changes", "src/cart.js"), { dx: -40 });
        await until(t, () => !!document.querySelector(".monaco-diff-editor"), null, 5000);
        await park();
        await t.sleep(1500);
      });
      await t.page(async (p) => { ui.closeDiff?.(); await __t.closeAll(); await app.openFile(p); return true; }, dir + "/src/cart.js");
      await t.sleep(500);

      await s.scene({ title: "A list or a tree.", sub: "Group changes by folder when there are many." }, async () => {
        await s.click(byTitleStart("Show changes as a"));
        await t.sleep(1100);
        await s.click(byTitleStart("Show changes as a"));
        await t.sleep(600);
      });

      await s.scene({ title: "Changes right in the gutter.", sub: "Click a mark to see the old lines." }, async () => {
        await shown('document.querySelector(".editor-group.is-focused .cooper-gutter")', 4000);
        await s.click('document.querySelector(".editor-group.is-focused .cooper-gutter")', { dx: 0 });
        await shown('document.querySelector(".cooper-peek")', 3000);
        await t.sleep(900);
        await s.click(byTitleStart("Next change", "document.querySelector('.cooper-peek')"));
        await t.sleep(1000);
      });

      await s.scene({ title: "Stage just one change.", sub: "Not the whole file, only the part you pick." }, async () => {
        await s.click(byTitleStart("Stage only this change", "document.querySelector('.cooper-peek')"));
        await shown(section("Staged changes"), 4000);
        await park();
        await t.sleep(1300);
      });
      await t.page(() => { document.querySelector(".cooper-peek")?.querySelector("[title^=Close],[data-promo-title^=Close]")?.click(); return true; });
      await s.key("Escape");

      await s.scene({ title: "Stage and unstage in a click.", keys: [["+"], ["−"]] }, async () => {
        await rowAct("Changes", "src/prices.js", "Stage");
        await settled();
        await t.sleep(600);
        await headAct("Changes", "Stage all");
        await settled();
        await t.sleep(700);
        await headAct("Staged changes", "Unstage all");
        await settled();
        await t.sleep(800);
      });

      await s.scene({ title: "Throw away what you don't need.", sub: "Discard a file's changes. New files go to the trash." }, async () => {
        await rowAct("Changes", "src/app.js", "Discard changes");
        await confirmOk();
        await settled();
        await t.sleep(900);
      });

      await s.scene({ title: "Commit with Ctrl+Enter.", sub: "Nothing staged? Everything goes in.", keys: [["Ctrl", "Enter"]] }, async () => {
        await message("Raise VAT to 21 percent");
        await commitKey();
        await until(t, () => /↑/.test(document.querySelector("#panel-git .scm-branch")?.textContent || ""), null, 6000);
        await t.sleep(1000);
      });

      await s.scene({ title: "Fix the last commit.", sub: "Amend brings back its message so you can change it." }, async () => {
        await s.click('document.getElementById("scm-amend")');
        await t.sleep(900);
        await message(" for the shop", { append: true });
        await s.click('document.querySelector("#panel-git .scm-commit-btn")');
        await settled();
        await t.sleep(1000);
      });

      await s.scene({ title: "Undo the last commit.", sub: "Its changes come back, staged and ready." }, async () => {
        await more("Undo last commit");
        await settled();
        await shown(section("Staged changes"), 4000);
        await t.sleep(1100);
        await message("Raise VAT to 21 percent");
        await commitKey();
        await t.sleep(600);
      });

      await s.scene({ title: "Push when you are ready.", sub: "Ahead and behind counts are always on the branch." }, async () => {
        await s.point('document.querySelector("#panel-git .scm-branch")', { ms: 220 });
        await t.sleep(500);
        await s.click(byTitle("Push"));
        await settled();
        await t.sleep(1100);
        await s.click(byTitleStart("Sync with"));
        await settled();
        await t.sleep(900);
      });

      await s.scene({ title: "Branches in a click.", sub: "Switch, or start a new one from where you are." }, async () => {
        await s.click('document.querySelector("#panel-git .scm-branch")');
        await pick("feature/checkout");
        await settled();
        await t.sleep(900);
        await s.click('document.querySelector("#panel-git .scm-branch")');
        await pick("main");
        await settled();
        await t.sleep(600);
        await s.click('document.querySelector("#panel-git .scm-branch")');
        await pick("+ Create new branch");
        await prompt("feature/delivery");
        await settled();
        await t.sleep(900);
      });

      await s.scene({ title: "Rename or delete a branch." }, async () => {
        await more("Rename this branch");
        await prompt("feature/sunday-delivery");
        await settled();
        await t.sleep(800);
        await s.click('document.querySelector("#panel-git .scm-branch")');
        await pick("main");
        await settled();
        await t.sleep(400);
        await more("Delete a branch");
        await pick("feature/sunday-delivery");
        await t.sleep(400);
        if (await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 2500)) await s.click('document.getElementById("custom-confirm-ok")');
        await settled();
        await t.sleep(900);
      });

      await t.page(async (p) => { await app.openFile(p); const m = monaco.editor.getModel(monaco.Uri.file(p)); m.setValue(m.getValue().replace("return cart;", "return cart; ")); return true; }, dir + "/src/cart.js");
      await t.page(async () => { await app.saveFile(); await window.app.scm?.refresh?.(); return true; });
      await t.sleep(800);
      await s.scene({ title: "Stash it for later.", sub: "Put half-done work away, then bring it back." }, async () => {
        await headAct("Changes", "Stash all changes");
        await prompt("Half-done coupon work");
        await settled();
        await shown('document.querySelector("#panel-git .scm-stashes")', 4000);
        await t.sleep(1000);
        await s.click('document.querySelector("#panel-git .scm-stashes .scm-row")', { button: 3, dx: -40 });
        await pick("Pop");
        await settled();
        await t.sleep(1000);
      });
      await t.page(async () => {
        const st = window.app.scm?.state;
        await __t.closeAll();
        return !!st;
      });

      await settled();
      {
        const prices = path.join(dir, "src/prices.js");
        fs.writeFileSync(prices, fs.readFileSync(prices, "utf8").replace(/export const VAT = [0-9.]+;/, "export const VAT = 0.21;"));
        gitCli("add", "-A");
        gitCli("commit", "-q", "-m", "Raise VAT to 21 percent");
        gitCli("merge", "feature/coupons");
      }
      await t.page(async () => { await window.app.scm?.refresh?.(); return true; });
      await t.sleep(1200);
      await s.scene({ title: "Merge conflicts, solved in the editor.", sub: "Accept current, incoming or both, then mark it resolved." }, async () => {
        await shown(section("Merge conflicts"), 5000);
        await rowAct("Merge conflicts", "src/prices.js", "Open file");
        await shown('[...document.querySelectorAll(".codelens-decoration a")].find((a) => /Accept incoming/.test(a.textContent))', 6000);
        await t.sleep(700);
        await s.click('[...document.querySelectorAll(".codelens-decoration a")].find((a) => /Accept incoming/.test(a.textContent))');
        await t.sleep(700);
        await s.key("ctrl+s");
        await t.sleep(500);
        await s.point('(' + section("Merge conflicts") + ').querySelector(".scm-row")', { dx: -60, ms: 200 });
        await t.sleep(150);
        await s.click(byTitle("Mark as resolved (stage)", '(' + section("Merge conflicts") + ')'));
        await settled();
        await t.sleep(500);
        await message("Merge the coupon VAT");
        await commitKey();
        await t.sleep(1000);
      });

      await t.page(async (p) => { await __t.closeAll(); await app.openFile(p); return true; }, dir + "/src/cart.js");
      await t.sleep(700);
      await s.scene({ title: "Who changed this line?", sub: "Blame sits at the end of the line you are on." }, async () => {
        await s.click('[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.includes("addItem"))', { dx: 120 });
        await t.sleep(900);
        await s.key("Down");
        await s.key("Down");
        await t.sleep(700);
        await s.click('[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.includes("removeItem"))', { dx: 120 });
        await t.sleep(1100);
      });

      await s.scene({ title: "The history of any file.", sub: "Pick a commit and compare it with your version." }, async () => {
        await s.key("ctrl+shift+p");
        await t.sleep(300);
        await s.type("history of this file", 35);
        await t.sleep(300);
        await s.key("Return");
        await until(t, () => (document.getElementById("command-palette-input")?.placeholder || "").startsWith("History of") && document.querySelectorAll("#command-palette-list .quick-item").length > 1, null, 6000);
        await t.sleep(600);
        await s.click('document.querySelectorAll("#command-palette-list .quick-item")[1]');
        await until(t, () => !!document.querySelector(".monaco-diff-editor"), null, 5000);
        await park();
        await t.sleep(1400);
      });
      await t.page(async () => { ui.closeDiff?.(); return true; });

      await s.scene({ title: "GitHub, built in.", sub: "Sign in, clone and publish without the terminal." }, async () => {
        await s.point('document.querySelector("#panel-git .scm-github-actions")', { ms: 260 });
        await t.sleep(400);
        await s.click('[...document.querySelectorAll("#panel-git .scm-github-actions .gh-btn")].find((b) => /Clone/.test(b.textContent))');
        await t.sleep(900);
        await s.type("https://github.com/hen-shop/eggs.git", 30);
        await t.sleep(1000);
        await s.key("Escape");
        await t.sleep(400);
      });

      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); return true; }, plain);
      await t.sleep(1500);
      await t.page(() => { if (!document.getElementById("panel-git")?.offsetParent) ui.togglePanel("git"); return true; });
      await t.sleep(800);
      await s.scene({ title: "Start a repository anywhere.", sub: "One click turns any folder into a git repository." }, async () => {
        await shown('document.querySelector("#panel-git .scm-init button")', 5000);
        await s.click('document.querySelector("#panel-git .scm-init button")');
        await until(t, () => !!document.querySelector("#panel-git .scm-section"), null, 6000);
        await t.sleep(1500);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "git-shots.json"), { title: { head: "Git", sub: "Commit, branch and sync without leaving the editor." } });
      console.log("PROMO shots saved");
    },
  },
];
