const lastUser = (json) => {
  const c = json.messages.at(-1).content;
  return typeof c === "string" ? c : c.map((b) => b.text || "").join("");
};

const numbered = (json) => {
  const m = /<file[^>]*>\n([\s\S]*?)\n<\/file>/.exec(lastUser(json));
  const lines = new Map();
  for (const l of m ? m[1].split("\n") : []) {
    const x = /^(\d+)\| ([\s\S]*)$/.exec(l);
    if (x) lines.set(Number(x[1]), x[2].replace("<|cursor|>", ""));
  }
  return lines;
};

const MODELS = [{ id: "deepseek-v4-pro" }, { id: "deepseek-flash" }, { id: "deepseek-embed-test" }];

export default [
  {
    name: "with an AI service other than Claude, Tab asks that service's fast model with thinking off, drops a suggestion that only undoes your own edit and keeps the rest, and the second reviewer is another model of the same service",
    async run(t) {
      const dir = t.dir("tab-other", { "calc.js": "function area(w, h) {\n  return w * h;\n}\n" });
      const saved = t.ai.state.openaiModels;
      t.ai.state.openaiModels = MODELS;
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.ai.setKey("deepseek", key);
        app.ai.setModel("deepseek", "deepseek-v4-pro");
        app.ai.setProvider("deepseek");
        await app.ai.models("deepseek", true);
        app.aiConnect.close();
        app.updateConfig("aiInlineSuggest", true);
        app.updateConfig("aiSuggestMode", "edits");
        app.aiComplete.clearCache();
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      const asked = [];
      t.ai.state.openai.push(...Array.from({ length: 6 }, () => (json) => {
        asked.push({ model: json.model, thinking: json.thinking ?? null, max: json.max_tokens });
        const l = numbered(json);
        if (l.get(2) !== "  return w * h;") return { content: "<none/>" };
        return { content: "<edit line=\"1\">\n<old>\n" + l.get(1) + "\n</old>\n<new>\nfunction area(w, h) {\n</new>\n</edit>\n<edit line=\"2\">\n<old>\n  return w * h;\n</old>\n<new>\n  return width * h;\n</new>\n</edit>" };
      }));
      const r = await t.page(async (dir) => {
        const out = {};
        const providers = app.ai.providers;
        try {
          await app.openFile(dir + "/calc.js");
          editor.focus();
          editor.executeEdits("keyboard", [{ range: new monaco.Range(1, 15, 1, 16), text: "width" }]);
          editor.setPosition({ lineNumber: 1, column: 20 });
          app.aiComplete.trigger();
          out.shown = !!(await __t.until(() => app.aiComplete.suggestion(), 10000));
          out.sug = app.aiComplete.suggestion();
          app.aiComplete.accept();
          await __t.sleep(300);
          out.more = app.aiComplete.suggestion();
          out.text = editor.getModel().getValue();
          app.ai.providers = async () => [{ id: "deepseek", has_key: true, needs_key: true }];
          app.updateConfig("aiReviewer", "auto");
          out.reviewer = await app.aiReviewer.pick();
        } catch (e) { out.error = String(e?.stack || e); }
        app.ai.providers = providers;
        app.updateConfig("aiReviewer", "off");
        app.aiComplete.dismiss();
        app.updateConfig("aiInlineSuggest", false);
        app.ai.setProvider("claude");
        return out;
      }, dir, 40000);
      t.ai.state.openaiModels = saved;
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(asked[0], { model: "deepseek-flash", thinking: { type: "disabled" }, max: 1024 });
      t.eq(r.shown, true);
      t.eq(r.sug.range[0], 2, "the edit that puts w back on line 1 is dropped: " + JSON.stringify(r.sug));
      t.eq(r.more, null);
      t.eq(r.text, "function area(width, h) {\n  return width * h;\n}\n");
      t.eq(r.reviewer, { provider: "deepseek", model: "deepseek-flash" });
    },
  },
];
