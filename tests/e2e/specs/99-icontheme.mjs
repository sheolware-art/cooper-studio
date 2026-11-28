import fs from "node:fs";
import path from "node:path";
import { zip } from "./99-vsix.mjs";

const svg = (name) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" data-n="' + name + '"><rect width="16" height="16"/></svg>';
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

function iconVsix() {
  const theme = {
    iconDefinitions: {
      _file: { iconPath: "./svg/file.svg" },
      _js: { iconPath: "./svg/js.svg" },
      _js_light: { iconPath: "./svg/js-light.svg" },
      _test: { iconPath: "./svg/test.svg" },
      _pkg: { iconPath: "./png/pkg.png" },
      _py: { iconPath: "./svg/py.svg" },
      _folder: { iconPath: "./svg/folder.svg" },
      _folder_open: { iconPath: "./svg/folder-open.svg" },
      _src: { iconPath: "./svg/src.svg" },
      _src_open: { iconPath: "./svg/src-open.svg" },
      _font: { fontCharacter: "\\E001" },
    },
    file: "_file",
    folder: "_folder",
    folderExpanded: "_folder_open",
    fileExtensions: { js: "_js", "test.js": "_test" },
    fileNames: { "package.json": "_pkg" },
    folderNames: { src: "_src" },
    folderNamesExpanded: { src: "_src_open" },
    languageIds: { python: "_py" },
    light: { fileExtensions: { js: "_js_light" } },
  };
  const pkg = { name: "hen-icons", publisher: "acme", displayName: "Hen Icons", version: "1.0.0", contributes: { iconThemes: [{ id: "hen-icons", label: "Hen Icons", path: "./theme/hen-icon-theme.json" }] } };
  const files = {
    "extension/package.json": JSON.stringify(pkg),
    "extension/theme/hen-icon-theme.json": "{\n  // made for tests\n" + JSON.stringify(theme).slice(1),
    "extension/theme/png/pkg.png": PNG,
  };
  for (const n of ["file", "js", "js-light", "test", "py", "folder", "folder-open", "src", "src-open"]) files["extension/theme/svg/" + n + ".svg"] = svg(n);
  return zip(files);
}

function fontVsix() {
  const pkg = { name: "font-icons", publisher: "acme", displayName: "Font Icons", version: "1.0.0", contributes: { iconThemes: [{ id: "font-icons", label: "Font Icons", path: "./theme.json" }] } };
  return zip({ "extension/package.json": JSON.stringify(pkg), "extension/theme.json": JSON.stringify({ iconDefinitions: { _f: { fontCharacter: "\\E001" } }, file: "_f" }) });
}

export default [
  {
    name: "a VS Code file icon theme from a .vsix colours the file tree, tabs and search with its own icons by file name, extension, language and folder, open and closed, uses its light icons in a light theme, and a font-only icon theme is refused",
    async run(t) {
      const dir = t.dir("icon-work", { "package.json": "{}\n", "app.js": "1\n", "a.test.js": "1\n", "main.py": "1\n", "README.md": "x\n", "src/index.js": "1\n", "lib/util.js": "1\n" });
      const vsix = path.join(t.dir("icon-vsix", {}), "hen-icons.vsix");
      const font = path.join(path.dirname(vsix), "font-icons.vsix");
      fs.writeFileSync(vsix, iconVsix());
      fs.writeFileSync(font, fontVsix());
      const r = await t.page(async ({ dir, vsix, font }) => {
        const out = {};
        const confirm = ui.confirm;
        const W = app.iconThemes.which;
        try {
          for (const x of app.extensions.list()) await app.extensions.drop(x.id);
          ui.confirm = async (m) => { out.asked = m; return true; };
          const ext = await app.extensions.addVsix(vsix);
          out.id = ext?.id;
          out.manifest = ext?.manifest?.iconThemes;
          out.options = [...document.querySelectorAll("#cfg-fileicontheme option")].map((o) => o.value + "=" + o.textContent);
          await __t.openFolder(dir);
          await __t.closeAll();
          app.updateConfig("editorTheme", "sheolware-purple");
          app.updateConfig("fileIconTheme", "acme.hen-icons:hen-icons");
          await __t.until(() => app.iconThemes.active() === "acme.hen-icons:hen-icons", 5000);
          out.dark = {
            js: W("app.js"), test: W("a.test.js"), pkg: W("package.json"), py: W("main.py"), md: W("README.md"),
            src: W("src", { dir: true }), srcOpen: W("src", { dir: true, open: true }), lib: W("lib", { dir: true }), libOpen: W("lib", { dir: true, open: true }),
          };
          out.urls = [app.iconThemes.lookup("app.js").slice(0, 5), app.iconThemes.lookup("package.json").slice(0, 14)];
          await __t.until(() => document.querySelector("#file-tree .file-icon img.themed-icon, .file-tree .file-icon img.themed-icon, .file-icon img.themed-icon"), 5000);
          out.treeImages = document.querySelectorAll(".file-icon img.themed-icon").length;
          const src = document.querySelector(".file-icon img.themed-icon")?.src || "";
          out.loaded = await new Promise((res) => { const i = new Image(); i.onload = () => res(true); i.onerror = () => res(false); i.src = src; setTimeout(() => res(false), 3000); });
          await app.openFile(dir + "/app.js");
          out.tab = !!document.querySelector(".tab img.themed-icon, .editor-tab img.themed-icon, [class*=tab] img.themed-icon");
          app.updateConfig("editorTheme", "vscode-light");
          await __t.sleep(100);
          out.light = W("app.js");
          app.updateConfig("editorTheme", "sheolware-purple");
          out.fontError = await app.extensions.addVsix(font, { throw: true }).then(() => "added", (e) => String(e?.message || e));
          await app.extensions.drop("acme.hen-icons");
          await __t.until(() => !app.iconThemes.active(), 5000);
          out.after = { active: app.iconThemes.active(), images: document.querySelectorAll(".file-icon img.themed-icon").length };
        } catch (e) { out.error = String(e?.message || e); }
        ui.confirm = confirm;
        app.updateConfig("fileIconTheme", "");
        return out;
      }, { dir, vsix, font }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.id, "acme.hen-icons");
      t.ok(/It adds 1 file icon theme\./.test(r.asked), r.asked);
      t.eq(r.manifest, [{ id: "hen-icons", label: "Hen Icons", file: "icon-themes/hen-icons.json", icons: "icon-themes/hen-icons.icons.json" }]);
      t.ok(r.options.includes("=Cooper") && r.options.includes("acme.hen-icons:hen-icons=Hen Icons"), JSON.stringify(r.options));
      t.eq(r.dark, { js: "_js", test: "_test", pkg: "_pkg", py: "_py", md: "_file", src: "_src", srcOpen: "_src_open", lib: "_folder", libOpen: "_folder_open" });
      t.eq(r.urls, ["blob:", "data:image/png"]);
      t.eq(r.loaded, true, "the SVG icon really shows");
      t.ok(r.treeImages >= 5, String(r.treeImages));
      t.eq(r.tab, true);
      t.eq(r.light, "_js_light");
      t.ok(/Nothing to add from Font Icons: none of its parts could be read: the file icon theme Font Icons: it draws its icons with a font, which Cooper cannot show yet/.test(r.fontError), r.fontError);
      t.eq(r.after, { active: "", images: 0 });
    },
  },
];
