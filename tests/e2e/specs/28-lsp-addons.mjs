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

function packGithub(t) {
  const stage = t.dir("lsp-stage", { "fake-lsp.js": FAKE });
  const script = path.join(stage, "rust-analyzer");
  t.write(script, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(stage, "fake-lsp.js"))} rust-analyzer-addon "$@"\n`);
  const out = path.join(t.downloads, "rust-analyzer-test.gz");
  fs.rmSync(out, { force: true });
  t.sh("sh", ["-c", `gzip -c ${JSON.stringify(script)} > ${JSON.stringify(out)}`]);
}

function packLua(t) {
  const stage = t.dir("lua-stage", { "fake-lsp.js": FAKE });
  const script = path.join(stage, "pkg", "bin", "lua-language-server");
  t.write(script, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(stage, "fake-lsp.js"))} lua-addon "$@"\n`);
  t.write(path.join(stage, "pkg", "main.lua"), "");
  fs.chmodSync(script, 0o755);
  const out = path.join(t.downloads, "lua-test.tar.gz");
  fs.rmSync(out, { force: true });
  t.sh("tar", ["-czf", out, "-C", path.join(stage, "pkg"), "bin", "main.lua"]);
}

function packNpm(t) {
  const stage = t.dir("npm-stage", {
    "package/package.json": JSON.stringify({ name: "bash-language-server", version: "9.9.9", bin: { "bash-language-server": "cli.js" } }),
    "package/cli.js": FAKE.replace('process.argv[2] || "fake"', '"bash-addon"'),
  });
  const out = path.join(t.downloads, "bash-language-server.tgz");
  fs.rmSync(out, { force: true });
  t.sh("tar", ["-czf", out, "-C", stage, "package"]);
}

const flow = async ({ dir, file, id, label }) => {
  const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"]');
  const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
  const btn = (l) => [...(card()?.querySelectorAll("button") || [])].find((b) => b.textContent === l);
  const confirm = ui.confirm;
  ui.confirm = async () => true;
  const out = {};
  try {
    await window.__TAURI__.core.invoke("tool_remove", { id }).catch(() => {});
    await __t.openFolder(dir);
    await app.openFile(dir + "/" + file);
    await app.lsp.refresh();
    await __t.until(() => /no language server/.test(document.getElementById("status-lsp").textContent), 10000);
    app.addons.show("tool-" + id);
    await __t.until(() => /Not installed/.test(status()), 10000);
    out.before = status();
    out.sections = [...document.querySelectorAll("#panel-addons .ai-section-title")].map((s) => s.textContent);
    out.go = document.querySelector('#panel-addons .ai-card[data-provider="tool-gopls"] .ai-card-status')?.textContent;
    btn("Install").click();
    await __t.until(() => /^Ready/.test(status()), 30000);
    out.ready = status();
    await __t.until(() => app.lsp.clients().some((c) => c.state === "ready" && c.launch), 15000);
    const c = app.lsp.clients().find((x) => x.launch);
    out.launch = { command: c.launch.command, args: c.launch.args };
    await __t.until(() => monaco.editor.getModelMarkers({}).some((m) => m.message === "from " + label), 10000);
    out.marker = true;
    out.statusBar = document.getElementById("status-lsp").textContent;
    btn("Remove").click();
    await __t.until(() => /Not installed/.test(status()), 10000);
    out.after = status();
    out.left = app.lsp.clients().filter((x) => x.launch && x.state !== "stopped" && x.state !== "failed").map((x) => x.state);
  } catch (e) {
    out.error = String(e?.message || e);
    out.status = status();
    out.clients = app.lsp.clients().map((x) => [x.name, x.state, !!x.launch]);
  } finally {
    ui.confirm = confirm;
  }
  return out;
};

