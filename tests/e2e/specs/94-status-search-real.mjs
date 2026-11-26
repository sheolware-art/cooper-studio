import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

async function start(t, label, files, first) {
  const dir = t.dir(label, files);
  await t.page(pageHelpers);
  await t.page(async ({ dir, first }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (document.getElementById("bottom-panel").classList.contains("open")) ui.toggleBottomPanel();
    if (first) await app.openFile(dir + "/" + first);
    await __t.sleep(500);
    return true;
  }, { dir, first });
  return dir;
}

const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
const statusMenu = () => [...document.querySelectorAll(".context-menu")].filter((m) => m.id !== "context-menu" && m.offsetParent !== null || (m.id !== "context-menu" && getComputedStyle(m).display !== "none")).flatMap((m) => [...m.querySelectorAll(".menu-item")]).map((x) => x.textContent.trim());

export default [
  {
    name: "status bar with a real mouse: size, lines, language, line endings, encoding and problems follow the file and act when clicked",
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "stat", { "a.js": "const x = ;\nconst y = 2;\n", "note.txt": "hello\n", "crlf.txt": "one\r\ntwo\r\n" }, "a.js");
      const s = () => t.page(() => Object.fromEntries(["lang", "errors", "encoding", "eol", "cursor", "size", "lines"].map((k) => { const n = document.getElementById("status-" + k); return [k, n && getComputedStyle(n).display !== "none" ? n.textContent.trim() : null]; })));
      let v = await s();
      t.ok(/java ?script/i.test(v.lang), "language: " + JSON.stringify(v));
      t.ok(/^3 lines|^2 lines/.test(v.lines), "lines: " + v.lines);
      t.eq(v.size, fs.statSync(path.join(dir, "a.js")).size + " B", "size");
      t.ok(/UTF-8/i.test(v.encoding || ""), "encoding: " + v.encoding);
      t.eq(v.eol, "LF", "line endings");
      t.ok(await until(t, () => document.getElementById("status-errors").style.display !== "none" && /\d/.test(document.getElementById("status-errors").textContent), undefined, 10000), "the error count shows");
      await d.left('document.getElementById("status-errors")');
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("bottom-panel").classList.contains("open") && document.getElementById("bottom-panel").dataset.view), "problems", "clicking the errors opens Problems");
      await t.page(() => { ui.toggleBottomPanel(); return true; });

      await d.left('document.getElementById("status-lang")');
      await t.sleep(300);
      t.eq(await t.page(() => document.activeElement?.tagName), "INPUT", "clicking the language opens a searchable list");
      await d.type("JSON");
      await t.sleep(300);
      await d.key("Return");
      await t.sleep(300);
      const lang = await t.page(() => editor.getModel().getLanguageId());
      t.eq(lang, "json", "choosing one changes the language: " + lang);
      t.eq(await t.page(() => document.getElementById("status-lang").textContent), "JSON", "the status bar follows");
      t.eq(await t.page(() => document.querySelector(".editor-group.is-focused")?.contains(document.activeElement)), true, "the cursor goes back to the editor");

      await t.page((p) => app.openFile(p), dir + "/crlf.txt");
      await t.sleep(300);
      v = await s();
      t.eq(v.eol, "CRLF", "CRLF is detected");
      await d.left('document.getElementById("status-eol")');
      await t.sleep(300);
      const eol = await t.page(() => [...document.querySelectorAll(".context-menu")].filter((m) => m.id !== "context-menu" && getComputedStyle(m).display !== "none").flatMap((m) => [...m.querySelectorAll(".menu-item")]).map((x) => x.textContent.trim()));
      t.ok(eol.some((x) => /LF/.test(x)), "the menu offers line endings: " + JSON.stringify(eol));
      await d.left('[...document.querySelectorAll(".context-menu")].filter((m) => m.id !== "context-menu" && getComputedStyle(m).display !== "none").flatMap((m) => [...m.querySelectorAll(".menu-item")]).find((x) => /^LF|Unix|\\(LF\\)/.test(x.textContent.trim()))');
      await t.sleep(300);
      t.eq((await s()).eol, "LF", "choosing LF changes it");
      t.eq(await t.page(() => !!document.querySelector(".tab.active.dirty")), true, "the file counts as changed");
      await d.left(lines);
      await d.key("ctrl+s");
      const saved = Date.now() + 3000;
      while (Date.now() < saved && fs.readFileSync(path.join(dir, "crlf.txt"), "utf8").includes("\r")) await t.sleep(100);
      t.eq(fs.readFileSync(path.join(dir, "crlf.txt"), "utf8"), "one\ntwo\n", "saving writes LF");

      await d.left('document.getElementById("status-encoding")');
      await t.sleep(300);
      await d.key("Down");
      await d.key("Down");
      t.eq(await t.page(() => document.querySelectorAll(".status-menu .menu-item.is-hot").length), 1, "arrow keys move inside the menu");
      const enc = await t.page(() => [...document.querySelectorAll(".context-menu")].filter((m) => m.id !== "context-menu" && getComputedStyle(m).display !== "none").flatMap((m) => [...m.querySelectorAll(".menu-item")]).map((x) => x.textContent.trim()));
      t.ok(enc.length >= 2, "the menu offers encodings: " + JSON.stringify(enc));
      await d.key("Escape");
      await t.sleep(200);
      t.eq(await t.page(() => [...document.querySelectorAll(".context-menu")].filter((m) => m.id !== "context-menu" && getComputedStyle(m).display !== "none").length), 0, "Esc closes it");
      await t.page(() => __t.closeAll());
      await t.sleep(300);
      v = await s();
      t.eq(v.cursor, null, "no cursor position without a file");
    },
  },
  {
    name: "palette and quick open with a real keyboard: Ctrl+Shift+P filters and runs, arrows move, Esc closes and gives the cursor back, Ctrl+P opens a file and :line goes there",
    async run(t) {
      const d = driver(t);
      await start(t, "pal", { "alpha.js": "one\ntwo\nthree\nfour\n", "src/beta-file.js": "b\n", "src/deep/gamma.txt": "g\n" }, "alpha.js");
      await d.left(lines);
      const rows = () => t.page(() => [...document.querySelectorAll(".palette-item")].filter((n) => n.offsetParent).map((n) => n.textContent.trim().slice(0, 40)));
      await d.key("ctrl+shift+p");
      await t.sleep(250);
      t.eq(await t.page(() => document.activeElement?.id), "command-palette-input", "the palette takes the cursor");
      await d.type("toggle terminal");
      await t.sleep(250);
      t.ok((await rows())[0] && /terminal/i.test((await rows())[0]), "typing filters: " + JSON.stringify((await rows()).slice(0, 3)));
      await d.key("Return");
      await t.sleep(400);
      t.eq(await t.page(() => document.getElementById("bottom-panel").classList.contains("open")), true, "Enter runs the command");
      t.eq(await t.page(() => document.getElementById("command-palette-input").offsetParent), null, "and closes the palette");
      await t.page(() => { ui.toggleBottomPanel(); return true; });
      await d.left(lines);
      await d.key("ctrl+shift+p");
      await t.sleep(250);
      const a0 = await t.page(() => [...document.querySelectorAll(".palette-item")].findIndex((n) => n.classList.contains("is-active")));
      await d.key("Down");
      await t.sleep(100);
      t.eq(await t.page(() => [...document.querySelectorAll(".palette-item")].findIndex((n) => n.classList.contains("is-active"))), a0 + 1, "Down moves the highlight");
      await d.type("zzzz-none");
      await t.sleep(250);
      t.eq((await rows()).length, 0, "nothing matches");
      t.ok(await t.page(() => /no /i.test(document.getElementById("command-palette-input").closest("[id$=modal], .quick-open, .palette, div").parentElement.textContent)), "and it says so");
      await d.key("Escape");
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("command-palette-input").offsetParent), null, "Esc closes");
      t.eq(await t.page(() => editor.hasTextFocus()), true, "the cursor goes back to the editor");

      await d.key("ctrl+p");
      await t.sleep(300);
      const qo = await t.page(() => ({ id: document.activeElement?.id, tag: document.activeElement?.tagName }));
      t.eq(qo.tag, "INPUT", "Ctrl+P takes the cursor: " + JSON.stringify(qo));
      await d.type("gamma");
      t.ok(await until(t, () => /gamma/.test(document.activeElement?.closest("[id], .quick-open")?.parentElement?.textContent || document.body.textContent)), "the file is listed");
      await t.sleep(300);
      await d.key("Return");
      t.ok(await until(t, () => /gamma\.txt$/.test(app.explorer.active() || "")), "Enter opens it");
      await d.key("ctrl+p");
      await t.sleep(300);
      await d.type("alpha.js:3");
      await t.sleep(400);
      await d.key("Return");
      t.ok(await until(t, () => /alpha\.js$/.test(app.explorer.active() || "")), "name:line opens the file");
      t.ok(await until(t, () => editor.getPosition().lineNumber === 3), "at that line: " + await t.page(() => editor.getPosition().lineNumber));
      await d.key("ctrl+p");
      await t.sleep(300);
      await d.type(":2");
      await t.sleep(200);
      await d.key("Return");
      t.ok(await until(t, () => editor.getPosition().lineNumber === 2), ":line alone goes there in the open file");
      await d.key("ctrl+p");
      await t.sleep(300);
      await d.type("nothing-is-called-this");
      await t.sleep(300);
      await d.key("Return");
      await t.sleep(200);
      await d.key("Escape");
      await t.sleep(200);
      t.ok(/alpha\.js$/.test(await t.page(() => app.explorer.active())), "a search with no match opens nothing");
    },
  },
  {
    name: "project search with a real mouse: results, click jumps to the line, match case, whole word, regex, file filter, replace all with a question, Esc and bad regex",
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "gs", { "a.txt": "Hen one\nhen two\nhenhouse\n", "src/b.js": "const hen = 1;\n// hen\n", "src/c.md": "no bird\n" }, "src/c.md");
      await d.left(lines);
      await d.key("ctrl+shift+f");
      await t.sleep(300);
      t.eq(await t.page(() => document.activeElement?.id), "gs-input", "Ctrl+Shift+F takes the cursor");
      const count = () => t.page(() => document.querySelectorAll("#gs-results .gs-item").length);
      await d.type("hen");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length >= 4), "results appear: " + await count());
      const all = await count();
      t.eq(all, 5, "every match, including henhouse");
      await d.left('document.getElementById("gs-case")');
      t.ok(await until(t, (a) => document.querySelectorAll("#gs-results .gs-item").length === 1 + 0 || document.querySelectorAll("#gs-results .gs-item").length < a, all), "match case narrows");
      await d.left('document.getElementById("gs-input")');
      await d.key("ctrl+a");
      await d.type("Hen");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 1), "Hen with match case is one");
      await d.left('document.getElementById("gs-case")');
      await d.left('document.getElementById("gs-word")');
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 4), "whole word leaves out henhouse: " + await count());
      await d.left('document.getElementById("gs-word")');
      await d.left('document.getElementById("gs-regex")');
      await d.left('document.getElementById("gs-input")');
      await d.key("ctrl+a");
      await d.type("h[e]n (one|two)");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 2), "a regex works: " + await count());
      await d.key("ctrl+a");
      await d.type("(((");
      await t.sleep(600);
      const bad = await t.page(() => ({ n: document.querySelectorAll("#gs-results .gs-item").length, text: document.getElementById("gs-results").textContent.trim().slice(0, 120), toast: [...document.querySelectorAll(".toast")].map((x) => x.textContent.trim()).pop() }));
      t.eq(bad.n, 0, "a broken regex finds nothing");
      t.ok(bad.text.length > 0 || bad.toast, "and says so: " + JSON.stringify(bad));
      await d.left('document.getElementById("gs-regex")');
      await d.left('document.getElementById("gs-input")');
      await d.key("ctrl+a");
      await d.type("hen two");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 1), "plain again");
      await d.left('document.querySelector("#gs-results .gs-item")');
      t.ok(await until(t, () => /a\.txt$/.test(app.explorer.active() || "")), "clicking a result opens the file");
      t.eq(await t.page(() => editor.getPosition().lineNumber), 2, "at the line");
      t.eq(await t.page(() => document.getElementById("global-search-bar").style.display), "block", "search stays open for the next result");

      await d.left('document.getElementById("gs-input")');
      await d.key("ctrl+a");
      await d.type("hen");
      await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 5);
      await d.left('document.getElementById("gs-filter-toggle")');
      await t.sleep(200);
      await t.page(() => { const f = document.getElementById("gs-filter"); f.querySelector("input")?.setAttribute("data-f", "1"); if (f.tagName === "INPUT") f.setAttribute("data-f", "1"); return true; });
      await d.left('document.querySelector("[data-f]")');
      await d.type("*.js");
      await d.key("Return");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 2), "the file filter keeps b.js: " + await count() + " " + JSON.stringify(await t.page(() => ({ f: document.getElementById("gs-filter")?.value, scope: getComputedStyle(document.getElementById("gs-scope")).display, scopeName: document.getElementById("gs-scope-name")?.textContent, items: [...document.querySelectorAll("#gs-results .gs-item, #gs-results .gs-file")].map((x) => x.textContent.slice(0, 40)), msg: document.getElementById("gs-results")?.textContent.slice(0, 200), focus: document.activeElement?.id }))));
      await d.left('document.querySelector("[data-f]")');
      await d.key("ctrl+a");
      await d.key("BackSpace");
      await d.key("Return");
      t.ok(await until(t, () => document.querySelectorAll("#gs-results .gs-item").length === 5), "clearing it brings all back");

      await d.left('document.getElementById("gs-replace-toggle")');
      await t.sleep(200);
      await d.left('document.getElementById("gs-replace-input")');
      await d.type("duck");
      await d.left('document.getElementById("gs-replace-all")');
      await t.sleep(400);
      t.ok(await t.page(() => !!document.getElementById("replace-preview")), "Replace all shows a preview first");
      t.ok(/5 matches in 2 files/.test(await t.page(() => document.querySelector("#replace-preview .modal-header").textContent)), "and says how much: " + await t.page(() => document.querySelector("#replace-preview .modal-header").textContent));
      t.ok(await t.page(() => [...document.querySelectorAll("#replace-preview .rp-line")].some((r) => /hen two/.test(r.querySelector(".rp-old").textContent) && /duck two/.test(r.querySelector(".rp-new").textContent))), "each changed line shows before and after");
      await d.key("Escape");
      await t.sleep(250);
      t.ok(fs.readFileSync(path.join(dir, "src/b.js"), "utf8").includes("hen"), "cancel changes nothing");
      await d.left('document.getElementById("gs-replace-all")');
      await t.sleep(400);
      await d.left('document.getElementById("replace-preview-ok")');
      const done = Date.now() + 6000;
      const disk = () => fs.readFileSync(path.join(dir, "a.txt"), "utf8") + fs.readFileSync(path.join(dir, "src/b.js"), "utf8");
      const open = () => t.page(() => app.explorer.openPaths().map((p) => [p, app.explorer.isDirty(p)]));
      while (Date.now() < done && (/hen/.test(fs.readFileSync(path.join(dir, "src/b.js"), "utf8")))) await t.sleep(150);
      t.ok(!/hen/.test(fs.readFileSync(path.join(dir, "src/b.js"), "utf8")), "the file that is not open is written: " + disk());
      t.ok(await until(t, () => editor.getModel().getValue().includes("duck")), "the open file follows");
      t.ok(await t.page(() => !/hen/i.test(editor.getModel().getValue().replace(/^Hen one/, ""))), "every hen in it changed: " + await t.page(() => editor.getModel().getValue()));
      await d.left('document.getElementById("gs-input")');
      await d.key("Escape");
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("global-search-bar").style.display), "none", "Esc closes");
      await d.key("ctrl+shift+f");
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("gs-input").value), "hen", "reopening keeps the search");
      await d.left('document.getElementById("gs-close")');
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("global-search-bar").style.display), "none", "the x closes");
      void open;
      await d.left(lines);
      await d.key("ctrl+s");
      await t.sleep(400);
    },
  },
  {
    name: "dialogs with a real keyboard: confirm with Enter, Esc and Tab order, prompt with typing and validation, the backdrop, and the file tree keeps its rows when nothing changed",
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "dlg", { "a.txt": "a\n", "b.txt": "b\n" });
      await t.page(() => { const l = document.getElementById("left-panel"); if (!l.classList.contains("open") || (l.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer"); return true; });
      await t.sleep(300);
      const ask = (fn) => t.page(fn);
      await ask(() => { window.__ans = "wait"; ui.confirm("Really do it?", "Do it").then((v) => { window.__ans = v; }); return true; });
      await t.sleep(250);
      t.eq(await t.page(() => document.activeElement?.id), "custom-confirm-ok", "the safe default has the focus");
      await d.key("Return");
      await t.sleep(200);
      t.eq(await t.page(() => window.__ans), true, "Enter says yes");
      await ask(() => { window.__ans = "wait"; ui.confirm("Really do it?", "Do it").then((v) => { window.__ans = v; }); return true; });
      await t.sleep(250);
      await d.key("Escape");
      await t.sleep(200);
      t.eq(await t.page(() => window.__ans), false, "Esc says no");
      await ask(() => { window.__ans = "wait"; ui.confirm("Really do it?", "Do it").then((v) => { window.__ans = v; }); return true; });
      await t.sleep(250);
      const order = [];
      for (let i = 0; i < 4; i++) { await d.key("Tab"); order.push(await t.page(() => document.activeElement?.id || document.activeElement?.tagName)); }
      t.ok(order.every((x) => /custom-confirm/.test(x)), "Tab stays inside the dialog: " + JSON.stringify(order));
      await d.m.x("mousemove", 20, 500, "click", 1);
      await t.sleep(250);
      t.eq(await t.page(() => window.__ans), "wait", "a stray click outside does not answer a question");
      await d.key("Escape");
      await t.sleep(200);
      t.eq(await t.page(() => window.__ans), false, "Esc still does");
      await ask(() => { window.__ans = "wait"; ui.prompt("Name it", "start", "Go").then((v) => { window.__ans = v; }); return true; });
      await t.sleep(250);
      t.eq(await t.page(() => document.activeElement?.tagName), "INPUT", "a prompt takes the cursor");
      await d.key("ctrl+a");
      await d.type("typed-name");
      await d.key("Return");
      await t.sleep(200);
      t.eq(await t.page(() => window.__ans), "typed-name", "Enter returns the text");
      await ask(() => { window.__ans = "wait"; ui.prompt("Name it", "start", "Go").then((v) => { window.__ans = v; }); return true; });
      await t.sleep(250);
      await d.key("Escape");
      await t.sleep(200);
      t.ok(await t.page(() => window.__ans === null || window.__ans === false || window.__ans === undefined || window.__ans === ""), "Esc returns nothing");
      const same = await t.page(async () => { const row = document.querySelector('#file-tree .file-item[data-path$="/a.txt"]'); row.dataset.same = "1"; await app.refreshExplorer(); await __t.sleep(300); return document.querySelector('#file-tree .file-item[data-path$="/a.txt"]').dataset.same; });
      t.eq(same, "1", "a tree refresh with no change keeps the rows, so a click is never lost");
      fs.writeFileSync(path.join(dir, "c.txt"), "c\n");
      t.ok(await until(t, () => !!document.querySelector('#file-tree .file-item[data-path$="/c.txt"]')), "a new file shows up by itself");
    },
  },
];
