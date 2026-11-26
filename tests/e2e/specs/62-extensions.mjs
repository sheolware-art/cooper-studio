import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";
import { FAKE_DAP } from "./49-swift-elixir-debug.mjs";

function henExtension(t, label, log) {
  const node = JSON.stringify(process.execPath);
  const files = {
    "cooper-extension.json": JSON.stringify({
      name: "hen-lang", displayName: "Hen Language", version: "1.2.0", publisher: "tester", description: "Everything for .hen files.",
      languages: [
        { id: "hen", aliases: ["Hen"], extensions: [".hen"], grammar: "syntaxes/hen.json", configuration: "language-configuration.json" },
        { id: "egg", extensions: [".egg"], grammar: "syntaxes/egg.monarch.json" },
      ],
      languageServers: [{ languages: ["hen"], command: "${extensionPath}/bin/hen-ls", args: ["--stdio"], roots: ["hen.toml"] }],
      snippets: [{ language: "hen", file: "snippets/hen.json" }],
      themes: [{ id: "barn", label: "Barn Night", file: "themes/barn-color-theme.json" }],
      formatters: [{ languages: ["hen"], command: "${extensionPath}/bin/henfmt", args: ["--file", "${file}"] }],
      debuggers: [{ languages: ["hen"], type: "hen", label: "Hen debugger", command: "${extensionPath}/bin/hen-dap", request: "launch", launch: { program: "${file}", cwd: "${workspaceFolder}" } }],
    }, null, 2),
    "syntaxes/hen.json": JSON.stringify({ line: "#", keywords: ["cluck", "lay"], types: ["Egg"], strings: ['"'], extra: [["@\\w+", "annotation"]] }),
    "syntaxes/egg.monarch.json": JSON.stringify({ tokenizer: { root: [["\\bshell\\b", "keyword"], ["\\d+", "number"]] } }),
    "language-configuration.json": JSON.stringify({ comments: { lineComment: "#" }, brackets: [["(", ")"]], autoClosingPairs: [["(", ")"], { open: "\"", close: "\"" }] }),
    "snippets/hen.json": JSON.stringify({ "Lay an egg": { prefix: "layegg", body: ["lay ${1:Egg}", "$0"], description: "Lays one egg" } }),
    "themes/barn-color-theme.json": JSON.stringify({ name: "Barn Night", type: "dark", colors: { "editor.background": "#101820" }, tokenColors: [{ scope: "keyword", settings: { foreground: "#ff8800" } }] }),
    "fake-lsp.js": FAKE,
    "fake-dap.js": FAKE_DAP,
    "bin/hen-ls": `#!/bin/sh\nFAKE_NAME=hen-ls exec ${node} "$(dirname "$0")/../fake-lsp.js"\n`,
    "bin/henfmt": "#!/bin/sh\ntr 'a-z' 'A-Z'\n",
    "bin/hen-dap": `#!/bin/sh\nFAKE_NAME=hen-dap FAKE_LOG=${JSON.stringify(log)} exec ${node} "$(dirname "$0")/../fake-dap.js"\n`,
  };
  const dir = t.dir(label, files);
  for (const b of ["bin/hen-ls", "bin/henfmt", "bin/hen-dap"]) fs.chmodSync(path.join(dir, b), 0o755);
  return dir;
}

