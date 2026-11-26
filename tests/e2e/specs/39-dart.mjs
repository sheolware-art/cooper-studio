import fs from "node:fs";
import path from "node:path";

const FAKE = `
const mode = process.argv[2];
let buf = Buffer.alloc(0), seq = 0;
const frame = (m) => { const b = Buffer.from(JSON.stringify(m)); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
const dap = (m) => { m.seq = ++seq; frame(m); };
let program = "";
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const head = buf.indexOf("\\r\\n\\r\\n");
    if (head < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
    buf = buf.slice(head + 4 + len);
    if (mode === "language-server") {
      if (msg.method === "initialize") frame({ jsonrpc: "2.0", id: msg.id, result: { capabilities: { textDocumentSync: 1 }, serverInfo: { name: "fake dart" } } });
      else if (msg.method === "textDocument/didOpen") frame({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: msg.params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 3, message: "from fake dart lang=" + msg.params.textDocument.languageId }] } });
      else if (msg.method === "shutdown") frame({ jsonrpc: "2.0", id: msg.id, result: null });
      else if (msg.method === "exit") process.exit(0);
      else if (msg.id != null && msg.method) frame({ jsonrpc: "2.0", id: msg.id, result: null });
      continue;
    }
    const ok = (body) => dap({ type: "response", request_seq: msg.seq, command: msg.command, success: true, body: body || {} });
    if (msg.command === "initialize") ok({});
    else if (msg.command === "launch") { program = msg.arguments.program; ok(); dap({ type: "event", event: "initialized", body: {} }); }
    else if (msg.command === "configurationDone") { ok(); dap({ type: "event", event: "stopped", body: { reason: "entry", threadId: 1 } }); }
    else if (msg.command === "continue") { ok({ allThreadsContinued: true }); dap({ type: "event", event: "output", body: { category: "stdout", output: "fake-dart ran " + program + "\\n" } }); dap({ type: "event", event: "terminated", body: {} }); }
    else if (msg.command === "disconnect") { ok(); setTimeout(() => process.exit(0), 50); }
    else ok();
  }
});
`;

export default [
  {
    name: "Dart: the SDK add-on gives .dart files a language server and F5 debugging past the entry stop",
    needs: ["python3"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("dart") || t.has("flutter")) t.skip("Dart is already on this computer");
      const stage = t.dir("dart-stage", { "dart-sdk/version": "3.99.0\n", "dart-sdk/bin/fake.js": FAKE });
      fs.writeFileSync(path.join(stage, "dart-sdk/bin/dart"), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(stage, "dart-sdk/bin/fake.js"))} "$@"\n`);
      fs.chmodSync(path.join(stage, "dart-sdk/bin/dart"), 0o755);
      const zip = path.join(t.downloads, "dart-test.zip");
      fs.rmSync(zip, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor d, _, fs in os.walk(sys.argv[2]):\n    for f in fs:\n        p = os.path.join(d, f)\n        i = zipfile.ZipInfo.from_file(p, os.path.relpath(p, sys.argv[2]))\n        z.writestr(i, open(p, 'rb').read())\nz.close()", zip, stage]);
      const dir = t.dir("dartapp", { "pubspec.yaml": "name: app\n", "bin/app.dart": "void main() {\n  print('hi');\n}\n" });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const confirm = ui.confirm;
        const asked = [];
        ui.confirm = async (m) => { asked.push(m); return true; };
        const out = {};
        try {
          await invoke("tool_remove", { id: "dart" }).catch(() => {});
          await __t.openFolder(dir);
          await app.openFile(dir + "/bin/app.dart");
          out.lang = editor.getModel().getLanguageId();
          app.debug.removeAll();
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(() => /fake-dart ran/.test(document.getElementById("debug-console-out")?.textContent || ""), 30000);
          out.asked = asked[0] || "";
          out.console = document.getElementById("debug-console-out").textContent;
          out.idle = !!(await __t.until(() => app.debug.state().status === "idle", 10000));
          await app.lsp.refresh();
          await __t.until(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).some((m) => m.message === "from fake dart lang=dart"), 15000);
          out.marker = true;
          app.addons.show("tool-dart");
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-dart"]');
          await __t.until(() => /^Ready/.test(card()?.querySelector(".ai-card-status")?.textContent || ""), 10000);
          out.card = card().querySelector(".ai-card-status").textContent;
        } catch (e) {
          out.error = String(e?.message || e);
          out.console = document.getElementById("debug-console-out")?.textContent;
        } finally {
          ui.confirm = confirm;
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await invoke("tool_remove", { id: "dart" }).catch(() => {});
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.lang, "dart");
      t.ok(/Dart SDK \(about 230 MB\)/.test(r.asked), r.asked);
      t.ok(/fake-dart ran .*[\\/]bin[\\/]app\.dart/.test(r.console), r.console);
      t.ok(/with Dart/.test(r.console), r.console);
      t.eq(r.idle, true);
      t.eq(r.marker, true);
      t.eq(r.card, "Ready · Dart SDK add-on");
    },
  },
];
