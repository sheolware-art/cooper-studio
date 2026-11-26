import fs from "node:fs";
import path from "node:path";

const LSP = String.raw`
const fs = require("fs");
let buf = Buffer.alloc(0);
const docs = new Map();
const legend = { tokenTypes: ["variable", "class", "function", "method", "comment"], tokenModifiers: ["declaration"] };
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
const lines = (u) => (docs.get(u) || "").split("\n");
const pos = (l, c) => ({ line: l, character: c });
function tokens(u) {
  const out = [];
  lines(u).forEach((text, l) => {
    const re = /\b(class|def)\s+(\w+)|\b(\w+)\(\)|\b(egg)\b/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[1] === "class") out.push([l, m.index + 6, m[2].length, 1]);
      else if (m[1] === "def") out.push([l, m.index + 4, m[2].length, /^\s/.test(text) ? 3 : 2]);
      else if (m[3]) out.push([l, m.index, m[3].length, 2]);
      else if (m[4]) out.push([l, m.index, 3, 0]);
    }
  });
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const data = [];
  let pl = 0, pc = 0;
  for (const [l, c, len, t] of out) { data.push(l - pl, l === pl ? c - pc : c, len, t, 0); pl = l; pc = c; }
  return data;
}
function wordRange(text, l, c) { let s = c, e = c; while (s > 0 && /\w/.test(text[s - 1])) s--; while (e < text.length && /\w/.test(text[e])) e++; return { start: pos(l, s), end: pos(l, e) }; }
function on(m) {
  if (m.method === "initialize") return send({ id: m.id, result: { capabilities: { textDocumentSync: 1, semanticTokensProvider: { legend, full: true }, foldingRangeProvider: true, documentLinkProvider: {}, selectionRangeProvider: true, linkedEditingRangeProvider: true } } });
  if (m.method === "textDocument/didOpen") { docs.set(m.params.textDocument.uri, m.params.textDocument.text); return; }
  if (m.method === "textDocument/didChange") { const c = m.params.contentChanges; docs.set(m.params.textDocument.uri, c[c.length - 1].text); return; }
  const u = m.params?.textDocument?.uri;
  if (m.method === "textDocument/semanticTokens/full") return send({ id: m.id, result: { data: tokens(u) } });
  if (m.method === "textDocument/foldingRange") return send({ id: m.id, result: [{ startLine: 0, endLine: 2 }, { startLine: 3, endLine: 5, kind: "region" }] });
  if (m.method === "textDocument/documentLink") {
    const out = [];
    lines(u).forEach((text, l) => { const k = text.indexOf("./notes.txt"); if (k >= 0) out.push({ range: { start: pos(l, k), end: pos(l, k + 11) }, target: uriOf(require("path").join(require("path").dirname(fileOf(u)), "notes.txt")) }); });
    return send({ id: m.id, result: out });
  }
  if (m.method === "textDocument/selectionRange") {
    const all = lines(u);
    return send({ id: m.id, result: m.params.positions.map((p) => {
      const text = all[p.line];
      return { range: wordRange(text, p.line, p.character), parent: { range: { start: pos(p.line, 0), end: pos(p.line, text.length) }, parent: { range: { start: pos(0, 0), end: pos(all.length - 1, all[all.length - 1].length) } } } };
    }) });
  }
  if (m.method === "textDocument/linkedEditingRange") {
    const all = lines(u);
    const text = all[m.params.position.line];
    const w = wordRange(text, m.params.position.line, m.params.position.character);
    const word = text.slice(w.start.character, w.end.character);
    if (!word) return send({ id: m.id, result: null });
    const ranges = [];
    all.forEach((t, l) => { const re = new RegExp("(?<=</?)" + word + "(?=>)", "g"); let x; while ((x = re.exec(t))) ranges.push({ start: pos(l, x.index), end: pos(l, x.index + word.length) }); });
    return send({ id: m.id, result: ranges.length > 1 ? { ranges } : null });
  }
  if (m.method === "shutdown") return send({ id: m.id, result: null });
  if (m.method === "exit") process.exit(0);
  if (m.id !== undefined && m.method) send({ id: m.id, result: null });
}
`;

const CODE = "class Barn\n  def open()\n    feed()\ndef feed()\n  egg\n  see ./notes.txt\n<box>hen</box>\n";

