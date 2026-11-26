export default [
  {
    name: "the command palette opens with Ctrl+Shift+P and runs a command",
    async run(t) {
      const dir = t.dir("palette", { "a.txt": "a" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/a.txt");
        const before = app.config.wordWrap;
        editor.focus();
        __t.key({ key: "P", code: "KeyP", ctrlKey: true, shiftKey: true });
        const opened = document.getElementById("command-palette-modal").style.display;
        const input = document.getElementById("command-palette-input");
        input.value = before ? "turn off word wrap" : "turn on word wrap";
        input.dispatchEvent(new Event("input"));
        await __t.sleep(100);
        const first = document.querySelector("#command-palette-list .quick-item")?.textContent || "";
        __t.key({ key: "Enter" }, input);
        await __t.sleep(200);
        const after = app.config.wordWrap;
        app.updateConfig("wordWrap", before);
        await __t.closeAll();
        return { opened, first, flipped: after === !before, closed: document.getElementById("command-palette-modal").style.display };
      }, dir);
      t.eq(r.opened, "flex");
      t.ok(/word wrap/.test(r.first), r.first);
      t.eq(r.flipped, true);
      t.eq(r.closed, "none");
    },
  },
  {
    name: "a rebound shortcut works and the old one stops",
    async run(t) {
      const r = await t.page(async () => {
        const left = () => document.getElementById("left-panel").classList.contains("open");
        app.keys.set("view.files", ["Ctrl+Alt+E"]);
        try {
          editor.focus();
          let b = left();
          __t.key({ key: "b", ctrlKey: true });
          await __t.sleep(150);
          const oldKey = b !== left();
          b = left();
          __t.key({ key: "e", ctrlKey: true, altKey: true });
          await __t.sleep(150);
          const newKey = b !== left();
          __t.key({ key: "e", ctrlKey: true, altKey: true });
          return { oldKey, newKey };
        } finally {
          app.keys.reset("view.files");
        }
      });
      t.eq(r, { oldKey: false, newKey: true });
      t.eq(await t.page(() => app.keys.combos("view.files")), ["Ctrl+B"]);
    },
  },
  {
    name: "Ctrl+K Ctrl+0 stays with the editor instead of resetting the font size",
    async run(t) {
      const dir = t.dir("chord", { "a.js": "function f() {\n  return 1;\n}\n" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/a.js");
        const size = app.config.fontSize;
        app.updateConfig("fontSize", 15);
        editor.focus();
        __t.key({ key: "k", ctrlKey: true });
        __t.key({ key: "0", ctrlKey: true });
        await __t.sleep(200);
        const after = app.config.fontSize;
        __t.key({ key: "=", code: "Digit0", ctrlKey: true, shiftKey: true });
        await __t.sleep(200);
        const bigger = app.config.fontSize;
        app.updateConfig("fontSize", size);
        await __t.closeAll();
        return { after, bigger };
      }, dir);
      t.eq(r, { after: 15, bigger: 16 });
    },
  },
];
