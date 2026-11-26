import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

export default [
  {
    name: "compare folders with a real mouse: two folders selected in the tree offer Compare selected folders, the view lists different and one-sided files, a click shows the diff, and Esc closes it",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("fc", { "v1/same.txt": "same\n", "v1/app.js": "const v = 1;\n", "v1/old.txt": "old\n", "v2/same.txt": "same\n", "v2/app.js": "const v = 2;\n", "v2/new.txt": "new\n", "v1/node_modules/x.js": "1\n" });
      await t.page(pageHelpers);
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); const l = document.getElementById("left-panel"); if (!l.classList.contains("open") || (l.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer"); await __t.sleep(400); return true; }, dir);
      await d.left('__row("v1")');
      await d.mod("ctrl", '__row("v2")');
      t.eq(await t.page(() => app.explorer.selection().length), 2, "two folders are selected");
      await d.right('__row("v2")');
      t.ok(await until(t, () => [...document.querySelectorAll("#context-menu [data-op=compareSelected]")].some((n) => n.style.display !== "none" && /Compare selected folders/.test(n.textContent))), "the menu offers Compare selected folders");
      await d.op("compareSelected");
      t.ok(await until(t, () => !!document.querySelector(".fc-view")), "the comparison opens");
      const r = await t.page(() => app.folderCompare.result());
      t.eq(r.changed.map((e) => e.rel), ["app.js"], "app.js differs");
      t.eq(r.only_left.map((e) => e.rel), ["old.txt"]);
      t.eq(r.only_right.map((e) => e.rel), ["new.txt"]);
      t.eq(r.same, 1);
      t.ok(r.skipped.includes("node_modules"), "heavy folders are skipped");
      t.ok(await until(t, () => !!document.querySelector(".fc-view .monaco-diff-editor") && monaco.editor.getModels().some((m) => m.getValue() === "const v = 2;\n")), "the first difference shows at once");
      await d.left('[...document.querySelectorAll(".fc-view .fc-row")].find((n) => n.textContent === "new.txt")');
      t.ok(await until(t, () => monaco.editor.getModels().some((m) => m.getValue() === "new\n")), "a click shows another file");
      await d.key("Escape");
      t.ok(await until(t, () => !document.querySelector(".fc-view")), "Esc closes it");
      await d.left('__row("same.txt") || __row("v1")');
      await d.left('__row("v1")');
      await d.right('__row("v1")');
      t.eq(await t.page(() => [...document.querySelectorAll("#context-menu [data-op=compareSelected]")].some((n) => n.style.display !== "none")), false, "with one folder there is nothing to compare");
      await d.key("Escape");
    },
  },
];
