import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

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

export default [
  {
    name: "Angular projects get the Angular language service beside the other servers, with the project's node_modules as probe location",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      if (t.has("ngserver")) t.skip("ngserver is already on this computer");
      const bin = t.dir("ng-bin", { "fake-lsp.js": FAKE });
      const log = path.join(bin, "log.jsonl");
      t.write(path.join(bin, "ngserver"), `#!/bin/sh\nFAKE_NAME=angular FAKE_LOG=${JSON.stringify(log)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))} "$@"\n`);
      fs.chmodSync(path.join(bin, "ngserver"), 0o755);
      const dir = t.dir("ng", {
        "ng/angular.json": "{}\n", "ng/package.json": "{}\n", "ng/src/app.component.html": "<p>{{ title }}</p>\n", "ng/src/app.component.ts": "export class AppComponent { title = 'x'; }\n",
        "plain/package.json": "{}\n", "plain/index.html": "<p>hi</p>\n",
      });
      const r = await withPath(t, bin, () => t.page(async ({ dir }) => {
        const out = {};
        const marks = (uri) => monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.owner + ">" + m.message).join("|");
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          for (const [file, lang] of [["ng/src/app.component.html", "html"], ["ng/src/app.component.ts", "typescript"]]) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            await __t.until(() => marks(uri).includes("lsp:angular>from angular lang=" + lang), 20000);
            out[file] = marks(uri);
          }
          await app.openFile(dir + "/plain/index.html");
          await __t.sleep(2500);
          out.plain = marks(editor.getModel().uri);
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir }, 90000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r["ng/src/app.component.html"], "lsp:angular>from angular lang=html");
      t.eq(r["ng/src/app.component.ts"], "lsp:angular>from angular lang=typescript");
      t.eq(r.plain, "");
      const argv = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find(([, k]) => k === "argv")?.[2] || [];
      t.eq(argv[0], "--stdio");
      t.eq(argv[1], "--tsProbeLocations");
      t.ok(argv[2].split(",").includes(path.join(dir, "ng", "node_modules")), argv[2]);
    },
  },
  {
    name: "the Angular Language Service installs as an add-on",
    needs: ["tar", "npm"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const pkg = t.dir("pack-angular", { "package/package.json": JSON.stringify({ name: "@angular/language-server", version: "9.9.9", bin: { ngserver: "bin/ngserver" } }), "package/bin/ngserver": "#!/usr/bin/env node\nconsole.log(1);\n" });
      const out = path.join(t.downloads, "angular-language-server.tgz");
      fs.rmSync(out, { force: true });
      t.sh("tar", ["-czf", out, "-C", pkg, "package"]);
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        try {
          await invoke("tool_remove", { id: "angular-language-server" }).catch(() => {});
          await invoke("tool_install", { id: "angular-language-server", channel: new window.__TAURI__.core.Channel() });
          const l = (await invoke("tools_status")).launch?.ngserver;
          return { ok: !!l, modules: l?.extra?.modules || "" };
        } catch (e) {
          return { error: String(e?.message || e) };
        } finally {
          await invoke("tool_remove", { id: "angular-language-server" }).catch(() => {});
        }
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.ok, true);
      t.ok(/node_modules$/.test(r.modules), r.modules);
    },
  },
];
