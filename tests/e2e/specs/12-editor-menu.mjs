async function fresh(t, dir) {
  await t.page(async (dir) => {
    await __t.openFolder(dir);
    if (app.explorer.isSplit()) app.explorer.joinGroups();
    await __t.closeAll();
    return true;
  }, dir);
}

export default [
  {
    name: "right-click in the editor opens our menu instead of Monaco's",
    async run(t) {
      const dir = t.dir("open", { "a.js": "const alpha = 1;\nconsole.log(alpha);\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/a.js");
        await __t.sleep(200);
        const lines = editor.getDomNode().querySelector(".view-lines");
        const box = editor.getDomNode().getBoundingClientRect();
        const at = editor.getScrolledVisiblePosition({ lineNumber: 2, column: 5 });
        const x = box.left + at.left, y = box.top + at.top + at.height / 2;
        lines.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2, clientX: x, clientY: y }));
        lines.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y }));
        await __t.sleep(150);
        const menu = document.querySelector(".context-menu.editor-menu");
        const out = {
          ours: !!menu,
          monaco: !!document.querySelector(".monaco-menu-container .monaco-menu"),
          labels: [...(menu?.querySelectorAll(".menu-item > span:not(.menu-key)") || [])].map((s) => s.textContent),
          line: editor.getPosition().lineNumber,
        };
        document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        await __t.sleep(50);
        out.closed = !document.querySelector(".context-menu.editor-menu");
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r.ours, true);
      t.eq(r.monaco, false);
      t.eq(r.line, 2);
      for (const l of ["Cut", "Copy", "Paste", "Toggle comment", "Add breakpoint", "Split right", "Command palette"]) t.ok(r.labels.includes(l), l + " missing: " + JSON.stringify(r.labels));
      t.eq(r.closed, true);
    },
  },
  {
    name: "menu items act on the editor: copy, paste, comment and breakpoint",
    async run(t) {
      const dir = t.dir("act", { "b.txt": "let x = 1;\nlet y = 2;\n", "c.js": "let x = 1;\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        const pick = async (label) => {
          app.editorMenu.atCursor();
          await __t.sleep(80);
          const row = [...document.querySelectorAll(".editor-menu .menu-item")].find((r) => r.querySelector("span")?.textContent === label);
          if (!row) { app.editorMenu.close(); return false; }
          row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
          await __t.sleep(250);
          return true;
        };
        await app.openFile(dir + "/b.txt");
        app.debug.removeAll();
        editor.focus();
        editor.setSelection(new monaco.Range(1, 5, 1, 6));
        const copied = await pick("Copy");
        editor.setPosition({ lineNumber: 2, column: 11 });
        const pasted = await pick("Paste");
        const afterPaste = editor.getModel().getLineContent(2);
        editor.setSelection(new monaco.Range(2, 1, 2, 4));
        await pick("Cut");
        const afterCut = editor.getModel().getLineContent(2);
        editor.setPosition({ lineNumber: 2, column: 1 });
        await pick("Paste");
        const afterCutPaste = editor.getModel().getLineContent(2);
        editor.setPosition({ lineNumber: 1, column: 1 });
        await app.explorer.close(dir + "/b.txt", { force: true });
        await app.openFile(dir + "/c.js");
        editor.focus();
        await pick("Toggle comment");
        const afterComment = editor.getModel().getLineContent(1);
        await pick("Add breakpoint");
        const bps = app.debug.breakpoints()[dir + "/c.js"]?.map((b) => b.line);
        app.editorMenu.atCursor();
        await __t.sleep(80);
        const second = [...document.querySelectorAll(".editor-menu .menu-item span")].map((s) => s.textContent).includes("Remove breakpoint");
        __t.key({ key: "Escape" });
        await __t.sleep(50);
        const closedByEsc = !app.editorMenu.isOpen();
        app.debug.removeAll();
        await __t.closeAll();
        return { copied, pasted, afterPaste, afterCut, afterCutPaste, afterComment, bps, second, closedByEsc };
      }, dir);
      t.eq(r.copied, true);
      t.eq(r.pasted, true);
      t.eq(r.afterPaste, "let y = 2;x");
      t.eq(r.afterCut, " y = 2;x");
      t.eq(r.afterCutPaste, "let y = 2;x");
      t.eq(r.afterComment, "// let x = 1;");
      t.eq(r.bps, [1]);
      t.eq(r.second, true);
      t.eq(r.closedByEsc, true);
    },
  },
  {
    name: "Shift+F10 opens the menu at the cursor and arrow keys plus Enter run an item",
    async run(t) {
      const dir = t.dir("keys", { "c.txt": "one\ntwo\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/c.txt");
        editor.focus();
        editor.setPosition({ lineNumber: 1, column: 1 });
        const ta = editor.getDomNode().querySelector("textarea");
        ta.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", code: "F10", keyCode: 121, shiftKey: true, bubbles: true, cancelable: true }));
        await __t.sleep(100);
        const opened = app.editorMenu.isOpen();
        const labels = app.editorMenu.items().filter(Boolean);
        const target = labels.indexOf("Split right");
        for (let i = 0; i <= target; i++) __t.key({ key: "ArrowDown" });
        __t.key({ key: "Enter" });
        await __t.sleep(250);
        const out = { opened, target, split: app.explorer.isSplit(), closed: !app.editorMenu.isOpen() };
        if (app.explorer.isSplit()) app.explorer.joinGroups();
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r.opened, true);
      t.ok(r.target >= 0, "Split right not offered");
      t.eq(r.split, true);
      t.eq(r.closed, true);
    },
  },
];
