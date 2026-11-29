import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const idle = () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return !!c && !c.classList.contains("is-running"); };
const lastCard = '[...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent).pop()';
const lastFix = lastCard + '.querySelector(".term-fix")';
const cardOf = (cmd) => '[...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent && (c.querySelector(".term-card-cmd")?.textContent || "").trim() === ' + JSON.stringify(cmd) + ").pop()";
const menuItem = (label, cls = "") => '[...document.querySelectorAll(".context-menu' + cls + ' .menu-item")].filter((n) => n.getBoundingClientRect().height > 0).find((n) => n.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
const section = 'document.getElementById("term-section")';

async function until(t, fn, arg, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(100);
  }
  return null;
}

export function extras(dir) {
  fs.writeFileSync(path.join(dir, "scripts.sh"), 'echo "Hello from the editor"\nnode --version\ngit log --oneline -3\n');
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.copyFileSync(path.join(repo, "src-tauri", "icons", "128x128@2x.png"), path.join(dir, "assets", "logo.png"));
  fs.writeFileSync(path.join(dir, "tools", "logo.js"), [
    'import fs from "node:fs";',
    'const png = fs.readFileSync(new URL("../assets/logo.png", import.meta.url)).toString("base64");',
    'process.stdout.write("\\x1b]1337;File=inline=1;width=16;preserveAspectRatio=1:" + png + "\\x07\\n");',
    'console.log("  \\x1b[1mHen Shop\\x1b[0m runs on \\x1b[38;2;245;165;36mCooper Studio\\x1b[0m");',
    "",
  ].join("\n"));
}

