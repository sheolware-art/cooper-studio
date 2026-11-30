import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

async function setup(t, dir, file) {
  await t.page(pageHelpers);
  await t.page(async ({ dir, file }) => {
    const rp = document.getElementById("right-panel");
    if (rp?.classList.contains("open")) ui.togglePanel(rp.dataset.view || "settings");
    if (app.explorer.isSplit()) app.explorer.joinGroups();
    await __t.openFolder(dir);
    await __t.closeAll();
    if (file) await app.openFile(dir + "/" + file);
    return true;
  }, { dir, file });
  await t.sleep(800);
}

const lines = 'document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")';

export default [
  {
    name: "title bar with a real mouse: the command center shows the project and opens Go to file, > turns it into commands, and the window title names the file and project with a dot while it is unsaved",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("hen-farm", { "a.js": "const a = 1;\n", "b.js": "const b = 2;\n" });
      await setup(t, dir, "a.js");
      t.eq(await t.page(() => document.getElementById("command-center-label").textContent), path.basename(dir), "the command center shows the project name");
      await d.left('document.getElementById("command-center")');
      t.ok(await until(t, () => document.getElementById("quick-open-modal")?.style.display === "flex" && document.activeElement?.id === "quick-open-input", 3000), "a click opens Go to file with the cursor in it");
      await d.type("b.js");
      await t.sleep(400);
      await d.key("Return");
      t.ok(await until(t, () => /b\.js$/.test(app.explorer.active() || ""), 3000), "picking a file opens it");
      await d.left('document.getElementById("command-center")');
      await until(t, () => document.getElementById("quick-open-modal")?.style.display === "flex", 3000);
      await d.type(">split");
      t.ok(await until(t, () => document.getElementById("command-palette-modal")?.style.display === "flex" && /split/i.test(document.getElementById("command-palette-input").value), 3000), "typing > switches to the command palette");
      await d.key("Escape");
      t.ok(await until(t, () => /inputarea/.test(document.activeElement?.className || ""), 2000), "Escape gives the keyboard back to the editor");

      const win = d.m.x("search", "--name", "Cooper Studio").split("\n").filter(Boolean).pop();
      const want = "b.js — " + path.basename(dir) + " — Cooper Studio";
      t.ok(await until(t, (w) => document.title === w, 3000, want), "the page title names the file and project: " + (await t.page(() => document.title)));
      t.eq(d.m.x("getwindowname", win), want, "and so does the real window title");
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("// more eggs");
      t.ok(await until(t, () => document.title.startsWith("● b.js"), 3000), "unsaved work puts a dot in front");
      await d.key("ctrl+s");
      t.ok(await until(t, (w) => document.title === w, 3000, want), "saving takes the dot away");
    },
  },
  {
    name: "back and forward buttons with a real mouse: they light up after a jump, take you back and forward, and go grey again at the ends",
    async run(t) {
      const d = driver(t);
      const body = Array.from({ length: 80 }, (_, i) => "const line" + (i + 1) + " = " + (i + 1) + ";").join("\n") + "\n";
      const dir = t.dir("topbar-nav", { "long.js": body });
      await setup(t, dir, "long.js");
      const state = () => t.page(() => ({ back: !document.getElementById("btn-back").disabled, forward: !document.getElementById("btn-forward").disabled, line: editor.getPosition().lineNumber }));
      await d.left(lines);
      await d.key("ctrl+Home");
      await d.key("ctrl+g");
      await t.sleep(300);
      await d.type("60");
      await d.key("Return");
      t.ok(await until(t, () => editor.getPosition().lineNumber === 60 && !document.getElementById("btn-back").disabled, 4000), "after a jump Back lights up");
      t.ok(!(await state()).forward, "Forward stays grey");
      await d.left('document.getElementById("btn-back")');
      t.ok(await until(t, () => editor.getPosition().lineNumber < 10, 3000), "Back takes you to where you were");
      t.ok(await until(t, () => !document.getElementById("btn-forward").disabled, 3000), "now Forward lights up");
      await d.left('document.getElementById("btn-forward")');
      t.ok(await until(t, () => editor.getPosition().lineNumber === 60, 3000), "Forward takes you back to the jump");
      t.ok(await until(t, () => document.getElementById("btn-forward").disabled, 3000), "and goes grey at the end");
    },
  },
  {
    name: "Run button with a real mouse and keyboard: it runs the open file in the terminal, Ctrl+F5 does the same, and it says so when no file is open",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("topbar-run", { "hello.js": "console.log('hello from ' + 'the run button');\n" });
      await setup(t, dir, "hello.js");
      const ran = (n) => t.page((n) => ((document.getElementById("term-section")?.innerText || "").match(/hello from the run button/g) || []).length >= n, n);
      await d.left('document.getElementById("btn-run")');
      t.ok(await until(t, () => ((document.getElementById("term-section")?.innerText || "").match(/hello from the run button/g) || []).length >= 1, 15000), "the file runs in the terminal");
      await d.left(lines);
      await d.key("ctrl+F5");
      t.ok(await until(t, () => ((document.getElementById("term-section")?.innerText || "").match(/hello from the run button/g) || []).length >= 2, 15000), "Ctrl+F5 runs it again");
      t.ok(await ran(2), "both runs show their output");
      await t.page(async () => { await __t.closeAll(); return true; });
      await d.left('document.getElementById("btn-run")');
      t.ok(await until(t, () => [...document.querySelectorAll(".toast")].some((n) => /Open a file first/.test(n.textContent)), 3000), "with nothing open it says to open a file first");
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
    },
  },
  {
    name: "customizing the toolbar with a real mouse: a right-click on the toolbar lists every tool with a check, unticking hides it, the choice survives a reload of the settings, and Reset brings everything back",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("topbar-custom", { "a.js": "const a = 1;\n" });
      await setup(t, dir, "a.js");
      await t.page(() => { app.aiControl.toolbarChange({ show: app.aiControl.toolbarState().hidden || [] }); return true; });
      const gap = 'document.querySelector(".tabbar.tool-row .ai-launch")';
      await d.right(gap);
      t.ok(await until(t, () => (document.querySelector(".context-menu.tool-custom-menu")?.getBoundingClientRect().height || 0) > 0, 3000), "a right-click opens Show in the toolbar");
      const items = await t.page(() => [...document.querySelectorAll(".context-menu.tool-custom-menu .menu-item")].map((n) => ({ text: n.textContent.trim(), on: n.classList.contains("is-active") })));
      t.ok(items.length >= 16 && items.filter((i) => i.on).length >= 16, "every tool is listed and ticked: " + items.length);
      t.ok(items.some((i) => i.text === "Undo") && items.some((i) => i.text === "Redo") && !items.some((i) => /^btn-/.test(i.text)), "every tool goes by its name: " + JSON.stringify(items.map((i) => i.text)));
      await d.left('[...document.querySelectorAll(".context-menu.tool-custom-menu .menu-item")].find((n) => /^Format/.test(n.textContent.trim()))');
      t.ok(await until(t, () => !document.getElementById("btn-format").offsetParent, 2000), "unticking Format hides it");
      t.ok(await t.page(() => JSON.stringify(app.aiControl.toolbarState().hidden) === '["btn-format"]'), "and it is saved");
      await d.right(gap);
      await until(t, () => (document.querySelector(".context-menu.tool-custom-menu")?.getBoundingClientRect().height || 0) > 0, 3000);
      t.ok(await t.page(() => ![...document.querySelectorAll(".context-menu.tool-custom-menu .menu-item")].find((n) => /^Format/.test(n.textContent.trim())).classList.contains("is-active")), "Format shows without a tick");
      await d.left('[...document.querySelectorAll(".context-menu.tool-custom-menu .menu-item")].find((n) => /^Reset the toolbar/.test(n.textContent.trim()))');
      t.ok(await until(t, () => !!document.getElementById("btn-format").offsetParent, 2000), "Reset brings it back");
      await d.right('document.getElementById("btn-open")');
      t.ok(await until(t, () => [...document.querySelectorAll(".context-menu")].some((m) => m.getBoundingClientRect().height > 0) && ![...document.querySelectorAll(".context-menu.tool-custom-menu")].some((m) => m.getBoundingClientRect().height > 0), 3000), "Open keeps its own right-click menu of recent projects");
      await d.key("Escape");
      await d.key("ctrl+shift+p");
      await t.sleep(300);
      await d.type("customize the toolbar");
      await t.sleep(400);
      await d.key("Return");
      t.ok(await until(t, () => (document.querySelector(".context-menu.tool-custom-menu")?.getBoundingClientRect().height || 0) > 0, 3000), "the command palette opens the same menu");
      await d.key("Escape");
    },
  },
  {
    name: "search button with a real mouse and keyboard: reopening project search selects the last query, so typing starts a new search instead of adding to the old one",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("topbar-search", { "a.txt": "cat\nhen\nhen again\n" });
      await setup(t, dir, "a.txt");
      await d.left('document.getElementById("btn-search")');
      t.ok(await until(t, () => document.activeElement?.id === "gs-input", 3000), "Search opens with the cursor in it");
      await d.type("cat");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 1, 5000), "one result for cat");
      await d.left('document.getElementById("btn-search")');
      await t.sleep(300);
      await d.left('document.getElementById("btn-search")');
      t.ok(await until(t, () => document.activeElement?.id === "gs-input", 3000), "it opens again with the cursor in it");
      await d.type("hen");
      t.eq(await t.page(() => document.getElementById("gs-input").value), "hen", "the old query was selected, so typing replaced it");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 2, 5000), "and the new search finds both hens");
      await d.left('document.getElementById("btn-search")');
    },
  },
  {
    name: "version badge with a real mouse: a click opens Settings at the update section and checks for updates",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("topbar-version", { "a.js": "const a = 1;\n" });
      await setup(t, dir, "a.js");
      await t.page(() => { window.__checks = []; window.__realCheck = app.update.check; app.update.check = async (manual) => { window.__checks.push(!!manual); }; return true; });
      try {
        await d.left('document.getElementById("version-badge")');
        t.ok(await until(t, () => { const r = document.getElementById("right-panel"); return r.classList.contains("open") && r.dataset.view === "settings"; }, 3000), "Settings opens");
        t.ok(await until(t, () => { const b = document.getElementById("update-check").getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }, 3000), "at the update section");
        t.eq(await t.page(() => window.__checks), [true], "and an update check starts");
      } finally {
        await t.page(() => { app.update.check = window.__realCheck; const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings"); return true; });
      }
    },
  },
];
