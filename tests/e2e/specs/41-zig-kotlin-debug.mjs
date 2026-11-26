import fs from "node:fs";
import path from "node:path";
import { gdbDap, debugFlow, check, C_SRC } from "./29-native-debug.mjs";

const ZIG_SRC = "const std = @import(\"std\");\nfn topla(a: i32, b: i32) i32 {\n    const sonuc = a + b;\n    return sonuc;\n}\npub fn main() void {\n    var toplam: i32 = 0;\n    for ([_]i32{ 1, 2, 3 }) |x| toplam = topla(toplam, x);\n    std.debug.print(\"toplam {d}\\n\", .{toplam});\n}\n";

const KT_SRC = "package demo\n\nfun topla(a: Int, b: Int): Int {\n    val sonuc = a + b\n    return sonuc\n}\n\nfun main() {\n    var toplam = 0\n    for (x in 1..3) toplam = topla(toplam, x)\n    println(\"toplam $toplam\")\n}\n";

const FAKE_KOTLIN_LSP = `
const fs = require("fs"), net = require("net");
const log = process.argv[2];
const note = (k, v) => fs.appendFileSync(log, JSON.stringify([k, v]) + "\\n");
const frame = (m) => { const b = Buffer.from(JSON.stringify(m)); return Buffer.concat([Buffer.from("Content-Length: " + b.length + "\\r\\n\\r\\n"), b]); };
function reader(onMsg) {
  let buf = Buffer.alloc(0);
  return (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const head = buf.indexOf("\\r\\n\\r\\n");
      if (head < 0) return;
      const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
      if (buf.length < head + 4 + len) return;
      const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
      buf = buf.slice(head + 4 + len);
      onMsg(msg);
    }
  };
}
function dapServer(cb) {
  const srv = net.createServer((sock) => {
    let seq = 0, launch = null;
    const send = (m) => { m.seq = ++seq; sock.write(frame(m)); };
    const ok = (req, body) => send({ type: "response", request_seq: req.seq, command: req.command, success: true, body: body || {} });
    sock.on("data", reader((req) => {
      if (req.command === "initialize") { ok(req); send({ type: "event", event: "initialized", body: {} }); }
      else if (req.command === "launch") { launch = req.arguments; note("launch", launch); ok(req); }
      else if (req.command === "configurationDone") { ok(req); send({ type: "event", event: "output", body: { category: "stdout", output: "fake-kotlin ran " + launch.mainClass + " cp=" + launch.classPaths.join(":") + "\\n" } }); send({ type: "event", event: "terminated", body: {} }); }
      else ok(req);
    }));
  });
  srv.listen(0, "127.0.0.1", () => cb(srv.address().port));
}
const out = (m) => process.stdout.write(frame({ jsonrpc: "2.0", ...m }));
process.stdin.on("data", reader((msg) => {
  if (msg.method === "initialize") out({ id: msg.id, result: { capabilities: { textDocumentSync: 1, executeCommandProvider: { commands: [] } } } });
  else if (msg.method === "workspace/executeCommand") {
    const c = msg.params.command, a = msg.params.arguments;
    note("command", [c, a]);
    if (/nomodule/.test(JSON.stringify(a)) && c.startsWith("intellij.")) out({ id: msg.id, error: { code: -32803, message: "No module found for uri: '" + a[0].uri + "'" } });
    else if (c === "intellij.java.resolveBuildCommand") out({ id: msg.id, result: { supported: true, command: ["sh", "-c", "echo fake-gradle-build"], cwd: process.env.FAKE_ROOT } });
    else if (c === "intellij.java.resolveLaunch") out({ id: msg.id, result: { classpath: ["/fake/classes", "/fake/kotlin-stdlib.jar"], modulePath: [], workingDirectory: process.env.FAKE_ROOT, javaExec: "/fake/java", vmArgs: [] } });
    else if (c === "start_debug_server") dapServer((port) => out({ id: msg.id, result: port }));
    else out({ id: msg.id, result: null });
  }
  else if (msg.method === "shutdown") out({ id: msg.id, result: null });
  else if (msg.method === "exit") process.exit(0);
  else if (msg.id != null && msg.method) out({ id: msg.id, result: null });
}));
`;

async function withPath(t, bin, fn) {
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  await t.app.stop();
  await t.app.start();
  try {
    return await fn();
  } finally {
    process.env.PATH = old;
    await t.app.stop();
    await t.app.start();
  }
}

