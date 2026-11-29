import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { driver, pageHelpers } from "../realmouse.mjs";

const FAKE_LSP = [
  'const fs = require("fs");',
  'const path = require("path");',
  "const log = process.argv[2];",
  "let root = null;",
  "let buf = Buffer.alloc(0);",
  'const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };',
  "const toPath = (u) => decodeURIComponent(new URL(u).pathname);",
  'const toUri = (p) => "file://" + p.split("/").map(encodeURIComponent).join("/");',
  "function js(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) js(p, out); else if (p.endsWith('.js')) out.push(p); } return out; }",
  "function willRename(files) {",
  "  const changes = {};",
  "  for (const f of files) {",
  "    const from = toPath(f.oldUri), to = toPath(f.newUri);",
  "    for (const file of js(root)) {",
  "      const lines = fs.readFileSync(file, 'utf8').split('\\n');",
  "      lines.forEach((line, n) => {",
  "        const m = /from \\\"([^\\\"]+)\\\"/.exec(line);",
  "        if (!m || path.resolve(path.dirname(file), m[1]) !== from) return;",
  "        let rel = path.relative(path.dirname(file), to);",
  "        if (!rel.startsWith('.')) rel = './' + rel;",
  "        const at = line.indexOf(m[1]);",
  "        (changes[toUri(file)] ||= []).push({ range: { start: { line: n, character: at }, end: { line: n, character: at + m[1].length } }, newText: rel });",
  "      });",
  "    }",
  "  }",
  "  return { changes };",
  "}",
  'const ops = { willRename: { filters: [{ scheme: "file", pattern: { glob: "**/*.js" } }] }, didRename: { filters: [{ scheme: "file", pattern: { glob: "**/*.js" } }] } };',
  'process.stdin.on("data", (d) => {',
  "  buf = Buffer.concat([buf, d]);",
  "  for (;;) {",
  '    const head = buf.indexOf("\\r\\n\\r\\n");',
  "    if (head < 0) return;",
  "    const len = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, head).toString())[1]);",
  "    if (buf.length < head + 4 + len) return;",
  "    const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());",
  "    buf = buf.slice(head + 4 + len);",
  '    if (msg.method === "initialize") { root = toPath(msg.params.rootUri || msg.params.workspaceFolders[0].uri); send({ id: msg.id, result: { capabilities: { textDocumentSync: 1, workspace: { fileOperations: ops } } } }); }',
  '    else if (msg.method === "workspace/willRenameFiles") { fs.appendFileSync(log, "will " + JSON.stringify(msg.params.files) + "\\n"); send({ id: msg.id, result: willRename(msg.params.files) }); }',
  '    else if (msg.method === "workspace/didRenameFiles") fs.appendFileSync(log, "did " + JSON.stringify(msg.params.files) + "\\n");',
  '    else if (msg.method === "shutdown") send({ id: msg.id, result: null });',
  '    else if (msg.method === "exit") process.exit(0);',
  "    else if (msg.id != null && msg.method) send({ id: msg.id, result: null });",
  "  }",
  "});",
  "",
].join("\n");

const rowOf = (p) => 'document.querySelector(\'#file-tree .file-item[data-path="' + p + '"]\')';

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

async function open(t, dir, file) {
  await t.page(pageHelpers);
  await t.page(async ({ dir, file }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (file) await app.openFile(dir + "/" + file);
    await __t.sleep(400);
    return true;
  }, { dir, file });
}

