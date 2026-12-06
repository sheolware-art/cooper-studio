import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

const C = ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test"];

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(120);
  }
  return null;
}

const README = [
  '<p align="center">',
  '  <img src="https://example.com/logo.png" width="128" alt="logo" onerror="window.__bad = 1">',
  "</p>",
  "",
  '<h1 align="center" onclick="window.__bad = 1">Hen Shop</h1>',
  "",
  "<script>window.__bad = 1</script>",
  "",
  "Press <kbd>Ctrl</kbd>+<kbd>S</kbd> to save, it is <b>quick</b> and **easy**.<br>Second line.",
  "",
  '<a href="https://hens.test/docs">Docs</a>',
  "",
  '<div align="center"><iframe src="https://evil.test"></iframe><span style="color:red">kept</span></div>',
  "",
  "Plain `<b>code</b>` stays code.",
  "",
].join("\n");

export default [
  {
    name: "Markdown preview shows the HTML a README uses (centred logo and title, kbd, bold, line breaks) and drops scripts, event handlers, iframes and styles",
    async run(t) {
      const html = await t.page((src) => app.mdPreview.toHtml(src, "/tmp/hens"), README);
      const doc = await t.page((html) => {
        const d = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
        const img = d.querySelector('p[align="center"] img');
        return {
          img: img ? { src: img.getAttribute("src"), width: img.getAttribute("width"), alt: img.getAttribute("alt"), onerror: img.hasAttribute("onerror") } : null,
          h1: d.querySelector('h1[align="center"]')?.textContent || "",
          h1click: !!d.querySelector("h1[onclick]"),
          kbd: [...d.querySelectorAll("kbd")].map((k) => k.textContent),
          bold: d.querySelector("b")?.textContent || "",
          strong: d.querySelector("strong")?.textContent || "",
          br: d.querySelectorAll("p br").length,
          link: d.querySelector("a") ? { href: d.querySelector("a").hasAttribute("href"), title: d.querySelector("a").getAttribute("title"), text: d.querySelector("a").textContent } : null,
          script: d.querySelectorAll("script").length,
          iframe: d.querySelectorAll("iframe").length,
          style: [...d.querySelectorAll("[style]")].filter((n) => !/^text-align/.test(n.getAttribute("style"))).length,
          span: d.querySelector('div[align="center"] span')?.textContent || "",
          code: [...d.querySelectorAll("code")].map((c) => c.textContent),
        };
      }, html);
      t.ok(doc.img && doc.img.src === "https://example.com/logo.png" && doc.img.width === "128" && doc.img.alt === "logo", "the centred logo is an image: " + JSON.stringify(doc.img));
      t.eq(doc.img.onerror, false, "without its onerror handler");
      t.eq(doc.h1, "Hen Shop", "the centred title is a heading");
      t.eq(doc.h1click, false, "without its onclick handler");
      t.eq(doc.kbd, ["Ctrl", "S"], "kbd keys stay keys");
      t.ok(doc.bold === "quick" && doc.strong === "easy", "HTML bold and Markdown bold both work: " + JSON.stringify(doc));
      t.ok(doc.br >= 1, "<br> breaks the line");
      t.ok(doc.link && !doc.link.href && doc.link.title === "https://hens.test/docs" && doc.link.text === "Docs", "a link keeps its text and shows its address on hover, like other links: " + JSON.stringify(doc.link));
      t.eq(doc.script, 0, "no script element");
      t.eq(doc.iframe, 0, "no iframe");
      t.eq(doc.style, 0, "no inline styles");
      t.eq(doc.span, "kept", "the text inside a dropped element is kept");
      t.ok(doc.code.includes("<b>code</b>"), "HTML inside backticks stays code: " + JSON.stringify(doc.code));
      t.ok(!/onerror|onclick|<script|<iframe/i.test(html), "nothing dangerous is left in the output");
    },
  },
  {
    name: "Shortcuts in right-click menus never run into the item's label: every label is shown whole, left of its shortcut",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = t.dir("polish-menu", { "a.txt": "alpha\n", "src/b.js": "export const b = 1;\n" });
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        const l = document.getElementById("left-panel");
        if (!l.classList.contains("open") || (l.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer");
        await app.refreshExplorer();
        await __t.sleep(300);
        return true;
      }, dir);
      await d.right('document.querySelector(\'#file-tree .file-item[data-path$="/a.txt"]\')');
      t.ok(await until(t, () => document.getElementById("context-menu")?.style.display === "block"), "the file menu opens");
      const rows = await t.page(() => [...document.querySelectorAll("#context-menu .menu-item")].filter((r) => r.offsetParent && r.style.display !== "none").map((r) => {
        const label = r.querySelector(":scope > span:not(.menu-key)");
        const key = r.querySelector(":scope > .menu-key");
        const lr = label?.getBoundingClientRect();
        const kr = key && key.textContent.trim() ? key.getBoundingClientRect() : null;
        const box = r.getBoundingClientRect();
        return { label: label?.textContent.trim() || "", key: key?.textContent.trim() || "", whole: !!label && label.scrollWidth <= label.clientWidth + 1, gap: kr && lr ? Math.round(kr.left - lr.right) : null, inside: !kr || kr.right <= box.right + 1 };
      }));
      const side = rows.find((r) => r.label === "Open to the side");
      t.ok(side && side.key, "Open to the side has its shortcut: " + JSON.stringify(side));
      const bad = rows.filter((r) => !r.whole || (r.gap !== null && r.gap < 8) || !r.inside);
      t.eq(bad, [], "no label is cut or touches its shortcut: " + JSON.stringify(rows));
      await t.page(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; });
    },
  },
  {
    name: "Compare opens at the first change, and the line blame stays in its own editor and out of the diff",
    needs: ["git"],
    async run(t) {
      const lines = Array.from({ length: 300 }, (_, i) => "line " + (i + 1));
      const dir = t.dir("polish-diff", { "long.txt": lines.join("\n") + "\n" });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", [...C, "commit", "-q", "-m", "three hundred lines"], dir);
      lines[249] = "line 250 changed";
      fs.writeFileSync(path.join(dir, "long.txt"), lines.join("\n") + "\n");
      await t.page(pageHelpers);
      const r = await t.page(async (dir) => {
        const out = {};
        app.updateConfig("gitBlame", true);
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/long.txt");
        editor.setPosition({ lineNumber: 3, column: 1 });
        editor.revealLine(3);
        editor.focus();
        out.blame = !!(await __t.until(() => document.querySelector(".editor-group.is-focused .blame-ghost"), 8000));
        out.modelDecos = editor.getModel().getAllDecorations(0, false).filter((x) => x.options.after?.inlineClassName === "blame-ghost" && !x.ownerId).length;
        ui.toggleDiff();
        out.diff = !!(await __t.until(() => document.querySelector(".monaco-diff-editor"), 6000));
        await __t.sleep(1500);
        const de = monaco.editor.getDiffEditors?.().find((x) => x.getModifiedEditor().getModel()?.uri.fsPath.endsWith("long.txt"));
        out.visible = de ? de.getModifiedEditor().getVisibleRanges().map((r) => [r.startLineNumber, r.endLineNumber]) : null;
        out.diffGhosts = document.querySelector(".monaco-diff-editor")?.querySelectorAll(".blame-ghost").length ?? -1;
        ui.closeDiff();
        await __t.sleep(300);
        return out;
      }, dir);
      t.ok(r.blame, "the editor shows the line blame: " + JSON.stringify(r));
      t.eq(r.modelDecos, 0, "the blame belongs to its editor, so other editors of the same file do not show it");
      t.ok(r.diff, "Compare opens the diff");
      t.ok(r.visible && r.visible.some(([a, b]) => a <= 250 && b >= 250), "the diff opens at the changed line 250, not at the top: " + JSON.stringify(r.visible));
      t.eq(r.diffGhosts, 0, "the diff shows no line blame");
      await t.page(async () => { await __t.closeAll(); return true; });
    },
  },
  {
    name: "With no file open the status bar shows no language, size or line count, and a one-line file says 1 line",
    async run(t) {
      const dir = t.dir("polish-status", { "one.txt": "only one line" });
      await t.page(pageHelpers);
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await __t.sleep(400);
        const read = () => ({ lang: document.getElementById("status-lang").textContent.trim(), lines: document.getElementById("status-lines").textContent.trim(), size: document.getElementById("status-size").textContent.trim() });
        const empty = read();
        await app.openFile(dir + "/one.txt");
        await __t.until(() => read().lines !== "", 3000);
        await __t.sleep(300);
        return { empty, one: read() };
      }, dir);
      t.eq(r.empty, { lang: "", lines: "", size: "" }, "the welcome screen leaves them empty");
      t.eq(r.one.lines, "1 line", "one line, not 1 lines");
      t.ok(r.one.lang && r.one.size, "an open file fills them again: " + JSON.stringify(r.one));
      await t.page(async () => { await __t.closeAll(); return true; });
    },
  },
  {
    name: "With a light editor theme the path above the code is dark on light, so it can be read",
    async run(t) {
      const dir = t.dir("polish-crumbs", { "src/a.js": "export const a = 1;\n" });
      await t.page(pageHelpers);
      const r = await t.page(async (dir) => {
        const before = app.config.editorTheme;
        app.updateConfig("breadcrumbs", true);
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/src/a.js");
        app.updateConfig("editorTheme", "github-light");
        window.app.applyEditorTheme("github-light");
        await __t.sleep(500);
        const luma = (c) => { const m = c.match(/[\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
        const file = document.querySelector(".crumbs .crumb.is-file");
        const out = { light: document.documentElement.dataset.editorTheme, file: file ? luma(getComputedStyle(file).color) : null, bg: luma(getComputedStyle(document.querySelector(".crumbs")).backgroundColor) };
        app.updateConfig("editorTheme", before);
        window.app.applyEditorTheme(before);
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r.light, "light", "the editor theme is light");
      t.ok(r.file !== null && r.bg > 0.8 && r.file < 0.35, "the file name is dark on a light bar: " + JSON.stringify(r));
    },
  },
  {
    name: "Markdown preview joins the lines of a paragraph like GitHub, and keeps a break where the line ends with two spaces or a backslash",
    async run(t) {
      const html = await t.page(() => app.mdPreview.toHtml("one line\nsame paragraph\nends here  \nafter a hard break\\\nlast line\n\nNext paragraph.", "/tmp/hens"));
      const doc = await t.page((html) => {
        const d = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
        const p = [...d.querySelectorAll("p")];
        return { count: p.length, first: p[0]?.textContent.replace(/\s+/g, " "), breaks: p[0]?.querySelectorAll("br").length, slash: /\\/.test(p[0]?.textContent || "") };
      }, html);
      t.eq(doc.count, 2, "two paragraphs: " + html);
      t.eq(doc.first, "one line same paragraph ends hereafter a hard breaklast line", "soft breaks become spaces");
      t.eq(doc.breaks, 2, "two spaces and a backslash at the end each make a line break");
      t.eq(doc.slash, false, "the backslash itself is not shown");
    },
  },
  {
    name: "Ctrl+I shows only the lines the AI really changed: added lines in green, removed lines struck out, the rest untouched",
    async run(t) {
      const dir = t.dir("polish-inline", { "calc.js": "const add = (a, b) => a + b;\nconst sub = (a, b) => a + b;\nconst mul = (a, b) => a * b;\nexport { add, sub, mul };\n" });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiConnect.close();
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("```js\n/** Adds two numbers. */\nconst add = (a, b) => a + b;\nconst sub = (a, b) => a - b;\nconst mul = (a, b) => a * b;\nexport { add, sub, mul };\n```")] });
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/calc.js");
        editor.focus();
        editor.setSelection(new monaco.Range(1, 1, 4, 27));
        app.aiInline.start();
        await __t.until(() => document.querySelector(".ai-inline-input"), 3000);
        app.aiInline.type("document and fix");
        app.aiInline.run();
        await __t.until(() => app.aiInline.state()?.state === "review", 15000);
        await __t.sleep(300);
        const lines = editor.getModel().getAllDecorations().filter((d) => d.options.className === "ai-inline-added").map((d) => d.range.startLineNumber);
        const old = [...document.querySelectorAll(".ai-inline-old")].map((n) => n.textContent);
        app.aiInline.reject();
        await __t.sleep(100);
        return { lines, old, back: editor.getModel().getLineContent(2) };
      }, dir);
      t.eq(r.lines, [1, 3], "only the new comment and the fixed line are green: " + JSON.stringify(r));
      t.eq(r.old, ["const sub = (a, b) => a + b;"], "only the replaced line is shown struck out");
      t.eq(r.back, "const sub = (a, b) => a + b;", "Reject puts the file back");
      await t.page(async () => { await __t.closeAll(); return true; });
    },
  },
  {
    name: "Quick open lists each file from the left: the name comes first, then its folder",
    async run(t) {
      const dir = t.dir("polish-quick", { "src/ship.js": "export {};\n", "tests/ship.test.js": "export {};\n" });
      await t.page(pageHelpers);
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.refreshExplorer();
        ui.quickOpen();
        const input = await __t.until(() => document.getElementById("quick-open-input"), 3000);
        input.value = "ship";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await __t.until(() => document.querySelectorAll("#quick-open-list .quick-item").length >= 2, 4000);
        const list = document.getElementById("quick-open-list").getBoundingClientRect();
        const out = [...document.querySelectorAll("#quick-open-list .quick-item")].map((row) => {
          const name = row.querySelector(".quick-name").getBoundingClientRect();
          const icon = row.querySelector(".ic").getBoundingClientRect();
          return { gap: Math.round(name.left - icon.right), left: Math.round(name.left - list.left) };
        });
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return out;
      }, dir);
      t.ok(r.length >= 2 && r.every((x) => x.gap >= 0 && x.gap <= 14 && x.left < 60), "every name sits right after its icon: " + JSON.stringify(r));
    },
  },
  {
    name: "The add-ons hint bar scrolls away with the page until something is selected, so it never covers the extension search",
    async run(t) {
      await t.page(pageHelpers);
      const r = await t.page(async () => {
        const right = document.getElementById("right-panel");
        if (!right.classList.contains("open") || right.dataset.view !== "addons") ui.togglePanel("addons");
        app.addons.page();
        const bar = await __t.until(() => document.querySelector("#panel-addons .addons-pick"), 4000);
        await __t.sleep(300);
        const out = { idle: getComputedStyle(bar).position };
        const box = await __t.until(() => document.querySelector("#panel-addons .addon-pick input:not(:disabled)"), 8000);
        if (box) {
          box.click();
          await __t.sleep(100);
          const live = document.querySelector("#panel-addons .addons-pick");
          out.picked = getComputedStyle(live).position;
          out.text = live.textContent;
          box.click();
          await __t.sleep(100);
          out.after = getComputedStyle(document.querySelector("#panel-addons .addons-pick")).position;
        }
        ui.togglePanel("addons");
        return out;
      });
      t.ok(r.idle !== "sticky", "with nothing selected the hint is not pinned: " + JSON.stringify(r));
      if (r.picked) {
        t.eq(r.picked, "sticky", "with a selection the bar stays in view: " + JSON.stringify(r));
        t.ok(/selected/.test(r.text), "and says how many are selected");
        t.ok(r.after !== "sticky", "unticking lets it scroll away again");
      }
    },
  },
];
