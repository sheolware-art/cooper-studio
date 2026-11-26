import fs from "node:fs";
import path from "node:path";

export const FAKE_DAP = `
const fs = require("fs");
const log = process.env.FAKE_LOG;
const name = process.env.FAKE_NAME;
const note = (k, v) => fs.appendFileSync(log, JSON.stringify([name, k, v]) + "\\n");
let buf = Buffer.alloc(0), seq = 0, launch = null;
const send = (m) => { m.seq = ++seq; const b = Buffer.from(JSON.stringify(m)); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
const ok = (req, body) => send({ type: "response", request_seq: req.seq, command: req.command, success: true, body: body || {} });
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const head = buf.indexOf("\\r\\n\\r\\n");
    if (head < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const req = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
    buf = buf.slice(head + 4 + len);
    if (req.command === "initialize") { ok(req); send({ type: "event", event: "initialized", body: {} }); }
    else if (req.command === "launch") { launch = req.arguments; note("launch", launch); ok(req); }
    else if (req.command === "setBreakpoints") { if (log) note("setBreakpoints", req.arguments); ok(req, { breakpoints: (req.arguments.breakpoints || []).map((b) => ({ verified: true, line: b.line })) }); }
    else if (req.command === "configurationDone") { ok(req); send({ type: "event", event: "output", body: { category: "stdout", output: "fake-dap ran " + (launch.program || launch.task + " " + (launch.taskArgs || []).join(" ")) + "\\n" } }); send({ type: "event", event: "terminated", body: {} }); }
    else if (req.command === "disconnect") { ok(req); setTimeout(() => process.exit(0), 50); }
    else ok(req);
  }
});
`;

async function withPath(t, bin, fn) {
  const old = process.env.PATH;
  const rc = path.join(path.dirname(t.downloads), "home", ".bashrc");
  const rcText = fs.readFileSync(rc, "utf8");
  process.env.PATH = bin + path.delimiter + old;
  fs.writeFileSync(rc, rcText + "export PATH=" + JSON.stringify(bin) + ":$PATH\n");
  await t.app.stop();
  await t.app.start();
  try {
    return await fn();
  } finally {
    process.env.PATH = old;
    fs.writeFileSync(rc, rcText);
    await t.app.stop();
    await t.app.start();
  }
}

const debugOnce = async ({ file }) => {
  const out = {};
  const con = () => document.getElementById("debug-console-out")?.textContent || "";
  const toasts = () => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join("|");
  await app.openFile(file);
  app.debug.removeAll();
  editor.focus();
  __t.key({ key: "F5" });
  await __t.until(() => app.debug.state().status !== "idle" || /Mix project|lldb-dap/.test(toasts()), 10000);
  await __t.until(() => /fake-dap ran/.test(con()) || /Mix project|lldb-dap/.test(toasts()), 30000);
  out.console = con();
  out.toasts = toasts();
  await __t.until(() => app.debug.state().status === "idle", 10000);
  return out;
};

