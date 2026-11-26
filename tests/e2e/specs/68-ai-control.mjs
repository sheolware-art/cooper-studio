import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";
import { FAKE_DAP } from "./49-swift-elixir-debug.mjs";

const CODE_LSP = `
let buf = Buffer.alloc(0);
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
const at = (uri, line, ch, len) => ({ uri, range: { start: { line, character: ch }, end: { line, character: ch + len } } });
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const h = buf.indexOf("\\r\\n\\r\\n"); if (h < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, h).toString())[1]);
    if (buf.length < h + 4 + len) return;
    const m = JSON.parse(buf.slice(h + 4, h + 4 + len).toString()); buf = buf.slice(h + 4 + len);
    const p = m.params || {};
    if (m.method === "initialize") send({ id: m.id, result: { capabilities: { textDocumentSync: 1, definitionProvider: true, referencesProvider: true, renameProvider: true } } });
    else if (m.method === "textDocument/definition") send({ id: m.id, result: [at(p.textDocument.uri.replace("main.hen", "lib.hen"), 0, 4, 5)] });
    else if (m.method === "textDocument/references") send({ id: m.id, result: [at(p.textDocument.uri.replace("main.hen", "lib.hen"), 0, 4, 5), at(p.textDocument.uri, 1, 0, 5)] });
    else if (m.method === "textDocument/rename") {
      const lib = p.textDocument.uri.replace("main.hen", "lib.hen");
      send({ id: m.id, result: { changes: { [lib]: [{ range: at(lib, 0, 4, 5).range, newText: p.newName }], [p.textDocument.uri]: [{ range: at(p.textDocument.uri, 1, 0, 5).range, newText: p.newName }] } } });
    } else if (m.id != null && m.method) send({ id: m.id, result: null });
  }
});
`;