export default [
  {
    name: "typing in the file tree can hide the rows that do not match: the Filter switch keeps matches with their folders, the arrows skip hidden rows, Backspace widens it, Esc shows everything again, and the choice is kept",
    async run(t) {
      const dir = t.dir("tree-filter", { "src/cart.js": "1\n", "src/prices.js": "1\n", "src/ui/card.js": "1\n", "src/ui/menu.js": "1\n", "docs/readme.md": "1\n", "carrot.txt": "1\n", "zebra.txt": "1\n" });
      const d = driver(t);
      await open(t, dir);
      await t.page(async (dir) => { app.updateConfig("treeFilter", false); for (const p of ["/src", "/src/ui", "/docs"]) app.explorer.expand?.(dir + p); await window.app.refreshExplorer(); await __t.sleep(500); return true; }, dir);
      const visible = () => t.page(() => [...document.querySelectorAll("#file-tree .file-item[data-path]")].filter((r) => r.offsetParent).map((r) => r.querySelector(".file-label").textContent.trim()));
      const all = await visible();
      t.ok(all.includes("card.js") && all.includes("readme.md"), "the folders are open: " + JSON.stringify(all));
      await d.left(rowOf(dir + "/zebra.txt"));
      await d.type("car");
      await t.sleep(300);
      const marked = await t.page(() => ({ hits: [...document.querySelectorAll("#file-tree .file-item.find-hit")].map((r) => r.querySelector(".file-label").textContent.trim()), box: document.querySelector(".tree-find")?.textContent || "" }));
      t.eq(marked.hits.sort(), ["card.js", "carrot.txt", "cart.js"], JSON.stringify(marked));
      t.eq((await visible()).length, all.length, "without the switch every row stays");
      await d.left('document.querySelector(".tree-find-filter")');
      await t.sleep(300);
      const filtered = await visible();
      t.eq(filtered, ["src", "ui", "card.js", "cart.js", "carrot.txt"], "only matches and their folders stay");
      t.eq(await t.page(() => document.activeElement?.id), "file-tree", "the keyboard stays in the tree");
      await d.key("Down");
      await d.key("Down");
      await t.sleep(200);
      const at = await t.page(() => document.querySelector("#file-tree .file-item.kb")?.querySelector(".file-label").textContent.trim());
      t.ok(["card.js", "carrot.txt", "cart.js"].includes(at), "the arrows move between visible rows: " + at);
      await d.key("BackSpace");
      await t.sleep(300);
      const wider = await visible();
      t.ok(wider.includes("card.js") && wider.includes("carrot.txt") && !wider.includes("zebra.txt"), "Backspace widens the filter: " + JSON.stringify(wider));
      await d.key("Escape");
      await t.sleep(300);
      t.eq((await visible()).length, all.length, "Esc shows every row again");
      t.eq(await t.page(() => app.config.treeFilter), true, "the switch is remembered");
      await t.page(() => { app.updateConfig("treeFilter", false); return true; });
    },
  },
  {
    name: "scrolling a long file tree keeps the folders you are inside at the top, and a click on one of them goes to that folder",
    async run(t) {
      const files = { "README.md": "1\n" };
      for (let i = 0; i < 40; i++) files["src/components/buttons/button-" + String(i).padStart(2, "0") + ".js"] = "1\n";
      for (let i = 0; i < 10; i++) files["src/utils/util-" + i + ".js"] = "1\n";
      const dir = t.dir("tree-sticky", files);
      const d = driver(t);
      await open(t, dir);
      await t.page(async (dir) => { for (const p of ["/src", "/src/components", "/src/components/buttons", "/src/utils"]) app.explorer.expand?.(dir + p); await window.app.refreshExplorer(); await __t.sleep(500); return true; }, dir);
      const none = await t.page(() => app.treeSticky());
      t.eq(none, [], "nothing sticks at the top");
      await t.page((p) => { const tree = document.getElementById("file-tree"); const row = document.querySelector('#file-tree .file-item[data-path="' + p + '"]'); tree.scrollTop += row.getBoundingClientRect().top - tree.getBoundingClientRect().top; return true; }, dir + "/src/components/buttons/button-20.js");
      await t.sleep(500);
      const inside = await t.page(() => ({ paths: app.treeSticky(), labels: [...document.querySelectorAll(".tree-sticky.is-on .tree-sticky-row .file-label")].map((x) => x.textContent) }));
      t.eq(inside.paths.map((p) => p.split("/").pop()), ["src", "buttons"], "src and the joined components/buttons row stay on top: " + JSON.stringify(inside));
      t.ok(inside.labels.length === inside.paths.length && inside.labels.length >= 2, "the folders show at the top: " + JSON.stringify(inside.labels));
      const before = await t.page(() => document.getElementById("file-tree").scrollTop);
      await d.left('document.querySelector(".tree-sticky .tree-sticky-row")');
      await t.sleep(400);
      const after = await t.page((p) => { const tree = document.getElementById("file-tree"); const row = document.querySelector('#file-tree .file-item[data-path="' + p + '"]'); return { top: tree.scrollTop, offset: Math.round(row.getBoundingClientRect().top - tree.getBoundingClientRect().top), kb: document.querySelector("#file-tree .file-item.kb")?.dataset.path }; }, dir + "/src");
      t.ok(after.top < before && Math.abs(after.offset - 8) <= 8 && after.kb === dir + "/src", "a click goes to that folder: " + JSON.stringify({ before, after }));
      t.eq(await t.page(() => app.treeSticky()), [], "at the top nothing sticks again");
    },
  },
  {
    name: "renaming a file asks the language server first, so the imports that point at it change with it, and Ctrl+Z puts the name and the imports back",
    async run(t) {
      const dir = t.dir("tree-imports", {
        "package.json": "{}\n",
        "src/cart.js": "export const total = 1;\n",
        "src/main.js": 'import { total } from "./cart.js";\nconsole.log(total);\n',
        "src/pages/shop.js": 'import { total } from "../cart.js";\nexport default total;\n',
      });
      const stage = t.dir("fake-lsp", { "server.js": FAKE_LSP });
      const log = path.join(stage, "calls.log");
      const script = path.join(stage, "fake-lsp");
      t.write(script, "#!/bin/sh\nexec " + JSON.stringify(process.execPath) + " " + JSON.stringify(path.join(stage, "server.js")) + " " + JSON.stringify(log) + "\n");
      fs.chmodSync(script, 0o755);
      const d = driver(t);
      await t.page(async (script) => { app.lsp.addServer("javascript", { roots: ["package.json"], try: [{ cmd: script }] }); await app.lsp.refresh(); return true; }, script);
      await open(t, dir, "src/main.js");
      const ready = await until(t, (s) => app.lsp.clients().some((c) => c.state === "ready" && c.name === s), script, 15000);
      t.ok(ready, "the language server is running");
      await d.left(rowOf(dir + "/src/cart.js"));
      await d.key("F2");
      await t.sleep(300);
      await t.page(() => { const i = document.activeElement; i.value = "basket.js"; i.dispatchEvent(new Event("input")); return true; });
      await d.key("Return");
      await t.sleep(1200);
      const after = await t.page((dir) => ({
        main: monaco.editor.getModel(monaco.Uri.file(dir + "/src/main.js"))?.getValue().split("\n")[0],
        toast: [...document.querySelectorAll(".toast")].map((x) => x.textContent).find((x) => /imports/.test(x)) || "",
      }), dir);
      t.ok(fs.existsSync(path.join(dir, "src/basket.js")) && !fs.existsSync(path.join(dir, "src/cart.js")), "the file is renamed");
      t.eq(after.main, 'import { total } from "./basket.js";', "the open file's import follows");
      t.eq(fs.readFileSync(path.join(dir, "src/pages/shop.js"), "utf8").split("\n")[0], 'import { total } from "../basket.js";', "the closed file's import follows");
      t.ok(/Updated the imports in 2 files/.test(after.toast), after.toast);
      const calls = fs.readFileSync(log, "utf8").trim().split("\n");
      t.ok(calls.length === 2 && calls[0].startsWith("will ") && calls[1].startsWith("did ") && calls[0].includes("cart.js") && calls[0].includes("basket.js"), "the server hears willRename and didRename: " + JSON.stringify(calls));
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.key("ctrl+z");
      await t.sleep(1500);
      t.ok(fs.existsSync(path.join(dir, "src/cart.js")), "Ctrl+Z gives the old name back");
      t.eq(fs.readFileSync(path.join(dir, "src/pages/shop.js"), "utf8").split("\n")[0], 'import { total } from "../cart.js";', "and the imports go back too");
      await t.page(async () => { app.lsp.servers.javascript = app.lsp.servers.typescript; await app.lsp.refresh(); return true; });
    },
  },
  {
    name: "renaming a Rust module file with the real rust-analyzer renames the mod line and the paths that use it",
    needs: ["rust-analyzer", "cargo"],
    async run(t) {
      const probe = spawnSync("rust-analyzer", ["--version"], { encoding: "utf8" });
      if (probe.status !== 0 || !/^rust-analyzer \d/m.test(probe.stdout || "")) t.skip("rust-analyzer is only a rustup proxy here, without the component");
      const dir = t.dir("tree-rust", {
        "Cargo.toml": '[package]\nname = "hens"\nversion = "0.1.0"\nedition = "2021"\n',
        "src/main.rs": "mod cart;\n\nfn main() {\n    println!(\"{}\", cart::total());\n}\n",
        "src/cart.rs": "pub fn total() -> u32 {\n    3\n}\n",
      });
      const env = { RUSTUP_HOME: process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup"), CARGO_HOME: process.env.CARGO_HOME || path.join(os.homedir(), ".cargo") };
      const saved = { RUSTUP_HOME: process.env.RUSTUP_HOME, CARGO_HOME: process.env.CARGO_HOME };
      Object.assign(process.env, env);
      await t.app.stop();
      await t.app.start();
      try {
        const d = driver(t);
        await open(t, dir, "src/main.rs");
        const ready = await until(t, () => app.lsp.clients().some((c) => c.state === "ready" && /rust/.test(c.name || "")), null, 60000);
        t.ok(ready, "rust-analyzer is running");
        await t.sleep(10000);
        await d.left(rowOf(dir + "/src/cart.rs"));
        await d.key("F2");
        await t.sleep(300);
        await t.page(() => { const i = document.activeElement; i.value = "basket.rs"; i.dispatchEvent(new Event("input")); return true; });
        await d.key("Return");
        const main = await until(t, (dir) => { const v = monaco.editor.getModel(monaco.Uri.file(dir + "/src/main.rs"))?.getValue() || ""; return /mod basket;/.test(v) && v; }, dir, 20000);
        t.ok(fs.existsSync(path.join(dir, "src/basket.rs")), "the file is renamed");
        t.ok(main && /mod basket;/.test(main) && /basket::total\(\)/.test(main), "the mod line and the path follow: " + JSON.stringify(main || await t.page((dir) => monaco.editor.getModel(monaco.Uri.file(dir + "/src/main.rs"))?.getValue(), dir)));
      } finally {
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      }
    },
  },
];
