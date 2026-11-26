import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

const shown = (sel) => { const n = document.querySelector(sel); return !!n && getComputedStyle(n).display !== "none" && n.getBoundingClientRect().width > 0; };

export default [
  {
    name: "zen mode with a real keyboard: Ctrl+Alt+Z hides the panels, toolbar and status bar and centers the editor, find keeps Esc for itself, Esc brings the same panels back, and opening a panel leaves zen",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("zen", { "a.txt": "one\ntwo\nthree\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); await app.openFile(p + "/a.txt"); app.updateConfig("zenFullScreen", false); if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer"); return true; }, dir);
      await t.page("window.__shown = " + shown.toString());
      const before = await t.page(() => ({ left: __shown("#left-panel"), status: __shown(".status-bar"), title: __shown(".titlebar"), tools: __shown(".tabbar.tool-row"), width: editor.getLayoutInfo().width }));
      t.eq([before.left, before.status, before.title, before.tools], [true, true, true, true], "everything is visible first");

      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+alt+z");
      t.ok(await until(t, () => app.zen.on() && document.documentElement.classList.contains("zen")), "Ctrl+Alt+Z turns zen mode on");
      t.ok(await until(t, () => !__shown("#left-panel") && !__shown(".status-bar") && !__shown(".titlebar") && !__shown(".tabbar.tool-row")), "panels, title bar, toolbar and status bar are hidden");
      t.ok(await until(t, () => Math.abs(document.getElementById("editor-groups").getBoundingClientRect().width - Math.min(innerWidth, 1200)) < 4), "the editor takes the whole width up to a comfortable 1200 px");
      t.ok(await t.page(() => { const g = document.getElementById("editor-groups").getBoundingClientRect(); return g.width <= 1200 && Math.abs(g.left - (window.innerWidth - g.right)) < 4; }), "and sits in the middle");
      t.eq(await t.page(() => document.activeElement?.closest(".monaco-editor") != null), true, "the keyboard stays in the editor");
      await d.type("X");
      t.ok(await until(t, () => editor.getModel().getValue().startsWith("X") || editor.getModel().getValue().includes("X")), "typing works in zen mode");

      await d.key("ctrl+f");
      t.ok(await until(t, () => !!document.querySelector(".monaco-editor .find-widget.visible") || __shown("#find-replace-widget")), "find opens");
      await d.key("Escape");
      await t.sleep(300);
      t.eq(await t.page(() => app.zen.on()), true, "the first Esc only closes find");
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("Escape");
      t.ok(await until(t, () => !app.zen.on()), "Esc leaves zen mode");
      t.ok(await until(t, () => __shown("#left-panel") && __shown(".status-bar") && __shown(".titlebar") && __shown(".tabbar.tool-row")), "the same panels come back");
      t.ok(await until(t, (w) => Math.abs(editor.getLayoutInfo().width - w) < 4, before.width), "and the editor has its old width");

      await d.key("ctrl+alt+z");
      t.ok(await until(t, () => app.zen.on()), "zen again");
      await d.key("ctrl+b");
      t.ok(await until(t, () => !app.zen.on() && __shown(".status-bar")), "Ctrl+B leaves zen mode and the panel shortcut still works: " + await t.page(() => JSON.stringify({ zen: app.zen.on(), left: document.getElementById("left-panel").classList.contains("open") })));

      await t.page(() => { app.updateConfig("zenFullScreen", true); editor.getModel().setValue("one\ntwo\nthree\n"); return true; });
      await t.page(() => __t.closeAll());
    },
  },
];
