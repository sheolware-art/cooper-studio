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

const ORDERS = [
  "export function ordersByDay(orders) {",
  "  const days = new Map();",
  ...Array.from({ length: 16 }, (_, i) => [
    "  for (const order of orders.filter((o) => o.day === " + (i + 1) + ")) {",
    "    const list = days.get(order.day) || [];",
    "    list.push({ hen: order.hen, eggs: order.eggs * " + (i + 2) + " });",
    "    days.set(order.day, list);",
    "  }",
  ]).flat(),
  "  return days;",
  "}",
  "",
].join("\n");

export default [
  {
    name: "settings promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const base = path.dirname(t.dir("promo-base", {}));
      const dir = makeProject(base, { rich: true });
      const dl = path.join(base, "downloads");
      fs.rmSync(dl, { recursive: true, force: true });
      fs.mkdirSync(dl, { recursive: true });
      const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
      put("data.json", "{\"eggs\":120,\"hens\":[\"Ada\",\"Bea\",\"Cleo\"],\"open\":true}\n");
      put(".env.example", "SHOP_NAME=Hen Shop\n");
      put(".editorconfig", "root = true\n");
      put("public/menu.html", "<ul class=\"menu\">\n  <li>Eggs</li>\n  <li>Honey</li>\n</ul>\n\n");
      put("src/scratch.js", "const hens = 3;\n\n");
      put("src/orders.js", ORDERS);
      put("src/report.js", "export function report(orders) {\n  return orders.map((o) => `${o.hen} laid ${o.eggs} eggs today, and every one of them went into a fresh basket for the morning delivery round`).join(\"\\n\");\n}\n");
      put("src/broken.js", "export const eggs = 12;\nexport const total = eggs * (2;\nconst unused = 1;\n");
      put("lib/hens/eggs/count.js", "export const count = (eggs) => eggs.length;\n");
      put("package-lock.json", "{\n  \"name\": \"hen-shop\",\n  \"lockfileVersion\": 3\n}\n");
      put("node_modules/left-pad/index.js", "module.exports = (s) => s;\n");
      const P = (rel) => dir + "/" + rel;
      const el = (id) => 'document.getElementById("' + id + '")';
      const sw = (id) => '(() => { const i = document.getElementById("' + id + '"); return i.closest("label.switch") || i.parentElement; })()';
      const xbtn = (id) => 'document.getElementById("' + id + '").closest(".xselect").querySelector(".xselect-btn")';
      const opt = (label) => '[...document.querySelectorAll(".xselect-menu .xselect-opt")].find((o) => o.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
      const card = (id) => 'document.querySelector(\'.theme-card[data-theme="' + id + '"]\')';
      const plus = (id, k) => 'document.getElementById("' + id + '").parentElement.querySelectorAll(".stepper-btn")[' + k + "]";
      const open = async (rel, line) => { await t.page(async ({ p, line }) => { await app.openFile(p); if (line) { editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineNearTop(line); } return true; }, { p: P(rel), line }); await t.sleep(500); };
      const reveal = async (expr, ms = 520) => {
        await t.page(new Function("const n = " + expr + "; const box = document.querySelector('#panel-settings .settings-container'); const r = n.getBoundingClientRect(); const b = box.getBoundingClientRect(); box.scrollTo({ top: box.scrollTop + (r.top - b.top) - b.height * 0.38, behavior: 'smooth' }); return true;"));
        await t.sleep(ms);
      };
      const label = (id) => t.page((id) => document.getElementById(id).closest(".xselect").querySelector(".xselect-value").textContent.trim(), id);
      const leftOff = () => t.page(() => { document.getElementById("left-panel").classList.remove("open"); window.app.scheduleLayout?.(); return true; });
      const focusEditor = (line, col) => t.page(({ line, col }) => { editor.focus(); if (line) editor.setPosition({ lineNumber: line, column: col || 1 }); return true; }, { line, col });

      await t.page(pageHelpers);
      await t.page(async ({ dir, dl }) => {
        localStorage.setItem("cooper.inbox.dir", dl);
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("formatOnSave", false);
        app.updateConfig("showHiddenFiles", false);
        app.updateConfig("watchDownloads", true);
        app.updateConfig("autoSave", false);
        app.updateConfig("inlineErrors", "off");
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/prices.js");
        await app.openFile(dir + "/src/cart.js");
        await __t.sleep(800);
        return true;
      }, { dir, dl });
      await t.page(() => {
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      });
      const s = await stage(t);
      await t.sleep(800);
      const choose = async (id, text, wait = 600) => {
        await s.click(xbtn(id));
        await until(t, () => !!document.querySelector(".xselect-menu"), null, 2000);
        await t.sleep(250);
        await s.click(opt(text));
        await t.sleep(wait);
      };

      const rec = s.record(path.join(OUT, "settings-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1500, 600, 10);

      await s.scene({ title: "Settings that apply as you go.", sub: "No Apply button, no restart: search, and fold what you do not need." }, async () => {
        await s.click(el("btn-settings"));
        await until(t, () => document.getElementById("right-panel").classList.contains("open"), null, 3000);
        await t.page(() => { document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click()); document.querySelector("#panel-settings .settings-container").scrollTop = 0; return true; });
        await t.sleep(600);
        await s.click(el("settings-search"));
        await s.type("minimap", 90);
        await t.sleep(1100);
        await s.key("ctrl+a");
        await s.key("BackSpace");
        await t.sleep(500);
        await s.click('document.querySelector("#panel-settings .setting-group[data-group=appearance] .setting-group-head")');
        await t.sleep(600);
        await s.click('document.querySelector("#panel-settings .setting-group[data-group=appearance] .setting-group-head")');
        await t.sleep(500);
      });

      const theme0 = await label("cfg-theme");
      await s.scene({ title: "Eight interface colours.", sub: "Cyan, Violet, Blue, Red, Green, Gold, Amber and Pink." }, async () => {
        for (const c of ["Red", "Green", "Gold", "Pink", "Blue"]) await choose("cfg-theme", c, 650);
        await choose("cfg-theme", theme0, 400);
      });

      await s.scene({ title: "Twelve editor themes.", sub: "Every one as a card, one click each." }, async () => {
        await reveal(card("dracula"));
        for (const id of ["dracula", "tokyo-night", "github-light", "catppuccin-mocha", "nord", "vscode-dark", "one-dark-pro"]) { await s.click(card(id)); await t.sleep(650); }
        await s.click(card("sheolware-purple"));
        await t.sleep(400);
      });

      await s.scene({ title: "Interface scale.", sub: "Compact, Normal or Comfortable." }, async () => {
        await reveal(xbtn("cfg-uiscale"));
        await choose("cfg-uiscale", "Comfortable", 1200);
        await choose("cfg-uiscale", "Normal", 900);
        await choose("cfg-uiscale", "Compact", 600);
      });

      const font0 = await label("cfg-fontfamily");
      await s.scene({ title: "28 code fonts, with ligatures.", sub: "Each one shown in its own letters; ligatures join => and !== into one sign." }, async () => {
        await reveal(xbtn("cfg-fontfamily"));
        await s.click(xbtn("cfg-fontfamily"));
        await until(t, () => !!document.querySelector(".xselect-menu"), null, 2000);
        await t.sleep(400);
        await t.page(() => { const m = document.querySelector(".xselect-menu"); m.scrollTo({ top: m.scrollHeight, behavior: "smooth" }); return true; });
        await t.sleep(1000);
        await t.page(() => { const m = document.querySelector(".xselect-menu"); m.scrollTo({ top: 0, behavior: "smooth" }); return true; });
        await t.sleep(800);
        await s.click(opt("Victor Mono"));
        await t.sleep(800);
        await choose("cfg-fontfamily", "Fira Code", 700);
        await s.click(sw("cfg-ligatures"));
        await t.sleep(1000);
        await s.click(sw("cfg-ligatures"));
        await t.sleep(800);
        if (!font0.startsWith("Fira Code")) await choose("cfg-fontfamily", font0, 400);
      });

      const spacing0 = await label("cfg-linespacing");
      const padding0 = await label("cfg-editorpadding");
      await s.scene({ title: "Size, spacing and room around the code.", sub: "Font size, line spacing and editor padding." }, async () => {
        await reveal(el("cfg-fontsize"));
        await s.click(plus("cfg-fontsize", 1));
        await t.sleep(200);
        await s.click(plus("cfg-fontsize", 1));
        await t.sleep(600);
        await choose("cfg-linespacing", "Relaxed", 700);
        await choose("cfg-editorpadding", "Roomy", 900);
        await choose("cfg-editorpadding", padding0, 300);
        await choose("cfg-linespacing", spacing0, 300);
        await s.click(plus("cfg-fontsize", 0));
        await s.click(plus("cfg-fontsize", 0));
        await t.sleep(300);
      });

      const style0 = await label("cfg-cursorstyle");
      const anim0 = await label("cfg-cursoranim");
      await s.scene({ title: "The cursor, how you like it.", sub: "Line, block or underline; blink, fade, phase or expand; smooth movement." }, async () => {
        await reveal(xbtn("cfg-cursorstyle"));
        await choose("cfg-cursorstyle", "Block", 300);
        await focusEditor(2, 3);
        await t.sleep(700);
        await choose("cfg-cursorstyle", "Underline", 300);
        await focusEditor(2, 10);
        await t.sleep(700);
        await choose("cfg-cursoranim", "Phase", 300);
        await focusEditor(6, 5);
        await t.sleep(900);
        await s.key("End");
        await s.key("Up");
        await s.key("Up");
        await s.key("Home");
        await t.sleep(500);
        await choose("cfg-cursoranim", anim0, 200);
        await choose("cfg-cursorstyle", style0, 300);
      });

      await s.scene({ title: "Gentle sounds.", sub: "For saves, warnings and debugger stops, with their own volume." }, async () => {
        await reveal(sw("cfg-sounds"));
        await s.click(sw("cfg-sounds"));
        await t.sleep(500);
        await s.click(sw("cfg-sounds"));
        await t.sleep(400);
        await choose("cfg-soundvolume", "Loud", 500);
        await choose("cfg-soundvolume", "Normal", 300);
      });

      await open("src/scratch.js", 2);
      await s.scene({ title: "Indentation your way.", sub: "Tab size and spaces or tabs, or follow each file on its own." }, async () => {
        await reveal(sw("cfg-detectindent"));
        const detect = await t.page(() => app.config.detectIndentation);
        if (detect) { await s.click(sw("cfg-detectindent")); await t.sleep(500); }
        await t.page(() => { app.updateConfig("renderWhitespace", "all"); return true; });
        await s.click(el("cfg-tabsize"));
        await s.key("ctrl+a");
        await s.type("2", 80);
        await s.key("Tab");
        await t.sleep(300);
        await focusEditor(2, 1);
        await s.key("Tab");
        await s.type("hens", 70);
        await t.sleep(700);
        await s.click(sw("cfg-insertspaces"));
        await t.sleep(300);
        await focusEditor(2, 1);
        await s.key("End");
        await s.key("Return");
        await s.key("Tab");
        await s.type("eggs", 70);
        await t.sleep(900);
        await s.click(sw("cfg-insertspaces"));
        await t.sleep(200);
        await s.click(el("cfg-tabsize"));
        await s.key("ctrl+a");
        await s.type("2", 80);
        await s.key("Tab");
        if (detect) { await s.click(sw("cfg-detectindent")); await t.sleep(300); }
      });
      await t.page(async () => { editor.setValue("const hens = 3;\n\n"); app.updateConfig("renderWhitespace", "selection"); await app.saveFile(); return true; });

      await open("src/cart.js", 1);
      await s.scene({ title: "Whitespace, current line and a ruler.", sub: "Show spaces always or on selection, highlight the line, and draw a ruler." }, async () => {
        await reveal(xbtn("cfg-whitespace"));
        await choose("cfg-whitespace", "Always", 900);
        await choose("cfg-linehighlight", "Gutter only", 600);
        await choose("cfg-linehighlight", "Full line", 400);
        await choose("cfg-ruler", "80 columns", 900);
        await choose("cfg-ruler", "Off", 200);
        await choose("cfg-whitespace", "On selection", 300);
      });

      await s.scene({ title: "Guides, folding and margins.", sub: "Indent guides, folding arrows, the breakpoint margin and scrollbar marks." }, async () => {
        await reveal(sw("cfg-indentguides"));
        await s.click(sw("cfg-indentguides"));
        await t.sleep(700);
        await s.click(sw("cfg-indentguides"));
        await t.sleep(400);
        await choose("cfg-foldingcontrols", "Always", 900);
        await choose("cfg-foldingcontrols", "On hover", 300);
        await s.click(sw("cfg-glyphmargin"));
        await t.sleep(800);
        await s.click(sw("cfg-glyphmargin"));
        await t.sleep(300);
        await s.click(sw("cfg-overviewruler"));
        await t.sleep(600);
        await s.click(sw("cfg-overviewruler"));
        await t.sleep(300);
      });

      await s.scene({ title: "Matching words and brackets.", sub: "Highlight the same word, the matching bracket, and colour each bracket pair." }, async () => {
        await focusEditor(6, 22);
        await t.sleep(700);
        await reveal(sw("cfg-occurrences"));
        await s.click(sw("cfg-occurrences"));
        await focusEditor(6, 22);
        await t.sleep(700);
        await s.click(sw("cfg-occurrences"));
        await focusEditor(6, 22);
        await t.sleep(500);
        await reveal(sw("cfg-bracketcolors"));
        await s.click(sw("cfg-bracketcolors"));
        await t.sleep(900);
        await s.click(sw("cfg-bracketcolors"));
        await t.sleep(700);
      });

      await open("public/style.css", 4);
      await s.scene({ title: "Colour swatches.", sub: "A little square beside every colour in your CSS." }, async () => {
        await reveal(sw("cfg-colordecorators"));
        await t.sleep(400);
        await s.click(sw("cfg-colordecorators"));
        await t.sleep(800);
        await s.click(sw("cfg-colordecorators"));
        await t.sleep(900);
      });

      await open("src/orders.js", 1);
      await s.scene({ title: "Minimap, characters and magnifier.", sub: "See the whole file at a glance; hover it for a closer look." }, async () => {
        await reveal(sw("cfg-minimapchars"));
        await s.click(sw("cfg-minimapchars"));
        await t.sleep(900);
        await s.click(sw("cfg-minimapchars"));
        await t.sleep(300);
        await s.point('document.querySelector(".editor-group.is-focused .minimap canvas")', { dy: 60, ms: 400 });
        await t.sleep(700);
        await s.point('document.querySelector(".editor-group.is-focused .minimap canvas")', { dy: 140, ms: 500 });
        await t.sleep(900);
        await s.click(sw("cfg-minimap"));
        await t.sleep(700);
        await s.click(sw("cfg-minimap"));
        await t.sleep(400);
      });

      await s.scene({ title: "Sticky Scroll and smooth scrolling.", sub: "The function you are in stays on top while you scroll." }, async () => {
        await focusEditor(30, 1);
        await t.page(() => { editor.setScrollTop(editor.getTopForLineNumber(30), 0); return true; });
        await t.sleep(900);
        await reveal(sw("cfg-stickyscroll"));
        await s.click(sw("cfg-stickyscroll"));
        await t.sleep(800);
        await s.click(sw("cfg-stickyscroll"));
        await t.sleep(600);
        await t.page(() => { editor.setScrollTop(editor.getTopForLineNumber(60)); return true; });
        await t.sleep(900);
        await t.page(() => { editor.setScrollTop(0); return true; });
        await t.sleep(600);
      });

      await open("src/report.js", 2);
      await s.scene({ title: "Line numbers, word wrap and breadcrumbs.", sub: "Turn each one off or on." }, async () => {
        await reveal(sw("cfg-wordwrap"));
        await s.click(sw("cfg-wordwrap"));
        await t.sleep(900);
        await s.click(sw("cfg-wordwrap"));
        await t.sleep(700);
        await s.click(sw("cfg-linenumbers"));
        await t.sleep(700);
        await s.click(sw("cfg-linenumbers"));
        await t.sleep(400);
        await reveal(sw("cfg-breadcrumbs"));
        await s.click(sw("cfg-breadcrumbs"));
        await t.sleep(700);
        await s.click(sw("cfg-breadcrumbs"));
        await t.sleep(400);
      });

      await open("src/broken.js", 2);
      await s.scene({ title: "Errors at the end of the line.", sub: "Off, errors only, or every warning and note." }, async () => {
        await reveal(xbtn("cfg-inlineerrors"));
        await choose("cfg-inlineerrors", "Errors", 1100);
        await choose("cfg-inlineerrors", "Errors, warnings and notes", 1200);
        await choose("cfg-inlineerrors", "Off", 300);
      });

      await open("src/cart.js", 9);
      await s.scene({ title: "Who changed this line.", sub: "Git blame on the current line, and preview tabs for quick looks." }, async () => {
        await focusEditor(9, 5);
        await t.sleep(900);
        await reveal(sw("cfg-gitblame"));
        await s.click(sw("cfg-gitblame"));
        await t.sleep(800);
        await s.click(sw("cfg-gitblame"));
        await focusEditor(9, 5);
        await t.sleep(900);
        await s.point(sw("cfg-previewtabs"), { ms: 260 });
        await t.sleep(500);
      });

      await open("public/menu.html", 5);
      await s.scene({ title: "Emmet and your own snippets.", sub: "Type ul>li*3 and press Tab." }, async () => {
        await reveal(sw("cfg-emmet"));
        await s.point(sw("cfg-emmet"), { ms: 260 });
        await focusEditor(5, 1);
        await t.sleep(300);
        await s.type("ol.eggs>li*3", 110);
        await t.sleep(500);
        await s.key("Tab");
        await t.sleep(1200);
        await s.click(el("edit-snippets"));
        await until(t, () => /snippets\.json$/.test(app.explorer.active() || ""), null, 3000);
        await t.sleep(1300);
      });
      await t.page(async ({ p }) => { await __t.closeAll?.(); await app.openFile(p); return true; }, { p: P("public/menu.html") });
      await t.page(async () => { editor.setValue("<ul class=\"menu\">\n  <li>Eggs</li>\n  <li>Honey</li>\n</ul>\n\n"); await app.saveFile(); return true; });

      await s.scene({ title: "Matching HTML tags rename together.", sub: "Built in, no add-on needed." }, async () => {
        await reveal(sw("cfg-linkedediting"));
        await s.point(sw("cfg-linkedediting"), { ms: 260 });
        await t.page(() => { editor.focus(); editor.setSelection({ startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 4 }); return true; });
        await t.sleep(1100);
        await s.type("ol", 160);
        await t.sleep(1300);
        await s.key("ctrl+z");
        await t.sleep(300);
      });
      await t.page(async () => { await app.saveFile(); return true; });

      await open("src/scratch.js", 2);
      await s.scene({ title: "Suggestions and closing brackets.", sub: "Suggestions as you type or only on Ctrl+Space; brackets that close themselves." }, async () => {
        await focusEditor(2, 1);
        await s.type("he", 120);
        await t.sleep(1000);
        await s.key("Escape");
        await s.key("ctrl+BackSpace");
        await reveal(sw("cfg-quicksuggest"));
        await s.click(sw("cfg-quicksuggest"));
        await focusEditor(2, 1);
        await s.type("he", 120);
        await t.sleep(900);
        await s.key("ctrl+space");
        await t.sleep(900);
        await s.key("Escape");
        await s.key("ctrl+BackSpace");
        await s.click(sw("cfg-quicksuggest"));
        await focusEditor(2, 1);
        await s.type("log(", 120);
        await t.sleep(800);
        await s.key("End");
        await s.key("Return");
        await reveal(sw("cfg-autoclosebrackets"));
        await s.click(sw("cfg-autoclosebrackets"));
        await focusEditor(3, 1);
        await s.type("log(", 120);
        await t.sleep(900);
        await s.click(sw("cfg-autoclosebrackets"));
        await t.sleep(300);
      });
      await t.page(async () => { editor.setValue("const hens = 3;\n\n"); await app.saveFile(); return true; });

      await open("data.json", 1);
      await t.page(async () => { await navigator.clipboard.writeText("{\"price\":3,\"sizes\":[\"S\",\"M\",\"L\"]}"); return true; });
      await s.scene({ title: "Format on save, on paste and on type.", sub: "Plus organize imports and fix problems when you save.", keys: [["Ctrl", "S"]] }, async () => {
        await reveal(sw("cfg-formatonsave"));
        await s.click(sw("cfg-formatonsave"));
        await t.sleep(400);
        await focusEditor(1, 1);
        await s.key("ctrl+s");
        await t.sleep(1400);
        await s.point(sw("cfg-formatonpaste"), { ms: 260 });
        await t.page(() => { editor.focus(); const m = editor.getModel(); editor.setPosition({ lineNumber: m.getLineCount(), column: 1 }); return true; });
        await s.key("ctrl+v");
        await t.sleep(1400);
        await s.point(sw("cfg-organizeimports"), { ms: 260 });
        await t.sleep(300);
        await s.point(sw("cfg-fixall"), { ms: 260 });
        await t.sleep(400);
      });
      await t.page(async () => { editor.setValue("{\"eggs\":120,\"hens\":[\"Ada\",\"Bea\",\"Cleo\"],\"open\":true}\n"); app.updateConfig("formatOnSave", false); await app.saveFile(); return true; });

      await s.scene({ title: "Code tools, built in.", sub: "Ruff, ShellCheck, typos, ESLint and Python type checking; pick who formats first." }, async () => {
        await reveal(xbtn("cfg-formatprefer"));
        await s.click(xbtn("cfg-formatprefer"));
        await t.sleep(900);
        await s.key("Escape");
        await t.sleep(200);
        for (const id of ["cfg-lintruff", "cfg-lintshellcheck", "cfg-linttypos", "cfg-linteslint"]) { await s.point(sw(id), { ms: 200 }); await t.sleep(250); }
        await s.click(xbtn("cfg-pythontypecheck"));
        await t.sleep(900);
        await s.key("Escape");
        await t.sleep(200);
      });

      await open("src/scratch.js", 2);
      await s.scene({ title: "Auto save.", sub: "Half a second to two seconds after you stop typing." }, async () => {
        await reveal(sw("cfg-autosave"));
        await s.click(sw("cfg-autosave"));
        await t.sleep(300);
        await choose("cfg-autosavedelay", "0.5 seconds", 300);
        await focusEditor(2, 1);
        await s.type("// saved by itself", 60);
        await t.sleep(1600);
        await s.click(sw("cfg-autosave"));
        await t.sleep(300);
      });
      await t.page(async () => { editor.setValue("const hens = 3;\n\n"); await app.saveFile(); return true; });

      await s.scene({ title: "Line endings and tidy files.", sub: "Keep each file's own, or LF or CRLF; trim trailing spaces and end with a newline." }, async () => {
        await reveal(xbtn("cfg-eol"));
        await s.click(xbtn("cfg-eol"));
        await t.sleep(1100);
        await s.key("Escape");
        await t.sleep(200);
        await s.point(sw("cfg-trimtrailing"), { ms: 220 });
        await t.sleep(300);
        await s.point(sw("cfg-insertfinalnewline"), { ms: 220 });
        await t.sleep(400);
      });

      await s.scene({ title: "Your file tree, your way.", sub: "Hidden files, heavy folders, five ways to sort, single folders joined, related files nested." }, async () => {
        await reveal(sw("cfg-showhidden"));
        await s.click(sw("cfg-showhidden"));
        await until(t, () => document.getElementById("left-panel").classList.contains("open"), null, 3000);
        await t.sleep(1200);
        await s.click(sw("cfg-excludeheavy"));
        await t.sleep(1100);
        await s.click(sw("cfg-excludeheavy"));
        await t.sleep(500);
        await choose("cfg-treesort", "By file type", 1200);
        await choose("cfg-treesort", "Folders first", 500);
        await s.click(sw("cfg-compactfolders"));
        await t.sleep(1000);
        await s.click(sw("cfg-compactfolders"));
        await t.sleep(700);
        await s.click(sw("cfg-nestfiles"));
        await t.sleep(1000);
        await s.click(sw("cfg-nestfiles"));
        await t.sleep(600);
        await s.click(sw("cfg-showhidden"));
        await t.sleep(500);
      });

      await open("src/cart.js", 1);
      await s.scene({ title: "Downloads go straight into your project.", sub: "Download a file, from an AI chat for example, and Move puts it in place." }, async () => {
        await t.page(() => { if (!document.getElementById("left-panel").classList.contains("open")) ui.showFilesBeside?.(); return true; });
        await reveal(sw("cfg-watchdownloads"));
        await s.point(sw("cfg-watchdownloads"), { ms: 260 });
        await t.sleep(500);
        fs.writeFileSync(path.join(dl, "cart.js"), fs.readFileSync(P("src/cart.js"), "utf8").replace("export function total(items) {", "export function total(items) {\n  if (!items.length) return 0;"));
        await until(t, () => !!document.querySelector(".inbox-modal"), null, 15000);
        await t.sleep(1400);
        await s.click('[...document.querySelectorAll(".inbox-modal .modal-btn")].find((b) => /^(Move|Open)$/.test(b.textContent.trim()))');
        await until(t, () => /cart\.js$/.test(app.explorer.active() || ""), null, 5000);
        await t.sleep(1300);
        await s.click(el("btn-undo"));
        await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", null, 3000);
        await t.sleep(900);
        await s.click(el("custom-confirm-ok"));
        await t.sleep(1000);
      });

      await s.scene({ title: "Start where you left off.", sub: "Open the last folder at startup, and ask before trusting a new one." }, async () => {
        await reveal(sw("cfg-restorefolder"));
        await s.point(sw("cfg-restorefolder"), { ms: 260 });
        await t.sleep(500);
        await s.point(sw("cfg-trustask"), { ms: 260 });
        await t.sleep(500);
      });
      await leftOff();
      await t.sleep(400);

      await s.scene({ title: "Every shortcut, yours to change.", sub: "Search, press the new keys, and a taken one asks first." }, async () => {
        await reveal(el("open-shortcuts"));
        await s.click(el("open-shortcuts"));
        await until(t, () => document.activeElement?.classList.contains("keys-search"), null, 3000);
        await t.sleep(700);
        await s.type("toggle terminal", 70);
        await t.sleep(600);
        await s.click('[...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal").querySelector(\'.keys-act[title^="Change"], .keys-act[data-tip^="Change"]\')');
        await t.sleep(700);
        await s.key("ctrl+alt+t");
        await t.sleep(1000);
        await s.click('[...document.querySelectorAll(".keys-modal .modal-btn")].find((b) => b.textContent === "Close")');
        await t.sleep(400);
        await t.page(() => { editor.focus(); return true; });
        await s.key("ctrl+alt+t");
        await t.sleep(1200);
        await s.key("ctrl+alt+t");
        await t.sleep(400);
      });
      await t.page(() => { app.keys?.resetAll?.(); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });

      await s.scene({ title: "Profiles.", sub: "Each keeps its own settings, shortcuts, look, toolbar and commands." }, async () => {
        await reveal(el("profile-pick"));
        await s.click(el("profile-pick"));
        await until(t, () => document.getElementById("command-palette-modal").style.display === "flex", null, 3000);
        await t.sleep(700);
        await s.type("New profile from", 60);
        await t.sleep(300);
        await s.key("Return");
        await until(t, () => document.getElementById("custom-prompt-modal").style.display === "flex", null, 3000);
        await t.sleep(400);
        await s.type("Workshop", 90);
        await s.key("Return");
        await t.sleep(1200);
        await reveal(xbtn("cfg-theme"));
        await choose("cfg-theme", "Red", 400);
        await s.click(card("tokyo-night"));
        await t.sleep(900);
        await reveal(el("profile-pick"));
        await s.click(el("profile-pick"));
        await until(t, () => document.getElementById("command-palette-modal").style.display === "flex", null, 3000);
        await t.sleep(500);
        await s.type("Default", 80);
        await s.key("Return");
        await t.sleep(1400);
      });

      await s.scene({ title: "Sync and settings files.", sub: "Upload to a private GitHub gist and download on another computer, or export a file; secrets stay out." }, async () => {
        await reveal(el("sync-upload"));
        for (const id of ["sync-upload", "sync-download"]) { await s.point(el(id), { ms: 260 }); await t.sleep(500); }
        await s.point('[...document.querySelectorAll("#panel-settings .gh-btn")].find((b) => /^Export/.test(b.textContent))', { ms: 260 });
        await t.sleep(400);
        await s.point('[...document.querySelectorAll("#panel-settings .gh-btn")].find((b) => /^Import/.test(b.textContent))', { ms: 260 });
        await t.sleep(500);
      });

      await s.scene({ title: "The terminal, too.", sub: "Shell, font, size, how much each tab keeps, copy on select and more." }, async () => {
        await t.page(() => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
        await t.sleep(700);
        await t.page(async () => { await app.runCommand("echo 'Good morning, hens!'"); return true; });
        await until(t, () => /Good morning, hens!/.test(document.getElementById("term-section")?.innerText || ""), null, 8000);
        await reveal(xbtn("cfg-shell"));
        await s.click(xbtn("cfg-shell"));
        await t.sleep(900);
        await s.key("Escape");
        await t.sleep(200);
        await choose("cfg-termfont", "Fira Code", 700);
        await s.click(plus("cfg-termfontsize", 1));
        await s.click(plus("cfg-termfontsize", 1));
        await t.sleep(900);
        await s.click(plus("cfg-termfontsize", 0));
        await s.click(plus("cfg-termfontsize", 0));
        await t.sleep(300);
        await s.click(xbtn("cfg-termscrollback"));
        await t.sleep(800);
        await s.key("Escape");
        await reveal(sw("cfg-termcopysel"));
        for (const id of ["cfg-termrestore", "cfg-termnotify", "cfg-termprognotify", "cfg-termcopysel", "cfg-termclipwrite", "cfg-termimages"]) { await s.point(sw(id), { ms: 200 }); await t.sleep(220); }
        await t.sleep(300);
      });
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });

      await t.page(() => { window.__realCheck = app.update.check; app.update.check = async () => {}; return true; });
      await s.scene({ title: "Updates, bug reports and the log.", sub: "Reports hide your keys and home folder, and nothing is sent without you." }, async () => {
        await reveal(el("report-bug"));
        await s.point(el("update-check"), { ms: 260 });
        await t.sleep(400);
        await s.click(el("report-bug"));
        await until(t, () => !!document.querySelector("#report-modal .report-text"), null, 3000);
        await t.sleep(1600);
        await s.key("Escape");
        await t.sleep(400);
        await s.click(el("show-log"));
        await until(t, () => !!document.querySelector("#report-modal .report-log"), null, 3000);
        await t.sleep(1300);
        await s.click('[...document.querySelectorAll("#report-modal .modal-btn")].find((b) => b.textContent === "Close")');
        await t.sleep(400);
      });
      await t.page(() => { app.update.check = window.__realCheck; return true; });

      await s.scene({ title: "Start over any time.", sub: "Reset asks first." }, async () => {
        await reveal('document.querySelector("#panel-settings .reset-btn")');
        await s.click('document.querySelector("#panel-settings .reset-btn")');
        await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", null, 3000);
        await t.sleep(1100);
        await s.click(el("custom-confirm-cancel"));
        await t.sleep(500);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "settings-shots.json"), { title: { head: "Settings", sub: "Make Cooper yours." } });
      await t.page(() => { localStorage.removeItem("cooper.inbox.dir"); return true; });
      console.log("PROMO shots saved");
    },
  },
];
