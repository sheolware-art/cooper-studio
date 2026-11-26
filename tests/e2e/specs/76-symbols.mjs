import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const SYMBOL_LSP = String.raw`
const fs = require("fs"), path = require("path");
let buf = Buffer.alloc(0), root = "";
const docs = new Map();
function send(m) { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\r\n\r\n"); process.stdout.write(b); }
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) return;
    const n = +/Content-Length: (\d+)/i.exec(buf.slice(0, i).toString())[1];
    if (buf.length < i + 4 + n) return;
    const m = JSON.parse(buf.slice(i + 4, i + 4 + n).toString());
    buf = buf.slice(i + 4 + n);
    on(m);
  }
});
const fileOf = (u) => decodeURIComponent(u.replace(/^file:\/\//, ""));
const uriOf = (p) => "file://" + p.split("/").map(encodeURIComponent).join("/");
const text = (p) => docs.get(p) ?? fs.readFileSync(p, "utf8");
function files() { const out = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith(".hen")) out.push(f); } }; walk(root); return out.sort(); }
function parse(p) {
  const lines = text(p).split("\n");
  const tops = [];
  let cls = null, fn = null;
  lines.forEach((l, i) => {
    let m;
    if ((m = /^class (\w+)/.exec(l))) { cls = { name: m[1], kind: 5, line: i, col: 6, end: i, children: [] }; tops.push(cls); fn = null; return; }
    if ((m = /^(\s*)def (\w+)/.exec(l))) {
      const f = { name: m[2], kind: m[1] ? 6 : 12, line: i, col: m[1].length + 4, end: i, children: [] };
      if (m[1] && cls) { cls.children.push(f); cls.end = i; } else { cls = null; tops.push(f); }
      fn = f;
      return;
    }
    if (l.trim() && fn) { fn.end = i; if (cls && /^\s/.test(l)) cls.end = i; }
  });
  return tops;
}
function sym(n, lines) { return { name: n.name, kind: n.kind, detail: "", range: { start: { line: n.line, character: 0 }, end: { line: n.end, character: lines[n.end].length } }, selectionRange: { start: { line: n.line, character: n.col }, end: { line: n.line, character: n.col + n.name.length } }, children: n.children.map((c) => sym(c, lines)) }; }
function allDefs() { const out = []; for (const f of files()) { const walk = (l, cont) => { for (const n of l) { out.push({ f, n, cont }); walk(n.children, n.name); } }; walk(parse(f), ""); } return out; }
function item(d) { const s = sym(d.n, text(d.f).split("\n")); return { name: d.n.name, kind: d.n.kind, uri: uriOf(d.f), range: s.range, selectionRange: s.selectionRange }; }
function wordAt(l, c) { let s = c, e = c; while (s > 0 && /\w/.test(l[s - 1])) s--; while (e < l.length && /\w/.test(l[e])) e++; return l.slice(s, e); }
function on(m) {
  if (m.method === "initialize") { root = fileOf(m.params.rootUri); return send({ id: m.id, result: { capabilities: { textDocumentSync: 1, documentSymbolProvider: true, workspaceSymbolProvider: true, callHierarchyProvider: true } } }); }
  if (m.method === "textDocument/didOpen") { docs.set(fileOf(m.params.textDocument.uri), m.params.textDocument.text); return; }
  if (m.method === "textDocument/didChange") { const c = m.params.contentChanges; docs.set(fileOf(m.params.textDocument.uri), c[c.length - 1].text); return; }
  if (m.method === "textDocument/documentSymbol") { const p = fileOf(m.params.textDocument.uri); const lines = text(p).split("\n"); return send({ id: m.id, result: parse(p).map((n) => sym(n, lines)) }); }
  if (m.method === "workspace/symbol") { const q = m.params.query.toLowerCase(); return send({ id: m.id, result: allDefs().filter((d) => d.n.name.toLowerCase().includes(q)).map((d) => ({ name: d.n.name, kind: d.n.kind, containerName: d.cont, location: { uri: uriOf(d.f), range: item(d).selectionRange } })) }); }
  if (m.method === "textDocument/prepareCallHierarchy") {
    const p = fileOf(m.params.textDocument.uri);
    const w = wordAt(text(p).split("\n")[m.params.position.line] || "", m.params.position.character);
    const d = allDefs().find((x) => x.n.name === w);
    return send({ id: m.id, result: d ? [item(d)] : null });
  }
  if (m.method === "callHierarchy/incomingCalls") {
    const name = m.params.item.name;
    const out = new Map();
    for (const f of files()) {
      const defs = [];
      const walk = (l) => { for (const n of l) { defs.push(n); walk(n.children); } };
      walk(parse(f));
      text(f).split("\n").forEach((l, i) => {
        if (/^\s*def /.test(l)) return;
        const re = new RegExp("\\b" + name + "\\(", "g");
        let mm;
        while ((mm = re.exec(l))) {
          const owner = defs.filter((n) => n.line <= i && n.end >= i && n.kind !== 5).pop();
          if (!owner) continue;
          const key = f + "#" + owner.name;
          const e = out.get(key) || { from: item({ f, n: owner }), fromRanges: [] };
          e.fromRanges.push({ start: { line: i, character: mm.index }, end: { line: i, character: mm.index + name.length } });
          out.set(key, e);
        }
      });
    }
    return send({ id: m.id, result: [...out.values()] });
  }
  if (m.method === "callHierarchy/outgoingCalls") {
    const it = m.params.item;
    const lines = text(fileOf(it.uri)).split("\n");
    const defs = allDefs();
    const out = new Map();
    for (let i = it.range.start.line + 1; i <= it.range.end.line; i++) {
      const re = /\b(\w+)\(/g;
      let mm;
      while ((mm = re.exec(lines[i]))) {
        const d = defs.find((x) => x.n.name === mm[1]);
        if (!d) continue;
        const e = out.get(mm[1]) || { to: item(d), fromRanges: [] };
        e.fromRanges.push({ start: { line: i, character: mm.index }, end: { line: i, character: mm.index + mm[1].length } });
        out.set(mm[1], e);
      }
    }
    return send({ id: m.id, result: [...out.values()] });
  }
  if (m.method === "shutdown") return send({ id: m.id, result: null });
  if (m.method === "exit") process.exit(0);
  if (m.id !== undefined && m.method) send({ id: m.id, result: null });
}
`;

