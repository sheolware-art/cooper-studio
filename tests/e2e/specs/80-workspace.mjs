import fs from "node:fs";
import path from "node:path";

async function withEnv(t, env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  await t.app.stop();
  await t.app.start();
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    await t.app.stop();
    await t.app.start();
  }
}

const TASKS = `{
  // Cooper reads VS Code's tasks.json, comments and trailing commas included
  "version": "2.0.0",
  "tasks": [
    { "label": "prep", "type": "shell", "command": "echo prepared > prep.txt" },
    { "label": "hello", "type": "shell", "command": "echo", "args": ["hello \${workspaceFolderBasename}"], "options": { "env": { "HEN": "rosie" } }, "dependsOn": "prep", },
    { "label": "build", "type": "shell", "command": "echo built-$HEN > build.txt", "options": { "env": { "HEN": "red" } }, "group": { "kind": "build", "isDefault": true } },
    { "label": "lint", "type": "npm", "script": "lint" },
  ],
}`;

const LAUNCH = `{
  "version": "0.2.0",
  /* a block comment */
  "configurations": [
    {
      "name": "Run app",
      "type": "node",
      "request": "launch",
      "program": "\${workspaceFolder}/app.js",
      "args": ["--hens", "3"],
      "env": { "FARM": "yes" },
      "preLaunchTask": "prep",
    },
  ],
}`;

const APP = "require('fs').writeFileSync(__dirname + '/ran.json', JSON.stringify({ args: process.argv.slice(2), farm: process.env.FARM, prep: require('fs').existsSync(__dirname + '/prep.txt') }));\n";

