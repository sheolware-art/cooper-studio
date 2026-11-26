export default [
  {
    name: "a JavaScript syntax error shows in the problems panel and opens at its line",
    async run(t) {
      const dir = t.dir("problems", { "bozuk.js": "const tamam = 1;\nconst = 2;\n" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/bozuk.js");
        await __t.until(() => app.problems.counts().error > 0, 15000);
        const counts = app.problems.counts();
        const status = document.getElementById("status-errors").textContent.trim();
        await app.openFile(dir + "/bozuk.js");
        editor.setPosition({ lineNumber: 1, column: 1 });
        editor.focus();
        __t.key({ key: "M", code: "KeyM", ctrlKey: true, shiftKey: true });
        await __t.sleep(300);
        const view = document.getElementById("bottom-panel").dataset.view;
        const row = document.querySelector("#problems-content .prob-row");
        row?.click();
        await __t.sleep(400);
        const line = editor.getPosition().lineNumber;
        ui.toggleBottomPanel();
        await __t.closeAll();
        return { errors: counts.error, status, view, line };
      }, dir);
      t.ok(r.errors >= 1);
      t.ok(/\d/.test(r.status), r.status);
      t.eq(r.view, "problems");
      t.eq(r.line, 2);
    },
  },
];
