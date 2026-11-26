import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const [pkgs, out] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const TG = path.join(pkgs, "tm-grammars-1.32.22/package");
const list = require(path.join(TG, "index.js")).grammars;
const LANGS = {
  mojo: "mojo", zig: "zig", gleam: "gleam", odin: "odin", v: "v", crystal: "crystal", lean4: "lean", nushell: "nushell",
  typst: "typst", svelte: "svelte", vue: "vue", astro: "astro", c3: "c3", move: "move", wgsl: "wgsl", sol: "solidity",
  just: "just", cairo: "cairo", prisma: "prisma", ocaml: "ocaml", elm: "elm", erlang: "erlang", d: "d", fish: "fish", haskell: "haskell",
  nim: "nim", elixir: "elixir", cue: "cue", purescript: "purescript", luau: "luau", moonbit: "moonbit", pkl: "pkl", kdl: "kdl",
  jsonnet: "jsonnet", templ: "templ", typespec: "typespec", wit: "wit", vyper: "vyper", clarity: "clarity", cadence: "cadence",
  ballerina: "ballerina", chapel: "chapel", imba: "imba", marko: "marko", mdx: "mdx", nix: "nix", bicep: "bicep", gdscript: "gdscript",
  gdshader: "gdshader", hcl: "terraform", rust: "rust", go: "go", swift: "swift", kotlin: "kotlin", dart: "dart", julia: "julia",
};
const VERIFIED = { nim: "MIT (pragmagic/vscode-nim)", elixir: "Apache-2.0 (elixir-editors/elixir-tmbundle)", cue: "MIT (cue-lang/vscode-cue)", purescript: "MIT (nwolverson/vscode-language-purescript)", luau: "MIT (JohnnyMorganz/Luau.tmLanguage)" };
const SUPPORT = ["html", "html-derivative", "javascript", "typescript", "tsx", "jsx", "css", "scss", "less", "postcss", "json", "jsonc", "json5", "shellscript", "python", "sql", "c", "markdown", "yaml", "graphql", "regexp", "glsl", "coffee", "stylus", "pug"];
const EXTRA = ["vue-directives", "vue-interpolations", "vue-sfc-style-variable-injection", "vue-html"];
const OK = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "ISC", "MPL-2.0"]);
const names = [...new Set([...Object.values(LANGS), ...SUPPORT, ...EXTRA])];
const dir = path.join(out, "grammars");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const scopes = {};
const used = [];
for (const n of names) {
  const meta = list.find((e) => e.name === n);
  const file = path.join(TG, "grammars", n + ".json");
  if (!fs.existsSync(file)) { console.log("skip missing", n); continue; }
  if (meta ? !OK.has(String(meta.license)) && !VERIFIED[n] : !EXTRA.includes(n)) { console.log("skip license", n, meta?.license); continue; }
  const g = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(path.join(dir, n + ".js"), "(window.COOPER_TM_DATA = window.COOPER_TM_DATA || {})[" + JSON.stringify(g.scopeName) + "] = " + JSON.stringify(g) + ";\n");
  scopes[g.scopeName] = n;
  used.push(n + ".json");
}
const langs = {};
for (const [id, n] of Object.entries(LANGS)) {
  const s = Object.entries(scopes).find(([, v]) => v === n)?.[0];
  if (s) langs[id] = s;
}
const inject = { "text.html.vue": ["vue.directives", "vue.interpolations", "vue.sfc.style.variable.injection"] };
fs.writeFileSync(path.join(out, "index.js"), "window.COOPER_TM = " + JSON.stringify({ scopes, langs, inject }) + ";\n");
const wrap = (src, dst) => fs.writeFileSync(path.join(out, dst), "(function () { var define, exports, module;\n" + fs.readFileSync(path.join(pkgs, src), "utf8").replace(/\/\/# sourceMappingURL=.*$/m, "") + "\n}).call(window);\n");
wrap("vscode-textmate-9.3.2/package/release/main.js", "vscode-textmate.js");
wrap("vscode-oniguruma-2.0.1/package/release/main.js", "vscode-oniguruma.js");
fs.writeFileSync(path.join(out, "onig-wasm.js"), "window.COOPER_ONIG_WASM = \"" + fs.readFileSync(path.join(pkgs, "vscode-oniguruma-2.0.1/package/release/onig.wasm")).toString("base64") + "\";\n");
fs.copyFileSync(path.join(pkgs, "vscode-textmate-9.3.2/package/LICENSE.md"), path.join(out, "LICENSE-vscode-textmate.txt"));
fs.copyFileSync(path.join(pkgs, "vscode-oniguruma-2.0.1/package/LICENSE.txt"), path.join(out, "LICENSE-vscode-oniguruma.txt"));
fs.copyFileSync(path.join(pkgs, "vscode-oniguruma-2.0.1/package/NOTICES.txt"), path.join(out, "NOTICES-vscode-oniguruma.txt"));
const notice = fs.readFileSync(path.join(TG, "NOTICE"), "utf8");
const parts = notice.split(/\n={20,}\n/);
const keep = parts.filter((p) => { const m = p.match(/^Files:\s+(.+)$/m); return m && m[1].split(/[,\s]+/).some((f) => used.includes(f)); });
fs.writeFileSync(path.join(out, "LICENSE-grammars.txt"), "The grammar files in grammars/ come from the tm-grammars package (MIT, https://github.com/shikijs/textmate-grammars-themes).\nEach grammar keeps its own license, listed below.\nLicenses checked at the source where the package says NOASSERTION: " + Object.entries(VERIFIED).map(([k, v]) => k + " " + v).join(", ") + ".\n\n" + fs.readFileSync(path.join(TG, "LICENSE"), "utf8") + "\n" + "=".repeat(105) + "\n" + keep.join("\n" + "=".repeat(105) + "\n") + "\n");
console.log("grammars", used.length, "langs", Object.keys(langs).length, "notice parts", keep.length);
