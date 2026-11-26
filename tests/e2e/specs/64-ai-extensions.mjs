import { reply } from "../fakeai.mjs";

const manifest = (extra) => JSON.stringify({ name: "barn-lang", displayName: "Barn", version: "0.3.0", languages: [{ id: "barn", extensions: [".barn"], grammar: "syntaxes/barn.json" }], snippets: [{ language: "barn", file: "snippets/barn.json" }], ...extra });
const GOOD = {
  "cooper-extension.json": manifest(),
  "syntaxes/barn.json": JSON.stringify({ line: "//", keywords: ["moo", "oink"], strings: ['"'] }),
  "snippets/barn.json": JSON.stringify({ Moo: { prefix: "moo", body: "moo ${1:cow}" } }),
};
const BROKEN = { "cooper-extension.json": GOOD["cooper-extension.json"], "snippets/barn.json": GOOD["snippets/barn.json"] };

async function fresh(t, dir, mode) {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    for (const x of app.extensions.list()) await app.extensions.drop(x.id);
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

const lastResult = (req) => req.body.messages[req.body.messages.length - 1].content[0];

export default [
  {
    name: "the assistant reads the extension guide, writes an extension, gets told what is wrong, fixes it and installs it after the user approves",
    async run(t) {
      const dir = t.dir("ai-ext", { "README.md": "barn\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.tool("extension_guide", {})] },
        { blocks: [reply.tool("install_extension", { name: "barn-lang", files: BROKEN })] },
        { blocks: [reply.tool("install_extension", { name: "barn-lang", files: GOOD })] },
        { blocks: [reply.text("The Barn extension is installed.")] },
      );
      const r = await t.page(async ({ dir }) => {
        const out = {};
        try {
          const done = app.aiChat.send("make me an extension for .barn files");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.firstAsk = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await done;
          out.list = app.extensions.list().map((x) => x.id + "@" + x.manifest.version);
          await app.fsx.writeText(dir + "/farm.barn", "moo \"hay\"\n");
          await app.openFile(dir + "/farm.barn");
          out.lang = editor.getModel().getLanguageId();
          out.tokens = monaco.editor.tokenize("moo \"x\" // c", "barn")[0].map((x) => x.type).join(",");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      const reqs = t.ai.claudeRequests();
      t.ok(["extension_guide", "list_extensions", "install_extension", "remove_extension"].every((n) => reqs[0].body.tools.some((x) => x.name === n)), "tools offered");
      t.ok(/cooper-extension\.json/.test(lastResult(reqs[1]).content) && /languageServers/.test(lastResult(reqs[1]).content), "guide");
      const broken = lastResult(reqs[2]);
      t.eq(broken.is_error, true);
      t.ok(/syntaxes\/barn\.json is missing/.test(broken.content), broken.content);
      const good = lastResult(reqs[3]);
      t.ok(!good.is_error && /Installed barn-lang/.test(good.content) && /Everything loaded/.test(good.content), good.content);
      t.ok(/Install extension/.test(r.firstAsk) && /adds 1 language, 1 snippet file/.test(r.firstAsk), r.firstAsk);
      t.eq(r.list, ["barn-lang@0.3.0"]);
      t.eq(r.lang, "barn");
      t.ok(/keyword/.test(r.tokens) && /string/.test(r.tokens) && /comment/.test(r.tokens), r.tokens);
    },
  },
  {
    name: "in Full control the assistant still has to ask before installing an extension that runs a program, and lists and removes extensions on its own",
    async run(t) {
      const dir = t.dir("ai-ext-full", { "README.md": "x\n" });
      await fresh(t, dir, "full");
      const withProgram = { ...GOOD, "cooper-extension.json": manifest({ formatters: [{ languages: ["barn"], command: "${extensionPath}/bin/fmt" }] }), "bin/fmt": "#!/bin/sh\ncat\n" };
      t.ai.state.claude.push(
        { blocks: [reply.tool("install_extension", { name: "barn-lang", files: withProgram })] },
        { blocks: [reply.tool("install_extension", { name: "barn-lang", files: GOOD })] },
        { blocks: [reply.tool("list_extensions", {})] },
        { blocks: [reply.tool("remove_extension", { name: "barn-lang" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          const done = app.aiChat.send("set up barn files");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.ask = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
          out.always = !!document.querySelector("#panel-ai .ai-approve .ai-always");
          document.querySelector("#panel-ai .ai-approve .modal-btn:not(.primary)").click();
          await done;
          out.pendingAfter = app.aiChat.state().pending;
          out.list = app.extensions.list().length;
          app.addons.show();
          await __t.until(() => [...document.querySelectorAll("#panel-addons .ext-bar button")].some((b) => b.textContent === "Create with AI…"), 10000);
          [...document.querySelectorAll("#panel-addons .ext-bar button")].find((b) => b.textContent === "Create with AI…").click();
          await __t.sleep(200);
          out.input = document.querySelector("#panel-ai textarea")?.value || "";
        } catch (e) {
          out.error = String(e?.message || e);
        }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/runs .*bin\/fmt/.test(r.ask), r.ask);
      t.eq(r.always, false);
      const reqs = t.ai.claudeRequests();
      t.ok(/declined/.test(lastResult(reqs[1]).content), lastResult(reqs[1]).content);
      t.ok(/Installed barn-lang/.test(lastResult(reqs[2]).content), lastResult(reqs[2]).content);
      const listed = JSON.parse(lastResult(reqs[3]).content);
      t.eq(listed.map((x) => [x.name, x.loaded, x.adds]), [["barn-lang", true, "1 language, 1 snippet file"]]);
      t.ok(/Removed the barn-lang extension/.test(lastResult(reqs[4]).content), lastResult(reqs[4]).content);
      t.eq(r.pendingAfter, 0);
      t.eq(r.list, 0);
      t.eq(r.input, "Make a Cooper extension that ");
    },
  },
];