export default [
  {
    name: "terminal promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const dir = makeProject(path.dirname(t.dir("promo-base", {})));
      extras(dir);
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("shell", "fish");
        app.updateConfig("terminalFontSize", 13);
        app.updateConfig("fontSize", 14);
        await app.openFile(dir + "/src/prices.js");
        await app.openFile(dir + "/src/cart.js");
        const right = document.getElementById("right-panel");
        if (right.classList.contains("open")) right.classList.remove("open");
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open")) ui.togglePanel("explorer");
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        document.documentElement.style.setProperty("--term-h", "58%");
        await __t.sleep(600);
        return true;
      }, dir);
      const s = await stage(t);
      const wait = (ms = 15000) => until(t, idle, null, ms);
      const run = async (line, ms) => { await s.type(line, 32); await s.key("Return"); await t.sleep(200); await wait(ms); await t.sleep(250); };
      const clearLine = () => t.page(() => { const i = document.getElementById("term-input"); i.value = ""; i.dispatchEvent(new Event("input")); return true; });
      const inView = async (expr) => { await t.page(new Function(expr + ".scrollIntoView({ block: 'center' }); return true;")); await t.sleep(200); };
      const toInput = () => s.click('document.getElementById("term-input")', { dx: -300 });
      const shown = (expr, ms = 5000) => until(t, new Function("try { const n = " + expr + "; return !!n && n.getBoundingClientRect().height > 0; } catch (_) { return false; }"), null, ms);
      const fix = async () => {
        if (!(await shown(lastFix, 6000))) throw new Error("no quick fix");
        await inView(lastFix);
        await s.click(lastFix);
        await wait();
        await t.sleep(600);
      };

      await s.click('document.querySelector(".editor-group.is-focused .view-lines")', { dx: 200, dy: 60 });
      await s.key("ctrl+grave");
      await t.sleep(1500);
      await t.page(async () => { ui.clearOutput(); await __t.sleep(200); return true; });
      await toInput();
      const rec = s.record(path.join(OUT, "terminal-raw.mp4"), 30);
      await t.sleep(1000);

      await s.scene({ title: "Every command is a card.", sub: "Pass or fail, exit code, time and folder at a glance.", focus: section }, async () => {
        await run("git status");
        await run("npm test");
        await t.sleep(500);
      });

      await s.scene({ title: "Collapse, copy or run again.", sub: "Every card has its own buttons." }, async () => {
        await s.point(cardOf("npm test") + '.querySelector(".term-card-head")', { dx: 200 });
        await t.sleep(250);
        await s.click(cardOf("npm test") + '.querySelector("[data-act=copy]")');
        await t.sleep(700);
        await s.click(cardOf("npm test") + '.querySelector("[data-act=toggle]")');
        await t.sleep(700);
        await s.click(cardOf("git status") + '.querySelector("[data-act=rerun]")');
        await t.sleep(400);
        await wait();
        await t.sleep(500);
      });

      await s.scene({ title: "The command stays on top.", sub: "Scroll a long output and its title stays in view." }, async () => {
        await toInput();
        await run("npm run build", 20000);
        await s.point('document.getElementById("output-content")', { dy: -60 });
        for (let i = 0; i < 9; i++) { s.x("click", 4); await t.sleep(70); }
        await t.sleep(900);
      });

      await s.scene({ title: "Jump between commands.", keys: [["Ctrl", "↑"], ["Ctrl", "↓"]] }, async () => {
        await toInput();
        for (const k of ["ctrl+Up", "ctrl+Up", "ctrl+Up", "ctrl+Down", "ctrl+Down", "ctrl+Down"]) { await s.key(k); await t.sleep(400); }
      });

      await s.scene({ title: "Completions from your own shell.", sub: "Branches, files and commands, with a Tab.", keys: [["Tab"]] }, async () => {
        await s.type("git checkout feature/", 32);
        await s.key("Tab");
        await t.sleep(1200);
        await s.key("Tab");
        await t.sleep(400);
        await s.key("Return");
        await t.sleep(250);
        await s.key("Return");
        await wait();
        await t.sleep(400);
      }, clearLine);

      await s.scene({ title: "Suggestions from your history.", sub: "The grey text is one key away.", keys: [["→"]] }, async () => {
        await s.type("npm t", 60);
        await t.sleep(900);
        await s.key("End");
        await t.sleep(400);
        await s.key("Return");
        await wait();
        await t.sleep(400);
      }, clearLine);

      await s.scene({ title: "Search your history.", keys: [["Ctrl", "R"]] }, async () => {
        await s.key("ctrl+r");
        await t.sleep(250);
        await s.type("chec", 90);
        await t.sleep(1100);
        await s.key("Escape");
        await clearLine();
        await t.sleep(200);
      }, clearLine);

      await s.scene({ title: "Several lines, one command.", sub: "Shift+Enter starts a new line. Loops run as one.", keys: [["Shift", "Enter"]] }, async () => {
        await s.type("for egg in brown white speckled", 30);
        await s.key("shift+Return");
        await s.type("    echo \"Fresh $egg egg\"", 30);
        await s.key("shift+Return");
        await s.type("end", 40);
        await t.sleep(400);
        await s.key("Return");
        await wait();
        await t.sleep(700);
      }, clearLine);

      await s.scene({ title: "Programs can ask you things.", sub: "What you type goes straight to the program that waits." }, async () => {
        await s.type("read -P \"Your name: \" name; echo \"Hello, $name!\"", 26);
        await s.key("Return");
        await t.sleep(1000);
        await s.type("Ada", 120);
        await s.key("Return");
        await wait();
        await t.sleep(700);
      }, clearLine);

      await s.scene({ title: "Quick fixes, no AI needed.", sub: "A mistyped command gets a one-click fix." }, async () => {
        await run("gti checkout main");
        await fix();
      });

      await s.scene({ title: "Did you mean…?", sub: "Mistyped subcommands for git, npm, cargo and pip too." }, async () => {
        await toInput();
        await run("git stauts");
        await fix();
      });

      await s.scene({ title: "Port already in use?", sub: "Cooper shows what holds it, then frees it." }, async () => {
        await s.key("ctrl+shift+grave");
        await t.sleep(600);
        await s.type("npm run dev", 32);
        await s.key("Return");
        await until(t, () => /ready on/.test(document.querySelector("#term-section")?.innerText || ""), null, 8000);
        await t.sleep(500);
        await s.key("ctrl+Page_Up");
        await t.sleep(400);
        await run("npm run dev");
        await t.sleep(300);
        if (!(await shown(lastFix, 6000))) throw new Error("no port fix");
        await inView(lastFix);
        await s.click(lastFix);
        await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 5000);
        await t.sleep(1000);
        await s.click('document.getElementById("custom-confirm-ok")');
        await until(t, () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return c && c.classList.contains("is-running") && /ready on/.test(c.textContent); }, null, 10000);
        await t.sleep(1200);
        await s.key("ctrl+c");
        await wait();
        await t.sleep(300);
      });

      await s.scene({ title: "Pause and resume.", sub: "Ctrl+Z pauses a command, and fg brings it back.", keys: [["Ctrl", "Z"]] }, async () => {
        await toInput();
        await s.type("sleep 30", 40);
        await s.key("Return");
        await t.sleep(1300);
        await s.key("ctrl+z");
        await t.sleep(1500);
        await s.type("fg", 60);
        await s.key("Return");
        await t.sleep(1500);
        await s.key("ctrl+c");
        await wait();
        await t.sleep(500);
      });

      await s.scene({ title: "A real terminal underneath.", sub: "nano, vim and htop run right here." }, async () => {
        await s.type("nano README.md", 32);
        await s.key("Return");
        await until(t, () => [...document.querySelectorAll(".term-live-pane")].some((n) => n.offsetParent && n.getBoundingClientRect().height > 100), null, 5000);
        await t.sleep(600);
        s.x("key", "--delay", "70", "Down", "Down", "Down", "Down", "Down", "Down");
        await t.sleep(200);
        await s.type("- Order before 8 pm for next-day eggs", 30);
        await t.sleep(700);
        await s.key("ctrl+x");
        await t.sleep(600);
        await s.key("n");
        await wait();
        await t.sleep(300);
      });

      await s.scene({ title: "Python and Node prompts too." }, async () => {
        await s.type("python3 -q", 40);
        await s.key("Return");
        await t.sleep(1200);
        await s.type('"Hen Shop".center(28, "*")', 36);
        await s.key("Return");
        await t.sleep(800);
        await s.key("ctrl+d");
        await wait();
        await t.sleep(300);
      });

      await s.scene({ title: "True colour, Unicode and emoji." }, async () => {
        await run("npm run colors");
        await t.sleep(1300);
      });

      await s.scene({ title: "Errors link straight to the code.", sub: "And they land in Problems." }, async () => {
        await toInput();
        await run("npm run check");
        await t.sleep(500);
        const link = '[...' + lastCard + '.querySelectorAll(".log-link")].find((a) => /prices\\.js:8/.test(a.textContent))';
        await inView(link);
        await s.click(link);
        await t.sleep(1200);
        await s.click('document.querySelector("#bottom-panel [data-view=problems]")');
        await t.sleep(1400);
        await s.click('document.querySelector("#bottom-panel [data-view=terminal]") || document.querySelector("#bottom-panel .panel-view")');
        await t.sleep(400);
      });

      await s.scene({ title: "Up to four terminals.", sub: "Side by side or stacked.", keys: [["Ctrl", "Shift", "5"]] }, async () => {
        await toInput();
        await s.key("ctrl+shift+5");
        await t.sleep(600);
        await s.key("ctrl+shift+5");
        await t.sleep(600);
        await s.type("git log --oneline", 32);
        await s.key("Return");
        await t.sleep(1200);
        await s.click('document.querySelector(".term-tab-dir")');
        await t.sleep(1200);
        await s.click('document.querySelector(".term-tab-dir")');
        await t.sleep(600);
      });

      await s.scene({ title: "Type into all of them at once." }, async () => {
        await s.click('document.querySelector(".term-tab-cast")');
        await t.sleep(400);
        await s.type("node --version", 45);
        await s.key("Return");
        await t.sleep(1500);
        await s.click('document.querySelector(".term-tab-cast")');
        await t.sleep(300);
      });
      await t.page(() => { app.terminalKeys("unsplit"); return true; });
      await t.sleep(600);

      await s.scene({ title: "Find in the output.", sub: "Match case, whole word and regular expressions.", keys: [["Ctrl", "F"]] }, async () => {
        await toInput();
        await s.key("ctrl+f");
        await t.sleep(300);
        await s.type("compiled", 60);
        await t.sleep(700);
        await s.key("Return");
        await t.sleep(400);
        await s.key("Return");
        await t.sleep(700);
        await s.key("Escape");
        await t.sleep(200);
      });

      await s.scene({ title: "Name and colour your tabs." }, async () => {
        await s.click('document.querySelector("#term-tabs .term-tab.active, .term-tab.active")', { button: 3 });
        await shown(menuItem("Rename"), 2500);
        await t.sleep(300);
        await s.click(menuItem("Rename"));
        await until(t, () => document.getElementById("custom-prompt-modal")?.style.display === "flex", null, 3000);
        await t.sleep(250);
        await s.key("ctrl+a");
        await s.type("shop", 80);
        await s.key("Return");
        await t.sleep(600);
        await s.click('document.querySelector("#term-tabs .term-tab.active, .term-tab.active")', { button: 3 });
        await shown(menuItem("Color"), 2500);
        await t.sleep(300);
        await s.click(menuItem("Color"));
        await t.sleep(500);
        await s.click('[...document.querySelectorAll(".context-menu.term-menu .menu-item")].filter((n) => n.getBoundingClientRect().height > 0)[3]');
        await t.sleep(900);
      });

      await s.scene({ title: "Copy, save or clear.", sub: "Everything else is on the right-click menu." }, async () => {
        await s.click(lastCard, { button: 3, dy: -10 });
        await shown(menuItem("Clear"), 2500);
        await t.sleep(250);
        for (const label of ["Copy all", "Find", "Save to file", "Clear"]) await s.point(menuItem(label), { ms: 160 });
        await t.sleep(300);
        await s.click(menuItem("Clear"));
        await t.sleep(900);
      });

      await s.scene({ title: "Bigger text in a flick.", sub: "Ctrl and the mouse wheel change the terminal font size.", keys: [["Ctrl", "Wheel"]] }, async () => {
        await toInput();
        await run("git log --oneline");
        await s.point('document.getElementById("output-content")', { dy: 40 });
        for (let i = 0; i < 4; i++) { s.x("keydown", "ctrl", "click", 4, "keyup", "ctrl"); await t.sleep(220); }
        await t.sleep(900);
        for (let i = 0; i < 4; i++) { s.x("keydown", "ctrl", "click", 5, "keyup", "ctrl"); await t.sleep(220); }
        await t.sleep(500);
      });

      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/scripts.sh");
      await t.sleep(700);
      await s.scene({ title: "Run code from the editor.", sub: "The current line or selection runs in the terminal.", keys: [["Ctrl", "Alt", "Enter"]] }, async () => {
        await s.click('[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.includes("Hello"))', { dx: 60 });
        await t.sleep(300);
        await s.key("ctrl+alt+Return");
        await t.sleep(900);
        await wait();
        await s.key("Down");
        await s.key("ctrl+alt+Return");
        await t.sleep(900);
        await wait();
        await t.sleep(600);
      });

      await s.scene({ title: "Drop a file, get its path.", sub: "Drag from the tree and the quoted path is typed for you." }, async () => {
        await s.drag('document.querySelector(\'#file-tree .file-item[data-path="' + dir + '/src/cart.js"]\')', 'document.getElementById("term-input")', 650, { dx: 30 });
        await t.sleep(1200);
        await clearLine();
      }, clearLine);

      await s.scene({ title: "Nothing is left running.", sub: "Closing a busy tab asks first, then stops it.", keys: [["Ctrl", "Shift", "W"]] }, async () => {
        await toInput();
        await s.key("ctrl+shift+grave");
        await t.sleep(600);
        await s.type("sleep 120", 40);
        await s.key("Return");
        await t.sleep(1000);
        await s.key("ctrl+shift+w");
        await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 4000);
        await t.sleep(1100);
        await s.click('document.getElementById("custom-confirm-ok")');
        await t.sleep(900);
      });

      await s.scene({ title: "Put it beside your code.", sub: "Move the terminal into an editor tab." }, async () => {
        await s.click('document.getElementById("term-to-editor")');
        await until(t, () => app.terminalDock?.shown(), null, 5000);
        await t.sleep(600);
        await t.page(() => { app.explorer.moveToOther(); return true; });
        await until(t, () => app.terminalDock?.shown() && app.explorer.isSplit(), null, 5000);
        await t.sleep(600);
        await toInput();
        await run("npm test");
        await t.sleep(1000);
        await s.click('document.querySelector("#term-dock .term-dock-tools button:last-child")');
        await until(t, () => !app.terminalDock?.docked(), null, 5000);
        await t.page(() => { app.explorer.joinGroups(); return true; });
        await t.sleep(500);
      });

      await s.scene({ title: "Or give it the whole window." }, async () => {
        await s.click('document.getElementById("bottom-max")');
        await t.sleep(1500);
        await s.click('document.getElementById("bottom-max")');
        await t.sleep(900);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "terminal-shots.json"), { title: { head: "Terminal", sub: "A terminal that helps you get things done." } });
      console.log("PROMO shots saved");
    },
  },
];
