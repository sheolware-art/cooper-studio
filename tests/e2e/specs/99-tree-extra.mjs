import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { driver, pageHelpers, realMouse } from "../realmouse.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

export default [
  {
    name: "file tree extras: folders show git changes inside, files with problems are marked, typing finds rows, rename happens in the row, Ctrl+Z undoes file operations, single folders join, related files nest, the sort order follows the setting, and files copied in the file manager paste in",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("tree-extra", {
        "alpha.txt": "a\n", "beta.txt": "b\n", "bravo.txt": "c\n",
        "src/lib/core.js": "x\n",
        "deep/one/two/leaf.txt": "leaf\n",
        "package.json": "{}\n", "package-lock.json": "{}\n",
        "web/app.ts": "let a = 1;\n", "web/app.js": "var a = 1;\n", "web/app.js.map": "{}\n", "web/other.css": "a{}\n",
      });
      spawnSync("git", ["init", "-q"], { cwd: dir });
      spawnSync("git", ["add", "."], { cwd: dir });
      spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", "commit", "-q", "-m", "init"], { cwd: dir });
      fs.writeFileSync(path.join(dir, "src/lib/core.js"), "changed\n");
      await t.page(pageHelpers);
      await t.page(async (p) => {
        app.updateConfig("treeSort", "default");
        app.updateConfig("compactFolders", true);
        app.updateConfig("nestFiles", true);
        await __t.openFolder(p);
        await __t.closeAll();
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      }, dir);
      await t.sleep(1500);
      const labels = () => t.page(() => [...document.querySelectorAll("#file-tree .file-item:not(.is-empty)")].map((r) => r.querySelector(".file-label").textContent));
      const rowOf = (p) => `document.querySelector('#file-tree .file-item[data-path="' + CSS.escape(${JSON.stringify(p)}) + '"]')`;

      t.ok(await until(t, (p) => document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(p)}"]`)?.dataset.gitIn === "modified", 8000, path.join(dir, "src/lib")), "a folder with a changed file inside is marked");
      t.eq(await t.page((p) => document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(p)}"]`)?.querySelector(".file-label").textContent, path.join(dir, "src/lib")), "src/lib", "src holding only lib shows as one row");
      t.eq(await t.page((p) => document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(p)}"]`)?.querySelector(".file-label").textContent, path.join(dir, "deep/one/two")), "deep/one/two", "a longer single-folder chain joins too");

      const before = await labels();
      t.ok(before.includes("package.json") && !before.includes("package-lock.json"), "the lock file nests under package.json: " + before.join(", "));
      await d.left(rowOf(path.join(dir, "package.json")) + '.querySelector(".nest-toggle")');
      for (let i = 0; i < 30 && !(await labels()).includes("package-lock.json"); i++) await t.sleep(100);
      t.ok((await labels()).includes("package-lock.json"), "the arrow shows the nested lock file: " + JSON.stringify(await t.page(() => ({ labels: [...document.querySelectorAll("#file-tree .file-item:not(.is-empty)")].map((r) => r.querySelector(".file-label").textContent), toggles: document.querySelectorAll("#file-tree .nest-toggle").length, active: app.explorer.active() }))));
      t.ok(!(await t.page(() => (app.explorer.active() || "").endsWith("package.json"))), "the arrow does not open the file");

      await t.page((p) => { window.app.diagnostics.report("tree-test", [{ path: p, marker: { severity: 8, message: "boom", startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 } }, { path: p, marker: { severity: 8, message: "boom 2", startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 } }], null); return true; }, path.join(dir, "beta.txt"));
      const prob = await until(t, (p) => { const r = document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(p)}"]`); return r?.dataset.problems === "error" && r.querySelector(".file-prob")?.textContent; }, 6000, path.join(dir, "beta.txt"));
      t.eq(prob, "2", "a file with problems turns red and shows how many");
      await t.page(() => { window.app.diagnostics.report("tree-test", [], null); return true; });
      t.ok(await until(t, (p) => !document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(p)}"]`)?.dataset.problems, 6000, path.join(dir, "beta.txt")), "the mark goes away with the problems");

      await d.left(rowOf(path.join(dir, "alpha.txt")));
      await t.sleep(300);
      await d.type("br");
      await t.sleep(300);
      const found = await t.page(() => ({ box: document.querySelector(".tree-find")?.textContent || "", kb: document.querySelector("#file-tree .file-item.kb .file-label")?.textContent, marks: [...document.querySelectorAll("#file-tree .file-label mark")].map((m) => m.textContent) }));
      t.ok(/br/.test(found.box) && /1 match/.test(found.box) && found.kb === "bravo.txt" && found.marks.join() === "br", "typing finds the row and marks the letters: " + JSON.stringify(found));
      await d.key("BackSpace");
      await d.type("e");
      await t.sleep(300);
      t.eq(await t.page(() => document.querySelector("#file-tree .file-item.kb .file-label")?.textContent), "beta.txt", "the search follows what you type");
      await d.key("Return");
      await t.sleep(500);
      t.ok(await t.page(() => (app.explorer.active() || "").endsWith("beta.txt") && !document.querySelector(".tree-find")), "Enter opens it and the search box goes away");
      await d.left(rowOf(path.join(dir, "alpha.txt")));
      await d.type("zzq");
      await t.sleep(200);
      t.ok(await t.page(() => document.querySelector(".tree-find")?.classList.contains("is-miss")), "no match says so");
      await d.key("Escape");
      await t.sleep(200);
      t.ok(await t.page(() => !document.querySelector(".tree-find") && !document.querySelector("#file-tree mark")), "Esc closes the search");

      await d.left(rowOf(path.join(dir, "alpha.txt")));
      await d.key("F2");
      await t.sleep(300);
      const field = await t.page(() => { const i = document.activeElement; return { inRow: !!i?.closest?.(".file-item") && i.classList.contains("tree-rename"), value: i?.value, sel: [i?.selectionStart, i?.selectionEnd], modal: !!document.querySelector(".modal-overlay.show, .modal-overlay[style*='flex']") }; });
      t.eq(field, { inRow: true, value: "alpha.txt", sel: [0, 5], modal: false }, "F2 edits the name in the row with the name part selected");
      await d.type("one/two");
      await d.key("Return");
      await t.sleep(300);
      t.ok(await t.page(() => document.activeElement?.classList.contains("tree-rename") && document.activeElement.classList.contains("is-bad")), "a bad name keeps the field open and red");
      await d.key("Escape");
      await t.sleep(400);
      t.ok(fs.existsSync(path.join(dir, "alpha.txt")) && !(await t.page(() => !!document.querySelector(".tree-rename"))), "Esc leaves the name as it was");
      await d.key("F2");
      await t.sleep(300);
      await d.type("first");
      await d.key("Return");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "first.txt")) && !fs.existsSync(path.join(dir, "alpha.txt")), "Enter renames");

      await d.left('document.getElementById("file-tree")');
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.key("ctrl+z");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "alpha.txt")) && !fs.existsSync(path.join(dir, "first.txt")), "Ctrl+Z in the tree undoes the rename");

      await d.left(rowOf(path.join(dir, "bravo.txt")));
      await t.sleep(300);
      await d.key("Delete");
      await t.sleep(400);
      await d.key("Return");
      await t.sleep(1000);
      t.ok(!fs.existsSync(path.join(dir, "bravo.txt")), "Delete puts it in the trash");
      const focusAfterDelete = await t.page(() => document.activeElement?.id || document.activeElement?.tagName);
      await d.key("ctrl+z");
      await t.sleep(1500);
      t.ok(fs.existsSync(path.join(dir, "bravo.txt")) && fs.readFileSync(path.join(dir, "bravo.txt"), "utf8") === "c\n", "Ctrl+Z brings it back from the trash: " + JSON.stringify({ focusAfterDelete, toasts: await t.page(() => __t.toasts?.()) }));

      await t.page(async (p) => { await app.moveEntry(p + "/bravo.txt", p + "/web"); return true; }, dir);
      await t.sleep(500);
      t.ok(fs.existsSync(path.join(dir, "web/bravo.txt")), "moved");
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.key("ctrl+z");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "bravo.txt")) && !fs.existsSync(path.join(dir, "web/bravo.txt")), "Ctrl+Z undoes a move");

      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.key("ctrl+shift+z");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "web/bravo.txt")) && !fs.existsSync(path.join(dir, "bravo.txt")), "Ctrl+Shift+Z redoes the move");
      await d.key("ctrl+z");
      await t.sleep(900);

      await d.right(rowOf(path.join(dir, "web")));
      await t.sleep(300);
      await d.left('document.querySelector("#context-menu [data-op=createFile]")');
      await t.sleep(400);
      const creating = await t.page(() => { const i = document.activeElement; const row = i?.closest?.(".file-item.is-creating"); return { inTree: !!row, inWeb: !!row?.parentElement?.dataset.box?.includes("/web|"), modal: !!document.querySelector(".modal-overlay.show") }; });
      t.ok(creating.inTree && creating.inWeb && !creating.modal, "New file asks for the name inside the folder in the tree: " + JSON.stringify(creating));
      await d.type("made/deeper.ts");
      await d.key("Return");
      await t.sleep(900);
      t.ok(fs.existsSync(path.join(dir, "web/made/deeper.ts")), "it creates the file with its subfolder");
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await d.key("ctrl+z");
      await t.sleep(900);
      t.ok(!fs.existsSync(path.join(dir, "web/made")), "Ctrl+Z takes the new folder and file away: " + JSON.stringify(await t.page(() => ({ toasts: __t.toasts?.(), focus: document.activeElement?.id || document.activeElement?.className, undo: window.fileOps.undoCount() }))));
      await d.key("ctrl+y");
      for (let i = 0; i < 50 && !fs.existsSync(path.join(dir, "web/made/deeper.ts")); i++) await t.sleep(100);
      t.ok(fs.existsSync(path.join(dir, "web/made/deeper.ts")), "Ctrl+Y brings them back: " + JSON.stringify(await t.page(() => ({ toasts: __t.toasts?.(), focus: document.activeElement?.id || document.activeElement?.className, undo: window.fileOps.undoCount(), redo: window.fileOps.redoCount(), keys: window.app.keys?.get?.("tree.redo") ?? window.app.keys?.effective?.("tree.redo") }))));
      await d.right(rowOf(path.join(dir, "web")));
      await t.sleep(300);
      await d.left('document.querySelector("#context-menu [data-op=createFolder]")');
      await t.sleep(300);
      await d.key("Escape");
      await t.sleep(300);
      t.ok(await t.page(() => !document.querySelector(".file-item.is-creating")), "Esc cancels a new folder");

      const order = async (mode) => {
        await t.page((m) => { app.updateConfig("treeSort", m); return true; }, mode);
        await t.sleep(900);
        return t.page(() => [...document.querySelector("#file-tree").children].filter((n) => n.classList.contains("file-item")).map((r) => r.querySelector(".file-label").textContent));
      };
      const def = await order("default");
      t.ok(def.indexOf("web") < def.indexOf("alpha.txt"), "default puts folders first: " + def.join(", "));
      const files = await order("filesFirst");
      t.ok(files.indexOf("alpha.txt") < files.indexOf("web"), "Files first puts files first: " + files.join(", "));
      const mixed = await order("mixed");
      t.ok(mixed.indexOf("alpha.txt") < mixed.indexOf("deep/one/two"), "Mixed sorts by name only: " + mixed.join(", "));
      fs.utimesSync(path.join(dir, "beta.txt"), new Date(), new Date(Date.now() + 60000));
      const newest = await order("modified");
      t.ok(newest.filter((n) => /\./.test(n))[0] === "beta.txt", "Newest first: " + newest.join(", "));
      await order("default");

      const outside = t.dir("tree-extra-outside", { "from-files.txt": "outside\n" });
      const m = realMouse(t);
      const env = Object.fromEntries(fs.readFileSync("/proc/" + m.pid + "/environ", "utf8").split("\0").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      const helper = spawn("python3", [path.join(here, "..", "clipfiles.py"), "copy", path.join(outside, "from-files.txt")], { env: { ...process.env, DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY, GDK_BACKEND: "x11" }, stdio: ["ignore", "pipe", "inherit"] });
      try {
        const said = [];
        await new Promise((resolve) => { helper.stdout.on("data", (b) => { said.push(String(b).trim()); if (/ready/.test(String(b))) resolve(); }); setTimeout(resolve, 4000); });
        console.log("    CLIP HELPER " + JSON.stringify({ said, display: env.DISPLAY, backend: env.GDK_BACKEND }));
        const got = await t.page(() => window.__TAURI__.core.invoke("clipboard_files"));
        t.ok(got.paths.length === 1 && got.paths[0].endsWith("from-files.txt") && got.cut === false, "Cooper reads files copied in the file manager: " + JSON.stringify(got));
        await d.left(rowOf(path.join(dir, "web")));
        await t.sleep(400);
        await d.key("ctrl+v");
        await t.sleep(1200);
        t.ok(fs.existsSync(path.join(dir, "web", "from-files.txt")) && fs.existsSync(path.join(outside, "from-files.txt")), "Ctrl+V in the tree copies them in");
      } finally {
        helper.kill();
      }
    },
  },
];
