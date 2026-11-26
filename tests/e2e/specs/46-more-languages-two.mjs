import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

const FILES = {
  "Main.swift": ["swift", "func main() { let x = 1 }\n", "keyword"],
  "app.ex": ["elixir", "defmodule App do\n  def hi, do: :ok\nend\n", "keyword"],
  "Main.scala": ["scala", "object Main { def main(a: Array[String]) = () }\n", "keyword"],
  "Main.hs": ["haskell", "module Main where\nmain = putStrLn \"hi\" -- greet\n", "keyword"],
  "Program.fsx": ["fsharp", "let x = 1\nprintfn \"%d\" x\n", "keyword"],
  "src/app.gleam": ["gleam", "pub fn main() { \"hi\" }\n", "keyword"],
  "core.clj": ["clojure", "(defn hi [] \"hi\")\n", "keyword"],
};

const SERVER_CMDS = { swift: "sourcekit-lsp", elixir: "elixir-ls", scala: "metals", haskell: "haskell-language-server-wrapper", fsharp: "fsautocomplete", gleam: "gleam", clojure: "clojure-lsp" };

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
    name: "Swift, Elixir, Scala, Haskell, F#, Gleam and Clojure files get their language and colouring",
    async run(t) {
      const dir = t.dir("langs2", Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])));
      const r = await t.page(async ({ dir, files }) => {
        await __t.openFolder(dir);
        const out = {};
        for (const [file, [lang, text]] of Object.entries(files)) {
          await app.openFile(dir + "/" + file);
          const id = editor.getModel().getLanguageId();
          await __t.until(() => monaco.editor.tokenize(text, id).flat().some((tk) => /keyword/.test(tk.type)), 5000);
          out[file] = id + ":" + monaco.editor.tokenize(text, id).flat().some((tk) => /keyword/.test(tk.type));
        }
        out.hsComment = monaco.editor.tokenize("main = 1 -- note", "haskell")[0].some((tk) => /comment/.test(tk.type));
        out.gleamType = monaco.editor.tokenize("pub type Hen { Hen }", "gleam")[0].some((tk) => /type/.test(tk.type));
        await __t.closeAll();
        return out;
      }, { dir, files: FILES }, 40000);
      for (const [file, [lang]] of Object.entries(FILES)) t.eq(r[file], lang + ":true", file);
      t.eq(r.hsComment, true);
      t.eq(r.gleamType, true);
    },
  },
  {
    name: "each of the seven languages talks to its own language server with its language id, and Gleam and Haskell files run",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      for (const cmd of Object.values(SERVER_CMDS)) if (t.has(cmd)) t.skip(cmd + " is already on this computer");
      const bin = t.dir("langs2-bin", { "fake-lsp.js": FAKE });
      for (const [lang, cmd] of Object.entries(SERVER_CMDS)) {
        const run = cmd === "gleam" ? `if [ "$1" = "run" ]; then echo cooper-gleam-42; exit 0; fi\n` : "";
        t.write(path.join(bin, cmd), `#!/bin/sh\n${run}FAKE_NAME=${cmd} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
        fs.chmodSync(path.join(bin, cmd), 0o755);
      }
      t.write(path.join(bin, "runghc"), "#!/bin/sh\necho cooper-haskell-42\n");
      fs.chmodSync(path.join(bin, "runghc"), 0o755);
      const files = { ...Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])), "gleam.toml": "name = \"app\"\n" };
      const dir = t.dir("langs2-lsp", files);
      const r = await withPath(t, bin, () => t.page(async ({ dir, files, cmds }) => {
        const out = {};
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          for (const [file, [lang]] of Object.entries(files)) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            const want = "from " + cmds[lang] + " lang=" + lang;
            await __t.until(() => monaco.editor.getModelMarkers({ resource: uri }).some((m) => m.message === want), 20000);
            out[lang] = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
          }
          for (const [file, word] of [["src/app.gleam", "cooper-gleam-42"], ["Main.hs", "cooper-haskell-42"]]) {
            await app.openFile(dir + "/" + file);
            const s = await app.runCode();
            await __t.until(() => s && !s.running, 20000);
            await __t.sleep(200);
            const cards = s.pane.querySelectorAll(".term-card");
            out[file] = (cards[cards.length - 1]?.textContent || "").includes(word);
          }
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir, files: FILES, cmds: SERVER_CMDS }, 120000));
      t.eq(r.error, undefined, JSON.stringify(r));
      for (const [lang, cmd] of Object.entries(SERVER_CMDS)) t.eq(r[lang], "from " + cmd + " lang=" + lang, lang);
      t.eq(r["src/app.gleam"], true);
      t.eq(r["Main.hs"], true);
    },
  },
  {
    name: "Gleam and clojure-lsp install as add-ons, and ElixirLS asks for Elixir first",
    needs: ["python3", "tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("gleam") || t.has("clojure-lsp")) t.skip("gleam or clojure-lsp is already on this computer");
      const stage = t.dir("langs2-stage", {});
      t.write(path.join(stage, "gleam"), "#!/bin/sh\necho gleam 9.9.9\n");
      fs.chmodSync(path.join(stage, "gleam"), 0o755);
      const gz = path.join(t.downloads, "gleam-test.tar.gz");
      fs.rmSync(gz, { force: true });
      t.sh("tar", ["-czf", gz, "-C", stage, "gleam"]);
      t.write(path.join(stage, "clojure-lsp"), "#!/bin/sh\necho clojure-lsp 9.9.9\n");
      fs.chmodSync(path.join(stage, "clojure-lsp"), 0o755);
      const zip = path.join(t.downloads, "clojure-lsp-test.zip");
      fs.rmSync(zip, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1], 'w')\ni = zipfile.ZipInfo.from_file(sys.argv[2], 'clojure-lsp')\nz.writestr(i, open(sys.argv[2], 'rb').read())\nz.close()", zip, path.join(stage, "clojure-lsp")]);
      const r = await t.page(async ({ elixir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          for (const id of ["gleam", "clojure-lsp"]) {
            await invoke("tool_remove", { id }).catch(() => {});
            out[id] = await app.addons.installServer(id);
          }
          const st = await invoke("tools_status");
          out.launch = ["gleam", "clojure-lsp"].map((c) => !!st.launch?.[c]);
          if (!elixir) {
            app.addons.show("tool-elixir-ls");
            const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-elixir-ls"] .ai-card-status');
            await __t.until(() => card()?.textContent && !/Checking/.test(card().textContent), 10000);
            out.elixir = card().textContent;
            let err = "";
            try { await invoke("tool_install", { id: "elixir-ls", channel: new window.__TAURI__.core.Channel() }); } catch (e) { err = String(e?.message || e); }
            out.elixirErr = err;
          }
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of ["gleam", "clojure-lsp"]) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, { elixir: !!t.has("elixir") }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.launch, [true, true]);
      if (!t.has("elixir")) {
        t.eq(r.elixir, "Needs Elixir");
        t.ok(/needs elixir/.test(r.elixirErr), r.elixirErr);
      }
    },
  },
];
