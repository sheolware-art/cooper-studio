import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers, realMouse } from "../realmouse.mjs";

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

export default [
  {
    name: "editor extras with a real keyboard and mouse: Alt+Left/Right go back and forward after a jump and across files, Revert throws away unsaved edits but Ctrl+Z brings them back, Ctrl+Tab opens the most recent tab, pinned tabs stay first and resist closing, F1 opens the command palette, and preview tabs are replaced by the next single click",
    async run(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const m = realMouse(t);
      const body = "function hen() { return 1; }\n" + Array.from({ length: 40 }, (_, i) => "const x" + i + " = " + i + ";").join("\n") + "\nhen();\n";
      const dir = t.dir("editor-more", { "a.js": body, "b.txt": "bee\n", "c.txt": "sea\n", "d.txt": "dee\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        app.updateConfig("previewTabs", false);
        const __rp = document.getElementById("right-panel"); if (__rp?.classList.contains("open")) ui.togglePanel(__rp.dataset.view || "settings"); if (app.explorer.isSplit()) app.explorer.joinGroups(); await __t.openFolder(p); ui.showLeft("explorer");
        await __t.closeAll();
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        await app.openFile(p + "/a.js");
        return true;
      }, dir);
      await t.sleep(1200);
      const pos = () => t.page(() => ({ file: (app.explorer.active() || "").split("/").pop(), line: editor.getPosition().lineNumber }));
      const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
      const tabs = () => t.page(() => [...document.querySelectorAll(".editor-group.is-focused, #tab-row")].length && [...document.querySelectorAll('#tab-row .tab-strip[data-group="0"] .tab')].map((x) => x.querySelector(".tab-name").textContent + (x.classList.contains("is-pinned") ? "*" : "") + (x.classList.contains("is-preview") ? "~" : "")));

      await d.left(lines);
      await t.page(() => { editor.setPosition({ lineNumber: 42, column: 2 }); editor.revealLine(42); editor.focus(); return true; });
      await t.sleep(300);
      await d.key("F12");
      t.ok(await until(t, () => editor.getPosition().lineNumber === 1, 5000), "F12 jumps to the definition");
      await d.key("alt+Left");
      await t.sleep(400);
      t.eq((await pos()).line, 42, "Alt+Left goes back to where you were");
      await d.key("alt+Right");
      await t.sleep(400);
      t.eq((await pos()).line, 1, "Alt+Right goes forward again");

      await t.page(async (p) => { await app.openFile(p + "/b.txt"); return true; }, dir);
      await t.sleep(400);
      await d.key("alt+Left");
      await t.sleep(600);
      t.eq((await pos()).file, "a.js", "Alt+Left also goes back to the previous file");
      await d.key("alt+Right");
      await t.sleep(600);
      t.eq((await pos()).file, "b.txt", "and Alt+Right returns");

      await d.left(lines);
      await d.key("End");
      await d.type(" typed");
      await t.sleep(300);
      t.ok(await t.page(() => app.explorer.isDirty(app.explorer.active())), "the file has unsaved changes");
      await t.page(() => { window.__realConfirm = window.ui.confirm; window.ui.confirm = async () => true; return true; });
      await d.key("F1");
      await t.sleep(400);
      t.ok(await t.page(() => document.activeElement?.id === "command-palette-input"), "F1 opens the command palette");
      await d.type("Revert file");
      await t.sleep(300);
      await d.key("Return");
      await t.sleep(800);
      await t.page(() => { window.ui.confirm = window.__realConfirm; return true; });
      t.ok(await t.page(() => editor.getValue() === "bee\n" && !app.explorer.isDirty(app.explorer.active())), "Revert puts the saved text back and the tab is clean");
      await d.left(lines);
      await d.key("ctrl+z");
      await t.sleep(300);
      t.ok(await t.page(() => / typed/.test(editor.getValue())), "Ctrl+Z brings the thrown-away edit back: " + JSON.stringify(await t.page(() => ({ v: editor.getValue(), can: editor.getModel().canUndo(), f: document.activeElement?.className, file: app.explorer.active() }))));
      await t.page(() => { app.explorer.reload?.([app.explorer.active()], { force: true }); return true; });
      await t.sleep(400);

      await t.page(async (p) => { await app.openFile(p + "/c.txt"); await app.openFile(p + "/d.txt"); await app.openFile(p + "/a.js"); return true; }, dir);
      await t.sleep(400);
      await d.key("ctrl+Tab");
      await t.sleep(500);
      t.eq((await pos()).file, "d.txt", "Ctrl+Tab opens the tab used just before");
      m.x("keydown", "ctrl");
      m.x("key", "Tab");
      await t.sleep(250);
      const shown = await t.page(() => app.tabSwitcher());
      m.x("key", "Tab");
      await t.sleep(250);
      m.x("keyup", "ctrl");
      await t.sleep(500);
      t.ok(shown && shown.list.slice(0, 3).join(",") === "d.txt,a.js,c.txt", "holding Ctrl shows the recent list: " + JSON.stringify(shown));
      t.eq((await pos()).file, "c.txt", "Tab twice and letting go opens the third most recent");

      await d.right('[...document.querySelectorAll("#tab-row .tab")].find((x) => x.querySelector(".tab-name").textContent === "b.txt")');
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((n) => n.textContent.trim() === "Pin")');
      await t.sleep(300);
      let tl = await tabs();
      t.eq(tl[0], "b.txt*", "a pinned tab moves to the front and is marked: " + JSON.stringify(tl));
      await d.middle?.('[...document.querySelectorAll("#tab-row .tab")].find((x) => x.querySelector(".tab-name").textContent === "b.txt")');
      await t.page(async (p) => { await app.openFile(p + "/b.txt"); return true; }, dir);
      await d.left(lines);
      await d.key("ctrl+w");
      await t.sleep(400);
      t.ok((await tabs()).includes("b.txt*"), "Ctrl+W does not close a pinned tab");
      await d.right('[...document.querySelectorAll("#tab-row .tab")].find((x) => x.querySelector(".tab-name").textContent === "a.js")');
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((n) => n.textContent.trim() === "Close all")');
      await t.sleep(800);
      tl = await tabs();
      t.eq(tl, ["b.txt*"], "Close all keeps the pinned tab");
      await d.left('[...document.querySelectorAll("#tab-row .tab")].find((x) => x.querySelector(".tab-name").textContent === "b.txt").querySelector(".tab-close")');
      await t.sleep(300);
      t.eq(await tabs(), ["b.txt"], "the lock button unpins it");

      await t.page(() => { app.updateConfig("previewTabs", true); return true; });
      const row = (name) => `[...document.querySelectorAll("#file-tree .file-item")].find((r) => r.querySelector(".file-label")?.textContent === ${JSON.stringify(name)})`;
      await d.left(row("c.txt"));
      await t.sleep(600);
      t.eq(await tabs(), ["b.txt", "c.txt~"], "a single click opens a preview tab");
      await d.left(row("d.txt"));
      await t.sleep(600);
      t.eq(await tabs(), ["b.txt", "d.txt~"], "the next single click replaces the preview");
      await d.double(row("d.txt"));
      await t.sleep(600);
      t.eq(await tabs(), ["b.txt", "d.txt"], "a double click keeps it");
      await d.left(row("c.txt"));
      await t.sleep(600);
      await d.left(lines);
      await d.type("x");
      await t.sleep(300);
      t.eq(await tabs(), ["b.txt", "d.txt", "c.txt"], "editing a preview keeps it too");
      await t.page(() => { app.updateConfig("previewTabs", false); return true; });
      await t.page(async () => { for (const p of app.explorer.openPaths()) if (app.explorer.isDirty(p)) { await app.openFile(p); await app.saveFile(); } for (const p of app.explorer.openPaths()) if (app.isPinned?.(p)) app.togglePin(p); return true; });
    },
  },
];
