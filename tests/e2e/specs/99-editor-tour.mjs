import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { driver, pageHelpers } from "../realmouse.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

async function setup(t, dir, file, config = {}) {
  await t.page(pageHelpers);
  await t.page(async ({ dir, file, config }) => {
    const rp = document.getElementById("right-panel");
    if (rp?.classList.contains("open")) ui.togglePanel(rp.dataset.view || "settings");
    if (app.explorer.isSplit()) app.explorer.joinGroups();
    const pf = document.getElementById("live-preview-frame");
    if (pf && pf.style.display !== "none") ui.toggleLivePreview();
    await __t.openFolder(dir);
    await __t.closeAll();
    for (const [k, v] of Object.entries(config)) app.updateConfig(k, v);
    if (file) await app.openFile(dir + "/" + file);
    return true;
  }, { dir, file, config });
  await t.sleep(900);
}

const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
const disk = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");

export default [
  {
    name: "colours with a real mouse: swatches show before colour values in CSS and JS, a click opens the colour picker, and picking a colour rewrites the value",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("editor-colors", {
        "style.css": ".hen {\n  color: #ff0000;\n  background: rgb(0, 128, 255);\n}\n",
        "theme.js": "export const accent = \"#22aa66\";\nexport const shadow = \"rgba(0, 0, 0, 0.5)\";\n",
      });
      await setup(t, dir, "style.css", { colorDecorators: true });
      const swatches = () => t.page(() => document.querySelectorAll(".editor-group.is-focused .colorpicker-color-decoration").length);
      t.ok(await until(t, () => document.querySelectorAll(".editor-group.is-focused .colorpicker-color-decoration").length >= 2, 8000), "CSS colours get swatches");
      await d.left('document.querySelector(".editor-group.is-focused .colorpicker-color-decoration")');
      t.ok(await until(t, () => !!document.querySelector(".colorpicker-widget")?.offsetParent, 4000), "a click on a swatch opens the colour picker");
      await d.left('document.querySelector(".colorpicker-widget .saturation-wrap")');
      t.ok(await until(t, () => !editor.getModel().getValue().includes("#ff0000"), 4000), "picking a colour rewrites the value in the file");
      await d.key("Escape");
      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/theme.js");
      t.ok(await until(t, () => document.querySelectorAll(".editor-group.is-focused .colorpicker-color-decoration").length >= 2, 8000), "colours inside JavaScript strings get swatches too: " + (await swatches()));
      await t.page(() => { app.updateConfig("colorDecorators", false); return true; });
      t.ok(await until(t, () => document.querySelectorAll(".editor-group.is-focused .colorpicker-color-decoration").length === 0, 4000), "turning colour decorators off removes the swatches");
      await t.page(() => { app.updateConfig("colorDecorators", true); return true; });
    },
  },
  {
    name: "the minimap magnifier with a real mouse: hovering the minimap shows the lines under the mouse in a big box, it follows the mouse, and it hides when the mouse leaves",
    async run(t) {
      const d = driver(t);
      const body = Array.from({ length: 300 }, (_, i) => "const line" + i + " = " + i + "; // egg number " + i).join("\n") + "\n";
      const dir = t.dir("editor-magnify", { "long.js": body });
      await setup(t, dir, "long.js", { minimap: true, minimapZoom: true });
      const mini = 'document.querySelector(".editor-group.is-focused .minimap")';
      t.ok(await until(t, () => !!document.querySelector(".editor-group.is-focused .minimap")?.offsetParent, 4000), "the minimap is on");
      const box = await t.page(new Function("const n = " + mini + "; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height, dpr: devicePixelRatio || 1 };"));
      d.m.x("mousemove", Math.round(box.x * box.dpr), Math.round((box.top + 40) * box.dpr));
      await t.sleep(200);
      d.m.x("mousemove", Math.round(box.x * box.dpr), Math.round((box.top + 60) * box.dpr));
      t.ok(await until(t, () => { const z = document.querySelector(".minimap-zoom"); return !!z && getComputedStyle(z).display !== "none" && z.querySelectorAll(".minimap-zoom-line").length > 3; }, 4000), "the magnifier shows readable lines");
      const first = await t.page(() => document.querySelector(".minimap-zoom .minimap-zoom-line.is-current")?.textContent || "");
      t.ok(/line\d+/.test(first), "the line under the mouse is marked: " + first);
      d.m.x("mousemove", Math.round(box.x * box.dpr), Math.round((box.top + Math.min(box.h - 20, 220)) * box.dpr));
      t.ok(await until(t, (f) => (document.querySelector(".minimap-zoom .minimap-zoom-line.is-current")?.textContent || "") !== f, 4000, first), "it follows the mouse down the minimap");
      await d.hover(lines);
      t.ok(await until(t, () => { const z = document.querySelector(".minimap-zoom"); return !z || getComputedStyle(z).display === "none" || !z.offsetParent; }, 4000), "it hides when the mouse leaves the minimap");
    },
  },
  {
    name: "Markdown with a real keyboard: the live preview opens next to the editor from the command palette, shows headings, lists and code, follows typing, and closes again",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("editor-markdown", { "README.md": "# Hen Shop\n\nFresh eggs every morning.\n\n- brown\n- white\n\n```js\nconst eggs = 12;\n```\n" });
      await setup(t, dir, "README.md");
      await d.left(lines);
      await d.key("ctrl+shift+p");
      await t.sleep(300);
      await d.type("live preview");
      await t.sleep(400);
      await d.key("Return");
      const inside = () => t.page(() => { const f = document.getElementById("live-preview-frame"); if (!f || f.style.display === "none") return null; const doc = new DOMParser().parseFromString(f.getAttribute("srcdoc") || "", "text/html"); return doc ? { h1: doc.querySelector("h1")?.textContent || "", li: doc.querySelectorAll("li").length, code: doc.querySelector("pre, code")?.textContent || "", text: doc.body?.innerText || "" } : null; });
      t.ok(await until(t, () => { const f = document.getElementById("live-preview-frame"); return !!f && f.style.display !== "none" && /<h1/.test(f.getAttribute("srcdoc") || ""); }, 6000), "the preview opens");
      const first = await inside();
      t.eq(first?.h1, "Hen Shop", "the heading shows");
      t.eq(first?.li, 2, "the list shows");
      t.ok(/eggs = 12/.test(first?.code || ""), "the code block shows");
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("\n## Opening hours\n");
      t.ok(await until(t, () => /Opening hours/.test(document.getElementById("live-preview-frame")?.getAttribute("srcdoc") || ""), 6000), "the preview follows typing");
      await d.key("ctrl+shift+p");
      await t.sleep(300);
      await d.type("live preview");
      await t.sleep(400);
      await d.key("Return");
      t.ok(await until(t, () => document.getElementById("live-preview-frame")?.style.display === "none", 4000), "running it again closes the preview");
    },
  },
  {
    name: "saving with a real keyboard: trailing spaces are trimmed, a final newline is added, Format on save tidies the file, Format on paste tidies pasted code, and each one can be turned off",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("editor-save", { "notes.txt": "eggs", "data.json": "{\"eggs\":12,\"colours\":[\"brown\",\"white\"]}", "paste.json": "" });
      await setup(t, dir, "notes.txt", { trimTrailingWhitespace: true, insertFinalNewline: true, formatOnSave: false, formatOnPaste: true, autoSave: false });
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type(" and hens   ");
      await d.key("ctrl+s");
      await t.sleep(900);
      t.eq(disk(dir, "notes.txt"), "eggs and hens\n", "trailing spaces are trimmed and a final newline is added");
      await t.page(() => { app.updateConfig("trimTrailingWhitespace", false); app.updateConfig("insertFinalNewline", false); return true; });
      await d.key("ctrl+End");
      await d.type("then more   ");
      await d.key("ctrl+s");
      await t.sleep(900);
      t.eq(disk(dir, "notes.txt"), "eggs and hens\nthen more   ", "with both off the file is saved as typed");

      await t.page(async (p) => { app.updateConfig("formatOnSave", true); await app.openFile(p); return true; }, dir + "/data.json");
      await t.sleep(600);
      await d.left(lines);
      await d.key("ctrl+End");
      await d.key("ctrl+s");
      await t.sleep(1200);
      const json = disk(dir, "data.json");
      t.ok(json.split("\n").length >= 5 && /\n\s+"eggs": 12/.test(json), "Format on save tidies the JSON: " + JSON.stringify(json.slice(0, 60)));

      await t.page(async (p) => { await app.openFile(p); await navigator.clipboard.writeText("{\"hens\":3,\"names\":[\"Ada\",\"Bea\"]}"); return true; }, dir + "/paste.json");
      await t.sleep(600);
      await d.left(lines);
      await d.key("ctrl+v");
      t.ok(await until(t, () => editor.getModel().getLineCount() >= 4 && /\n\s+"hens": 3/.test(editor.getModel().getValue()), 4000), "Format on paste tidies pasted JSON: " + JSON.stringify(await t.page(() => ({ value: editor.getModel().getValue().slice(0, 120), file: app.explorer.active(), focus: document.activeElement?.className }))));
      await t.page(() => { app.updateConfig("formatOnPaste", false); editor.setValue(""); return true; });
      await d.left(lines);
      await d.key("ctrl+v");
      t.ok(await until(t, () => editor.getModel().getLineCount() === 1 && /"hens":3/.test(editor.getModel().getValue()), 4000), "with Format on paste off it is pasted as it was");
      await t.page(() => { app.updateConfig("formatOnSave", false); app.updateConfig("formatOnPaste", true); app.updateConfig("trimTrailingWhitespace", true); app.updateConfig("insertFinalNewline", true); return true; });
    },
  },
  {
    name: "Auto save with a real keyboard: the file is written a moment after you stop typing, the tab's unsaved dot goes away, and nothing is written while it is off",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("editor-autosave", { "todo.txt": "buy eggs\n" });
      await setup(t, dir, "todo.txt", { autoSave: true, autoSaveDelay: 500 });
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("feed the hens");
      await t.sleep(300);
      t.ok(await until(t, () => !app.explorer.isDirty(app.explorer.active()), 5000), "the unsaved mark goes away by itself");
      t.ok(/feed the hens/.test(disk(dir, "todo.txt")), "the file on disk has the new text");
      await t.page(() => { app.updateConfig("autoSave", false); return true; });
      await d.type(" today");
      await t.sleep(1500);
      t.ok(!/today/.test(disk(dir, "todo.txt")), "with Auto save off nothing is written until you save");
      await d.key("ctrl+s");
      await t.sleep(700);
      t.ok(/today/.test(disk(dir, "todo.txt")), "Ctrl+S still saves");
    },
  },
  {
    name: "Compare changes with a real keyboard: Ctrl+Shift+D shows unsaved edits next to the saved file, and pressing it again closes the compare view",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("editor-diff", { "prices.js": "export const VAT = 0.2;\nexport const free = 50;\n" });
      await setup(t, dir, "prices.js", { autoSave: false });
      await d.left(lines);
      await d.key("ctrl+Home");
      await d.key("End");
      await d.key("BackSpace", "BackSpace", "BackSpace", "BackSpace");
      await d.type("0.21;");
      await d.key("ctrl+shift+d");
      t.ok(await until(t, () => !!document.querySelector(".monaco-diff-editor")?.offsetParent, 5000), "the compare view opens");
      const sides = await t.page(() => { const eds = monaco.editor.getDiffEditors?.() || []; const de = eds[eds.length - 1]; const m = de?.getModel(); return m ? { left: m.original.getValue(), right: m.modified.getValue() } : null; });
      t.ok(sides && /0\.2;/.test(sides.left) && /0\.21;/.test(sides.right), "the saved file is on the left and your edit on the right");
      await d.key("ctrl+shift+d");
      t.ok(await until(t, () => !document.querySelector(".monaco-diff-editor")?.offsetParent, 4000), "pressing it again closes it");
      t.ok(await t.page(() => /0\.21;/.test(editor.getModel().getValue())), "the edit is still there");
    },
  },
  {
    name: "font files with a real mouse: a .woff2 opens as a font preview with the alphabet, digits and a sample sentence in that font, and its tab acts like any other",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("editor-font", { "readme.txt": "fonts\n" });
      fs.copyFileSync(path.join(repo, "src", "vendor", "fonts", "InterVariable.woff2"), path.join(dir, "Inter.woff2"));
      await setup(t, dir, null);
      await t.page(async (p) => { await window.app.refreshExplorer(); return true; });
      await t.sleep(500);
      await d.left('document.querySelector(\'#file-tree .file-item[data-path$="/Inter.woff2"]\')');
      t.ok(await until(t, () => !!document.querySelector(".viewer-font")?.offsetParent, 6000), "the font preview opens");
      const look = await t.page(() => { const g = document.querySelector(".viewer-font-glyphs"); const l = document.querySelector(".viewer-font-line"); return { glyphs: g?.textContent || "", line: l?.textContent || "", family: l ? getComputedStyle(l).fontFamily : "" }; });
      t.ok(/ABC/.test(look.glyphs) && /0123456789/.test(look.glyphs), "the alphabet and digits show");
      t.ok(/quick brown fox/.test(look.line), "a sample sentence shows");
      t.ok(!/^(system-ui|sans-serif)$/.test(look.family.trim()), "the sample uses the font itself: " + look.family);
      await d.key("ctrl+w");
      t.ok(await until(t, () => !document.querySelector(".viewer-font")?.offsetParent, 4000), "Ctrl+W closes it like any tab");
    },
  },
];
