import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(80);
  }
  return null;
}

export function extras(dir) {
  const w = (rel, text) => {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  w(".gitignore", "dist/\n.cache/\nnode_modules/\n");
  w("package-lock.json", JSON.stringify({ name: "hen-shop", version: "1.2.0", lockfileVersion: 3, requires: true, packages: { "": { name: "hen-shop", version: "1.2.0" } } }, null, 2) + "\n");
  w("src/utils.ts", "export const euro = (n: number): string => n.toFixed(2) + \" EUR\";\n");
  w("src/utils.js", "export const euro = (n) => n.toFixed(2) + \" EUR\";\n");
  w("src/utils.d.ts", "export declare const euro: (n: number) => string;\n");
  w("src/utils.js.map", "{\"version\":3,\"file\":\"utils.js\",\"sources\":[\"utils.ts\"],\"mappings\":\"AAAA\"}\n");
  w("src/lib/format/money.js", "export const money = (n) => new Intl.NumberFormat(\"en\", { style: \"currency\", currency: \"EUR\" }).format(n);\n");
  w("src/store.js", [
    "const listeners = new Set();",
    "let state = { items: [], coupon: null, open: false };",
    "",
    "export function getState() {",
    "  return state;",
    "}",
    "",
    "export function setState(next) {",
    "  state = { ...state, ...next };",
    "  for (const fn of listeners) fn(state);",
    "}",
    "",
    "export function subscribe(fn) {",
    "  listeners.add(fn);",
    "  return () => listeners.delete(fn);",
    "}",
    "",
    "export function addToBasket(item) {",
    "  setState({ items: [...state.items, item] });",
    "}",
    "",
    "export function applyCoupon(code) {",
    "  setState({ coupon: code });",
    "}",
    "",
    "export function openBasket() {",
    "  setState({ open: true });",
    "}",
    "",
    "export function closeBasket() {",
    "  setState({ open: false });",
    "}",
    "",
    "export const basketSize = () => state.items.length;",
    "",
  ].join("\n"));
  w("docs/guide.md", "# Hen Shop guide\n\n## Getting started\n\nInstall the packages and start the shop.\n\n## Run the shop\n\n```\nnpm run dev\n```\n\n## Add a product\n\nProducts live in `src/components`.\n\n## Deploy\n\nPush to main and the shop goes live.\n\n## FAQ\n\n### Where are the eggs?\n\nIn the basket.\n");
  const theme = (bg, fg, extra) => ({
    "colors.css": ":root {\n  --bg: " + bg + ";\n  --fg: " + fg + ";\n  --accent: #f5a524;\n}\n",
    "buttons.css": ".button {\n  border-radius: 8px;\n  padding: 8px 14px;\n}\n",
    "cards.css": ".card {\n  border-radius: 12px;\n  box-shadow: 0 2px 8px rgba(0, 0, 0, " + (extra ? "0.4" : "0.1") + ");\n}\n",
    ...(extra ? { "glow.css": ".glow {\n  filter: drop-shadow(0 0 12px var(--accent));\n}\n" } : { "print.css": "@media print {\n  .nav { display: none; }\n}\n" }),
  });
  for (const [f, text] of Object.entries(theme("#fffaf0", "#1d1d1f", false))) w("themes/light/" + f, text);
  for (const [f, text] of Object.entries(theme("#121214", "#f4f4f6", true))) w("themes/dark/" + f, text);
  for (let i = 1; i <= 1400; i++) {
    const n = String(i).padStart(4, "0");
    w("assets/icons/icon-" + n + ".svg", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="' + (4 + (i % 8)) + '"/></svg>\n');
  }
  w("dist/app.js", "console.log(\"hen shop\");\n".repeat(4000));
  w("dist/app.css", "body{margin:0}\n".repeat(3000));
  w(".cache/build.json", JSON.stringify({ hash: "4f2a9c", files: 80 }) + "\n");

  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (date, ...a) => execFileSync("git", a, { cwd: dir, env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: "ignore" });
  git("2026-11-21T09:00:00", "add", ".");
  git("2026-11-21T09:00:00", "commit", "-q", "-m", "Add themes, icons and the store");
  const cart = path.join(dir, "src/cart.js");
  const base = fs.readFileSync(cart, "utf8");
  fs.writeFileSync(cart, base.replace("return cart;\n}", "return cart.slice();\n}"));
  git("2026-11-22T14:30:00", "commit", "-q", "-am", "Return a copy of the cart");
  fs.writeFileSync(cart, base.replace("export function total(items) {", "export function total(items = []) {"));
  git("2026-11-24T11:10:00", "commit", "-q", "-am", "Let total work on an empty basket");
  fs.writeFileSync(cart, base);
  git("2026-11-26T16:45:00", "commit", "-q", "-am", "Keep the cart simple");
}

export default [
  {
    name: "files promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const dir = makeProject(path.dirname(t.dir("promo-base", {})), { rich: true });
      extras(dir);
      const P = (rel) => dir + "/" + rel;
      const row = (rel) => 'document.querySelector(\'#file-tree .file-item[data-path="' + P(rel) + '"]\')';
      const menuItem = (op) => 'document.querySelector("#context-menu [data-op=' + op + ']")';
      const area = (x, y, w, h) => "({ x: " + x + ", y: " + y + ", w: " + w + ", h: " + h + " })";
      const tree = 'document.getElementById("file-tree")';
      const panel = 'document.getElementById("left-panel")';
      const app = 'document.querySelector(".app-shell") || document.body';
      const pick = async (op) => {
        await t.page(() => { window.__menuKey = ""; return true; });
        await until(t, () => { const r = document.getElementById("context-menu")?.getBoundingClientRect(); if (!r || !r.height) return false; const k = [r.top, r.left, r.height].map(Math.round).join(","); const same = window.__menuKey === k; window.__menuKey = k; return same; }, null, 2500);
        await s.click(menuItem(op));
      };
      const editing = async () => { await until(t, () => { const a = document.activeElement; return !!a && a.tagName === "INPUT" && !!a.closest("#file-tree"); }, null, 3000); await t.sleep(120); };
      const has = (rel) => until(t, (p) => !!document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), P(rel), 3500);
      const gone = (rel) => until(t, (p) => !document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), P(rel), 5000);

      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("treeFilter", false);
        const right = document.getElementById("right-panel");
        if (right.classList.contains("open")) right.classList.remove("open");
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open")) ui.togglePanel("explorer");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        await app.explorer.collapseAll?.();
        app.explorer.expand?.(dir + "/src");
        app.explorer.expand?.(dir + "/docs");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/cart.js");
        const model = monaco.editor.getModel(monaco.Uri.file(dir + "/src/cart.js"));
        model.setValue(model.getValue().replace("return cart.filter((i) => i.id !== id);", "return cart.filter((item) => item.id !== id);"));
        await app.saveFile();
        await app.fsx.writeText(dir + "/docs/ideas.md", "# Ideas\n\n- Free delivery on Sundays\n");
        await window.app.refreshExplorer();
        await __t.sleep(900);
        return true;
      }, dir);
      const s = await stage(t);
      await t.page(() => { document.getElementById("left-panel").style.setProperty("--left-panel-w", "300px"); window.app.scheduleLayout?.(); return true; });
      await t.sleep(700);
      const park = () => s.glide(2500, 1250, 160);
      const settle = () => until(t, () => { const k = [...document.querySelectorAll("#file-tree .file-item")].slice(0, 80).map((n) => n.dataset.path + ":" + Math.round(n.getBoundingClientRect().top)).join("|"); const same = window.__treeKey === k; window.__treeKey = k; return same; }, null, 3000);
      const marked = (rel, cls) => until(t, ({ p, cls }) => { const n = document.querySelector('#file-tree .file-item[data-path="' + p + '"]'); return !!n && cls.some((c) => n.classList.contains(c)); }, { p: P(rel), cls }, 1200);
      const hit = async (rel, opts = {}) => {
        const o = { dx: 30, ...opts };
        for (let i = 0; i < 2; i++) {
          await settle();
          await s.click(row(rel), o);
          if (await marked(rel, o.button === 3 ? ["context"] : ["selected", "kb", "active"])) return;
          if (o.button === 3) { await s.key("Escape"); await t.sleep(150); }
        }
      };
      const hitWith = async (fn, rel) => {
        for (let i = 0; i < 2; i++) {
          await settle();
          await fn(row(rel), { dx: 30 });
          if (await marked(rel, ["selected"])) return;
        }
      };
      const prep = async (fn, arg) => { await t.page(fn, arg); await t.sleep(200); await settle(); };
      const expandOnly = (dirs) => prep(async ({ dirs }) => {
        await app.explorer.collapseAll?.();
        for (const d of dirs) app.explorer.expand?.(d);
        await window.app.refreshExplorer();
        document.getElementById("file-tree").scrollTop = 0;
        return true;
      }, { dirs: dirs.map(P) });

      const rec = s.record(path.join(OUT, "files-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(700, 900, 10);

      await s.scene({ title: "Your project at a glance.", sub: "Branch, git changes and quick commands in one panel." }, async () => {
        await s.point(row("docs/ideas.md"), { dx: 20, ms: 260 });
        await s.point(row("src/cart.js"), { dx: 20, ms: 260 });
        await t.sleep(200);
        await s.click('document.getElementById("btn-start-pick")');
        await until(t, () => (document.getElementById("start-menu")?.getBoundingClientRect().height || 0) > 0, null, 2500);
        await t.sleep(250);
        await s.point('document.querySelectorAll("#start-menu .menu-item")[1]', { ms: 180 });
        await t.sleep(900);
      });
      await s.key("Escape");

      await s.scene({ title: "New file. New folders.", sub: "Type a path and every folder on the way is made for you." }, async () => {
        await hit("src", { button: 3, dx: 20 });
        await pick("createFile");
        await editing();
        await s.key("ctrl+a");
        await s.type("checkout/summary.js", 45);
        await t.sleep(200);
        await s.key("Return");
        await until(t, (p) => app.explorer.active() === p, P("src/checkout/summary.js"), 5000);
        await t.sleep(300);
        await park();
        await s.type("export const summary = (cart) => cart.length + \" items\";", 18);
        await s.key("ctrl+s");
        await t.sleep(600);
      });

      await s.scene({ title: "Rename in place.", sub: "Open tabs follow the new name.", keys: [["F2"]] }, async () => {
        await hit("src/checkout/summary.js");
        await s.key("F2");
        await editing();
        await s.key("ctrl+a");
        await s.type("receipt.js", 45);
        await s.key("Return");
        await until(t, (p) => app.explorer.active() === p, P("src/checkout/receipt.js"), 5000);
        await park();
        await t.sleep(800);
      });

      await s.scene({ title: "Drag and drop to move." }, async () => {
        await settle();
        await s.drag(row("docs/ideas.md"), row("src/checkout"), 420, { dx: 20 });
        await has("src/checkout/ideas.md");
        await park();
        await t.sleep(700);
      });

      await expandOnly(["src", "src/checkout", "src/components"]);
      await s.scene({ title: "Move a whole selection.", sub: "Shift-click a range, then drag it anywhere.", keys: [["Shift"]] }, async () => {
        await hit("src/components/badge.js");
        await hitWith(s.shiftClick, "src/components/card.js");
        await t.sleep(250);
        await settle();
        await s.drag(row("src/components/button.js"), row("src/checkout"), 450, { dx: 30 });
        await gone("src/components/badge.js");
        await park();
        await t.sleep(800);
      });

      await expandOnly(["src", "public"]);
      await s.scene({ title: "Copy, paste, duplicate.", sub: "Files copied in your file manager paste here too.", keys: [["Ctrl", "C"], ["Ctrl", "V"]] }, async () => {
        await hit("src/prices.js");
        await s.key("ctrl+c");
        await t.sleep(200);
        await hit("public");
        await s.key("ctrl+v");
        await has("public/prices.js");
        await t.sleep(400);
        await hit("src/app.js", { button: 3 });
        await pick("duplicateFile");
        await until(t, (d) => !![...document.querySelectorAll("#file-tree .file-item")].find((r) => (r.dataset.path || "").startsWith(d + "/src/app") && r.dataset.path !== d + "/src/app.js"), dir, 5000);
        await park();
        await t.sleep(800);
      });

      await s.scene({ title: "Copy the path.", sub: "Full or relative, ready to paste anywhere." }, async () => {
        await hit("src/cart.js", { button: 3 });
        await pick("copyRelativePath");
        await t.sleep(1100);
      });

      await s.scene({ title: "Delete, and take it back.", sub: "Files go to the trash, and Ctrl+Z brings them back.", keys: [["Del"], ["Ctrl", "Z"]] }, async () => {
        await hit("public/prices.js");
        await s.key("Delete");
        await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 4000);
        await t.sleep(400);
        await s.click('document.getElementById("custom-confirm-ok")');
        await gone("public/prices.js");
        await park();
        await t.sleep(400);
        await t.page(() => { document.getElementById("file-tree").focus(); return true; });
        await s.key("ctrl+z");
        await has("public/prices.js");
        await t.sleep(1000);
      });

      await expandOnly(["src", "src/checkout", "src/components", "public"]);
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await s.scene({ title: "Undo every file operation.", sub: "Moves, copies and renames, one step at a time.", keys: [["Ctrl", "Z"], ["Ctrl", "Y"]] }, async () => {
        for (let i = 0; i < 3; i++) { await s.key("ctrl+z"); await t.sleep(700); }
        await s.key("ctrl+y");
        await t.sleep(1000);
      });

      await expandOnly(["src", "src/components"]);
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await s.scene({ title: "Find any file by typing.", sub: "Turn on Filter and everything else steps aside." }, async () => {
        await s.type("car", 140);
        await t.sleep(700);
        await s.click('document.querySelector(".tree-find-filter")');
        await t.sleep(1200);
      });
      await s.key("Escape");

      await expandOnly(["src", "src/components"]);
      await s.scene({ title: "Folders stay pinned as you scroll." }, async () => {
        await s.point(tree, { dy: 40 });
        for (let i = 0; i < 6; i++) { s.x("click", 5); await t.sleep(110); }
        await t.sleep(900);
        await s.click('document.querySelector(".tree-sticky .tree-sticky-row:last-child")');
        await t.sleep(900);
      });

      await s.scene({ title: "Collapse everything at once." }, async () => {
        await s.click('document.getElementById("btn-tree-collapse")');
        await t.sleep(1000);
      });

      await expandOnly([]);
      await s.scene({ title: "The tree follows your file.", sub: "Open anything, and it is revealed in the tree.", keys: [["Ctrl", "P"]] }, async () => {
        await s.key("ctrl+p");
        await t.sleep(300);
        await s.type("modal", 70);
        await t.sleep(350);
        await s.key("Return");
        await until(t, (p) => app.explorer.active() === p, P("src/components/modal.js"), 5000);
        await t.sleep(1100);
      });

      await expandOnly(["src", "src/components"]);
      await hit("src/components/footer.js");
      await park();
      await s.scene({ title: "Made for the keyboard.", sub: "Arrows, Home, End and Page keys move through the tree.", keys: [["↑"], ["↓"], ["Home"], ["End"]] }, async () => {
        for (let i = 0; i < 5; i++) { await s.key("Down"); await t.sleep(80); }
        await s.key("Next");
        await t.sleep(300);
        await s.key("End");
        await t.sleep(400);
        await s.key("Home");
        await t.sleep(600);
      });

      await expandOnly(["src"]);
      await s.scene({ title: "Grouped the smart way.", sub: "Folder chains share a row, and generated files nest under their source." }, async () => {
        await settle();
        await s.click('document.querySelector(\'#file-tree .file-item[data-path="' + P("src/utils.ts") + '"] .nest-toggle\')');
        await t.sleep(600);
        await s.click('document.querySelector(\'#file-tree .file-item[data-path="' + P("package.json") + '"] .nest-toggle\')');
        await park();
        await t.sleep(900);
      });

      await expandOnly([]);
      await s.scene({ title: "Big folders stay fast.", sub: "A thousand files open at once. The rest load when you ask." }, async () => {
        await s.click('document.querySelector(\'#file-tree .file-item[data-path^="' + P("assets") + '"]\')', { dx: 30 });
        await until(t, () => document.querySelectorAll("#file-tree .file-item").length > 100, null, 5000);
        await s.point(tree, { dy: 60 });
        for (let i = 0; i < 14; i++) { s.x("click", 5); await t.sleep(45); }
        await t.sleep(400);
      });
      await prep(() => { document.querySelector("#file-tree .file-item.is-more")?.scrollIntoView({ block: "center" }); return true; });
      await s.scene({ cont: true, title: "Big folders stay fast.", sub: "A thousand files open at once. The rest load when you ask." }, async () => {
        await s.click('document.querySelector("#file-tree .file-item.is-more")', { dx: 30 });
        await t.sleep(1000);
      });

      await expandOnly(["src"]);
      await s.scene({ title: "Everything on a right-click.", speed: 1.4 }, async () => {
        await hit("src/cart.js", { button: 3 });
        await until(t, () => (document.getElementById("context-menu")?.getBoundingClientRect().height || 0) > 0, null, 2000);
        const items = await t.page(() => [...document.querySelectorAll("#context-menu [data-op]")].filter((n) => n.offsetParent).map((n) => n.dataset.op));
        for (const op of items.slice(0, 12)) await s.point(menuItem(op), { ms: 70 });
        await t.sleep(400);
      });
      await s.key("Escape");

      await s.scene({ title: "Open to the side.", sub: "Two files side by side, straight from the tree." }, async () => {
        await hit("src/prices.js", { button: 3 });
        await pick("openSide");
        await park();
        await t.sleep(1200);
      });
      await prep(async (p) => { app.explorer.joinGroups?.(); await __t.closeAll(); await app.openFile(p); return true; }, P("src/cart.js"));

      await expandOnly(["src"]);
      await s.scene({ title: "Search inside a folder.", sub: "Results only from the folder you picked." }, async () => {
        await hit("src/components", { button: 3 });
        await pick("searchInFolder");
        await t.sleep(300);
        await s.type("props", 70);
        await t.sleep(1400);
      });
      await prep(() => { if (document.getElementById("global-search-bar")?.style.display !== "none") window.ui.toggleGlobalSearch?.(); return true; });

      await expandOnly(["src"]);
      await s.scene({ title: "Compare two files." }, async () => {
        await hit("src/cart.js");
        await hitWith(s.ctrlClick, "src/prices.js");
        await hit("src/prices.js", { button: 3 });
        await pick("compareSelected");
        await until(t, () => !!document.querySelector(".monaco-diff-editor"), null, 5000);
        await park();
        await t.sleep(1400);
      });
      await prep(async () => { ui.closeDiff?.(); await __t.sleep(200); return true; });

      await expandOnly(["themes"]);
      await s.scene({ title: "Compare two folders.", sub: "See what was added, removed or changed." }, async () => {
        await hit("themes/dark");
        await hitWith(s.ctrlClick, "themes/light");
        await hit("themes/light", { button: 3 });
        await pick("compareSelected");
        await until(t, () => !!document.querySelector(".fc-view"), null, 5000);
        await park();
        await t.sleep(1700);
      });
      await prep(() => { app.folderCompare?.close?.(); return true; });

      await expandOnly(["src"]);
      await settle();
      await s.scene({ title: "The history of any file.", sub: "Pick a commit and compare it with your version." }, async () => {
        await hit("src/cart.js", { button: 3 });
        await pick("fileHistory");
        await until(t, () => document.getElementById("command-palette-modal")?.style.display === "flex", null, 4000);
        await t.sleep(450);
        await s.point('document.querySelectorAll("#command-palette-list .quick-item")[0]', { ms: 180 });
        await s.click('document.querySelectorAll("#command-palette-list .quick-item")[1]');
        await until(t, () => !!document.querySelector(".monaco-diff-editor"), null, 5000);
        await park();
        await t.sleep(1400);
      });
      await prep(async (p) => { ui.closeDiff?.(); await __t.closeAll(); await app.openFile(p); return true; }, P("src/cart.js"));

      await s.scene({ title: "Clean build files.", sub: "dist, caches and other build output, gone in one go." }, async () => {
        await s.key("ctrl+shift+p");
        await t.sleep(300);
        await s.type("clean build", 45);
        await t.sleep(300);
        await s.key("Return");
        await until(t, () => !!document.getElementById("clean-modal"), null, 6000);
        await t.sleep(900);
        await s.click('document.querySelector("#clean-modal .modal-btn.danger")');
        await until(t, () => !document.getElementById("clean-modal"), null, 6000);
        await t.sleep(900);
      });

      await prep(async () => {
        const b = document.getElementById("bottom-panel");
        if (!b.classList.contains("open")) ui.toggleBottomPanel();
        await __t.sleep(800);
        return true;
      });
      await s.click('document.getElementById("term-input")', { dx: -200 });
      await s.type("npm run check", 10);
      await s.key("Return");
      await until(t, () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return !!c && !c.classList.contains("is-running"); }, null, 10000);
      await prep(() => { ui.toggleBottomPanel(); return true; });
      await expandOnly(["src"]);
      await s.scene({ title: "Problems show in the tree.", sub: "Files with errors and warnings are marked where you look." }, async () => {
        await s.point(row("src/prices.js"), { dx: 40, ms: 300 });
        await t.sleep(500);
        await hit("src/prices.js");
        await t.sleep(1200);
      });

      await prep(async (p) => { await app.openFile(p); return true; }, P("src/store.js"));
      await s.scene({ title: "An outline of every file.", sub: "Click a symbol to jump. It follows your cursor." }, async () => {
        await s.click('[...document.querySelectorAll("#outline .outline-row")].find((r) => /applyCoupon/.test(r.textContent))', { dx: 20 });
        await t.sleep(600);
        await s.click('[...document.querySelectorAll(".view-line")].find((l) => l.textContent.includes("subscribe(fn)"))', { dx: -40 });
        await park();
        await t.sleep(900);
      });

      await s.scene({ title: "Filter and sort symbols." }, async () => {
        await s.click('document.querySelectorAll("#outline .outline-head-act")[0]');
        await t.sleep(250);
        await s.type("basket", 70);
        await t.sleep(800);
        await s.key("ctrl+a");
        await s.key("BackSpace");
        await s.click('document.querySelectorAll("#outline .outline-head-act")[1]');
        await t.sleep(1000);
      });
      await prep(() => { try { localStorage.setItem("cooper.outline.sort", "position"); } catch (_) {} return true; });

      await prep(async (p) => { await app.openFile(p); return true; }, P("docs/guide.md"));
      await s.scene({ title: "Markdown gets one too.", sub: "Headings become the outline." }, async () => {
        await s.click('[...document.querySelectorAll("#outline .outline-row")].find((r) => /Deploy/.test(r.textContent))', { dx: 20 });
        await park();
        await t.sleep(1100);
      });

      await expandOnly(["src"]);
      await s.scene({ title: "Ask AI about any file.", sub: "The chat opens with the file already in the question." }, async () => {
        await hit("src/cart.js", { button: 3 });
        await pick("askAI");
        await t.sleep(1500);
      });
      await prep(() => { const r = document.getElementById("right-panel"); if (r.classList.contains("open")) r.classList.remove("open"); window.app.scheduleLayout?.(); return true; });

      await expandOnly(["src"]);
      await s.scene({ title: "A terminal in any folder." }, async () => {
        await hit("src/components", { button: 3 });
        await pick("openInTerminal");
        await until(t, () => !!document.querySelector("#term-section .term-card, .term-pane"), null, 6000);
        await t.sleep(800);
        await s.type("ls | head -5", 50);
        await s.key("Return");
        await t.sleep(1400);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "files-shots.json"), { title: { head: "Files", sub: "Every file operation, a keystroke away." } });
      console.log("PROMO shots saved");
    },
  },
];
