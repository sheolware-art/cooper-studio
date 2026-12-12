import fs from "node:fs";
import path from "node:path";

const ls = (dir) => fs.readdirSync(dir).sort();

export default [
  {
    name: "Ctrl-click selects several files and Ctrl+C / Ctrl+V copies them",
    async run(t) {
      const dir = t.dir("copy", { "f1.txt": "1", "f2.txt": "2", "f3.txt": "3", "hedef/.keep": "" });
      const sel = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.refreshExplorer();
        const row = (rel) => document.querySelector(`#file-tree .file-item[data-path="${dir}/${rel}"]`);
        const click = (rel, o = {}) => row(rel).dispatchEvent(new MouseEvent("click", { bubbles: true, ...o }));
        click("f1.txt");
        click("f3.txt", { ctrlKey: true });
        const selected = [...document.querySelectorAll("#file-tree .file-item.selected")].map((r) => r.dataset.path.split("/").pop());
        const tree = document.getElementById("file-tree");
        tree.focus();
        __t.key({ key: "c", ctrlKey: true }, tree);
        row("hedef").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        const into = document.querySelector("#file-tree .file-item.kb")?.dataset.path;
        __t.key({ key: "v", ctrlKey: true }, tree);
        await __t.until(() => app.fsx.exists(dir + "/hedef/f3.txt"), 8000);
        return { selected, into, clip: window.fileOps.clipboard()?.paths?.map((p) => p.split("/").pop()) };
      }, dir);
      t.eq(sel.selected, ["f1.txt", "f3.txt"], JSON.stringify(sel));
      t.eq(ls(path.join(dir, "hedef")), [".keep", "f1.txt", "f3.txt"]);
      t.eq(ls(dir), ["f1.txt", "f2.txt", "f3.txt", "hedef"]);
    },
  },
  {
    name: "cutting a folder and pasting it moves it and keeps its open tab",
    async run(t) {
      const dir = t.dir("cut", { "kaynak/ic.txt": "ic", "hedef/.keep": "" });
      const tabs = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/kaynak/ic.txt");
        await app.refreshExplorer();
        const row = (rel) => document.querySelector(`#file-tree .file-item[data-path="${dir}/${rel}"]`);
        row("kaynak").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
        const tree = document.getElementById("file-tree");
        tree.focus();
        __t.key({ key: "x", ctrlKey: true }, tree);
        row("hedef").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        __t.key({ key: "v", ctrlKey: true }, tree);
        await __t.until(() => app.fsx.exists(dir + "/hedef/kaynak/ic.txt"), 8000);
        await __t.until(() => app.explorer.openPaths().includes(dir + "/hedef/kaynak/ic.txt"), 3000).catch(() => {});
        return app.explorer.openPaths();
      }, dir);
      t.ok(fs.existsSync(path.join(dir, "hedef", "kaynak", "ic.txt")));
      t.ok(!fs.existsSync(path.join(dir, "kaynak")));
      t.eq(tabs, [path.join(dir, "hedef", "kaynak", "ic.txt")]);
    },
  },
  {
    name: "Delete moves the selected files to the trash after asking",
    async run(t) {
      const dir = t.dir("delete", { "sil1.txt": "1", "sil2.txt": "2", "kalsin.txt": "3" });
      const asked = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.refreshExplorer();
        const row = (rel) => document.querySelector(`#file-tree .file-item[data-path="${dir}/${rel}"]`);
        row("sil1.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
        row("sil2.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
        const tree = document.getElementById("file-tree");
        tree.focus();
        __t.key({ key: "Delete" }, tree);
        const msg = await __t.answerConfirm(true);
        await __t.until(() => /trash/.test(__t.lastToast()), 6000);
        await __t.closeAll();
        return msg;
      }, dir);
      t.ok(/Move 2 items/.test(asked), asked);
      t.eq(ls(dir), ["kalsin.txt"]);
    },
  },
  {
    name: "a selection left over from another project is never offered for deleting",
    async run(t) {
      const old = t.dir("old-project", { "keep/inside.txt": "x" });
      const dir = t.dir("new-project", { "mine.txt": "1" });
      const r = await t.page(async ({ old, dir }) => {
        await __t.openFolder(dir);
        await app.refreshExplorer();
        app.explorer.select([old + "/keep", dir + "/mine.txt"]);
        return app.explorer.selection();
      }, { old, dir });
      t.eq(r, [dir + "/mine.txt"]);
    },
  },
  {
    name: "F2 renames a file and its open tab follows",
    async run(t) {
      const dir = t.dir("rename", { "eski.txt": "x" });
      const tabs = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/eski.txt");
        await app.refreshExplorer();
        const row = document.querySelector(`#file-tree .file-item[data-path="${dir}/eski.txt"]`);
        row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        const tree = document.getElementById("file-tree");
        tree.focus();
        __t.key({ key: "F2" }, tree);
        const field = await __t.until(() => document.querySelector("#file-tree .tree-rename"), 3000);
        field.value = "yeni.txt";
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await __t.until(() => app.explorer.openPaths().some((p) => p.endsWith("yeni.txt")), 5000);
        const out = app.explorer.openPaths();
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(ls(dir), ["yeni.txt"]);
      t.eq(tabs, [path.join(dir, "yeni.txt")]);
    },
  },
];