const FARM = "class Barn\n  def open()\n    feed()\n  def close()\n    lock()\ndef feed()\n  count()\ndef lock()\n  1\ndef count()\n  2\n";
const MAIN = "def start()\n  feed()\n  Barn.open()\n";

function setup(t, label) {
  const node = JSON.stringify(process.execPath);
  const ext = t.dir(label + "-ext", {
    "cooper-extension.json": JSON.stringify({ name: "hen-symbols", version: "1.0.0", languages: [{ id: "hen", extensions: [".hen"] }], languageServers: [{ languages: ["hen"], command: "${extensionPath}/bin/lsp" }] }),
    "lsp.js": SYMBOL_LSP,
    "bin/lsp": `#!/bin/sh\nexec ${node} "$(dirname "$0")/../lsp.js"\n`,
  });
  fs.chmodSync(path.join(ext, "bin/lsp"), 0o755);
  const dir = t.dir(label + "-code", { "farm.hen": FARM, "main.hen": MAIN });
  return { ext, dir };
}

async function prepare(t, ext, dir) {
  await t.page(async ({ ext, dir }) => {
    for (const x of app.extensions.list()) await app.extensions.drop(x.id);
    await __t.openFolder(dir);
    await __t.closeAll();
    const c = ui.confirm;
    ui.confirm = async () => true;
    try { await app.extensions.add(ext); } finally { ui.confirm = c; }
    return true;
  }, { ext, dir }, 30000);
}

