import path from "node:path";
import { reply } from "../fakeai.mjs";
import { FAKE_MCP } from "./63-mcp.mjs";

const SCRIPT = `
cooper.statusItem({ text: "script-alive" });
cooper.command({ id: "shout", title: "Shout", keys: "Ctrl+Alt+Y", run: () => { window.__shouted = (window.__shouted || 0) + 1; } });
window.__farmScript = (window.__farmScript || 0) + 1;
return () => { window.__farmScriptGone = (window.__farmScriptGone || 0) + 1; };
`;

function farmKit(mcp) {
  return {
    "cooper-extension.json": JSON.stringify({
      name: "farm-kit", version: "1.0.0", displayName: "Farm kit",
      tasks: [{ id: "hello", label: "Say hello", command: "echo hello-from-task > task-out.txt" }],
      commands: [
        { id: "big", title: "Big font", steps: [{ setting: { key: "fontSize", value: 21 } }] },
        { id: "bad", title: "Bad", steps: [{ command: "no.such.command" }] },
      ],
      keybindings: [{ command: "big", key: "Ctrl+Alt+B" }],
      toolbar: [{ id: "big", label: "Big", icon: "sparkles", command: "big" }],
      statusBar: [{ text: "farm-status", tooltip: "Farm", command: "big" }],
      hide: ["btn-git", "btn-ai"],
      styles: ["styles/a.css"],
      settings: { minimap: false, tabSize: 7, aiMode: "full" },
      mcpServers: { farmhens: { command: process.execPath, args: [mcp] } },
      aiCommands: [{ name: "moo", note: "Moo", prompt: "Say moo about {target}." }],
      aiInstructions: { file: "AI.md" },
      scripts: ["main.js"],
    }),
    "styles/a.css": "#status-lines { letter-spacing: 3px; }",
    "AI.md": "Always call the user Farmer.",
    "main.js": SCRIPT,
  };
}

const RUNNER = `#!/bin/sh
[ -n "$HEN_MARK" ] && echo "$*" >> "$HEN_MARK"
[ $# -eq 0 ] && set -- $(find . -name '*.hentest' | sort)
awk '/^test "/ { match($0, /"[^"]+"/); n = substr($0, RSTART + 1, RLENGTH - 2); i++; if (n ~ /fail/) print "not ok " i " - " n; else if (n ~ /skip/) print "ok " i " - " n " # SKIP"; else print "ok " i " - " n }' "$@"
exit 0
`;

const KERNEL = `
const vm = require("vm");
const rl = require("readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const ctx = vm.createContext({});
let count = 0;
send({ type: "ready", version: "js-1" });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  count++;
  ctx.print = (t) => send({ id: m.id, type: "stream", name: "stdout", text: String(t) + "\\n" });
  try {
    const v = vm.runInContext(m.code, ctx);
    if (v !== undefined) send({ id: m.id, type: "execute_result", count, data: { "text/plain": String(v) } });
    send({ id: m.id, type: "done", count, ok: true });
  } catch (e) {
    send({ id: m.id, type: "error", ename: e.name, evalue: e.message, traceback: [String(e.stack)] });
    send({ id: m.id, type: "done", count, ok: false });
  }
});
`;

async function clean(t, dir) {
  await t.page(async ({ dir }) => {
    for (const x of app.extensions.list()) { await app.extensions.setEnabled(x.id, true); await app.extensions.drop(x.id); }
    await __t.openFolder(dir);
    await __t.closeAll();
    return true;
  }, { dir });
}

