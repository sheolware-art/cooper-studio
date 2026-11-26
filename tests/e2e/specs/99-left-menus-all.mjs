import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 8000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

function helpers() {
  window.__scmRow = (section, rel) => {
    const sec = [...document.querySelectorAll("#panel-git .scm-section")].find((s) => s.querySelector(".scm-section-title")?.textContent === section);
    return sec ? [...sec.querySelectorAll(".scm-row")].find((r) => r.dataset.rel === rel) || null : null;
  };
  window.__stashRow = () => document.querySelector("#panel-git .scm-stash-row");
  window.__scmItem = (label) => [...document.querySelectorAll(".context-menu.scm-menu .menu-item")].find((x) => x.querySelector("span")?.textContent.trim() === label);
  window.__clip = [];
  if (!window.__clipReal) {
    window.__clipReal = navigator.clipboard.writeText;
    navigator.clipboard.writeText = async (x) => { window.__clip.push(String(x)); };
  }
  return true;
}

function restore() {
  if (window.__clipReal) { navigator.clipboard.writeText = window.__clipReal; window.__clipReal = null; }
  return true;
}

export default [
  {
    name: "left panel menus one by one: the file tree's Undo, Redo and Collapse all, and every item of the git change, conflict and stash menus, clicked with a real mouse",
    needs: ["git"],
    async run(t) {
      try { await this.body(t); } finally { await t.page(restore); }
    },
    async body(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("left-menus", { "a.txt": "one\n", "c.txt": "base\n", "sub/b.txt": "bee\n" });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "first"], dir);
      await t.page(pageHelpers);
      await t.page(helpers);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        ui.leftView("explorer");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      }, dir);
      await t.sleep(800);

      await d.right('__row("a.txt")');
      await d.op("createFile");
      await t.sleep(300);
      await d.type("made.txt");
      await d.key("Return");
      t.ok(await until(t, (p) => app.fsx.exists(p), 5000, path.join(dir, "made.txt")), "New file made made.txt");
      await t.sleep(400);
      await d.right('__row("a.txt")');
      await t.sleep(150);
      t.ok(await t.page(() => !document.querySelector('.context-menu [data-op="undo"]').classList.contains("disabled") && document.querySelector('.context-menu [data-op="undo"]').offsetParent !== null), "the menu offers Undo");
      await d.op("undo");
      t.ok(await until(t, (p) => app.fsx.exists(p).then((x) => !x), 5000, path.join(dir, "made.txt")), "Undo in the menu takes the new file back");
      await t.sleep(400);
      await d.right('__row("a.txt")');
      await d.op("redo");
      t.ok(await until(t, (p) => app.fsx.exists(p), 5000, path.join(dir, "made.txt")), "Redo in the menu makes it again");
      fs.rmSync(path.join(dir, "made.txt"), { force: true });

      await d.left('__row("sub")');
      t.ok(await until(t, () => __row("sub")?.classList.contains("open") && !!__row("b.txt")), "the folder opens");
      await d.right('__row("b.txt")');
      await t.sleep(150);
      t.ok(await t.page(() => !document.querySelector('.context-menu [data-op="collapseAll"]')?.offsetParent), "a file's menu has no Collapse all");
      await d.key("Escape");
      await d.right('__row("sub")');
      await d.op("collapseAll");
      t.ok(await until(t, () => !__row("sub")?.classList.contains("open") && !__row("b.txt")), "Collapse all in the menu closes it");

      fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n");
      await t.page(async () => {
        ui.leftView("git");
        await app.scm.refresh();
        return true;
      });
      t.ok(await until(t, () => !!__scmRow("Changes", "a.txt")), "the change is listed");
      const pick = async (section, rel, label) => {
        await d.right('__scmRow("' + section + '", "' + rel + '")');
        await until(t, (l) => !!__scmItem(l), 3000, label);
        await d.left('__scmItem("' + label + '")');
        await t.sleep(300);
      };
      const labels = await (async () => {
        await d.right('__scmRow("Changes", "a.txt")');
        await t.sleep(200);
        const l = await t.page(() => [...document.querySelectorAll(".context-menu.scm-menu .menu-item span:not(.menu-key)")].map((x) => x.textContent.trim()));
        await d.key("Escape");
        return l;
      })();
      t.eq(labels, ["Open file", "Open changes", "Stage", "Discard changes", "Reveal in file tree", "File history", "Copy path", "Copy relative path"], "the change menu");

      await pick("Changes", "a.txt", "Open file");
      t.ok(await until(t, (p) => app.explorer.openPaths().includes(p), 5000, path.join(dir, "a.txt")), "Open file opens it");
      await t.page(async () => { await __t.closeAll(); ui.leftView("git"); return true; });
      await pick("Changes", "a.txt", "Open changes");
      t.ok(await until(t, () => { const c = document.getElementById("diff-view-container"); return c && c.style.display !== "none" && c.offsetHeight > 50; }, 5000), "Open changes shows the diff");
      await t.page(async () => { await __t.closeAll(); window.ui.closeDiff?.(); ui.leftView("git"); return true; });
      await pick("Changes", "a.txt", "Copy path");
      await pick("Changes", "a.txt", "Copy relative path");
      t.eq(await t.page(() => window.__clip.slice()), [path.join(dir, "a.txt"), "a.txt"], "Copy path and Copy relative path");
      await pick("Changes", "a.txt", "File history");
      t.ok(await until(t, () => /History of a\.txt/.test(document.getElementById("command-palette-input").placeholder) && document.getElementById("command-palette-modal").style.display === "flex", 4000), "File history lists the commits");
      await d.key("Escape");
      await t.sleep(200);
      await pick("Changes", "a.txt", "Reveal in file tree");
      const rv = await until(t, (p) => document.querySelector("#panel-explorer")?.offsetParent && (app.explorer.selection?.() || []).includes(p), 4000, path.join(dir, "a.txt"));
      t.ok(rv && (await t.page(() => __row("a.txt")?.classList.contains("selected"))), "Reveal in file tree shows and selects it");
      await t.page(() => { ui.leftView("git"); return true; });
      await t.sleep(300);
      await pick("Changes", "a.txt", "Stage");
      t.ok(await until(t, () => !!__scmRow("Staged changes", "a.txt")), "Stage moves it to Staged");
      await pick("Staged changes", "a.txt", "Unstage");
      t.ok(await until(t, () => !!__scmRow("Changes", "a.txt") && !__scmRow("Staged changes", "a.txt")), "Unstage moves it back");
      await pick("Changes", "a.txt", "Discard changes");
      await t.page(() => __t.answerConfirm(true).then(() => true));
      t.ok(await until(t, () => !__scmRow("Changes", "a.txt"), 5000), "Discard changes clears the row");
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\n", "and puts the committed text back");

      fs.writeFileSync(path.join(dir, "a.txt"), "one\nstashed\n");
      await t.page(async () => { await app.gitExtra.stashPush("menu wip"); await app.scm.refresh(); return true; });
      t.ok(await until(t, () => !!__stashRow()), "the stash is listed");
      await d.right("__stashRow()");
      await t.sleep(200);
      t.eq(await t.page(() => [...document.querySelectorAll(".context-menu.scm-menu .menu-item span:not(.menu-key)")].map((x) => x.textContent.trim())), ["Apply (keep the stash)", "Pop (apply and remove)", "Drop"], "the stash menu");
      await d.left('__scmItem("Apply (keep the stash)")');
      t.ok(await until(t, (p) => app.fsx.readText(p).then((x) => x === "one\nstashed\n"), 5000, path.join(dir, "a.txt")), "Apply brings the change back");
      t.ok(await until(t, () => !!__stashRow()), "and keeps the stash");
      fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
      await t.page(async () => { await app.scm.refresh(); return true; });
      await t.sleep(300);
      await d.right("__stashRow()");
      await until(t, () => !!__scmItem("Pop (apply and remove)"), 3000);
      await d.left('__scmItem("Pop (apply and remove)")');
      t.ok(await until(t, (p) => app.fsx.readText(p).then((x) => x === "one\nstashed\n"), 5000, path.join(dir, "a.txt")), "Pop brings the change back");
      t.ok(await until(t, () => !__stashRow(), 5000), "and removes the stash");
      await t.page(async () => { await app.gitExtra.stashPush("to drop"); await app.scm.refresh(); return true; });
      t.ok(await until(t, () => !!__stashRow()), "a new stash is listed");
      await d.right("__stashRow()");
      await until(t, () => !!__scmItem("Drop"), 3000);
      await d.left('__scmItem("Drop")');
      await t.page(() => __t.answerConfirm(true, 1500).then(() => true));
      t.ok(await until(t, () => !__stashRow(), 5000), "Drop removes the stash");
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\n", "and leaves the files alone");

      t.sh("git", ["checkout", "-q", "-b", "other"], dir);
      fs.writeFileSync(path.join(dir, "c.txt"), "other side\n");
      t.sh("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "other"], dir);
      t.sh("git", ["checkout", "-q", "main"], dir);
      fs.writeFileSync(path.join(dir, "c.txt"), "main side\n");
      t.sh("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "main"], dir);
      try { t.sh("git", ["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "other"], dir); } catch (_) {}
      fs.writeFileSync(path.join(dir, "c.txt"), "both sides\n");
      await t.page(async () => { await app.scm.refresh(); return true; });
      t.ok(await until(t, () => !!__scmRow("Merge conflicts", "c.txt"), 6000), "the conflict is listed");
      await pick("Merge conflicts", "c.txt", "Mark as resolved (stage)");
      t.ok(await until(t, () => !__scmRow("Merge conflicts", "c.txt") && !!__scmRow("Staged changes", "c.txt"), 6000), "Mark as resolved stages it");
    },
  },
];
