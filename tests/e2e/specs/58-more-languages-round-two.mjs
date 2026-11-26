import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

const FILES = {
  "pkg.lisp": ["commonlisp", "(defun hi () nil) ; note\n", /keyword/],
  "init.el": ["elisp", "(defun hi () (interactive) nil)\n", /keyword/],
  "rules.pro": ["prolog", "parent(X, Y) :- father(X, Y).\n", /keyword|variable/],
  "pay.cob": ["cobol", "       IDENTIFICATION DIVISION.\n       PROGRAM-ID. PAY.\n", /keyword/],
  "Main.hx": ["haxe", "class Main { static function main() {} }\n", /keyword/],
  "app.vala": ["vala", "public class App : Object { }\n", /keyword/],
  "hello.raku": ["raku", "my $x = 1;\nsay $x;\n", /keyword/],
  "sum.awk": ["awk", "BEGIN { total = 0 }\n{ total += $1 }\n", /keyword|type/],
  "main.ha": ["hare", "export fn main() void = { return; };\n", /keyword/],
  "main.roc": ["roc", "app [main] { pf: platform \"x\" }\n", /keyword/],
  "conf.jsonnet": ["jsonnet", "local x = 1;\n{ a: x }\n", /keyword/],
  "schema.cue": ["cue", "package app\nport: int\n", /keyword/],
  "config.kdl": ["kdl", "node true\n", /keyword/],
  "app.pkl": ["pkl", "amends \"base.pkl\"\nname: String = \"x\"\n", /keyword/],
  "conf.dhall": ["dhall", "let x = 1 in x\n", /keyword/],
  "api.thrift": ["thrift", "service Api { void ping() }\n", /keyword/],
  "schema.capnp": ["capnp", "struct Person { name @0 :Text; }\n", /keyword/],
  "page.j2": ["jinja", "{% for x in items %}{{ x }}{% endfor %}\n", /keyword/],
  "graph.dot": ["dot", "digraph G { a -> b }\n", /keyword/],
  "flow.mmd": ["mermaid", "graph TD\n  A --> B\n", /keyword/],
  "seq.puml": ["plantuml", "@startuml\nactor User\n@enduml\n", /keyword/],
  "README.adoc": ["asciidoc", "= Title\n\nText\n", /keyword/],
  "notes.org": ["org", "* TODO Task\n", /keyword/],
  "config.fish": ["fish", "function hi\n  echo hi\nend\n", /keyword/],
  "script.nu": ["nushell", "def hi [] { echo hi }\n", /keyword/],
  "login.feature": ["gherkin", "Feature: Login\n  Scenario: ok\n    Given a user\n", /keyword/],
  ".env": ["dotenv", "export API_URL=http://x\n", /variable|keyword/],
  ".gitignore": ["ignore", "node_modules\n!keep\n# note\n", /comment|keyword/],
  ".editorconfig": ["ini", "[*]\nindent_size = 2\n", /type|key|keyword|delimiter/],
};

