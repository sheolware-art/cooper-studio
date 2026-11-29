import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const rowOf = (p) => 'document.querySelector(\'#file-tree .file-item[data-path="' + p.replace(/"/g, '\\\\"') + '"]\')';

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(120);
  }
  return null;
}

export default [
  {
    name: "a tour of the file tree: names with Turkish letters and spaces are created, renamed, deleted and brought back, changes made outside Cooper show up, renaming a folder keeps its open file, hidden files and heavy folders follow the settings, the open file is shown in the tree, and Home and End move the keyboard",
    async run(t) {
      const dir = t.dir("files-tour", {
        "a.txt": "alpha\n",
        "src/app.js": "export const app = 1;\n",
        "src/deep/util.js": "export const util = 2;\n",
        ".env": "SECRET=1\n",
        "node_modules/left-pad/index.js": "module.exports = 1;\n",
        "zeta.md": "# zeta\n",
      });
      const problems = [];
      const check = (ok, what, detail) => { if (!ok) problems.push(what + (detail === undefined ? "" : " · " + (typeof detail === "string" ? detail : JSON.stringify(detail)))); };
      const d = driver(t);
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("showHiddenFiles", false);
        app.updateConfig("excludeHeavyFolders", true);
        await __t.sleep(400);
        return true;
      }, dir);
      const rows = () => t.page(() => [...document.querySelectorAll("#file-tree .file-item[data-path]")].map((r) => r.dataset.path.split("/").slice(-1)[0]));

      const first = await rows();
      check(!first.includes(".env") && !first.includes("node_modules"), "hidden files and heavy folders are left out by default", first);

      await d.right(rowOf(dir + "/src"));
      await t.sleep(300);
      await d.op("createFile");
      await t.sleep(300);
      await t.page(() => { const i = document.activeElement; i.value = "çiçek bahçesi.txt"; i.dispatchEvent(new Event("input")); return true; });
      await d.key("Return");
      const made = path.join(dir, "src", "çiçek bahçesi.txt");
      await until(t, (p) => app.explorer.active() === p, made);
      check(fs.existsSync(made), "a file with Turkish letters and a space is created", fs.readdirSync(path.join(dir, "src")));
      check(await t.page((p) => app.explorer.active() === p, made), "and it opens");

      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.left(rowOf(made));
      await d.key("F2");
      await t.sleep(300);
      await t.page(() => { const i = document.activeElement; i.value = "güneşli gün.txt"; i.dispatchEvent(new Event("input")); return true; });
      await d.key("Return");
      const renamed = path.join(dir, "src", "güneşli gün.txt");
      await until(t, (p) => !!document.querySelector('.tab[data-path="' + p + '"]'), renamed);
      check(fs.existsSync(renamed) && !fs.existsSync(made), "it is renamed", fs.readdirSync(path.join(dir, "src")));
      check(await t.page((p) => !!document.querySelector('.tab[data-path="' + p + '"]'), renamed), "and its tab follows");

      await t.page(() => { window.__c = ui.confirm; ui.confirm = async () => true; return true; });
      await d.left(rowOf(renamed));
      await d.key("Delete");
      await until(t, (p) => !document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), renamed);
      check(!fs.existsSync(renamed), "Delete moves it to the trash");
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.key("ctrl+z");
      await until(t, (p) => !!document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), renamed);
      check(fs.existsSync(renamed), "Ctrl+Z brings it back from the trash");
      await t.page(() => { if (window.__c) ui.confirm = window.__c; return true; });

      fs.writeFileSync(path.join(dir, "made-outside.txt"), "hi\n");
      fs.rmSync(path.join(dir, "zeta.md"));
      const outside = await until(t, () => { const n = [...document.querySelectorAll("#file-tree .file-item[data-path]")].map((r) => r.dataset.path.split("/").pop()); return n.includes("made-outside.txt") && !n.includes("zeta.md") && n; }, null, 8000);
      check(!!outside, "files made and deleted outside Cooper show up in the tree", await rows());

      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/src/deep/util.js");
      await d.right(rowOf(dir + "/src/deep"));
      await d.op("rename");
      await t.sleep(300);
      await t.page(() => { const i = document.activeElement; i.value = "inner"; i.dispatchEvent(new Event("input")); return true; });
      await d.key("Return");
      const moved = dir + "/src/inner/util.js";
      await until(t, (p) => !!document.querySelector('.tab[data-path="' + p + '"]'), moved);
      check(fs.existsSync(moved), "the folder is renamed");
      check(await t.page((p) => !!document.querySelector('.tab[data-path="' + p + '"]') && app.explorer.active() === p, moved), "the open file inside keeps its tab, now under the new folder", await t.page(() => [...document.querySelectorAll(".tab[data-path]")].map((x) => x.dataset.path)));

      await t.page(async (dir) => { await app.openFile(dir + "/a.txt"); await __t.sleep(300); await app.openFile(dir + "/src/app.js"); return true; }, dir);
      await t.sleep(500);
      const shown = await t.page((p) => { const r = document.querySelector('#file-tree .file-item[data-path="' + p + '"]'); const box = document.getElementById("file-tree").getBoundingClientRect(); const b = r?.getBoundingClientRect(); return { row: !!r, active: r?.classList.contains("active"), inView: !!b && b.top >= box.top - 2 && b.bottom <= box.bottom + 2 }; }, dir + "/src/app.js");
      check(shown.row && shown.active && shown.inView, "the open file is shown and marked in the tree", shown);

      await d.left(rowOf(dir + "/a.txt"));
      await d.key("End");
      await t.sleep(200);
      const end = await t.page(() => document.querySelector("#file-tree .file-item.kb")?.dataset.path.split("/").pop() || null);
      await d.key("Home");
      await t.sleep(200);
      const home = await t.page(() => document.querySelector("#file-tree .file-item.kb")?.dataset.path.split("/").pop() || null);
      await d.key("Next");
      await t.sleep(200);
      const pageDown = await t.page(() => document.querySelector("#file-tree .file-item.kb")?.dataset.path.split("/").pop() || null);
      const order = await rows();
      check(end === order[order.length - 1] && home === order[0], "End and Home jump to the last and first row", { end, home, order });
      check(pageDown && pageDown !== home, "PageDown moves a page down", { pageDown, order });

      await t.page(() => { app.updateConfig("showHiddenFiles", true); app.updateConfig("excludeHeavyFolders", false); return true; });
      const all = await until(t, () => { const n = [...document.querySelectorAll("#file-tree .file-item[data-path]")].map((r) => r.querySelector(".file-label")?.textContent || ""); return n.includes(".env") && n.some((x) => x.startsWith("node_modules")) && n; }, null, 6000);
      check(!!all, "turning the settings on shows hidden files and heavy folders", await t.page(() => [...document.querySelectorAll("#file-tree .file-item[data-path]")].map((r) => r.querySelector(".file-label")?.textContent)));
      await t.page(() => { app.updateConfig("showHiddenFiles", false); app.updateConfig("excludeHeavyFolders", true); return true; });
      t.eq(problems, [], problems.length + " problem(s)");
    },
  },
];