function readLog(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

export default [
  {
    name: "Swift builds one file with swiftc or a package with swift build, then debugs with lldb-dap",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      for (const c of ["swift", "swiftc", "lldb-dap"]) if (t.has(c)) t.skip(c + " is already on this computer");
      const bin = t.dir("swift-bin", { "fake-dap.js": FAKE_DAP });
      const log = path.join(bin, "log.jsonl");
      const pkgBin = path.join(bin, "pkg-out");
      t.write(path.join(bin, "lldb-dap"), `#!/bin/sh\nFAKE_NAME=lldb-dap FAKE_LOG=${JSON.stringify(log)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-dap.js"))}\n`);
      t.write(path.join(bin, "swiftc"), `#!/bin/sh\necho "swiftc $*" >> ${JSON.stringify(path.join(bin, "calls.txt"))}\nfor a; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done\necho binary > "$out"\n`);
      t.write(path.join(bin, "swift"), `#!/bin/sh\necho "swift $*" >> ${JSON.stringify(path.join(bin, "calls.txt"))}\ncase "$*" in\n  "build --show-bin-path") echo ${JSON.stringify(pkgBin)} ;;\n  "package describe --type json") echo '{"products":[{"name":"Lib","type":{"library":["automatic"]}},{"name":"Hen","type":{"executable":null}}]}' ;;\nesac\nexit 0\n`);
      for (const c of ["lldb-dap", "swiftc", "swift"]) fs.chmodSync(path.join(bin, c), 0o755);
      const dir = t.dir("swift-proj", { "solo/hello.swift": "print(\"hi\")\n", "pkg/Package.swift": "// swift-tools-version:5.9\n", "pkg/Sources/Hen/main.swift": "print(\"hen\")\n" });
      const r = await withPath(t, bin, () => t.page(async ({ dir, src }) => {
        const run = (0, eval)("(" + src + ")");
        const out = {};
        try {
          await __t.openFolder(dir);
          out.solo = await run({ file: dir + "/solo/hello.swift" });
          out.pkg = await run({ file: dir + "/pkg/Sources/Hen/main.swift" });
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir, src: debugOnce.toString() }, 90000).catch((e) => ({ error: String(e) })));
      t.eq(r.error, undefined, JSON.stringify(r));
      const launches = readLog(log).filter(([, k]) => k === "launch").map(([, , v]) => v);
      t.eq(launches.length, 2, JSON.stringify(launches));
      t.ok(/[\\/]hello$/.test(launches[0].program) && !launches[0].program.startsWith(dir), launches[0].program);
      t.eq(launches[1].program, path.join(pkgBin, "Hen"));
      t.eq(launches[1].cwd, path.join(dir, "pkg"));
      const calls = fs.readFileSync(path.join(bin, "calls.txt"), "utf8");
      t.ok(/swiftc -g -Onone .*hello\.swift -o /.test(calls), calls);
      t.ok(/^swift build$/m.test(calls), calls);
    },
  },
  {
    name: "Elixir debugs through the ElixirLS add-on's adapter with mix run, mix test and scripts, and asks for a Mix project",
    needs: ["python3"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      for (const c of ["elixir", "elixir-ls-debugger"]) if (t.has(c)) t.skip(c + " is already on this computer");
      const bin = t.dir("ex-bin", { "fake-dap.js": FAKE_DAP });
      const log = path.join(bin, "log.jsonl");
      t.write(path.join(bin, "elixir"), "#!/bin/sh\necho 'Elixir 9.9.9'\n");
      fs.chmodSync(path.join(bin, "elixir"), 0o755);
      const stage = t.dir("ex-stage", {});
      t.write(path.join(stage, "language_server.sh"), "#!/bin/sh\nexit 0\n");
      t.write(path.join(stage, "debug_adapter.sh"), `#!/bin/sh\nFAKE_NAME=elixir-ls FAKE_LOG=${JSON.stringify(log)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-dap.js"))}\n`);
      for (const f of ["language_server.sh", "debug_adapter.sh"]) fs.chmodSync(path.join(stage, f), 0o755);
      const zip = path.join(t.downloads, "elixir-ls-test.zip");
      fs.rmSync(zip, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor f in os.listdir(sys.argv[2]):\n    p = os.path.join(sys.argv[2], f)\n    z.writestr(zipfile.ZipInfo.from_file(p, f), open(p, 'rb').read())\nz.close()", zip, stage]);
      const dir = t.dir("ex-proj", { "app/mix.exs": "defmodule Hen.MixProject do\nend\n", "app/lib/hen.ex": "defmodule Hen do\n  def cluck, do: :ok\nend\n", "app/test/hen_test.exs": "defmodule HenTest do\nend\n", "app/scripts/feed.exs": "Hen.cluck()\n", "loose/alone.exs": "IO.puts(1)\n" });
      const r = await withPath(t, bin, () => t.page(async ({ dir, src }) => {
        const run = (0, eval)("(" + src + ")");
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          await invoke("tool_remove", { id: "elixir-ls" }).catch(() => {});
          out.installed = await app.addons.installServer("elixir-ls");
          await __t.openFolder(dir);
          out.lib = await run({ file: dir + "/app/lib/hen.ex" });
          out.test = await run({ file: dir + "/app/test/hen_test.exs" });
          out.script = await run({ file: dir + "/app/scripts/feed.exs" });
          out.loose = await run({ file: dir + "/loose/alone.exs" });
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.closeAll();
          await invoke("tool_remove", { id: "elixir-ls" }).catch(() => {});
        }
        return out;
      }, { dir, src: debugOnce.toString() }, 120000).catch((e) => ({ error: String(e) })));
      t.eq(r.error, undefined, JSON.stringify(r));
      const launches = readLog(log).filter(([, k]) => k === "launch").map(([, , v]) => v);
      t.eq(launches.length, 3, JSON.stringify(launches));
      const project = path.join(dir, "app");
      t.eq(launches.map((l) => [l.type, l.task, l.taskArgs, l.projectDir]), [
        ["mix_task", "run", [], project],
        ["mix_task", "test", ["test/hen_test.exs"], project],
        ["mix_task", "run", ["scripts/feed.exs"], project],
      ]);
      t.eq(launches[1].requireFiles, ["test/**/test_helper.exs", "test/hen_test.exs"]);
      t.eq(launches[1].startApps, true);
      t.ok(/Mix project/.test(r.loose.toasts), r.loose.toasts);
    },
  },
];
