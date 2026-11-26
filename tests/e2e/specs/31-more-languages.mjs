import fs from "node:fs";
import path from "node:path";

const FAKE = `
const name = process.argv[2] || "fake";
let buf = Buffer.alloc(0);
const send = (m) => { const b = Buffer.from(JSON.stringify(m)); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const head = buf.indexOf("\\r\\n\\r\\n");
    if (head < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
    buf = buf.slice(head + 4 + len);
    if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: { capabilities: { textDocumentSync: 1, hoverProvider: true } } });
    else if (msg.method === "shutdown") send({ jsonrpc: "2.0", id: msg.id, result: null });
    else if (msg.method === "exit") process.exit(0);
    else if (msg.method === "textDocument/didOpen") send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: msg.params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } }, severity: 2, message: "from " + name, source: name }] } });
    else if (msg.id != null && msg.method) send({ jsonrpc: "2.0", id: msg.id, result: null });
  }
});
`;

export default [
  {
    name: "TOML, Zig and Svelte files get their own languages with colouring",
    async run(t) {
      const dir = t.dir("langs", { "Cargo.toml": "[package]\nname = \"x\" # name\n", "main.zig": "const std = @import(\"std\");\npub fn main() void {}\n", "App.svelte": "<script>let a = 1;</script>\n<h1>{a}</h1>\n" });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        await __t.openFolder(dir);
        for (const f of ["Cargo.toml", "main.zig", "App.svelte"]) {
          await app.openFile(dir + "/" + f);
          await __t.sleep(300);
          const m = editor.getModel();
          const toks = monaco.editor.tokenize(m.getValue(), m.getLanguageId())[0].map((x) => x.type);
          out[f] = { lang: m.getLanguageId(), toks: [...new Set(toks)].filter(Boolean) };
        }
        return out;
      }, { dir }, 30000);
      t.eq(r["Cargo.toml"].lang, "toml");
      t.ok(r["Cargo.toml"].toks.some((x) => /type/.test(x)), JSON.stringify(r["Cargo.toml"]));
      t.eq(r["main.zig"].lang, "zig");
      t.ok(r["main.zig"].toks.some((x) => /keyword/.test(x)), JSON.stringify(r["main.zig"]));
      t.eq(r["App.svelte"].lang, "svelte");
      t.ok(r["App.svelte"].toks.some((x) => /tag/.test(x)), JSON.stringify(r["App.svelte"]));
    },
  },
  {
    name: "The taplo add-on gives TOML files a language server",
    needs: ["gzip"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("taplo")) t.skip("taplo is already on this computer");
      const stage = t.dir("taplo-stage", { "fake-lsp.js": FAKE });
      const script = path.join(stage, "taplo");
      t.write(script, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(stage, "fake-lsp.js"))} taplo-addon "$@"\n`);
      const out = path.join(t.downloads, "taplo-test.gz");
      fs.rmSync(out, { force: true });
      t.sh("sh", ["-c", `gzip -c ${JSON.stringify(script)} > ${JSON.stringify(out)}`]);
      const dir = t.dir("toml", { "pyproject.toml": "[project]\nname = \"x\"\n" });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        try {
          await window.__TAURI__.core.invoke("tool_remove", { id: "taplo" }).catch(() => {});
          await __t.openFolder(dir);
          await app.openFile(dir + "/pyproject.toml");
          await app.addons.installServer("taplo");
          await __t.until(() => monaco.editor.getModelMarkers({}).some((m) => m.message === "from taplo-addon"), 15000);
          const c = app.lsp.clients().find((x) => x.launch);
          out.args = c ? [...c.launch.args, ...(c.server.args || [])] : null;
          out.marker = monaco.editor.getModelMarkers({}).some((m) => m.message === "from taplo-addon");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) if (c.launch) c.stop();
          await window.__TAURI__.core.invoke("tool_remove", { id: "taplo" }).catch(() => {});
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.marker, true);
      t.eq(r.args, ["lsp", "stdio"]);
    },
  },
];
