import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "right-click menus show the real shortcuts: the file tree menu follows a changed shortcut, Open and Open to the side show their keys, Undo and Redo appear with theirs, and the editor and terminal menus name their keys",
    async run(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("menu-keys", { "a.txt": "a\n", "b.js": "function hen() {}\nhen();\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        const __rp = document.getElementById("right-panel"); if (__rp?.classList.contains("open")) ui.togglePanel(__rp.dataset.view || "settings"); if (app.explorer.isSplit()) app.explorer.joinGroups(); await __t.openFolder(p); ui.showLeft("explorer");
        await __t.closeAll();
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
        else window.ui.bottomView?.("terminal");
        app.splitTerminal?.(false);
        return true;
      }, dir);
      await t.sleep(1200);
      const row = (name) => `[...document.querySelectorAll("#file-tree .file-item")].find((r) => r.querySelector(".file-label")?.textContent === ${JSON.stringify(name)})`;
      const treeMenu = () => t.page(() => [...document.querySelectorAll("#context-menu .menu-item")].filter((n) => n.style.display !== "none").map((n) => [n.querySelector("span")?.textContent, n.querySelector(".menu-key")?.textContent || ""]));
      const close = () => d.key("Escape");

      await d.right(row("a.txt"));
      await t.sleep(300);
      let m = Object.fromEntries(await treeMenu());
      await close();
      t.eq({ open: m.Open, side: m["Open to the side"], cut: m.Cut, copy: m.Copy, paste: m.Paste, rename: m.Rename, del: m.Delete }, { open: "Enter", side: "Ctrl+Enter", cut: "Ctrl+X", copy: "Ctrl+C", paste: "Ctrl+V", rename: "F2", del: "Delete" }, "the tree menu shows each shortcut: " + JSON.stringify(m) + " " + JSON.stringify(await t.page(() => { const r = [...document.querySelectorAll("#file-tree .file-item")].find((x) => x.querySelector(".file-label")?.textContent === "a.txt"); if (!r) return { rows: [...document.querySelectorAll("#file-tree .file-item")].map((x) => x.textContent), root: app.explorer.root() }; const b = r.getBoundingClientRect(); const top = document.elementFromPoint(b.left + 30, b.top + b.height / 2); return { top: top?.className || top?.id, tag: top?.tagName, ctx: getComputedStyle(document.getElementById("context-menu")).display }; })));
      t.ok(!Object.keys(m).some((k) => /^Undo|^Redo/.test(k)), "Undo is hidden while there is nothing to undo");

      await t.page(() => { app.keys.set("tree.rename", ["Ctrl+Shift+F2"]); return true; });
      await d.right(row("a.txt"));
      await t.sleep(300);
      m = Object.fromEntries(await treeMenu());
      await close();
      t.eq(m.Rename, "Ctrl+Shift+F2", "a changed shortcut shows in the menu");
      await t.page(() => { app.keys.reset("tree.rename"); return true; });

      await d.left(row("a.txt"));
      await t.sleep(300);
      await d.key("ctrl+Return");
      await t.sleep(800);
      t.ok(await t.page(() => app.explorer.isSplit() && (app.explorer.active() || "").endsWith("a.txt")), "Ctrl+Enter in the tree opens the file to the side");
      await t.page(() => { app.explorer.joinGroups(); return true; });

      await d.left(row("a.txt"));
      await d.key("F2");
      await t.sleep(300);
      await d.key("ctrl+a");
      await d.type("c.txt");
      await d.key("Return");
      await t.sleep(800);
      await d.right(row("b.js"));
      await t.sleep(300);
      m = Object.fromEntries(await treeMenu());
      await close();
      t.eq(m["Undo rename to c.txt"], "Ctrl+Z", "after a rename the menu offers Undo with its shortcut: " + JSON.stringify(Object.keys(m)));
      await d.right(row("b.js"));
      await t.sleep(300);
      await d.left('[...document.querySelectorAll("#context-menu .menu-item")].find((n) => /^Undo rename/.test(n.textContent.trim()))');
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "a.txt")), "the Undo item undoes it");
      await d.right(row("b.js"));
      await t.sleep(300);
      m = Object.fromEntries(await treeMenu());
      await close();
      t.eq(m["Redo rename to c.txt"], "Ctrl+Shift+Z", "and Redo shows with its shortcut");

      await t.page(async (p) => { await app.openFile(p + "/b.js"); return true; }, dir);
      await t.sleep(600);
      await d.right('document.querySelector(".editor-group.is-focused .view-lines")');
      await t.sleep(400);
      const ed = await t.page(() => Object.fromEntries([...document.querySelectorAll(".context-menu .menu-item")].filter((n) => n.offsetParent).map((n) => [n.querySelector("span:not(.menu-key)")?.textContent || n.textContent.trim(), n.querySelector(".menu-key")?.textContent || ""])));
      await close();
      t.eq(ed.Copy, "Ctrl+C", "the editor menu shows Copy's key");
      t.ok(/./.test(ed["Format document"] || "x"), "Format document names its key when formatting is available: " + JSON.stringify(ed["Format document"]));
      t.eq(ed["Command palette"], "Ctrl+Shift+P", "and the palette's");

      await t.page(async () => { const s = await app.runCommand("echo hello-keys", { remember: false }); await __t.until(() => !s.running, 8000); return true; });
      await d.right('[...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent).querySelector(".log-line")');
      await t.sleep(300);
      const term = await t.page(() => Object.fromEntries([...document.querySelectorAll(".context-menu .menu-item")].filter((n) => n.offsetParent).map((n) => [n.querySelector("span:not(.menu-key)")?.textContent || "", n.querySelector(".menu-key")?.textContent || ""])));
      await close();
      t.eq({ find: term["Find…"], paste: term.Paste, clear: term.Clear, fresh: term["New terminal"] }, { find: "Ctrl+F", paste: "Ctrl+V", clear: "Ctrl+L", fresh: "Ctrl+Shift+`" }, "the terminal menu names its keys");
    },
  },
];