export default [
  {
    name: "Language server add-on from a single gzip file installs as a runnable program and is removed",
    needs: ["gzip"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      packGithub(t);
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          await invoke("tool_remove", { id: "rust-analyzer" }).catch(() => {});
          const channel = new window.__TAURI__.core.Channel();
          const phases = [];
          channel.onmessage = (m) => phases.push(JSON.parse(m).phase);
          out.version = await invoke("tool_install", { id: "rust-analyzer", channel });
          out.phases = [...new Set(phases)];
          const st = await invoke("tools_status");
          out.installed = st.servers.find((s) => s.id === "rust-analyzer").installed;
          out.command = st.launch["rust-analyzer"]?.command;
          const r = await invoke("proc_run", { program: out.command, args: [], cwd: "", timeout: 5 }).catch((e) => ({ error: String(e) }));
          out.runs = r && r.error === undefined;
          await invoke("tool_remove", { id: "rust-analyzer" });
          out.after = (await invoke("tools_status")).servers.find((s) => s.id === "rust-analyzer").installed;
        } catch (e) {
          out.error = String(e?.message || e);
        }
        return out;
      }, null, 40000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.version, "test");
      t.eq(r.phases, ["find", "download", "extract", "done"]);
      t.eq(r.installed, true);
      t.ok(/[\\/]tools[\\/]rust-analyzer[\\/]rust-analyzer$/.test(r.command || ""), r.command);
      t.eq(r.runs, true);
      t.eq(r.after, false);
    },
  },
  {
    name: "Language server add-on from a GitHub archive keeps its folder and runs",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("lua-language-server")) t.skip("lua-language-server is already on this computer");
      packLua(t);
      const dir = t.dir("lua", { "init.lua": "print(1)\n" });
      const r = await t.page(flow, { dir, file: "init.lua", id: "lua-language-server", label: "lua-addon" }, 80000);
      t.eq(r.error, undefined, JSON.stringify(r));
      if (!t.has("go")) t.eq(r.go, "Needs Go");
      t.ok(/^Ready · lua-language-server add-on/.test(r.ready), r.ready);
      t.ok(/[\\/]tools[\\/]lua-language-server[\\/]bin[\\/]lua-language-server$/.test(r.launch.command), r.launch.command);
      t.eq(r.marker, true);
      t.ok(/Not installed/.test(r.after), r.after);
      t.eq(r.left, []);
    },
  },
  {
    name: "Language server add-on from npm runs with node in Cooper's own folder",
    needs: ["tar", "npm"],
    async run(t) {
      if (t.has("bash-language-server")) t.skip("bash-language-server is already on this computer");
      packNpm(t);
      const dir = t.dir("sh", { "run.sh": "echo hi\n" });
      const r = await t.page(flow, { dir, file: "run.sh", id: "bash-language-server", label: "bash-addon" }, 80000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/^Ready · bash-language-server 9\.9\.9 add-on/.test(r.ready), r.ready);
      t.ok(/node(\.exe)?$/.test(r.launch.command), r.launch.command);
      t.ok(/[\\/]tools[\\/]npm[\\/]node_modules[\\/]bash-language-server[\\/]cli\.js$/.test(r.launch.args[0]), JSON.stringify(r.launch.args));
      t.eq(r.marker, true);
      t.ok(/Not installed/.test(r.after), r.after);
    },
  },
  {
    name: "Git add-on installs MinGit, keeps system git first and adds its folder to new terminals",
    needs: ["python3"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const stage = t.dir("mingit-stage", { "cmd/git": "#!/bin/sh\necho 'git version 9.9.9.test'\n", "mingw64/bin/git": "x" });
      const out = path.join(t.downloads, "mingit-test.zip");
      fs.rmSync(out, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor d, _, fs in os.walk(sys.argv[2]):\n    for f in fs:\n        p = os.path.join(d, f)\n        z.write(p, os.path.relpath(p, sys.argv[2]))\nz.close()", out, stage]);
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-git"]');
        const out = {};
        try {
          await invoke("tool_remove", { id: "git" }).catch(() => {});
          const channel = new window.__TAURI__.core.Channel();
          await invoke("tool_install", { id: "git", channel });
          const st = await invoke("tools_status");
          const g = st.servers.find((s) => s.id === "git");
          out.group = g.group;
          out.command = st.launch.git?.command;
          out.version = (await invoke("git_run", { cwd: "", args: ["--version"], input: null, timeout: 10 })).stdout.trim();
          app.addons.show("tool-git");
          await __t.until(() => /^Ready/.test(card()?.querySelector(".ai-card-status")?.textContent || ""), 10000);
          out.card = card().querySelector(".ai-card-status").textContent;
          const ses = await app.newTerminal?.();
          out.path = await new Promise((resolve) => {
            const id = setInterval(async () => {
              const text = document.querySelector("#output-content")?.textContent || "";
              const m = /PATHCHECK:(\/\S+?):END/.exec(text);
              if (m) { clearInterval(id); resolve(m[1]); }
            }, 200);
            setTimeout(() => { clearInterval(id); resolve(""); }, 15000);
            setTimeout(() => app.runCommand("echo PATHCHECK:$PATH:END"), 1500);
          });
          await invoke("tool_remove", { id: "git" });
          out.after = (await invoke("tools_status")).launch.git;
        } catch (e) {
          out.error = String(e?.message || e);
        }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.group, "git");
      t.ok(/[\\/]tools[\\/]git[\\/]cmd[\\/]git$/.test(r.command || ""), r.command);
      t.ok(/^git version \d/.test(r.version) && !/9\.9\.9\.test/.test(r.version), r.version);
      t.ok(/^Ready/.test(r.card), r.card);
      t.ok(/[\\/]tools[\\/]git[\\/]cmd(:|$)/.test(r.path), r.path);
      t.eq(r.after, undefined);
    },
  },
];
