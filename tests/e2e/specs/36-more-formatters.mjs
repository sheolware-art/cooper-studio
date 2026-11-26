import fs from "node:fs";
import path from "node:path";

const fmt = async ({ dir, file, before }) => {
  await __t.openFolder(dir);
  await app.openFile(dir + "/" + file);
  await app.formatters.available();
  await __t.until(() => app.canFormat(), 5000);
  app.formatCode();
  await __t.until(() => editor.getModel().getValue() !== before, 10000);
  const text = editor.getModel().getValue();
  await app.saveFile();
  return text;
};

export default [
  {
    name: "rustfmt formats Rust with the edition from Cargo.toml",
    needs: ["rustfmt"],
    async run(t) {
      const home = path.join(path.dirname(t.downloads), "home");
      const os = await import("node:os");
      for (const d of [".rustup", ".cargo"]) {
        const real = path.join(os.homedir(), d);
        const link = path.join(home, d);
        if (fs.existsSync(link) && !fs.lstatSync(link).isSymbolicLink() && !fs.readdirSync(link).length) fs.rmdirSync(link);
        if (fs.existsSync(real) && !fs.existsSync(link)) fs.symlinkSync(real, link);
      }
      const before = "fn main(){let x=1;println!(\"{}\",x);}\n";
      const dir = t.dir("rf", { "Cargo.toml": "[package]\nname = \"x\"\nedition = \"2021\"\n", "src/main.rs": before });
      const text = await t.page(fmt, { dir, file: "src/main.rs", before }, 30000);
      t.eq(text, "fn main() {\n    let x = 1;\n    println!(\"{}\", x);\n}\n");
    },
  },
  {
    name: "clang-format, google-java-format and ktlint install as add-ons, and project ESLint fills Problems",
    needs: ["python3", "node"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("google-java-format")) t.skip("google-java-format is already on this computer");
      const stage = t.dir("cf-stage", { "clang_format/data/bin/clang-format": "#!/bin/sh\ncat >/dev/null\nprintf 'int main(void) {\\n  return 0;\\n}\\n'\n" });
      fs.chmodSync(path.join(stage, "clang_format/data/bin/clang-format"), 0o755);
      const whl = path.join(t.downloads, "clang-format-test.whl");
      fs.rmSync(whl, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor d, _, fs in os.walk(sys.argv[2]):\n    for f in fs:\n        p = os.path.join(d, f)\n        z.write(p, os.path.relpath(p, sys.argv[2]))\nz.close()", whl, stage]);
      t.write(path.join(t.downloads, "google-java-format-test"), "#!/bin/sh\ncat >/dev/null\nprintf 'class A {}\\n'\n");
      t.write(path.join(t.downloads, "ktlint-test"), "jar");
      const dir = t.dir("mf", {
        "a.c": "int main(void){return 0;}\n",
        "A.java": "class   A{}\n",
        "app.js": "var x = 1\n",
        "node_modules/eslint/bin/eslint.js": "const f = process.argv[process.argv.length - 1];\nconsole.log(JSON.stringify([{ filePath: f, messages: [{ line: 1, column: 1, endLine: 1, endColumn: 4, severity: 2, message: \"Unexpected var, use let or const instead.\", ruleId: \"no-var\" }] }]));\n",
      });
      const r = await t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          for (const id of ["clang-format", "google-java-format", "ktlint"]) await invoke("tool_install", { id, channel: new window.__TAURI__.core.Channel() });
          document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
          const st = await invoke("tools_status");
          out.ktlint = st.launch.ktlint;
          out.clang = st.launch["clang-format"]?.command;
          await __t.openFolder(dir);
          for (const [file, key] of [["a.c", "c"], ["A.java", "java"]]) {
            await app.openFile(dir + "/" + file);
            const before = editor.getModel().getValue();
            await app.formatters.available();
            await __t.until(() => app.canFormat(), 5000);
            app.formatCode();
            await __t.until(() => editor.getModel().getValue() !== before, 10000);
            out[key] = editor.getModel().getValue();
            await app.saveFile();
          }
          await app.openFile(dir + "/app.js");
          await __t.until(() => monaco.editor.getModelMarkers({ owner: "eslint", resource: editor.getModel().uri }).length, 10000);
          out.eslint = monaco.editor.getModelMarkers({ owner: "eslint", resource: editor.getModel().uri }).map((m) => m.message + "@" + m.startLineNumber + ":" + m.startColumn + "/" + m.severity);
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of ["clang-format", "google-java-format", "ktlint"]) await invoke("tool_remove", { id }).catch(() => {});
          document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
        }
        return out;
      }, { dir }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(["int main(void) {\n  return 0;\n}\n", "int main(void) { return 0; }\n"].includes(r.c), JSON.stringify(r.c));
      t.ok(/[\\/]tools[\\/]clang-format[\\/]clang_format[\\/]data[\\/]bin[\\/]clang-format$/.test(r.clang || ""), r.clang);
      t.eq(r.java, "class A {}\n");
      t.eq(r.eslint, ["Unexpected var, use let or const instead. (no-var)@1:1/8"]);
      t.ok(/java$/.test(r.ktlint?.command || ""), JSON.stringify(r.ktlint));
      t.eq(r.ktlint?.args?.[0], "-jar");
      t.ok(/[\\/]tools[\\/]ktlint[\\/]ktlint\.jar$/.test(r.ktlint?.args?.[1] || ""), JSON.stringify(r.ktlint));
    },
  },
];
