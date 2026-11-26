export default [
  {
    name: "the editor theme list is one plain list with VS Code Dark and Light, removed themes move to a close one, the old light theme moves to GitHub Light, and every theme sets its own background",
    async run(t) {
      const r = await t.page(async () => {
        const out = {};
        const select = document.getElementById("cfg-editortheme");
        out.groups = select.querySelectorAll("optgroup").length;
        out.names = [...select.querySelectorAll("option")].map((o) => o.textContent);
        out.paper = !!select.querySelector('option[value="centaurs-paper"]');
        const bgs = {};
        for (const o of select.querySelectorAll("option")) {
          app.updateConfig("editorTheme", o.value);
          bgs[o.value] = getComputedStyle(document.documentElement).getPropertyValue("--editor-bg").trim() + "/" + document.documentElement.getAttribute("data-editor-theme");
        }
        out.bgs = bgs;
        app.updateConfig("editorTheme", "centaurs-paper");
        app.applyEditorTheme("centaurs-paper");
        out.migrated = app.config.editorTheme;
        app.updateConfig("editorTheme", "centaurs-soft");
        app.applyEditorTheme("centaurs-soft");
        out.sunMoved = app.config.editorTheme;
        out.moved = {};
        for (const old of ["rose-pine", "rose-pine-dawn", "tokyo-night-light", "gruvbox-dark", "centaurs-purple", "centaurs-balance"]) {
          app.updateConfig("editorTheme", old);
          app.applyEditorTheme(old);
          out.moved[old] = app.config.editorTheme;
        }
        app.updateConfig("editorTheme", "sheolware-purple");
        return out;
      }, null, 30000);
      t.eq(r.groups, 0, "no group headings");
      t.eq(r.names, ["Sheolware", "Sheolware Sun", "VS Code Dark", "VS Code Light", "Dracula", "Tokyo Night", "One Dark Pro", "Catppuccin Mocha", "Nord", "GitHub Dark", "GitHub Light", "Catppuccin Latte"]);
      t.eq(r.moved, { "rose-pine": "sheolware-purple", "rose-pine-dawn": "vscode-light", "tokyo-night-light": "vscode-light", "gruvbox-dark": "vscode-dark", "centaurs-purple": "sheolware-purple", "centaurs-balance": "sheolware-balance" });
      t.eq(r.paper, false);
      t.eq(r.migrated, "github-light");
      t.eq(r.sunMoved, "sheolware-balance", "the removed old Sun theme moves to the new Sheolware Sun");
      t.eq(r.bgs.dracula.toLowerCase(), "#282a36/dark");
      t.eq(r.bgs["github-light"], "#ffffff/light");
      t.eq(r.bgs["vscode-dark"], "#1e1e1e/dark");
      t.eq(r.bgs["vscode-light"], "#ffffff/light");
      const { ["vscode-light"]: _, ...rest } = r.bgs;
      t.eq(new Set(Object.values(rest)).size, Object.keys(rest).length);
    },
  },
];
