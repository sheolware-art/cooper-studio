import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(150);
  }
  return false;
}

const lines = (n, name) => Array.from({ length: n }, (_, i) => "const " + name + (i + 1) + " = " + (i + 1) + ";").join("\n") + "\n";
const lit = () => editor.getModel().getAllDecorations().filter((d) => d.options.className === "ai-changed-line").map((d) => [d.range.startLineNumber, d.range.endLineNumber]);

export default [
  {
    name: "files changed by another program (like Claude Code in the terminal) open in Cooper with exactly the changed lines lit and a mark in the tree, the terminal keeps the keyboard, and Cooper's own writes, ignored files and big bursts do not jump around",
    async run(t) {
      const dir = t.dir("outside", { "app.js": lines(8, "a"), "lib.js": lines(10, "b"), ".gitignore": "dist/\n" });
      const g = (...args) => execFileSync("git", ["-c", "user.name=Hen", "-c", "user.email=hen@farm.invalid", ...args], { cwd: dir });
      g("init", "-q");
      g("add", "-A");
      g("commit", "-qm", "start");
      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); app.updateConfig("followOutside", true); await app.openFile(p + "/app.js"); return true; }, dir);
      await t.page("window.__lit = " + lit.toString());
      await t.page(() => { const panel = document.getElementById("bottom-panel"); if (!panel.classList.contains("open")) window.ui.toggleTerminal(); else window.ui.bottomView?.("terminal"); return true; });
      t.ok(await until(t, () => document.getElementById("bottom-panel").classList.contains("open") && document.getElementById("term-input")?.offsetParent != null), "a terminal is open");
      await t.page(() => { document.getElementById("term-input").focus(); return true; });
      await t.sleep(400);

      fs.writeFileSync(path.join(dir, "lib.js"), lines(10, "b").replace("const b3 = 3;", "const b3 = \"three\";"));
      t.ok(await until(t, (p) => app.explorer.active() === p, dir + "/lib.js"), "a file changed outside Cooper opens");
      t.ok(await until(t, (want) => JSON.stringify(__lit()) === want, JSON.stringify([[3, 3]])), "only the changed line lights up, compared with git: " + JSON.stringify(await t.page(() => __lit())));
      t.eq(await t.page((p) => app.aiLive.marks().get(p), dir + "/lib.js"), "edited");
      t.eq(await t.page(() => document.activeElement?.id), "term-input", "the terminal keeps the keyboard: " + JSON.stringify(await t.page(() => ({ active: (document.activeElement?.tagName || "") + "." + String(document.activeElement?.className || "").slice(0, 40), panel: document.getElementById("bottom-panel").className }))));

      fs.writeFileSync(path.join(dir, "lib.js"), lines(10, "b").replace("const b3 = 3;", "const b3 = \"three\";").replace("const b9 = 9;", "const b9 = \"nine\";"));
      t.ok(await until(t, (want) => JSON.stringify(__lit()) === want, JSON.stringify([[9, 9]])), "a second change lights only the newest line: " + JSON.stringify(await t.page(() => __lit())));

      await t.page((p) => app.openFile(p + "/app.js"), dir);
      fs.writeFileSync(path.join(dir, "app.js"), lines(8, "a").replace("const a2 = 2;", "const a2 = 22;\nconst extra = 0;"));
      t.ok(await until(t, (want) => app.explorer.active().endsWith("/app.js") && JSON.stringify(__lit()) === want, JSON.stringify([[2, 3]])), "an open file reloads with its changed lines lit: " + JSON.stringify(await t.page(() => __lit())));

      fs.writeFileSync(path.join(dir, "fresh.js"), "export const fresh = true;\n");
      t.ok(await until(t, (p) => app.explorer.active() === p, dir + "/fresh.js"), "a new file opens");
      t.eq(await t.page((p) => app.aiLive.marks().get(p), dir + "/fresh.js"), "new", "marked as new");

      await t.page((p) => app.openFile(p + "/app.js"), dir);
      await t.page((p) => app.fsx.writeText(p + "/mine.js", "cooper wrote this\n"), dir);
      fs.mkdirSync(path.join(dir, "dist"));
      fs.writeFileSync(path.join(dir, "dist", "out.js"), "built\n");
      await t.sleep(2500);
      await t.page(() => app.outside.idle());
      t.ok((await t.page(() => app.explorer.active())).endsWith("/app.js"), "Cooper's own write and a git-ignored build file do not open: " + await t.page(() => app.explorer.active()));

      for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(dir, "gen" + i + ".js"), "x\n");
      t.ok(await until(t, () => __t.toasts().some((x) => /12 files changed outside Cooper/.test(x))), "a burst of files only says how many changed: " + JSON.stringify(await t.page(() => __t.toasts())));
      t.ok((await t.page(() => app.explorer.active())).endsWith("/app.js"), "and does not open them");
      t.eq(await t.page((p) => app.aiLive.marks().get(p), dir + "/gen0.js"), "edited", "they are marked in the tree");

      await t.page(() => { app.updateConfig("followOutside", false); return true; });
      fs.writeFileSync(path.join(dir, "quiet.js"), "shh\n");
      await t.sleep(2500);
      await t.page(() => app.outside.idle());
      t.ok((await t.page(() => app.explorer.active())).endsWith("/app.js"), "turned off, nothing opens");
      await t.page(() => { app.outside.session(true); return true; });
      fs.writeFileSync(path.join(dir, "claude.js"), "from claude code\n");
      t.ok(await until(t, (p) => app.explorer.active() === p, dir + "/claude.js"), "starting Claude Code from Cooper turns it on for the session");
      await t.page(() => { app.outside.session(false); window.ui.toggleTerminal(); return __t.closeAll(); });
    },
  },
];