async function fresh(t, dir, mode) {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", false);
    localStorage.removeItem("cooper.ai.undo");
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

const results = (t) => t.ai.claudeRequests().slice(1).map((q) => q.body.messages[q.body.messages.length - 1].content[0]);

export default [
  {
    name: "the assistant restyles Cooper, reshapes the toolbar with a button for a command it made, gives it a shortcut, arranges the panels, and then puts everything back with one undo",
    async run(t) {
      const dir = t.dir("ctl", { "a.txt": "a\n" });
      await fresh(t, dir, "full");
      t.ai.state.claude.push(
        { blocks: [reply.tool("describe_ui", {})] },
        { blocks: [reply.tool("set_ui_style", { css: ".toolbar { gap: 9px; }", mode: "replace" })] },
        { blocks: [reply.tool("set_setting", { key: "fontSize", value: 19 })] },
        { blocks: [reply.tool("create_command", { id: "hen", title: "Hen routine", steps: [{ setting: { key: "wordWrap", value: "on" } }, { message: "cluck" }] })] },
        { blocks: [reply.tool("toolbar", { hide: ["btn-redo"], add: [{ label: "Hen routine", icon: "command", command: "my.hen" }], order: ["btn-my-hen-routine"] })] },
        { blocks: [reply.tool("toolbar", { hide: ["btn-ai"] })] },
        { blocks: [reply.tool("set_shortcut", { command: "my.hen", keys: ["Ctrl+Alt+H"] })] },
        { blocks: [reply.tool("set_layout", { left: "explorer", bottom: "problems" })] },
        { blocks: [reply.tool("list_cooper_changes", {})] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          out.before = { font: app.config.fontSize, wrap: app.config.wordWrap };
          await app.aiChat.send("make Cooper mine");
          const bar = document.querySelector(".toolbar");
          out.gap = getComputedStyle(bar).gap;
          out.redo = getComputedStyle(document.getElementById("btn-redo")).display;
          const mine = document.getElementById("btn-my-hen-routine");
          out.mine = mine ? { title: mine.title, svg: !!mine.querySelector("svg"), first: [...bar.children].filter((b) => getComputedStyle(b).display !== "none").sort((a, b) => (Number(getComputedStyle(a).order) || 0) - (Number(getComputedStyle(b).order) || 0))[0]?.id } : null;
          out.palette = app.commands.all().some((c) => c.id === "my.hen" && c.cat === "My commands");
          out.keys = app.keys.combos("my.hen");
          mine?.click();
          await __t.sleep(300);
          out.ranWrap = app.config.wordWrap;
          out.toast = [...document.querySelectorAll(".toast")].some((x) => /cluck/.test(x.textContent));
          out.font = app.config.fontSize;
          out.layout = { left: document.getElementById("left-panel").dataset.view, bottom: document.getElementById("bottom-panel").dataset.view };
          app.updateConfig("wordWrap", out.before.wrap);
          app.aiChat.newChat(true);
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const res = results(t);
      const ui = JSON.parse(res[0].content);
      t.ok(ui.regions.some((x) => x.selector === "#editor-groups") && ui.toolbar.some((b) => b.id === "btn-explorer") && ui.css_variables.length > 5 && ui.icons.includes("command"), res[0].content.slice(0, 300));
      t.eq(r.gap, "9px");
      t.eq(r.redo, "none");
      t.eq(r.mine, { title: "Hen routine", svg: true, first: "btn-my-hen-routine" });
      t.eq(r.palette, true);
      t.eq(r.keys, ["Ctrl+Alt+H"]);
      t.eq(r.ranWrap, "on");
      t.eq(r.toast, true);
      t.eq(r.font, 19);
      t.ok(res[5].is_error && /stays visible/.test(res[5].content), res[5].content);
      t.eq(r.layout, { left: "explorer", bottom: "problems" });
      t.ok(/1\. .*style\n2\. .*setting fontSize\n3\. .*command Hen routine\n4\. .*toolbar\n5\. .*shortcut my\.hen/.test(res[8].content), res[8].content);

      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.tool("undo_cooper_changes", { all: true })] }, { blocks: [reply.text("Back to normal.")] });
      const u = await t.page(async () => {
        const out = {};
        try {
          await app.aiChat.send("put Cooper back the way it was");
          out.gap = getComputedStyle(document.querySelector(".toolbar")).gap;
          out.redo = getComputedStyle(document.getElementById("btn-redo")).display;
          out.mine = !!document.getElementById("btn-my-hen-routine");
          out.palette = app.commands.all().some((c) => c.id === "my.hen");
          out.keys = app.keys.combos("my.hen");
          out.font = app.config.fontSize;
          out.changes = app.aiControl.history().length;
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, null, 30000);
      t.eq(u.error, undefined, JSON.stringify(u));
      t.ok(/Undid 5 changes/.test(results(t)[0].content), results(t)[0].content);
      t.eq(u.gap, "3px");
      t.eq(u.redo, "flex");
      t.eq(u.mine, false);
      t.eq(u.palette, false);
      t.eq(u.keys, []);
      t.eq(u.font, r.before?.font ?? u.font);
      t.eq(u.changes, 0);
    },
  },
  {
    name: "Cooper keeps the assistant's style, toolbar and commands after a restart, refuses unsafe CSS, and the command palette can undo it all without the chat",
    async run(t) {
      const r1 = await t.page(async () => {
        const C = app.aiControl;
        const out = {};
        for (const css of ["@import url(x.css);", "a { background: url(https://evil.example/x.png) }", "a { color: red"]) {
          try { C.setStyle(css, "replace"); out[css] = "accepted"; } catch (e) { out[css] = String(e.message); }
        }
        C.snapshot("style");
        C.setStyle(":root { --cooper-test-mark: 7px; } .toolbar { gap: 11px; }", "replace");
        C.snapshot("command");
        C.createCommand({ id: "egg", title: "Egg", steps: [{ message: "egg" }] });
        C.snapshot("toolbar");
        C.toolbarChange({ add: [{ label: "Egg", command: "my.egg" }] });
        return out;
      }, null, 20000);
      t.ok(/@import/.test(r1["@import url(x.css);"]), r1["@import url(x.css);"]);
      t.ok(/data: images/.test(r1["a { background: url(https://evil.example/x.png) }"]), JSON.stringify(r1));
      t.ok(/has 1 \{ but 0 \}/.test(r1["a { color: red"]), JSON.stringify(r1));
      await t.app.stop();
      await t.app.start();
      const r2 = await t.page(async () => {
        await __t.until(() => document.getElementById("btn-my-egg"), 10000).catch(() => {});
        const out = { gap: getComputedStyle(document.querySelector(".toolbar")).gap, button: document.getElementById("btn-my-egg")?.textContent, palette: app.commands.all().some((c) => c.id === "my.egg") };
        await app.commands.exec("cooper.undoAssistant");
        out.after = { gap: getComputedStyle(document.querySelector(".toolbar")).gap, button: !!document.getElementById("btn-my-egg"), palette: app.commands.all().some((c) => c.id === "my.egg") };
        return out;
      }, null, 20000);
      t.eq(r2, { gap: "11px", button: "Eg", palette: true, after: { gap: "3px", button: false, palette: false } });
    },
  },
  {
    name: "the assistant finds a definition and the references through the language server, renames a symbol across files, and drives the debugger",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const node = JSON.stringify(process.execPath);
      const log = path.join(t.dir("ctl-log", {}), "dap.jsonl");
      const ext = t.dir("ctl-ext", {
        "cooper-extension.json": JSON.stringify({ name: "hen-code", version: "1.0.0", languages: [{ id: "hen", extensions: [".hen"] }], languageServers: [{ languages: ["hen"], command: "${extensionPath}/bin/lsp" }], debuggers: [{ languages: ["hen"], type: "hen", command: "${extensionPath}/bin/dap", launch: { program: "${file}" } }] }),
        "lsp.js": CODE_LSP, "dap.js": FAKE_DAP,
        "bin/lsp": `#!/bin/sh\nexec ${node} "$(dirname "$0")/../lsp.js"\n`,
        "bin/dap": `#!/bin/sh\nFAKE_NAME=hen-dap FAKE_LOG=${JSON.stringify(log)} exec ${node} "$(dirname "$0")/../dap.js"\n`,
      });
      for (const b of ["bin/lsp", "bin/dap"]) fs.chmodSync(path.join(ext, b), 0o755);
      const dir = t.dir("ctl-code", { "lib.hen": "def cluck() = 1\n", "main.hen": "use lib\ncluck()\n" });
      await fresh(t, dir, "full");
      await t.page(async ({ ext }) => { const c = ui.confirm; ui.confirm = async () => true; try { await app.extensions.add(ext); } finally { ui.confirm = c; } return true; }, { ext }, 20000);
      t.ai.state.claude.push(
        { blocks: [reply.tool("go_to_definition", { path: "main.hen", line: 2, symbol: "cluck" })] },
        { blocks: [reply.tool("find_references", { path: "main.hen", line: 2, symbol: "cluck" })] },
        { blocks: [reply.tool("rename_symbol", { path: "main.hen", line: 2, symbol: "cluck", new_name: "crow" })] },
        { blocks: [reply.tool("set_breakpoint", { path: "main.hen", line: 2 })] },
        { blocks: [reply.tool("debug_control", { action: "start", path: "main.hen" })] },
        { blocks: [reply.tool("debug_state", {})] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async ({ dir }) => {
        const out = {};
        try {
          await app.aiChat.send("look at cluck");
          for (const f of ["lib.hen", "main.hen"]) {
            const m = monaco.editor.getModel(monaco.Uri.file(dir + "/" + f));
            out[f] = m ? m.getValue() : await app.fsx.readText(dir + "/" + f);
          }
        } catch (e) { out.error = String(e?.message || e); }
        finally {
          for (const c of app.lsp.clients()) c.stop();
          app.debug.removeAll();
          await app.extensions.drop("hen-code");
          await __t.closeAll();
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const res = results(t);
      t.ok(/^lib\.hen:1:5  def cluck\(\) = 1$/.test(res[0].content), res[0].content);
      t.ok(/lib\.hen:1:5[\s\S]*main\.hen:2:1/.test(res[1].content), res[1].content);
      t.ok(/Renamed cluck to crow in 2 files/.test(res[2].content), res[2].content);
      t.eq(r["lib.hen"], "def crow() = 1\n");
      t.eq(r["main.hen"], "use lib\ncrow()\n");
      t.ok(/main\.hen breakpoints: 2/.test(res[3].content), res[3].content);
      t.ok(/Debugger is/.test(res[4].content), res[4].content);
      const st = JSON.parse(res[5].content);
      t.ok(/fake-dap ran .*main\.hen/.test(st.console), st.console);
      t.eq(st.breakpoints["main.hen"]?.[0]?.line, 2);
    },
  },
];