const SERVERS = [
  ["conf.jsonnet", "jsonnet-language-server", "jsonnet"],
  ["config.fish", "fish-lsp", "fish"],
  ["script.nu", "nu", "nushell"],
  ["graph.dot", "dot-language-server", "dot"],
  ["login.feature", "cucumber-language-server", "cucumber"],
  ["sum.awk", "awk-language-server", "awk"],
  ["app.vala", "vala-language-server", "vala"],
  ["schema.cue", "cue", "cue"],
  ["main.roc", "roc_language_server", "roc"],
  ["conf.dhall", "dhall-lsp-server", "dhall"],
  ["Main.hx", "haxe-language-server", "haxe"],
];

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
    name: "twenty-nine more file types, including .env, .gitignore and .editorconfig, get their language and colouring",
    async run(t) {
      const dir = t.dir("round2-colour", Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])));
      const r = await t.page(async ({ dir, files }) => {
        await __t.openFolder(dir);
        const out = {};
        for (const [file, [, text, want]] of Object.entries(files)) {
          await app.openFile(dir + "/" + file);
          const id = editor.getModel().getLanguageId();
          const re = new RegExp(want);
          await __t.until(() => monaco.editor.tokenize(text, id).flat().some((tk) => re.test(tk.type)), 4000).catch(() => {});
          out[file] = id + ":" + monaco.editor.tokenize(text, id).flat().some((tk) => re.test(tk.type));
        }
        await __t.closeAll();
        return out;
      }, { dir, files: Object.fromEntries(Object.entries(FILES).map(([f, [l, x, re]]) => [f, [l, x, re.source]])) }, 90000);
      const bad = Object.entries(FILES).filter(([f, [lang]]) => r[f] !== lang + ":true").map(([f, [lang]]) => f + " → " + r[f] + " (want " + lang + ")");
      t.eq(bad, []);
    },
  },
  {
    name: "the new servers get their files; Helm templates go to helm_ls instead of YAML, and Ansible playbooks get both",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("round2-bin", { "fake-lsp.js": FAKE });
      for (const cmd of new Set([...SERVERS.map(([, c]) => c), "helm_ls", "ansible-language-server", "yaml-language-server"])) {
        t.write(path.join(bin, cmd), `#!/bin/sh\nFAKE_NAME=${cmd} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
        fs.chmodSync(path.join(bin, cmd), 0o755);
      }
      const files = {
        ...Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])),
        "chart/Chart.yaml": "name: app\n", "chart/values.yaml": "replicas: 1\n", "chart/templates/deploy.yaml": "replicas: {{ .Values.replicas }}\n",
        "ops/ansible.cfg": "[defaults]\n", "ops/site.yml": "- hosts: all\n  tasks: []\n",
      };
      const dir = t.dir("round2-lsp", files);
      const r = await withPath(t, bin, () => t.page(async ({ dir, servers }) => {
        const out = {};
        const marks = (uri) => monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.owner + ">" + m.message).sort().join("|");
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          const cases = [...servers.map(([f, c, l]) => [f, ["lsp>from " + c + " lang=" + l]]),
            ["chart/templates/deploy.yaml", ["lsp:helm>from helm_ls lang=helm"]],
            ["chart/values.yaml", ["lsp>from yaml-language-server lang=yaml"]],
            ["ops/site.yml", ["lsp:ansible>from ansible-language-server lang=ansible", "lsp>from yaml-language-server lang=yaml"]]];
          for (const [file, wants] of cases) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            await __t.until(() => wants.every((w) => marks(uri).includes(w)), 15000).catch(() => {});
            await __t.sleep(400);
            out[file] = marks(uri);
          }
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir, servers: SERVERS }, 240000));
      t.eq(r.error, undefined, JSON.stringify(r).slice(0, 300));
      const bad = SERVERS.filter(([file, cmd, lang]) => r[file] !== "lsp>from " + cmd + " lang=" + lang).map(([file]) => file + ": " + r[file]);
      t.eq(bad, []);
      t.eq(r["chart/templates/deploy.yaml"], "lsp:helm>from helm_ls lang=helm");
      t.eq(r["chart/values.yaml"], "lsp>from yaml-language-server lang=yaml");
      t.eq(r["ops/site.yml"], "lsp:ansible>from ansible-language-server lang=ansible|lsp>from yaml-language-server lang=yaml");
    },
  },
  {
    name: "Ansible, Helm, Jsonnet, fish, DOT, Cucumber and AWK servers install as add-ons",
    needs: ["tar", "npm"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      for (const [file, body] of [["helm_ls-test", "#!/bin/sh\necho helm_ls\n"], ["jsonnet-language-server-test", "#!/bin/sh\necho jsonnet\n"]]) {
        const out = path.join(t.downloads, file);
        fs.writeFileSync(out, body);
        fs.chmodSync(out, 0o755);
      }
      const npm = (file, name, bin) => {
        const pkg = t.dir("pack-" + file.replace(/\W/g, ""), { "package/package.json": JSON.stringify({ name, version: "9.9.9", bin: { [bin]: "bin/cli.js" } }), "package/bin/cli.js": "#!/usr/bin/env node\nconsole.log(1);\n" });
        const out = path.join(t.downloads, file);
        fs.rmSync(out, { force: true });
        t.sh("tar", ["-czf", out, "-C", pkg, "package"]);
      };
      npm("ansible-ansible-language-server.tgz", "@ansible/ansible-language-server", "ansible-language-server");
      npm("fish-lsp.tgz", "fish-lsp", "fish-lsp");
      npm("dot-language-server.tgz", "dot-language-server", "dot-language-server");
      npm("cucumber-language-server.tgz", "@cucumber/language-server", "cucumber-language-server");
      npm("awk-language-server.tgz", "awk-language-server", "awk-language-server");
      const ids = ["ansible-language-server", "helm_ls", "jsonnet-language-server", "fish-lsp", "dot-language-server", "cucumber-language-server", "awk-language-server"];
      const r = await t.page(async ({ ids }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = { failed: [] };
        try {
          for (const id of ids) {
            await invoke("tool_remove", { id }).catch(() => {});
            try { await invoke("tool_install", { id, channel: new window.__TAURI__.core.Channel() }); } catch (e) { out.failed.push(id + ": " + String(e?.message || e)); }
          }
          const st = await invoke("tools_status");
          out.missing = ids.filter((c) => !st.launch?.[c]);
        } finally {
          for (const id of ids) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, { ids }, 120000);
      t.eq(r.failed, []);
      t.eq(r.missing, []);
    },
  },
];