export default [
  {
    name: "a cooper-extension.json folder adds a language with colouring and comments, a language server, snippets, a VS Code theme, a formatter and a debugger, and removing it takes them away",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const log = path.join(t.dir("ext-log", {}), "dap.jsonl");
      const ext = henExtension(t, "hen-ext", log);
      const work = t.dir("hen-work", { "hen.toml": "", "farm.hen": "cluck @morning\nlay Egg\n", "nest.egg": "shell 5\n" });
      const r = await t.page(async ({ ext, work }) => {
        const out = {};
        const confirm = ui.confirm;
        const marks = (uri) => monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
        const toasts = () => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join("|");
        try {
          ui.confirm = async (m) => { out.asked = out.asked || m; return true; };
          const added = await app.extensions.add(ext);
          out.added = added?.id;
          out.problems = app.extensions.problems("hen-lang");
          await __t.openFolder(work);
          await app.openFile(work + "/farm.hen");
          const model = editor.getModel();
          out.lang = model.getLanguageId();
          out.tokens = monaco.editor.tokenize("cluck @x \"s\" # note", "hen")[0].map((tk) => tk.type).join(",");
          out.egg = monaco.editor.tokenize("shell 5", "egg")[0].map((tk) => tk.type).join(",");
          await __t.until(() => marks(model.uri).includes("from hen-ls lang=hen"), 20000);
          out.lsp = marks(model.uri);
          editor.setPosition({ lineNumber: 1, column: 1 });
          editor.trigger("test", "editor.action.commentLine", {});
          out.commented = model.getLineContent(1);
          editor.trigger("test", "undo", {});
          editor.setPosition({ lineNumber: 2, column: 9 });
          editor.trigger("keyboard", "type", { text: "\nlayeg" });
          editor.trigger("test", "editor.action.triggerSuggest", {});
          await __t.until(() => /layegg/.test(document.querySelector(".suggest-widget")?.textContent || ""), 10000);
          out.snippet = /layegg/.test(document.querySelector(".suggest-widget")?.textContent || "");
          editor.trigger("test", "hideSuggestWidget", {});
          editor.trigger("test", "undo", {});
          out.themeOption = [...document.querySelectorAll("#cfg-editortheme option")].some((o) => o.value === "ext-hen-lang-barn" && o.textContent === "Barn Night");
          app.updateConfig("editorTheme", "ext-hen-lang-barn");
          out.bg = getComputedStyle(document.documentElement).getPropertyValue("--editor-bg").trim();
          app.updateConfig("editorTheme", "sheolware-purple");
          model.setValue("cluck @morning\nlay Egg\n");
          await editor.getAction("editor.action.formatDocument").run();
          await __t.until(() => model.getValue().startsWith("CLUCK"), 10000);
          out.formatted = model.getValue();
          model.setValue("cluck @morning\nlay Egg\n");
          await app.saveFile();
          app.debug.removeAll();
          editor.focus();
          __t.key({ key: "F5" });
          const con = () => document.getElementById("debug-console-out")?.textContent || "";
          await __t.until(() => /fake-dap ran/.test(con()) || /needs/.test(toasts()), 30000);
          out.debug = con();
          await __t.until(() => app.debug.state().status === "idle", 10000);
          out.removed = await app.extensions.remove("hen-lang");
          out.listAfter = app.extensions.list().length;
          out.themeAfter = [...document.querySelectorAll("#cfg-editortheme option")].some((o) => o.value === "ext-hen-lang-barn");
          out.lspAfter = app.lsp.clients().filter((c) => c.name.endsWith("hen-ls")).length;
          app.debug.removeAll();
          __t.key({ key: "F5" });
          await __t.sleep(600);
          out.debugAfter = /Open a Python/.test(toasts());
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          ui.confirm = confirm;
          for (const c of app.lsp.clients()) c.stop();
          await __t.closeAll();
        }
        return out;
      }, { ext, work }, 120000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.added, "hen-lang");
      t.eq(r.problems, []);
      t.ok(/Hen Language 1\.2\.0 by tester/.test(r.asked) && /2 languages, 1 language server, 1 theme, 1 snippet file, 1 formatter, 1 debugger/.test(r.asked) && /bin\/hen-ls.*bin\/henfmt.*bin\/hen-dap/.test(r.asked), r.asked);
      t.eq(r.lang, "hen");
      t.ok(/keyword/.test(r.tokens) && /annotation/.test(r.tokens) && /string/.test(r.tokens) && /comment/.test(r.tokens), r.tokens);
      t.ok(/keyword/.test(r.egg) && /number/.test(r.egg), r.egg);
      t.eq(r.lsp, "from hen-ls lang=hen");
      t.eq(r.commented, "# cluck @morning");
      t.eq(r.snippet, true);
      t.eq(r.themeOption, true);
      t.eq(r.bg, "#101820");
      t.eq(r.formatted, "CLUCK @MORNING\nLAY EGG\n");
      t.ok(/fake-dap ran .*farm\.hen/.test(r.debug), r.debug);
      const launch = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find(([, k]) => k === "launch")?.[2];
      t.ok(launch?.program.endsWith("/farm.hen") && launch.cwd.endsWith("hen-work"), JSON.stringify(launch));
      t.eq(r.removed, true);
      t.eq(r.listAfter, 0);
      t.eq(r.themeAfter, false);
      t.eq(r.lspAfter, 0);
      t.eq(r.debugAfter, true);
    },
  },
  {
    name: "an extension downloads its language server from GitHub with Cooper's file guessing, and removing the extension removes the download",
    needs: ["tar"],
    async run(t) {
      if (process.platform !== "linux" || process.arch !== "x64") t.skip("Linux x64 test package");
      const ext = t.dir("rooster-ext", {
        "cooper-extension.json": JSON.stringify({ name: "rooster", version: "0.1.0", languages: [{ id: "rooster", extensions: [".rooster"] }], languageServers: [{ languages: ["rooster"], command: "rooster-ls", download: { github: "farm/rooster-ls" } }] }),
      });
      const stage = t.dir("rooster-stage", { "rooster-ls": "#!/bin/sh\necho rooster-ls 1.0\n" });
      fs.chmodSync(path.join(stage, "rooster-ls"), 0o755);
      const out = path.join(t.downloads, "rooster-ls-2.0-x86_64-unknown-linux-gnu.tar.gz");
      fs.rmSync(out, { force: true });
      t.sh("tar", ["-czf", out, "-C", stage, "rooster-ls"]);
      fs.writeFileSync(path.join(t.downloads, "releases-farm_rooster-ls.json"), JSON.stringify([{ tag_name: "2.0", assets: ["rooster-ls-2.0-x86_64-apple-darwin.tar.gz", "rooster-ls-2.0-x86_64-unknown-linux-gnu.tar.gz"].map((name) => ({ name, browser_download_url: t.downloadsUrl + "/" + name })) }]));
      try {
        const r = await t.page(async ({ ext }) => {
          const out = {};
          const confirm = ui.confirm;
          const invoke = window.__TAURI__.core.invoke;
          try {
            ui.confirm = async (m) => { out.asked = out.asked || m; return true; };
            await app.extensions.add(ext);
            app.addons.show("ext-rooster");
            const card = () => document.querySelector('#panel-addons .ai-card[data-provider="ext-rooster"]');
            await __t.until(() => [...(card()?.querySelectorAll("button") || [])].some((b) => b.textContent === "Download rooster-ls"), 10000);
            out.buttons = [...card().querySelectorAll("button")].map((b) => b.textContent);
            await app.extensions.download("rooster", 0);
            const l = (await invoke("tools_status")).launch["rooster-ls"];
            out.launch = l ? { version: l.version, inside: l.command.includes("/extensions/rooster/bin/rooster-ls/"), extension: l.extra.extension } : null;
            await __t.until(() => !card()?.textContent.includes("Download rooster-ls"), 10000);
            out.buttonsAfter = [...card().querySelectorAll("button")].map((b) => b.textContent);
            await app.extensions.remove("rooster");
            out.launchAfter = !!(await invoke("tools_status")).launch["rooster-ls"];
          } catch (e) {
            out.error = String(e?.message || e);
          } finally {
            ui.confirm = confirm;
          }
          return out;
        }, { ext }, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.ok(/rooster-ls \(downloads from github\.com\/farm\/rooster-ls\)/.test(r.asked), r.asked);
        t.eq(r.buttons, ["Download rooster-ls", "Turn off", "Remove"]);
        t.eq(r.launch, { version: "2.0", inside: true, extension: "rooster" });
        t.eq(r.buttonsAfter, ["Turn off", "Remove"]);
        t.eq(r.launchAfter, false);
      } finally {
        fs.rmSync(path.join(t.downloads, "releases-farm_rooster-ls.json"), { force: true });
      }
    },
  },
  {
    name: "broken extensions are refused with a clear reason, and a declined confirmation adds nothing",
    async run(t) {
      const bad = {
        noname: { "cooper-extension.json": JSON.stringify({ version: "1", languages: [{ id: "x" }] }) },
        empty: { "cooper-extension.json": JSON.stringify({ name: "empty", version: "1" }) },
        escape: { "cooper-extension.json": JSON.stringify({ name: "escape", version: "1", themes: [{ file: "../secret.json" }] }) },
        json: { "cooper-extension.json": "{ not json" },
        repo: { "cooper-extension.json": JSON.stringify({ name: "repo", version: "1", languageServers: [{ command: "x", download: { github: "a/b/../../c" } }] }) },
      };
      const dirs = Object.fromEntries(Object.entries(bad).map(([k, files]) => [k, t.dir("bad-" + k, files)]));
      const good = t.dir("good-ext", { "cooper-extension.json": JSON.stringify({ name: "quiet", version: "1", languages: [{ id: "quiet", extensions: [".quiet"] }] }) });
      const r = await t.page(async ({ dirs, good }) => {
        const out = {};
        const confirm = ui.confirm;
        try {
          for (const [k, d] of Object.entries(dirs)) {
            try { await window.__TAURI__.core.invoke("extension_peek", { path: d }); out[k] = "accepted"; } catch (e) { out[k] = String(e?.message || e); }
          }
          ui.confirm = async () => false;
          out.declined = await app.extensions.add(good);
          out.list = app.extensions.list().map((x) => x.id);
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          ui.confirm = confirm;
        }
        return out;
      }, { dirs, good }, 30000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/no "name"/.test(r.noname), r.noname);
      t.ok(/adds nothing/.test(r.empty), r.empty);
      t.ok(/outside the extension folder/.test(r.escape), r.escape);
      t.ok(/not valid JSON/.test(r.json), r.json);
      t.ok(/not a GitHub repository name/.test(r.repo), r.repo);
      t.eq(r.declined, null);
      t.eq(r.list, []);
    },
  },
];
