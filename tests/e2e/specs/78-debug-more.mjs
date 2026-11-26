import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";
import { FAKE_DAP } from "./49-swift-elixir-debug.mjs";

const LOOP = "let total = 0;\nfor (let i = 0; i < 6; i++) {\n  total += i;\n  const twice = total * 2;\n}\nconsole.log(\"done\", total);\n";

export default [
  {
    name: "Node: a logpoint prints without stopping, a hit count stops on the third pass and later, and watch expressions show their values each stop",
    needs: ["node"],
    async run(t) {
      const dir = t.dir("dbg-more", { "loop.js": LOOP });
      const r = await t.page(async (dir) => {
        const D = app.debug;
        const out = {};
        const paused = () => D.state().status === "stopped" && D.state().frames.length;
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          await app.openFile(dir + "/loop.js");
          D.removeAll();
          for (const w of D.watches()) D.removeWatch(w.expression);
          const file = dir + "/loop.js";
          D.setOptions(file, 3, { log: "pass i={i} total={total}" });
          D.setOptions(file, 4, { hit: "3" });
          let bad = "";
          try { D.setOptions(file, 4, { hit: "three" }); } catch (e) { bad = String(e.message); }
          out.bad = bad;
          D.setOptions(file, 4, { hit: "3" });
          await D.addWatch("total * 10");
          await D.addWatch("nope.x");
          out.glyphs = editor.getModel().getAllDecorations().map((d) => d.options.glyphMarginClassName).filter((c) => /cooper-bp/.test(c || "")).sort();
          out.notPaused = D.watches().map((w) => w.value);
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(paused, 40000);
          await __t.sleep(300);
          out.first = { line: D.state().frames[0]?.line, vars: [(await D.evaluate("i")).result, (await D.evaluate("total")).result], watch: D.watches() };
          D.show();
          await __t.until(() => /total \* 10 = 30/.test(document.querySelector(".debug-watch")?.textContent || ""), 5000);
          out.panel = document.querySelector(".debug-watch").textContent;
          out.bpRows = [...document.querySelectorAll(".debug-bp-row")].map((x) => x.textContent);
          __t.key({ key: "F5" });
          await __t.sleep(300);
          await __t.until(() => paused() && D.watches()[0]?.value === "60", 10000);
          out.second = D.watches()[0].value;
          D.removeAll();
          __t.key({ key: "F5" });
          await __t.until(() => D.state().status === "idle", 20000);
          const term = () => [...document.querySelectorAll(".term-pane")].map((p) => p.textContent).join("\n");
          await __t.until(() => /done 15/.test(term()), 8000);
          out.printed = (term().match(/pass i=\d total=\d+/g) || []);
          out.dbgConsole = D.console(2000);
          out.term = term().slice(-600);
          out.afterRun = D.watches().map((w) => w.value);
          for (const w of D.watches()) D.removeWatch(w.expression);
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, dir, 120000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/hit count looks like/.test(r.bad), r.bad);
      t.eq(r.glyphs, ["cooper-bp is-cond", "cooper-bp is-log"]);
      t.eq(r.notPaused, ["not paused", "not paused"]);
      t.eq(r.first.line, 4);
      t.eq(r.first.vars, ["2", "3"]);
      t.eq(r.first.watch[0], { expression: "total * 10", value: "30" });
      t.eq(r.first.watch[1].expression, "nope.x");
      t.ok(/nope/.test(r.first.watch[1].error || ""), JSON.stringify(r.first.watch[1]));
      t.ok(/total \* 10 = 30/.test(r.panel) && /nope\.x = /.test(r.panel), r.panel);
      t.ok(r.bpRows.some((x) => /loop\.js:3/.test(x) && /log "pass i=\{i\} total=\{total\}"/.test(x)) && r.bpRows.some((x) => /loop\.js:4/.test(x) && /3 hits/.test(x)), JSON.stringify(r.bpRows));
      t.eq(r.second, "60");
      t.ok(r.printed.length >= 3 && r.printed[0] === "pass i=0 total=0" && r.printed[2] === "pass i=2 total=1", JSON.stringify({ printed: r.printed, dbg: r.dbgConsole, term: r.term }));
      t.eq(r.afterRun, ["not paused", "not paused"]);
    },
  },
  {
    name: "a DAP debugger gets logMessage, hitCondition and condition, and the assistant sets logpoints and hit counts and manages watches",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const node = JSON.stringify(process.execPath);
      const log = path.join(t.dir("dbg-dap-log", {}), "dap.jsonl");
      const ext = t.dir("dbg-dap-ext", {
        "cooper-extension.json": JSON.stringify({ name: "hen-debug", version: "1.0.0", languages: [{ id: "hen", extensions: [".hen"] }], debuggers: [{ languages: ["hen"], type: "hen", command: "${extensionPath}/bin/dap", launch: { program: "${file}" } }] }),
        "dap.js": FAKE_DAP,
        "bin/dap": `#!/bin/sh\nFAKE_NAME=hen-dap FAKE_LOG=${JSON.stringify(log)} exec ${node} "$(dirname "$0")/../dap.js"\n`,
      });
      fs.chmodSync(path.join(ext, "bin/dap"), 0o755);
      const dir = t.dir("dbg-dap-code", { "farm.hen": "cluck\nlay\nnest\n" });
      await t.page(async ({ ext, dir, key }) => {
        for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        await __t.openFolder(dir);
        await __t.closeAll();
        const c = ui.confirm;
        ui.confirm = async () => true;
        try { await app.extensions.add(ext); } finally { ui.confirm = c; }
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("full");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.debug.removeAll();
        for (const w of app.debug.watches()) app.debug.removeWatch(w.expression);
        return true;
      }, { ext, dir, key: t.ai.key }, 30000);
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("set_breakpoint", { path: "farm.hen", line: 1, log_message: "cluck {count}" })] },
        { blocks: [reply.tool("set_breakpoint", { path: "farm.hen", line: 2, hit_count: ">2", condition: "eggs > 0" })] },
        { blocks: [reply.tool("set_breakpoint", { path: "farm.hen", line: 3, condition: "nest" })] },
        { blocks: [reply.tool("debug_watch", { action: "add", expression: "eggs" })] },
        { blocks: [reply.tool("debug_watch", { action: "list" })] },
        { blocks: [reply.tool("debug_state", {})] },
        { blocks: [reply.text("Ready.")] },
      );
      const r = await t.page(async ({ dir }) => {
        const out = {};
        try {
          await app.aiChat.send("set up debugging");
          await app.openFile(dir + "/farm.hen");
          await app.debug.start();
          await __t.until(() => app.debug.state().status === "idle", 15000);
          out.watches = app.debug.watches();
          app.debug.removeAll();
          app.debug.removeWatch("eggs");
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const reqs = t.ai.claudeRequests();
      const result = (i) => reqs[i].body.messages[reqs[i].body.messages.length - 1].content[0].content;
      t.ok(reqs[0].body.tools.some((x) => x.name === "debug_watch"), "debug_watch offered");
      t.ok(/1 logs "cluck \{count\}"/.test(result(1)), result(1));
      t.ok(/2 if eggs > 0 hits >2/.test(result(2)), result(2));
      t.ok(/3 if nest/.test(result(3)), result(3));
      t.eq(result(4), "eggs = not paused");
      t.eq(result(5), "eggs = not paused");
      t.ok(/"watch"/.test(result(6)) && /"log": "cluck \{count\}"/.test(result(6)), result(6));
      const sent = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter(([, k]) => k === "setBreakpoints").map(([, , v]) => v.breakpoints).pop();
      t.eq(sent, [{ line: 1, logMessage: "cluck {count}" }, { line: 2, condition: "eggs > 0", hitCondition: ">2" }, { line: 3, condition: "nest" }]);
      t.eq(r.watches, [{ expression: "eggs", value: "not paused" }]);
    },
  },
];
