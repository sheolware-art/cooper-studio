import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(100);
  }
  return null;
}

const FARM = [
  "// MARK: - Hens",
  "export interface Hen {",
  "  name: string;",
  "  eggs: number;",
  "}",
  "",
  "export const hens: Hen[] = [",
  "  { name: \"Ada\", eggs: 5 },",
  "  { name: \"Bea\", eggs: 7 },",
  "];",
  "",
  "// TODO: count the eggs of new hens too",
  "export function countEggs(list: Hen[]): number {",
  "  return list.reduce((sum, hen) => sum + hen.eggs, 0);",
  "}",
  "",
  "// MARK: - Basket",
  "export function basketSize(list: Hen[]): number {",
  "  const total = countEggs(list);",
  "  return Math.ceil(total / 12);",
  "}",
  "",
  "export const price: number = \"four\";",
  "",
  "// FIXME: prices change on Sundays",
  "export function priceOf(eggs: number): number {",
  "  return eggs * 0.35;",
  "}",
  "",
  "// MARK: - Delivery",
  ...Array.from({ length: 70 }, (_, i) => "export const route" + (i + 1) + " = { stop: " + (i + 1) + ", street: \"Egg lane " + (i + 1) + "\", boxes: " + ((i * 7) % 11) + " };"),
  "",
].join("\n");

const GUIDE = ["# Hen Shop guide", "", "Fresh eggs, delivered every morning.", ""]
  .concat(...["Getting started", "Run the shop", "Add a product", "Coupons", "Deliveries", "Deploy", "FAQ"].map((h, k) => ["## " + h, "", ...Array.from({ length: 7 }, (_, j) => "- Step " + (j + 1) + " of " + h.toLowerCase() + "."), ""]))
  .join("\n");

