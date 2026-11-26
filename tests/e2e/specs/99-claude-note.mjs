import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function withEnv(t, bin, fn) {
  const saved = process.env.PATH;
  const rc = path.join(path.dirname(t.downloads), "home", ".bashrc");
  const rcText = fs.readFileSync(rc, "utf8");
  process.env.PATH = bin + path.delimiter + saved;
  fs.writeFileSync(rc, rcText + "export PATH=" + JSON.stringify(bin) + ":$PATH\n");
  await t.app.stop();
  await t.app.start();
  try { return await fn(); } finally {
    process.env.PATH = saved;
    fs.writeFileSync(rc, rcText);
    await t.app.stop();
    await t.app.start();
  }
}

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

export default [
  {
    name: "Claude Code started in Cooper's terminal gets a note that it runs inside Cooper, with the open folder and how the preview works; typed or from the Claude button, and not for its other subcommands",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("claude-bin", {});
      const log = path.join(t.dir("claude-log", {}), "calls.log");
      fs.writeFileSync(log, "");
      t.write(path.join(bin, "claude"), `#!/bin/sh
echo "ARGC $# FIRST $1 TERM_PROGRAM=$TERM_PROGRAM" >> ${JSON.stringify(log)}
for a in "$@"; do last="$a"; done
echo "ARGS last=$last" >> ${JSON.stringify(log)}
while [ $# -gt 0 ]; do if [ "$1" = "--append-system-prompt" ]; then printf 'NOTE<<%s>>NOTE\n' "$2" >> ${JSON.stringify(log)}; shift; fi; shift; done
echo "REST $*" >> ${JSON.stringify(log)}
echo "fake claude done"
`);
      fs.chmodSync(path.join(bin, "claude"), 0o755);
      const dir = t.dir("claude-project", { "README.md": "# hens\n" });
      await withEnv(t, bin, async () => {
        const d = driver(t);
        await t.page(pageHelpers);
        await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); app.updateConfig("followOutside", false); app.outside.session(false); return true; }, dir);
        await t.page(() => { if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal(); return true; });
        await t.sleep(500);
        await d.left('document.getElementById("term-input")');
        await d.type("claude");
        await d.key("Return");
        const first = await until(() => { const s = fs.readFileSync(log, "utf8"); return s.includes(">>NOTE") ? s : null; });
        t.ok(first, "typing claude in Cooper's terminal starts it: " + fs.readFileSync(log, "utf8"));
        t.ok(/ARGC 2 FIRST --append-system-prompt TERM_PROGRAM=CooperStudio/.test(first), "with Cooper's note as one argument, in a terminal that says it is Cooper: " + first.split("\n")[0]);
        t.ok(first.includes("Cooper Studio") && first.includes("The folder open in Cooper is: " + dir), "the note names Cooper and the open folder");
        t.ok(/Preview button/.test(first) && /File → Open Folder/.test(first), "and explains the preview and opening another folder");
        t.eq(await t.page(() => app.outside.on()), true, "following files changed by it turns on for the session");

        fs.writeFileSync(log, "");
        await t.page(() => window.app.runCommand('claude "make a small music player"').then(() => true));
        const second = await until(() => { const s = fs.readFileSync(log, "utf8"); return s.includes("ARGS") ? s : null; });
        t.ok(/ARGC 3 FIRST --append-system-prompt/.test(second || "") && /ARGS last=make a small music player/.test(second || ""), "a prompt given on the command line still reaches it as its own argument: " + second);

        for (const line of ["claude --version", "claude mcp list", "claude update"]) {
          fs.writeFileSync(log, "");
          await t.page((l) => window.app.runCommand(l).then(() => true), line);
          const got = await until(() => { const s = fs.readFileSync(log, "utf8"); return s.includes("ARGS") ? s : null; });
          t.ok(got && !got.includes("--append-system-prompt") && got.includes("FIRST " + line.slice(7).split(" ")[0]), line + " runs as typed: " + got);
        }

        fs.writeFileSync(log, "");
        await t.page(() => { app.outside.session(false); return true; });
        const btn = await t.page(() => { const b = [...document.querySelectorAll("button, .ai-provider, [data-action]")].find((x) => /Open Claude Code|Start Claude Code|Claude Code/.test(x.textContent || "") && typeof x.click === "function" && x.offsetParent !== null); return !!b; });
        await t.page(() => window.app.aiConnect?.openClaudeCode ? window.app.aiConnect.openClaudeCode().then(() => true) : window.app.runCommand("claude").then(() => true));
        const third = await until(() => { const s = fs.readFileSync(log, "utf8"); return s.includes(">>NOTE") ? s : null; });
        t.ok(third, "the Claude button starts it with the note too (button visible now: " + btn + ")");
        t.eq(await t.page(() => app.outside.on()), true);
        await t.page(() => { app.outside.session(false); return true; });

        fs.writeFileSync(log, "");
        t.ok(await t.page(() => app.commands.run("term.claudeCode")), "the command palette has Start Claude Code");
        t.ok(await until(() => fs.readFileSync(log, "utf8").includes(">>NOTE")), "and it starts with the note");
        const menu = await t.page(() => { const pane = document.querySelector("#bottom-panel .term-pane:not([hidden]), #bottom-panel .term-pane"); pane.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 700 })); const items = [...document.querySelectorAll(".context-menu .menu-item")].filter((x) => x.offsetParent !== null).map((x) => x.textContent.trim()); document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return items; });
        t.ok(menu.some((x) => x.startsWith("Claude Code (your Claude plan)")), "and the terminal's right-click menu offers it: " + JSON.stringify(menu));
        const sheet = await t.page(async () => { app.aiChat.connections(); await __t.until(() => document.querySelectorAll(".ai-sheet .ai-card").length >= 8, 8000); const names = [...document.querySelectorAll(".ai-sheet .ai-card .ai-card-title")].map((x) => x.textContent); app.aiConnect.close(); return names; });
        t.ok(!sheet.some((x) => /Claude plan/.test(x)) && sheet.includes("Claude"), "the AI panel lists Claude with a key only: " + JSON.stringify(sheet));
        await t.page(() => { app.outside.session(false); return true; });
      });
    },
  },
];
