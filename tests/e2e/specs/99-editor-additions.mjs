import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { driver, pageHelpers } from "../realmouse.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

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
    if (ui.diffOpen?.()) ui.closeDiff();
    await __t.openFolder(dir);
    await __t.closeAll();
    for (const [k, v] of Object.entries(config)) app.updateConfig(k, v);
    if (file) await app.openFile(dir + "/" + file);
    return true;
  }, { dir, file, config });
  await t.sleep(900);
}

const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
const area = 'document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")';
const lineOf = (n) => '[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.replace(/\\u00a0/g, " ").includes(' + JSON.stringify(n) + "))";
const palette = async (d, t, text) => {
  await d.key("ctrl+shift+p");
  await t.sleep(300);
  await d.type(text);
  await t.sleep(400);
  await d.key("Return");
  await t.sleep(500);
};

const LSP = String.raw`
let buf = Buffer.alloc(0);
const docs = new Map();
function send(m) { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\r\n\r\n"); process.stdout.write(b); }
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) return;
    const n = +/Content-Length: (\d+)/i.exec(buf.slice(0, i).toString())[1];
    if (buf.length < i + 4 + n) return;
    const m = JSON.parse(buf.slice(i + 4, i + 4 + n).toString());
    buf = buf.slice(i + 4 + n);
    on(m);
  }
});
const pos = (l, c) => ({ line: l, character: c });
function on(m) {
  if (m.method === "initialize") return send({ id: m.id, result: { capabilities: { textDocumentSync: 1, codeActionProvider: { codeActionKinds: ["source.organizeImports", "source.fixAll"] } } } });
  if (m.method === "textDocument/didOpen") { docs.set(m.params.textDocument.uri, m.params.textDocument.text); return; }
  if (m.method === "textDocument/didChange") { const c = m.params.contentChanges; docs.set(m.params.textDocument.uri, c[c.length - 1].text); return; }
  if (m.method === "textDocument/codeAction") {
    const u = m.params.textDocument.uri;
    const lines = (docs.get(u) || "").split("\n");
    const only = (m.params.context && m.params.context.only) || [];
    const out = [];
    if (only.includes("source.organizeImports")) {
      let k = 0;
      while (k < lines.length && /^use /.test(lines[k])) k++;
      const sorted = lines.slice(0, k).slice().sort();
      if (k > 1 && sorted.join("\n") !== lines.slice(0, k).join("\n")) out.push({ title: "Organize imports", kind: "source.organizeImports", edit: { changes: { [u]: [{ range: { start: pos(0, 0), end: pos(k - 1, lines[k - 1].length) }, newText: sorted.join("\n") }] } } });
    }
    if (only.includes("source.fixAll")) {
      const edits = [];
      lines.forEach((t, l) => { let x = -1; while ((x = t.indexOf("var ", x + 1)) >= 0) edits.push({ range: { start: pos(l, x), end: pos(l, x + 3) }, newText: "let" }); });
      if (edits.length) out.push({ title: "Fix all", kind: "source.fixAll", edit: { changes: { [u]: edits } } });
    }
    return send({ id: m.id, result: out });
  }
  if (m.method === "shutdown") return send({ id: m.id, result: null });
  if (m.method === "exit") process.exit(0);
  if (m.id !== undefined && m.method) send({ id: m.id, result: null });
}
`;

