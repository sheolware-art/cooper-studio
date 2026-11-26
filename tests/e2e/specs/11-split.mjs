import path from "node:path";

const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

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
    name: "the toolbar split button opens the split and closes it again",
    async run(t) {
      const dir = t.dir("button", { "a.txt": "a\n", "b.txt": "b\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/a.txt");
        await app.openFile(dir + "/b.txt");
        const btn = document.getElementById("btn-split");
        const before = btn.classList.contains("active");
        btn.click();
        await __t.sleep(200);
        const opened = { split: app.explorer.isSplit(), active: btn.classList.contains("active"), right: app.explorer.layout()[1]?.paths.map((p) => p.split("/").pop()) };
        btn.click();
        await __t.sleep(200);
        const closed = { split: app.explorer.isSplit(), active: btn.classList.contains("active"), left: app.explorer.layout()[0].paths.map((p) => p.split("/").pop()) };
        await __t.closeAll();
        return { before, opened, closed };
      }, dir);
      t.eq(r.before, false);
      t.eq(r.opened, { split: true, active: true, right: ["b.txt"] });
      t.eq(r.closed, { split: false, active: false, left: ["a.txt", "b.txt"] });
    },
  },
  {
    name: "Ctrl+\\ opens the file on the right and both sides edit the same document",
    async run(t) {
      const dir = t.dir("same", { "a.txt": "alpha\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/a.txt");
        editor.focus();
        __t.key({ key: "\\", code: "Backslash", ctrlKey: true });
        await __t.until(() => app.explorer.isSplit(), 3000);
        const eds = app.editors();
        eds[1].executeEdits("test", [{ range: new monaco.Range(1, 1, 1, 1), text: "SAG " }]);
        await __t.sleep(100);
        const out = {
          split: app.explorer.isSplit(),
          editors: eds.length,
          focused: app.explorer.focusedGroup(),
          layout: app.explorer.layout(),
          left: eds[0].getModel().getValue(),
          sameModel: eds[0].getModel() === eds[1].getModel(),
          dirty: [...document.querySelectorAll("#tab-row .tab.dirty")].length,
        };
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r.split, true);
      t.eq(r.editors, 2);
      t.eq(r.focused, 1);
      t.eq(r.layout.map((g) => g.paths.map((p) => path.basename(p))), [["a.txt"], ["a.txt"]]);
      t.eq(r.left, "SAG alpha\n");
      t.eq(r.sameModel, true);
      t.eq(r.dirty, 2);
    },
  },
  {
    name: "each side shows its own file and the status bar follows the focused side",
    async run(t) {
      const dir = t.dir("own", { "a.js": "const a = 1;\n", "b.py": "b = 2\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/a.js");
        app.explorer.split();
        await app.openFile(dir + "/b.py");
        const lang = () => document.getElementById("status-lang").textContent;
        await __t.until(() => lang() === "PYTHON", 3000);
        const right = { active: app.explorer.active(), lang: lang() };
        app.editors()[0].focus();
        await __t.until(() => lang() === "JAVASCRIPT" && app.explorer.focusedGroup() === 0, 3000);
        const left = { active: app.explorer.active(), lang: lang(), focused: app.explorer.focusedGroup() };
        const models = app.editors().map((e) => e.getModel().getLanguageId());
        await __t.closeAll();
        return { right, left, models, layout: app.explorer.layout().length };
      }, dir);
      t.eq(path.basename(r.right.active), "b.py");
      t.eq(r.right.lang, "PYTHON");
      t.eq(path.basename(r.left.active), "a.js");
      t.eq(r.left.lang, "JAVASCRIPT");
      t.eq(r.left.focused, 0);
      t.eq(r.models, ["javascript", "python"]);
      t.eq(r.layout, 1);
    },
  },
  {
    name: "closing a tab on one side keeps the file open on the other, and the right side closes when empty",
    async run(t) {
      const dir = t.dir("close", { "a.txt": "a\n", "b.txt": "b\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/a.txt");
        app.explorer.split();
        await app.openFile(dir + "/b.txt");
        editor.focus();
        __t.key({ key: "w", ctrlKey: true });
        await __t.sleep(200);
        const afterW = { layout: app.explorer.layout().map((g) => g.paths.length), open: app.explorer.openPaths().length };
        app.explorer.focusOther();
        await app.explorer.closeTab(app.explorer.active(), 1);
        await __t.sleep(200);
        const afterClose = { layout: app.explorer.layout().map((g) => g.paths.map((p) => p.split("/").pop())), split: app.explorer.isSplit(), editors: app.editors().length, open: app.explorer.openPaths().map((p) => p.split("/").pop()) };
        await __t.closeAll();
        return { afterW, afterClose };
      }, dir);
      t.eq(r.afterW, { layout: [1, 1], open: 1 });
      t.eq(r.afterClose.split, false);
      t.eq(r.afterClose.editors, 1);
      t.eq(r.afterClose.layout, [["a.txt"]]);
      t.eq(r.afterClose.open, ["a.txt"]);
    },
  },
  {
    name: "a tab moves to the other side by command and by dragging, and the split joins back",
    async run(t) {
      const dir = t.dir("move", { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        for (const f of ["a.txt", "b.txt", "c.txt"]) await app.openFile(dir + "/" + f);
        app.explorer.moveToOther();
        await __t.sleep(150);
        const names = () => app.explorer.layout().map((g) => g.paths.map((p) => p.split("/").pop()));
        const moved = names();
        const leftTab = document.querySelector('#tab-row .tab-strip[data-group="0"] .tab[data-path$="a.txt"]');
        const rightTabs = document.querySelector('#tab-row .tab-strip[data-group="1"] .tabs');
        const dt = new DataTransfer();
        leftTab.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
        rightTabs.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
        rightTabs.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
        leftTab.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
        await __t.sleep(200);
        const dragged = names();
        app.explorer.joinGroups();
        await __t.sleep(150);
        const joined = { layout: names(), split: app.explorer.isSplit() };
        await __t.closeAll();
        return { moved, dragged, joined };
      }, dir);
      t.eq(r.moved, [["a.txt", "b.txt"], ["c.txt"]]);
      t.eq(r.dragged, [["b.txt"], ["c.txt", "a.txt"]]);
      t.eq(r.joined.split, false);
      t.eq(r.joined.layout[0].sort(), ["a.txt", "b.txt", "c.txt"]);
    },
  },
  {
    name: "a preview on one side does not lock the editor on the other",
    async run(t) {
      const dir = t.dir("preview", { "nokta.png": PNG_1x1, "not.txt": "metin\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/nokta.png");
        await __t.until(() => document.querySelector('.editor-group[data-group="0"] .viewer img'), 6000);
        app.explorer.split();
        await app.openFile(dir + "/not.txt");
        await __t.sleep(300);
        const panes = [...document.querySelectorAll(".editor-group")].map((p) => {
          const v = p.querySelector(".viewer");
          return !!v && !v.hidden;
        });
        const readOnly = app.editors().map((e) => e.getOption(monaco.editor.EditorOption.readOnly));
        await __t.closeAll();
        return { panes, readOnly };
      }, dir);
      t.eq(r.panes, [true, false]);
      t.eq(r.readOnly, [true, false]);
    },
  },
  {
    name: "the split layout comes back after the app reloads",
    async run(t) {
      const dir = t.dir("session", { "a.txt": "a\n", "b.txt": "b\n" });
      await fresh(t, dir);
      await t.page(async (dir) => {
        await app.openFile(dir + "/a.txt");
        app.explorer.split();
        await app.openFile(dir + "/b.txt");
        app.explorer.saveSession();
        await __t.sleep(600);
        setTimeout(() => location.reload(), 50);
        return true;
      }, dir);
      await t.sleep(2500);
      await t.reconnect();
      const r = await t.page(async (dir) => {
        await __t.until(() => app.explorer.root() === dir && app.explorer.isSplit(), 15000);
        await __t.sleep(300);
        const out = { split: app.explorer.isSplit(), layout: app.explorer.layout().map((g) => ({ paths: g.paths.map((p) => p.split("/").pop()), active: g.active && g.active.split("/").pop() })) };
        if (app.explorer.isSplit()) app.explorer.joinGroups();
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r.split, true);
      t.eq(r.layout, [{ paths: ["a.txt"], active: "a.txt" }, { paths: ["a.txt", "b.txt"], active: "b.txt" }]);
    },
  },
];
