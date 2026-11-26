import fs from "node:fs";
import path from "node:path";

const FAKE_JDTLS = `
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
      else if (req.command === "configurationDone") { ok(req); send({ type: "event", event: "output", body: { category: "stdout", output: "fake-java ran " + launch.mainClass + " cp=" + launch.classPaths.join(":") + "\\n" } }); send({ type: "event", event: "terminated", body: {} }); }
      else ok(req);
    }));
  });
  srv.listen(0, "127.0.0.1", () => cb(srv.address().port));
}
const out = (m) => process.stdout.write(frame({ jsonrpc: "2.0", ...m }));
process.stdin.on("data", reader((msg) => {
  if (msg.method === "initialize") { note("init", msg.params.initializationOptions); out({ id: msg.id, result: { capabilities: { textDocumentSync: 1, executeCommandProvider: { commands: [] } } } }); }
  else if (msg.method === "workspace/executeCommand") {
    const c = msg.params.command;
    note("command", c);
    if (c === "vscode.java.resolveMainClass") out({ id: msg.id, result: [{ mainClass: "app.Main", projectName: "demo", filePath: process.env.FAKE_MAIN }] });
    else if (c === "vscode.java.resolveClasspath") out({ id: msg.id, result: [[], ["/fake/classes"]] });
    else if (c === "vscode.java.startDebugSession") dapServer((port) => out({ id: msg.id, result: port }));
    else out({ id: msg.id, result: null });
  }
  else if (msg.method === "shutdown") out({ id: msg.id, result: null });
  else if (msg.method === "exit") process.exit(0);
  else if (msg.id != null && msg.method) out({ id: msg.id, result: null });
}));
`;

export default [
  {
    name: "Java: the java-debug add-on joins jdtls, resolves the main class and debugs over its port",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("jdtls")) t.skip("jdtls is already on this computer");
      const log = path.join(t.downloads, "jdebug-log.jsonl");
      fs.rmSync(log, { force: true });
      const dir = t.dir("jd", { "pom.xml": "<project/>", "src/app/Main.java": "package app;\nclass Main { public static void main(String[] a) {} }\n" });
      fs.writeFileSync(path.join(t.downloads, "fake-jdtls.js"), FAKE_JDTLS);
      const jre = t.dir("jd-jre", {
        "jre/release": "JAVA_VERSION=\"21\"\n",
        "jre/bin/java": `#!/bin/sh\nif [ "$1" = "-version" ]; then echo 'openjdk version "21.0.9"' >&2; exit 0; fi\nFAKE_MAIN=${JSON.stringify(path.join(dir, "src/app/Main.java"))} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(t.downloads, "fake-jdtls.js"))} ${JSON.stringify(log)}\n`,
      });
      fs.chmodSync(path.join(jre, "jre/bin/java"), 0o755);
      fs.rmSync(path.join(t.downloads, "jre-test.tar.gz"), { force: true });
      t.sh("tar", ["-czf", path.join(t.downloads, "jre-test.tar.gz"), "-C", jre, "jre"]);
      const jd = t.dir("jd-jdtls", { "plugins/org.eclipse.equinox.launcher_1.7.0.jar": "jar", "config_linux/config.ini": "", "config_linux_arm/config.ini": "" });
      fs.rmSync(path.join(t.downloads, "jdtls-test.tar.gz"), { force: true });
      t.sh("tar", ["-czf", path.join(t.downloads, "jdtls-test.tar.gz"), "-C", jd, "plugins", "config_linux", "config_linux_arm"]);
      fs.writeFileSync(path.join(t.downloads, "java-debug-test.jar"), "plugin");
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const confirm = ui.confirm;
        const asked = [];
        ui.confirm = async (m) => { asked.push(m); return true; };
        const out = {};
        try {
          for (const id of ["jdtls", "java-debug"]) await invoke("tool_remove", { id }).catch(() => {});
          await invoke("tool_install", { id: "jdtls", channel: new window.__TAURI__.core.Channel() });
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/src/app/Main.java");
          await __t.until(() => app.lsp.clients().some((c) => c.state === "ready"), 15000);
          app.debug.removeAll();
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(() => /fake-java ran/.test(document.getElementById("debug-console-out")?.textContent || ""), 30000);
          out.asked = asked[0] || "";
          out.console = document.getElementById("debug-console-out").textContent;
          out.idle = !!(await __t.until(() => app.debug.state().status === "idle", 10000));
        } catch (e) {
          out.error = String(e?.message || e);
          out.console = document.getElementById("debug-console-out")?.textContent;
        } finally {
          ui.confirm = confirm;
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          for (const id of ["jdtls", "java-debug"]) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/Java debugger plug-in/.test(r.asked), r.asked);
      t.ok(/fake-java ran app\.Main cp=\/fake\/classes/.test(r.console), r.console);
      t.ok(/with java-debug/.test(r.console), r.console);
      t.eq(r.idle, true);
      const entries = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      const inits = entries.filter(([k]) => k === "init").map(([, v]) => v);
      t.ok(inits.some((v) => /[\\/]tools[\\/]java-debug[\\/]com\.microsoft\.java\.debug\.plugin\.jar$/.test(v?.bundles?.[0] || "")), JSON.stringify(inits));
      t.eq(entries.filter(([k]) => k === "command").map(([, v]) => v), ["vscode.java.resolveMainClass", "vscode.java.resolveClasspath", "vscode.java.startDebugSession"]);
      const launch = entries.find(([k]) => k === "launch")?.[1];
      t.eq(launch?.mainClass, "app.Main");
      t.eq(launch?.projectName, "demo");
      t.ok(/[\\/]tools[\\/]jre[\\/]bin[\\/]java$/.test(launch?.javaExec || ""), JSON.stringify(launch));
    },
  },
  {
    name: "Debugger cards for C#, Java, Ruby and PHP are listed",
    async run(t) {
      const r = await t.page(async () => {
        app.addons.show("tool-netcoredbg");
        await __t.until(() => document.querySelector('#panel-addons .ai-card[data-provider="tool-php-debug"] .ai-card-status')?.textContent && !/Checking/.test(document.querySelector('#panel-addons .ai-card[data-provider="tool-rdbg"] .ai-card-status').textContent), 10000);
        const st = (id) => document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"] .ai-card-status')?.textContent;
        return { netcoredbg: st("netcoredbg"), java: st("java-debug"), rdbg: st("rdbg"), php: st("php-debug") };
      }, null, 20000);
      t.ok(/Not installed|Ready/.test(r.netcoredbg), r.netcoredbg);
      t.ok(/Not installed|Ready/.test(r.java), r.java);
      if (!t.has("ruby")) t.eq(r.rdbg, "Needs Ruby");
      t.ok(/Not installed|Ready/.test(r.php), r.php);
    },
  },
];
