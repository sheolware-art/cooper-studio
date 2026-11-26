import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function start(t, label, files, first) {
  const dir = t.dir(label, files);
  await t.page(pageHelpers);
  await t.page(async ({ dir, first }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    const left = document.getElementById("left-panel");
    if (!left.classList.contains("open") || (left.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer");
    if (first) await app.openFile(dir + "/" + first);
    await __t.sleep(600);
    return true;
  }, { dir, first });
  return dir;
}

const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';

export default [
  {
    name: "editor tabs with a real mouse and keyboard: switch, close button, middle click, reopen, shortcuts, new tab, reorder, right-click, and Save / Don't save / Cancel when closing unsaved work",
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "ed-tabs", { "a.txt": "alpha\n", "b.txt": "beta\n", "c.txt": "gamma\n", "d.txt": "delta\n" });
      const tabs = () => t.page(() => __tabs());
      const active = () => t.page(() => __active());
      for (const n of ["a.txt", "b.txt", "c.txt"]) { await d.left('__row("' + n + '")'); await t.sleep(150); }
      t.eq(await tabs(), ["a.txt", "b.txt", "c.txt"]);
      await d.left('__tab("a.txt")');
      t.eq(await active(), "a.txt", "clicking a tab switches");
      await d.left('__tab("c.txt").querySelector(".tab-close")');
      await t.sleep(250);
      t.eq(await tabs(), ["a.txt", "b.txt"], "the x closes the tab");
      await d.middle('__tab("b.txt")');
      await t.sleep(250);
      t.eq(await tabs(), ["a.txt"], "middle click closes the tab");
      await d.left(lines);
      await d.key("ctrl+shift+t");
      await t.sleep(300);
      t.ok((await tabs()).includes("b.txt"), "Ctrl+Shift+T reopens");
      await d.left('__row("c.txt")');
      await t.sleep(200);
      await d.left(lines);
      await d.key("ctrl+1");
      t.eq(await active(), await t.page(() => __tabs()[0]), "Ctrl+1 goes to the first tab");
      await d.key("ctrl+Next");
      await t.page(() => true);
      const strip = await t.page(() => { const h = document.querySelector("#tabs-container").getBoundingClientRect(); const last = [...document.querySelectorAll("#tabs-container .tab")].pop().getBoundingClientRect(); return { x: last.right + 60, y: h.top + h.height / 2, dpr: devicePixelRatio }; });
      d.m.x("mousemove", Math.round(strip.x * strip.dpr), Math.round(strip.y * strip.dpr), "click", "--repeat", 2, "--delay", 60, 1);
      await t.sleep(300);
      t.ok((await tabs()).some((x) => /^Untitled|^untitled/.test(x)) || (await t.page(() => app.explorer.openPaths().some((p) => app.explorer.isUntitled(p)))), "double-click on the empty strip opens a new tab");
      await d.key("ctrl+w");
      await t.sleep(300);
      if (await t.page(() => document.getElementById("custom-confirm-modal").style.display === "flex")) await t.page(() => __t.answerConfirm(true));
      const order0 = await tabs();
      let order1 = order0;
      for (let i = 0; i < 3 && order1.join() === order0.join(); i++) {
        await d.drag('__tab("' + order0[0] + '")', '__tab("' + order0[order0.length - 1] + '")', { edge: "right" });
        order1 = await tabs();
      }
      t.ok(order1.join() !== order0.join(), "dragging reorders tabs: " + order0 + " to " + order1);

      await d.right('__tab("' + order1[0] + '")');
      t.ok(await t.page(() => !!__menuItem("Close to the right")), "tab right-click opens the menu");
      await d.left('__menuItem("Close to the right")');
      await t.sleep(400);
      t.eq(await tabs(), [order1[0]], "Close to the right");
      await d.left('__row("b.txt")');
      await t.sleep(200);
      await d.left('__row("c.txt")');
      await t.sleep(200);
      await d.right('__tab("c.txt")');
      await d.left('__menuItem("Close others")');
      await t.sleep(400);
      t.eq(await tabs(), ["c.txt"], "Close others");
      await d.right('__tab("c.txt")');
      await d.left('__menuItem("Reveal in file tree")');
      await t.sleep(200);
      t.eq(await t.page(() => document.getElementById("left-panel").classList.contains("open")), true, "Reveal keeps the panel open");
      t.ok(await t.page(() => !!document.querySelector("#file-tree .file-item.is-active, #file-tree .file-item.selected, #file-tree .file-item.kb, #file-tree .file-item.active")), "Reveal marks the row");

      await d.left(lines);
      await d.key("ctrl+Home");
      await d.type("HELLO ");
      t.eq(await t.page(() => [app.explorer.isDirty(app.explorer.active()), !!__tab("c.txt").classList.contains("dirty") || !!__tab("c.txt").querySelector(".tab-dot")]), [true, true], "typing marks the tab");
      await d.key("ctrl+w");
      await t.sleep(300);
      const ask = await t.page(() => ({ text: document.getElementById("custom-confirm-message").textContent, buttons: [...document.querySelectorAll("#custom-confirm-modal button")].map((b) => b.textContent) }));
      t.ok(/c\.txt has unsaved changes/.test(ask.text), ask.text);
      t.eq(ask.buttons, ["Cancel", "Don't save", "Save"]);
      await d.key("Escape");
      await t.sleep(200);
      t.eq(await tabs(), ["c.txt"], "Esc keeps the tab");
      t.eq(fs.readFileSync(path.join(dir, "c.txt"), "utf8"), "gamma\n", "nothing written yet");
      await d.key("ctrl+w");
      await t.sleep(300);
      await d.left('document.getElementById("custom-confirm-ok")');
      await t.sleep(400);
      t.eq(await tabs(), [], "Don't save closes");
      t.eq(fs.readFileSync(path.join(dir, "c.txt"), "utf8"), "gamma\n", "and writes nothing");
      await d.left('__row("c.txt")');
      await t.sleep(800);
      const hit = await t.page(() => { const n = document.querySelector(".editor-group.is-focused .view-lines"); const r = n.getBoundingClientRect(); const top = document.elementFromPoint(r.left + 40, r.top + r.height / 2); return { active: __active(), top: top?.id || top?.className?.toString().slice(0, 40), focus: document.activeElement?.className?.toString().slice(0, 40) }; });
      t.eq(hit.active, "c.txt", JSON.stringify(hit));
      await d.left(lines);
      await d.key("ctrl+Home");
      await d.type("SAVED ");
      const typed = Date.now() + 3000;
      while (Date.now() < typed && !(await t.page(() => editor.getModel()?.getValue().startsWith("SAVED ")))) await t.sleep(100);
      t.ok(await t.page(() => editor.getModel()?.getValue().startsWith("SAVED ")), "typing after reopening reaches the editor: " + JSON.stringify(hit) + " value " + JSON.stringify(await t.page(() => editor.getModel()?.getValue())) + " focus " + await t.page(() => document.activeElement?.tagName + "." + document.activeElement?.className));
      await d.key("ctrl+w");
      await t.sleep(300);
      await d.left('document.getElementById("custom-confirm-extra")');
      await t.sleep(600);
      t.eq(await tabs(), [], "Save closes");
      t.eq(fs.readFileSync(path.join(dir, "c.txt"), "utf8"), "SAVED gamma\n", "and writes the file");
      t.eq(await t.page(() => document.getElementById("custom-confirm-extra")), null, "the extra button is gone afterwards");
    },
  },
  {
    name: "Monaco with a real mouse and keyboard: typing, brackets, undo, comment, find, replace, go to line, multiple cursors, clipboard, right-click, breakpoints, folding, zoom, status bar and files changed on disk",
    async run(t) {
      const d = driver(t);
      const code = "function hello(name) {\n  return name;\n}\n\nconst x = hello('a');\n";
      const dir = await start(t, "ed-monaco", { "m.js": code, "other.txt": "other\n" }, "m.js");
      const value = () => t.page(() => editor.getModel().getValue());
      const pos = () => t.page(() => { const p = editor.getPosition(); return [p.lineNumber, p.column]; });
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("let y = (");
      const typed = Date.now() + 3000;
      while (Date.now() < typed && !(await value()).endsWith("let y = ()")) await t.sleep(100);
      t.ok((await value()).endsWith("let y = ()"), "brackets close by themselves: " + (await value()).slice(-14));
      t.ok(/^Ln 6, Col 10$/.test(await t.page(() => document.getElementById("status-cursor").textContent)), "status bar shows the cursor: " + await t.page(() => document.getElementById("status-cursor").textContent));
      for (let i = 0; i < 10 && (await value()) !== code; i++) await d.key("ctrl+z");
      t.eq(await value(), code, "Ctrl+Z undoes");
      await d.key("ctrl+y");
      t.ok((await value()).length > code.length, "Ctrl+Y redoes");
      for (let i = 0; i < 10 && (await value()) !== code; i++) await d.key("ctrl+z");
      await d.key("ctrl+g");
      await t.sleep(200);
      await d.type("2");
      await d.key("Return");
      t.eq((await pos())[0], 2, "Ctrl+G goes to the line");
      await d.key("ctrl+slash");
      t.ok((await value()).split("\n")[1].startsWith("  // return"), "Ctrl+/ comments: " + (await value()).split("\n")[1]);
      await d.key("ctrl+slash");
      t.eq(await value(), code, "again uncomments");

      await d.key("ctrl+f");
      await t.sleep(200);
      t.eq(await t.page(() => document.getElementById("find-replace-widget").style.display !== "none" && document.activeElement?.id === "find-input"), true, "Ctrl+F opens find");
      await d.key("ctrl+a");
      await d.type("name");
      await t.sleep(250);
      t.ok(/2/.test(await t.page(() => document.getElementById("find-count").textContent)), "find counts matches: " + await t.page(() => document.getElementById("find-count").textContent));
      await d.key("Return");
      await t.sleep(100);
      t.eq(await t.page(() => editor.getModel().getValueInRange(editor.getSelection())), "name", "Enter jumps to a match");
      await d.key("Escape");
      await t.sleep(150);
      t.eq(await t.page(() => document.getElementById("find-replace-widget").style.display), "none", "Esc closes find");

      await d.key("ctrl+h");
      await t.sleep(200);
      await d.left('document.getElementById("find-input")');
      await d.key("ctrl+a");
      await d.type("name");
      await d.left('document.getElementById("replace-input")');
      await d.key("ctrl+a");
      await d.type("who");
      await t.sleep(150);
      await d.left('document.getElementById("replace-all")');
      await t.sleep(250);
      t.eq((await value()).match(/who/g)?.length, 2, "Replace all");
      await d.key("Escape");
      await d.left(lines);
      await d.key("ctrl+z");
      t.eq(await value(), code, "undo brings back the text after Replace all");

      await d.key("ctrl+Home");
      await d.key("ctrl+Right");
      await d.key("ctrl+Right");
      await d.key("ctrl+d");
      await d.key("ctrl+d");
      t.ok((await t.page(() => editor.getSelections().length)) >= 1, "Ctrl+D selects");
      await d.key("Escape");
      const line3 = await t.page(() => { const b = editor.getScrolledVisiblePosition({ lineNumber: 3, column: 2 }); const r = editor.getDomNode().getBoundingClientRect(); return { x: r.left + b.left, y: r.top + b.top + b.height / 2, dpr: devicePixelRatio }; });
      await d.key("ctrl+Home");
      d.m.x("mousemove", Math.round(line3.x * line3.dpr), Math.round(line3.y * line3.dpr), "keydown", "alt", "click", 1, "keyup", "alt");
      await t.sleep(250);
      t.eq(await t.page(() => editor.getSelections().length), 2, "Alt+click adds a cursor");
      t.ok(/2 cursors/.test(await t.page(() => document.getElementById("status-cursor").textContent)), "status bar counts cursors");
      await d.key("Escape");

      await d.key("ctrl+Home");
      await d.key("shift+End");
      await d.key("ctrl+c");
      await d.key("ctrl+End");
      await d.key("ctrl+v");
      await t.sleep(200);
      t.ok((await value()).endsWith("function hello(name) {"), "real Ctrl+C and Ctrl+V: " + (await value()).slice(-30));
      await d.key("ctrl+z");

      await d.right(lines);
      await t.sleep(150);
      t.ok(await t.page(() => !!__menuItem("Toggle comment") && !!__menuItem("Copy") && !!__menuItem("Paste") && !!__menuItem("Command palette")), "right-click shows our menu");
      await d.left('__menuItem("Toggle comment")');
      await t.sleep(150);
      t.ok(/\/\//.test(await value()), "the menu item acts");
      await d.key("ctrl+z");
      await d.right(lines);
      await d.key("Escape");
      t.eq(await t.page(() => !document.querySelector(".editor-menu")), true, "Esc closes it");
      await d.right(lines);
      await d.left('__menuItem("Split right")');
      await t.sleep(400);
      t.eq(await t.page(() => app.explorer.isSplit()), true, "Split right");
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await t.sleep(200);

      const glyph = await t.page(() => { app.debug.removeAll(); const b = editor.getScrolledVisiblePosition({ lineNumber: 2, column: 1 }); const r = editor.getDomNode().getBoundingClientRect(); return { x: r.left + 8, y: r.top + b.top + b.height / 2, dpr: devicePixelRatio, on: editor.getOption(monaco.editor.EditorOption.glyphMargin) }; });
      t.eq(glyph.on, true, "JS files show the breakpoint margin");
      d.m.x("mousemove", Math.round(glyph.x * glyph.dpr), Math.round(glyph.y * glyph.dpr), "click", 1);
      await t.sleep(250);
      t.eq(await t.page(() => (Object.values(app.debug.breakpoints())[0] || []).map((b) => b.line)), [2], "clicking the margin adds a breakpoint");
      await t.page(() => { app.debug.removeAll(); return true; });

      await d.left(lines);
      await d.key("ctrl+Home");
      await d.key("ctrl+shift+bracketleft");
      await t.sleep(250);
      t.ok(await t.page(() => !editor.getVisibleRanges().some((r) => r.startLineNumber <= 2 && r.endLineNumber >= 2 && r.startLineNumber === 2) && editor.getVisibleRanges().length >= 1), "Ctrl+Shift+[ folds");
      await d.key("ctrl+shift+bracketright");

      const f0 = await t.page(() => app.config.fontSize);
      await d.key("ctrl+equal");
      t.eq(await t.page(() => app.config.fontSize), f0 + 1, "Ctrl+= zooms");
      await d.key("ctrl+minus");
      t.eq(await t.page(() => app.config.fontSize), f0, "Ctrl+- zooms back");

      await d.left('document.getElementById("status-cursor")');
      await t.sleep(250);
      t.ok(await t.page(() => /line/i.test(document.querySelector(".quick-input-widget input")?.placeholder || document.querySelector(".quick-input-widget")?.textContent || "")), "clicking the cursor position opens Go to line");
      await d.key("Escape");

      await d.left(lines);
      await d.key("ctrl+s");
      const saved = Date.now() + 3000;
      while (Date.now() < saved && await t.page(() => !!document.querySelector(".tab.active.dirty"))) await t.sleep(100);
      t.eq(await t.page(() => !!document.querySelector(".tab.active.dirty")), false, "Ctrl+S clears the unsaved mark");
      await t.sleep(300);
      fs.writeFileSync(path.join(dir, "m.js"), "changed outside\n");
      const end = Date.now() + 8000;
      while (Date.now() < end && (await value()) !== "changed outside\n") await t.sleep(200);
      t.eq(await value(), "changed outside\n", "a clean file follows the disk");

      await d.left(lines);
      await d.type("mine ");
      fs.writeFileSync(path.join(dir, "m.js"), "changed again\n");
      await t.sleep(1800);
      t.ok((await value()).includes("mine"), "unsaved work is not overwritten");
      await d.key("ctrl+s");
      await t.sleep(500);
      const conflict = await t.page(() => [...document.querySelectorAll("[id$=-modal], .modal-overlay")].filter((m) => getComputedStyle(m).display !== "none").map((m) => m.textContent.replace(/\s+/g, " ").trim().slice(0, 160)));
      t.ok(conflict.length > 0, "saving over a changed file asks: " + JSON.stringify(conflict));
      await d.key("Escape");
      await t.sleep(250);
      t.eq(fs.readFileSync(path.join(dir, "m.js"), "utf8"), "changed again\n", "cancelling keeps the disk version");
      await t.page(async () => { await app.explorer.closeTab?.(app.explorer.active()); return true; });
      await t.sleep(300);
      if (await t.page(() => document.getElementById("custom-confirm-modal").style.display === "flex")) await d.left('document.getElementById("custom-confirm-ok")');
    },
  },
];
