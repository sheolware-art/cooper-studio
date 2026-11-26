import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(150);
  }
  return false;
}

const ZIG = `const std = @import("std");

pub fn main() !void {
    const answer: u32 = 42; // the answer
    std.debug.print("{d}\\n", .{answer});
}
`;

const MOJO = `from math import sqrt

@value
struct Point:
    var x: Float64
    var y: Float64

    fn dist(self, other: Self) -> Float64:
        return sqrt((self.x - other.x) ** 2 + (self.y - other.y) ** 2)  # length

def main():
    print("hello", Point(1, 2).dist(Point(4, 6)))
`;

const SVELTE = `<script lang="ts">
  let count: number = 0;
</script>

<button on:click={() => count++}>{count}</button>

<style>
  button { color: hotpink; }
</style>
`;

const C3 = `module hello;
import std::io;

fn void main()
{
    int x = 3; // three
    io::printfn("x = %d", x);
}
`;

async function shot(t, name) {
  const dir = process.env.COOPER_SHOT;
  if (!dir) return;
  await t.sleep(700);
  const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" }).catch(() => null);
  if (r?.dataURL) fs.writeFileSync(path.join(dir, name + (process.env.COOPER_SHOT_TAG || "") + ".png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
}

function kinds([text, lang]) {
  const lines = text.split("\n");
  return monaco.editor.tokenize(text, lang).map((row, n) => row.map((tok, i) => [lines[n].slice(tok.offset, row[i + 1]?.offset ?? lines[n].length), tok.type.replace(/\.\w+$/, (m) => (m === "." + lang ? "" : m))]).filter(([s]) => s.trim()));
}

function find(rows, word) {
  for (const row of rows) for (const [s, type] of row) if (s.trim() === word) return type;
  return null;
}

export default [
  {
    name: "VS Code grammars color new languages: Zig, Mojo, Svelte with TypeScript inside, and C3 get their real TextMate scopes, and keywords, functions, types and comments show in different colors",
    async run(t) {
      const dir = t.dir("tm", { "main.zig": ZIG, "point.mojo": MOJO, "Counter.svelte": SVELTE, "hello.c3": C3 });
      await t.page(pageHelpers);
      await t.page((p) => __t.openFolder(p), dir);
      if (!(await t.page(() => !!window.app.textmate))) {
        for (const f of ["main.zig", "point.mojo"]) {
          await t.page((p) => app.openFile(p), dir + "/" + f);
          await shot(t, "tm-" + f.split(".")[1]);
        }
        t.skip("this build has no TextMate grammars");
        return;
      }
      const d = driver(t);
      t.ok((await t.page(() => app.textmate.languages())).includes("mojo"), "Mojo is on the list");

      await t.page((p) => app.openFile(p), dir + "/main.zig");
      t.eq(await t.page(() => app.textmate.ready("zig")), true, "the Zig grammar loads when a Zig file opens");
      const zig = await t.page(kinds, [ZIG, "zig"]);
      t.eq(find(zig, "const"), "keyword");
      t.eq(find(zig, "@import"), "function", "builtins like @import are functions");
      t.eq(find(zig, "main"), "function");
      t.eq(find(zig, "42"), "number");
      t.ok(/^comment/.test(find(zig, "the answer") || zig.flat().find(([s]) => s.includes("the answer"))?.[1]), "the line comment is a comment");
      t.ok(/^string/.test(zig.flat().find(([s]) => s.includes("{d}"))?.[1] || ""), "the format string is a string");
      t.ok(await until(t, () => {
        const spans = [...editor.getDomNode().querySelectorAll(".view-line span span")];
        const color = (w) => { const s = spans.find((x) => x.textContent.includes(w)); return s ? getComputedStyle(s).color : null; };
        const [kw, fn, note] = [color("pub"), color("@import"), color("//")];
        return kw && fn && note && kw !== fn && fn !== note && kw !== note;
      }), "on screen, keyword, function and comment have three different colors");
      await shot(t, "tm-zig");

      await t.page((p) => app.openFile(p), dir + "/point.mojo");
      t.eq(await t.page(() => app.textmate.ready("mojo")), true, "the Mojo grammar loads");
      const mojo = await t.page(kinds, [MOJO, "mojo"]);
      t.eq(find(mojo, "struct"), "keyword");
      t.eq(find(mojo, "fn"), "keyword");
      t.eq(find(mojo, "Point"), "type", "the struct name is a type");
      t.eq(find(mojo, "dist"), "function");
      t.eq(find(mojo, "other"), "variable.parameter");
      t.eq(find(mojo, "Float64"), "type", "names like Float64 that the grammar leaves plain are colored as types");
      t.eq(find(mojo, "@value"), "annotation", "@value is a decorator");
      const scopes = await t.page(() => app.textmate.scopesAt(editor.getModel(), 4).find((x) => x.scopes.some((s) => /entity\.name/.test(s)))?.scopes.join(" "));
      t.ok(/source\.mojo/.test(scopes || ""), "the scopes are the grammar's own: " + scopes);
      await shot(t, "tm-mojo");

      await t.page((p) => app.openFile(p), dir + "/Counter.svelte");
      t.eq(await t.page(() => app.textmate.ready("svelte")), true, "the Svelte grammar loads");
      const svelte = await t.page(kinds, [SVELTE, "svelte"]);
      t.eq(find(svelte, "let"), "keyword", "TypeScript inside <script> is colored too");
      t.eq(find(svelte, "number"), "type");
      t.eq(find(svelte, "button"), "tag");
      t.eq(find(svelte, "lang"), "attribute.name");
      t.eq(await t.page(() => monaco.editor.tokenize("<p>Hello World</p>", "svelte")[0].some((x) => x.type === "type")), false, "plain text in markup is not guessed as a type");

      await t.page((p) => app.openFile(p), dir + "/hello.c3");
      t.eq(await t.page(() => editor.getModel().getLanguageId()), "c3", ".c3 files are C3");
      t.eq(await t.page(() => app.textmate.ready("c3")), true, "the C3 grammar loads");
      const c3 = await t.page(kinds, [C3, "c3"]);
      t.eq(find(c3, "fn"), "keyword");
      t.ok(/^comment/.test(c3.flat().find(([s]) => s.includes("three"))?.[1] || ""), "C3 comments are comments");

      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+End");
      await d.type("// more");
      t.ok(await until(t, () => editor.getModel().getValue().includes("// more")), "typing still works in a TextMate-colored file");
      t.ok(/^comment/.test((await t.page(() => monaco.editor.tokenize(editor.getModel().getLineContent(editor.getModel().getLineCount()), "c3")[0].map((x) => x.type).join(" "))) || ""), "and the new text is colored at once");
      await t.page(() => __t.closeAll());
    },
  },
  {
    name: "every language with a VS Code grammar loads it and colors a line",
    async run(t) {
      const r = await t.page(async () => {
        const out = {};
        for (const id of app.textmate.languages()) {
          const known = monaco.languages.getLanguages().some((l) => l.id === id);
          if (!known) { out[id] = "not a language"; continue; }
          const ok = await app.textmate.attach(id);
          const toks = ok ? monaco.editor.tokenize("x = 1 // note\n", id)[0] : [];
          out[id] = ok ? (toks.length ? "ok" : "no tokens") : "failed";
        }
        return out;
      });
      const bad = Object.entries(r).filter(([, v]) => v !== "ok");
      t.eq(bad, [], "all grammars load: " + JSON.stringify(r));
      t.ok(Object.keys(r).length >= 56, Object.keys(r).length + " languages");
      const files = { "a.mbt": "moonbit", "b.templ": "templ", "c.tsp": "typespec", "d.wit": "wit", "e.vy": "vyper", "f.clar": "clarity", "g.cdc": "cadence", "h.bal": "ballerina", "i.chpl": "chapel", "j.imba": "imba", "k.marko": "marko", "l.gdshader": "gdshader", "m.c3": "c3", "n.move": "move", "o.cairo": "cairo" };
      t.eq(await t.page((names) => Object.fromEntries(Object.keys(names).map((f) => [f, app.explorer.languageFor(f)])), files), files, "new file types open in their language");
    },
  },
  {
    name: "an extension can bring a VS Code .tmLanguage.json grammar, and Cooper colors its files with it",
    async run(t) {
      const grammar = {
        scopeName: "source.cluck",
        patterns: [{ include: "#comment" }, { include: "#keyword" }, { include: "#string" }],
        repository: {
          comment: { match: "#.*$", name: "comment.line.number-sign.cluck" },
          keyword: { match: "\\b(cluck|lay)\\b", name: "keyword.control.cluck" },
          string: { begin: "\"", end: "\"", name: "string.quoted.double.cluck", patterns: [{ match: "\\\\.", name: "constant.character.escape.cluck" }] },
        },
      };
      const ext = t.dir("cluck-ext", {
        "cooper-extension.json": JSON.stringify({ name: "cluck-lang", version: "1.0.0", languages: [{ id: "cluck", extensions: [".cluck"], grammar: "syntaxes/cluck.tmLanguage.json" }] }),
        "syntaxes/cluck.tmLanguage.json": JSON.stringify(grammar),
      });
      const work = t.dir("cluck-work", { "farm.cluck": "cluck \"egg\\n\" # morning\n" });
      const r = await t.page(async ({ ext, work }) => {
        const out = {};
        const confirm = ui.confirm;
        try {
          ui.confirm = async () => true;
          out.added = (await app.extensions.add(ext))?.id;
          out.problems = app.extensions.problems("cluck-lang");
          await __t.openFolder(work);
          await app.openFile(work + "/farm.cluck");
          out.lang = editor.getModel().getLanguageId();
          out.ready = await app.textmate.ready("cluck");
          out.tokens = monaco.editor.tokenize('cluck "egg\\n" # morning', "cluck")[0].map((x) => x.type).join(",");
          out.listed = app.textmate.languages().includes("cluck");
          await __t.closeAll();
          await app.extensions.remove("cluck-lang");
        } catch (e) { out.err = String(e?.stack || e); }
        ui.confirm = confirm;
        return out;
      }, { ext, work });
      t.eq(r.err, undefined, JSON.stringify(r));
      t.eq(r.added, "cluck-lang");
      t.eq(r.problems, []);
      t.eq(r.lang, "cluck");
      t.eq(r.ready, true, "the grammar loads");
      t.eq(r.listed, true);
      t.ok(/^keyword,.*string.*string\.escape.*comment/.test(r.tokens), "keyword, string, escape and comment: " + r.tokens);
    },
  },
];
