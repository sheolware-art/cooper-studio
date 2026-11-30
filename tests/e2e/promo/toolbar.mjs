import fs from "node:fs";
import path from "node:path";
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

export default [
  {
    name: "toolbar promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const dir = makeProject(path.dirname(t.dir("promo-base", {})), { rich: true });
      fs.writeFileSync(path.join(dir, "data.json"), "{\"eggs\":120,\"hens\":[\"Ada\",\"Bea\"],\"open\":true}\n");
      fs.writeFileSync(path.join(dir, "hello.js"), "const hens = [\"Ada\", \"Bea\", \"Cleo\"];\nfor (const hen of hens) console.log(\"Good morning, \" + hen + \"!\");\n");
      fs.writeFileSync(path.join(dir, "welcome.html"), [
        "<!doctype html>",
        "<html lang=\"en\">",
        "<head>",
        "  <meta charset=\"utf-8\">",
        "  <title>Hen Shop</title>",
        "  <style>",
        "    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #fbf3e4; color: #3b2f1e; font-family: system-ui, sans-serif; }",
        "    .card { background: #fff; border-radius: 20px; padding: 40px 56px; box-shadow: 0 16px 48px rgba(59, 47, 30, 0.15); text-align: center; }",
        "    h1 { margin: 0 0 8px; font-size: 44px; }",
        "    p { margin: 0 0 24px; color: #a0743a; font-size: 20px; }",
        "    li { list-style: none; padding: 6px 0; font-size: 22px; }",
        "  </style>",
        "</head>",
        "<body>",
        "  <div class=\"card\">",
        "    <h1>Hen Shop</h1>",
        "    <p>Fresh eggs every morning</p>",
        "    <ul>",
        "      <li>Ada laid 12 eggs</li>",
        "      <li>Bea laid 9 eggs</li>",
        "    </ul>",
        "  </div>",
        "</body>",
        "</html>",
        "",
      ].join("\n"));
      const P = (rel) => dir + "/" + rel;
      const cartOrig = fs.readFileSync(path.join(dir, "src/cart.js"), "utf8");
      const restoreCart = async () => {
        await open("src/cart.js", 1);
        await t.page(async (o) => { const m = editor.getModel(); if (m.getValue() !== o) { editor.executeEdits("promo", [{ range: m.getFullModelRange(), text: o }]); await app.saveFile(); } return true; }, cartOrig);
      };
      const tool = (id) => 'document.getElementById("' + id + '")';
      const menuItem = (label, cls = "") => '[...document.querySelectorAll(".context-menu' + cls + ' .menu-item")].filter((n) => n.getBoundingClientRect().height > 0).find((n) => n.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
      const shown = (expr, ms = 4000) => until(t, new Function("try { const n = " + expr + "; return !!n && n.getBoundingClientRect().height > 0; } catch (_) { return false; }"), null, ms);
      const open = async (rel, line) => { await t.page(async ({ p, line }) => { await app.openFile(p); if (line) { editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineNearTop(line); } return true; }, { p: P(rel), line }); await t.sleep(500); };
      const closePanels = () => t.page(() => {
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        if (document.getElementById("global-search-bar")?.style.display === "block") ui.toggleGlobalSearch();
        if (app.explorer.isSplit()) app.explorer.joinGroups();
        if (ui.diffOpen?.()) ui.closeDiff();
        if (document.getElementById("live-preview-frame")?.style.display !== "none") ui.toggleLivePreview();
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      });

      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.aiControl.toolbarChange({ show: app.aiControl.toolbarState().hidden || [] });
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/prices.js");
        await app.openFile(dir + "/src/cart.js");
        await __t.sleep(800);
        return true;
      }, dir);
      await closePanels();
      const s = await stage(t);
      await t.sleep(800);
      const park = () => s.glide(2000, 1100, 160);

      const rec = s.record(path.join(OUT, "toolbar-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1500, 600, 10);

      await s.scene({ title: "A command center for your project.", sub: "Go to any file, or type > for a command.", keys: [["Ctrl", "P"]] }, async () => {
        await s.click(tool("command-center"));
        await until(t, () => document.getElementById("quick-open-modal")?.style.display === "flex", null, 3000);
        await t.sleep(300);
        await s.type("rea", 110);
        await t.sleep(700);
        await s.key("Return");
        await t.sleep(700);
        await s.click(tool("command-center"));
        await t.sleep(300);
        await s.type(">zen", 110);
        await t.sleep(1000);
        await s.key("Escape");
        await t.sleep(300);
      });

      await open("src/cart.js", 1);
      await s.scene({ title: "Back and forward.", sub: "Retrace your steps, across files.", keys: [["Alt", "←"], ["Alt", "→"]] }, async () => {
        await t.page(() => { editor.focus(); return true; });
        await s.key("ctrl+g");
        await t.sleep(250);
        await s.type("12", 100);
        await s.key("Return");
        await t.sleep(500);
        await open("src/prices.js", 7);
        await t.sleep(300);
        await s.click(tool("btn-back"));
        await t.sleep(700);
        await s.click(tool("btn-back"));
        await t.sleep(700);
        await s.click(tool("btn-forward"));
        await t.sleep(800);
      });

      await s.scene({ title: "Every panel, one click away.", sub: "The button lights up while its panel is open." }, async () => {
        for (const id of ["btn-git", "btn-tests", "btn-explorer"]) { await s.click(tool(id)); await t.sleep(650); }
        await s.click(tool("btn-search"));
        await t.sleep(300);
        await s.type("total", 90);
        await t.sleep(900);
        await s.click(tool("btn-search"));
        await t.sleep(400);
      });
      await closePanels();

      await s.scene({ title: "Open, recent and save.", sub: "Right-click for recent projects, a new file or Save as." }, async () => {
        await s.click(tool("btn-open"), { button: 3 });
        await t.sleep(1000);
        await s.key("Escape");
        await t.sleep(300);
        await s.click(tool("btn-save"), { button: 3 });
        await t.sleep(1000);
        await s.key("Escape");
        await t.sleep(300);
      });

      await open("hello.js", 1);
      await s.scene({ title: "Run or debug the open file.", keys: [["Ctrl", "F5"], ["F5"]] }, async () => {
        await s.point(tool("btn-debug"), { ms: 220 });
        await t.sleep(300);
        await s.click(tool("btn-run"));
        await until(t, () => /Good morning, Cleo/.test(document.getElementById("term-section")?.innerText || ""), null, 12000);
        await t.sleep(1400);
      });
      await closePanels();

      await open("src/cart.js", 9);
      await s.scene({ title: "Undo and redo, and the terminal.", keys: [["Ctrl", "Z"], ["Ctrl", "Y"]] }, async () => {
        await t.page(() => { editor.focus(); editor.setPosition({ lineNumber: 9, column: 15 }); return true; });
        await s.type(" // cart is ready", 40);
        await t.sleep(300);
        await s.click(tool("btn-undo"));
        await t.sleep(600);
        await s.click(tool("btn-redo"));
        await t.sleep(600);
        await s.click(tool("btn-undo"));
        await t.sleep(500);
        await s.click(tool("btn-term"));
        await t.sleep(900);
        await s.click(tool("btn-term"));
        await t.sleep(400);
      });
      await restoreCart();

      await s.scene({ title: "Split, compare, format and preview.", sub: "The file you are on, one click each." }, async () => {
        await s.click(tool("btn-split"));
        await t.sleep(900);
        await s.click(tool("btn-split"));
        await t.sleep(500);
        await t.page(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: editor.getModel().getLineMaxColumn(1) }); return true; });
        await s.type(" // adds it all up", 35);
        await t.sleep(200);
        await s.click(tool("btn-diff"));
        await t.sleep(1400);
        await s.click(tool("btn-diff"));
        await t.sleep(400);
        await restoreCart();
        await open("data.json", 1);
        await s.click(tool("btn-format"));
        await t.sleep(1200);
      });
      await t.page(async () => { await app.saveFile(); return true; });

      await open("README.md", 1);
      await open("welcome.html", 17);
      await s.scene({ title: "Live preview.", sub: "HTML and Markdown, updated as you type." }, async () => {
        await s.click(tool("btn-preview"));
        await t.sleep(1400);
        await t.page(() => { const r = editor.getModel().findMatches("morning", false, false, true, null, false)[0]?.range; if (r) editor.setSelection(r); editor.focus(); return true; });
        await t.sleep(300);
        await s.type("single day", 90);
        await t.sleep(1300);
        await s.click('[...document.querySelectorAll("#tab-row .tab")].find((n) => /README\.md/.test(n.textContent))');
        await t.sleep(1600);
        await s.click(tool("btn-preview"));
        await t.sleep(300);
      });
      await t.page(async () => { await app.saveFile(); return true; });

      await s.scene({ title: "Add-ons and Settings.", sub: "Language servers, formatters, themes and every option." }, async () => {
        await s.click(tool("btn-addons"));
        await t.sleep(1300);
        await s.click(tool("btn-settings"));
        await t.sleep(1300);
        await s.click(tool("btn-settings"));
        await t.sleep(300);
      });
      await closePanels();

      await s.scene({ title: "Make the toolbar yours.", sub: "Right-click it and pick the buttons you want." }, async () => {
        await s.click('document.querySelector(".tabbar.tool-row .ai-launch")', { button: 3 });
        await shown('document.querySelector(".context-menu.tool-custom-menu")', 3000);
        await t.sleep(600);
        await s.click(menuItem("Preview", ".tool-custom-menu"));
        await t.sleep(500);
        await s.click('document.querySelector(".tabbar.tool-row .ai-launch")', { button: 3 });
        await shown('document.querySelector(".context-menu.tool-custom-menu")', 3000);
        await t.sleep(300);
        await s.click(menuItem("Format", ".tool-custom-menu"));
        await t.sleep(700);
        await s.click('document.querySelector(".tabbar.tool-row .ai-launch")', { button: 3 });
        await shown('document.querySelector(".context-menu.tool-custom-menu")', 3000);
        await t.sleep(400);
        await s.click(menuItem("Reset the toolbar", ".tool-custom-menu"));
        await t.sleep(900);
      });

      await s.scene({ title: "Fits any window.", sub: "What does not fit goes into More, and comes back when there is room." }, async () => {
        await t.page(() => { document.getElementById("left-panel").style.setProperty("--left-panel-w", "520px"); document.documentElement.style.setProperty("--right-panel-w", "360px"); ui.togglePanel("ai"); window.app.scheduleLayout?.(); return true; });
        await t.sleep(600);
        for (let w = 380; w <= 960; w += 16) {
          await t.page((w) => { document.documentElement.style.setProperty("--right-panel-w", w + "px"); window.app.scheduleLayout?.(); return true; }, w);
          await t.sleep(45);
          if (await t.page(() => ui.foldedTools().includes("btn-undo"))) break;
        }
        if (!(await t.page(() => ui.foldedTools().includes("btn-split")))) throw new Error("the toolbar did not fold Split: " + JSON.stringify(await t.page(() => ui.foldedTools())));
        await t.sleep(700);
        await s.click(tool("btn-more"));
        await shown('document.querySelector(".context-menu.tool-more-menu")', 3000);
        await t.sleep(900);
        await s.click(menuItem("Split editor", ".tool-more-menu"));
        await t.sleep(800);
        const from = await t.page(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--right-panel-w")) || 600);
        for (let w = from; w >= 360; w -= 20) {
          await t.page((w) => { document.documentElement.style.setProperty("--right-panel-w", w + "px"); window.app.scheduleLayout?.(); return true; }, w);
          await t.sleep(40);
        }
        await s.click(tool("btn-ai"));
        await t.sleep(300);
        for (let w = 500; w >= 300; w -= 20) {
          await t.page((w) => { document.getElementById("left-panel").style.setProperty("--left-panel-w", w + "px"); window.app.scheduleLayout?.(); return true; }, w);
          await t.sleep(40);
        }
        await until(t, () => !ui.foldedTools().length, null, 3000);
        await t.sleep(700);
        await s.click(tool("btn-split"));
        await t.sleep(800);
      });
      await t.page(() => { document.getElementById("left-panel").style.removeProperty("--left-panel-w"); document.documentElement.style.removeProperty("--right-panel-w"); window.app.scheduleLayout?.(); return true; });
      await closePanels();
      await t.sleep(500);

      await t.page(() => { window.__realCheck = app.update.check; app.update.check = async () => {}; return true; });
      await s.scene({ title: "Updates, one click away.", sub: "Click the version to open the update section." }, async () => {
        await s.click(tool("version-badge"));
        await t.sleep(1800);
      });
      await t.page(() => { app.update.check = window.__realCheck; return true; });
      await closePanels();

      await s.scene({ title: "Work with AI.", sub: "Your assistant is one click away, too.", keys: [["Ctrl", "J"]] }, async () => {
        await s.click(tool("btn-ai"));
        await t.sleep(1600);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "toolbar-shots.json"), { title: { head: "Toolbar", sub: "Everything you need, one click away." } });
      console.log("PROMO shots saved");
    },
  },
];
