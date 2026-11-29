import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

const IDS = ["btn-ai", "btn-explorer", "btn-git", "btn-tests", "btn-search", "btn-open", "btn-save", "btn-term", "btn-undo", "btn-redo", "btn-debug", "btn-split", "btn-diff", "btn-format", "btn-preview", "btn-addons", "btn-settings"];

export default [
  {
    name: "toolbar in a narrow window with a real mouse: no button is cut off, Work with AI shrinks to its icon, the rest fold into More, every folded tool works from there, and they all come back when the window grows",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("toolbar-fit", { "a.js": "const a = 1;\n", "b.js": "const b = 2;\n" });
      await t.page(pageHelpers);
      const opened = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/a.js");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        const right = document.getElementById("right-panel").classList.contains("open");
        if (!right) ui.togglePanel("ai");
        return !right;
      }, dir);
      const win = d.m.x("search", "--name", "Cooper Studio").split("\n").filter(Boolean).pop();
      const full = d.m.x("getwindowgeometry", "--shell", win);
      const W = Number(/WIDTH=(\d+)/.exec(full)[1]);
      const H = Number(/HEIGHT=(\d+)/.exec(full)[1]);
      const state = () => t.page((ids) => {
        const row = document.querySelector(".tabbar.tool-row");
        const r = row.getBoundingClientRect();
        const pad = parseFloat(getComputedStyle(row).paddingLeft) || 0;
        const out = { cut: [], folded: ui.foldedTools(), more: !document.getElementById("btn-more").hidden, compact: row.classList.contains("is-compact"), missing: [] };
        for (const id of ids) {
          const b = document.getElementById(id);
          const vis = !!b.offsetParent;
          const br = b.getBoundingClientRect();
          if (vis && (br.left < r.left + pad - 1 || br.right > r.right + 1)) out.cut.push(id);
          if (!vis && !out.folded.includes(id)) out.missing.push(id);
        }
        return out;
      }, IDS);

      let s = await state();
      t.eq(s.cut, [], "wide: nothing is cut off");
      t.eq(s.folded, [], "wide: nothing is folded");
      t.ok(!s.more && !s.compact, "wide: no More button and the full Work with AI label");

      d.m.x("windowsize", win, 1100, H);
      t.ok(await until(t, () => !document.getElementById("btn-more").hidden || document.querySelector(".tabbar.tool-row").classList.contains("is-compact"), 4000), "a narrower window makes the toolbar adapt");
      s = await state();
      t.eq(s.cut, [], "1100 px: nothing is cut off");
      t.eq(s.missing, [], "1100 px: every hidden tool is in More");
      t.ok(s.compact, "Work with AI shows only its icon");

      d.m.x("windowsize", win, 900, H);
      await t.sleep(900);
      s = await state();
      t.eq(s.cut, [], "900 px: nothing is cut off");
      t.eq(s.missing, [], "900 px: every hidden tool is in More");
      t.ok(s.more && s.folded.length >= 3, "several tools are folded into More: " + s.folded.join(", "));
      t.ok(await t.page(() => !!document.getElementById("btn-explorer").offsetParent && !!document.getElementById("btn-settings").offsetParent && !!document.getElementById("btn-ai").offsetParent), "Files, Settings and AI always stay on the bar");

      await d.left('document.getElementById("btn-more")');
      t.ok(await until(t, () => (document.querySelector(".context-menu.tool-more-menu")?.getBoundingClientRect().height || 0) > 0, 3000), "More opens a menu");
      const items = await t.page(() => [...document.querySelectorAll(".context-menu.tool-more-menu .menu-item")].map((n) => n.textContent.trim()));
      t.eq(items.length, s.folded.length, "the menu lists every folded tool: " + JSON.stringify(items));
      t.ok(items.some((x) => /^Split editor/.test(x)) && items.some((x) => /Ctrl\+\\/.test(x)), "with its name and shortcut");
      await d.left('[...document.querySelectorAll(".context-menu.tool-more-menu .menu-item")].find((n) => /^Split editor/.test(n.textContent.trim()))');
      t.ok(await until(t, () => app.explorer.isSplit(), 3000), "Split editor from More splits the editor");
      await d.left('document.getElementById("btn-more")');
      await until(t, () => (document.querySelector(".context-menu.tool-more-menu")?.getBoundingClientRect().height || 0) > 0, 3000);
      await d.left('[...document.querySelectorAll(".context-menu.tool-more-menu .menu-item")].find((n) => /^Close split/.test(n.textContent.trim()))');
      t.ok(await until(t, () => !app.explorer.isSplit(), 3000), "and Close split from More joins it back");

      d.m.x("windowsize", win, W, H);
      t.ok(await until(t, () => document.getElementById("btn-more").hidden && ui.foldedTools().length === 0, 4000), "a wide window brings every tool back");
      s = await state();
      t.ok(!s.compact && s.cut.length === 0, "and the full Work with AI label");
      if (opened) await t.page(() => { if (document.getElementById("right-panel").classList.contains("open")) ui.togglePanel("ai"); return true; });
    },
  },
];