export default [
  {
    name: "a language server colours classes and functions in the theme's own colours, folds its regions, makes links clickable, grows the selection and renames matching tags together",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const node = JSON.stringify(process.execPath);
      const ext = t.dir("lspmore-ext", {
        "cooper-extension.json": JSON.stringify({ name: "hen-more", version: "1.0.0", languages: [{ id: "hen", extensions: [".hen"] }], languageServers: [{ languages: ["hen"], command: "${extensionPath}/bin/lsp" }] }),
        "lsp.js": LSP,
        "bin/lsp": `#!/bin/sh\nexec ${node} "$(dirname "$0")/../lsp.js"\n`,
      });
      fs.chmodSync(path.join(ext, "bin/lsp"), 0o755);
      const dir = t.dir("lspmore-code", { "farm.hen": CODE, "notes.txt": "notes\n" });
      const r = await t.page(async ({ ext, dir }) => {
        const out = {};
        const before = app.config.editorTheme;
        try {
          for (const x of app.extensions.list()) await app.extensions.drop(x.id);
          await __t.openFolder(dir);
          await __t.closeAll();
          const c = ui.confirm;
          ui.confirm = async () => true;
          try { await app.extensions.add(ext); } finally { ui.confirm = c; }
          app.updateConfig("editorTheme", "dracula");
          out.types = [...app.semanticTypes()].sort();
          await app.openFile(dir + "/farm.hen");
          const model = editor.getModel();
          await __t.until(() => app.lsp.handles(dir + "/farm.hen"), 20000);
          const colorOf = (word, line) => {
            const row = [...document.querySelectorAll(".view-line")].find((n) => n.textContent.replace(/ /g, " ") === model.getLineContent(line));
            const span = row && [...row.querySelectorAll("span span")].find((s) => s.textContent === word);
            return span ? getComputedStyle(span).color : "";
          };
          const coloured = () => colorOf("Barn", 1) && colorOf("Barn", 1) !== colorOf("class", 1);
          await __t.until(coloured, 15000);
          out.on = { barn: colorOf("Barn", 1), open: colorOf("open", 2), feed: colorOf("feed", 4), egg: colorOf("egg", 5), plain: colorOf("class", 1) };
          app.updateConfig("semanticHighlighting", false);
          await __t.until(() => colorOf("Barn", 1) === colorOf("class", 1), 10000);
          out.off = { barn: colorOf("Barn", 1), plain: colorOf("class", 1) };
          app.updateConfig("semanticHighlighting", true);
          await __t.until(coloured, 10000);

          const folding = editor.getContribution("editor.contrib.folding");
          await __t.until(async () => (await folding.getFoldingModel())?.regions.length === 2, 10000);
          const fm = await folding.getFoldingModel();
          out.folds = [0, 1].map((i) => fm.regions.getStartLineNumber(i) + "-" + fm.regions.getEndLineNumber(i));

          await __t.until(() => /\.\/notes\.txt/.test([...document.querySelectorAll(".detected-link")].map((n) => n.textContent).join("|")), 10000);
          out.link = [...document.querySelectorAll(".detected-link")].map((n) => n.textContent).join("|");

          editor.focus();
          editor.setPosition({ lineNumber: 4, column: 7 });
          await editor.getAction("editor.action.smartSelect.expand").run();
          out.sel1 = model.getValueInRange(editor.getSelection());
          await editor.getAction("editor.action.smartSelect.expand").run();
          out.sel2 = model.getValueInRange(editor.getSelection());

          editor.setPosition({ lineNumber: 7, column: 3 });
          await __t.until(() => model.getAllDecorations().some((d) => /linked-editing/.test(d.options.className || "")), 10000);
          editor.trigger("keyboard", "type", { text: "x" });
          await __t.until(() => model.getLineContent(7) === "<bxox>hen</bxox>", 5000);
          out.linked = model.getLineContent(7);
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          app.updateConfig("editorTheme", before);
          await __t.closeAll();
          for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        }
        return out;
      }, { ext, dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(["class", "function", "method"].every((x) => r.types.includes(x)), JSON.stringify(r.types));
      t.ok(r.on.barn !== r.on.plain && r.on.feed !== r.on.plain && r.on.open !== r.on.plain, JSON.stringify(r.on));
      t.eq(r.on.egg, r.on.plain);
      t.eq(r.off.barn, r.off.plain);
      t.eq(r.folds, ["1-3", "4-6"]);
      t.eq(r.link, "./notes.txt");
      t.eq(r.sel1, "feed");
      t.eq(r.sel2, "def feed()");
      t.eq(r.linked, "<bxox>hen</bxox>");
    },
  },
];
