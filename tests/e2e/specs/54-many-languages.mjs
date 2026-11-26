import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

const FILES = {
  "app.mojo": ["mojo", "fn main():\n    var x: Int = 1\n", /keyword/],
  "main.ml": ["ocaml", "let x = 1 (* note *)\n", /keyword/],
  "app.erl": ["erlang", "-module(app).\nf(X) -> case X of _ -> ok end.\n", /keyword/],
  "Main.elm": ["elm", "module Main exposing (main)\n", /keyword/],
  "app.nim": ["nim", "proc hi() = echo 1\n", /keyword/],
  "main.odin": ["odin", "package main\nmain :: proc() {}\n", /keyword/],
  "calc.f90": ["fortran", "program calc\n  integer :: x\nend program\n", /keyword/],
  "shader.frag": ["glsl", "uniform vec4 c;\nvoid main() {}\n", /keyword/],
  "shader.hlsl": ["hlsl", "cbuffer C : register(b0) { float4 c; };\n", /keyword/],
  "chip.vhd": ["vhdl", "entity chip is end entity;\n", /keyword/],
  "app.d": ["d", "import std.stdio;\nvoid main() {}\n", /keyword/],
  "app.cr": ["crystal", "def hi\n  puts 1\nend\n", /keyword/],
  "main.adb": ["ada", "procedure Main is begin null; end Main;\n", /keyword/],
  "boot.asm": ["asm", "_start:\n  mov rax, 60\n  syscall\n", /keyword/],
  "start.s": ["asm", "main:\n  ret\n", /keyword/],
  "schema.prisma": ["prisma", "model User {\n  id Int @id\n}\n", /keyword/],
  "plugin.vim": ["vim", "function! Hi()\nendfunction\n", /keyword/],
  "defs.bzl": ["starlark", "def rule():\n    return None\n", /keyword/],
  "build.groovy": ["groovy", "def x = 1\n", /keyword/],
  "CMakeLists.txt": ["cmake", "project(app)\nadd_executable(app main.c)\n", /keyword/],
  "Makefile": ["makefile", "all: app\n\nifeq ($(X),1)\nendif\n", /keyword|type/],
  "justfile": ["just", "build:\n    echo hi\n", /type/],
  "BUILD.bazel": ["starlark", "cc_library(name = \"x\")\n", /type/],
  "page.astro": ["astro", "<div class=\"x\"></div>\n", /tag|attribute/],
  "tool.pl": ["perl", "sub hi { return 1; }\n", /keyword/],
  "stats.r": ["r", "x <- function(a) a\n", /keyword/],
  "calc.jl": ["julia", "function f(x)\n  x\nend\n", /keyword/],
  "Token.sol": ["sol", "contract Token {}\n", /keyword/],
  "top.sv": ["systemverilog", "module top; endmodule\n", /keyword/],
  "top.v": ["verilog", "module top; endmodule\n", /keyword/],
  "shader.wgsl": ["wgsl", "fn main() {}\n", /keyword/],
  "App.m": ["objective-c", "@interface App\n@end\n", /keyword/],
  "pom.xml": ["xml", "<project></project>\n", /tag/],
  "run.ps1": ["powershell", "function Hi { }\n", /keyword/],
  "main.rkt": ["scheme", "(define x 1)\n", /keyword/],
  "kernel.cu": ["cpp", "int main() { return 0; }\n", /keyword/],
  "View.mm": ["objective-c", "@interface V\n@end\n", /keyword/],
};

