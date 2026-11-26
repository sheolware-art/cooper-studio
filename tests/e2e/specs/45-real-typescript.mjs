export default [
  {
    name: "the real vtsls checks types, completes across files, and Monaco's own checks stay quiet",
    needs: ["vtsls"],
    async run(t) {
      const dir = t.dir("real-ts", {
        "package.json": "{\"name\":\"tavuk\"}\n",
        "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"target\":\"ES2022\",\"module\":\"ESNext\",\"moduleResolution\":\"Bundler\"}}\n",
        "kumes.ts": "export const tavuk = { gak: 1, yumurta: \"beyaz\" };\n",
        "main.ts": "import { tavuk } from \"./kumes\";\nconst n: number = \"x\";\ntavuk.\n",
      });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        const uri = () => editor.getModel().uri;
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/main.ts");
          await __t.until(() => app.lsp.clients().some((c) => c.name === "vtsls" && c.state === "ready"), 30000);
          await __t.until(() => monaco.editor.getModelMarkers({ resource: uri(), owner: "lsp" }).some((m) => /not assignable/.test(m.message)), 60000);
          await __t.sleep(1500);
          const markers = monaco.editor.getModelMarkers({ resource: uri() });
          out.typeErrors = markers.filter((m) => /not assignable/.test(m.message)).map((m) => m.owner + "@" + m.startLineNumber);
          out.monacoOff = monaco.languages.typescript.typescriptDefaults.modeConfiguration.diagnostics === false;
          editor.setPosition({ lineNumber: 3, column: 7 });
          editor.focus();
          editor.trigger("test", "editor.action.triggerSuggest", {});
          await __t.until(() => /gak/.test(document.querySelector(".suggest-widget")?.textContent || ""), 30000);
          const list = document.querySelector(".suggest-widget")?.textContent || "";
          out.suggests = ["gak", "yumurta"].filter((w) => list.includes(w));
          editor.trigger("test", "hideSuggestWidget", {});
        } catch (e) {
          out.error = String(e?.message || e);
          out.markers = monaco.editor.getModelMarkers({ resource: uri() }).map((m) => m.owner + ":" + m.message);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir }, 150000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.typeErrors.length, 1, JSON.stringify(r.typeErrors));
      t.eq(r.typeErrors[0], "lsp@2");
      t.eq(r.monacoOff, true);
      t.eq(r.suggests, ["gak", "yumurta"]);
    },
  },
];
