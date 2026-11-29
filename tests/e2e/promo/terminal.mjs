import fs from "node:fs";
import path from "node:path";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;

const idle = () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return !!c && !c.classList.contains("is-running"); };
const lastFix = '[...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent).pop().querySelector(".term-fix")';

async function until(t, fn, arg, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(100);
  }
  return null;
}

export default [
  {
    name: "terminal promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const dir = makeProject(path.dirname(t.dir("promo-base", {})));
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
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        document.documentElement.style.setProperty("--term-h", "58%");
        await __t.sleep(600);
        return true;
      }, dir);
      const s = await stage(t);
      const wait = (ms = 15000) => until(t, idle, null, ms);
      const run = async (line, ms) => { await s.type(line); await s.key("Return"); await t.sleep(250); await wait(ms); await t.sleep(300); };
      const clearLine = () => t.page(() => { const i = document.getElementById("term-input"); i.value = ""; i.dispatchEvent(new Event("input")); return true; });
      const inView = async (expr) => { await t.page(new Function(expr + ".scrollIntoView({ block: 'center' }); return true;")); await t.sleep(250); };

      await t.page(() => window.__promo.title("Cooper Studio", "The terminal", "A terminal that helps you get things done"));
      await t.sleep(500);
      await s.click('document.querySelector(".editor-group.is-focused .view-lines")', { dx: 200, dy: 60 });
      await s.key("ctrl+grave");
      await t.sleep(1500);
      await t.page(async () => { ui.clearOutput(); await __t.sleep(200); return true; });
      await s.click('document.getElementById("term-input")', { dx: -300, ms: 10 });
      await s.glide(2300, 1250, 10);
      await t.sleep(800);
      const rec = s.record(path.join(OUT, "terminal-raw.mp4"), 30);
      await t.sleep(2400);
      await t.page(() => window.__promo.untitle());
      await t.sleep(600);

      await s.say("Every command is a card", "Its result, exit code, time and folder at a glance");
      await t.sleep(300);
      await run("git status");
      await run("npm test");
      await t.sleep(900);

      await s.say("Long output? The command stays on top", "Scroll as far as you like");
      await run("npm run build", 20000);
      await s.point('document.getElementById("output-content")', { dy: -60 });
      for (let i = 0; i < 9; i++) { s.x("click", 4); await t.sleep(70); }
      await t.sleep(1100);
      await s.say("Ctrl+↑ and Ctrl+↓ jump between commands");
      await s.click('document.getElementById("term-input")', { dx: -200 });
      for (const k of ["ctrl+Up", "ctrl+Up", "ctrl+Up", "ctrl+Down", "ctrl+Down", "ctrl+Down"]) { await s.key(k); await t.sleep(520); }
      await t.sleep(200);

      await s.say("Completions from your own shell", "Branches, files and commands, with a Tab");
      await s.type("git checkout feature/");
      await s.key("Tab");
      await t.sleep(1300);
      await s.key("Tab");
      await t.sleep(500);
      await s.key("Return");
      await t.sleep(300);
      await s.key("Return");
      await wait();
      await t.sleep(400);
      await s.say("Suggestions from your history", "→ takes it, Ctrl+R searches it");
      await s.type("npm t");
      await t.sleep(1100);
      await s.key("End");
      await t.sleep(500);
      await s.key("Return");
      await wait();
      await t.sleep(500);
      await s.key("ctrl+r");
      await t.sleep(300);
      await s.type("chec", 90);
      await t.sleep(1100);
      await s.key("Escape");
      await clearLine();
      await t.sleep(300);

      await s.say("Quick fixes, no AI needed", "A typo gets a one-click fix");
      await run("gti checkout main");
      await t.sleep(500);
      await inView(lastFix);
      await s.click(lastFix);
      await wait();
      await t.sleep(700);

      await s.say("Port already in use?", "Cooper finds what holds it and frees it");
      await s.key("ctrl+shift+grave");
      await t.sleep(700);
      await s.type("npm run dev");
      await s.key("Return");
      await until(t, () => /ready on/.test(document.querySelector("#term-section")?.innerText || ""), null, 8000);
      await t.sleep(700);
      await s.key("ctrl+Page_Up");
      await t.sleep(500);
      await run("npm run dev");
      await t.sleep(500);
      await inView(lastFix);
      await s.click(lastFix);
      await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 5000);
      await t.sleep(1200);
      await s.click('document.getElementById("custom-confirm-ok")');
      await until(t, () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return c && c.classList.contains("is-running") && /ready on/.test(c.textContent); }, null, 10000);
      await t.sleep(1500);
      await s.key("ctrl+c");
      await wait();
      await t.sleep(300);

      await s.say("A real terminal underneath", "nano, vim, htop, Python and Node run right here");
      await s.type("nano README.md");
      await s.key("Return");
      await until(t, () => [...document.querySelectorAll(".term-live-pane")].some((n) => n.offsetParent && n.getBoundingClientRect().height > 100), null, 5000);
      await t.sleep(700);
      s.x("key", "--delay", "70", "Down", "Down", "Down", "Down", "Down", "Down");
      await t.sleep(200);
      await s.type("- Order before 8 pm for next-day eggs", 32);
      await t.sleep(800);
      await s.key("ctrl+x");
      await t.sleep(700);
      await s.key("n");
      await wait();
      await t.sleep(300);
      await s.type("python3 -q");
      await s.key("Return");
      await t.sleep(1300);
      await s.type('"Hen Shop".center(28, "*")', 40);
      await s.key("Return");
      await t.sleep(900);
      await s.key("ctrl+d");
      await wait();
      await t.sleep(400);

      await s.say("True colour, Unicode and emoji");
      await run("npm run colors");
      await t.sleep(1600);

      await s.say("Errors link straight to the code", "and land in Problems");
      await run("npm run check");
      await t.sleep(700);
      const link = '[...[...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent).pop().querySelectorAll(".log-link")].find((a) => /prices\\.js:8/.test(a.textContent))';
      await inView(link);
      await s.click(link);
      await t.sleep(1700);

      await s.say("Up to four terminals", "Side by side or stacked");
      await s.click('document.getElementById("term-input")', { dx: -200 });
      await s.key("ctrl+shift+5");
      await t.sleep(700);
      await s.key("ctrl+shift+5");
      await t.sleep(700);
      await s.type("git log --oneline");
      await s.key("Return");
      await t.sleep(1500);
      await t.page(() => { app.terminalKeys("unsplit"); return true; });
      await t.sleep(600);

      await s.say("Put it beside your code", "Move the terminal into an editor tab");
      await s.click('document.getElementById("term-to-editor")');
      await until(t, () => app.terminalDock?.shown(), null, 5000);
      await t.sleep(700);
      await t.page(() => { app.explorer.moveToOther(); return true; });
      await until(t, () => app.terminalDock?.shown() && app.explorer.isSplit(), null, 5000);
      await t.sleep(700);
      await s.click('document.getElementById("term-input")', { dx: -100 });
      await run("npm test");
      await t.sleep(1200);
      await s.click('document.querySelector("#term-dock .term-dock-tools button:last-child")');
      await until(t, () => !app.terminalDock?.docked(), null, 5000);
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await t.sleep(600);

      await s.say("Or give it the whole window");
      await s.click('document.getElementById("bottom-max")');
      await t.sleep(1600);
      await s.click('document.getElementById("bottom-max")');
      await t.sleep(700);
      await s.hide();
      await t.sleep(700);
      const ms = await rec.stop();
      console.log("PROMO recorded " + Math.round(ms / 1000) + " s");
    },
  },
];
