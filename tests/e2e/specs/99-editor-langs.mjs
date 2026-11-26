import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const LENS_LS = `
const fs = require("fs");
const log = process.env.LENS_LOG;
const note = (v) => fs.appendFileSync(log, JSON.stringify(v) + "\\n");
let buf = Buffer.alloc(0);
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const head = buf.indexOf("\\r\\n\\r\\n");
    if (head < 0) return;
    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);
    if (buf.length < head + 4 + len) return;
    const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
    buf = buf.slice(head + 4 + len);
    const p = msg.params || {};
    if (msg.method === "initialize") setTimeout(() => send({ id: msg.id, result: { capabilities: { textDocumentSync: 1, codeLensProvider: { resolveProvider: false }, documentOnTypeFormattingProvider: { firstTriggerCharacter: ";" }, executeCommandProvider: { commands: ["lens.hello"] } } } }), 1500);
    else if (msg.method === "textDocument/codeLens") {
      const uri = p.textDocument.uri;
      const at = (l) => ({ start: { line: l, character: 0 }, end: { line: l, character: 3 } });
      send({ id: msg.id, result: [
        { range: at(0), command: { title: "2 references", command: "editor.action.showReferences", arguments: [uri, { line: 0, character: 4 }, [{ uri, range: at(1) }, { uri, range: at(2) }]] } },
        { range: at(1), command: { title: "Say hello", command: "lens.hello", arguments: [7] } },
      ] });
    }
    else if (msg.method === "workspace/executeCommand") { note(["exec", p.command, p.arguments]); send({ id: msg.id, result: null }); }
    else if (msg.method === "textDocument/onTypeFormatting") {
      note(["onType", p.ch, p.position.line]);
      send({ id: msg.id, result: [{ range: { start: { line: p.position.line, character: 0 }, end: { line: p.position.line, character: 0 } }, newText: "  " }] });
    }
    else if (msg.method === "shutdown") send({ id: msg.id, result: null });
    else if (msg.method === "exit") process.exit(0);
    else if (msg.id != null && msg.method) send({ id: msg.id, result: null });
  }
});
`;

