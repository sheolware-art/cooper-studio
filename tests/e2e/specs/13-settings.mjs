export default [
  {
    name: "matching bracket boxes, bracket colors, sticky scroll and the overview ruler are on by default like VS Code, and the bracket setting turns them off and on",
    async run(t) {
      const dir = t.dir("brackets", { "a.js": "function f(a) {\n  return [a];\n}\n" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/a.js");
        const opt = () => editor.getOption(monaco.editor.EditorOption.matchBrackets);
        const box = document.getElementById("cfg-matchbrackets");
        const before = { opt: opt(), checked: box.checked };
        const O = monaco.editor.EditorOption;
        const helpers = { colors: editor.getOption(O.bracketPairColorization).enabled, sticky: editor.getOption(O.stickyScroll).enabled, ruler: editor.getOption(O.overviewRulerLanes) > 0 };
        box.checked = false;
        box.dispatchEvent(new Event("change"));
        await __t.sleep(100);
        const off = opt();
        box.checked = true;
        box.dispatchEvent(new Event("change"));
        await __t.sleep(100);
        const on = opt();
        await __t.closeAll();
        return { before, on, off, helpers };
      }, dir);
      t.eq(r.before, { opt: "always", checked: true });
      t.eq(r.helpers, { colors: true, sticky: true, ruler: true });
      t.eq(r.on, "always");
      t.eq(r.off, "never");
    },
  },
];
