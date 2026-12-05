import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "global search reads many files at once: 600 files are searched quickly, UTF-16 and Turkish Windows files are found, a file over 2 MB is skipped, and an unsaved editor wins over the disk",
    timeout: 300,
    async run(t) {
      const dir = t.dir("search-fast", {});
      for (let i = 0; i < 600; i++) {
        const sub = path.join(dir, "src", "m" + Math.floor(i / 40));
        fs.mkdirSync(sub, { recursive: true });
        fs.writeFileSync(path.join(sub, "f" + i + ".js"), "export const n" + i + " = " + i + ";\n" + (i % 150 === 0 ? "// tavuk kümesi\n" : "") + "export const x = 1;\n");
      }
      fs.writeFileSync(path.join(dir, "utf16.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("ilk satır\ntavuk kümesi burada\n", "utf16le")]));
      fs.writeFileSync(path.join(dir, "eski.txt"), Buffer.from([0x74, 0x61, 0x76, 0x75, 0x6b, 0x20, 0x6b, 0xfc, 0x6d, 0x65, 0x73, 0x69, 0x20, 0xfe, 0xf0, 0x0a]));
      fs.writeFileSync(path.join(dir, "big.txt"), "tavuk kümesi\n" + "x".repeat(2.2 * 1024 * 1024));
      fs.writeFileSync(path.join(dir, "open.js"), "const a = 1;\n");
      const r = await t.page(async ({ dir }) => {
        await __t.openFolder(dir);
        await __t.until(() => app.explorer.index().length >= 604, 30000);
        await app.openFile(dir + "/open.js");
        editor.getModel().setValue("const a = 1;\n// tavuk kümesi in the editor only\n");
        const bar = document.getElementById("global-search-bar");
        const run = async (q) => {
          if (bar.style.display !== "block") ui.toggleGlobalSearch();
          const input = document.getElementById("gs-input");
          input.value = q;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          await __t.sleep(50);
          await __t.until(() => !/Searching|searching \d+/.test(bar.innerText) && /match|No match/.test(bar.innerText), 30000);
        };
        const a = performance.now();
        await run("tavuk kümesi");
        const ms = Math.round(performance.now() - a);
        const files = [...bar.querySelectorAll(".gs-where")].map((n) => n.textContent);
        const note = bar.innerText.match(/\d+ match[^\n]*/)?.[0] || bar.innerText.slice(0, 200);
        ui.toggleGlobalSearch();
        return { ms, files, note };
      }, { dir });
      const has = (name) => r.files.some((f) => f.endsWith(name));
      t.ok(has("utf16.txt"), "the UTF-16 file is found: " + JSON.stringify(r.files));
      t.ok(has("eski.txt"), "the Turkish Windows-1254 file is found");
      t.ok(has("open.js"), "the unsaved text in the editor is searched");
      t.ok(!has("big.txt"), "the file over 2 MB is not searched");
      t.ok(/1 file over 2 MB skipped/.test(r.note), "and the note says it was skipped: " + r.note);
      t.eq(r.files.filter((f) => /^src\//.test(f)).length, 4, "the four JS files with the words are found");
      t.ok(r.ms < 8000, "600 files are searched in " + r.ms + " ms");
    },
  },
];
