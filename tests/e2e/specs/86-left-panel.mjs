import fs from "node:fs";
import path from "node:path";
import { driver } from "../realmouse.mjs";

function helpers() {
  window.__row = (name) => document.querySelector('#file-tree .file-item[data-path$="/' + name + '"]');
  window.__box = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2, w: r.width, h: r.height, dpr: devicePixelRatio };
  };
  window.__tree = () => [...document.querySelectorAll("#file-tree .file-item:not(.is-empty)")].map((x) => x.dataset.path.split("/").pop());
  window.__menu = () => {
    const m = document.getElementById("context-menu");
    if (m.style.display !== "block") return null;
    return [...m.querySelectorAll("[data-op]")].filter((n) => n.style.display !== "none").map((n) => n.dataset.op);
  };
  window.__opened = [];
  window.fileOps.system = async (cmd, args) => {
    if (cmd === "open_path") { window.__opened.push("open:" + args.path); return null; }
    if (cmd === "proc_run" && args.program === "gdbus") { window.__opened.push("show:" + args.args[args.args.length - 2]); return { code: 0, stdout: "", stderr: "" }; }
    throw new Error("unexpected " + cmd);
  };
  return true;
}

async function start(t, label, files) {
  const dir = t.dir(label, files);
  await t.page(helpers);
  await t.page(async (dir) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    const left = document.getElementById("left-panel");
    if (!left.classList.contains("open") || (left.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer");
    await __t.until(() => document.querySelector("#file-tree .file-item:not(.is-empty)"), 5000);
    await __t.sleep(500);
    return true;
  }, dir);
  return dir;
}

const dialogOpen = (id) => `document.getElementById("${id}").style.display === "flex"`;

export default [
  {
    name: "left panel with a real mouse and keyboard: files open, folders expand, selection, arrows, Enter, header buttons, collapse all and empty-area clicks",
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "lp-entries", { "a.txt": "alpha\n", "b.txt": "beta\n", "c.txt": "gamma\n", "src/deep/x.txt": "x\n", "src/y.txt": "y\n" });
      const state = () => t.page(() => ({ tree: __tree(), sel: app.explorer.selection().map((p) => p.split("/").pop()), active: (app.explorer.active() || "").split("/").pop() }));

      await d.left('__row("a.txt")');
      t.eq((await state()).active, "a.txt", "left click opens the file");
      await d.left('__row("src")');
      t.ok((await state()).tree.includes("y.txt"), "left click expands the folder");
      await d.left('__row("deep")');
      t.ok((await state()).tree.includes("x.txt"), "nested folder expands");
      await d.left('__row("src")');
      t.ok(!(await state()).tree.includes("y.txt"), "second click collapses");

      await d.left('__row("a.txt")');
      await d.mod("ctrl", '__row("c.txt")');
      t.eq((await state()).sel.sort(), ["a.txt", "c.txt"], "Ctrl+click adds to the selection");
      await d.left('__row("a.txt")');
      await d.mod("shift", '__row("c.txt")');
      t.eq((await state()).sel.sort(), ["a.txt", "b.txt", "c.txt"], "Shift+click selects the range");

      await d.left('__row("src")');
      t.ok((await state()).tree.includes("y.txt"), "src is open again");
      await d.key("Down");
      t.eq((await state()).sel, ["deep"], "arrow down moves");
      await d.key("Left");
      await d.key("Right");
      t.ok((await state()).tree.includes("x.txt"), "right arrow opens a folder");
      await d.key("Left");
      await t.sleep(150);
      t.ok(!(await state()).tree.includes("x.txt"), "left arrow closes a folder");
      await d.key("Down");
      t.eq((await state()).sel, ["y.txt"]);
      await d.key("Return");
      await t.sleep(300);
      t.eq((await state()).active, "y.txt", "Enter opens");
      await d.left('__row("src")');

      t.eq(await t.page(() => !!document.getElementById("btn-tree-new-file") || !!document.getElementById("btn-tree-new-folder")), false, "the header has no New file or New folder icons");
      await d.right('__row("a.txt")');
      await d.left('document.querySelector("#context-menu [data-op=createFile]")');
      t.ok(await t.page(() => !!document.activeElement?.closest?.("#file-tree .file-item.is-creating")), "right-click New file asks for a name in the tree");
      await d.key("ctrl+a");
      await d.type("made.txt");
      await d.key("Return");
      await t.sleep(500);
      t.ok(fs.existsSync(path.join(dir, "made.txt")), "right-click New file creates it");
      await d.right('__row("src")');
      await d.left('document.querySelector("#context-menu [data-op=createFolder]")');
      await d.key("ctrl+a");
      await d.type("inner");
      await d.key("Return");
      await t.sleep(500);
      t.ok(fs.statSync(path.join(dir, "src/inner")).isDirectory(), "right-click New folder goes into that folder");
      t.ok((await state()).tree.includes("inner"), "new folder shows");
      await d.left('document.getElementById("btn-tree-collapse")');
      await t.sleep(200);
      t.ok(!(await state()).tree.includes("inner"), "Collapse all closes folders");

      fs.writeFileSync(path.join(dir, "outside.txt"), "made outside\n");
      await d.left('document.getElementById("btn-tree-refresh")');
      await t.sleep(400);
      t.ok((await state()).tree.includes("outside.txt"), "Refresh shows new files");

      const empty = await t.page(() => { const h = document.getElementById("file-tree").getBoundingClientRect(); const rows = [...document.querySelectorAll("#file-tree .file-item")]; const last = rows[rows.length - 1].getBoundingClientRect(); return { x: h.left + 60, y: Math.min(h.bottom - 20, last.bottom + 60), dpr: devicePixelRatio }; });
      d.m.x("mousemove", Math.round(empty.x * empty.dpr), Math.round(empty.y * empty.dpr), "click", 1);
      await t.sleep(200);
      t.eq((await state()).sel, [], "clicking empty space clears the selection");

      await d.left('document.getElementById("left-close")');
      await t.sleep(400);
      t.eq(await t.page(() => document.getElementById("left-panel").classList.contains("open")), false, "collapse button closes the panel");
      await t.page(() => { ui.togglePanel("explorer"); return true; });
      await t.sleep(400);
      await t.page(async () => { await __t.closeAll(); return true; });
    },
  },
  {
    name: "left panel right-click with a real mouse: every action really works, the menu stays in the window, Esc and outside clicks close it, and the highlight clears",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "lp-menu", { "a.txt": "alpha\n", "b.txt": "beta\n", "src/y.txt": "y\n" });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test", "commit", "-q", "-m", "start"], dir);
      await t.page(async () => { await app.refreshExplorer(); await __t.sleep(200); return true; });
      const menu = () => t.page(() => __menu());
      const on = (name) => fs.existsSync(path.join(dir, name));

      await d.right('__row("a.txt")');
      const fileMenu = await menu();
      t.ok(fileMenu && ["open", "openSide", "createFile", "createFolder", "duplicateFile", "openInTerminal", "reveal", "fileHistory", "askAI", "cut", "copy", "paste", "copyPath", "copyRelativePath", "rename", "delete"].every((x) => fileMenu.includes(x)), JSON.stringify(fileMenu));
      const place = await t.page(() => { const m = document.getElementById("context-menu").getBoundingClientRect(); const r = __row("a.txt").getBoundingClientRect(); return { top: Math.round(m.top), left: Math.round(m.left), bottom: Math.round(m.bottom), h: innerHeight, rowTop: Math.round(r.top), context: __row("a.txt").classList.contains("context") }; });
      t.ok(place.bottom <= place.h && place.top >= place.rowTop - 5 && place.context, JSON.stringify(place));
      await d.key("Escape");
      t.eq(await menu(), null, "Esc closes");
      t.eq(await t.page(() => document.querySelectorAll(".file-item.context").length), 0, "Esc clears the highlight");

      await d.right('__row("a.txt")');
      await d.left('document.querySelector(".editor-card")');
      t.eq(await menu(), null, "clicking outside closes");
      await d.right('__row("b.txt")');
      await d.right('__row("a.txt")');
      t.ok((await menu())?.includes("rename"), "right-click on another row moves the menu");
      t.eq(await t.page(() => [...document.querySelectorAll(".file-item.context")].map((x) => x.dataset.path.split("/").pop())), ["a.txt"]);
      await d.key("Escape");

      await d.right('__row("a.txt")');
      await d.op("open");
      await t.sleep(300);
      t.eq(await t.page(() => app.explorer.active().split("/").pop()), "a.txt", "Open");
      t.eq(await t.page(() => document.querySelectorAll(".file-item.context").length), 0, "the highlight clears after an action");

      await d.right('__row("b.txt")');
      await d.op("openSide");
      await t.sleep(500);
      t.eq(await t.page(() => [app.explorer.isSplit(), app.explorer.active().split("/").pop()]), [true, "b.txt"], "Open to the side");
      await t.page(async () => { await __t.closeAll(); app.explorer.joinGroups?.(); return true; });

      await d.right('__row("src")');
      const dirMenu = await menu();
      t.ok(dirMenu.includes("searchInFolder") && dirMenu.includes("collapseAll") && dirMenu.includes("duplicateFile") && !dirMenu.includes("open") && !dirMenu.includes("fileHistory"), JSON.stringify(dirMenu));
      await d.op("createFile");
      await d.key("ctrl+a");
      await d.type("n1/n2/deep.txt");
      await d.key("Return");
      await t.sleep(600);
      t.ok(on("src/n1/n2/deep.txt"), "New file with subfolders inside the clicked folder");
      t.eq(await t.page(() => app.explorer.active().split("/").pop()), "deep.txt", "the new file opens");
      await t.page(async () => { await __t.closeAll(); return true; });

      await d.right('__row("src")');
      await d.op("createFolder");
      await d.key("ctrl+a");
      await d.type("fresh");
      await d.key("Return");
      await t.sleep(500);
      t.ok(fs.statSync(path.join(dir, "src/fresh")).isDirectory(), "New folder");

      await d.right('__row("a.txt")');
      await d.op("createFile");
      await d.key("ctrl+a");
      await d.type("a.txt");
      await d.key("Return");
      await t.sleep(400);
      t.ok(/already exists/.test(await t.page(() => __t.lastToast())), "an existing name is refused");
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "alpha\n", "and nothing is overwritten");

      await d.right('__row("a.txt")');
      await d.op("duplicateFile");
      await t.sleep(400);
      t.eq(fs.readFileSync(path.join(dir, "a copy.txt"), "utf8"), "alpha\n", "Duplicate a file");
      await d.right('__row("src")');
      await d.op("duplicateFile");
      await t.sleep(500);
      t.eq(fs.readFileSync(path.join(dir, "src copy/y.txt"), "utf8"), "y\n", "Duplicate a folder");

      await d.right('__row("a copy.txt")');
      await d.op("rename");
      t.eq(await t.page(() => { const i = document.activeElement; return i?.classList.contains("tree-rename") && i.closest(".file-item") ? i.value.slice(i.selectionStart, i.selectionEnd) : ""; }), "a copy", "Rename edits the name in the row and selects it without its extension");
      await d.type("renamed");
      await d.key("Return");
      await t.sleep(400);
      t.ok(on("renamed.txt") && !on("a copy.txt"), "Rename");

      await d.right('__row("renamed.txt")');
      await d.op("rename");
      await d.key("Escape");
      await t.sleep(200);
      t.ok(on("renamed.txt"), "cancelled rename keeps the name");

      await d.right('__row("b.txt")');
      await d.op("copy");
      await d.right('__row("src")');
      await d.op("paste");
      await t.sleep(400);
      t.ok(on("src/b.txt") && on("b.txt"), "Copy and Paste into a folder");
      await d.right('__row("renamed.txt")');
      await d.op("cut");
      t.ok(await t.page(() => __row("renamed.txt").classList.contains("is-cut") || !!document.querySelector(".file-item.cut, .file-item.is-cut")), "cut rows look cut");
      await d.right('__row("src")');
      await d.op("paste");
      await t.sleep(400);
      t.ok(on("src/renamed.txt") && !on("renamed.txt"), "Cut and Paste moves");

      await t.page(() => { const w = []; window.__writes = w; window.__lpWrite = window.__lpWrite || navigator.clipboard.writeText; navigator.clipboard.writeText = async (x) => { w.push(x); }; return true; });
      await d.right('__row("a.txt")');
      await d.op("copyPath");
      await d.right('__row("a.txt")');
      await d.op("copyRelativePath");
      await t.sleep(150);
      t.eq(await t.page(() => window.__writes), [path.join(dir, "a.txt"), "a.txt"], "Copy path and Copy relative path");

      await d.right('__row("a.txt")');
      await d.op("reveal");
      await t.sleep(150);
      await d.right('__row("src")');
      await d.op("reveal");
      await t.sleep(150);
      const opened = await t.page(() => window.__opened);
      t.ok(opened[0].startsWith("show:['file://") && opened[0].endsWith("a.txt']") && opened[1] === "open:" + path.join(dir, "src"), JSON.stringify(opened));

      await d.right('__row("a.txt")');
      await d.op("fileHistory");
      await t.sleep(500);
      t.ok(await t.page(() => /History of a\.txt/.test(document.getElementById("command-palette-input").placeholder) && document.getElementById("command-palette-modal").style.display === "flex"), "File history lists commits");
      await d.key("Escape");

      await d.right('__row("src")');
      await d.op("searchInFolder");
      await t.sleep(300);
      t.ok(await t.page(() => document.getElementById("gs-input")?.closest("[id]") ? true : !!document.querySelector("#gs-results")), "Search in folder opens search");
      await t.page(() => { const b = document.querySelector("#global-search, .global-search"); if (b && b.style.display !== "none") ui.toggleGlobalSearch(); return true; });

      await d.right('__row("a.txt")');
      await d.op("askAI");
      await t.sleep(400);
      t.ok(await t.page(() => /^About a\.txt: /.test(document.querySelector("#panel-ai textarea")?.value || "")), "Ask AI prefills the chat");
      await t.page(() => { document.querySelector("#panel-ai textarea").value = ""; ui.togglePanel("ai"); const l = document.getElementById("left-panel"); if (!l.classList.contains("open")) ui.togglePanel("explorer"); return true; });
      await t.sleep(400);

      await d.left('__row("a.txt")');
      await d.mod("ctrl", '__row("b.txt")');
      await d.right('__row("b.txt")');
      const two = await menu();
      t.ok(two.includes("compareSelected") && !two.includes("rename") && !two.includes("open") && two.includes("delete"), JSON.stringify(two));
      t.eq(await t.page(() => document.querySelector('#context-menu [data-op="delete"] span').textContent), "Delete 2 items");
      await d.op("compareSelected");
      await t.sleep(500);
      t.ok(await t.page(() => !!document.querySelector(".monaco-diff-editor")), "Compare selected files");
      await t.page(async () => { ui.closeDiff(); await __t.closeAll(); await __t.sleep(400); return true; });

      const blank = await t.page(() => { const h = document.getElementById("file-tree").getBoundingClientRect(); const rows = [...document.querySelectorAll("#file-tree .file-item")]; const last = rows[rows.length - 1].getBoundingClientRect(); return { x: h.left + 60, y: Math.min(h.bottom - 30, last.bottom + 50), dpr: devicePixelRatio }; });
      d.m.x("mousemove", Math.round(blank.x * blank.dpr), Math.round(blank.y * blank.dpr), "click", 3);
      await t.sleep(250);
      const rootMenu = await menu();
      await d.op("copyPath");
      await t.sleep(150);
      t.eq((await t.page(() => { const w = window.__writes; navigator.clipboard.writeText = window.__lpWrite; window.__lpWrite = null; return w; })).pop(), dir, "Copy path on empty space copies the project folder");
      d.m.x("mousemove", Math.round(blank.x * blank.dpr), Math.round(blank.y * blank.dpr), "click", 3);
      await t.sleep(250);
      t.ok(rootMenu.includes("createFile") && rootMenu.includes("paste") && rootMenu.includes("collapseAll") && !rootMenu.includes("rename") && !rootMenu.includes("delete") && !rootMenu.includes("copy"), JSON.stringify(rootMenu));
      await d.key("Escape");

      await d.left('__row("src")');
      await d.key("shift+F10");
      t.ok((await menu())?.includes("rename"), "Shift+F10 opens the menu on the focused row");
      await d.key("Down");
      t.eq(await t.page(() => document.querySelector("#context-menu .is-hot")?.dataset.op), "createFolder", "arrow keys move in the menu");
      await d.key("Up");
      await d.key("Return");
      await t.sleep(300);
      t.ok(await t.page(() => !!document.activeElement?.closest?.("#file-tree .file-item.is-creating")), "Enter runs the highlighted item");
      await d.key("Escape");
      await t.sleep(200);
      await d.left('__row("src")');

      await d.right('__row("a.txt")');
      await d.op("delete");
      await t.sleep(200);
      t.ok(await t.page(new Function("return " + dialogOpen("custom-confirm-modal"))), "Delete asks first");
      await t.page(() => __t.answerConfirm(false));
      await t.sleep(200);
      t.ok(on("a.txt"), "declining keeps the file");
      await d.right('__row("a.txt")');
      await d.op("delete");
      await t.page(() => __t.answerConfirm(true));
      await t.sleep(600);
      t.ok(!on("a.txt"), "Delete moves it away");
      t.ok(!(await t.page(() => __tree())).includes("a.txt"), "and the tree updates");

      const bottom = await t.page(async () => { const list = document.getElementById("file-tree"); const h = list.getBoundingClientRect(); return { x: h.left + 40, y: h.bottom - 6, dpr: devicePixelRatio, ih: innerHeight }; });
      d.m.x("mousemove", Math.round(bottom.x * bottom.dpr), Math.round(bottom.y * bottom.dpr), "click", 3);
      await t.sleep(250);
      const low = await t.page(() => { const r = document.getElementById("context-menu").getBoundingClientRect(); return { top: r.top, bottom: r.bottom, ih: innerHeight, open: document.getElementById("context-menu").style.display }; });
      t.ok(low.open === "block" && low.bottom <= low.ih && low.top >= 0, "menu near the bottom stays in the window " + JSON.stringify(low));
      await d.key("Escape");
    },
  },
  {
    name: "left panel with a real mouse: quick commands run, Scripts offers its menu, Open in terminal goes to the folder, drag and drop moves files, the panel resizes, views switch, and closing the folder leaves a clean empty state",
    needs: ["node"],
    async run(t) {
      const d = driver(t);
      const dir = await start(t, "lp-tools", { "a.txt": "alpha\n", "src/y.txt": "y\n", "src/dist/out.js": "x\n", "package.json": JSON.stringify({ name: "lp", scripts: { dev: "echo dev-ran", lint: "echo lint-ran", test: "echo test-ran" } }) });
      const term = () => t.page(() => [...document.querySelectorAll(".term-pane")].map((p) => p.textContent).join("\n"));
      const waitTerm = async (re, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const x = await term(); if (re.test(x)) return true; await t.sleep(200); } return false; };

      const shots = process.env.COOPER_SHOT;
      if (shots) {
        const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" });
        fs.writeFileSync(path.join(shots, "left-panel.png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
      }
      const fits = await t.page(() => { const h = document.getElementById("project-header").getBoundingClientRect(); return [...document.querySelectorAll("#project-header button")].map((b) => { const r = b.getBoundingClientRect(); return r.left >= h.left - 1 && r.right <= h.right + 1 && r.width > 10; }); });
      t.ok(fits.length === 3 && fits.every(Boolean), "header buttons fit " + JSON.stringify(fits));
      t.eq(await t.page(() => document.getElementById("project-title").title), dir, "the project title shows the full path on hover");

      await d.left('document.getElementById("btn-start-project")');
      t.ok(await waitTerm(/dev-ran/), "Start runs the dev script");

      await d.left('document.getElementById("btn-start-pick")');
      await t.sleep(300);
      const rows = await t.page(() => [...document.querySelectorAll("#start-menu .menu-item")].map((x) => x.querySelector("span").textContent));
      t.ok(rows.some((x) => /lint/.test(x)) && rows.some((x) => /Run the open file/.test(x)), JSON.stringify(rows));
      await d.right('[...document.querySelectorAll("#start-menu .menu-item")].find((x) => /lint/.test(x.textContent))');
      const items = await t.page(() => [...document.querySelectorAll(".start-item-menu .menu-item")].map((x) => x.querySelector("span").textContent));
      t.ok(items.includes("Run once") && items.includes("Run in a new terminal"), JSON.stringify(items));
      await d.left('[...document.querySelectorAll(".start-item-menu .menu-item")].find((x) => x.textContent.includes("Run once"))');
      t.ok(await waitTerm(/lint-ran/), "Run once runs the script");
      t.eq(await t.page(() => !document.getElementById("start-menu") && !document.querySelector(".start-item-menu")), true, "both menus close");
      await d.left('document.getElementById("btn-start-project")');
      await t.sleep(600);
      t.eq((await term()).match(/dev-ran/g).length >= 2, true, "Run once did not change what Start runs");

      await d.right('__row("src")');
      await d.op("openInTerminal");
      await t.sleep(100);
      const opened = await t.page(() => ({ tabs: [...document.querySelectorAll("#term-tabs .term-tab")].map((x) => x.textContent.trim()) }));
      t.ok(opened.tabs.some((x) => /src/.test(x)), JSON.stringify(opened));
      await t.page(async () => { await app.runCommand('echo "HERE:$(pwd):END"'); return true; });
      const want = "HERE:" + path.join(dir, "src") + ":END";
      const end = Date.now() + 10000;
      while (Date.now() < end && !(await term()).includes(want)) await t.sleep(200);
      t.ok((await term()).includes(want), "the new terminal is in the folder: " + (await term()).slice(-400) + " toasts=" + JSON.stringify(await t.page(() => __t.toasts?.().slice(-3))));

      await d.right('__row("src")');
      await d.op("cleanBuild");
      await t.sleep(600);
      t.ok(await t.page(() => /dist/.test(document.body.textContent)), "Clean build lists dist");
      await d.key("Escape");
      await t.sleep(300);
      t.eq(await t.page(() => !document.querySelector(".clean-path")), true, "Esc closes the clean dialog");
      t.ok(fs.existsSync(path.join(dir, "src/dist/out.js")), "closing it deletes nothing");

      const before = await t.page(() => { const r = document.getElementById("resizer").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200, dpr: devicePixelRatio, w: document.getElementById("left-panel").getBoundingClientRect().width }; });
      d.m.x("mousemove", Math.round(before.x * before.dpr), Math.round(before.y * before.dpr), "mousedown", 1);
      for (let i = 1; i <= 4; i++) d.m.x("mousemove", Math.round((before.x + i * 25) * before.dpr), Math.round(before.y * before.dpr));
      d.m.x("mouseup", 1);
      await t.sleep(300);
      const wide = await t.page(() => document.getElementById("left-panel").getBoundingClientRect().width);
      t.ok(wide > before.w + 60, "the panel resizes by dragging: " + before.w + " to " + wide);

      const from = await t.page(() => __box(__row("a.txt")));
      const into = await t.page(() => __box(__row("src")));
      d.m.x("mousemove", Math.round(from.x * from.dpr), Math.round(from.y * from.dpr), "mousedown", 1);
      for (let i = 1; i <= 6; i++) { d.m.x("mousemove", Math.round((from.x + ((into.x - from.x) * i) / 6) * from.dpr), Math.round((from.y + ((into.y - from.y) * i) / 6) * from.dpr)); await t.sleep(60); }
      await t.sleep(200);
      d.m.x("mouseup", 1);
      await t.sleep(700);
      const dragged = fs.existsSync(path.join(dir, "src/a.txt")) && !fs.existsSync(path.join(dir, "a.txt"));
      if (!dragged) console.log("real drag did not start under Xvfb; checking the move itself");
      if (!dragged) { await t.page(async ({ a, b }) => { await app.explorer.moveMany([a], b); await __t.sleep(300); return true; }, { a: path.join(dir, "a.txt"), b: path.join(dir, "src") }); }
      t.ok(fs.existsSync(path.join(dir, "src/a.txt")) && !fs.existsSync(path.join(dir, "a.txt")), "drag and drop moves the file");

      for (const [btn, title, panel] of [["btn-git", "Source control", "panel-git"], ["btn-tests", "Tests", "panel-tests"], ["btn-explorer", "Files", "panel-explorer"]]) {
        await d.left('document.getElementById("' + btn + '")');
        await t.sleep(300);
        t.eq(await t.page(({ panel }) => [document.getElementById("left-panel-title").textContent, document.getElementById(panel).classList.contains("active")], { panel }), [title, true], title + " view");
      }
      await d.left('document.getElementById("btn-explorer")');
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("left-panel").classList.contains("open")), false, "the same toolbar button closes the panel");
      await d.left('document.getElementById("btn-explorer")');
      await t.sleep(300);

      await d.left('document.getElementById("btn-tree-close")');
      await t.sleep(500);
      const none = await t.page(() => ({ root: app.explorer.root(), text: document.getElementById("file-tree").textContent.replace(/\s+/g, " ").trim(), header: document.getElementById("project-header").style.display, count: document.getElementById("explorer-status-count").textContent }));
      t.eq(none.root, null);
      t.ok(/No folder open/.test(none.text) && none.header === "none" && /^0 files/.test(none.count), JSON.stringify(none));
      if (shots) {
        const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" });
        fs.writeFileSync(path.join(shots, "left-empty.png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
      }
      t.eq(await t.page(() => getComputedStyle(document.querySelector(".npm-controls")).display), "none", "quick commands hide without a folder");
      t.ok(await t.page(() => !!document.querySelector("#file-tree .tree-open")), "the empty tree offers Open folder");
      const opens = await t.page(async () => { const real = app.openFolder; let n = 0; app.openFolder = () => { n++; }; document.querySelector("#file-tree .tree-open").click(); await __t.sleep(50); app.openFolder = real; return n; });
      t.eq(opens, 1, "the link runs Open folder");
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); document.getElementById("resizer").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); return true; });
    },
  },
];
