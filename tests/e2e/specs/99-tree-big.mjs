import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "large folders stay fast: a folder over 1000 items shows the first 1000 and a Show more row, a change on disk keeps the other rows as they are, and opening a hidden file reveals it",
    async run(t) {
      const dir = t.dir("tree-big", { "small.txt": "s\n" });
      const wide = path.join(dir, "wide");
      fs.mkdirSync(wide);
      for (let i = 0; i < 1200; i++) fs.writeFileSync(path.join(wide, "item" + String(i).padStart(4, "0") + ".txt"), "");
      const r = await t.page(async ({ dir, wide }) => {
        const out = {};
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.explorer.expand(wide);
        await app.refreshExplorer();
        await __t.until(() => document.querySelector("#file-tree .file-item.is-more"), 20000);
        out.rows = document.querySelectorAll(`#file-tree .file-item[data-path^="${wide}/"]`).length;
        out.more = document.querySelector("#file-tree .file-item.is-more").textContent;
        const keep = document.querySelector(`#file-tree .file-item[data-path="${wide}/item0001.txt"]`);
        keep.__mark = 1;
        await app.fsx.writeText(wide + "/item0000a.txt", "n");
        await __t.until(() => document.querySelector(`#file-tree .file-item[data-path="${wide}/item0000a.txt"]`), 10000);
        out.sameNode = document.querySelector(`#file-tree .file-item[data-path="${wide}/item0001.txt"]`)?.__mark === 1;
        out.moreAfter = document.querySelector("#file-tree .file-item.is-more")?.textContent;
        await app.openFile(wide + "/item1150.txt");
        await __t.until(() => document.querySelector(`#file-tree .file-item[data-path="${wide}/item1150.txt"]`), 10000);
        out.revealed = !!document.querySelector(`#file-tree .file-item.active[data-path="${wide}/item1150.txt"]`);
        out.allRows = document.querySelectorAll(`#file-tree .file-item[data-path^="${wide}/"]`).length;
        out.moreGone = !document.querySelector("#file-tree .file-item.is-more");
        await __t.closeAll();
        return out;
      }, { dir, wide }, 60000);
      t.eq(r.rows, 1000, "the first 1000 rows show");
      t.eq(r.more, "Show 200 more items…", "a row says how many are hidden");
      t.ok(r.sameNode, "a file added on disk leaves the other rows untouched");
      t.eq(r.moreAfter, "Show 201 more items…", "the count follows");
      t.ok(r.revealed && r.allRows === 1201 && r.moreGone, "opening a hidden file shows the whole folder and marks it: " + JSON.stringify(r));
    },
  },
];