export default [
  {
    name: "an extension adds tasks, commands, shortcuts, toolbar and status bar items, styles, hidden parts, settings, MCP servers, AI commands, AI instructions and a script; turning it off takes them away and removing it puts the settings back",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const work = t.dir("farm-work", { "README.md": "farm\n" });
      const bin = t.dir("farm-mcp", { "fake-mcp.js": FAKE_MCP });
      await clean(t, work);
      const r = await t.page(async ({ files, work }) => {
        const out = {};
        const has = (id) => app.commands.all().some((c) => c.id === id);
        const shown = (id) => { const n = document.getElementById(id); return !!n && getComputedStyle(n).display !== "none"; };
        const statusTexts = () => [...document.querySelectorAll(".status-right .ext-status")].map((n) => n.textContent);
        try {
          out.before = { minimap: app.config.minimap, tabSize: app.config.tabSize, aiMode: app.config.aiMode, spacing: getComputedStyle(document.getElementById("status-lines")).letterSpacing };
          window.__farmScript = 0; window.__farmScriptGone = 0; window.__shouted = 0;
          const w = await app.extensions.write("farm-kit", files);
          out.problems = w.problems;
          out.summary = app.extensions.summary(w.ext.manifest);
          out.programs = app.extensions.programs(w.ext.manifest);

          out.task = has("task.farm-kit.hello");
          await app.commands.exec("task.farm-kit.hello");
          await __t.until(() => app.fsx.exists(work + "/task-out.txt"), 20000);
          out.taskOut = (await app.fsx.readText(work + "/task-out.txt")).trim();

          app.updateConfig("fontSize", 13);
          await app.commands.exec("ext.farm-kit.big");
          out.fontAfterCommand = app.config.fontSize;
          out.badCommand = has("ext.farm-kit.bad");
          out.keys = [app.keys.combos("ext.farm-kit.big"), app.keys.combos("ext.farm-kit.shout")];
          app.updateConfig("fontSize", 13);
          document.getElementById("btn-ext-farm-kit-big").click();
          await __t.until(() => app.config.fontSize === 21, 5000);
          out.fontAfterButton = app.config.fontSize;
          out.status = statusTexts();
          out.hidden = { git: shown("btn-git"), ai: shown("btn-ai") };
          out.spacing = getComputedStyle(document.getElementById("status-lines")).letterSpacing;
          out.settings = { minimap: app.config.minimap, tabSize: app.config.tabSize, aiMode: app.config.aiMode };
          await __t.until(() => app.mcp.servers().some((s) => s.name === "farmhens" && s.status === "ready"), 20000);
          out.mcpTools = app.aiTools.TOOLS.map((x) => x.name).filter((n) => n.startsWith("mcp__farmhens"));
          out.moo = app.aiCommands.expand("/moo")?.prompt || "";
          out.instructions = app.extensions.aiInstructions();
          out.script = window.__farmScript;
          await app.commands.exec("ext.farm-kit.shout");
          out.shouted = window.__shouted;

          await app.extensions.setEnabled("farm-kit", false);
          await __t.until(() => !app.mcp.servers().some((s) => s.name === "farmhens"), 10000);
          out.off = {
            task: has("task.farm-kit.hello"), command: has("ext.farm-kit.big"), shout: has("ext.farm-kit.shout"),
            keys: app.keys.combos("ext.farm-kit.big"), button: !!document.getElementById("btn-ext-farm-kit-big"), status: statusTexts(),
            git: shown("btn-git"), spacing: getComputedStyle(document.getElementById("status-lines")).letterSpacing,
            mcp: app.aiTools.TOOLS.some((x) => x.name.startsWith("mcp__farmhens")), moo: !!app.aiCommands.expand("/moo"),
            instructions: app.extensions.aiInstructions().length, gone: window.__farmScriptGone, minimap: app.config.minimap,
            listed: app.extensions.list().map((x) => x.id + ":" + app.extensions.enabled(x.id)),
          };
          await app.extensions.setEnabled("farm-kit", true);
          out.on = { script: window.__farmScript, command: has("ext.farm-kit.big"), status: statusTexts().length };
          await app.extensions.drop("farm-kit");
          out.dropped = { minimap: app.config.minimap, tabSize: app.config.tabSize, defaults: [app.configDefaults.minimap, app.configDefaults.tabSize], status: statusTexts().length, gone: window.__farmScriptGone };
        } catch (e) {
          out.error = String(e?.stack || e);
        }
        return out;
      }, { files: farmKit(path.join(bin, "fake-mcp.js")), work }, 120000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.problems.length, 3, JSON.stringify(r.problems));
      t.ok(r.problems.some((p) => /^command Bad: .*no\.such\.command/.test(p)), JSON.stringify(r.problems));
      t.ok(r.problems.some((p) => /^hide btn-ai: .*stays visible/.test(p)), JSON.stringify(r.problems));
      t.ok(r.problems.some((p) => /^settings: aiMode can only be changed by the user/.test(p)), JSON.stringify(r.problems));
      t.ok(/1 task/.test(r.summary) && /2 commands/.test(r.summary) && /3 settings/.test(r.summary) && /1 MCP server/.test(r.summary) && /1 script/.test(r.summary) && /AI instructions/.test(r.summary), r.summary);
      t.ok(r.programs.some((p) => /code inside Cooper with full access \(main\.js\)/.test(p)) && r.programs.some((p) => /^MCP server farmhens/.test(p)) && r.programs.includes("echo hello-from-task > task-out.txt"), JSON.stringify(r.programs));
      t.eq(r.task, true);
      t.eq(r.taskOut, "hello-from-task");
      t.eq(r.fontAfterCommand, 21);
      t.eq(r.badCommand, false);
      t.eq(r.keys, [["Ctrl+Alt+B"], ["Ctrl+Alt+Y"]]);
      t.eq(r.fontAfterButton, 21);
      t.eq(r.status.sort(), ["farm-status", "script-alive"]);
      t.eq(r.hidden, { git: false, ai: true });
      t.eq(r.spacing, "3px");
      t.eq(r.settings, { minimap: false, tabSize: 7, aiMode: r.before.aiMode });
      t.ok(r.mcpTools.length >= 2, JSON.stringify(r.mcpTools));
      t.ok(/Say moo about/.test(r.moo), r.moo);
      t.eq(r.instructions, [{ name: "farm-kit", text: "Always call the user Farmer." }]);
      t.eq(r.script, 1);
      t.eq(r.shouted, 1);
      t.eq(r.off, { task: false, command: false, shout: false, keys: [], button: false, status: [], git: true, spacing: r.before.spacing, mcp: false, moo: false, instructions: 0, gone: 1, minimap: false, listed: ["farm-kit:false"] });
      t.eq(r.on, { script: 2, command: true, status: 2 });
      t.eq(r.dropped, { minimap: r.dropped.defaults[0], tabSize: r.dropped.defaults[1], defaults: r.dropped.defaults, status: 0, gone: 2 });
    },
  },
  {
    name: "an extension adds a test framework to the test explorer and a notebook kernel for another language",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const mark = path.join(t.dir("hen-mark", {}), "args.txt");
      const work = t.dir("hen-tests-work", {
        "checks.hentest": 'test "lays eggs"\ntest "fails on purpose"\n\ntest "skip this one"\n',
        "more/other.hentest": 'test "second file"\n',
        "calc.ipynb": JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { name: "node", display_name: "Node", language: "javascript" } }, cells: [
          { cell_type: "code", metadata: {}, source: ["let x = 6 * 7;\n", "print('hi');\n", "x"], outputs: [], execution_count: null },
          { cell_type: "code", metadata: {}, source: ["throw new Error('boom')"], outputs: [], execution_count: null },
        ] }),
      });
      await clean(t, work);
      const files = {
        "cooper-extension.json": JSON.stringify({
          name: "hen-tests", version: "0.1.0",
          testFrameworks: [{ id: "hentest", label: "Hen tests", files: "\\.hentest$", tests: '^test "(?<name>[^"]+)"', command: "${extensionPath}/bin/run-tests", args: ["${relativeFiles}"], argsAll: [], report: "tap", env: { HEN_MARK: mark } }],
          notebookKernels: [{ language: "javascript", label: "Node", command: process.execPath, args: ["${extensionPath}/kernel.js"] }],
        }),
        "bin/run-tests": RUNNER,
        "kernel.js": KERNEL,
      };
      const r = await t.page(async ({ files, work }) => {
        const out = {};
        try {
          const w = await app.extensions.write("hen-tests", files);
          out.problems = w.problems;
          out.frameworks = app.tests.frameworks().filter((f) => f.extension).map((f) => f.label);
          await app.tests.scan();
          out.found = app.tests.list().map((f) => f.file + ":" + f.kind + ":" + f.tests.map((x) => x.name + "@" + x.line).join(","));
          const all = await app.tests.run("all", { quiet: true });
          out.all = Object.fromEntries(all.tests.map((x) => [x.id, x.status]));
          const one = await app.tests.run(app.tests.find("more/other.hentest"), { quiet: true });
          out.one = one.tests.map((x) => x.status);
          out.kernels = app.notebook.kernels().map((k) => k.language + ":" + k.label);
          await app.openFile(work + "/calc.ipynb");
          out.cells = (await app.notebook.run(work + "/calc.ipynb", "all")).map((c) => c.count + "|" + c.output);
          out.kernel = app.notebook.kernel(work + "/calc.ipynb");
          out.label = document.querySelector(".nb-kernel")?.textContent || "";
          await __t.closeAll();
          await app.extensions.drop("hen-tests");
          await app.tests.scan();
          out.after = { tests: app.tests.list().length, kernels: app.notebook.kernels().length };
        } catch (e) {
          out.error = String(e?.stack || e);
        }
        return out;
      }, { files, work }, 120000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.problems, []);
      t.eq(r.frameworks, ["Hen tests"]);
      t.eq(r.found.sort(), ["checks.hentest:ext:hen-tests:hentest:lays eggs@1,fails on purpose@2,skip this one@4", "more/other.hentest:ext:hen-tests:hentest:second file@1"]);
      t.eq(r.all, { "checks.hentest::lays eggs": "passed", "checks.hentest::fails on purpose": "failed", "checks.hentest::skip this one": "skipped", "more/other.hentest::second file": "passed" });
      t.eq(r.one, ["passed"]);
      const fs = await import("node:fs");
      t.eq(fs.readFileSync(mark, "utf8").replace(/\n$/, "").split("\n"), ["", "more/other.hentest"]);
      t.eq(r.kernels, ["javascript:Node"]);
      t.eq(r.cells, ["1|hi\n42", "2|Error: boom"], JSON.stringify(r));
      t.eq(r.kernel.version, "js-1");
      t.ok(/^Node js-1 · idle$/.test(r.label), r.label);
      t.eq(r.after, { tests: 0, kernels: 0 });
    },
  },
  {
    name: "the assistant writes an extension with a task and a script, even in Full control the user has to approve it because it runs code, its AI instructions reach the next chat, and the assistant turns it off on its own",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const dir = t.dir("ai-ext-points", { "README.md": "x\n" });
      await clean(t, dir);
      await t.page(async ({ key }) => {
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("full");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        return true;
      }, { key: t.ai.key });
      t.ai.reset();
      const files = {
        "cooper-extension.json": JSON.stringify({ name: "my-tools", version: "1.0.0", tasks: [{ label: "Build", command: "make" }], aiInstructions: "Speak like a pirate.", scripts: ["s.js"] }),
        "s.js": "window.__myTools = true;",
      };
      t.ai.state.claude.push(
        { blocks: [reply.tool("extension_guide", {})] },
        { blocks: [reply.tool("install_extension", { name: "my-tools", files })] },
        { blocks: [reply.text("Installed.")] },
        { blocks: [reply.tool("turn_extension", { name: "my-tools", on: false })] },
        { blocks: [reply.text("Turned off.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          let done = app.aiChat.send("make me a build task");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.ask = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await done;
          out.script = window.__myTools === true;
          out.task = app.commands.all().some((c) => c.id.startsWith("task.my-tools."));
          await app.aiChat.send("now turn it off");
          out.on = app.extensions.enabled("my-tools");
          out.taskAfter = app.commands.all().some((c) => c.id.startsWith("task.my-tools."));
          await app.extensions.setEnabled("my-tools", true);
          await app.extensions.drop("my-tools");
        } catch (e) {
          out.error = String(e?.stack || e);
        }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const reqs = t.ai.claudeRequests();
      t.ok(reqs[0].body.tools.some((x) => x.name === "turn_extension"), "turn_extension offered");
      const guide = reqs[1].body.messages[reqs[1].body.messages.length - 1].content[0].content;
      t.ok(["testFrameworks", "notebookKernels", "tasks", "keybindings", "mcpServers", "aiInstructions", "scripts"].every((k) => guide.includes(k)), "guide covers the new parts");
      t.ok(/Install extension/.test(r.ask) && /code inside Cooper with full access/.test(r.ask), r.ask);
      t.eq(r.script, true);
      t.eq(r.task, true);
      const system = JSON.stringify(reqs[3].body.system);
      t.ok(/Speak like a pirate/.test(system) && /my-tools/.test(system), system.slice(-400));
      t.ok(!/Speak like a pirate/.test(JSON.stringify(reqs[0].body.system)), "no instructions before install");
      t.eq(r.on, false);
      t.eq(r.taskAfter, false);
    },
  },
];
