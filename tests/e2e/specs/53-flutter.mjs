import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

export default [
  {
    name: "the Flutter add-on installs, and Flutter projects get the Dart server from Flutter's own SDK",
    needs: ["tar", "xz"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("flutter") || t.has("dart")) t.skip("flutter or dart is already on this computer");
      const log = path.join(t.downloads, "flutter-log.jsonl");
      fs.rmSync(log, { force: true });
      const fake = path.join(t.downloads, "flutter-fake-lsp.js");
      fs.writeFileSync(fake, FAKE);
      const stage = t.dir("flutter-stage", {});
      t.write(path.join(stage, "flutter", "bin", "flutter"), "#!/bin/sh\necho 'Flutter 9.9.9'\n");
      t.write(path.join(stage, "flutter", "bin", "dart"), `#!/bin/sh\nFAKE_NAME=flutter-dart FAKE_LOG=${JSON.stringify(log)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)}\n`);
      t.write(path.join(stage, "flutter", "version"), "9.9.9\n");
      for (const f of ["flutter", "dart"]) fs.chmodSync(path.join(stage, "flutter", "bin", f), 0o755);
      const out = path.join(t.downloads, "flutter-test.tar.xz");
      fs.rmSync(out, { force: true });
      t.sh("tar", ["-cJf", out, "-C", stage, "flutter"]);
      const dir = t.dir("flutter-proj", {
        "app/pubspec.yaml": "name: app\ndependencies:\n  flutter:\n    sdk: flutter\n", "app/lib/main.dart": "void main() {}\n",
        "plain/pubspec.yaml": "name: plain\n", "plain/bin/plain.dart": "void main() {}\n",
      });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          await invoke("tool_remove", { id: "flutter" }).catch(() => {});
          out.installed = await app.addons.installServer("flutter");
          out.launch = !!(await invoke("tools_status")).launch?.flutter;
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/app/lib/main.dart");
          const uri = editor.getModel().uri;
          await __t.until(() => monaco.editor.getModelMarkers({ resource: uri }).some((m) => m.message === "from flutter-dart lang=dart"), 20000);
          out.app = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
          await app.openFile(dir + "/plain/bin/plain.dart");
          await __t.sleep(2500);
          out.plain = monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).map((m) => m.message).join("|");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
          await invoke("tool_remove", { id: "flutter" }).catch(() => {});
        }
        return out;
      }, { dir }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.launch, true);
      t.eq(r.app, "from flutter-dart lang=dart");
      t.eq(r.plain, "");
    },
  },
];