const SERVERS = [
  ["index.html", "vscode-html-language-server", "html"],
  ["style.css", "vscode-css-language-server", "css"],
  ["style.scss", "vscode-css-language-server", "scss"],
  ["data.json", "vscode-json-language-server", "json"],
  ["tsconfig.json", "vscode-json-language-server", "jsonc"],
  ["page.astro", "astro-ls", "astro"],
  ["schema.prisma", "prisma-language-server", "prisma"],
  ["Main.elm", "elm-language-server", "elm"],
  ["plugin.vim", "vim-language-server", "vim"],
  ["Token.sol", "nomicfoundation-solidity-language-server", "solidity"],
  ["top.sv", "verible-verilog-ls", "systemverilog"],
  ["top.v", "verible-verilog-ls", "systemverilog"],
  ["chip.vhd", "vhdl_ls", "vhdl"],
  ["shader.frag", "glsl_analyzer", "glsl"],
  ["shader.wgsl", "wgsl-analyzer", "wgsl"],
  ["CMakeLists.txt", "neocmakelsp", "cmake"],
  ["app.cr", "crystalline", "crystal"],
  ["main.odin", "ols", "odin"],
  ["app.nim", "nimlangserver", "nim"],
  ["boot.asm", "asm-lsp", "asm"],
  ["justfile", "just-lsp", "just"],
  ["BUILD.bazel", "starpls", "starlark"],
  ["tool.pl", "perlnavigator", "perl"],
  ["pom.xml", "lemminx", "xml"],
  ["app.mojo", "mojo-lsp-server", "mojo"],
  ["main.ml", "ocamllsp", "ocaml"],
  ["app.erl", "elp", "erlang"],
  ["stats.r", "R", "r"],
  ["calc.jl", "julia", "julia"],
  ["app.d", "serve-d", "d"],
  ["main.adb", "ada_language_server", "ada"],
  ["calc.f90", "fortls", "fortran"],
  ["main.rkt", "racket", "racket"],
  ["hello.c", "clangd", "c"],
  ["hello.cpp", "clangd", "cpp"],
  ["App.m", "clangd", "objective-c"],
  ["View.mm", "clangd", "objective-cpp"],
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

export default [
  {
    name: "thirty-seven more file types open in their language, including CMakeLists.txt, Makefile, justfile and BUILD.bazel, and get colouring",
    async run(t) {
      const dir = t.dir("many-colour", Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])));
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
    name: "each of the new languages reaches its language server with the right language id, and Monaco's JSON checks step aside",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("many-bin", { "fake-lsp.js": FAKE });
      for (const cmd of new Set(SERVERS.map(([, c]) => c))) {
        t.write(path.join(bin, cmd), `#!/bin/sh\nFAKE_NAME=${cmd} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
        fs.chmodSync(path.join(bin, cmd), 0o755);
      }
      const files = { ...Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])), "index.html": "<p>hi</p>\n", "style.css": "a { color: red; }\n", "style.scss": "$c: red;\n", "data.json": "{}\n", "tsconfig.json": "{ /* c */ }\n", "hello.c": "int main(void) { return 0; }\n", "hello.cpp": "int main() { return 0; }\n" };
      const dir = t.dir("many-lsp", files);
      const r = await withPath(t, bin, () => t.page(async ({ dir, servers }) => {
        const out = {};
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          for (const [file, cmd, lang] of servers) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            const want = "from " + cmd + " lang=" + lang;
            await __t.until(() => monaco.editor.getModelMarkers({ resource: uri }).some((m) => m.message === want), 15000).catch(() => {});
            out[file] = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
            if (file === "data.json") out.jsonQuiet = monaco.languages.json.jsonDefaults.modeConfiguration.diagnostics === false;
          }
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir, servers: SERVERS }, 300000));
      t.eq(r.error, undefined, JSON.stringify(r).slice(0, 400));
      const bad = SERVERS.filter(([file, cmd, lang]) => r[file] !== "from " + cmd + " lang=" + lang).map(([file, cmd, lang]) => file + ": " + r[file] + " (want " + cmd + " " + lang + ")");
      t.eq(bad, []);
      t.eq(r.jsonQuiet, true);
    },
  },
  {
    name: "eighteen new language server add-ons install from GitHub or npm, and Nim asks for Nim first",
    needs: ["python3", "tar", "npm", "gzip"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const stage = t.dir("many-stage", {});
      const script = (name) => { const p = path.join(stage, name); t.write(p, "#!/bin/sh\necho " + path.basename(name) + "\n"); fs.chmodSync(p, 0o755); return p; };
      const tgz = (file, entries) => { const out = path.join(t.downloads, file); fs.rmSync(out, { force: true }); t.sh("tar", ["-czf", out, "-C", stage, ...entries]); };
      const zip = (file, entries) => { const out = path.join(t.downloads, file); fs.rmSync(out, { force: true }); t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor e in sys.argv[3:]:\n    p = os.path.join(sys.argv[2], e)\n    z.writestr(zipfile.ZipInfo.from_file(p, e), open(p, 'rb').read())\nz.close()", out, stage, ...entries]); };
      script("verible-v9/bin/verible-verilog-ls"); tgz("verible-test.tar.gz", ["verible-v9"]);
      script("vhdl_ls-x/bin/vhdl_ls"); zip("vhdl_ls-test.zip", ["vhdl_ls-x/bin/vhdl_ls"]);
      script("bin/glsl_analyzer"); zip("glsl_analyzer-test.zip", ["bin/glsl_analyzer"]);
      const wg = script("wgsl-analyzer"); fs.rmSync(path.join(t.downloads, "wgsl-analyzer-test.gz"), { force: true }); t.sh("sh", ["-c", "gzip -c " + JSON.stringify(wg) + " > " + JSON.stringify(path.join(t.downloads, "wgsl-analyzer-test.gz"))]);
      script("neocmakelsp"); tgz("neocmakelsp-test.tar.gz", ["neocmakelsp"]);
      const cr = script("crystalline"); fs.rmSync(path.join(t.downloads, "crystalline-test.gz"), { force: true }); t.sh("sh", ["-c", "gzip -c " + JSON.stringify(cr) + " > " + JSON.stringify(path.join(t.downloads, "crystalline-test.gz"))]);
      script("ols-x86_64-unknown-linux-gnu"); zip("ols-test.zip", ["ols-x86_64-unknown-linux-gnu"]);
      script("nimlangserver"); tgz("nimlangserver-test.tar.gz", ["nimlangserver"]);
      script("asm-lsp"); tgz("asm-lsp-test.tar.gz", ["asm-lsp"]);
      script("just-lsp"); tgz("just-lsp-test.tar.gz", ["just-lsp"]);
      script("starpls"); tgz("starpls-test.tar.gz", ["starpls"]);
      script("perlnavigator-linux-x86_64/perlnavigator"); zip("perlnavigator-test.zip", ["perlnavigator-linux-x86_64/perlnavigator"]);
      script("lemminx-linux-x86_64"); zip("lemminx-test.zip", ["lemminx-linux-x86_64"]);
      const npm = (file, name, bins) => {
        const pkg = t.dir("pack-" + file.replace(/\W/g, ""), { "package/package.json": JSON.stringify({ name, version: "9.9.9", bin: bins }), ...Object.fromEntries(Object.values(bins).map((b) => ["package/" + b, "#!/usr/bin/env node\nconsole.log(1);\n"])) });
        const out = path.join(t.downloads, file);
        fs.rmSync(out, { force: true });
        t.sh("tar", ["-czf", out, "-C", pkg, "package"]);
      };
      npm("vscode-langservers-extracted.tgz", "vscode-langservers-extracted", { "vscode-html-language-server": "bin/html", "vscode-css-language-server": "bin/css", "vscode-json-language-server": "bin/json" });
      npm("astrojs-language-server.tgz", "@astrojs/language-server", { "astro-ls": "bin/astro-ls" });
      npm("typescript.tgz", "typescript", { tsc: "bin/tsc" });
      npm("prisma-language-server.tgz", "@prisma/language-server", { "prisma-language-server": "bin/p" });
      npm("elm-tooling-elm-language-server.tgz", "@elm-tooling/elm-language-server", { "elm-language-server": "bin/e" });
      npm("vim-language-server.tgz", "vim-language-server", { "vim-language-server": "bin/v" });
      npm("nomicfoundation-solidity-language-server.tgz", "@nomicfoundation/solidity-language-server", { "nomicfoundation-solidity-language-server": "bin/s" });
      const ids = ["vscode-langservers-extracted", "astro-ls", "prisma-language-server", "elm-language-server", "vim-language-server", "solidity-language-server", "verible", "vhdl_ls", "glsl_analyzer", "wgsl-analyzer", "neocmakelsp", "ols", "asm-lsp", "just-lsp", "starpls", "perlnavigator", "lemminx"];
      const cmds = ["vscode-html-language-server", "vscode-css-language-server", "vscode-json-language-server", "astro-ls", "prisma-language-server", "elm-language-server", "vim-language-server", "nomicfoundation-solidity-language-server", "verible-verilog-ls", "vhdl_ls", "glsl_analyzer", "wgsl-analyzer", "neocmakelsp", "ols", "asm-lsp", "just-lsp", "starpls", "perlnavigator", "lemminx"];
      const r = await t.page(async ({ ids, cmds, nim }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = { failed: [] };
        try {
          for (const id of ids) {
            await invoke("tool_remove", { id }).catch(() => {});
            try { await invoke("tool_install", { id, channel: new window.__TAURI__.core.Channel() }); } catch (e) { out.failed.push(id + ": " + String(e?.message || e)); }
          }
          const st = await invoke("tools_status");
          out.missing = cmds.filter((c) => !st.launch?.[c]);
          if (!nim) {
            try { await invoke("tool_install", { id: "nimlangserver", channel: new window.__TAURI__.core.Channel() }); out.nim = "installed"; } catch (e) { out.nim = String(e?.message || e); }
          }
          await invoke("tool_remove", { id: "crystalline" }).catch(() => {});
          try { await invoke("tool_install", { id: "crystalline", channel: new window.__TAURI__.core.Channel() }); out.crystal = !!(await invoke("tools_status")).launch?.crystalline; } catch (e) { out.crystal = String(e?.message || e); }
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of [...ids, "nimlangserver", "crystalline"]) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, { ids, cmds, nim: !!t.has("nim") }, 240000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.failed, []);
      t.eq(r.missing, []);
      if (!t.has("nim")) t.ok(/needs nim/.test(r.nim), r.nim);
      if (t.has("crystal")) t.eq(r.crystal, true);
      else t.ok(/needs crystal/.test(r.crystal), String(r.crystal));
    },
  },
];