export default [
  {
    name: "JSON with comments is not marked wrong in tsconfig, .vscode and .jsonc files but still is in package.json, common file names get their language, and diff lines are green and red",
    async run(t) {
      const dir = t.dir("langs", {
        "tsconfig.json": "{\n  // keep strict\n  \"compilerOptions\": { \"strict\": true, },\n}\n",
        ".vscode/settings.json": "{\n  /* mine */\n  \"a\": 1,\n}\n",
        "x.jsonc": "{\n  // c\n  \"a\": 1,\n}\n",
        "package.json": "{\n  // not allowed here\n  \"name\": \"x\"\n}\n",
        "fix.diff": "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n same\n-old line\n+new line\n",
      });
      await t.page(pageHelpers);
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        const out = {};
        for (const f of ["tsconfig.json", ".vscode/settings.json", "x.jsonc", "package.json"]) {
          await app.openFile(dir + "/" + f);
          const uri = editor.getModel().uri;
          await __t.until(() => f !== "package.json" || monaco.editor.getModelMarkers({ resource: uri }).length > 0, 6000).catch(() => {});
          await __t.sleep(f === "package.json" ? 0 : 1500);
          out[f] = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
        }
        const names = { ".bashrc": "shell", ".zshrc": "shell", "PKGBUILD": "shell", "Containerfile": "dockerfile", "Dockerfile.dev": "dockerfile", "Vagrantfile": "ruby", "COMMIT_EDITMSG": "git-commit", ".gitmodules": "ini", "Cargo.lock": "toml", "go.mod": "go.mod", "a.pyi": "python", "a.patch": "diff", "a.service": "ini", "a.plist": "xml", "a.json5": "json5", "a.jsonl": "jsonl", "a.ejs": "html", "a.njk": "jinja", ".env.production": "dotenv", "a.code-workspace": "json" };
        out.names = Object.fromEntries(Object.keys(names).map((n) => [n, app.explorer.languageFor(n, "")]));
        out.want = names;
        await app.openFile(dir + "/fix.diff");
        await __t.sleep(800);
        const color = (text) => { const span = [...document.querySelectorAll(".editor-group.is-focused .view-line span span")].find((s) => s.textContent.replace(/\u00a0/g, " ") === text); return span ? getComputedStyle(span).color : null; };
        out.lang = editor.getModel().getLanguageId();
        out.added = color("+new line");
        out.removed = color("-old line");
        out.context = color(" same");
        await __t.closeAll();
        return out;
      }, dir);
      t.eq(r["tsconfig.json"], "", "tsconfig.json may have comments and trailing commas");
      t.eq(r[".vscode/settings.json"], "", ".vscode files may have comments");
      t.eq(r["x.jsonc"], "", ".jsonc files may have comments");
      t.ok(/Comments are not permitted/.test(r["package.json"]), "package.json still says comments are not allowed: " + r["package.json"]);
      t.eq(r.names, r.want, "file names get their language");
      t.eq(r.lang, "diff");
      const rgb = (s) => (/rgb\((\d+), (\d+), (\d+)\)/.exec(s || "") || []).slice(1).map(Number);
      const [ar, ag] = rgb(r.added), [rr, rg] = rgb(r.removed);
      t.ok(ag > ar, "added lines are green: " + r.added);
      t.ok(rr > rg, "removed lines are red: " + r.removed);
      t.ok(r.context !== r.added && r.context !== r.removed, "context lines keep the normal color");
    },
  },
  {
    name: "language server extras with a real mouse: code lens titles show above the lines even when the server starts slowly, a click on a server lens runs its command, a references lens opens the peek, and Format on type asks the server after ;",
    async run(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const logDir = t.dir("lens-log", {});
      const log = path.join(logDir, "lens.jsonl");
      fs.writeFileSync(log, "");
      const node = JSON.stringify(process.execPath);
      const ext = t.dir("lens-ext", {
        "cooper-extension.json": JSON.stringify({ name: "lens-lang", version: "1.0.0", languages: [{ id: "lensy", extensions: [".lensy"] }], languageServers: [{ languages: ["lensy"], command: "${extensionPath}/bin/lens-ls", args: [] }] }),
        "ls.js": LENS_LS,
        "bin/lens-ls": `#!/bin/sh\nLENS_LOG=${JSON.stringify(log)} exec ${node} "$(dirname "$0")/../ls.js"\n`,
      });
      fs.chmodSync(path.join(ext, "bin/lens-ls"), 0o755);
      const work = t.dir("lens-work", { "a.lensy": "hen one\nhen two\nhen three\n" });
      await t.page(pageHelpers);
      await t.page(async ({ ext, work }) => {
        const confirm = ui.confirm;
        ui.confirm = async () => true;
        try { await app.extensions.add(ext); } finally { ui.confirm = confirm; }
        await __t.openFolder(work);
        await __t.closeAll();
        await app.openFile(work + "/a.lensy");
        return true;
      }, { ext, work });
      const lens = (title) => `[...document.querySelectorAll(".editor-group.is-focused .codelens-decoration a")].find((a) => a.textContent.includes(${JSON.stringify(title)}))`;
      const shown = await t.page(async () => { await __t.until(() => document.querySelectorAll(".editor-group.is-focused .codelens-decoration a").length >= 2, 15000).catch(() => {}); return [...document.querySelectorAll(".editor-group.is-focused .codelens-decoration a")].map((a) => a.textContent.trim()); });
      t.ok(shown.includes("2 references") && shown.includes("Say hello"), "the lenses show: " + JSON.stringify(shown));

      await d.left(lens("Say hello"));
      const end = Date.now() + 5000;
      while (Date.now() < end && !/lens\.hello/.test(fs.readFileSync(log, "utf8"))) await t.sleep(100);
      t.ok(/\["exec","lens\.hello",\[7\]\]/.test(fs.readFileSync(log, "utf8")), "a click runs the server command with its arguments");

      await d.left(lens("2 references"));
      t.ok(await t.page(async () => { await __t.until(() => !!document.querySelector(".editor-group.is-focused .peekview-widget"), 5000).catch(() => {}); return !!document.querySelector(".editor-group.is-focused .peekview-widget"); }), "the references lens opens the peek");
      await d.key("Escape");

      await t.page(() => { app.updateConfig("formatOnType", true); editor.setPosition({ lineNumber: 3, column: 10 }); editor.focus(); return true; });
      await d.type(";");
      t.ok(await t.page(async () => { await __t.until(() => editor.getModel().getLineContent(3) === "  hen three;", 5000).catch(() => {}); return editor.getModel().getLineContent(3) === "  hen three;"; }), "after ; the server's edit is applied: " + await t.page(() => editor.getModel().getLineContent(3)));
      t.ok(/\["onType",";",2\]/.test(fs.readFileSync(log, "utf8")), "the server was asked with the typed character");

      await t.page(async () => {
        app.updateConfig("formatOnType", false);
        for (const p of app.explorer.openPaths()) if (app.explorer.isDirty(p)) { await app.openFile(p); await app.saveFile(); }
        await __t.closeAll();
        const confirm = ui.confirm;
        ui.confirm = async () => true;
        try { await app.extensions.remove?.("lens-lang"); } finally { ui.confirm = confirm; }
        return true;
      });
    },
  },
];