export default [
  {
    name: "breadcrumbs follow the cursor through the language server's symbols, and the symbol pickers jump in the file and across the project",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const { ext, dir } = setup(t, "sym");
      await prepare(t, ext, dir);
      const r = await t.page(async ({ dir }) => {
        const out = {};
        const rows = () => [...document.querySelectorAll("#command-palette-list .palette-item")];
        const pickRow = async (word) => {
          await __t.until(() => rows().some((x) => x.textContent.includes(word)), 10000);
          rows().find((x) => x.textContent.includes(word)).click();
        };
        try {
          await app.openFile(dir + "/farm.hen");
          const model = editor.getModel();
          out.lang = model.getLanguageId();
          await __t.until(async () => !!(await app.lsp.symbols(model))?.length, 20000);
          out.tree = (await app.lsp.symbols(model)).map((n) => n.name + "(" + (n.children || []).map((c) => c.name).join(",") + ")");
          editor.setPosition({ lineNumber: 3, column: 6 });
          await __t.until(() => app.symbols.crumbs().join("/") === "farm.hen/CBarn/mopen", 10000);
          out.crumbs = app.symbols.crumbs();
          editor.setPosition({ lineNumber: 7, column: 4 });
          await __t.until(() => app.symbols.crumbs().join("/") === "farm.hen/ƒfeed", 5000);
          out.crumbsTop = app.symbols.crumbs();
          editor.setPosition({ lineNumber: 1, column: 1 });
          model.applyEdits([{ range: new monaco.Range(12, 1, 12, 1), text: "def hatch()\n  3\n" }]);
          editor.setPosition({ lineNumber: 13, column: 3 });
          await __t.until(() => app.symbols.crumbs().join("/") === "farm.hen/ƒhatch", 10000);
          out.afterEdit = app.symbols.crumbs();

          const quick = editor.getAction("editor.action.quickOutline");
          editor.focus();
          await quick.run();
          await __t.until(() => /Barn/.test(document.querySelector(".quick-input-widget")?.textContent || ""), 10000);
          out.monacoOutline = await __t.until(() => /hatch/.test(document.querySelector(".quick-input-widget")?.textContent || ""), 5000).then(() => true, () => document.querySelector(".quick-input-widget").textContent.slice(0, 400));
          editor.trigger("test", "closeQuickInput", {});
          document.querySelector(".quick-input-widget input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));

          const inFile = app.symbols.inFile();
          await pickRow("count");
          await inFile;
          out.afterFilePick = editor.getPosition().lineNumber;

          document.querySelector(".crumbs .crumb.is-file").click();
          await __t.until(() => rows().length > 0, 5000);
          out.fileCrumbRows = rows().map((x) => x.querySelector(".quick-name").textContent.trim());
          ui.togglePalette();

          const inProject = app.symbols.inProject();
          const input = document.getElementById("command-palette-input");
          input.value = "sta";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          await __t.until(() => rows().some((x) => x.textContent.includes("start")), 10000);
          out.projectRow = rows().find((x) => x.textContent.includes("start")).textContent;
          await pickRow("start");
          await inProject;
          out.projectJump = [app.explorer.active().split("/").pop(), editor.getPosition().lineNumber];

          const geo = () => {
            const g = document.querySelector('.editor-group[data-group="0"]').getBoundingClientRect();
            const c = document.querySelector('.editor-group[data-group="0"] > .crumbs').getBoundingClientRect();
            const h = document.querySelector('.editor-group[data-group="0"] > .editor-host').getBoundingClientRect();
            return { crumbTop: Math.round(c.top - g.top), crumbH: Math.round(c.height), hostTop: Math.round(h.top - g.top), hostBottom: Math.round(g.bottom - h.bottom), hostWidth: Math.round(g.width - h.width) };
          };
          out.geoOn = geo();
          await app.commands.exec("view.breadcrumbs");
          out.hidden = document.querySelector(".editor-group .crumbs").hidden;
          out.geoOff = geo().hostTop;
          await app.commands.exec("view.breadcrumbs");
          await __t.until(() => !document.querySelector(".editor-group .crumbs").hidden, 5000);
          out.keys = [app.keys.combos("editor.symbolsInProject"), app.keys.combos("editor.incomingCalls")];
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.lang, "hen");
      t.eq(r.tree, ["Barn(open,close)", "feed()", "lock()", "count()"]);
      t.eq(r.crumbs, ["farm.hen", "CBarn", "mopen"]);
      t.eq(r.crumbsTop, ["farm.hen", "ƒfeed"]);
      t.eq(r.afterEdit, ["farm.hen", "ƒhatch"]);
      t.eq(r.monacoOutline, true);
      t.eq(r.afterFilePick, 10);
      t.eq(r.fileCrumbRows, ["Barn", "open", "close", "feed", "lock", "count", "hatch"]);
      t.ok(/start/.test(r.projectRow) && /function/.test(r.projectRow) && /main\.hen:1/.test(r.projectRow), r.projectRow);
      t.eq(r.projectJump, ["main.hen", 1]);
      t.eq(r.geoOn, { crumbTop: 0, crumbH: 22, hostTop: 22, hostBottom: 0, hostWidth: 0 });
      t.eq(r.hidden, true);
      t.eq(r.geoOff, 0);
      t.eq(r.keys, [["Ctrl+T"], ["Alt+Shift+H"]]);
    },
  },
  {
    name: "the call hierarchy shows who calls a function and what it calls in a peek view, and the assistant reads symbols, finds them in the project and follows calls",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const { ext, dir } = setup(t, "calls");
      await prepare(t, ext, dir);
      await t.page(async ({ key }) => {
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        return true;
      }, { key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("file_symbols", { path: "farm.hen" })] },
        { blocks: [reply.tool("project_symbols", { query: "o" })] },
        { blocks: [reply.tool("call_hierarchy", { path: "farm.hen", line: 6, symbol: "feed" })] },
        { blocks: [reply.tool("call_hierarchy", { path: "farm.hen", line: 2, symbol: "open", direction: "outgoing" })] },
        { blocks: [reply.text("Mapped.")] },
      );
      const r = await t.page(async ({ dir }) => {
        const out = {};
        try {
          await app.openFile(dir + "/farm.hen");
          const model = editor.getModel();
          await __t.until(async () => !!(await app.lsp.symbols(model))?.length, 20000);
          editor.setPosition({ lineNumber: 6, column: 6 });
          const inc = await app.symbols.calls("incoming");
          out.incoming = inc.calls.map((c) => c.name + "@" + c.sites.map((s) => s.path.split("/").pop() + ":" + s.line).join(",")).sort();
          const peekText = () => [...(document.querySelector(".peekview-widget")?.querySelectorAll(".monaco-list-row, .peekview-title") || [])].map((n) => n.textContent).join(" | ");
          await __t.until(() => /main\.hen/.test(peekText()) && /farm\.hen/.test(peekText()), 10000);
          out.peek = peekText();
          editor.trigger("test", "closeReferenceSearch", {});
          editor.setPosition({ lineNumber: 2, column: 8 });
          const outg = await app.symbols.calls("outgoing");
          out.outgoing = outg.calls.map((c) => c.name);
          editor.trigger("test", "closeReferenceSearch", {});
          editor.setPosition({ lineNumber: 11, column: 3 });
          out.none = (await app.symbols.calls("incoming"))?.calls?.length ?? "none";
          await app.aiChat.send("map the code");
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.incoming, ["open@farm.hen:3", "start@main.hen:2"]);
      t.ok(/farm\.hen/.test(r.peek) && /main\.hen/.test(r.peek), r.peek);
      t.eq(r.outgoing, ["feed"]);
      t.eq(r.none, "none");
      const reqs = t.ai.claudeRequests();
      const result = (i) => reqs[i].body.messages[reqs[i].body.messages.length - 1].content[0];
      t.ok(["file_symbols", "project_symbols", "call_hierarchy"].every((n) => reqs[0].body.tools.some((x) => x.name === n)), "tools offered");
      const outline = result(1).content;
      t.ok(/^class Barn · line 1–5\n  method open · line 2–3\n  method close · line 4–5\nfunction feed · line 6–7/.test(outline), outline);
      const found = result(2).content;
      t.ok(/method open in Barn · farm\.hen:2/.test(found) && /method close in Barn · farm\.hen:4/.test(found) && /function count · farm\.hen:10/.test(found), found);
      t.eq(result(3).content, "Calls to feed:\nopen · farm.hen:3\nstart · main.hen:2");
      t.eq(result(4).content, "Calls made by open:\nfeed · farm.hen:6");
    },
  },
];
