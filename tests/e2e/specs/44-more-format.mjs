import fs from "node:fs";
import path from "node:path";

async function withPath(t, bin, fn) {
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  await t.app.stop();
  await t.app.start();
  try {
    return await fn();
  } finally {
    process.env.PATH = old;
    await t.app.stop();
    await t.app.start();
  }
}

async function formatFile(t, dir, file) {
  return t.page(async ({ dir, file }) => {
    await __t.openFolder(dir);
    await app.openFile(dir + "/" + file);
    await app.formatters.available();
    await __t.until(() => app.canFormat(), 8000);
    const before = editor.getModel().getValue();
    app.formatCode();
    await __t.until(() => editor.getModel().getValue() !== before, 10000);
    const text = editor.getModel().getValue();
    await __t.closeAll();
    return { text, lang: editor.getModel()?.getLanguageId?.() };
  }, { dir, file }, 40000);
}

export default [
  {
    name: "the StyLua add-on installs and formats Lua",
    needs: ["python3"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("stylua")) t.skip("stylua is already on this computer");
      const stage = t.dir("stylua-stage", {});
      t.write(path.join(stage, "stylua"), "#!/bin/sh\ncat >/dev/null\necho \"local x = 1 -- stylua $1 $3\"\n");
      fs.chmodSync(path.join(stage, "stylua"), 0o755);
      const zip = path.join(t.downloads, "stylua-test.zip");
      fs.rmSync(zip, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\ni = zipfile.ZipInfo.from_file(sys.argv[2], 'stylua')\nz.writestr(i, open(sys.argv[2], 'rb').read())\nz.close()", zip, path.join(stage, "stylua")]);
      const dir = t.dir("lua", { "main.lua": "local   x=1\n" });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          app.addons.show("tool-stylua");
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-stylua"]');
          await __t.until(() => [...(card()?.querySelectorAll("button") || [])].some((b) => b.textContent === "Install"), 10000);
          out.title = card().querySelector(".ai-card-title")?.textContent || card().textContent.slice(0, 60);
          [...card().querySelectorAll("button")].find((b) => b.textContent === "Install").click();
          await __t.until(() => /^Ready/.test(card().querySelector(".ai-card-status").textContent), 20000);
          await __t.openFolder(dir);
          await app.openFile(dir + "/main.lua");
          await app.formatters.available();
          await __t.until(() => app.canFormat(), 8000);
          app.formatCode();
          await __t.until(() => /stylua/.test(editor.getModel().getValue()), 10000);
          out.text = editor.getModel().getValue();
          await __t.closeAll();
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await invoke("tool_remove", { id: "stylua" }).catch(() => {});
          document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/Lua formatter/.test(r.title), r.title);
      t.eq(r.text, "local x = 1 -- stylua --stdin-filepath -\n");
    },
  },
  {
    name: "Prettier formats Vue and Svelte files",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      if (t.has("prettier")) t.skip("prettier is already on this computer");
      const bin = t.dir("prettier-bin", {});
      t.write(path.join(bin, "prettier"), "#!/bin/sh\ncat >/dev/null\necho \"<!-- prettier $* -->\"\n");
      fs.chmodSync(path.join(bin, "prettier"), 0o755);
      const dir = t.dir("web", { "App.vue": "<template><div/></template>\n", "Card.svelte": "<div></div>\n" });
      const r = await withPath(t, bin, async () => ({ vue: await formatFile(t, dir, "App.vue"), svelte: await formatFile(t, dir, "Card.svelte") }));
      t.eq(r.vue.text, "<!-- prettier --stdin-filepath " + path.join(dir, "App.vue") + " -->\n");
      t.eq(r.svelte.text, "<!-- prettier --stdin-filepath " + path.join(dir, "Card.svelte") + " -->\n");
    },
  },
];
