import fs from "node:fs";
import path from "node:path";

export const FAKE = `
const fs = require("fs");
const name = process.env.FAKE_NAME || process.argv[2];
const log = process.env.FAKE_LOG || process.argv[3];
const note = (k, v) => { if (log) fs.appendFileSync(log, JSON.stringify([name, k, v]) + "\\n"); };
note("argv", process.argv.slice(2));
let buf = Buffer.alloc(0), seq = 1000;
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
const waiting = new Map();
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const head = buf.indexOf("\\r\\n\\r\\n");
    if (head < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
    buf = buf.slice(head + 4 + len);
    if (msg.method === "initialize") { note("init", msg.params.initializationOptions || null); send({ id: msg.id, result: { capabilities: { textDocumentSync: 1 } } }); }
    else if (msg.method === "workspace/didChangeConfiguration") note("settings", msg.params.settings);
    else if (msg.method === "workspace/executeCommand") send({ id: msg.id, result: { body: { ok: msg.params.arguments[0] } } });
    else if (msg.method === "tsserver/response") {
      const [[id, body]] = msg.params;
      const uri = waiting.get(id);
      send({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 3, message: name + " got " + JSON.stringify(body) }] } });
    }
    else if (msg.method === "textDocument/didOpen") {
      const uri = msg.params.textDocument.uri;
      if (name === "vue") { waiting.set(7, uri); send({ method: "tsserver/request", params: [[7, "_vue:projectInfo", { file: uri }]] }); }
      else send({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 3, message: "from " + name + " lang=" + msg.params.textDocument.languageId }] } });
    }
    else if (msg.method === "shutdown") send({ id: msg.id, result: null });
    else if (msg.method === "exit") process.exit(0);
    else if (msg.id != null && msg.method) send({ id: msg.id, result: null });
  }
});
`;

function npmPack(t, file, pkg, files) {
  const stage = t.dir("pack-" + file.replace(/\W/g, ""), Object.fromEntries([["package/package.json", JSON.stringify(pkg)], ...Object.entries(files).map(([k, v]) => ["package/" + k, v])]));
  const out = path.join(t.downloads, file);
  fs.rmSync(out, { force: true });
  t.sh("tar", ["-czf", out, "-C", stage, "package"]);
}

function tarOf(t, file, stageName, files, modes) {
  const stage = t.dir(stageName, files);
  for (const m of modes || []) fs.chmodSync(path.join(stage, m), 0o755);
  const out = path.join(t.downloads, file);
  fs.rmSync(out, { force: true });
  t.sh("tar", ["-czf", out, "-C", stage, ...fs.readdirSync(stage)]);
}

function readLog(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

const flow = async ({ dir, file, id, wants, also = [] }) => {
  const out = {};
  try {
    await window.__TAURI__.core.invoke("tool_remove", { id }).catch(() => {});
    await __t.openFolder(dir);
    await app.openFile(dir + "/" + file);
    out.lang = editor.getModel().getLanguageId();
    await app.addons.installServer(id);
    for (const w of wants) await __t.until(() => monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).some((m) => m.message === w), 20000);
    out.markers = monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).map((m) => m.message).sort();
  } catch (e) {
    out.error = String(e?.message || e);
  } finally {
    for (const c of app.lsp.clients()) c.stop();
    await __t.sleep(300);
    for (const x of [id, ...also]) await window.__TAURI__.core.invoke("tool_remove", { id: x }).catch(() => {});
  }
  return out;
};

