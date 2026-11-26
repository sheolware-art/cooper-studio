import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { FAKE } from "./33-more-servers.mjs";

const FILES = {
  "app/main.v": ["v", "module main\n\nfn main() {\n\tprintln('hi')\n}\n", /keyword/],
  "rtl/top.v": ["verilog", "module top(input clk);\n  reg q;\nendmodule\n", /keyword/],
  "main.bicep": ["bicep", "param name string\nresource sa 'Microsoft.Storage/storageAccounts@2023-01-01' = {\n  name: name\n}\n", /keyword/],
  "docs/page.mdx": ["mdx", "# Title\n\n<Hen size={2} />\n", /keyword|tag|type/],
  "Main.lean": ["lean4", "def hi : Nat := 1\ntheorem t : hi = 1 := rfl -- ok\n", /keyword/],
  "src/Main.purs": ["purescript", "module Main where\nimport Prelude\n", /keyword/],
  "src/App.res": ["rescript", "let hi = () => \"hi\"\n", /keyword/],
  "init.luau": ["luau", "local x: number = 1\nexport type Hen = { name: string }\n", /keyword/],
  "meson.build": ["meson", "project('app', 'c')\nif true\nendif\n", /keyword|type/],
  "Main.qml": ["qml", "import QtQuick\nRectangle { width: 10 }\n", /keyword/],
  "player.gd": ["gdscript", "extends Node\nfunc _ready() -> void:\n\tpass\n", /keyword/],
  "mod.wat": ["wat", "(module (func $add (param i32) (result i32) local.get 0))\n", /keyword/],
};

const SERVERS = [
  ["main.bicep", "bicep-langserver", "bicep"],
  ["app/main.v", "v-analyzer", "v"],
  ["Main.lean", "lake", "lean4"],
  ["src/Main.purs", "purescript-language-server", "purescript"],
  ["src/App.res", "rescript-language-server", "rescript"],
  ["init.luau", "luau-lsp", "luau"],
  ["meson.build", "mesonlsp", "meson"],
  ["Main.qml", "qmlls", "qml"],
  ["docs/page.mdx", "mdx-language-server", "mdx"],
  ["mod.wat", "wat_server", "wat"],
  ["rtl/top.v", "verible-verilog-ls", "systemverilog"],
];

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

const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer().once("error", () => resolve(false)).once("listening", () => s.close(() => resolve(true)));
  s.listen(port, "127.0.0.1");
});