function editorProject(base, url) {
  const dir = makeProject(base);
  const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  w("src/farm.ts", FARM);
  w("public/style.css", ".shop {\n  color: #f5a524;\n  background: rgb(18, 18, 24);\n  border: 1px solid #22aa66;\n}\n");
  w("public/index.html", "<!doctype html>\n<html>\n<body>\n  <h1>Hen Shop</h1>\n  \n</body>\n</html>\n");
  w("docs/guide.md", GUIDE);
  w("data/stock.json", "{\"eggs\":120,\"hens\":[\"Ada\",\"Bea\",\"Cleo\"],\"open\":true}\n");
  w("api.http", "@host = " + url + "\n\n### Today's stock\nGET {{host}}/stock\nAccept: application/json\n");
  w("farm.ipynb", JSON.stringify({ cells: [
    { cell_type: "markdown", metadata: {}, source: ["# Egg report\n", "How many boxes do we need?"] },
    { cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["eggs = [5, 7, 6, 9]\n", "total = sum(eggs)\n", "total"] },
    { cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["for hen, n in zip([\"Ada\", \"Bea\", \"Cleo\", \"Dot\"], eggs):\n", "    print(f\"{hen:5} {'🥚' * n}\")"] },
  ], metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" } }, nbformat: 4, nbformat_minor: 5 }, null, 1));
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.copyFileSync(path.join(repo, "src-tauri", "icons", "128x128@2x.png"), path.join(dir, "assets", "logo.png"));
  fs.copyFileSync(path.join(repo, "src", "vendor", "fonts", "InterVariable.woff2"), path.join(dir, "assets", "Inter.woff2"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: "2026-11-25T09:00:00", GIT_COMMITTER_DATE: "2026-11-25T09:00:00" };
  execFileSync("git", ["add", "."], { cwd: dir, env, stdio: "ignore" });
  execFileSync("git", ["commit", "-q", "-m", "Add the farm, docs and assets"], { cwd: dir, env, stdio: "ignore" });
  return dir;
}

export default [
  {
    name: "editor promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json", "x-hen": "Ada" }); res.end(JSON.stringify({ eggs: 120, boxes: 10, hens: ["Ada", "Bea", "Cleo"], fresh: true })); });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const url = "http://127.0.0.1:" + server.address().port;
      const dir = editorProject(path.dirname(t.dir("promo-base", {})), url);
      const P = (rel) => dir + "/" + rel;
      const focusedLines = 'document.querySelector(".editor-group.is-focused .view-lines")';
      const area = 'document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")';
      const lineOf = (text) => '[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.replace(/\\u00a0/g, " ").includes(' + JSON.stringify(text) + "))";
      const menuItem = (label) => '[...document.querySelectorAll(".context-menu .menu-item")].filter((n) => n.getBoundingClientRect().height > 0).find((n) => n.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
      const shown = (expr, ms = 4000) => until(t, new Function("try { const n = " + expr + "; return !!n && n.getBoundingClientRect().height > 0; } catch (_) { return false; }"), null, ms);
      const open = async (rel, line) => { await t.page(async ({ p, line }) => { await app.openFile(p); if (line) { editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineNearTop(line); } return true; }, { p: P(rel), line }); await t.sleep(500); };
      const at = async (text, dx = 0) => { await s.click(lineOf(text), { dx }); };
      const caret = (line, column) => t.page(({ line, column }) => { editor.setPosition({ lineNumber: line, column }); editor.revealLineInCenterIfOutsideViewport(line); editor.focus(); return true; }, { line, column });
      const palette = async (text) => { await s.key("ctrl+shift+p"); await t.sleep(250); await s.type(text, 30); await t.sleep(350); await s.key("Return"); await t.sleep(400); };

      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("formatOnSave", false);
        app.updateConfig("diffInline", false);
        const right = document.getElementById("right-panel");
        if (right.classList.contains("open")) right.classList.remove("open");
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open")) ui.togglePanel("explorer");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/cart.js");
        await app.openFile(dir + "/src/farm.ts");
        await __t.sleep(1200);
        return true;
      }, dir);
      const s = await stage(t);
      await t.page(() => { document.getElementById("left-panel").style.setProperty("--left-panel-w", "300px"); window.app.scheduleLayout?.(); return true; });
      await t.sleep(800);
      const park = () => s.glide(2300, 1250, 160);

      const rec = s.record(path.join(OUT, "editor-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1600, 700, 10);

      await open("src/cart.js", 1);
      await s.scene({ title: "The editor inside VS Code.", sub: "Monaco, with the shortcuts you already know.", keys: [["Ctrl", "D"]] }, async () => {
        await at("export function addItem", 60);
        await caret(5, 26);
        await s.key("ctrl+d");
        await t.sleep(300);
        await s.key("ctrl+d");
        await t.sleep(200);
        await s.key("ctrl+d");
        await t.sleep(400);
        await s.type("basket", 90);
        await t.sleep(900);
        await s.key("Escape");
        await s.key("ctrl+z");
        await t.sleep(300);
      });

      await s.scene({ title: "Move and copy lines.", keys: [["Alt", "↑"], ["Alt", "↓"]] }, async () => {
        await at("const found", 40);
        await s.key("alt+Down");
        await t.sleep(350);
        await s.key("alt+Down");
        await t.sleep(350);
        await s.key("alt+Up");
        await t.sleep(350);
        await s.key("alt+Up");
        await t.sleep(350);
        await s.key("shift+alt+Down");
        await t.sleep(700);
        await s.key("ctrl+z");
        await t.sleep(300);
      });

      await s.scene({ title: "Comment and fold.", keys: [["Ctrl", "/"]] }, async () => {
        await at("export function total", 40);
        await s.key("shift+Down", "shift+Down");
        await s.key("ctrl+slash");
        await t.sleep(800);
        await s.key("ctrl+slash");
        await t.sleep(400);
        await s.key("ctrl+shift+bracketleft");
        await t.sleep(700);
        await s.key("ctrl+shift+bracketright");
        await t.sleep(600);
      });

      const resetFarm = () => t.page(async (args) => { const m = monaco.editor.getModel(monaco.Uri.file(args.p)); if (m && m.getValue() !== args.v) { m.setValue(args.v); await app.saveFile?.(); } return true; }, { p: P("src/farm.ts"), v: FARM });
      await open("src/farm.ts", 1);
      await resetFarm();
      await s.scene({ title: "Completions that know your types.", sub: "JavaScript and TypeScript out of the box, more with language servers." }, async () => {
        await caret(15, 2);
        await s.key("End");
        await s.key("Return");
        await s.key("Return");
        await s.type("hens.", 90);
        await shown('document.querySelector(".editor-group.is-focused .suggest-widget.visible")', 4000);
        await t.sleep(1200);
        await s.type("map((hen) => hen.", 60);
        await shown('document.querySelector(".editor-group.is-focused .suggest-widget.visible")', 4000);
        await t.sleep(1300);
        await s.key("Escape");
      });
      await resetFarm();
      await t.sleep(300);

      await s.scene({ title: "Jump to a definition and back.", keys: [["F12"], ["Alt", "←"]] }, async () => {
        await at("const total = countEggs", 0);
        await caret(19, 20);
        await s.key("F12");
        await t.sleep(900);
        await s.key("alt+Left");
        await t.sleep(900);
      });

      await s.scene({ title: "Rename a symbol everywhere.", keys: [["F2"]] }, async () => {
        await caret(13, 20);
        await s.key("F2");
        await t.sleep(500);
        await s.key("ctrl+a");
        await s.type("eggsLaid", 70);
        await s.key("Return");
        await t.sleep(1200);
      });

      await resetFarm();
      await t.page(() => { editor.setPosition({ lineNumber: 1, column: 1 }); return true; });
      await t.sleep(400);
      await s.scene({ title: "Errors at the end of the line.", sub: "No need to hover to see what is wrong." }, async () => {
        await caret(23, 1);
        await t.page(() => { editor.revealLineInCenter(23); return true; });
        await s.point(lineOf("export const price"), { dx: 200, ms: 260 });
        await t.sleep(1600);
      });

      await open("public/style.css", 1);
      await s.scene({ title: "Colours you can click.", sub: "Pick a new colour and the value is rewritten." }, async () => {
        await shown('document.querySelector(".editor-group.is-focused .colorpicker-color-decoration")', 5000);
        await s.click('document.querySelector(".editor-group.is-focused .colorpicker-color-decoration")');
        await shown('document.querySelector(".colorpicker-widget")', 4000);
        await t.sleep(500);
        await s.click('document.querySelector(".colorpicker-widget .saturation-wrap")', { dx: 30, dy: -10 });
        await t.sleep(600);
        await s.click('document.querySelector(".colorpicker-widget .saturation-wrap")', { dx: -40, dy: 20 });
        await t.sleep(900);
        await s.key("Escape");
        await t.sleep(300);
      });

      await open("public/index.html", 5);
      await s.scene({ title: "Emmet, built in.", sub: "Type an abbreviation, press Tab.", keys: [["Tab"]] }, async () => {
        await caret(5, 3);
        await s.type("ul.eggs>li.egg*3{Egg $}", 45);
        await t.sleep(400);
        await s.key("Tab");
        await t.sleep(1300);
      });

      await open("src/farm.ts", 31);
      await s.scene({ title: "Find in selection.", sub: "Search and replace only inside the lines you picked.", keys: [["Ctrl", "F"], ["Alt", "L"]] }, async () => {
        await caret(31, 1);
        await s.key("shift+Down", "shift+Down", "shift+Down", "shift+Down", "shift+Down");
        await s.key("ctrl+f");
        await t.sleep(300);
        await s.type("Egg lane", 50);
        await t.sleep(900);
        await s.key("ctrl+h");
        await t.sleep(300);
        await s.type("Hen street", 45);
        await s.key("ctrl+Return");
        await t.sleep(1200);
        await s.key("Escape");
        await s.key("ctrl+z");
        await t.sleep(300);
      });

      await t.page(async () => { for (const p of app.explorer.openPaths()) if (app.explorer.isDirty(p)) { await app.openFile(p); await app.saveFile(); } return true; });
      await t.sleep(400);
      await s.scene({ title: "Tabs that keep up.", sub: "Pin a tab, jump to the last one, bring back the one you closed.", keys: [["Ctrl", "Tab"], ["Ctrl", "Shift", "T"]] }, async () => {
        await s.click('document.querySelector(\'#tab-row .tab[data-path$="/src/cart.js"]\')', { button: 3 });
        await shown(menuItem("Pin"), 2000);
        await t.sleep(250);
        await s.click(menuItem("Pin"));
        await t.sleep(700);
        s.x("keydown", "ctrl", "key", "Tab");
        await t.sleep(900);
        s.x("keyup", "ctrl");
        await t.sleep(600);
        await s.point('document.querySelector(\'#tab-row .tab[data-path$="/public/style.css"]\')', { ms: 220 });
        s.x("click", 2);
        await t.sleep(700);
        await s.key("ctrl+shift+t");
        await t.sleep(900);
        await t.page((p) => { if (app.explorer.isPinned?.(p)) app.togglePin(p); return true; }, P("src/cart.js"));
      });
      await t.page((p) => { const tab = document.querySelector('#tab-row .tab[data-path="' + p + '"] .tab-unpin'); if (tab) tab.click(); return true; }, P("src/cart.js"));

      await open("src/farm.ts", 1);
      await s.scene({ title: "Split right or down.", sub: "Drag the bar, or flip the split whenever you like." }, async () => {
        await palette("split editor down");
        await t.sleep(600);
        if (!(await t.page(() => app.explorer.isSplit()))) { await t.page(() => { app.explorer.splitDown(); return true; }); await t.sleep(600); }
        await s.drag('document.querySelector(".editor-sash")', 'document.querySelector(\'.editor-group[data-group="1"] .monaco-editor .overflow-guard\')', 500);
        await t.sleep(500);
        await palette("flip the split");
        await t.sleep(1100);
      });
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await t.sleep(500);

      await open("src/farm.ts", 1);
      await s.scene({ title: "Breadcrumbs that take you places.", sub: "A folder lists its files, the file lists its symbols." }, async () => {
        await s.click('[...document.querySelectorAll(".editor-group.is-focused .crumb.is-folder")].find((b) => b.textContent === "src")');
        await until(t, () => document.getElementById("command-palette-modal")?.style.display === "flex", null, 3000);
        await t.sleep(800);
        await s.click('[...document.querySelectorAll("#command-palette-list .quick-item")].find((n) => /prices\\.js/.test(n.textContent))');
        await t.sleep(800);
        await s.click('document.querySelector(".editor-group.is-focused .crumb.is-file")');
        await until(t, () => document.getElementById("command-palette-modal")?.style.display === "flex", null, 3000);
        await t.sleep(700);
        await s.click('document.querySelectorAll("#command-palette-list .quick-item")[1]');
        await t.sleep(800);
      });

      await open("src/farm.ts", 1);
      await s.scene({ title: "Marks in the minimap, and a magnifier.", sub: "// MARK: headers show up, and the code under the mouse is easy to read." }, async () => {
        const b = await s.boxOf('document.querySelector(".editor-group.is-focused .minimap")');
        await s.glide(Math.round(b.x * b.dpr), Math.round((b.y - b.h / 2 + 30) * b.dpr), 300);
        await t.sleep(500);
        for (let k = 1; k <= 6; k++) { await s.glide(Math.round(b.x * b.dpr), Math.round((b.y - b.h / 2 + 30 + k * 45) * b.dpr), 160); await t.sleep(120); }
        await t.sleep(600);
        await park();
      });

      await t.page(async (p) => { await app.openFile(p); const m = editor.getModel(); m.applyEdits([{ range: new monaco.Range(13, 1, 13, 1), text: "  // basket fits a dozen\n" }]); m.applyEdits([{ range: new monaco.Range(2, 1, 2, m.getLineMaxColumn(2)), text: "  return items.reduce((sum, item) => sum + item.price * item.qty, 0) * 1.0;" }]); await app.saveFile(); return true; }, P("src/cart.js"));
      await t.sleep(900);
      await s.scene({ title: "Git, right in the gutter.", sub: "See the old lines, and who changed the line you are on." }, async () => {
        await shown('document.querySelector(".editor-group.is-focused .cooper-gutter")', 5000);
        await s.click('document.querySelector(".editor-group.is-focused .cooper-gutter")');
        await shown('document.querySelector(".cooper-peek")', 3000);
        await t.sleep(1300);
        await s.key("Escape");
        await at("export function addItem", 60);
        await t.sleep(1100);
      });

      await s.scene({ title: "Compare before you save.", sub: "Side by side or inline.", keys: [["Ctrl", "Shift", "D"]] }, async () => {
        await at("const found", 40);
        await s.key("End");
        await s.type(" // first match", 40);
        await s.key("ctrl+shift+d");
        await shown('document.querySelector(".monaco-diff-editor")', 5000);
        await t.sleep(1100);
        await s.click('document.querySelector(".diff-mode")');
        await t.sleep(1200);
        await s.click('document.querySelector(".diff-mode")');
        await t.sleep(500);
        await s.key("Escape");
        await s.key("ctrl+z");
        await t.sleep(300);
      });
      await t.page(async () => { await app.saveFile(); return true; });

      await open("data/stock.json", 1);
      await t.page(() => { app.updateConfig("formatOnSave", true); return true; });
      await s.scene({ title: "Format on save.", sub: "Also on paste, and imports and fixes when a language server can.", keys: [["Ctrl", "S"]] }, async () => {
        await s.click(area, { dx: -200, dy: -200 });
        await s.key("ctrl+End");
        await t.sleep(400);
        await s.key("ctrl+s");
        await t.sleep(1400);
      });
      await t.page(() => { app.updateConfig("formatOnSave", false); return true; });

      await s.scene({ title: "Every TODO in one list.", sub: "TODO, FIXME, HACK and BUG notes of the whole project." }, async () => {
        await t.page(() => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
        await t.sleep(400);
        await s.click('document.querySelector("#bottom-panel [data-view=todo]")');
        await shown('document.querySelector("#todo-content .todo-row")', 5000);
        await t.sleep(700);
        await s.click('[...document.querySelectorAll("#todo-content .todo-row")].find((r) => /prices change/.test(r.textContent))', { dx: -60 });
        await t.sleep(1100);
      });
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });

      await open("docs/guide.md", 1);
      await s.scene({ title: "Markdown, live.", sub: "The preview scrolls along with your text." }, async () => {
        await s.click('document.getElementById("btn-preview")');
        await until(t, () => document.getElementById("live-preview-frame")?.style.display !== "none", null, 4000);
        await t.sleep(800);
        await s.click(area, { dx: -200, dy: -150 });
        for (let i = 0; i < 3; i++) { await s.key("Next"); await t.sleep(500); }
        await t.sleep(600);
      });

      await s.scene({ title: "Paste a picture into Markdown.", sub: "It is saved next to the file, and the link is written for you.", keys: [["Ctrl", "V"]] }, async () => {
        const helper = spawn("python3", [path.join(here, "..", "clipimage.py"), P("assets/logo.png")], { env: { ...process.env, DISPLAY: s.env.DISPLAY, XAUTHORITY: s.env.XAUTHORITY, GDK_BACKEND: "x11" }, stdio: ["ignore", "pipe", "ignore"] });
        try {
          await new Promise((r) => { helper.stdout.on("data", (b) => { if (/ready/.test(String(b))) r(); }); setTimeout(r, 5000); });
          await s.key("ctrl+Home");
          await s.key("Down", "Down");
          await s.key("End");
          await s.key("Return");
          await t.sleep(300);
          await s.key("ctrl+v");
          await until(t, () => /!\[image\]\(image-/.test(editor.getModel().getValue()), null, 5000);
          await t.sleep(1600);
        } finally {
          helper.kill();
        }
      });
      await t.page(() => { if (document.getElementById("live-preview-frame")?.style.display !== "none") ui.toggleLivePreview(); return true; });

      await open("public/index.html", 4);
      await s.scene({ title: "HTML preview as you type." }, async () => {
        await s.click('document.getElementById("btn-preview")');
        await t.sleep(800);
        await caret(4, 15);
        await s.type(" · fresh eggs daily", 45);
        await t.sleep(1300);
      });
      await t.page(() => { if (document.getElementById("live-preview-frame")?.style.display !== "none") ui.toggleLivePreview(); return true; });

      await open("farm.ipynb");
      await s.scene({ title: "Jupyter notebooks.", sub: "Cells run in a real Python kernel." }, async () => {
        await shown('document.querySelector(".nb-top")', 8000);
        await t.sleep(500);
        await s.click('[...document.querySelectorAll(".nb-top button")].find((b) => b.textContent === "Run all")');
        await until(t, () => document.querySelectorAll(".nb-outputs > *").length >= 2, null, 30000);
        await t.sleep(1500);
      });

      await open("api.http", 1);
      await s.scene({ title: "Send HTTP requests from a file.", sub: "The answer shows right under the request." }, async () => {
        await shown('[...document.querySelectorAll(".editor-group.is-focused .codelens-decoration a")].find((a) => /Send request/.test(a.textContent))', 5000);
        await s.click('[...document.querySelectorAll(".editor-group.is-focused .codelens-decoration a")].find((a) => /Send request/.test(a.textContent))');
        await shown('document.querySelector(".rest-response .rest-body")', 6000);
        await t.sleep(1600);
      });

      await s.scene({ title: "A viewer for every file.", sub: "Images, fonts, PDF, audio and video." }, async () => {
        await open("assets/logo.png");
        await t.sleep(1000);
        await s.click('document.querySelector(".editor-group.is-focused .viewer-image") || document.querySelector(".viewer-image")');
        await t.sleep(900);
        await open("assets/Inter.woff2");
        await t.sleep(1400);
      });

      await open("src/farm.ts", 14);
      await s.scene({ title: "Everything on a right-click." }, async () => {
        await s.click(lineOf("return list.reduce"), { button: 3, dx: 40 });
        await shown('document.querySelector(".context-menu.editor-menu")', 2500);
        const items = await t.page(() => [...document.querySelectorAll(".context-menu.editor-menu .menu-item")].filter((n) => n.getBoundingClientRect().height > 0).length);
        for (let i = 0; i < Math.min(12, items); i++) await s.point('[...document.querySelectorAll(".context-menu.editor-menu .menu-item")].filter((n) => n.getBoundingClientRect().height > 0)[' + i + "]", { ms: 70 });
        await t.sleep(500);
        await s.key("Escape");
      });

      await s.scene({ title: "Zen mode.", sub: "Just you and your code.", keys: [["Ctrl", "Alt", "Z"]] }, async () => {
        await s.click(area, { dx: -100 });
        await s.key("ctrl+alt+z");
        await t.sleep(1800);
        await s.key("Escape");
        await t.sleep(700);
      });

      await s.scene({ title: "Bigger or smaller, in a key.", keys: [["Ctrl", "+"], ["Ctrl", "−"]] }, async () => {
        for (let i = 0; i < 3; i++) { await s.key("ctrl+equal"); await t.sleep(300); }
        await t.sleep(600);
        await s.key("ctrl+0");
        await t.sleep(700);
      });

      await t.sleep(300);
      await rec.stop();
      server.close();
      s.saveShots(path.join(OUT, "editor-shots.json"), { title: { head: "Editor", sub: "The editor of VS Code, and a lot more." } });
      console.log("PROMO shots saved");
    },
  },
];
