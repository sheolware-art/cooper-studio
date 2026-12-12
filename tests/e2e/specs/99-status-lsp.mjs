import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 15000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(200);
  }
  return null;
}

export default [
  {
    name: "status bar language server item with a real mouse: it names the running server, its menu stops and restarts it, and a stopped server offers its choices",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      if (!t.has("clangd")) t.skip("clangd is not installed");
      const dir = t.dir("status-lsp", { "main.c": "#include <stdio.h>\nint main(void) {\n  printf(\"hi\\n\");\n  return 0;\n}\n", "compile_flags.txt": "-std=c11\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        await app.openFile(p + "/main.c");
        return true;
      }, dir);
      const text = () => t.page(() => document.getElementById("status-lsp").textContent.trim());
      t.ok(await until(t, () => /^clangd$/.test(document.getElementById("status-lsp").textContent.trim()), 30000), "the item names the running server: " + (await text()));
      const items = () => t.page(() => [...document.querySelectorAll(".status-menu .menu-item")].filter((n) => n.offsetParent).map((n) => n.textContent.trim()));
      const pick = (label) => d.left('[...document.querySelectorAll(".status-menu .menu-item")].find((n) => n.offsetParent && n.textContent.trim().startsWith(' + JSON.stringify(label) + '))');

      await d.left('document.getElementById("status-lsp")');
      await t.sleep(300);
      const running = await items();
      t.ok(running.some((x) => x.startsWith("Restart clangd")) && running.some((x) => x.startsWith("Stop clangd")), "the menu offers Restart and Stop: " + JSON.stringify(running));
      await pick("Restart clangd");
      t.ok(await until(t, () => /^clangd$/.test(document.getElementById("status-lsp").textContent.trim()), 30000), "Restart brings it back: " + (await text()));
      t.ok(await until(t, async () => {
        const ed = window.editor;
        const pos = { lineNumber: 3, column: 4 };
        const r = await ed._commandService.executeCommand("_executeHoverProvider", ed.getModel().uri, pos).catch(() => null);
        return Array.isArray(r) && r.some((h) => (h.contents || []).some((c) => /printf/.test(c.value || "")));
      }, 20000), "and it answers after the restart");

      await d.left('document.getElementById("status-lsp")');
      await t.sleep(300);
      await pick("Stop clangd");
      t.ok(await until(t, () => /^clangd stopped$/.test(document.getElementById("status-lsp").textContent.trim()), 8000), "Stop stops it: " + (await text()));
      await d.left('document.getElementById("status-lsp")');
      await t.sleep(300);
      const stopped = await items();
      t.ok(stopped.length > 0, "a stopped server still has a menu: " + JSON.stringify(stopped));
      await d.key("Escape");
      await t.sleep(200);
      t.eq(await t.page(() => !document.querySelector(".status-menu .menu-item")?.offsetParent), true, "Esc closes the menu");
      t.ok(stopped.some((x) => x.startsWith("Start clangd")), "the stopped server can be started again: " + JSON.stringify(stopped));
      await t.page(() => { const ed = window.editor; ed.setPosition({ lineNumber: 3, column: 4 }); ed._commandService.executeCommand("_executeHoverProvider", ed.getModel().uri, { lineNumber: 3, column: 4 }).catch(() => {}); app.lsp.symbols(ed.getModel()).catch(() => {}); return true; });
      await t.sleep(2500);
      t.eq(await text(), "clangd stopped", "and it stays stopped until then");
      await d.left('document.getElementById("status-lsp")');
      await t.sleep(300);
      await pick("Start clangd");
      t.ok(await until(t, () => /^clangd$/.test(document.getElementById("status-lsp").textContent.trim()), 30000), "Start brings it back: " + (await text()));
    },
  },
];