export default [
  {
    name: "the settings page has a search box that keeps only the matching settings and opens their groups",
    async run(t) {
      const r = await t.page(async () => {
        const out = {};
        const right = document.getElementById("right-panel");
        if (!right.classList.contains("open") || right.dataset.view !== "settings") ui.togglePanel("settings");
        out.box = !!document.getElementById("settings-search");
        out.blame = app.settingsSearch("blame");
        out.minimap = app.settingsSearch("minimap");
        out.twoWords = app.settingsSearch("minimap char");
        out.none = app.settingsSearch("zzzz");
        out.count = document.querySelector(".settings-search-count").textContent;
        const visibleGroup = app.settingsSearch("breadcrumbs") && [...document.querySelectorAll("#panel-settings .setting-group.search-hit")].map((g) => g.getBoundingClientRect().height > 40);
        out.groupOpen = visibleGroup;
        app.settingsSearch("");
        out.cleared = document.querySelectorAll("#panel-settings .search-miss").length === 0 && !document.getElementById("panel-settings").classList.contains("is-searching");
        ui.togglePanel("settings");
        return out;
      });
      t.eq(r.box, true);
      t.eq(r.blame, ["Show who changed the current line (git blame)"]);
      t.ok(r.minimap.includes("Minimap") && r.minimap.includes("Minimap shows characters") && r.minimap.length >= 3, JSON.stringify(r.minimap));
      t.eq(r.twoWords, ["Minimap shows characters"]);
      t.eq(r.none, []);
      t.eq(r.count, "Nothing found");
      t.eq(r.groupOpen, [true]);
      t.eq(r.cleared, true);
    },
  },
  {
    name: "every save keeps a version in the local history, including the text before the first save, and a version can be compared or restored",
    async run(t) {
      const dir = t.dir("history", { "hen.txt": "one\n" });
      const where = () => t.page(() => window.__step + " | " + __t.toasts().join(" ; ") + " | dialogs: " + [...document.querySelectorAll("[id$=-modal]")].filter((m) => m.style.display === "flex").map((m) => m.id + " " + m.textContent.slice(0, 120)).join(","), null, 5000);
      const r = await t.page(async (dir) => {
        const out = {};
        const rows = () => [...document.querySelectorAll("#command-palette-list .palette-item")];
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          await app.openFile(dir + "/hen.txt");
          const model = editor.getModel();
          window.__step = "edit";
          for (const text of ["two\n", "three\n"]) {
            model.setValue(text);
            window.__step = "save " + text;
            await app.saveFile();
            await __t.sleep(150);
          }
          window.__step = "save again";
          await app.saveFile();
          window.__step = "list";
          await __t.until(async () => (await app.workspace.history(dir + "/hen.txt")).length === 3, 5000);
          out.versions = await Promise.all((await app.workspace.history(dir + "/hen.txt")).map((v) => window.__TAURI__.core.invoke("history_read", { path: dir + "/hen.txt", id: v.id })));
          window.__step = "compare";
          const comparing = app.workspace.compareVersion(dir + "/hen.txt");
          await __t.until(() => document.getElementById("command-palette-modal").style.display === "flex" && rows().length === 3, 5000);
          out.rows = rows().map((x) => x.querySelector(".quick-name").textContent);
          rows()[2].click();
          window.__step = "compare picked";
          await comparing;
          window.__step = "compare done";
          await __t.until(() => !!document.querySelector(".monaco-diff-editor"), 5000);
          out.diffOld = monaco.editor.getModels().some((m) => m.getValue() === "one\n" && m !== model);
          ui.closeDiff();
          window.__step = "restore";
          const restoring = app.workspace.restoreVersion(dir + "/hen.txt");
          await __t.until(() => document.getElementById("command-palette-modal").style.display === "flex" && /Restore/.test(document.getElementById("command-palette-input").placeholder) && rows().length === 3, 5000);
          rows()[2].click();
          window.__step = "restore picked";
          await restoring;
          window.__step = "restored";
          out.restored = model.getValue();
          out.dirty = app.explorer.isDirty(dir + "/hen.txt");
          editor.trigger("test", "undo", {});
          out.undone = model.getValue();
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, dir, 30000).catch(async (e) => ({ error: e.message + " · at " + (await where().catch((x) => String(x))) }));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.versions, ["three\n", "two\n", "one\n"]);
      t.ok(/^Last save · /.test(r.rows[0]) && r.rows.length === 3, JSON.stringify(r.rows));
      t.eq(r.diffOld, true);
      t.eq(r.restored, "one\n");
      t.eq(r.dirty, true);
      t.eq(r.undone, "three\n");
    },
  },
  {
    name: "tasks.json and launch.json from VS Code work: tasks with dependsOn and env run in the terminal, Ctrl+Shift+B runs the build task, and a launch configuration starts the debugger after its preLaunchTask",
    needs: ["node"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const dir = t.dir("vscode-proj", { ".vscode/tasks.json": TASKS, ".vscode/launch.json": LAUNCH, "app.js": APP, "package.json": "{\"scripts\":{\"lint\":\"echo lint\"}}" });
      const r = await t.page(async ({ dir, name }) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          await __t.until(() => app.workspace.tasks().length === 4, 10000);
          out.tasks = app.workspace.tasks();
          out.configs = app.workspace.configs();
          out.palette = app.commands.all().filter((c) => /^vscode\./.test(c.id)).map((c) => c.cat + ": " + c.title);
          await app.workspace.runTask("hello");
          out.helloShown = await __t.until(() => [...document.querySelectorAll(".term-pane .term-card-body")].map((p) => p.textContent).join("\n").includes("hello " + name), 15000).then(Boolean);
          out.prepFirst = await app.fsx.exists(dir + "/prep.txt");
          await app.fsx.writeText(dir + "/prep.txt", "");
          await app.commands.exec("task.build");
          await __t.until(() => app.fsx.exists(dir + "/build.txt"), 15000);
          out.build = (await app.fsx.readText(dir + "/build.txt")).trim();
          await app.fsx.writeText(dir + "/prep.txt", "");
          await window.__TAURI__.core.invoke("move_to_trash", { path: dir + "/prep.txt" }).catch(() => {});
          await app.workspace.startConfig("Run app");
          await __t.until(() => app.fsx.exists(dir + "/ran.json"), 30000);
          await __t.until(() => app.debug.state().status === "idle", 20000);
          out.ran = JSON.parse(await app.fsx.readText(dir + "/ran.json"));
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir, name: path.basename(dir) }, 120000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.helloShown, true);
      t.eq(r.tasks.map((x) => x.label), ["prep", "hello", "build", "lint"]);
      t.ok(r.tasks[1].line.startsWith("echo prepared > prep.txt && env HEN=rosie sh -c '") && r.tasks[1].line.includes("hello " + path.basename(dir)), r.tasks[1].line);
      t.eq(r.tasks[3].line, "npm run lint");
      t.eq(r.configs, [{ name: "Run app", type: "node", request: "launch" }]);
      t.ok(r.palette.includes("Task: hello") && r.palette.includes("Debug: Start Run app"), JSON.stringify(r.palette));
      t.eq(r.prepFirst, true);
      t.eq(r.build, "built-red");
      t.eq(r.ran, { args: ["--hens", "3"], farm: "yes", prep: true });
    },
  },
  {
    name: "Cooper opens the folder it is started with, and New window starts another Cooper on a folder",
    async run(t) {
      const dir = t.dir("start-folder", { "a.txt": "a\n" });
      const other = t.dir("other-folder", {});
      const log = path.join(t.dir("newwin", {}), "log.txt");
      const r = await withEnv(t, { COOPER_OPEN_FOLDER: dir, COOPER_NEW_WINDOW_LOG: log }, () => t.page(async ({ other }) => {
        const out = {};
        await __t.until(() => !!app.explorer.root(), 10000);
        out.root = app.explorer.root();
        out.ok = await app.workspace.newWindow(other);
        out.bad = await app.workspace.newWindow(other + "/missing");
        out.toast = __t.lastToast();
        await app.commands.exec("window.new");
        return out;
      }, { other }, 30000));
      t.eq(r.root, fs.realpathSync(dir));
      t.eq(r.ok, true);
      t.eq(r.bad, false);
      t.ok(/is not a folder/.test(r.toast), r.toast);
      t.eq(fs.readFileSync(log, "utf8").split("\n"), [other, "", ""]);
    },
  },
];
