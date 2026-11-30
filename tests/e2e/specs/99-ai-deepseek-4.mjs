import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { driver } from "../realmouse.mjs";
import { until, fresh, say, answer, lastAnswer } from "./99-ai-deepseek-1.mjs";

const PKG = JSON.stringify({ name: "hen-farm", version: "1.0.0", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n";
const read = (dir, rel) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), "utf8") : null);
const appEnv = (d) => Object.fromEntries(fs.readFileSync("/proc/" + d.m.pid + "/environ", "utf8").split("\0").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

export default [
  {
    name: "DeepSeek for real: it customizes Cooper on request (a shortcut, a toolbar button, a quick command) and undoes those changes when asked",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-custom", { "package.json": PKG }, "full");
      const before = await t.page(() => ({ hidden: JSON.stringify(app.aiControl.toolbarState().hidden || []), keys: JSON.stringify(app.keys?.combos?.("view.terminal") || []) }));
      try {
        await say(t, d, "Hide the Run button from Cooper's toolbar.");
        await answer(t, d);
        t.ok(await until(t, () => (app.aiControl.toolbarState().hidden || []).includes("btn-run") && document.getElementById("btn-run").style.display === "none", 5000), "the Run button is hidden: " + (await lastAnswer(t)).slice(0, 100));
        await say(t, d, "In Cooper, set the keyboard shortcut Ctrl+Alt+Y for the command that toggles the terminal.");
        await answer(t, d);
        t.ok(await until(t, () => JSON.stringify(app.keys?.combos?.("view.terminal") || []).includes("Ctrl+Alt+Y"), 5000), "the shortcut is set: " + JSON.stringify(await t.page(() => app.keys?.combos?.("view.terminal"))));
        await say(t, d, "Create a quick command named eggcount whose prompt is: Count the eggs mentioned in {target}.");
        await answer(t, d);
        t.ok(await until(t, () => (window.app.aiCommands?.all?.() || []).some((c) => c.name === "eggcount") || /eggcount/.test(JSON.stringify(app.config)), 5000), "the quick command exists: " + (await lastAnswer(t)).slice(0, 100));
        await say(t, d, "Undo every change you made to Cooper's settings in this chat.");
        await answer(t, d);
        t.ok(await until(t, (b) => JSON.stringify(app.aiControl.toolbarState().hidden || []) === b, 5000, before.hidden), "the toolbar is back: " + JSON.stringify(await t.page(() => app.aiControl.toolbarState().hidden)));
        t.ok(await until(t, (b) => JSON.stringify(app.keys?.combos?.("view.terminal") || []) === b, 5000, before.keys), "the shortcut is back: " + JSON.stringify(await t.page(() => app.keys?.combos?.("view.terminal"))));
      } finally {
        await t.page(() => { app.aiControl.toolbarChange({ show: app.aiControl.toolbarState().hidden || [] }); app.keys?.resetAll?.(); app.aiChat.setMode("ask"); return true; });
      }
    },
  },
  {
    name: "DeepSeek for real: it renames and deletes files, commits with git, opens a file at a line and reads it back",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-files", { "package.json": PKG, "notes.txt": "hens\n", "old.txt": "old\n", "cart.js": "export const a = 1;\nexport const eggs = 12;\n" }, "full");
      for (const a of [["init", "-q", "-b", "main"], ["config", "user.email", "hen@example.com"], ["config", "user.name", "Hen"], ["add", "."], ["commit", "-qm", "start"]]) t.sh("git", a, dir);
      await say(t, d, "Rename notes.txt to hens.txt and delete old.txt.");
      await answer(t, d);
      t.ok(read(dir, "hens.txt") === "hens\n" && !fs.existsSync(path.join(dir, "notes.txt")), "notes.txt is renamed");
      t.ok(!fs.existsSync(path.join(dir, "old.txt")), "old.txt is deleted");
      await say(t, d, "Commit all changes with git, with the message: tidy the hen files");
      await answer(t, d);
      t.ok(/tidy the hen files/.test(t.sh("git", ["log", "-1", "--pretty=%s"], dir)), "the commit is made: " + t.sh("git", ["log", "-1", "--pretty=%s"], dir).trim());
      await say(t, d, "Open cart.js in Cooper's editor with the cursor on line 2, then tell me the exact text of line 2.");
      await answer(t, d);
      t.ok(await until(t, () => /cart\.js$/.test(app.explorer.active() || "") && editor.getPosition().lineNumber === 2, 5000), "cart.js opens at line 2");
      t.ok(/eggs = 12/.test(await lastAnswer(t)), "and it reads the line back: " + (await lastAnswer(t)).replace(/\s+/g, " ").slice(0, 400));
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
    },
  },
  {
    name: "DeepSeek for real: it starts a long-running program in Cooper's terminal and its own browser opens a page",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-run", { "package.json": PKG, "tick.js": "let n = 0;\nsetInterval(() => console.log('tick ' + ++n), 400);\n" }, "full");
      await say(t, d, "Start the program tick.js with node in Cooper's terminal so it keeps running there, then tell me you started it.");
      await answer(t, d);
      t.ok(await until(t, () => /tick 3/.test(document.getElementById("term-section")?.innerText || ""), 15000), "the program runs in the terminal");
      await t.page(() => { app.stopRunning?.(); const live = [...document.querySelectorAll(".term-card .term-stop, [data-act=\"stop\"]")].pop(); live?.click(); return true; });
      await say(t, d, "Open https://example.com in your browser and tell me the main heading of the page.");
      const steps = await answer(t, d, { max: 10 });
      console.log("DS browser", JSON.stringify(steps), (await lastAnswer(t)).slice(0, 200));
      t.ok(/Example Domain/i.test(await lastAnswer(t)), "the browser reads the page: " + (await lastAnswer(t)).slice(0, 160));
      await t.page(async () => { await app.aiBrowser?.close?.(); app.aiChat.setMode("ask"); return true; });
    },
  },
  {
    name: "DeepSeek for real: a second reviewer checks each change with another model, and a desktop notification says when an approval waits while you are away",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-review2", { "package.json": PKG, "math.js": "export function double(n) {\n  return n * 2;\n}\n" }, "full");
      await t.page(() => { app.updateConfig("aiReviewer", "auto"); return true; });
      try {
        await say(t, d, "Add an exported function square(n) that returns n * n to math.js.");
        await answer(t, d);
        t.ok(/square/.test(read(dir, "math.js")), "the change is made");
        t.ok(await until(t, () => !!document.querySelector("#panel-ai .ai-reviewer") && !document.querySelector("#panel-ai .ai-reviewer.is-busy"), 120000), "a second reviewer looks at it: " + (await t.page(() => document.querySelector("#panel-ai .ai-reviewer")?.innerText.slice(0, 200) || "none")));
      } finally {
        await t.page(() => { app.updateConfig("aiReviewer", "off"); return true; });
      }
      const log = path.join(path.dirname(t.app.downloads.dir), "notify.log");
      const had = fs.existsSync(log) ? fs.readFileSync(log, "utf8").length : 0;
      const env = appEnv(d);
      const other = spawn("python3", ["-c", "import gi\ngi.require_version('Gtk', '3.0')\nfrom gi.repository import Gtk, GLib\nw = Gtk.Window(title='other-app')\nw.set_default_size(300, 200)\nw.show_all()\nprint('ready', flush=True)\nGLib.timeout_add(60000, Gtk.main_quit)\nGtk.main()\n"], { env: { ...process.env, DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY, GDK_BACKEND: "x11" }, stdio: ["ignore", "pipe", "pipe"] });
      try {
        await new Promise((resolve) => { other.stdout.on("data", (b) => { if (/ready/.test(String(b))) resolve(); }); setTimeout(resolve, 5000); });
        await t.page(() => { app.aiChat.setMode("ask"); app.updateConfig("aiNotify", true); return true; });
        await say(t, d, "Run this shell command: echo away-check");
        const win = d.m.x("search", "--name", "other-app").split("\n").filter(Boolean).pop();
        if (win) d.m.x("windowfocus", win);
        await until(t, () => !document.hasFocus(), 4000);
        const away = await t.page(() => !document.hasFocus());
        console.log("DS away", away);
        const end = Date.now() + 120000;
        while (Date.now() < end && !(fs.existsSync(log) && fs.readFileSync(log, "utf8").length > had)) await t.sleep(500);
        const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8").slice(had) : "";
        t.ok(/waiting for you/i.test(text), "a desktop notification says it is waiting: " + text.slice(0, 200) + " (away=" + away + ")");
      } finally {
        other.kill();
        const win = d.m.x("search", "--name", "Cooper Studio").split("\n").filter(Boolean).pop();
        if (win) d.m.x("windowfocus", win);
        await t.page(() => { app.aiChat.stop?.(); return true; });
      }
    },
  },
  {
    name: "DeepSeek for real: it builds a whole music player in one long file, the file streams into the editor while it is written, and the live preview shows the player",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-player", { "package.json": PKG }, "full");
      await t.page(() => { app.updateConfig("aiFollowEdits", true); return true; });
      await say(t, d, "Build a small music player as one self-contained file named player.html, with all CSS and JavaScript inline and no outside files. It plays a playlist of three short tunes that it synthesizes with the Web Audio API (no audio files). Give it play and pause, previous and next, a progress bar, a volume slider and the playlist with the current tune highlighted. Use a dark, modern look.");
      const live = [];
      const end = Date.now() + 300000;
      while (Date.now() < end) {
        const st = await t.page(() => { const v = app.aiLive?.shown?.(); const box = document.querySelector("#editor-groups .ai-live"); return { busy: app.aiChat.state().busy, lines: v && /player\.html$/.test(v.path) && !v.done ? v.text.split("\n").length : 0, visible: !!box && box.getBoundingClientRect().height > 100 }; });
        if (st.lines && st.visible) live.push(st.lines);
        if (!st.busy) break;
        await t.sleep(700);
      }
      const text = read(dir, "player.html") || "";
      const lines = text.split("\n").length;
      console.log("DS player", lines, "lines; editor counts while writing:", JSON.stringify(live.slice(0, 30)));
      t.ok(lines > 120 && /AudioContext/.test(text), "player.html is a long file that uses the Web Audio API: " + lines + " lines");
      t.ok(live.length >= 3 && live[live.length - 1] > live[0], "a Monaco view over the editor shows the file growing while it is written: " + JSON.stringify(live.slice(0, 12)));
      await t.page(async (p) => { await app.openFile(p); return true; }, path.join(dir, "player.html"));
      await t.sleep(500);
      await d.left('document.getElementById("btn-preview")');
      t.ok(await until(t, () => { const f = document.getElementById("live-preview-frame"); return f && f.style.display !== "none" && /<button/i.test(f.getAttribute("srcdoc") || ""); }, 6000), "the live preview shows the player");
      await d.left('document.getElementById("btn-preview")');
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
    },
  },
];