export default [
  {
    name: "Zig: the real compiler, then breakpoint, variables, evaluate, step and continue",
    needs: ["zig"],
    async run(t) {
      if (!gdbDap(t) && !t.has("lldb-dap")) t.skip("no GDB 14+ or lldb-dap");
      const dir = t.dir("zig-real", { "hesap.zig": ZIG_SRC });
      check(t, await debugFlow(t, dir, "hesap.zig", 3), 3);
    },
  },
  {
    name: "Zig: compiles the file with zig build-exe, then breakpoint, variables, evaluate, step and continue",
    needs: ["cc"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      if (!gdbDap(t) && !t.has("lldb-dap")) t.skip("no GDB 14+ or lldb-dap");
      const dir = t.dir("zig", { "hesap.zig": ZIG_SRC, "hesap.zig.c": C_SRC });
      const bin = t.dir("zig-bin", {});
      const zig = path.join(bin, "zig");
      t.write(zig, `#!/bin/sh\n[ "$1" = "build-exe" ] || exit 9\nout="\${3#-femit-bin=}"\n{ printf '#line 1 "%s"\\n' "$2"; cat "$2.c"; } | cc -g -O0 -x c - -o "$out"\n`);
      fs.chmodSync(zig, 0o755);
      const r = await withPath(t, bin, () => debugFlow(t, dir, "hesap.zig", 3));
      check(t, r, 3);
      t.ok(!t.exists(path.join(dir, "hesap")), "binary written into the project");
    },
  },
  {
    name: "Kotlin: the real kotlin-lsp imports a Gradle project, then breakpoint, variables, evaluate, step and continue",
    needs: ["kotlin-lsp", "gradle"],
    async run(t) {
      const dir = t.dir("kt-real", {
        "settings.gradle.kts": "rootProject.name = \"hesap\"\n",
        "build.gradle.kts": "plugins {\n    kotlin(\"jvm\") version \"2.4.21\"\n}\n\nrepositories {\n    mavenCentral()\n}\n",
        "src/main/kotlin/demo/hesap.kt": KT_SRC,
      });
      const dist = process.env.COOPER_TEST_GRADLE_DIST;
      t.sh(t.has("gradle"), ["wrapper", "-q", ...(dist ? ["--gradle-distribution-url=" + dist] : [])], dir);
      check(t, await debugFlow(t, dir, "src/main/kotlin/demo/hesap.kt", 4), 4);
    },
  },
  {
    name: "Kotlin: kotlin-lsp builds, resolves the classpath and debugs over its own port",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      if (t.has("kotlin-lsp")) t.skip("kotlin-lsp is already on this computer");
      const dir = t.dir("kt", { "settings.gradle.kts": "", "build.gradle.kts": "", "src/main/kotlin/demo/hesap.kt": "package demo\n\nfun main() {\n    println(\"merhaba\")\n}\n", "nomodule/tek.kt": "fun main() {}\n" });
      const bin = t.dir("kt-bin", { "fake-kotlin-lsp.js": FAKE_KOTLIN_LSP });
      const log = path.join(bin, "log.jsonl");
      t.write(path.join(bin, "kotlin-lsp"), `#!/bin/sh\nFAKE_ROOT=${JSON.stringify(dir)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-kotlin-lsp.js"))} ${JSON.stringify(log)}\n`);
      fs.chmodSync(path.join(bin, "kotlin-lsp"), 0o755);
      const file = path.join(dir, "src/main/kotlin/demo/hesap.kt");
      const r = await withPath(t, bin, () => t.page(async ({ dir, file }) => {
        const out = {};
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(file);
          await __t.until(() => app.lsp.clients().some((c) => c.state === "ready"), 15000);
          app.debug.removeAll();
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(() => /fake-kotlin ran/.test(document.getElementById("debug-console-out")?.textContent || ""), 30000);
          out.console = document.getElementById("debug-console-out").textContent;
          out.built = /fake-gradle-build/.test(document.body.textContent);
          out.idle = !!(await __t.until(() => app.debug.state().status === "idle", 10000));
          const toasts = () => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join("\n");
          await app.openFile(dir + "/nomodule/tek.kt");
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(() => /needs a Gradle or Maven project/.test(toasts()), 40000);
          out.nomodule = toasts();
          out.nomoduleIdle = app.debug.state().status === "idle";
        } catch (e) {
          out.error = String(e?.message || e);
          out.console = document.getElementById("debug-console-out")?.textContent;
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir, file }, 90000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/fake-kotlin ran demo\.HesapKt cp=\/fake\/classes:\/fake\/kotlin-stdlib\.jar/.test(r.console), r.console);
      t.ok(/with the Kotlin language server/.test(r.console), r.console);
      t.eq(r.built, true);
      t.eq(r.idle, true);
      const entries = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      const cmds = entries.filter(([k]) => k === "command").map(([, v]) => v);
      t.eq(cmds.slice(0, 3).map(([c]) => c), ["intellij.java.resolveBuildCommand", "intellij.java.resolveLaunch", "start_debug_server"]);
      t.eq(cmds[2][1], ["file://" + dir]);
      const launch = entries.find(([k]) => k === "launch")?.[1];
      t.eq(launch?.type, "intellij_jvm");
      t.eq(launch?.mainClass, "demo.HesapKt");
      t.eq(launch?.file, file);
      t.eq(launch?.javaExec, "/fake/java");
      t.ok(/needs a Gradle or Maven project/.test(r.nomodule) && !/No module found/.test(r.nomodule), r.nomodule);
      t.eq(r.nomoduleIdle, true);
    },
  },
];
