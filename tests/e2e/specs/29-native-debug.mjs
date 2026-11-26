import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function gdbDap(t) {
  const gdb = t.has("gdb");
  if (!gdb) return false;
  const r = spawnSync(gdb, ["-nx", "-batch", "-ex", "python print('ok')", "-ex", "show version"], { encoding: "utf8" });
  return /ok/.test(r.stdout) && Number(/GNU gdb[^\d]*(\d+)/.exec(r.stdout)?.[1] || 0) >= 14;
}

export async function debugFlow(t, dir, file, firstStop) {
  return t.page(async ({ dir, file, firstStop }) => {
    const D = app.debug;
    const paused = () => D.state().status === "stopped" && D.state().frames.length;
    await __t.openFolder(dir);
    await app.openFile(dir + "/" + file);
    D.removeAll();
    editor.setPosition({ lineNumber: firstStop, column: 1 });
    D.toggleBreakpoint();
    editor.focus();
    __t.key({ key: "F5" });
    const hit = await __t.until(paused, 120000);
    await __t.until(() => Object.values(D.variables()).some((v) => v.length), 15000);
    const frames = D.state().frames.map((f) => f.name + ":" + f.line);
    const vars = D.variables();
    const evaluated = (await D.evaluate("a * 100 + b")).result;
    const lineText = editor.getModel().getLineContent(firstStop);
    const col = lineText.search(/[^A-Za-z0-9_]a[^A-Za-z0-9_]/) + 2;
    editor.setPosition({ lineNumber: firstStop, column: col });
    editor.trigger("test", "editor.action.showHover", {});
    await __t.until(() => /a = 0/.test(document.querySelector(".monaco-hover")?.textContent || ""), 10000);
    const hover = document.querySelector(".monaco-hover")?.textContent || "";
    __t.key({ key: "F10" });
    await __t.until(() => paused() && D.state().frames[0]?.line > firstStop, 10000);
    const afterStep = D.state().frames[0]?.line;
    __t.key({ key: "F5" });
    await __t.sleep(300);
    await __t.until(paused, 10000);
    await __t.until(() => Object.values(D.variables()).some((v) => v.length), 15000);
    const second = Object.values(D.variables())[0];
    D.removeAll();
    __t.key({ key: "F5" });
    const ended = await __t.until(() => D.state().status === "idle", 20000);
    const printed = await __t.until(() => /toplam 6/.test(document.body.textContent), 8000);
    await __t.closeAll();
    return { hit: !!hit, frames, vars, evaluated, hover, afterStep, second, ended: !!ended, printed: !!printed };
  }, { dir, file, firstStop }, 180000);
}

export const C_SRC = "#include <stdio.h>\nint topla(int a, int b) {\n    int sonuc = a + b;\n    return sonuc;\n}\nint main(void) {\n    int toplam = 0;\n    for (int x = 1; x <= 3; x++) toplam = topla(toplam, x);\n    printf(\"toplam %d\\n\", toplam);\n    return 0;\n}\n";
const RS_SRC = "fn topla(a: i32, b: i32) -> i32 {\n    let sonuc = a + b;\n    sonuc\n}\n\nfn main() {\n    let mut toplam = 0;\n    for x in 1..=3 {\n        toplam = topla(toplam, x);\n    }\n    println!(\"toplam {}\", toplam);\n}\n";

const FAKE_DAP = `
const net = require("net");
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const server = net.createServer((sock) => {
  let buf = Buffer.alloc(0), seq = 0;
  const send = (m) => { m.seq = ++seq; const b = Buffer.from(JSON.stringify(m)); sock.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); sock.write(b); };
  const ok = (req, body) => send({ type: "response", request_seq: req.seq, command: req.command, success: true, body: body || {} });
  let program = "";
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const head = buf.indexOf("\\r\\n\\r\\n");
      if (head < 0) return;
      const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
      if (buf.length < head + 4 + len) return;
      const req = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
      buf = buf.slice(head + 4 + len);
      if (req.command === "initialize") { ok(req, {}); send({ type: "event", event: "initialized", body: {} }); }
      else if (req.command === "launch") { program = req.arguments.program + " type=" + req.arguments.type; ok(req); }
      else if (req.command === "configurationDone") { ok(req); send({ type: "event", event: "output", body: { category: "stdout", output: "fake-codelldb ran " + program + "\\n" } }); send({ type: "event", event: "terminated", body: {} }); }
      else if (req.command === "disconnect") { ok(req); setTimeout(() => process.exit(0), 50); }
      else ok(req);
    }
  });
});
server.listen(port, "127.0.0.1");
`;

