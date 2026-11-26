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
    name: "while Claude Code (or any interactive program) runs in the terminal, Install and Start run in their own terminal tab instead of being typed into that program",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("busy-bin", {});
      const log = path.join(t.dir("busy-log", {}), "calls.log");
      fs.writeFileSync(log, "");
      const write = (name, body) => { t.write(path.join(bin, name), body); fs.chmodSync(path.join(bin, name), 0o755); };
      write("claude", `#!/bin/sh
echo "claude started" >> ${JSON.stringify(log)}
printf '\\033[?1049h'
echo "Fake Claude Code · type here"
while IFS= read -r line; do echo "CLAUDE GOT: $line" >> ${JSON.stringify(log)}; done
`);
      write("npm", `#!/bin/sh
echo "NPM $*" >> ${JSON.stringify(log)}
`);
      const dir = t.dir("busy-project", { "package.json": JSON.stringify({ name: "player", version: "1.0.0", main: "main.js", scripts: { start: "electron ." }, devDependencies: { electron: "^33.2.0" } }), "main.js": "console.log(1)\n", "index.html": "<p>hi</p>\n" });
      await withEnv(t, bin, async () => {
        const d = driver(t);
        await t.page(pageHelpers);
        await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer"); if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal(); return true; }, dir);
        await t.sleep(600);
        await d.left('document.getElementById("term-input")');
        await d.type("claude");
        await d.key("Return");
        t.ok(await until(() => fs.readFileSync(log, "utf8").includes("claude started")), "the fake Claude Code runs");
        await t.sleep(1200);
        const before = await t.page(() => ({ tabs: document.querySelectorAll("#term-tabs .term-tab").length, running: app.terminalRunning?.() }));

        t.eq(await t.page(() => [...document.querySelectorAll(".npm-buttons button")].filter((b) => b.disabled).map((b) => b.id || b.textContent.trim())), [], "the Quick Commands buttons stay usable while it runs");
        await d.left('document.getElementById("btn-install")');
        const got = await until(() => { const s = fs.readFileSync(log, "utf8"); return /NPM install|CLAUDE GOT/.test(s) ? s : null; }, 8000);
        const state = await t.page(() => ({ tabs: document.querySelectorAll("#term-tabs .term-tab").length, toasts: __t.toasts(), dialogs: [...document.querySelectorAll(".modal-overlay")].filter((m) => getComputedStyle(m).display !== "none").map((m) => m.textContent.trim().slice(0, 160)) }));
        t.ok(got && /NPM install/.test(got) && !/CLAUDE GOT/.test(got), "Install runs npm install, not typed into Claude: " + JSON.stringify({ log: fs.readFileSync(log, "utf8"), before, state }));

        await d.left('document.getElementById("btn-start-project")');
        const got2 = await until(() => { const s = fs.readFileSync(log, "utf8"); return /NPM (start|run)|electron|CLAUDE GOT: (npm|npx)/.test(s) ? s : null; }, 8000);
        const state2 = await t.page(() => ({ tabs: document.querySelectorAll("#term-tabs .term-tab").length, toasts: __t.toasts(), dialogs: [...document.querySelectorAll(".modal-overlay")].filter((m) => getComputedStyle(m).display !== "none").map((m) => m.textContent.trim().slice(0, 200)) }));
        t.ok(got2 && !/CLAUDE GOT/.test(got2), "Start runs on its own, not typed into Claude: " + JSON.stringify({ log: fs.readFileSync(log, "utf8"), state2 }));
      });
    },
  },
];