export default [
  {
    name: "inline blame with a real mouse: switching tabs back and forth leaves exactly one blame note at the end of the line",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("additions-blame", { "a.js": "const a = 1;\nconst b = 2;\n", "b.js": "const c = 3;\n" });
      const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
      const git = (...a) => execFileSync("git", a, { cwd: dir, env, stdio: "ignore" });
      git("init", "-q", "-b", "main");
      git("config", "user.name", "Ada");
      git("config", "user.email", "ada@hen.example");
      git("add", ".");
      git("commit", "-q", "-m", "First eggs");
      await setup(t, dir, "a.js", { gitBlame: true });
      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/b.js");
      await t.sleep(500);
      const notes = () => t.page(() => document.querySelectorAll(".editor-group.is-focused .view-lines .blame-ghost").length);
      const tab = (name) => '[...document.querySelectorAll("#tab-row .tab")].find((x) => (x.dataset.path || "").endsWith("/' + name + '"))';
      for (let i = 0; i < 3; i++) {
        await d.left(tab("a.js"));
        await d.left(lineOf("const a = 1"));
        await until(t, () => document.querySelectorAll(".editor-group.is-focused .view-lines .blame-ghost").length > 0, 4000);
        await d.left(tab("b.js"));
        await d.left(lineOf("const c = 3"));
        await until(t, () => document.querySelectorAll(".editor-group.is-focused .view-lines .blame-ghost").length > 0, 4000);
      }
      t.eq(await notes(), 1, "b.js shows one blame note");
      await d.left(tab("a.js"));
      await d.left(lineOf("const a = 1"));
      await until(t, () => document.querySelectorAll(".editor-group.is-focused .view-lines .blame-ghost").length > 0, 4000);
      await t.sleep(600);
      t.eq(await notes(), 1, "back in a.js there is still exactly one");
      t.ok(/Ada/.test(await t.page(() => document.querySelector(".editor-group.is-focused .view-lines .blame-ghost")?.textContent || "")), "and it names who wrote the line");
    },
  },
  {
    name: "on save with a real keyboard: Organize imports on save sorts the imports and Fix problems on save applies the language server's fixes, and nothing changes while both are off",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      const node = JSON.stringify(process.execPath);
      const ext = t.dir("additions-ext", {
        "cooper-extension.json": JSON.stringify({ name: "hen-tidy", version: "1.0.0", languages: [{ id: "hentidy", extensions: [".tidy"] }], languageServers: [{ languages: ["hentidy"], command: "${extensionPath}/bin/lsp" }] }),
        "lsp.js": LSP,
        "bin/lsp": `#!/bin/sh\nexec ${node} "$(dirname "$0")/../lsp.js"\n`,
      });
      fs.chmodSync(path.join(ext, "bin/lsp"), 0o755);
      const body = "use zebra\nuse apple\nuse mango\nvar eggs = 12\nvar hens = 3\n";
      const dir = t.dir("additions-save", { "farm.tidy": body, "barn.tidy": body });
      await t.page(pageHelpers);
      await t.page(async ({ ext, dir }) => {
        for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        await __t.openFolder(dir);
        await __t.closeAll();
        const c = ui.confirm;
        ui.confirm = async () => true;
        try { await app.extensions.add(ext); } finally { ui.confirm = c; }
        app.updateConfig("organizeImportsOnSave", false);
        app.updateConfig("fixAllOnSave", false);
        await app.openFile(dir + "/farm.tidy");
        await __t.until(() => app.lsp.handles(dir + "/farm.tidy"), 20000);
        return true;
      }, { ext, dir });
      await t.sleep(600);
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("var coop = 1");
      await d.key("ctrl+s");
      await t.sleep(1200);
      t.eq(fs.readFileSync(path.join(dir, "farm.tidy"), "utf8"), body + "var coop = 1\n", "with both off the file is saved as typed");

      await d.key("ctrl+comma");
      await t.sleep(700);
      await t.page(() => { document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click()); document.getElementById("cfg-organizeimports").scrollIntoView({ block: "center" }); return true; });
      await t.sleep(400);
      await d.left('document.getElementById("cfg-organizeimports").closest("label")');
      await d.left('document.getElementById("cfg-fixall").closest("label")');
      t.ok(await t.page(() => app.config.organizeImportsOnSave === true && app.config.fixAllOnSave === true), "both switches turn on in Settings");
      await t.page(() => { const rp = document.getElementById("right-panel"); if (rp?.classList.contains("open")) ui.togglePanel(rp.dataset.view || "settings"); return true; });
      await t.sleep(400);
      await t.page(async (p) => { await app.openFile(p); await __t.until(() => app.lsp.handles(p), 20000); return true; }, dir + "/barn.tidy");
      await t.sleep(500);
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("var coop = 1");
      await d.key("ctrl+s");
      const want = "use apple\nuse mango\nuse zebra\nlet eggs = 12\nlet hens = 3\nlet coop = 1\n";
      const end = Date.now() + 6000;
      let got = "";
      while (Date.now() < end) { got = fs.readFileSync(path.join(dir, "barn.tidy"), "utf8"); if (got === want) break; await t.sleep(200); }
      t.eq(got, want, "the imports are sorted and every var became let before the file was written");
      await t.page(async () => { app.updateConfig("organizeImportsOnSave", false); app.updateConfig("fixAllOnSave", false); for (const x of app.extensions.list()) await app.extensions.drop(x.id); return true; });
    },
  },
  {
    name: "compare with a real mouse: the compare view has an Inline button that puts the changes in one column, Side by side brings two columns back, and the choice is remembered",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("additions-diff", { "prices.js": "export const VAT = 0.2;\nexport const free = 50;\nexport const fee = 4;\n" });
      await setup(t, dir, "prices.js", { diffInline: false });
      await d.left(lines);
      await d.key("ctrl+Home");
      await d.key("End");
      await d.key("BackSpace", "BackSpace", "BackSpace", "BackSpace");
      await d.type("0.21;");
      await d.key("ctrl+shift+d");
      t.ok(await until(t, () => !!document.querySelector(".monaco-diff-editor")?.offsetParent, 5000), "the compare view opens");
      const columns = () => t.page(() => { const eds = monaco.editor.getDiffEditors(); const de = eds[eds.length - 1]; const o = de.getOriginalEditor().getDomNode(); return o && o.offsetWidth > 40 ? 2 : 1; });
      t.eq(await columns(), 2, "it starts side by side");
      t.eq(await t.page(() => document.querySelector(".diff-mode")?.textContent), "Inline", "the button offers the inline view");
      await d.left('document.querySelector(".diff-mode")');
      t.ok(await until(t, () => { const eds = monaco.editor.getDiffEditors(); const de = eds[eds.length - 1]; return (de.getOriginalEditor().getDomNode()?.offsetWidth || 0) <= 40; }, 4000), "a click puts the changes in one column");
      t.eq(await t.page(() => document.querySelector(".diff-mode")?.textContent), "Side by side", "and the button offers the way back");
      t.ok(await t.page(() => app.config.diffInline === true), "the choice is saved");
      await d.key("Escape");
      await t.sleep(400);
      await d.key("ctrl+shift+d");
      await until(t, () => !!document.querySelector(".monaco-diff-editor")?.offsetParent, 5000);
      t.eq(await columns(), 1, "the next compare opens inline too");
      await d.left('document.querySelector(".diff-mode")');
      t.ok(await until(t, () => { const eds = monaco.editor.getDiffEditors(); const de = eds[eds.length - 1]; return (de.getOriginalEditor().getDomNode()?.offsetWidth || 0) > 40; }, 4000), "Side by side brings the two columns back");
      await d.key("Escape");
      await t.page(() => { app.updateConfig("diffInline", false); return true; });
    },
  },
  {
    name: "find in selection with a real keyboard and mouse: with several lines selected Ctrl+F searches only inside them, the button and Alt+L turn it off and on, and replace all stays inside",
    async run(t) {
      const d = driver(t);
      const body = Array.from({ length: 10 }, (_, i) => "egg " + (i + 1) + " is an egg").join("\n") + "\n";
      const dir = t.dir("additions-find", { "eggs.txt": body });
      await setup(t, dir, "eggs.txt");
      await d.left(lineOf("egg 3 is"));
      await d.key("Home");
      await d.key("shift+Down", "shift+Down", "shift+Down");
      await d.key("ctrl+f");
      await t.sleep(300);
      await d.type("egg");
      const count = () => t.page(() => document.getElementById("find-count")?.textContent || "");
      t.ok(await until(t, () => /\/6$/.test(document.getElementById("find-count")?.textContent || ""), 3000), "only the six matches in the three selected lines count: " + (await count()));
      t.ok(await t.page(() => document.getElementById("find-sel")?.classList.contains("is-on")), "the in-selection button is on");
      await d.left('document.getElementById("find-sel")');
      t.ok(await until(t, () => /\/20$/.test(document.getElementById("find-count")?.textContent || ""), 3000), "off, the whole file counts: " + (await count()));
      await d.left(lineOf("egg 3 is"));
      await d.key("Home");
      await d.key("shift+Down", "shift+Down");
      await d.left('document.getElementById("find-input")');
      await d.key("alt+l");
      t.ok(await until(t, () => /\/4$/.test(document.getElementById("find-count")?.textContent || ""), 3000), "Alt+L turns it on for the new selection: " + (await count()));
      await d.key("ctrl+h");
      await t.sleep(300);
      await d.type("hen");
      await d.key("ctrl+Return");
      t.ok(await until(t, () => (editor.getModel().getValue().match(/hen/g) || []).length === 4, 3000), "Replace all changes only the matches inside the selection");
      t.ok(await t.page(() => /egg 1 is an egg/.test(editor.getModel().getValue()) && /egg 10 is an egg/.test(editor.getModel().getValue())), "the rest of the file is untouched");
      await d.key("Escape");
    },
  },
  {
    name: "split down with a real keyboard and mouse: Split editor down puts a second editor below with its own tabs, the bar between them drags up and down, Flip puts them side by side, and both sides keep working",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("additions-split", { "a.js": "const a = 1;\n", "b.js": "const b = 2;\n" });
      await setup(t, dir, "a.js");
      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/b.js");
      await t.sleep(400);
      await d.left(lines);
      await palette(d, t, "split editor down");
      t.ok(await until(t, () => app.explorer.isSplit() && document.getElementById("editor-groups").classList.contains("is-down"), 4000), "the editor splits");
      const geo = () => t.page(() => { const r = (g) => document.querySelector('.editor-group[data-group="' + g + '"]').getBoundingClientRect(); const a = r(0), b = r(1); return { top0: a.top, bottom0: a.bottom, top1: b.top, left0: a.left, left1: b.left, h0: a.height }; });
      let g = await geo();
      t.ok(g.top1 >= g.bottom0 - 1 && Math.abs(g.left0 - g.left1) < 2, "the second editor sits below the first: " + JSON.stringify(g));
      t.ok(await t.page(() => !!document.querySelector('.editor-group[data-group="1"] > .group-tabs .tab-strip[data-group="1"] .tab')), "the lower editor has its own tabs above it");
      await d.drag('document.querySelector(".editor-sash")', 'document.querySelector(\'.editor-group[data-group="1"] .view-lines\')');
      const after = await geo();
      t.ok(after.h0 > g.h0 + 20, "dragging the bar down makes the upper editor taller: " + g.h0 + " -> " + after.h0);
      await d.left('document.querySelector(\'.editor-group[data-group="1"] .view-lines\')');
      await d.key("ctrl+End");
      await d.type("// below");
      t.ok(await t.page(() => monaco.editor.getModels().some((m) => /\/\/ below/.test(m.getValue()))), "typing in the lower editor works");
      await palette(d, t, "flip the split");
      g = await geo();
      t.ok(g.left1 > g.left0 + 50 && Math.abs(g.top1 - g.top0) < 2, "Flip puts them side by side: " + JSON.stringify(g));
      t.ok(await t.page(() => !!document.querySelector('#tab-row .tab-strip[data-group="1"]')), "and the tabs go back to the top row");
      await palette(d, t, "flip the split");
      g = await geo();
      t.ok(g.top1 >= g.bottom0 - 1, "flipping again stacks them");
      await t.page(() => { app.explorer.joinGroups(); return true; });
      t.ok(await until(t, () => !app.explorer.isSplit() && !document.querySelector(".group-tabs"), 3000), "closing the split leaves one editor");
      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/a.js");
      await d.left(lines);
      await palette(d, t, "split editor right");
      g = await geo();
      t.ok(g.left1 > g.left0 + 50, "Split editor right still splits to the right");
      await t.page(() => { app.explorer.joinGroups(); return true; });
    },
  },
  {
    name: "breadcrumbs with a real mouse: a folder in the breadcrumbs lists what is inside it, a folder opens the next level, and a file opens in the editor",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("additions-crumbs", { "src/shop/cart.js": "export const cart = [];\n", "src/shop/prices.js": "export const VAT = 0.2;\n", "src/app.js": "import './shop/cart.js';\n", "src/style.css": "body {}\n" });
      await setup(t, dir, "src/shop/cart.js", { breadcrumbs: true });
      t.ok(await until(t, () => [...document.querySelectorAll(".editor-group.is-focused .crumb.is-folder")].length === 2, 4000), "both folders in the path are clickable");
      await d.left('[...document.querySelectorAll(".editor-group.is-focused .crumb.is-folder")].find((b) => b.textContent === "src")');
      t.ok(await until(t, () => document.getElementById("command-palette-modal")?.style.display === "flex", 3000), "a click on src opens a list");
      const items = await t.page(() => [...document.querySelectorAll("#command-palette-list .quick-item")].map((n) => n.querySelector(".quick-text, .quick-label")?.textContent || n.textContent).map((s) => s.trim()));
      t.ok(/^shop\//.test(items[0] || "") && items.some((s) => /app\.js/.test(s)) && items.some((s) => /style\.css/.test(s)), "folders first, then files: " + JSON.stringify(items));
      await d.left('[...document.querySelectorAll("#command-palette-list .quick-item")].find((n) => /shop\\//.test(n.textContent))');
      t.ok(await until(t, () => [...document.querySelectorAll("#command-palette-list .quick-item")].some((n) => /prices\.js/.test(n.textContent)), 3000), "a folder opens the next level");
      await d.left('[...document.querySelectorAll("#command-palette-list .quick-item")].find((n) => /prices\\.js/.test(n.textContent))');
      t.ok(await until(t, () => /prices\.js$/.test(app.explorer.active() || ""), 4000), "a file opens in the editor");
    },
  },
  {
    name: "Markdown with a real keyboard and mouse: a pasted picture is saved next to the file with a link written at the cursor, and the live preview scrolls along with the editor",
    async run(t) {
      const d = driver(t);
      const doc = ["# Hen Shop", ""].concat(...Array.from({ length: 12 }, (_, k) => ["## Part " + (k + 1), "", ...Array.from({ length: 8 }, (_, j) => "Line " + (j + 1) + " of part " + (k + 1) + "."), ""])).join("\n") + "\n";
      const dir = t.dir("additions-md", { "guide.md": doc });
      await setup(t, dir, "guide.md");
      const picture = path.join(dir, "..", "hen.png");
      fs.copyFileSync(path.join(repo, "src-tauri", "icons", "32x32.png"), picture);
      const env = Object.fromEntries(fs.readFileSync("/proc/" + d.m.pid + "/environ", "utf8").split("\0").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      const helper = spawn("python3", [path.join(here, "..", "clipimage.py"), picture], { env: { ...process.env, DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY, GDK_BACKEND: "x11" }, stdio: ["ignore", "pipe", "pipe"] });
      try {
        await new Promise((resolve) => { helper.stdout.on("data", (b) => { if (/ready/.test(String(b))) resolve(); }); setTimeout(resolve, 5000); });
        await d.left(area);
        await d.key("ctrl+Home");
        await d.key("End");
        await d.key("Return");
        await d.key("ctrl+v");
        const saved = await until(t, (p) => /!\[image\]\(image-[0-9-]+\.png\)/.test(editor.getModel().getValue()), 6000);
        t.ok(saved, "a Markdown link to the picture is written at the cursor");
        const name = await t.page(() => (editor.getModel().getValue().match(/\((image-[0-9-]+\.png)\)/) || [])[1] || "");
        t.ok(name && fs.existsSync(path.join(dir, name)) && fs.readFileSync(path.join(dir, name)).subarray(1, 4).toString() === "PNG", "the picture is saved next to the file as a PNG: " + name);
      } finally {
        helper.kill();
      }

      await palette(d, t, "live preview");
      t.ok(await until(t, () => { const f = document.getElementById("live-preview-frame"); return f && f.style.display !== "none" && /data-line/.test(f.getAttribute("srcdoc") || ""); }, 5000), "the preview opens with line marks");
      await t.page(() => { app.mdPreview.scrolled = null; return true; });
      await d.left(area);
      await d.key("ctrl+Home");
      for (let i = 0; i < 3; i++) await d.key("Next");
      const top = await until(t, () => { const s = app.mdPreview.scrolled; const l = editor.getVisibleRanges()[0]?.startLineNumber || 1; return s && l > 20 && s.y > 100 && Math.abs(s.line - l) <= 2 ? { s, l } : null; }, 5000);
      t.ok(top, "scrolling the editor scrolls the preview to the same place: " + JSON.stringify(await t.page(() => { const f = document.getElementById("live-preview-frame"); let doc = null; try { doc = !!f.contentDocument?.body; } catch (e) { doc = String(e); } return { s: app.mdPreview.scrolled || null, l: editor.getVisibleRanges()[0]?.startLineNumber, sandbox: f.getAttribute("sandbox"), doc, marks: f.contentDocument?.querySelectorAll("body > [data-line]").length, h: f.contentDocument?.documentElement?.scrollHeight }; })));
      await d.left(area);
      await d.key("ctrl+End");
      await d.type("The end.");
      t.ok(await until(t, () => { const s = app.mdPreview.scrolled; return s && s.y > 100; }, 5000), "after the preview redraws for typing it keeps its place");
      await palette(d, t, "live preview");
      t.ok(await until(t, () => document.getElementById("live-preview-frame")?.style.display === "none", 4000), "running it again closes the preview");
    },
  },
  {
    name: "a click in the empty line-number column below a short file with a real mouse gives the editor the keyboard and puts the cursor at the end",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("additions-gutter", { "a.js": "const hens = 3;\nconst eggs = 12;\n" });
      await setup(t, dir, "a.js");
      await t.page(() => { document.getElementById("command-center").focus(); return true; });
      t.ok(await t.page(() => !editor.hasTextFocus()), "the keyboard is somewhere else first");
      t.ok(await t.page(() => { const g = document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard").getBoundingClientRect(); const hit = document.elementFromPoint(g.left + Math.min(g.width / 2, 40), g.top + g.height / 2); return !!hit?.closest(".margin") && g.top + g.height / 2 > editor.getTopForLineNumber(3) + 40 + g.top; }), "the click point is in the line-number column, below the last line");
      await d.left('document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")');
      t.ok(await until(t, () => editor.hasTextFocus(), 2000), "the click gives the editor the keyboard");
      t.eq(await t.page(() => editor.getPosition()), { lineNumber: 3, column: 1 }, "the cursor goes to the end of the file");
      await d.type("// done");
      t.eq(await t.page(() => editor.getModel().getLineContent(3)), "// done", "typing goes into the file");
      await t.page(() => { editor.setValue("const hens = 3;\nconst eggs = 12;\n"); return true; });
    },
  },
];