export function check(t, r, line) {
  t.eq(r.hit, true, JSON.stringify(r));
  t.ok(/topla/.test(r.frames[0]) && r.frames[0].endsWith(":" + line), JSON.stringify(r.frames));
  const all = JSON.stringify(r.vars);
  t.ok(/a=0/.test(all) && /b=1/.test(all), all);
  t.eq(r.evaluated, "1");
  t.ok(/a = 0/.test(r.hover), r.hover);
  t.ok(r.afterStep === line + 1 || r.afterStep === line + 2, String(r.afterStep));
  t.ok(/a=1/.test(JSON.stringify(r.second)) && /b=2/.test(JSON.stringify(r.second)), JSON.stringify(r.second));
  t.eq(r.ended, true);
  t.eq(r.printed, true);
}

export default [
  {
    name: "C: compiles the file, then breakpoint, variables, evaluate, step and continue",
    needs: ["cc"],
    async run(t) {
      if (!gdbDap(t) && !t.has("lldb-dap")) t.skip("no GDB 14+ or lldb-dap");
      const dir = t.dir("c", { "hesap.c": C_SRC });
      check(t, await debugFlow(t, dir, "hesap.c", 3), 3);
    },
  },
  {
    name: "Rust: builds with cargo, then breakpoint, variables, evaluate, step and continue",
    needs: ["cargo"],
    async run(t) {
      if (!gdbDap(t) && !t.has("lldb-dap")) t.skip("no GDB 14+ or lldb-dap");
      const home = path.join(path.dirname(t.downloads), "home");
      for (const d of [".rustup", ".cargo"]) {
        const real = path.join(os.homedir(), d);
        const link = path.join(home, d);
        if (fs.existsSync(link) && !fs.lstatSync(link).isSymbolicLink() && !fs.readdirSync(link).length) fs.rmdirSync(link);
        if (fs.existsSync(real) && !fs.existsSync(link)) fs.symlinkSync(real, link);
      }
      const dir = t.dir("rs", { "Cargo.toml": "[package]\nname = \"hesap\"\nversion = \"0.1.0\"\nedition = \"2021\"\n", "src/main.rs": RS_SRC });
      check(t, await debugFlow(t, dir, "src/main.rs", 2), 2);
    },
  },
  {
    name: "C: the CodeLLDB add-on is used over GDB and talks over a local port",
    needs: ["cc", "python3"],
    async run(t) {
      const stage = t.dir("codelldb-stage", { "extension/adapter/fake.js": FAKE_DAP.replace('require("net")', "require('net')") });
      const script = path.join(stage, "extension", "adapter", "codelldb");
      t.write(script, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(stage, "extension", "adapter", "fake.js"))} "$@"\n`);
      fs.chmodSync(script, 0o755);
      const out = path.join(t.downloads, "codelldb-test.vsix");
      fs.rmSync(out, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor d, _, fs in os.walk(sys.argv[2]):\n    for f in fs:\n        p = os.path.join(d, f)\n        i = zipfile.ZipInfo.from_file(p, os.path.relpath(p, sys.argv[2]))\n        z.writestr(i, open(p, 'rb').read())\nz.close()", out, stage]);
      const dir = t.dir("cl", { "hesap.c": C_SRC });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const D = app.debug;
        const out = {};
        try {
          await invoke("tool_install", { id: "codelldb", channel: new window.__TAURI__.core.Channel() });
          await __t.openFolder(dir);
          await app.openFile(dir + "/hesap.c");
          D.removeAll();
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(() => /fake-codelldb ran/.test(document.getElementById("debug-console-out")?.textContent || ""), 30000);
          out.console = document.getElementById("debug-console-out").textContent;
          out.ended = !!(await __t.until(() => D.state().status === "idle", 10000));
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await invoke("tool_remove", { id: "codelldb" }).catch(() => {});
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/with CodeLLDB/.test(r.console), r.console);
      t.ok(/fake-codelldb ran \S+[\\/]cooper-debug[\\/]hesap type=lldb/.test(r.console), r.console);
      t.eq(r.ended, true);
    },
  },
];
