import { reply } from "../fakeai.mjs";

// The fake model reads the numbered file from the request and answers with edit blocks. fn gets the file's
// lines and returns [line, newLines, oldLineCount?] for each edit, or nothing once the edits are in.
const requestText = (json) => {
  const c = json.messages.at(-1).content;
  return typeof c === "string" ? c : c.map((b) => b.text || "").join("");
};
const fileOf = (json) => {
  const m = /<file[^>]*>\n([\s\S]*?)\n<\/file>/.exec(requestText(json));
  const lines = new Map();
  for (const l of m ? m[1].split("\n") : []) {
    const x = /^(\d+)\| ([\s\S]*)$/.exec(l);
    if (x) lines.set(Number(x[1]), x[2].replace("<|cursor|>", ""));
  }
  return lines;
};
const answer = (fn) => (json) => {
  const lines = fileOf(json);
  const edits = fn(lines) || [];
  const old = (n, count) => Array.from({ length: count }, (_, i) => lines.get(n + i)).join("\n");
  const text = edits.length
    ? edits.map(([n, neu, count = 1]) => "<edit line=\"" + n + "\">\n<old>\n" + old(n, count) + "\n</old>\n<new>\n" + neu.join("\n") + "\n</new>\n</edit>").join("\n")
    : "<none/>";
  return { blocks: [reply.text(text)] };
};
const many = (fn, n = 12) => Array.from({ length: n }, () => answer(fn));

