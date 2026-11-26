import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "a single click on a file opens it and keeps the keyboard in the tree (F2, Delete, Ctrl+C/V act on the file), a double click moves the keyboard to the editor, and saved sessions are kept only for recent folders",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("tree-keys", { "one.txt": "1\n", "two.txt": "2\n", "sub/keep.txt": "k\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        for (let i = 0; i < 40; i++) localStorage.setItem("cooper.session:/tmp/old-folder-" + i, JSON.stringify({ files: [] }));
        await __t.openFolder(p);
        await __t.closeAll();
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      }, dir);
      await t.sleep(1200);
      const row = (name) => `[...document.querySelectorAll("#file-tree .file-item")].find((r) => r.querySelector(".file-label")?.textContent === ${JSON.stringify(name)})`;

      await d.left(row("one.txt"));
      await t.sleep(500);
      const one = await t.page(() => ({ open: (app.explorer.active() || "").endsWith("one.txt"), focus: document.activeElement?.id }));
      t.eq(one, { open: true, focus: "file-tree" }, "a click opens the file and the tree keeps the keyboard");

      await d.key("F2");
      await t.sleep(400);
      t.eq(await t.page(() => document.activeElement?.value), "one.txt", "F2 renames the clicked file");
      await d.key("ctrl+a");
      await d.type("first.txt");
      await d.key("Return");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "first.txt")) && !fs.existsSync(path.join(dir, "one.txt")), "it is renamed");

      await d.left(row("two.txt"));
      await t.sleep(400);
      await d.key("ctrl+c");
      await d.left(row("sub"));
      await t.sleep(300);
      await d.key("ctrl+v");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "sub", "two.txt")), "Ctrl+C and Ctrl+V copy the clicked file");

      await d.left(`document.querySelector('#file-tree .file-item[data-path="' + CSS.escape(${JSON.stringify(path.join(dir, "two.txt"))}) + '"]')`);
      await t.sleep(400);
      await d.key("Delete");
      await t.sleep(500);
      await d.key("Return");
      await t.sleep(1000);
      t.ok(!fs.existsSync(path.join(dir, "two.txt")) && fs.existsSync(path.join(dir, "sub", "two.txt")), "Delete removes the clicked file");

      await d.double(row("first.txt"));
      await t.sleep(600);
      t.ok(await t.page(() => !!document.activeElement?.closest?.(".monaco-editor") && (app.explorer.active() || "").endsWith("first.txt")), "a double click puts the keyboard in the editor");
      await d.type("X");
      await t.sleep(300);
      t.ok(await t.page(() => editor.getValue().includes("X")), "typing goes into the file");
      await t.page(async () => { await app.saveFile(); return true; });

      const kept = await t.page(() => Object.keys(localStorage).filter((k) => k.startsWith("cooper.session:")).length);
      t.ok(kept <= 30, "saved sessions are kept for at most 30 folders: " + kept);
    },
  },
];