export default [
  {
    name: "V, Bicep, MDX, Lean 4, PureScript, ReScript, Luau, Meson, QML, GDScript and WebAssembly text get their language and colouring, and .v files tell V from Verilog",
    async run(t) {
      const dir = t.dir("round3-colour", Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])));
      const r = await t.page(async ({ dir, files }) => {
        await __t.openFolder(dir);
        const out = {};
        for (const [file, [, text, want]] of Object.entries(files)) {
          await app.openFile(dir + "/" + file);
          const id = editor.getModel().getLanguageId();
          const re = new RegExp(want);
          await __t.until(() => monaco.editor.tokenize(text, id).flat().some((tk) => re.test(tk.type)), 4000).catch(() => {});
          out[file] = id + ":" + monaco.editor.tokenize(text, id).flat().some((tk) => re.test(tk.type));
        }
        await __t.closeAll();
        return out;
      }, { dir, files: Object.fromEntries(Object.entries(FILES).map(([f, [l, x, re]]) => [f, [l, x, re.source]])) }, 90000);
      const bad = Object.entries(FILES).filter(([f, [lang]]) => r[f] !== lang + ":true").map(([f, [lang]]) => f + " → " + r[f] + " (want " + lang + ")");
      t.eq(bad, []);
    },
  },
  {
    name: "each new language reaches its own server with the right language id, .bicepparam is sent as bicep-params, and GDScript talks to the Godot editor over port 6005",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      if (!(await portFree(6005))) t.skip("port 6005 is in use (a Godot editor may be open)");
      const bin = t.dir("round3-bin", { "fake-lsp.js": FAKE });
      for (const cmd of new Set(SERVERS.map(([, c]) => c))) {
        t.write(path.join(bin, cmd), `#!/bin/sh\nFAKE_NAME=${cmd} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
        fs.chmodSync(path.join(bin, cmd), 0o755);
      }
      const files = { ...Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])), "main.bicepparam": "using 'main.bicep'\nparam name = 'x'\n", "game/project.godot": "config_version=5\n", "game/hen.gd": "extends Node\n", "idle/project.godot": "config_version=5\n", "idle/egg.gd": "extends Node\n" };
      const dir = t.dir("round3-lsp", files);
      const procs = [];
      let godot = null;
      const r = await withPath(t, bin, async () => {
        const first = await t.page(async ({ dir }) => {
          const out = {};
          try {
            await app.lsp.refresh();
            await __t.openFolder(dir);
            await app.openFile(dir + "/idle/egg.gd");
            await __t.until(() => [...document.querySelectorAll(".toast")].some((x) => /Godot editor/.test(x.textContent)), 20000);
            out.hint = [...document.querySelectorAll(".toast")].map((x) => x.textContent).find((x) => /Godot editor/.test(x));
            out.failedKept = app.lsp.clients().some((c) => c.name === "godot-editor");
          } catch (e) {
            out.error = String(e?.message || e);
          }
          return out;
        }, { dir }, 60000);
        godot = net.createServer((sock) => {
          const p = spawn(process.execPath, [path.join(bin, "fake-lsp.js")], { env: { ...process.env, FAKE_NAME: "godot" }, stdio: ["pipe", "pipe", "ignore"] });
          procs.push(p);
          sock.pipe(p.stdin);
          p.stdout.pipe(sock);
          sock.on("error", () => {});
          sock.on("close", () => p.kill());
        });
        await new Promise((resolve) => godot.listen(6005, "127.0.0.1", resolve));
        const second = await t.page(async ({ dir, servers }) => {
          const out = {};
          const marks = (uri) => monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.owner + ">" + m.message).sort().join("|");
          try {
            const cases = [...servers.map(([f, c, l]) => [f, "lsp>from " + c + " lang=" + l]), ["main.bicepparam", "lsp>from bicep-langserver lang=bicep-params"], ["game/hen.gd", "lsp>from godot lang=gdscript"]];
            for (const [file, want] of cases) {
              await app.openFile(dir + "/" + file);
              const uri = editor.getModel().uri;
              await __t.until(() => marks(uri).includes(want), 15000).catch(() => {});
              out[file] = marks(uri);
            }
          } catch (e) {
            out.error = String(e?.message || e);
          } finally {
            for (const c of app.lsp.clients()) c.stop();
            await __t.sleep(300);
            await __t.closeAll();
          }
          return out;
        }, { dir, servers: SERVERS }, 240000);
        return { ...first, ...second, error: first.error || second.error };
      }).finally(() => {
        godot?.close();
        for (const p of procs) p.kill();
      });
      t.eq(r.error, undefined, JSON.stringify(r).slice(0, 400));
      t.ok(/port 6005/.test(r.hint || ""), String(r.hint));
      t.eq(r.failedKept, false);
      const bad = SERVERS.filter(([file, cmd, lang]) => r[file] !== "lsp>from " + cmd + " lang=" + lang).map(([file]) => file + ": " + r[file]);
      t.eq(bad, []);
      t.eq(r["main.bicepparam"], "lsp>from bicep-langserver lang=bicep-params");
      t.eq(r["game/hen.gd"], "lsp>from godot lang=gdscript");
    },
  },
  {
    name: "thirteen new add-ons install from GitHub or npm; Bicep asks for .NET and the Erlang server for Erlang/OTP first",
    needs: ["tar", "python3", "xz", "npm"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const stage = t.dir("round3-stage", {});
      const script = (name) => { const p = path.join(stage, name); t.write(p, "#!/bin/sh\necho " + path.basename(name) + "\n"); fs.chmodSync(p, 0o755); return p; };
      const tar = (file, flag, entries) => { const out = path.join(t.downloads, file); fs.rmSync(out, { force: true }); t.sh("tar", [flag, "-f", out, "-C", stage, ...entries]); };
      const zip = (file, entries) => { const out = path.join(t.downloads, file); fs.rmSync(out, { force: true }); t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor e in sys.argv[3:]:\n    p = os.path.join(sys.argv[2], e)\n    z.writestr(zipfile.ZipInfo.from_file(p, e), open(p, 'rb').read())\nz.close()", out, stage, ...entries]); };
      script("v-analyzer"); zip("v-analyzer-test.zip", ["v-analyzer"]);
      script("luau-lsp"); zip("luau-lsp-test.zip", ["luau-lsp"]);
      script("mesonlsp"); zip("mesonlsp-test.zip", ["mesonlsp"]);
      script("wat_server"); zip("wat_server-test.zip", ["wat_server"]);
      script("serve-d"); tar("serve-d-test.tar.xz", "-cJ", ["serve-d"]);
      script("integration/vscode/ada/x64/linux/ada_language_server"); tar("als-test.tar.gz", "-cz", ["integration"]);
      script("cue"); tar("cue-test.tar.gz", "-cz", ["cue"]);
      script("nu-9.9.9-x86_64-unknown-linux-gnu/nu"); tar("nu-test.tar.gz", "-cz", ["nu-9.9.9-x86_64-unknown-linux-gnu"]);
      t.write(path.join(stage, "Bicep.LangServer.dll"), "MZ"); zip("bicep-langserver-test.zip", ["Bicep.LangServer.dll"]);
      script("elp"); tar("elp-test.tar.gz", "-cz", ["elp"]);
      const npm = (file, name, bins) => {
        const pkg = t.dir("pack-" + file.replace(/\W/g, ""), { "package/package.json": JSON.stringify({ name, version: "9.9.9", bin: bins }), ...Object.fromEntries(Object.values(bins).map((b) => ["package/" + b, "#!/usr/bin/env node\nconsole.log(1);\n"])) });
        const out = path.join(t.downloads, file);
        fs.rmSync(out, { force: true });
        t.sh("tar", ["-czf", out, "-C", pkg, "package"]);
      };
      npm("purescript-language-server.tgz", "purescript-language-server", { "purescript-language-server": "server.js" });
      npm("rescript-language-server.tgz", "@rescript/language-server", { "rescript-language-server": "out/cli.js" });
      npm("mdx-js-language-server.tgz", "@mdx-js/language-server", { "mdx-language-server": "lib/index.js" });
      npm("typescript.tgz", "typescript", { tsc: "bin/tsc" });
      const ids = ["v-analyzer", "luau-lsp", "mesonlsp", "wat_server", "serve-d", "ada_language_server", "cue", "nu", "purescript-language-server", "rescript-language-server", "mdx-language-server"];
      const gated = { "bicep-langserver": t.has("dotnet") ? "" : "dotnet", elp: t.has("erl") ? "" : "erl" };
      const r = await t.page(async ({ ids, gated }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = { failed: [], gated: {} };
        try {
          for (const id of [...ids, ...Object.keys(gated)]) {
            await invoke("tool_remove", { id }).catch(() => {});
            try { await invoke("tool_install", { id, channel: new window.__TAURI__.core.Channel() }); out.gated[id] = "installed"; } catch (e) { (id in gated ? (out.gated[id] = String(e?.message || e)) : out.failed.push(id + ": " + String(e?.message || e))); }
          }
          const st = await invoke("tools_status");
          out.missing = ids.filter((c) => !st.launch?.[c]);
          out.bicep = st.launch?.["bicep-langserver"] || null;
          for (const id of Object.keys(gated)) {
            app.addons.show("tool-" + id);
            const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"] .ai-card-status');
            await __t.until(() => card()?.textContent && !/Checking/.test(card().textContent), 10000).catch(() => {});
            out["card-" + id] = card()?.textContent || "";
          }
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of [...ids, ...Object.keys(gated)]) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, { ids, gated }, 240000);
      t.eq(r.error, undefined, JSON.stringify(r).slice(0, 400));
      t.eq(r.failed, []);
      t.eq(r.missing, []);
      if (gated["bicep-langserver"]) {
        t.ok(/needs dotnet/.test(r.gated["bicep-langserver"]), r.gated["bicep-langserver"]);
        t.eq(r["card-bicep-langserver"], "Needs .NET");
      } else {
        t.ok(/dotnet/.test(r.bicep?.command || "") && /Bicep\.LangServer\.dll$/.test(r.bicep?.args?.[0] || ""), JSON.stringify(r.bicep));
      }
      if (gated.elp) {
        t.ok(/needs erl/.test(r.gated.elp), r.gated.elp);
        t.eq(r["card-elp"], "Needs Erlang");
      }
    },
  },
  {
    name: "V scripts and Lean files run with v run and lean --run, and a Verilog .v file is not handed to V",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("round3-run-bin", {});
      t.write(path.join(bin, "v"), "#!/bin/sh\necho cooper-v-$1\n");
      t.write(path.join(bin, "lean"), "#!/bin/sh\necho cooper-lean-$1\n");
      for (const f of ["v", "lean"]) fs.chmodSync(path.join(bin, f), 0o755);
      const dir = t.dir("round3-run", { "app/main.v": FILES["app/main.v"][1], "Main.lean": "def main : IO Unit := IO.println \"hi\"\n", "rtl/top.v": FILES["rtl/top.v"][1] });
      const r = await withPath(t, bin, () => t.page(async ({ dir }) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          const early = monaco.editor.createModel("module main\nfn main() {}\n", "plaintext", monaco.Uri.file(dir + "/app/early.v"));
          app.lsp.fixLanguages();
          out.early = early.getLanguageId();
          early.dispose();
          for (const [file, word] of [["app/main.v", "cooper-v-run"], ["Main.lean", "cooper-lean---run"]]) {
            await app.openFile(dir + "/" + file);
            const s = await app.runCode();
            await __t.until(() => s && !s.running, 20000);
            await __t.sleep(200);
            const cards = s.pane.querySelectorAll(".term-card");
            out[file] = (cards[cards.length - 1]?.textContent || "").includes(word);
          }
          await app.openFile(dir + "/rtl/top.v");
          out.verilog = editor.getModel().getLanguageId();
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir }, 90000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r["app/main.v"], true);
      t.eq(r["Main.lean"], true);
      t.eq(r.verilog, "verilog");
      t.eq(r.early, "v");
    },
  },
];