export default [
  {
    name: "TypeScript and JavaScript use one vtsls with the right language ids, Monaco's own checks step aside, and removing Vue keeps it",
    needs: ["tar", "npm"],
    async run(t) {
      const log = path.join(t.downloads, "ts-log.jsonl");
      fs.rmSync(log, { force: true });
      npmPack(t, "vtsls-language-server.tgz", { name: "@vtsls/language-server", version: "0.9.9", bin: { vtsls: "cli.js" } }, { "cli.js": `process.env.FAKE_NAME = "vtsls"; process.env.FAKE_LOG = ${JSON.stringify(log)};\n` + FAKE });
      npmPack(t, "vue-language-server.tgz", { name: "@vue/language-server", version: "3.9.9", bin: { "vue-language-server": "cli.js" } }, { "cli.js": `process.env.FAKE_NAME = "vue";\n` + FAKE });
      npmPack(t, "typescript.tgz", { name: "typescript", version: "5.9.9" }, { "lib/typescript.js": "" });
      const dir = t.dir("ts", { "package.json": "{}", "a.ts": "const a: number = 1;\n", "b.tsx": "export const B = () => <b/>;\n", "c.js": "const c = 1;\n", "d.jsx": "export const D = () => <d/>;\n" });
      const r = await t.page(async ({ dir, log }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        const mark = (file) => monaco.editor.getModelMarkers({ resource: monaco.Uri.file(dir + "/" + file) }).map((m) => m.message).join("|");
        const toasts = () => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join("|");
        try {
          for (const id of ["vtsls", "vue-language-server"]) await invoke("tool_remove", { id }).catch(() => {});
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/c.js");
          await __t.sleep(1200);
          out.toast = toasts();
          out.monacoBefore = monaco.languages.typescript.typescriptDefaults.modeConfiguration.diagnostics;
          await app.addons.installServer("vtsls");
          for (const f of ["a.ts", "b.tsx", "c.js", "d.jsx"]) {
            await app.openFile(dir + "/" + f);
            await __t.until(() => /from vtsls lang=/.test(mark(f)), 20000);
            out[f] = mark(f);
          }
          out.monacoDuring = monaco.languages.typescript.typescriptDefaults.modeConfiguration.diagnostics;
          out.jsCompletion = monaco.languages.typescript.javascriptDefaults.modeConfiguration.completionItems;
          out.vtslsClients = app.lsp.clients().filter((c) => c.name === "vtsls").length;
          await __t.closeAll();
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          out.monacoAfter = monaco.languages.typescript.typescriptDefaults.modeConfiguration.diagnostics;
          out.starts = await window.__TAURI__.core.invoke("proc_run", { program: "sh", args: ["-c", "grep -c '\"vtsls\",\"argv\"' " + JSON.stringify(log)], cwd: "", timeout: 10 }).then((x) => Number(String(x.stdout).trim())).catch(() => -1);
          await app.addons.installServer("vue-language-server");
          await invoke("tool_remove", { id: "vue-language-server" });
          out.afterVueRemoved = !!(await invoke("tools_status")).launch?.vtsls;
          await invoke("tool_remove", { id: "vtsls" });
          out.afterVtslsRemoved = !!(await invoke("tools_status")).launch?.vtsls;
          await app.lsp.refresh();
          await app.openFile(dir + "/c.js");
          await __t.until(() => monaco.languages.typescript.javascriptDefaults.modeConfiguration.diagnostics === true, 10000);
          out.fallbackBack = monaco.languages.typescript.javascriptDefaults.modeConfiguration.diagnostics;
          await __t.closeAll();
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          for (const id of ["vtsls", "vue-language-server"]) await invoke("tool_remove", { id }).catch(() => {});
          await app.lsp.refresh();
        }
        return out;
      }, { dir, log }, 120000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(!/No (javascript|typescript) language server/.test(r.toast), r.toast);
      t.eq(r.monacoBefore, true);
      t.eq(r["a.ts"], "from vtsls lang=typescript");
      t.eq(r["b.tsx"], "from vtsls lang=typescriptreact");
      t.eq(r["c.js"], "from vtsls lang=javascript");
      t.eq(r["d.jsx"], "from vtsls lang=javascriptreact");
      t.eq(r.vtslsClients, 1);
      t.eq(r.monacoDuring, false);
      t.eq(r.jsCompletion, false);
      t.eq(r.monacoAfter, false, "while vtsls is installed Monaco's heavy TypeScript service stays off, even between files");
      t.eq(r.fallbackBack, true, "with vtsls removed Monaco's own checks come back");
      t.eq(r.afterVueRemoved, true);
      t.eq(r.afterVtslsRemoved, false);
      t.eq(r.starts, 1);
      const settings = readLog(log).find(([n, k]) => n === "vtsls" && k === "settings")?.[2];
      t.eq(settings?.vtsls?.autoUseWorkspaceTsdk, true);
    },
  },
  {
    name: "Vue add-on runs the Vue server with vtsls beside it and bridges their TypeScript requests",
    needs: ["tar", "npm"],
    async run(t) {
      const log = path.join(t.downloads, "vue-log.jsonl");
      fs.rmSync(log, { force: true });
      npmPack(t, "vue-language-server.tgz", { name: "@vue/language-server", version: "3.9.9", bin: { "vue-language-server": "cli.js" } }, { "cli.js": `process.env.FAKE_NAME = "vue"; process.env.FAKE_LOG = ${JSON.stringify(log)};\n` + FAKE });
      npmPack(t, "vtsls-language-server.tgz", { name: "@vtsls/language-server", version: "0.9.9", bin: { vtsls: "cli.js" } }, { "cli.js": `process.env.FAKE_NAME = "vtsls"; process.env.FAKE_LOG = ${JSON.stringify(log)};\n` + FAKE });
      npmPack(t, "typescript.tgz", { name: "typescript", version: "5.9.9" }, { "lib/typescript.js": "" });
      const dir = t.dir("vue", { "package.json": "{}", "App.vue": "<template><h1>{{ a }}</h1></template>\n<script setup lang=\"ts\">const a = 1</script>\n" });
      const r = await t.page(flow, { dir, file: "App.vue", id: "vue-language-server", also: ["vtsls"], wants: ['vue got {"ok":"_vue:projectInfo"}', "from vtsls lang=vue"] }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.lang, "vue");
      t.eq(r.markers, ["from vtsls lang=vue", 'vue got {"ok":"_vue:projectInfo"}']);
      const entries = readLog(log);
      const init = entries.find(([n, k]) => n === "vue" && k === "init")?.[2];
      t.ok(/[\\/]tools[\\/]npm[\\/]node_modules[\\/]typescript[\\/]lib$/.test(init?.typescript?.tsdk || ""), JSON.stringify(init));
      const settings = entries.find(([n, k]) => n === "vtsls" && k === "settings")?.[2];
      const plugin = settings?.vtsls?.tsserver?.globalPlugins?.[0];
      t.eq(plugin?.name, "@vue/typescript-plugin");
      t.ok(/[\\/]node_modules[\\/]@vue[\\/]language-server$/.test(plugin?.location || ""), JSON.stringify(plugin));
      t.eq(plugin?.languages, ["vue"]);
    },
  },
  {
    name: "Java add-on fetches a Java 21 runtime when needed and starts jdtls with a workspace per project",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("jdtls")) t.skip("jdtls is already on this computer");
      const log = path.join(t.downloads, "java-log.jsonl");
      fs.rmSync(log, { force: true });
      fs.writeFileSync(path.join(t.downloads, "fake-lsp.js"), FAKE);
      tarOf(t, "jre-test.tar.gz", "jre-stage", {
        "jdk-21-jre/release": "JAVA_VERSION=\"21.0.9\"\n",
        "jdk-21-jre/bin/java": `#!/bin/sh\nif [ "$1" = "-version" ]; then echo 'openjdk version "21.0.9" 2026-10-21' >&2; exit 0; fi\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(t.downloads, "fake-lsp.js"))} jdtls ${JSON.stringify(log)} "$@"\n`,
      }, ["jdk-21-jre/bin/java"]);
      tarOf(t, "jdtls-test.tar.gz", "jdtls-stage", { "plugins/org.eclipse.equinox.launcher_1.7.0.jar": "jar", "config_linux/config.ini": "", "config_linux_arm/config.ini": "" });
      const dir = t.dir("java", { "pom.xml": "<project/>", "src/Main.java": "class Main {}\n" });
      const r = await t.page(flow, { dir, file: "src/Main.java", id: "jdtls", wants: ["from jdtls lang=java"] }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const argv = readLog(log).find(([, k]) => k === "argv")?.[2] || [];
      const after = (flag) => argv[argv.indexOf(flag) + 1] || "";
      t.ok(/[\\/]tools[\\/]jdtls[\\/]plugins[\\/]org\.eclipse\.equinox\.launcher_1\.7\.0\.jar$/.test(after("-jar")), JSON.stringify(argv));
      t.ok(/[\\/]tools[\\/]workspaces[\\/][\w-]*java-[0-9a-f]{16}[\\/]data$/.test(after("-data")), after("-data"));
      t.ok(/[\\/]tools[\\/]workspaces[\\/][\w-]*java-[0-9a-f]{16}[\\/]config$/.test(after("-configuration")), after("-configuration"));
      t.ok(argv.some((a) => /^-Dosgi\.sharedConfiguration\.area=.*[\\/]tools[\\/]jdtls[\\/]config_linux(_arm)?$/.test(a)), JSON.stringify(argv));
    },
  },
  {
    name: "Kotlin add-on starts JetBrains' server over stdio and Ruby asks for Ruby when it is missing",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("kotlin-lsp")) t.skip("kotlin-lsp is already on this computer");
      const log = path.join(t.downloads, "kotlin-log.jsonl");
      fs.rmSync(log, { force: true });
      fs.writeFileSync(path.join(t.downloads, "fake-lsp.js"), FAKE);
      tarOf(t, "kotlin-test.tar.gz", "kotlin-stage", {
        "kotlin-server-1/bin/intellij-server": `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(t.downloads, "fake-lsp.js"))} kotlin ${JSON.stringify(log)} "$@"\n`,
        "kotlin-server-1/lib/app.jar": "jar",
      }, ["kotlin-server-1/bin/intellij-server"]);
      const dir = t.dir("kt", { "settings.gradle.kts": "", "Main.kt": "fun main() {}\n" });
      const r = await t.page(flow, { dir, file: "Main.kt", id: "kotlin-lsp", wants: ["from kotlin lang=kotlin"] }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const argv = readLog(log).find(([, k]) => k === "argv")?.[2] || [];
      t.eq(argv.slice(2), ["--stdio"]);
      if (!t.has("ruby")) {
        const ruby = await t.page(async () => {
          app.addons.show("tool-ruby-lsp");
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-ruby-lsp"]');
          await __t.until(() => /Needs Ruby/.test(card()?.querySelector(".ai-card-status")?.textContent || ""), 10000);
          return card().querySelector(".ai-card-status").textContent;
        }, null, 20000);
        t.eq(ruby, "Needs Ruby");
      }
    },
  },
];
