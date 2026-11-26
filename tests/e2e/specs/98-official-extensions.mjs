import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const C = ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test"];

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

async function open(t, dir, file) {
  await t.page(pageHelpers);
  await t.page(async ({ dir, file }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (file) await app.openFile(dir + "/" + file);
    await __t.sleep(300);
    return true;
  }, { dir, file });
}

async function shot(t, name) {
  if (!process.env.COOPER_SHOT) return;
  await t.sleep(500);
  const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" });
  fs.writeFileSync(path.join(process.env.COOPER_SHOT, name + ".png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
}

const drop = (t, id) => t.page(async (id) => { if (app.extensions.list().some((x) => x.id === id)) await app.extensions.drop(id); return true; }, id);

export default [
  {
    name: "official extensions: the Add-ons page offers them, Install with a real click turns Git Graph on, and the graph shows branches, merges, files and diffs, branches from the menu, and turns off cleanly",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = t.dir("gg", { "a.txt": "one\n" });
      const g = (...a) => t.sh("git", a, dir).toString();
      g("init", "-q", "-b", "main");
      g("add", "-A"); g(...C, "commit", "-q", "-m", "first");
      g("checkout", "-q", "-b", "feature");
      fs.writeFileSync(path.join(dir, "b.txt"), "feature\n"); g("add", "-A"); g(...C, "commit", "-q", "-m", "add feature file");
      g("checkout", "-q", "main");
      fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n"); g("add", "-A"); g(...C, "commit", "-q", "-m", "second line");
      g(...C, "merge", "-q", "--no-ff", "-m", "merge feature", "feature");
      g("tag", "v1");
      await drop(t, "git-graph");
      await open(t, dir);
      await t.page(async () => { const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view); return true; });
      await d.left('document.getElementById("btn-addons")');
      t.ok(await until(t, () => document.querySelectorAll('#panel-addons .ai-card[data-provider^="ext-official-"]').length === 4), "four official extensions are offered");
      await t.page(() => { document.querySelector('#panel-addons .ai-card[data-provider="ext-official-git-graph"]').scrollIntoView({ block: "center" }); return true; });
      await d.left('[...document.querySelector(\'#panel-addons .ai-card[data-provider="ext-official-git-graph"]\').querySelectorAll("button")].find((b) => b.textContent === "Install")');
      t.ok(await until(t, () => app.extensions.list().some((x) => x.id === "git-graph") && !!app.gitGraph), "Install turns it on");
      t.ok(await until(t, () => !document.querySelector('#panel-addons .ai-card[data-provider="ext-official-git-graph"]')), "and it leaves the official list");
      await t.page(() => { ui.togglePanel("addons"); return true; });

      await d.left('document.querySelector(".editor-area, #editor-groups") || document.body').catch(() => {});
      await d.key("ctrl+alt+g");
      t.ok(await until(t, () => document.querySelectorAll(".gg-view .gg-row").length === 4), "Ctrl+Alt+G shows all four commits");
      const top = await t.page(() => document.querySelector(".gg-view .gg-row").textContent);
      t.ok(/merge feature/.test(top) && /main/.test(top) && /v1/.test(top), "the newest commit with its branch and tag: " + top);
      t.ok(await t.page(() => document.querySelector(".gg-view .gg-row svg circle").getAttribute("fill").includes("bg-1")), "a merge is drawn as a hollow dot");
      t.ok(await t.page(() => Math.max(...[...document.querySelectorAll(".gg-view .gg-row svg")].map((s) => Number(s.getAttribute("width")))) >= 30), "two lanes are drawn");
      await d.left('[...document.querySelectorAll(".gg-view .gg-row")].find((r) => /add feature file/.test(r.textContent))');
      t.ok(await until(t, () => /b\.txt/.test(document.querySelector(".gg-view .gg-info")?.textContent || "")), "a click lists the commit's files");
      t.ok(await until(t, () => !!document.querySelector(".gg-view .gg-diff .monaco-diff-editor") && /feature/.test(monaco.editor.getModels().map((m) => m.getValue()).join("|"))), "and shows the change");
      await shot(t, "git-graph");
      await d.left('document.querySelector(".gg-view input.themed-input")');
      await d.type("second");
      t.ok(await until(t, () => document.querySelectorAll(".gg-view .gg-row").length === 1), "the filter narrows the list");
      await d.key("ctrl+a");
      await d.key("BackSpace");
      t.ok(await until(t, () => document.querySelectorAll(".gg-view .gg-row").length === 4), "and clears");
      await d.right('[...document.querySelectorAll(".gg-view .gg-row")].find((r) => /^.*first/.test(r.textContent) && !/merge/.test(r.textContent))');
      await t.sleep(200);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((x) => /Create branch here/.test(x.textContent))');
      await t.sleep(250);
      await d.type("from-first");
      await d.key("Return");
      const end = Date.now() + 6000;
      while (Date.now() < end && g("branch", "--show-current").trim() !== "from-first") await t.sleep(150);
      t.eq(g("branch", "--show-current").trim(), "from-first", "the menu creates and switches to a branch");
      t.ok(await until(t, () => /from-first/.test(document.querySelector(".gg-view .gg-list").textContent)), "the graph shows it");
      g("checkout", "-q", "main");
      await d.left('[...document.querySelectorAll(".gg-view .gg-head button")].find((b) => b.textContent === "Close")');
      t.eq(await t.page(() => !!document.querySelector(".gg-view")), false, "Close closes it");
      await t.page(() => { const l = document.getElementById("left-panel"); if (!l.classList.contains("open") || l.dataset.view !== "git") ui.togglePanel("git"); return true; });
      t.ok(await until(t, () => !!document.querySelector("#panel-git .gg-open")), "the Git panel gets a graph button");
      await d.left('document.querySelector("#panel-git .gg-open")');
      t.ok(await until(t, () => !!document.querySelector(".gg-view")), "which opens the graph");
      await t.page(async () => { await app.extensions.setEnabled("git-graph", false); return true; });
      t.eq(await t.page(() => ({ view: !!document.querySelector(".gg-view"), btn: !!document.querySelector(".gg-open"), api: !!app.gitGraph, cmd: app.commands.all().some((c) => /git-graph/.test(c.id)) })), { view: false, btn: false, api: false, cmd: false }, "turning it off removes everything");
      await drop(t, "git-graph");
      await t.page(() => { ui.togglePanel("git"); return true; });
    },
  },
  {
    name: "official Test Coverage: lcov lines turn green and red, the status bar shows the percent, a click hides it, a new report updates it, and it guesses the coverage command",
    async run(t) {
      const code = "function a(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\n";
      const dir = t.dir("cov", { "src/a.js": code, "package.json": JSON.stringify({ name: "cov", devDependencies: { vitest: "1.0.0" } }) });
      const lcov = (hits) => "TN:\nSF:src/a.js\n" + hits.map(([l, n]) => "DA:" + l + "," + n).join("\n") + "\nend_of_record\n";
      fs.mkdirSync(path.join(dir, "coverage"));
      fs.writeFileSync(path.join(dir, "coverage/lcov.info"), lcov([[1, 1], [2, 1], [3, 0], [5, 1]]));
      const d = driver(t);
      await drop(t, "test-coverage");
      await open(t, dir, "src/a.js");
      await t.page(async () => { await app.extensions.installOfficial("test-coverage"); return true; });
      t.ok(await until(t, () => !!app.coverage && app.coverage.files().size === 1), "the report is read");
      const marks = () => t.page(() => { const m = editor.getModel(); const out = {}; for (const dd of m.getAllDecorations()) { const c = dd.options.className; if (/cov-/.test(c || "")) out[dd.range.startLineNumber] = c; } return out; });
      t.ok(await until(t, () => editor.getModel().getAllDecorations().some((x) => x.options.className === "cov-miss")), "marks appear");
      t.eq(await marks(), { 1: "cov-hit", 2: "cov-hit", 3: "cov-miss", 5: "cov-hit" }, "covered lines green, missed red");
      const item = 'document.querySelector("[data-extension=test-coverage], .status-bar .ext-status")';
      t.ok(await until(t, () => [...document.querySelectorAll(".status-bar *")].some((n) => /75% file/.test(n.textContent))), "the status bar shows 75%");
      await d.left('[...document.querySelectorAll(".status-bar *")].find((n) => /% file/.test(n.textContent) && !n.children.length)');
      t.eq(await marks(), {}, "a click hides the marks");
      await d.left('[...document.querySelectorAll(".status-bar *")].find((n) => /% file/.test(n.textContent) && !n.children.length)');
      t.eq(Object.keys(await marks()).length, 4, "another click shows them");
      fs.writeFileSync(path.join(dir, "coverage/lcov.info"), lcov([[1, 1], [2, 1], [3, 1], [5, 1]]));
      t.ok(await until(t, () => [...document.querySelectorAll(".status-bar *")].some((n) => /100% file/.test(n.textContent)), undefined, 8000), "a new report is picked up by itself");
      t.ok(/vitest run --coverage/.test(await t.page(() => app.coverage.command())), "it knows how to run vitest with coverage");
      void item;
      await drop(t, "test-coverage");
      t.eq(await marks(), {}, "removing it clears the marks");
      await t.page(() => __t.closeAll());
    },
  },
  {
    name: "official Merge Editor: a real git conflict opens in three panes from the status bar, accepting each side with real clicks resolves it, and Complete merge saves and stages the file",
    needs: ["git"],
    async run(t) {
      const d = driver(t);
      const dir = t.dir("merge", { "f.txt": "top\nm1\nm2\nm3\nm4\nm5\nbottom\nend\n" });
      const g = (...a) => t.sh("git", a, dir, { ok: true }).toString();
      g("init", "-q", "-b", "main"); g("add", "-A"); g(...C, "commit", "-q", "-m", "base");
      g("checkout", "-q", "-b", "other");
      fs.writeFileSync(path.join(dir, "f.txt"), "top theirs\nm1\nm2\nm3\nm4\nm5\nbottom theirs\nend\n"); g(...C, "commit", "-q", "-am", "theirs");
      g("checkout", "-q", "main");
      fs.writeFileSync(path.join(dir, "f.txt"), "top ours\nm1\nm2\nm3\nm4\nm5\nbottom ours\nend\n"); g(...C, "commit", "-q", "-am", "ours");
      try { t.sh("git", [...C, "merge", "other"], dir); } catch (_) {}
      t.ok(fs.readFileSync(path.join(dir, "f.txt"), "utf8").includes("<<<<<<<"), "git left a conflict");
      await drop(t, "merge-editor");
      await open(t, dir, "f.txt");
      await t.page(async () => { await app.extensions.installOfficial("merge-editor"); return true; });
      t.ok(await until(t, () => [...document.querySelectorAll(".status-bar *")].some((n) => /2 conflicts · Merge editor/.test(n.textContent))), "the status bar counts the conflicts: " + JSON.stringify(await t.page(() => ({ status: [...document.querySelectorAll(".status-bar *")].map((n) => n.textContent).filter((x) => /onflict|Merge/.test(x)), n: app.gitExtra.conflicts(editor.getModel()).length, api: !!app.mergeEditor, probs: app.extensions.problems("merge-editor"), lang: editor.getModel().uri.path }))));
      await d.left('[...document.querySelectorAll(".status-bar *")].find((n) => /Merge editor/.test(n.textContent) && !n.children.length)');
      t.ok(await until(t, () => !!document.querySelector(".me-view")), "a click opens the merge editor");
      const panes = await t.page(() => monaco.editor.getModels().map((m) => m.getValue()));
      t.ok(panes.some((v) => v.startsWith("top ours\nm1\nm2\nm3\nm4\nm5\nbottom ours")), "the left pane is your version");
      t.ok(panes.some((v) => v.startsWith("top theirs\nm1\nm2\nm3\nm4\nm5\nbottom theirs")), "the right pane is the incoming version");
      t.eq(await t.page(() => document.querySelector(".me-count").textContent), "Conflict 1 of 2");
      await shot(t, "merge-editor");
      await d.left('[...document.querySelectorAll(".me-head button")].find((b) => b.textContent === "Accept current")');
      t.ok(await until(t, () => document.querySelector(".me-count").textContent === "Conflict 1 of 1"), "accepting one leaves one: " + await t.page(() => document.querySelector(".me-count").textContent));
      t.eq(await t.page(() => document.querySelector(".me-complete").disabled), true, "Complete waits for the last one");
      await d.left('[...document.querySelectorAll(".me-head button")].find((b) => b.textContent === "Accept incoming")');
      t.ok(await until(t, () => document.querySelector(".me-count").textContent === "No conflicts left"), "none left");
      await d.left('document.querySelector(".me-complete")');
      const end = Date.now() + 6000;
      while (Date.now() < end && !/^M  f\.txt/m.test(g("status", "--porcelain"))) await t.sleep(150);
      t.eq(fs.readFileSync(path.join(dir, "f.txt"), "utf8"), "top ours\nm1\nm2\nm3\nm4\nm5\nbottom theirs\nend\n", "the file has your top and their bottom");
      t.ok(/^M  f\.txt/m.test(g("status", "--porcelain")), "and it is staged: " + g("status", "--porcelain"));
      t.ok(await until(t, () => !document.querySelector(".me-view"), null, 4000), "the merge editor closes");
      await drop(t, "merge-editor");
      await t.page(() => __t.closeAll());
    },
  },
  {
    name: "official Vim Mode with a real keyboard: it starts in normal mode, i inserts, Esc returns, motions and dd/u work, :w saves, it follows a split editor, and turning it off gives normal keys back",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("vim", { "a.txt": "one\ntwo\nthree\n", "b.txt": "bee\n" });
      await drop(t, "vim-mode");
      await open(t, dir, "a.txt");
      await t.page(async () => { await app.extensions.installOfficial("vim-mode"); return true; });
      t.ok(await until(t, () => !!app.vimMode && app.vimMode.attached() >= 1), "Vim attaches to the editor: " + JSON.stringify(await t.page(() => app.extensions.problems("vim-mode"))));
      const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
      const value = () => t.page(() => editor.getModel().getValue());
      const mode = () => t.page(() => document.querySelector(".vim-status .vim-node:not([hidden])")?.textContent || "");
      await d.left(lines);
      await d.key("ctrl+Home");
      await d.type("x");
      await t.sleep(200);
      t.eq(await value(), "ne\ntwo\nthree\n", "normal mode: x deletes a letter instead of typing it");
      await d.type("i");
      await t.sleep(150);
      t.ok(/INSERT/i.test(await mode()), "i enters insert mode: " + await mode());
      await d.type("O");
      await d.key("Escape");
      await t.sleep(150);
      t.eq(await value(), "One\ntwo\nthree\n", "typing in insert mode, Esc back");
      t.ok(!/INSERT/i.test(await mode()), "Esc leaves insert mode: " + await mode());
      await d.type("j");
      await d.type("dd");
      await t.sleep(200);
      t.eq(await value(), "One\nthree\n", "j and dd delete the second line");
      await d.type("u");
      await t.sleep(200);
      t.eq(await value(), "One\ntwo\nthree\n", "u undoes");
      await d.type(":w");
      await t.sleep(150);
      t.ok(await t.page(() => !!document.querySelector(".vim-status input")), "the : command line opens in the status bar");
      await d.key("Return");
      const end = Date.now() + 4000;
      while (Date.now() < end && fs.readFileSync(path.join(dir, "a.txt"), "utf8") !== "One\ntwo\nthree\n") await t.sleep(100);
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "One\ntwo\nthree\n", ":w saves the file");
      await t.page(async (dir) => { app.explorer.split(); await __t.sleep(400); await app.openFile(dir + "/b.txt"); await __t.sleep(400); return true; }, dir);
      t.ok(await until(t, () => app.vimMode.attached() >= 2), "the split editor gets Vim too");
      await d.left(lines);
      await d.key("ctrl+Home");
      await d.type("x");
      await t.sleep(200);
      t.eq(await t.page(() => editor.getModel().getValue()), "ee\n", "and it works there");
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await t.page(() => { app.commands.exec("ext.vim-mode.off"); return true; });
      await t.sleep(300);
      t.eq(await t.page(() => app.vimMode.attached()), 0, "Vim: Turn off detaches it");
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("zz");
      await t.sleep(200);
      t.ok((await t.page(() => editor.getModel().getValue())).includes("zz"), "normal typing is back");
      await t.page(() => { app.commands.exec("ext.vim-mode.on"); return true; });
      t.ok(await until(t, () => app.vimMode.attached() >= 1), "Vim: Turn on brings it back");
      await drop(t, "vim-mode");
      t.eq(await t.page(() => !!document.querySelector(".vim-status")), false, "removing the extension removes its status item");
      await t.page(async () => { for (const m of monaco.editor.getModels()) if (m.uri.scheme === "file") m.setValue(m.getValue().replace("zz", "")); await __t.closeAll(); return true; }).catch(() => {});
      await t.page(() => { if (document.getElementById("custom-confirm-modal").style.display === "flex") document.getElementById("custom-confirm-ok").click(); return true; });
    },
  },
];
