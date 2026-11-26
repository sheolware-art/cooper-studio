import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "Ruff formats Python on Format and lists its findings in Problems",
    needs: ["ruff"],
    async run(t) {
      const dir = t.dir("py", { "app.py": "import os\nx = {  'a':1 }\nprint( x )\n" });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        await __t.openFolder(dir);
        await app.openFile(dir + "/app.py");
        await app.formatters.available();
        await __t.until(() => app.canFormat(), 5000);
        app.formatCode();
        await __t.until(() => editor.getModel().getValue() !== "import os\nx = {  'a':1 }\nprint( x )\n", 10000);
        out.text = editor.getModel().getValue();
        await __t.until(() => monaco.editor.getModelMarkers({ owner: "ruff" }).length, 10000);
        out.markers = monaco.editor.getModelMarkers({ owner: "ruff" }).map((m) => m.message + "@" + m.startLineNumber);
        await app.saveFile();
        return out;
      }, { dir }, 40000);
      t.eq(r.text, "import os\n\nx = {\"a\": 1}\nprint(x)\n");
      t.ok(r.markers.some((m) => /^F401 .*os.*@1$/.test(m)), JSON.stringify(r.markers));
    },
  },
  {
    name: "shfmt and ShellCheck add-ons format and check shell scripts",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("shfmt") || t.has("shellcheck")) t.skip("shfmt or shellcheck is already on this computer");
      const shfmt = path.join(t.downloads, "shfmt-test");
      t.write(shfmt, "#!/bin/sh\ncat >/dev/null\necho 'echo \"formatted by shfmt\"'\n");
      const stage = t.dir("sc-stage", {});
      const sc = path.join(stage, "shellcheck-test", "shellcheck");
      t.write(sc, `#!/bin/sh\nfor a; do f="$a"; done\nprintf '{"comments":[{"file":"%s","line":1,"endLine":1,"column":6,"endColumn":8,"level":"warning","code":2086,"message":"Double quote to prevent globbing."}]}' "$f"\n`);
      fs.chmodSync(sc, 0o755);
      fs.rmSync(path.join(t.downloads, "shellcheck-test.tar.gz"), { force: true });
      t.sh("tar", ["-czf", path.join(t.downloads, "shellcheck-test.tar.gz"), "-C", stage, "shellcheck-test"]);
      const dir = t.dir("sh", { "run.sh": "echo  $1\n" });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          app.addons.show("tool-shfmt");
          for (const id of ["shfmt", "shellcheck"]) {
            const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"]');
            await __t.until(() => [...(card()?.querySelectorAll("button") || [])].some((b) => b.textContent === "Install"), 10000);
            [...card().querySelectorAll("button")].find((b) => b.textContent === "Install").click();
            await __t.until(() => /^Ready/.test(card().querySelector(".ai-card-status").textContent), 20000);
          }
          await __t.openFolder(dir);
          await app.openFile(dir + "/run.sh");
          await __t.until(() => app.canFormat(), 5000);
          app.formatCode();
          await __t.until(() => /formatted by shfmt/.test(editor.getModel().getValue()), 10000);
          out.text = editor.getModel().getValue();
          await app.saveFile();
          await __t.until(() => monaco.editor.getModelMarkers({ owner: "shellcheck" }).length, 10000);
          out.markers = monaco.editor.getModelMarkers({ owner: "shellcheck" }).map((m) => m.message + "@" + m.startLineNumber + ":" + m.startColumn + "-" + m.endColumn + "/" + m.severity);
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await invoke("tool_remove", { id: "shfmt" }).catch(() => {});
          await invoke("tool_remove", { id: "shellcheck" }).catch(() => {});
          document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.text, 'echo "formatted by shfmt"\n');
      t.eq(r.markers, ["SC2086 Double quote to prevent globbing.@1:6-8/4"]);
    },
  },
  {
    name: "typos lists misspellings in Problems and the Python add-on installs as a private copy",
    needs: ["tar"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("typos")) t.skip("typos is already on this computer");
      const stage = t.dir("typos-stage", {});
      const ty = path.join(stage, "typos");
      t.write(ty, `#!/bin/sh\nfor a; do f="$a"; done\nprintf '{"type":"typo","path":"%s","line_num":2,"byte_offset":4,"typo":"teh","corrections":["the"]}\\n' "$f"\n`);
      fs.chmodSync(ty, 0o755);
      fs.rmSync(path.join(t.downloads, "typos-test.tar.gz"), { force: true });
      t.sh("tar", ["-czf", path.join(t.downloads, "typos-test.tar.gz"), "-C", stage, "typos"]);
      const pyStage = t.dir("python-stage", {});
      const py = path.join(pyStage, "python", "bin", "python3");
      t.write(py, "#!/bin/sh\necho 'Python 3.99.0'\n");
      fs.chmodSync(py, 0o755);
      fs.rmSync(path.join(t.downloads, "python-test.tar.gz"), { force: true });
      t.sh("tar", ["-czf", path.join(t.downloads, "python-test.tar.gz"), "-C", pyStage, "python"]);
      const dir = t.dir("ty", { "readme.txt": "first line\nall teh things\n" });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          await invoke("tool_install", { id: "typos", channel: new window.__TAURI__.core.Channel() });
          document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
          await __t.openFolder(dir);
          await app.openFile(dir + "/readme.txt");
          await __t.until(() => monaco.editor.getModelMarkers({ owner: "typos" }).length, 10000);
          out.markers = monaco.editor.getModelMarkers({ owner: "typos", resource: editor.getModel().uri }).map((m) => m.message + "@" + m.startLineNumber + ":" + m.startColumn + "-" + m.endColumn);
          await invoke("tool_install", { id: "python", channel: new window.__TAURI__.core.Channel() });
          const st = await invoke("tools_status");
          out.python = st.launch.python3?.command;
          out.group = st.servers.find((s) => s.id === "python").group;
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          await invoke("tool_remove", { id: "typos" }).catch(() => {});
          await invoke("tool_remove", { id: "python" }).catch(() => {});
          document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.markers, ['"teh" should be "the"@2:5-8']);
      t.ok(/[\\/]tools[\\/]python[\\/]python[\\/]bin[\\/]python3$/.test(r.python || ""), r.python);
      t.eq(r.group, "other");
    },
  },
];
