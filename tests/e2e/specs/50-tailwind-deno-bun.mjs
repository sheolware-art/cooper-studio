import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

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

const MAIN_TS = "function topla(a: number, b: number): number {\n  const sonuc = a + b;\n  return sonuc;\n}\nconsole.log('toplam', topla(1, 2));\n";

export default [
  {
    name: "Tailwind joins the other servers only in Tailwind projects, Deno projects use deno lsp and deno run and debug, and Bun projects run with bun",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const bin = t.dir("tdb-bin", { "fake-lsp.js": FAKE });
      const log = path.join(bin, "log.jsonl");
      const lsp = (name) => `FAKE_NAME=${name} FAKE_LOG=${JSON.stringify(log)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}`;
      t.write(path.join(bin, "tailwindcss-language-server"), "#!/bin/sh\n" + lsp("tailwind") + "\n");
      t.write(path.join(bin, "vtsls"), "#!/bin/sh\n" + lsp("vtsls") + "\n");
      t.write(path.join(bin, "deno"), `#!/bin/sh\nif [ "$1" = lsp ]; then ${lsp("deno")}; fi\nif [ "$1" = run ]; then shift; case "$1" in --inspect-brk=*) insp="$1"; shift; [ "$1" = --allow-all ] && shift; exec ${JSON.stringify(process.execPath)} --disable-warning=ExperimentalWarning "$insp" "$@";; esac; echo cooper-deno-42; exit 0; fi\nexit 3\n`);
      t.write(path.join(bin, "bun"), "#!/bin/sh\necho cooper-bun-42\n");
      for (const c of ["tailwindcss-language-server", "vtsls", "deno", "bun"]) fs.chmodSync(path.join(bin, c), 0o755);
      const dir = t.dir("tdb", {
        "tw/package.json": "{\"devDependencies\":{\"tailwindcss\":\"^4.0.0\"}}\n", "tw/index.html": "<div class=\"p-4\"></div>\n", "tw/app.css": "@import \"tailwindcss\";\n", "tw/App.tsx": "export const A = () => <b className=\"p-4\"/>;\n",
        "plain/package.json": "{}\n", "plain/index.html": "<p>hi</p>\n", "plain/other.ts": "const x: number = 1;\n",
        "dn/deno.json": "{}\n", "dn/main.ts": MAIN_TS,
        "bn/package.json": "{}\n", "bn/bun.lock": "{}\n", "bn/index.ts": "console.log(1);\n",
      });
      const r = await withPath(t, bin, () => t.page(async ({ dir }) => {
        const out = {};
        const marks = (uri) => monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.owner + ">" + m.message).sort().join("|");
        const runOut = async (file, word) => {
          await app.openFile(dir + "/" + file);
          const s = await app.runCode();
          await __t.until(() => s && !s.running, 20000);
          await __t.sleep(200);
          const cards = s.pane.querySelectorAll(".term-card");
          const card = cards[cards.length - 1];
          return (card?.textContent || "").includes(word) ? card.querySelector(".term-card-cmd")?.textContent?.trim() || "ok" : "missing: " + (card?.textContent || "").slice(0, 120);
        };
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          for (const [file, wants] of [
            ["tw/index.html", ["lsp:tailwind>from tailwind lang=html"]],
            ["tw/app.css", ["lsp:tailwind>from tailwind lang=css"]],
            ["tw/App.tsx", ["lsp:tailwind>from tailwind lang=typescriptreact", "lsp>from vtsls lang=typescriptreact"]],
            ["dn/main.ts", ["lsp>from deno lang=typescript"]],
            ["plain/other.ts", ["lsp>from vtsls lang=typescript"]],
          ]) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            await __t.until(() => wants.every((w) => marks(uri).includes(w)), 20000);
            await __t.sleep(300);
            out[file] = marks(uri);
          }
          await app.openFile(dir + "/plain/index.html");
          await __t.sleep(2500);
          out.plain = marks(editor.getModel().uri);
          out.denoRun = await runOut("dn/main.ts", "cooper-deno-42");
          out.bunRun = await runOut("bn/index.ts", "cooper-bun-42");
          await app.openFile(dir + "/dn/main.ts");
          const D = app.debug;
          D.removeAll();
          editor.setPosition({ lineNumber: 2, column: 1 });
          D.toggleBreakpoint();
          editor.focus();
          __t.key({ key: "F5" });
          out.hit = !!(await __t.until(() => D.state().status === "stopped" && D.state().frames.length, 30000));
          out.frame = D.state().frames[0] ? D.state().frames[0].name + ":" + D.state().frames[0].line : "";
          out.runtime = (document.getElementById("debug-console-out")?.textContent || "").match(/with (\S+)/)?.[1] || "";
          D.removeAll();
          await D.stop?.();
          await __t.until(() => D.state().status === "idle", 10000);
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir }, 150000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r["tw/index.html"], "lsp:tailwind>from tailwind lang=html");
      t.eq(r["tw/app.css"], "lsp:tailwind>from tailwind lang=css");
      t.eq(r["tw/App.tsx"], "lsp:tailwind>from tailwind lang=typescriptreact|lsp>from vtsls lang=typescriptreact");
      t.eq(r["dn/main.ts"], "lsp>from deno lang=typescript");
      t.eq(r["plain/other.ts"], "lsp>from vtsls lang=typescript");
      t.eq(r.plain, "");
      t.ok(/deno.* run /.test(r.denoRun), r.denoRun);
      t.ok(/bun.* .*index\.ts/.test(r.bunRun), r.bunRun);
      t.eq(r.hit, true, JSON.stringify(r));
      t.eq(r.frame, "topla:2");
      t.ok(/[\\/]deno$/.test(r.runtime), r.runtime);
      const entries = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      const tw = entries.find(([n, k]) => n === "tailwind" && k === "settings")?.[2];
      t.eq(tw?.tailwindCSS?.validate, true);
      t.eq(entries.filter(([n, k]) => n === "tailwind" && k === "argv").length, 1);
    },
  },
  {
    name: "Deno, Bun and Tailwind CSS IntelliSense install as add-ons",
    needs: ["python3", "tar", "npm"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const stage = t.dir("tdb-stage", {});
      for (const c of ["deno", "bun"]) {
        t.write(path.join(stage, c), "#!/bin/sh\necho " + c + " 9.9.9\n");
        fs.chmodSync(path.join(stage, c), 0o755);
        const out = path.join(t.downloads, c + "-test.zip");
        fs.rmSync(out, { force: true });
        t.sh("python3", ["-I", "-c", "import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1], 'w')\nz.writestr(zipfile.ZipInfo.from_file(sys.argv[2], sys.argv[3]), open(sys.argv[2], 'rb').read())\nz.close()", out, path.join(stage, c), c]);
      }
      const pkg = t.dir("pack-tailwind", { "package/package.json": JSON.stringify({ name: "@tailwindcss/language-server", version: "9.9.9", bin: { "tailwindcss-language-server": "bin/tailwindcss-language-server" } }), "package/bin/tailwindcss-language-server": "#!/usr/bin/env node\nconsole.log('tw');\n" });
      const tgz = path.join(t.downloads, "tailwindcss-language-server.tgz");
      fs.rmSync(tgz, { force: true });
      t.sh("tar", ["-czf", tgz, "-C", pkg, "package"]);
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        const ids = ["deno", "bun", "tailwindcss-language-server"];
        const out = {};
        try {
          for (const id of ids) { await invoke("tool_remove", { id }).catch(() => {}); out[id] = await app.addons.installServer(id); }
          const st = await invoke("tools_status");
          out.launch = ids.map((c) => !!st.launch?.[c]);
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of ids) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.launch, [true, true, true]);
    },
  },
];
