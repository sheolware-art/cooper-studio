import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

const rows = () => [...document.querySelectorAll("#outline .outline-row")].map((r) => r.querySelector(".outline-name").textContent);

export default [
  {
    name: "Outline with a real mouse: it lists the symbols under the file tree, follows typing and the cursor, a click jumps, nodes fold, Markdown shows headings, and it folds away",
    async run(t) {
      const d = driver(t);
      const js = "class Farm {\n  count() {\n    return 1;\n  }\n  feed() {\n    return 2;\n  }\n}\n\nfunction hen() {\n  return 3;\n}\n";
      const dir = t.dir("outline", { "a.js": js, "n.md": "# Title\n\ntext\n\n## Part one\n\n```\n# not a heading\n```\n\n## Part two\n", "x.txt": "plain\n" });
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir); await __t.closeAll();
        const l = document.getElementById("left-panel");
        if (!l.classList.contains("open") || (l.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer");
        app.outline.open(true);
        await app.openFile(dir + "/a.js");
        return true;
      }, dir);
      t.ok(await until(t, () => document.querySelectorAll("#outline .outline-row").length >= 4), "symbols appear: " + JSON.stringify(await t.page(() => document.getElementById("outline")?.textContent.slice(0, 200))));
      t.eq(await t.page(rows), ["Farm", "count", "feed", "hen"], "classes, methods and functions in order");
      t.ok(await t.page(() => { const o = document.getElementById("outline").getBoundingClientRect(); const f = document.getElementById("file-tree").getBoundingClientRect(); return o.top >= f.bottom - 1; }), "it sits under the file tree");

      await d.left('[...document.querySelectorAll("#outline .outline-row")].find((r) => /hen/.test(r.textContent))');
      t.eq(await t.page(() => editor.getPosition().lineNumber), 10, "a click jumps to the symbol");
      t.eq(await t.page(() => document.activeElement?.closest(".monaco-editor") != null), true, "and gives the editor the cursor");
      await d.key("ctrl+Home");
      await d.key("Down");
      await d.key("Down");
      t.ok(await until(t, () => /count/.test(document.querySelector("#outline .outline-row.is-here")?.textContent || "")), "the row under the cursor is marked");

      await d.left('[...document.querySelectorAll("#outline .outline-row")].find((r) => /Farm/.test(r.textContent)).querySelector(".outline-chev")');
      t.eq(await t.page(rows), ["Farm", "hen"], "the arrow folds a class");
      await d.left('[...document.querySelectorAll("#outline .outline-row")].find((r) => /Farm/.test(r.textContent)).querySelector(".outline-chev")');
      t.eq(await t.page(rows), ["Farm", "count", "feed", "hen"], "and opens it");

      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+End");
      await d.type("function rooster() {}");
      t.ok(await until(t, () => [...document.querySelectorAll("#outline .outline-name")].some((n) => n.textContent === "rooster")), "typing a new function adds it");

      await t.page((p) => app.openFile(p), dir + "/n.md");
      t.ok(await until(t, () => JSON.stringify([...document.querySelectorAll("#outline .outline-name")].map((n) => n.textContent)) === JSON.stringify(["Title", "Part one", "Part two"])), "Markdown shows its headings, not the one in code: " + JSON.stringify(await t.page(rows)));
      await t.page((p) => app.openFile(p), dir + "/x.txt");
      t.ok(await until(t, () => /No outline|No symbols/.test(document.querySelector("#outline .outline-list").textContent)), "a plain text file says why it is empty");

      await d.left('document.querySelector("#outline .outline-head")');
      t.eq(await t.page(() => document.getElementById("outline").classList.contains("is-collapsed")), true, "the header folds the section");
      t.ok(await t.page(() => document.getElementById("outline").getBoundingClientRect().height <= document.querySelector("#outline .outline-head").getBoundingClientRect().height + 2), "leaving only the header");
      await d.left('document.querySelector("#outline .outline-head")');
      t.eq(await t.page(() => document.getElementById("outline").classList.contains("is-collapsed")), false, "and opens again");
      await t.page(async () => { for (const m of monaco.editor.getModels()) if (m.uri.path.endsWith("/a.js")) { m.setValue(m.getValue().replace("function rooster() {}", "")); } return true; });
      await t.page(async () => { await app.openFile(app.explorer.root() + "/a.js"); await app.saveFile(); await __t.closeAll(); return true; });
      if (process.env.COOPER_SHOT) {
        await t.page((p) => app.openFile(p), dir + "/a.js");
        await t.sleep(800);
        const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 700, height: 1111, coordinateSystem: "Viewport" });
        fs.writeFileSync(path.join(process.env.COOPER_SHOT, "outline.png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
        await t.page(() => __t.closeAll());
      }
    },
  },
];
