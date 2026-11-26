const body = ["// MARK: Setup", ...Array.from({ length: 40 }, (_, i) => "const a" + i + " = " + i + ";"), "//#region Helpers", ...Array.from({ length: 40 }, (_, i) => "function f" + i + "() { return " + i + "; }"), "//#endregion"].join("\n") + "\n";

export default [
  {
    name: "the minimap shows // MARK: and #region section headers, and the Monaco version is the new one",
    async run(t) {
      const dir = t.dir("marks", { "a.js": body });
      const r = await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        await app.openFile(p + "/a.js");
        await __t.sleep(800);
        const mm = editor.getOption(monaco.editor.EditorOption.minimap);
        const canvas = document.querySelector(".editor-group.is-focused .minimap canvas.minimap-decorations-layer, .editor-group.is-focused .minimap canvas");
        return { marks: mm.showMarkSectionHeaders, regions: mm.showRegionSectionHeaders, canvas: !!canvas, wrapIndicator: "wordWrapIndicator" in monaco.editor.EditorOption };
      }, dir);
      t.eq(r.marks, true, "MARK: headers are on");
      t.eq(r.regions, true, "#region headers are on");
      t.ok(r.canvas, "the minimap is drawn");
      t.ok(r.wrapIndicator, "Monaco is 0.57 or newer");
    },
  },
];