async function fresh(t, dir) {
  await t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiConnect.close();
    app.updateConfig("aiInlineSuggest", true);
    app.updateConfig("aiSuggestMode", "edits");
    app.aiComplete.clearCache();
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

async function done(t) {
  await t.page(() => { app.aiComplete.dismiss(); app.updateConfig("aiInlineSuggest", false); return true; });
}

export default [
  {
    name: "Predict the next edit: after you rename a parameter, the matching change on the next line shows in a box beside it, Tab applies it, and the whole file with line numbers and your edit went along",
    async run(t) {
      const dir = t.dir("tab-edit", { "calc.js": "function area(w, h) {\n  return w * h;\n}\n\nconst a = area(2, 3);\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(...many((l) => (l.get(2) === "  return w * h;" ? [[2, ["  return width * h;"]]] : [])));
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await app.openFile(dir + "/calc.js");
          editor.focus();
          editor.executeEdits("keyboard", [{ range: new monaco.Range(1, 15, 1, 16), text: "width" }]);
          editor.setPosition({ lineNumber: 1, column: 20 });
          app.aiComplete.trigger();
          out.shown = !!(await __t.until(() => app.aiComplete.suggestion(), 10000));
          out.sug = app.aiComplete.suggestion();
          out.box = document.querySelector(".ai-tab-box")?.textContent;
          out.ins = document.querySelector(".ai-tab-box .ai-tab-ins")?.textContent;
          out.tab = __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(100);
          out.text = editor.getModel().getValue();
          out.cursor = editor.getPosition();
          out.after = app.aiComplete.suggestion();
          await __t.sleep(400);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 40000);
      await done(t);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.shown, true);
      t.eq(r.sug, { state: "show", text: "idth", range: [2, 11, 2, 11], more: 0 });
      t.eq(r.box, "  return width * h;Tab ⇥ accept");
      t.eq(r.ins, "idth");
      t.eq(r.tab, true);
      t.eq(r.text, "function area(width, h) {\n  return width * h;\n}\n\nconst a = area(2, 3);\n");
      t.eq(r.cursor, { lineNumber: 2, column: 15 });
      t.eq(r.after, null);
      const req = t.ai.claudeRequests()[0].body;
      t.eq(req.model, "claude-haiku-5-5");
      t.eq(req.max_tokens, 1024);
      const sent = requestText(req);
      t.ok(sent.includes("<recent_edits") && sent.includes("- function area(w, h) {") && sent.includes("+ function area(width, h) {"), sent);
      t.ok(sent.includes("<file>\n1| function area(width<|cursor|>, h) {\n2|   return w * h;\n3| }\n4| \n5| const a = area(2, 3);\n6| \n</file>"), sent);
      t.ok(/predict the user's next edits/i.test(JSON.stringify(req.system)), JSON.stringify(req.system).slice(0, 200));
      t.ok(t.ai.claudeRequests().length >= 2, "accepting the last edit asks for the next one straight away");
    },
  },
  {
    name: "edits far down the file come from one answer: Tab ⇥ ↓ line 82 jumps there, Tab applies it, the next edit (line 85) follows without a new request, and Esc dismisses",
    async run(t) {
      const lines = ["const total = 0;"];
      for (let i = 2; i <= 80; i++) lines.push("// filler line " + i);
      lines.push("function report() {", "  console.log(total);", "}", "", "export { total };", "");
      const dir = t.dir("tab-far", { "m.js": lines.join("\n") });
      await fresh(t, dir);
      let phase = 1;
      t.ai.state.claude.push(...many((l) => {
        if (phase === 2) return l.get(40) === "// filler line 40" ? [[40, ["// line forty"]]] : [];
        const out = [];
        if (l.get(82) === "  console.log(total);") out.push([82, ["  console.log(sum);"]]);
        if (l.get(85) === "export { total };") out.push([85, ["export { sum };"]]);
        return out;
      }, 20));
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await app.openFile(dir + "/m.js");
          editor.focus();
          editor.executeEdits("keyboard", [{ range: new monaco.Range(1, 7, 1, 12), text: "sum" }]);
          editor.setPosition({ lineNumber: 1, column: 10 });
          const s0 = app.aiComplete.stats();
          app.aiComplete.trigger();
          out.shown = !!(await __t.until(() => app.aiComplete.suggestion(), 10000));
          out.first = app.aiComplete.suggestion();
          out.pill = document.querySelector(".ai-tab-jump")?.textContent;
          out.key1 = document.querySelector(".ai-tab-key")?.textContent;
          __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(80);
          out.jumped = { cursor: editor.getPosition(), sug: app.aiComplete.suggestion(), pill: !!document.querySelector(".ai-tab-jump") };
          __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(80);
          out.line82 = editor.getModel().getLineContent(82);
          out.second = app.aiComplete.suggestion();
          out.requestsSoFar = app.aiComplete.stats().requests - s0.requests;
          __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(80);
          __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(80);
          out.line85 = editor.getModel().getLineContent(85);
          const s1 = app.aiComplete.stats();
          out.delta = { jumps: s1.jumps - s0.jumps, accepted: s1.accepted - s0.accepted };
          await __t.sleep(300);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 40000);
      phase = 2;
      const r2 = await t.page(async () => {
        const out = {};
        try {
          app.aiComplete.dismiss();
          editor.setPosition({ lineNumber: 40, column: 3 });
          app.aiComplete.clearCache();
          app.aiComplete.trigger();
          out.shown = !!(await __t.until(() => app.aiComplete.suggestion()?.text === "line forty", 10000));
          out.esc = __t.key({ key: "Escape", keyCode: 27 }, document.activeElement);
          await __t.sleep(50);
          out.afterEsc = app.aiComplete.suggestion();
          out.line40 = editor.getModel().getLineContent(40);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 40000);
      await done(t);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r2.error, undefined, JSON.stringify(r2));
      t.eq(r.shown, true);
      t.eq(r.first, { state: "jump", text: "sum", range: [82, 15, 82, 20], more: 1 });
      t.eq(r.pill, "Tab ⇥ ↓ line 82");
      t.eq(r.key1, "Tab ⇥ go there · 1 more");
      t.eq(r.jumped, { cursor: { lineNumber: 82, column: 15 }, sug: { state: "show", text: "sum", range: [82, 15, 82, 20], more: 1 }, pill: false });
      t.eq(r.line82, "  console.log(sum);");
      t.eq(r.second, { state: "jump", text: "sum", range: [85, 10, 85, 15], more: 0 });
      t.eq(r.line85, "export { sum };");
      t.eq(r.requestsSoFar, 1, "the second edit came from the same answer");
      t.eq(r.delta, { jumps: 2, accepted: 2 });
      t.eq(r2.shown, true);
      t.eq(r2.esc, true);
      t.eq(r2.afterEsc, null);
      t.eq(r2.line40, "// filler line 40");
    },
  },
  {
    name: "in a very large file the request shows the part around the cursor plus every far line that uses the name you changed, so an edit 1400 lines down is still suggested",
    async run(t) {
      const lines = ["let count = 0;"];
      for (let i = 2; i <= 1500; i++) lines.push(i === 1400 ? "count += 1;" : "// filler line " + i);
      const dir = t.dir("tab-big", { "big.js": lines.join("\n") + "\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(...many((l) => (l.get(1400) === "count += 1;" ? [[1400, ["total += 1;"]]] : [])));
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await app.openFile(dir + "/big.js");
          editor.focus();
          editor.executeEdits("keyboard", [{ range: new monaco.Range(1, 5, 1, 10), text: "total" }]);
          editor.setPosition({ lineNumber: 1, column: 10 });
          app.aiComplete.trigger();
          out.shown = !!(await __t.until(() => app.aiComplete.suggestion(), 10000));
          out.sug = app.aiComplete.suggestion();
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 40000);
      await done(t);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.shown, true);
      t.eq(r.sug, { state: "jump", text: "total", range: [1400, 1, 1400, 6], more: 0 });
      const sent = requestText(t.ai.claudeRequests()[0].body);
      t.ok(sent.includes('<file partial="true">'), "a large file is sent in parts");
      t.ok(sent.includes("\n101| // filler line 101\n…\n1398| // filler line 1398\n1399| // filler line 1399\n1400| count += 1;\n1401| // filler line 1401"), sent.slice(-900));
      t.ok(!sent.includes("\n700| "), "lines far from the cursor that do not use the name stay out");
    },
  },
  {
    name: "an insertion at the cursor is ghost text, Tab on it goes on to the next edit of the same answer, and a model that answers with only the new code still works",
    async run(t) {
      const dir = t.dir("tab-ghost", { "m.py": "def add(a, b):\n    \n", "n.py": "def sub(a, b):\n    \n", "o.py": "def mul(a, b):\n    \n\nprint(mul(2, 3))\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(...Array.from({ length: 16 }, () => (json) => {
        const text = requestText(json);
        if (/^File: n\.py /.test(text) && !text.includes("return a - b")) return { blocks: [reply.text("return a - b")] };
        return answer((l) => {
          if (l.get(1) === "def add(a, b):" && l.get(2) === "    ") return [[2, ["    return a + b"]]];
          if (l.get(1) === "def mul(a, b):") {
            const out = [];
            if (l.get(2) === "    ") out.push([2, ["    return a * b"]]);
            if (l.get(4) === "print(mul(2, 3))") out.push([4, ["print(mul(2, 3), mul(4, 5))"]]);
            return out;
          }
          return [];
        })(json);
      }));
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          for (const [file, key] of [["m.py", "add"], ["n.py", "sub"], ["o.py", "mul"]]) {
            await app.openFile(dir + "/" + file);
            editor.focus();
            editor.setPosition({ lineNumber: 2, column: 5 });
            const before = app.aiComplete.stats().shown;
            app.aiComplete.trigger();
            await __t.until(() => app.aiComplete.stats().shown > before, 10000);
            await __t.sleep(300);
            out[key + "Box"] = app.aiComplete.suggestion();
            editor.trigger("test", "editor.action.inlineSuggest.commit", {});
            await __t.sleep(200);
            out[key] = editor.getModel().getLineContent(2);
            if (key === "mul") {
              out.next = !!(await __t.until(() => app.aiComplete.suggestion(), 3000));
              out.nextSug = app.aiComplete.suggestion();
              __t.key({ key: "Tab" }, document.activeElement);
              await __t.sleep(60);
              __t.key({ key: "Tab" }, document.activeElement);
              await __t.sleep(80);
              out.line4 = editor.getModel().getLineContent(4);
            }
          }
          const P = app.aiComplete._parse;
          const L = app.aiComplete._locate;
          out.parse = [
            P("<none/>"),
            P("return x"),
            P('<edit line="2">\n<old>\n2| b = 2\n</old>\n<new>\n2| b = 20\n</new>\n</edit>'),
            P('<edit line="3">\n<old>\nc = 3\n</old>\n<new>\n</new>\n</edit>'),
          ];
          const file = ["a = 1", "b = 2", "c = 3", "b = 2"];
          out.locate = [
            L(file, { line: 4, old: ["b = 2"], neu: ["b = 20"] }, 1),
            L(file, { line: 0, old: ["b = 2"], neu: ["b = 20"] }, 1),
            L(file, { line: 3, old: ["c = 3"], neu: [] }, 1),
            L(file, { line: 2, old: ["  b = 2  "], neu: ["b = 3"] }, 1),
            L(file, { line: 2, old: ["zzz"], neu: ["b = 3"] }, 1),
          ];
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 40000);
      await done(t);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.addBox, null, "an insertion at the cursor is not shown as a box");
      t.eq(r.add, "    return a + b");
      t.eq(r.subBox, null);
      t.eq(r.sub, "    return a - b");
      t.eq(r.mulBox, null);
      t.eq(r.mul, "    return a * b");
      t.eq(r.next, true);
      t.eq(r.nextSug, { state: "jump", text: ", mul(4, 5)", range: [4, 16, 4, 16], more: 0 });
      t.eq(r.line4, "print(mul(2, 3), mul(4, 5))");
      t.eq(r.parse, [
        [],
        null,
        [{ line: 2, old: ["b = 2"], neu: ["b = 20"] }],
        [{ line: 3, old: ["c = 3"], neu: [] }],
      ]);
      t.eq(r.locate, [
        { range: [4, 6, 4, 6], text: "0" },
        { range: [2, 6, 2, 6], text: "0" },
        { range: [3, 1, 4, 1], text: "" },
        { range: [2, 5, 2, 6], text: "3" },
        null,
      ]);
    },
  },
  {
    name: "Tab adds a missing import: the name's definition in another project file goes into the request, the import is suggested at the top, and the other open tabs' signatures go along",
    async run(t) {
      const dir = t.dir("tab-import", {
        "src/math.js": "export function addNumbers(a, b) {\n  return a + b;\n}\n",
        "src/util.js": "export function other() {\n  return 1;\n}\nexport const NAME = \"x\";\n",
        "src/app.js": "import { other } from \"./util.js\";\n\nconst x = other();\n",
      });
      await fresh(t, dir);
      const IMPORT = 'import { addNumbers } from "./math.js";';
      t.ai.state.claude.push(...many((l) => ([...l.values()].some((v) => v.includes("addNumbers(")) && ![...l.values()].includes(IMPORT) ? [[1, ['import { other } from "./util.js";', IMPORT]]] : [])));
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await app.openFile(dir + "/src/util.js");
          await app.openFile(dir + "/src/app.js");
          editor.focus();
          editor.executeEdits("keyboard", [{ range: new monaco.Range(3, 19, 3, 19), text: "\nconst y = addNumbers(1, 2);" }]);
          editor.setPosition({ lineNumber: 4, column: 28 });
          out.unknown = app.aiComplete._unknownNames(editor.getModel(), editor.getPosition());
          app.aiComplete.trigger();
          out.shown = !!(await __t.until(() => app.aiComplete.suggestion(), 10000));
          out.sug = app.aiComplete.suggestion();
          __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(80);
          __t.key({ key: "Tab" }, document.activeElement);
          await __t.sleep(80);
          out.text = editor.getModel().getValue();
          await __t.sleep(300);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 40000);
      await done(t);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.unknown, ["addNumbers"]);
      t.eq(r.shown, true);
      t.eq(r.sug, { state: "jump", text: IMPORT + "\n", range: [2, 1, 2, 1], more: 0 });
      t.eq(r.text, 'import { other } from "./util.js";\n' + IMPORT + "\n\nconst x = other();\nconst y = addNumbers(1, 2);\n");
      const sent = requestText(t.ai.claudeRequests()[0].body);
      t.ok(sent.includes("<defined_elsewhere>\nsrc/math.js:1: export function addNumbers(a, b) {"), sent.slice(0, 1200));
      t.ok(sent.includes("<open_files>\nsrc/util.js:\n  export function other()\n  export const NAME = \"x\";"), sent.slice(0, 1200));
      t.ok(/add the import as one of the edits/.test(JSON.stringify(t.ai.claudeRequests()[0].body.system)), "the model is told to add imports");
    },
  },
];
