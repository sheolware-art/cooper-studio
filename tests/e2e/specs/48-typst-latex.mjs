import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

const TEX = "\\documentclass{article}\n\\begin{document}\n\\section{Hen} $x^2$ % note\n\\end{document}\n";
const TYP = "= Hen\n#let x = 1\nWe go in the coop $x^2$ // note\n";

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
    name: "LaTeX, BibTeX and Typst files get their language and colouring, and Typst prose stays plain",
    async run(t) {
      const dir = t.dir("doc-colour", { "paper.tex": TEX, "refs.bib": "@article{hen, title={Hen}}\n", "notes.typ": TYP });
      const r = await t.page(async ({ dir, tex, typ }) => {
        await __t.openFolder(dir);
        const out = {};
        for (const f of ["paper.tex", "refs.bib", "notes.typ"]) { await app.openFile(dir + "/" + f); out[f] = editor.getModel().getLanguageId(); }
        const types = (text, lang) => monaco.editor.tokenize(text, lang).map((line) => line.map((tk) => tk.type));
        const t1 = types(tex, "latex");
        out.texCommand = t1[0].some((x) => /keyword/.test(x));
        out.texEnv = t1[1].some((x) => /type/.test(x));
        out.texMath = t1[2].some((x) => /string/.test(x));
        out.texComment = t1[2].some((x) => /comment/.test(x));
        const t2 = types(typ, "typst");
        out.typHeading = t2[0].some((x) => /type/.test(x));
        out.typLet = t2[1].some((x) => /keyword/.test(x));
        out.typProse = !t2[2].some((x) => /keyword/.test(x)) && t2[2].some((x) => /string/.test(x)) && t2[2].some((x) => /comment/.test(x));
        await __t.closeAll();
        return out;
      }, { dir, tex: TEX, typ: TYP }, 30000);
      t.eq(r["paper.tex"], "latex");
      t.eq(r["refs.bib"], "latex");
      t.eq(r["notes.typ"], "typst");
      for (const k of ["texCommand", "texEnv", "texMath", "texComment", "typHeading", "typLet", "typProse"]) t.eq(r[k], true, k);
    },
  },
  {
    name: "Typst and LaTeX reach tinymist and texlab, and Run builds a PDF and opens it unless the build fails",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      for (const c of ["tinymist", "texlab", "typst", "latexmk"]) if (t.has(c)) t.skip(c + " is already on this computer");
      const bin = t.dir("doc-bin", { "fake-lsp.js": FAKE });
      for (const c of ["tinymist", "texlab"]) {
        t.write(path.join(bin, c), `#!/bin/sh\nFAKE_NAME=${c} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
        fs.chmodSync(path.join(bin, c), 0o755);
      }
      t.write(path.join(bin, "typst"), "#!/bin/sh\n[ \"$1\" = compile ] || exit 2\ncase \"$2\" in *bad*) echo 'error: unclosed delimiter' >&2; exit 1;; esac\nprintf '%%PDF-1.4\\n%%%%EOF\\n' > \"${2%.typ}.pdf\"\n");
      t.write(path.join(bin, "latexmk"), "#!/bin/sh\nfor a; do f=\"$a\"; done\nprintf '%%PDF-1.4\\n%%%%EOF\\n' > \"${f%.tex}.pdf\"\n");
      for (const c of ["typst", "latexmk"]) fs.chmodSync(path.join(bin, c), 0o755);
      const dir = t.dir("doc-lsp", { "paper.tex": TEX, "refs.bib": "@article{hen, title={Hen}}\n", "notes.typ": TYP, "bad.typ": "#let x = (\n" });
      const r = await withPath(t, bin, () => t.page(async ({ dir }) => {
        const out = {};
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          for (const [file, want] of [["notes.typ", "from tinymist lang=typst"], ["paper.tex", "from texlab lang=latex"], ["refs.bib", "from texlab lang=bibtex"]]) {
            await app.openFile(dir + "/" + file);
            const uri = editor.getModel().uri;
            await __t.until(() => monaco.editor.getModelMarkers({ resource: uri }).some((m) => m.message === want), 20000);
            out[file] = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
          }
          for (const f of ["notes.typ", "paper.tex"]) {
            await app.openFile(dir + "/" + f);
            await app.runCode();
            const pdf = dir + "/" + f.replace(/\.\w+$/, ".pdf");
            out[f + ":pdf"] = !!(await __t.until(() => app.explorer.active() === pdf, 15000));
          }
          await app.openFile(dir + "/bad.typ");
          const s = await app.runCode();
          await __t.until(() => s && !s.running, 15000);
          await __t.sleep(800);
          out.bad = app.explorer.active();
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir }, 120000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r["notes.typ"], "from tinymist lang=typst");
      t.eq(r["paper.tex"], "from texlab lang=latex");
      t.eq(r["refs.bib"], "from texlab lang=bibtex");
      t.eq(r["notes.typ:pdf"], true);
      t.eq(r["paper.tex:pdf"], true);
      t.eq(r.bad, path.join(dir, "bad.typ"));
    },
  },
  {
    name: "tinymist, TexLab and the Typst compiler install as add-ons",
    needs: ["tar", "xz"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      for (const c of ["tinymist", "texlab", "typst"]) if (t.has(c)) t.skip(c + " is already on this computer");
      const stage = t.dir("doc-stage", {});
      for (const c of ["tinymist", "texlab", "typst"]) {
        t.write(path.join(stage, c, c), "#!/bin/sh\necho " + c + " 9.9.9\n");
        fs.chmodSync(path.join(stage, c, c), 0o755);
      }
      for (const [file, c, flag] of [["tinymist-test.tar.gz", "tinymist", "-czf"], ["texlab-test.tar.gz", "texlab", "-czf"], ["typst-test.tar.xz", "typst", "-cJf"]]) {
        const out = path.join(t.downloads, file);
        fs.rmSync(out, { force: true });
        t.sh("tar", [flag, out, "-C", path.join(stage, c), c]);
      }
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        const ids = ["tinymist", "texlab", "typst"];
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
