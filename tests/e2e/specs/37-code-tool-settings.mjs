import fs from "node:fs";
import path from "node:path";

const FAKE = (log) => `
const fs = require("fs");
const note = (k, v) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([k, v]) + "\\n");
let buf = Buffer.alloc(0);
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const head = buf.indexOf("\\r\\n\\r\\n");
    if (head < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
    buf = buf.slice(head + 4 + len);
    if (msg.method === "initialize") send({ id: msg.id, result: { capabilities: { textDocumentSync: 1, documentFormattingProvider: true } } });
    else if (msg.method === "workspace/didChangeConfiguration") note("settings", msg.params.settings);
    else if (msg.method === "textDocument/formatting") send({ id: msg.id, result: [{ range: { start: { line: 0, character: 0 }, end: { line: 99, character: 0 } }, newText: "formatted_by_lsp = 1\\n" }] });
    else if (msg.method === "shutdown") send({ id: msg.id, result: null });
    else if (msg.method === "exit") process.exit(0);
    else if (msg.id != null && msg.method) send({ id: msg.id, result: null });
  }
});
`;

export default [
  {
    name: "Code tool settings switch Ruff checks off and on, pick the formatter and send Python type checking",
    needs: ["ruff", "tar", "npm"],
    async run(t) {
      if (t.has("basedpyright-langserver") || t.has("pyright-langserver")) t.skip("a Python language server is already on this computer");
      const log = path.join(t.downloads, "py-settings.jsonl");
      fs.rmSync(log, { force: true });
      const stage = t.dir("bp-pack", { "package/package.json": JSON.stringify({ name: "basedpyright", version: "9.9.9", bin: { "basedpyright-langserver": "cli.js" } }), "package/cli.js": FAKE(log) });
      fs.rmSync(path.join(t.downloads, "basedpyright.tgz"), { force: true });
      t.sh("tar", ["-czf", path.join(t.downloads, "basedpyright.tgz"), "-C", stage, "package"]);
      const before = "import os\nx = {  'a':1 }\n";
      const dir = t.dir("cts", { "pyproject.toml": "", "app.py": before });
      const r = await t.page(async ({ dir, before }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        const ruff = () => monaco.editor.getModelMarkers({ owner: "ruff", resource: editor.getModel().uri }).length;
        try {
          app.updateConfig("lintRuff", true);
          app.updateConfig("formatPrefer", "addon");
          app.updateConfig("pythonTypeCheck", "standard");
          await invoke("tool_install", { id: "basedpyright", channel: new window.__TAURI__.core.Channel() });
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/app.py");
          await __t.until(() => ruff() > 0, 10000);
          out.ruffOn = ruff();
          app.updateConfig("lintRuff", false);
          await __t.until(() => ruff() === 0, 5000);
          out.ruffOff = ruff();
          app.updateConfig("lintRuff", true);
          await __t.until(() => ruff() > 0, 10000);
          out.ruffBack = ruff();
          await __t.until(() => app.lsp.clients().some((c) => c.state === "ready"), 15000);
          await app.formatters.available();
          app.formatCode();
          await __t.until(() => editor.getModel().getValue() !== before, 10000);
          out.addon = editor.getModel().getValue();
          editor.getModel().setValue(before);
          app.updateConfig("formatPrefer", "lsp");
          app.formatCode();
          await __t.until(() => editor.getModel().getValue() !== before, 10000);
          out.lsp = editor.getModel().getValue();
          editor.getModel().setValue(before);
          await app.saveFile();
          app.updateConfig("pythonTypeCheck", "strict");
          await __t.sleep(500);
          out.select = app.config.pythonTypeCheck;
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          app.updateConfig("formatPrefer", "addon");
          app.updateConfig("pythonTypeCheck", "standard");
          app.updateConfig("lintRuff", true);
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await invoke("tool_remove", { id: "basedpyright" }).catch(() => {});
        }
        return out;
      }, { dir, before }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(r.ruffOn > 0 && r.ruffBack > 0, JSON.stringify(r));
      t.eq(r.ruffOff, 0);
      t.eq(r.addon, "import os\n\nx = {\"a\": 1}\n");
      t.eq(r.lsp, "formatted_by_lsp = 1\n");
      t.eq(r.select, "strict");
      const modes = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter(([k]) => k === "settings").map(([, v]) => v.basedpyright.analysis.typeCheckingMode);
      t.eq(modes.slice(0, 1), ["standard"]);
      t.ok(modes.includes("strict"), JSON.stringify(modes));
    },
  },
];
