import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "project search counts more than 300 matches and Replace All changes them all",
    async run(t) {
      const files = {};
      for (let i = 0; i < 20; i++) files[`src/dosya${i}.js`] = "const aranan = 1; // aranan\n".repeat(15);
      const dir = t.dir("search", files);
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.refreshExplorer();
        const bar = document.getElementById("global-search-bar");
        if (!bar.offsetParent) ui.toggleGlobalSearch();
        const input = document.getElementById("gs-input");
        input.value = "aranan";
        input.dispatchEvent(new Event("input"));
        const note = () => document.querySelector("#gs-results .gs-summary")?.textContent || "";
        await __t.until(() => /matches in/.test(note()) && !/searching/.test(note()), 20000);
        const summary = note();
        const rows = document.querySelectorAll("#gs-results .gs-item").length;
        document.getElementById("gs-replace-input").value = "bulunan";
        const done = app.gsReplaceAll();
        await __t.until(() => !!document.getElementById("replace-preview-ok"), 15000);
        const msg = document.querySelector("#replace-preview .modal-header").textContent;
        document.getElementById("replace-preview-ok").click();
        await done;
        await __t.sleep(300);
        ui.toggleGlobalSearch();
        return { summary, rows, msg };
      }, dir);
      t.ok(/^600 matches in 20 files/.test(r.summary), r.summary);
      t.ok(r.rows >= 300, "rows drawn: " + r.rows);
      t.ok(/600 matches in 20 files/.test(r.msg), r.msg);
      const sample = fs.readFileSync(path.join(dir, "src", "dosya7.js"), "utf8");
      t.ok(!sample.includes("aranan") && sample.includes("bulunan"));
    },
  },
  {
    name: "the replace preview lists each changed line, unticking a file leaves it alone, and Cancel changes nothing",
    async run(t) {
      const dir = t.dir("rp", { "one.txt": "cat\nhat cat\n", "two.txt": "cat two\n" });
      const r = await t.page(async (dir) => {
        const out = {};
        await __t.openFolder(dir);
        await __t.closeAll();
        if (document.getElementById("global-search-bar").style.display !== "block") ui.toggleGlobalSearch();
        const input = document.getElementById("gs-input");
        input.value = "cat";
        input.dispatchEvent(new Event("input"));
        await __t.until(() => /matches in/.test(document.querySelector("#gs-results .gs-summary")?.textContent || ""), 10000);
        document.getElementById("gs-replace-input").value = "dog";
        let job = app.gsReplaceAll();
        await __t.until(() => !!document.getElementById("replace-preview-ok"), 10000);
        out.lines = [...document.querySelectorAll("#replace-preview .rp-line")].map((r) => r.querySelector(".rp-n").textContent + ":" + r.querySelector(".rp-old").textContent + ">" + r.querySelector(".rp-new").textContent);
        document.getElementById("replace-preview-cancel").click();
        await job;
        out.afterCancel = await window.__TAURI__.core.invoke("plugin:fs|read_text_file", { path: dir + "/one.txt" }).catch(() => null);
        job = app.gsReplaceAll();
        await __t.until(() => !!document.getElementById("replace-preview-ok"), 10000);
        const two = [...document.querySelectorAll("#replace-preview .rp-file input")].find((i) => i.dataset.path.endsWith("two.txt"));
        two.click();
        out.button = document.getElementById("replace-preview-ok").textContent;
        document.getElementById("replace-preview-ok").click();
        await job;
        await __t.sleep(300);
        ui.toggleGlobalSearch();
        return out;
      }, dir, 30000);
      t.eq(r.lines.sort(), ["1:cat>dog", "1:cat two>dog two", "2:hat cat>hat dog"].sort());
      t.eq(r.button, "Replace 2", "the count follows the ticked files");
      t.eq(fs.readFileSync(path.join(dir, "one.txt"), "utf8"), "dog\nhat dog\n", "the ticked file changes");
      t.eq(fs.readFileSync(path.join(dir, "two.txt"), "utf8"), "cat two\n", "the unticked file does not");
    },
  },
];
