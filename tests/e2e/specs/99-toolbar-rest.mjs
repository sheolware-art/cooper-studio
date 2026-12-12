import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(120);
  }
  return null;
}

const TEXT = "hen Hen hen\nthe henhouse\nHEN hen\n";

export default [
  {
    name: "toolbar leftovers with a real mouse: every button of the editor's find box (match case, whole word, regex, clear, next, previous, replace, replace all, close) and the tab strip's scroll arrows",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const files = { "farm.txt": TEXT };
      for (let i = 0; i < 24; i++) files["file-with-a-long-name-" + String(i).padStart(2, "0") + ".txt"] = "x\n";
      const dir = t.dir("toolbar-rest", files);
      await t.page(pageHelpers);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        if (app.explorer.isSplit()) app.explorer.joinGroups();
        await app.openFile(p + "/farm.txt");
        return true;
      }, dir);
      await t.sleep(1200);
      const state = () => t.page(() => ({
        count: document.getElementById("find-count").textContent.trim(),
        sel: editor.getModel().getValueInRange(editor.getSelection()),
        pos: [editor.getSelection().startLineNumber, editor.getSelection().startColumn],
      }));

      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+f");
      t.ok(await until(t, () => document.getElementById("find-replace-widget").style.display !== "none" && document.activeElement?.id === "find-input"), "Ctrl+F opens the find box with the cursor in it");
      await t.page(() => { for (const id of ["find-case", "find-word", "find-regex"]) { const b = document.getElementById(id); if (b?.classList.contains("is-on")) b.click(); } document.getElementById("find-input").focus(); return true; });
      await d.type("hen");
      await t.sleep(400);
      t.eq((await state()).count, "1/6", "six matches of any case");
      await d.left('document.getElementById("find-case")');
      await t.sleep(300);
      t.eq((await state()).count, "1/4", "Match case keeps four");
      t.ok(await t.page(() => document.getElementById("find-case").classList.contains("is-on")), "and lights up");
      await d.left('document.getElementById("find-word")');
      await t.sleep(300);
      t.eq((await state()).count, "1/3", "Whole word drops henhouse");
      await d.left('document.getElementById("find-case")');
      await d.left('document.getElementById("find-word")');
      await t.sleep(300);
      t.eq((await state()).count, "1/6", "both off again");

      await d.left('document.getElementById("find-next")');
      await t.sleep(200);
      const second = await state();
      t.ok(second.count === "2/6" && second.pos[0] === 1 && second.pos[1] === 5, "Next goes to the second match: " + JSON.stringify(second));
      await d.left('document.getElementById("find-next")');
      await d.left('document.getElementById("find-next")');
      await t.sleep(200);
      t.ok((await state()).pos[0] === 2, "and on to the next line");
      await d.left('document.getElementById("find-prev")');
      await t.sleep(200);
      t.eq((await state()).count, "3/6", "Previous goes back");

      await d.left('document.getElementById("find-regex")');
      await t.page(() => { const i = document.getElementById("find-input"); i.value = ""; i.focus(); return true; });
      await d.type("h[e]n\\b");
      await t.sleep(400);
      t.eq((await state()).count, "1/5", "a regular expression finds five");
      await d.left('document.getElementById("find-regex")');
      await t.sleep(200);

      await d.left('document.getElementById("find-clear")');
      await t.sleep(200);
      t.ok(await t.page(() => document.getElementById("find-input").value === "" && document.getElementById("find-count").textContent.trim() === ""), "Clear empties the box: " + JSON.stringify(await state()));

      await t.page(() => { const i = document.getElementById("find-input"); i.focus(); return true; });
      await d.type("HEN");
      await d.left('document.getElementById("find-case")');
      await t.sleep(300);
      await t.page(() => { const r = document.getElementById("replace-input"); if (!r.offsetParent) window.ui.showReplace(); r.value = ""; return true; });
      await d.left('document.getElementById("replace-input")');
      await d.type("Rooster");
      await d.left('document.getElementById("replace-one")');
      await t.sleep(300);
      t.eq(await t.page(() => editor.getModel().getLineContent(3)), "Rooster hen", "Replace changes the current match");
      await d.left('document.getElementById("replace-clear")');
      t.eq(await t.page(() => document.getElementById("replace-input").value), "", "the replace box clears");
      await d.left('document.getElementById("find-case")');
      await t.page(() => { const i = document.getElementById("find-input"); i.value = "hen"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
      await d.left('document.getElementById("replace-input")');
      await d.type("cow");
      await d.left('document.getElementById("replace-all")');
      await t.sleep(400);
      t.eq(await t.page(() => editor.getValue()), "cow cow cow\nthe cowhouse\nRooster cow\n", "Replace all changes every match");
      await d.left('document.getElementById("find-close")');
      await t.sleep(200);
      t.ok(await t.page(() => document.getElementById("find-replace-widget").style.display === "none" && !document.querySelector(".cooper-find")), "Close hides the box and its marks");
      await t.page(() => { editor.trigger("t", "undo"); editor.trigger("t", "undo"); editor.trigger("t", "undo"); editor.setValue(editor.getValue()); return true; });

      await t.page(async (p) => {
        await __t.closeAll();
        for (let i = 0; i < 24; i++) await app.openFile(p + "/file-with-a-long-name-" + String(i).padStart(2, "0") + ".txt");
        await app.openFile(p + "/file-with-a-long-name-00.txt");
        return true;
      }, dir);
      await t.sleep(600);
      const strip = () => t.page(() => { const s = document.querySelector("#tab-row .tab-strip"); const tabs = s.querySelector(".tabs"); return { over: s.classList.contains("tabs-overflow"), left: Math.round(tabs.scrollLeft), max: tabs.scrollWidth - tabs.clientWidth, prev: s.querySelector(".tab-nav-btn.left").disabled, next: s.querySelector(".tab-nav-btn.right").disabled }; });
      await t.page(() => { const tabs = document.querySelector("#tab-row .tab-strip .tabs"); tabs.scrollLeft = 0; window.ui.refreshTabArrows(); return true; });
      await t.sleep(300);
      const a = await strip();
      t.ok(a.over && a.left === 0 && a.prev && !a.next, "many tabs show the arrows, the left one off at the start: " + JSON.stringify(a));
      await d.left('document.querySelector("#tab-row .tab-strip .tab-nav-btn.right")');
      await t.sleep(600);
      const b = await strip();
      t.ok(b.left > 100 && !b.prev, "the right arrow scrolls the tabs: " + JSON.stringify(b));
      await d.left('document.querySelector("#tab-row .tab-strip .tab-nav-btn.left")');
      await t.sleep(600);
      const c = await strip();
      t.ok(c.left < b.left, "the left arrow scrolls back: " + JSON.stringify(c));
      await t.page(() => __t.closeAll().then(() => true));

    },
  },
  {
    name: "toolbar leftovers with a real mouse: the maximize button toggles the window and its tooltip",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      await t.page(pageHelpers);
      const maxed = () => t.page(() => window.__TAURI__.window.getCurrentWindow().isMaximized());
      const before = await maxed();
      await d.left('document.getElementById("btn-max")');
      await t.sleep(800);
      const mid = await maxed();
      const title = await t.page(() => document.getElementById("btn-max").title);
      await d.left('document.getElementById("btn-max")');
      await t.sleep(800);
      const after = await maxed();
      if (before === mid) t.skip("this display has no window manager, so maximize cannot change anything");
      t.ok(mid !== before && after === before, "the maximize button toggles: " + JSON.stringify({ before, mid, after }));
      t.eq(title, mid ? "Restore" : "Maximize", "and its tooltip says what the next click does");
    },
  },
];
