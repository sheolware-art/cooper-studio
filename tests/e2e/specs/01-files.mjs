import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "editing and saving keeps CRLF line endings",
    async run(t) {
      const dir = t.dir("crlf", { "notes.txt": "alpha\r\nbeta\r\n" });
      const eol = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/notes.txt");
        editor.executeEdits("test", [{ range: new monaco.Range(1, 1, 1, 1), text: "X" }]);
        await app.saveFile();
        await __t.sleep(200);
        return editor.getModel().getEOL();
      }, dir);
      t.eq(eol, "\r\n");
      t.eq(t.read(path.join(dir, "notes.txt")), "Xalpha\r\nbeta\r\n");
    },
  },
  {
    name: "a Windows-1254 file is read and written back in Windows-1254",
    async run(t) {
      const dir = t.dir("cp1254", { "eski.txt": Buffer.from([0xe7, 0xf0, 0xfd, 0xfe, 0x0a]) });
      const seen = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/eski.txt");
        const text = editor.getModel().getValue();
        const enc = app.explorer.encodingOf(dir + "/eski.txt");
        editor.executeEdits("test", [{ range: new monaco.Range(1, 5, 1, 5), text: "ö" }]);
        await app.saveFile();
        await __t.sleep(200);
        return { text, enc };
      }, dir);
      t.eq(seen, { text: "çğış\n", enc: "windows-1254" });
      t.eq([...t.read(path.join(dir, "eski.txt"), null)], [0xe7, 0xf0, 0xfd, 0xfe, 0xf6, 0x0a]);
    },
  },
  {
    name: "a new untitled file is saved through Save As",
    async run(t) {
      const dir = t.dir("untitled", {});
      const target = path.join(dir, "yeni.py");
      const after = await t.page(async ({ dir, target }) => {
        await __t.openFolder(dir);
        app.newFile();
        const untitled = app.explorer.active();
        editor.getModel().setValue("print('merhaba')\n");
        const real = __TAURI__.dialog.save;
        __TAURI__.dialog.save = async () => target;
        try { await app.saveFile(); } finally { __TAURI__.dialog.save = real; }
        await __t.sleep(300);
        return { untitled, active: app.explorer.active(), lang: editor.getModel().getLanguageId(), dirty: app.explorer.isDirty(app.explorer.active()) };
      }, { dir, target });
      t.ok(after.untitled.startsWith("untitled:"));
      t.eq(after.active, target);
      t.eq(after.lang, "python");
      t.eq(after.dirty, false);
      t.eq(t.read(target), "print('merhaba')\n");
    },
  },
  {
    name: "the tab row opens with the first file and closes with the last",
    async run(t) {
      const dir = t.dir("tabrow", { "a.txt": "a", "b.txt": "b" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await __t.sleep(400);
        const row = document.getElementById("tab-row");
        const empty = [row.classList.contains("is-empty"), Math.round(row.getBoundingClientRect().height)];
        await app.openFile(dir + "/a.txt");
        await app.openFile(dir + "/b.txt");
        await __t.sleep(450);
        const open = [row.classList.contains("is-empty"), Math.round(row.getBoundingClientRect().height), document.querySelectorAll("#tabs-container .tab").length];
        await __t.closeAll();
        await __t.sleep(450);
        return { empty, open, closed: Math.round(row.getBoundingClientRect().height) };
      }, dir);
      t.eq(r.empty, [true, 0]);
      t.eq(r.open[0], false);
      t.ok(r.open[1] >= 30, "tab row is visible");
      t.eq(r.open[2], 2);
      t.eq(r.closed, 0);
    },
  },
  {
    name: "a closed tab comes back with Ctrl+Shift+T",
    async run(t) {
      const dir = t.dir("reopen", { "a.txt": "a", "b.txt": "b" });
      const active = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/a.txt");
        await app.openFile(dir + "/b.txt");
        await app.explorer.close(dir + "/b.txt");
        editor.focus();
        __t.key({ key: "T", code: "KeyT", ctrlKey: true, shiftKey: true });
        await __t.until(() => app.explorer.active()?.endsWith("b.txt"), 4000);
        return app.explorer.active();
      }, dir);
      t.eq(active, path.join(dir, "b.txt"));
    },
  },
  {
    name: "undoing an old import keeps files that changed afterwards, and Ctrl+Z no longer reaches it",
    async run(t) {
      const dir = t.dir("undo-import", { "old.txt": "imported old\n", "edited.txt": "edited later\n" });
      const store = t.dir("undo-import-store", { "0001.bak": "before old\n", "0002.bak": "before edited\n" });
      const time = Date.now() - 3 * 60 * 60 * 1000;
      fs.utimesSync(path.join(dir, "old.txt"), new Date(time), new Date(time));
      const r = await t.page(async ({ dir, store, time }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        const batch = { id: "t1", time, dir: store, dirs: [], moved: [], files: [
          { target: dir + "/old.txt", existed: true, backup: store + "/0001.bak" },
          { target: dir + "/edited.txt", existed: true, backup: store + "/0002.bak" },
        ] };
        localStorage.setItem("cooper.inbox.undo:" + dir, JSON.stringify([batch]));
        localStorage.removeItem("cooper.inbox.redo:" + dir);
        const viaKey = app.shouldRevertImport();
        let asked = "";
        const confirm = ui.confirm;
        ui.confirm = async (msg) => { asked = msg; return true; };
        try { await app.revertImport(); } finally { ui.confirm = confirm; }
        const redo = JSON.parse(localStorage.getItem("cooper.inbox.redo:" + dir) || "[]");
        return { viaKey, asked, old: await app.fsx.readText(dir + "/old.txt"), edited: await app.fsx.readText(dir + "/edited.txt"), redo: redo[0]?.files?.map((f) => f.target.split("/").pop()) };
      }, { dir, store, time });
      t.eq(r.viaKey, false);
      t.ok(/edited\.txt changed after the import and stays as it is/.test(r.asked), r.asked);
      t.eq(r.old, "before old\n");
      t.eq(r.edited, "edited later\n");
      t.eq(JSON.stringify(r.redo), JSON.stringify(["old.txt"]));
    },
  },
];
