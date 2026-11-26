export default [
  {
    name: "the real VS Code HTML, CSS and JSON servers: schema check in package.json, unknown CSS property, HTML tag completion",
    needs: ["vscode-json-language-server", "vscode-css-language-server", "vscode-html-language-server"],
    async run(t) {
      const dir = t.dir("real-web", {
        "package.json": "{\n  \"name\": \"tavuk\",\n  \"version\": 1\n}\n",
        "style.css": "a {\n  colr: red;\n}\n",
        "index.html": "<html>\n<body>\n<di\n</body>\n</html>\n",
      });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        const msgs = (uri) => monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.owner + ">" + m.startLineNumber + ":" + m.message);
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/package.json");
          let uri = editor.getModel().uri;
          await __t.until(() => msgs(uri).some((m) => /^lsp>3:/.test(m)), 60000);
          out.json = msgs(uri);
          await app.openFile(dir + "/style.css");
          uri = editor.getModel().uri;
          await __t.until(() => msgs(uri).some((m) => /^lsp>2:.*colr/.test(m)), 30000);
          out.css = msgs(uri);
          await app.openFile(dir + "/index.html");
          await __t.until(() => app.lsp.clients().some((c) => c.name === "vscode-html-language-server" && c.state === "ready"), 30000);
          await __t.sleep(1000);
          editor.setPosition({ lineNumber: 3, column: 4 });
          editor.focus();
          editor.trigger("test", "editor.action.triggerSuggest", {});
          await __t.until(() => (document.querySelector(".suggest-widget")?.textContent || "").includes("div"), 20000);
          out.html = (document.querySelector(".suggest-widget")?.textContent || "").includes("div");
          editor.trigger("test", "hideSuggestWidget", {});
          out.servers = app.lsp.clients().filter((c) => c.state === "ready").map((c) => c.name).sort();
        } catch (e) {
          out.error = String(e?.message || e);
          out.json = out.json || msgs(monaco.Uri.file(dir + "/package.json"));
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir }, 150000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(r.json.some((m) => /^lsp>3:.*(Incorrect type|string)/i.test(m)), JSON.stringify(r.json));
      t.ok(!r.json.some((m) => /^json>/.test(m)), JSON.stringify(r.json));
      t.ok(r.css.some((m) => /^lsp>2:.*Unknown property/i.test(m)) && !r.css.some((m) => /^css>/.test(m)), JSON.stringify(r.css));
      t.eq(r.html, true);
      t.eq(r.servers, ["vscode-css-language-server", "vscode-html-language-server", "vscode-json-language-server"]);
    },
  },
];
