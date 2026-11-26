import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

const FILES = {
  "main.tf": ["hcl", "variable \"region\" {\n  default = true\n}\n", /keyword|^type|constant/],
  "prod.tfvars": ["hcl", "region = \"eu\"\n", /string/],
  "default.nix": ["nix", "let x = 1; in { a = \"v${x}\"; } # note\n", /keyword/],
  "query.sql": ["sql", "SELECT id FROM hens;\n", /keyword/],
  "api.proto": ["proto", "syntax = \"proto3\";\nmessage Hen { string name = 1; }\n", /keyword/],
  "schema.graphql": ["graphql", "type Hen { name: String }\n", /keyword/],
};

const SERVERS = { "main.tf": ["terraform-ls", "terraform"], "prod.tfvars": ["terraform-ls", "terraform-vars"], "default.nix": ["nil", "nix"], "query.sql": ["sqls", "sql"], "api.proto": ["protols", "proto"], "schema.graphql": ["graphql-lsp", "graphql"] };

async function withPath(t, bin, fn) {
  const old = process.env.PATH;
  const rc = path.join(path.dirname(t.downloads), "home", ".bashrc");
  const rcText = fs.readFileSync(rc, "utf8");
  process.env.PATH = bin + path.delimiter + old;
  fs.writeFileSync(rc, rcText + "export PATH=" + JSON.stringify(bin) + ":$PATH\n");
  await t.app.stop();
  await t.app.start();
  try {
    return await fn();
  } finally {
    process.env.PATH = old;
    fs.writeFileSync(rc, rcText);
    await t.app.stop();
    await t.app.start();
  }
}

export default [
  {
    name: "Terraform, Nix, SQL, Protobuf and GraphQL files get their language and colouring",
    async run(t) {
      const dir = t.dir("langs3", Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])));
      const r = await t.page(async ({ dir, files }) => {
        await __t.openFolder(dir);
        const out = {};
        for (const [file, [, text, want]] of Object.entries(files)) {
          await app.openFile(dir + "/" + file);
          const id = editor.getModel().getLanguageId();
          const re = new RegExp(want);
          await __t.until(() => monaco.editor.tokenize(text, id).flat().some((tk) => re.test(tk.type)), 5000);
          out[file] = id + ":" + monaco.editor.tokenize(text, id).flat().some((tk) => re.test(tk.type));
        }
        const nix = monaco.editor.tokenize("a = \"v${x}\"; # note", "nix")[0].map((tk) => tk.type);
        out.nixComment = nix.some((x) => /comment/.test(x));
        out.nixInterp = nix.some((x) => /delimiter/.test(x));
        await __t.closeAll();
        return out;
      }, { dir, files: Object.fromEntries(Object.entries(FILES).map(([f, [l, t2, re]]) => [f, [l, t2, re.source]])) }, 40000);
      for (const [file, [lang]] of Object.entries(FILES)) t.eq(r[file], lang + ":true", file);
      t.eq(r.nixComment, true);
      t.eq(r.nixInterp, true);
    },
  },
  {
    name: "each file reaches its language server with the right language id, and a plain .hcl file stays away from terraform-ls",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const cmds = [...new Set(Object.values(SERVERS).map(([c]) => c))];
      for (const cmd of cmds) if (t.has(cmd)) t.skip(cmd + " is already on this computer");
      const bin = t.dir("langs3-bin", { "fake-lsp.js": FAKE });
      for (const cmd of cmds) {
        t.write(path.join(bin, cmd), `#!/bin/sh\nFAKE_NAME=${cmd} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
        fs.chmodSync(path.join(bin, cmd), 0o755);
      }
      const dir = t.dir("langs3-lsp", { ...Object.fromEntries(Object.entries(FILES).map(([f, [, text]]) => [f, text])), "plain.hcl": "a = 1\n" });
      const r = await withPath(t, bin, () => t.page(async ({ dir, servers }) => {
        const out = {};
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          for (const [file, [cmd, lang]] of Object.entries(servers)) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            const want = "from " + cmd + " lang=" + lang;
            await __t.until(() => monaco.editor.getModelMarkers({ resource: uri }).some((m) => m.message === want), 20000);
            out[file] = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
          }
          await app.openFile(dir + "/plain.hcl");
          await __t.sleep(2500);
          out.plain = monaco.editor.getModelMarkers({ resource: editor.getModel().uri }).map((m) => m.message).join("|");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir, servers: SERVERS }, 120000));
      t.eq(r.error, undefined, JSON.stringify(r));
      for (const [file, [cmd, lang]] of Object.entries(SERVERS)) t.eq(r[file], "from " + cmd + " lang=" + lang, file);
      t.eq(r.plain, "");
    },
  },
  {
    name: "terraform-ls installs from HashiCorp's releases, sqls and protols from GitHub, and the GraphQL server from npm",
    needs: ["python3", "tar", "npm"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      for (const c of ["terraform-ls", "sqls", "protols", "graphql-lsp"]) if (t.has(c)) t.skip(c + " is already on this computer");
      const stage = t.dir("langs3-stage", {});
      const zip = (name, file) => {
        const out = path.join(t.downloads, name);
        fs.rmSync(out, { force: true });
        t.sh("python3", ["-I", "-c", "import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1], 'w')\ni = zipfile.ZipInfo.from_file(sys.argv[2], sys.argv[3])\nz.writestr(i, open(sys.argv[2], 'rb').read())\nz.close()", out, path.join(stage, file), file]);
      };
      for (const c of ["terraform-ls", "sqls", "protols"]) {
        t.write(path.join(stage, c), "#!/bin/sh\necho " + c + " 9.9.9\n");
        fs.chmodSync(path.join(stage, c), 0o755);
      }
      zip("terraform-ls-test.zip", "terraform-ls");
      zip("sqls-test.zip", "sqls");
      const tgz = path.join(t.downloads, "protols-test.tar.gz");
      fs.rmSync(tgz, { force: true });
      t.sh("tar", ["-czf", tgz, "-C", stage, "protols"]);
      const pkg = t.dir("pack-graphql", { "package/package.json": JSON.stringify({ name: "graphql-language-service-cli", version: "9.9.9", bin: { "graphql-lsp": "bin/graphql.js" } }), "package/bin/graphql.js": "console.log('graphql-lsp');\n" });
      const gtgz = path.join(t.downloads, "graphql-language-service-cli.tgz");
      fs.rmSync(gtgz, { force: true });
      t.sh("tar", ["-czf", gtgz, "-C", pkg, "package"]);
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        const ids = ["terraform-ls", "sqls", "protols", "graphql-lsp"];
        const out = {};
        try {
          for (const id of ids) {
            await invoke("tool_remove", { id }).catch(() => {});
            out[id] = await app.addons.installServer(id);
          }
          const st = await invoke("tools_status");
          out.launch = ids.map((c) => !!st.launch?.[c]);
          out.kind = st.servers?.find?.((s) => s.id === "terraform-ls")?.kind || "";
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of ids) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.launch, [true, true, true, true]);
      t.eq(r.kind, "hashicorp");
    },
  },
];
