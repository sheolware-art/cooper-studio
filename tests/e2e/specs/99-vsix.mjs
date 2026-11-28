import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { reply } from "../fakeai.mjs";

// A small ZIP writer: files ending in .txt or LICENSE are stored, the rest are deflated, like vsce does.
export function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const store = /(\.txt|LICENSE)$/.test(name);
    const packed = store ? data : zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const crc = zlib.crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, packed);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(store ? 0 : 8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(packed.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const PLIST_GRAMMAR = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>name</key><string>Hen</string>
  <key>scopeName</key><string>source.hen</string>
  <key>fileTypes</key><array><string>hen</string></array>
  <key>patterns</key>
  <array>
    <dict><key>match</key><string>\\b(cluck|lay)\\b</string><key>name</key><string>keyword.control.hen</string></dict>
    <dict><key>match</key><string>#.*$</string><key>name</key><string>comment.line.number-sign.hen</string></dict>
    <dict><key>include</key><string>#strings</string></dict>
    <dict><key>include</key><string>source.hen.doc</string></dict>
  </array>
  <key>repository</key>
  <dict>
    <key>strings</key>
    <dict><key>begin</key><string>"</string><key>end</key><string>"</string><key>name</key><string>string.quoted.double.hen</string></dict>
  </dict>
</dict>
</plist>
`;

export function henVsix(version = "2.1.0") {
  const pkg = {
    name: "hen-lang", publisher: "Acme", displayName: "%displayName%", description: "%description%", version, license: "MIT",
    engines: { vscode: "^1.80.0" }, main: "./out/extension.js",
    contributes: {
      languages: [
        { id: "hen", aliases: ["%hen.alias%"], extensions: [".hen"], filenamePatterns: ["*.hen.txt"], firstLine: "^#!.*\\bhen\\b", configuration: "./language-configuration.json" },
        { id: "hen", extensions: [".hn"] },
      ],
      grammars: [
        { language: "hen", scopeName: "source.hen", path: "./syntaxes/hen.tmLanguage" },
        { scopeName: "source.hen.doc", path: "./syntaxes/doc.tmLanguage.json" },
        { scopeName: "markdown.hen.codeblock", path: "./syntaxes/codeblock.json", injectTo: ["text.html.markdown"] },
      ],
      themes: [{ label: "%theme.label%", uiTheme: "vs-dark", path: "./themes/barn-color-theme.json" }],
      snippets: [{ language: "hen", path: "./snippets/hen.code-snippets" }],
      commands: [{ command: "hen.run", title: "Run Hen" }, { command: "hen.stop", title: "Stop Hen" }],
      keybindings: [{ command: "hen.run", key: "f6" }],
      configuration: { title: "Hen", properties: {} },
    },
  };
  return zip({
    "extension.vsixmanifest": "<?xml version=\"1.0\"?><PackageManifest/>",
    "[Content_Types].xml": "<?xml version=\"1.0\"?><Types/>",
    "extension/package.json": JSON.stringify(pkg, null, 2),
    "extension/package.nls.json": JSON.stringify({ displayName: "Hen Language", description: "Hen for VS Code.", "hen.alias": "Hen", "theme.label": "Barn Night VS" }),
    "extension/language-configuration.json": "{\n  // comments in this language\n  \"comments\": { \"lineComment\": \"#\", },\n  \"brackets\": [[\"(\", \")\"],],\n  /* pairs */\n  \"autoClosingPairs\": [{ \"open\": \"(\", \"close\": \")\" },],\n}\n",
    "extension/syntaxes/hen.tmLanguage": PLIST_GRAMMAR,
    "extension/syntaxes/doc.tmLanguage.json": JSON.stringify({ scopeName: "source.hen.doc", patterns: [{ match: "@\\w+", name: "storage.type.annotation.hen" }] }),
    "extension/syntaxes/codeblock.json": JSON.stringify({ scopeName: "markdown.hen.codeblock", injectionSelector: "L:text.html.markdown", patterns: [] , repository: {} }),
    "extension/themes/barn-color-theme.json": "{\n  // Barn Night\n  \"name\": \"Barn Night\",\n  \"include\": \"./base.json\",\n  \"colors\": { \"editor.background\": \"#101820\", },\n  \"tokenColors\": [ { \"scope\": \"keyword\", \"settings\": { \"foreground\": \"#ff8800\" } }, ],\n}\n",
    "extension/themes/base.json": JSON.stringify({ type: "dark", colors: { "editor.foreground": "#c0ffee", "editor.background": "#000000" }, tokenColors: [{ scope: "comment", settings: { foreground: "#777777", fontStyle: "italic" } }] }),
    "extension/snippets/hen.code-snippets": "{\n  \"Lay an egg\": {\n    \"prefix\": \"layegg\",\n    \"body\": [\"lay ${1:Egg}\", \"$0\"],\n    \"description\": \"Lays one egg\", // trailing comma next\n  },\n}\n",
    "extension/out/extension.js": "exports.activate = () => {};\n",
    "extension/LICENSE": "MIT License\n\nCopyright (c) Acme\n",
  });
}

export default [
  {
    name: "a VS Code .vsix adds its language with plist and embedded grammars, file patterns and first lines, comments, its theme with an include, and its snippets; the code and commands are listed as not added, and a newer .vsix replaces it",
    async run(t) {
      const dir = t.dir("vsix-work", {
        "farm.hen": "cluck @morning \"hay\" # note\nlay Egg\n",
        "notes.hen.txt": "lay Egg\n",
        "henscript": "#!/usr/bin/env hen\ncluck\n",
        "plain.txt": "just text\n",
      });
      const file = path.join(t.dir("vsix-files", {}), "acme.hen-lang-2.1.0.vsix");
      const newer = path.join(path.dirname(file), "acme.hen-lang-2.2.0.vsix");
      fs.writeFileSync(file, henVsix("2.1.0"));
      fs.writeFileSync(newer, henVsix("2.2.0"));
      const r = await t.page(async ({ dir, file, newer }) => {
        const out = { asked: [] };
        const confirm = ui.confirm;
        try {
          for (const x of app.extensions.list()) await app.extensions.drop(x.id);
          ui.confirm = async (m) => { out.asked.push(m); return true; };
          const added = await app.extensions.addVsix(file);
          out.added = added?.id;
          out.path = added?.path;
          out.problems = app.extensions.problems("acme.hen-lang");
          await __t.openFolder(dir);
          await __t.closeAll();
          out.langs = {};
          for (const f of ["farm.hen", "notes.hen.txt", "henscript", "plain.txt"]) {
            await app.openFile(dir + "/" + f);
            out.langs[f] = editor.getModel().getLanguageId();
          }
          await app.openFile(dir + "/farm.hen");
          const model = editor.getModel();
          out.ready = await app.textmate.ready("hen");
          out.scopes = [...new Set(app.textmate.scopesAt(model, 1).flatMap((x) => x.scopes))].filter((s) => /hen/.test(s)).sort();
          editor.setPosition({ lineNumber: 2, column: 1 });
          editor.trigger("test", "editor.action.commentLine", {});
          out.commented = model.getLineContent(2);
          editor.trigger("test", "undo", {});
          editor.setPosition({ lineNumber: 2, column: 8 });
          editor.trigger("keyboard", "type", { text: "\nlayeg" });
          editor.trigger("test", "editor.action.triggerSuggest", {});
          out.snippet = !!(await __t.until(() => /layegg/.test(document.querySelector(".suggest-widget")?.textContent || ""), 10000));
          editor.trigger("test", "hideSuggestWidget", {});
          editor.trigger("test", "undo", {});
          const opt = [...document.querySelectorAll("#cfg-editortheme option")].find((o) => o.textContent === "Barn Night VS");
          out.theme = !!opt;
          if (opt) {
            app.updateConfig("editorTheme", opt.value);
            out.bg = getComputedStyle(document.documentElement).getPropertyValue("--editor-bg").trim();
            app.updateConfig("editorTheme", "sheolware-purple");
          }
          app.addons.show("ext-acme.hen-lang");
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="ext-acme.hen-lang"]');
          out.card = !!(await __t.until(() => card()?.querySelector(".ext-vscode"), 10000)) && card().querySelector(".ext-vscode").textContent;
          out.button = [...document.querySelectorAll("#panel-addons .ext-bar button")].some((b) => b.textContent === "Add VS Code extension…");
          const again = await app.extensions.addVsix(newer);
          out.versions = app.extensions.list().map((x) => x.id + "@" + x.manifest.version);
          out.againId = again?.id;
          await __t.closeAll();
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          ui.confirm = confirm;
        }
        return out;
      }, { dir, file, newer }, 90000);
      try {
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.added, "acme.hen-lang");
      t.eq(r.problems, []);
      const ask = r.asked[0] || "";
      t.ok(ask.startsWith("Add Hen Language 2.1.0 by Acme from VS Code?"), ask);
      t.ok(/It adds 1 language, 2 embedded grammars, 1 theme, 1 snippet file\./.test(ask), ask);
      t.ok(/Not added: .*its code \(out\/extension\.js\), which only runs in VS Code/.test(ask) && /2 commands/.test(ask) && /1 shortcut/.test(ask) && /its settings/.test(ask), ask);
      t.eq(r.langs, { "farm.hen": "hen", "notes.hen.txt": "hen", henscript: "hen", "plain.txt": "plaintext" });
      t.eq(r.ready, true);
      t.eq(r.scopes, ["comment.line.number-sign.hen", "keyword.control.hen", "source.hen", "storage.type.annotation.hen", "string.quoted.double.hen"]);
      t.eq(r.commented, "# lay Egg");
      t.eq(r.snippet, true);
      t.eq(r.theme, true);
      t.eq(r.bg, "#101820");
      t.ok(/^From the VS Code extension Acme\.hen-lang · not added: its code/.test(r.card), r.card);
      t.eq(r.button, true);
      t.ok(/This replaces the Hen Language 2\.1\.0 you have now\./.test(r.asked[1] || ""), r.asked[1]);
      t.eq(r.againId, "acme.hen-lang");
      t.eq(r.versions, ["acme.hen-lang@2.2.0"]);

      // What Cooper kept on disk.
      const m = JSON.parse(fs.readFileSync(path.join(r.path, "cooper-extension.json"), "utf8"));
      t.eq(m.languages.length, 1, "the two entries for hen become one");
      t.eq(m.languages[0].grammar, "syntaxes/hen.tmLanguage.json");
      t.eq(m.languages[0].configuration, "language-configuration.json");
      t.eq(m.languages[0].filenamePatterns, ["*.hen.txt"]);
      t.eq(m.languages[0].firstLine, "^#!.*\\bhen\\b");
      t.eq(m.languages[0].extensions, [".hen", ".hn"]);
      t.eq(m.languages[0].aliases, ["Hen"]);
      t.eq(m.grammars, [{ scopeName: "source.hen.doc", file: "syntaxes/doc.tmLanguage.json" }, { scopeName: "markdown.hen.codeblock", file: "syntaxes/codeblock.json", injectTo: ["text.html.markdown"] }]);
      t.eq(m.vscode.id, "Acme.hen-lang");
      const grammar = JSON.parse(fs.readFileSync(path.join(r.path, "syntaxes/hen.tmLanguage.json"), "utf8"));
      t.eq(grammar.scopeName, "source.hen");
      t.eq(grammar.repository.strings.name, "string.quoted.double.hen");
      const theme = JSON.parse(fs.readFileSync(path.join(r.path, m.themes[0].file), "utf8"));
      t.eq(theme.colors, { "editor.foreground": "#c0ffee", "editor.background": "#101820" });
      t.eq(theme.tokenColors.map((x) => x.scope), ["comment", "keyword"]);
      t.eq(theme.type, "dark");
      t.eq(theme.include, undefined);
      t.eq(fs.readFileSync(path.join(r.path, "LICENSE.txt"), "utf8"), "MIT License\n\nCopyright (c) Acme\n");
      t.ok(!fs.existsSync(path.join(r.path, "out")), "the VS Code code is not copied");
      } finally {
        await t.page(async () => { for (const x of app.extensions.list()) await app.extensions.drop(x.id); return true; });
      }
    },
  },
  {
    name: "a .vsix with only code, a pack of other extensions, or a file that is not a .vsix is refused with the reason",
    async run(t) {
      const dir = t.dir("vsix-bad", {});
      const write = (name, content) => { const p = path.join(dir, name); fs.writeFileSync(p, content); return p; };
      const code = write("runner.vsix", zip({ "extension/package.json": JSON.stringify({ name: "runner", publisher: "acme", displayName: "Runner", version: "1.0.0", main: "./out/main.js", contributes: { commands: [{ command: "run.it", title: "Run" }] } }), "extension/out/main.js": "" }));
      const pack = write("pack.vsix", zip({ "extension/package.json": JSON.stringify({ name: "pack", publisher: "acme", displayName: "Pack", version: "1.0.0", extensionPack: ["acme.one", "acme.two"] }) }));
      const notZip = write("broken.vsix", "this is not a zip file at all\n");
      const cooperZip = write("cooper.vsix", zip({ "cooper-extension.json": "{}" }));
      const r = await t.page(async (paths) => {
        const out = {};
        for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        for (const [k, p] of Object.entries(paths)) out[k] = await app.extensions.addVsix(p, { throw: true }).then(() => "added", (e) => String(e?.message || e));
        out.list = app.extensions.list().length;
        return out;
      }, { code, pack, notZip, cooperZip });
      t.eq(r.code, "Nothing to add from Runner: Cooper takes languages, colouring, colour themes and snippets from a VS Code extension, and this one has none. What it has instead is not supported: its code (out/main.js), which only runs in VS Code, 1 command");
      t.eq(r.pack, "Nothing to add from Pack: it is only a pack of other extensions: acme.one, acme.two. Add each one's .vsix by itself");
      t.eq(r.notZip, "This file is not a VS Code extension (.vsix): it is not a ZIP file");
      t.eq(r.cooperZip, "This ZIP holds a Cooper extension: unpack it and add its folder");
      t.eq(r.list, 0);
    },
  },
  {
    name: "the assistant adds a .vsix from the open folder after you approve it, and tells you what was left out",
    async run(t) {
      const dir = t.dir("vsix-ai", { "README.md": "hen\n" });
      fs.writeFileSync(path.join(dir, "hen.vsix"), henVsix("2.1.0"));
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("install_vsix", { path: "hen.vsix" })] },
        { blocks: [reply.text("Added. Its commands do not work in Cooper.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          const done = app.aiChat.send("add the hen.vsix in this folder");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.ask = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await done;
          out.list = app.extensions.list().map((x) => x.id + "@" + x.manifest.version);
          await app.extensions.drop("acme.hen-lang");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/Add VS Code extension/.test(r.ask) && /Hen Language 2\.1\.0 · adds 1 language, 2 embedded grammars, 1 theme, 1 snippet file · not added: its code/.test(r.ask), r.ask);
      t.eq(r.list, ["acme.hen-lang@2.1.0"]);
      const reqs = t.ai.claudeRequests();
      t.ok(reqs[0].body.tools.some((x) => x.name === "install_vsix"), "the tool is offered");
      const result = reqs[1].body.messages.at(-1).content[0];
      t.ok(!result.is_error && /^Added Hen Language as the Cooper extension acme\.hen-lang · it adds 1 language/.test(result.content) && /Its themes are in Settings → Editor theme: Barn Night VS\./.test(result.content) && /Not added \(tell the user\): its code \(out\/extension\.js\), which only runs in VS Code/.test(result.content), result.content);
    },
  },
];
