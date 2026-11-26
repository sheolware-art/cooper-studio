import path from "node:path";

export default [
  {
    name: "a frozen page is detected, reloaded, and gets its tabs and unsaved text back",
    async run(t) {
      const dir = t.dir("watchdog", { "not.txt": "ilk satir\n" });
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/not.txt");
        editor.executeEdits("test", [{ range: new monaco.Range(1, 1, 1, 1), text: "KAYDEDILMEDI " }]);
        await __t.until(() => Object.keys(localStorage).some((k) => k.startsWith("cooper.draft:")), 5000);
        setTimeout(() => { const end = Date.now() + 120000; while (Date.now() < end) {} }, 100);
        return true;
      }, dir);
      await t.sleep(14000);
      await t.reconnect();
      const r = await t.page(async (dir) => {
        await __t.until(() => app.explorer.root() === dir, 15000);
        const recovered = await __t.until(() => __t.toasts().some((x) => /stopped responding/.test(x)), 8000);
        const asked = await __t.answerConfirm(true, 10000);
        await __t.until(() => app.explorer.openPaths().length, 5000);
        await __t.sleep(300);
        const text = editor.getModel()?.getValue();
        const out = { recovered: !!recovered, asked, tabs: app.explorer.openPaths(), text };
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r.recovered, true);
      t.ok(/Unsaved changes found/.test(r.asked || ""), String(r.asked));
      t.eq(r.tabs, [path.join(dir, "not.txt")]);
      t.eq(r.text, "KAYDEDILMEDI ilk satir\n");
    },
  },
];
