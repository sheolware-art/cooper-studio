import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const git = (cwd, ...args) => spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });

export default [
  {
    name: "Git view extras: stage one change from the editor, Sync pushes and pulls, Undo last commit keeps the changes staged, branches rename and delete, Up brings back an earlier message, and changes show as a tree",
    async run(t) {
      const remote = t.dir("gv-remote", {});
      git(remote, "init", "-q", "--bare");
      const lines = Array.from({ length: 12 }, (_, i) => "line " + (i + 1)).join("\n") + "\n";
      const dir = t.dir("gv-local", { "a.txt": lines, "src/deep/b.txt": "b\n" });
      git(dir, "init", "-q");
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", "first");
      git(dir, "remote", "add", "origin", remote);
      git(dir, "push", "-q", "-u", "origin", "main");
      const other = t.dir("gv-other", {});
      fs.rmSync(other, { recursive: true, force: true });
      spawnSync("git", ["clone", "-q", remote, other]);

      const r = await t.page(async ({ dir }) => {
        const out = {};
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!document.getElementById("left-panel").classList.contains("open") || document.getElementById("left-panel").dataset.view !== "git") ui.togglePanel("git");
        await app.openFile(dir + "/a.txt");
        const m = editor.getModel();
        m.pushEditOperations([], [{ range: new monaco.Range(2, 1, 2, 7), text: "LINE TWO" }, { range: new monaco.Range(9, 1, 9, 7), text: "LINE NINE" }], () => null);
        await app.saveFile();
        await __t.until(() => app.gitGutter.hunks().length === 2, 8000);
        await app.gitGutter.stageAt(2);
        await __t.until(() => app.gitGutter.hunks().length === 1, 8000);
        const cached = await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["diff", "--cached", "--unified=0"], input: null, timeout: 20 });
        const work = await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["diff", "--unified=0"], input: null, timeout: 20 });
        out.stagedOnly2 = /LINE TWO/.test(cached.stdout) && !/LINE NINE/.test(cached.stdout);
        out.workOnly9 = /LINE NINE/.test(work.stdout) && !/LINE TWO/.test(work.stdout);

        await app.scm.refresh();
        { const m = document.getElementById("scm-message"); m.value = "stage two"; m.dispatchEvent(new Event("input", { bubbles: true })); }
        await app.scm.commit();
        await __t.until(() => app.scm.state.ahead === 1, 8000).catch(() => {});
        out.afterCommit = JSON.stringify({ ahead: app.scm.state.ahead, staged: app.scm.state.staged.length, toasts: __t.toasts?.().slice(-3), log: (await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["log", "--oneline", "-3"], input: null, timeout: 20 })).stdout });
        await __t.until(() => document.querySelector("#panel-git .scm-sync.has-work"), 4000);
        out.syncHasWork = !!document.querySelector("#panel-git .scm-sync.has-work");
        out.syncClass = document.querySelector("#panel-git .scm-sync")?.className + " ahead=" + app.scm.state.ahead + " up=" + app.scm.state.upstream;
        await app.scm.sync();
        await __t.until(() => app.scm.state.ahead === 0, 15000);
        const pushed = await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["rev-parse", "HEAD", "origin/main"], input: null, timeout: 20 });
        const [h1, h2] = pushed.stdout.trim().split("\n");
        out.syncPushed = !!h1 && h1 === h2;

        const box = document.getElementById("scm-message");
        box.value = "";
        box.focus();
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
        out.history = box.value;
        box.value = "";
        app.scm.state.draft = "";

        window.ui.confirm = async () => true;
        await app.scm.undoLastCommit();
        await __t.until(() => app.scm.state.staged.length === 1, 8000);
        out.undo = { staged: app.scm.state.staged.map((x) => x.rel), message: document.getElementById("scm-message")?.value };
        await app.scm.commit();
        await __t.until(() => !app.scm.state.staged.length, 8000);

        await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["branch", "spare"], input: null, timeout: 20 });
        const prompt = window.ui.prompt;
        window.ui.prompt = async () => "renamed-main";
        await app.scm.renameBranch();
        window.ui.prompt = prompt;
        await __t.until(() => app.scm.state.branch === "renamed-main", 8000);
        out.renamed = app.scm.state.branch;
        app.scm.deleteBranch(document.querySelector("#panel-git .scm-branch"));
        await __t.until(() => [...document.querySelectorAll(".status-menu .menu-item")].some((x) => x.textContent.trim() === "spare"), 5000);
        [...document.querySelectorAll(".status-menu .menu-item")].find((x) => x.textContent.trim() === "spare").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        await __t.until(async () => !(await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["branch", "--list", "spare"], input: null, timeout: 20 })).stdout.trim(), 8000);
        out.deleted = !(await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["branch", "--list", "spare"], input: null, timeout: 20 })).stdout.trim();

        await app.fsx.writeText(dir + "/src/deep/b.txt", "changed\n");
        await __t.until(async () => { await app.scm.refresh(); return app.scm.state.changes.some((c) => c.rel === "src/deep/b.txt"); }, 8000);
        app.scm.setTree(true);
        out.tree = [...document.querySelectorAll("#panel-git .scm-folder .scm-name")].map((x) => x.textContent);
        app.scm.setTree(false);
        out.list = document.querySelectorAll("#panel-git .scm-folder").length;
        return out;
      }, { dir }, 90000);
      t.ok(r.stagedOnly2 && r.workOnly9, "Stage in the change view stages only that change: " + JSON.stringify(r));
      t.ok(r.syncHasWork, "Sync lights up when there is something to push: " + r.syncClass + " " + r.afterCommit);
      t.ok(r.syncPushed, "Sync pushes the commit");
      t.eq(r.history, "stage two", "Up in an empty message box brings back the last message");
      t.ok(r.undo.staged.includes("a.txt") && r.undo.message === "stage two", "Undo last commit keeps its changes staged and brings the message back: " + JSON.stringify(r.undo));
      t.eq(r.renamed, "renamed-main", "the branch is renamed");
      t.ok(r.deleted, "the other branch is deleted");
      t.ok(r.tree.includes("src/deep"), "the tree view groups the change under its folder: " + JSON.stringify(r.tree));
      t.eq(r.list, 0, "and the list view has no folder rows");

      await t.page(async ({ dir }) => { await window.__TAURI__.core.invoke("git_run", { cwd: dir, args: ["push", "-q", "-u", "origin", "renamed-main"], input: null, timeout: 30 }); return true; }, { dir });
      git(other, "fetch", "-q", "origin");
      git(other, "checkout", "-q", "-b", "work", "origin/renamed-main");
      fs.writeFileSync(path.join(other, "from-other.txt"), "o\n");
      git(other, "add", ".");
      git(other, "commit", "-q", "-m", "other");
      git(other, "push", "-q", "origin", "HEAD:renamed-main");
      const pulled = await t.page(async ({ dir }) => {
        await app.scm.refresh();
        await app.scm.sync();
        await __t.until(() => app.fsx.exists(dir + "/from-other.txt"), 15000);
        return app.fsx.exists(dir + "/from-other.txt");
      }, { dir }, 40000);
      t.ok(pulled, "Sync also pulls what others pushed");
    },
  },
  {
    name: "Tests view extras: Debug starts the debugger on the right test for pytest, Go, Jest and Rust, a Debug lens sits next to Run, and Watch runs the tests again on save",
    async run(t) {
      const fake = `#!/bin/sh
for a in "$@"; do case "$a" in --junitxml=*) out="\${a#--junitxml=}";; esac; done
echo run >> "$(dirname "$0")/../../calls.log"
cat > "$out" <<'XML'
<?xml version="1.0"?><testsuites><testsuite name="pytest"><testcase classname="test_farm" name="test_good" file="test_farm.py" line="1" time="0.01"/></testsuite></testsuites>
XML
exit 0
`;
      const dir = t.dir("tv", {
        "test_farm.py": "def test_good():\n    assert True\n", "pytest.ini": "[pytest]\n", ".venv/bin/python": fake,
        "barn_test.go": "package barn\n\nimport \"testing\"\n\nfunc TestHay(t *testing.T) {}\n", "go.mod": "module barn\n\ngo 1.22\n",
        "web/package.json": JSON.stringify({ devDependencies: { jest: "29" } }), "web/coop.test.js": "test('lays eggs', () => {});\n", "web/node_modules/jest/bin/jest.js": "",
      });
      fs.chmodSync(path.join(dir, ".venv/bin/python"), 0o755);
      const r = await t.page(async ({ dir }) => {
        const out = {};
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.tests.scan();
        const calls = [];
        const real = app.debug.startWith;
        app.debug.startWith = async (cfg) => { calls.push(cfg); };
        const id = (file) => app.tests.list().find((f) => f.file === file).tests[0].id;
        await app.tests.debug(id("test_farm.py"));
        await app.tests.debug(id("barn_test.go"));
        await app.tests.debug(id("web/coop.test.js"));
        app.debug.startWith = real;
        out.calls = calls.map((c) => ({ module: c.module, mode: c.mode, program: c.program ? c.program.split("/").slice(-3).join("/") : c.program, args: c.args }));
        await app.openFile(dir + "/test_farm.py");
        await __t.sleep(800);
        const lenses = await window.editor._commandService.executeCommand("_executeCodeLensProvider", editor.getModel().uri).catch(() => null);
        out.lenses = (lenses || []).map((l) => l.command?.title).filter(Boolean);
        app.tests.watch(true);
        out.watchBtn = !!document.querySelector("#panel-tests .tx-watch.is-on") || !document.getElementById("panel-tests")?.offsetParent;
        editor.getModel().pushEditOperations([], [{ range: new monaco.Range(2, 1, 2, 1), text: "    x = 1\n" }], () => null);
        await app.saveFile();
        await __t.until(() => app.fsx.exists(dir + "/calls.log"), 10000);
        await __t.until(() => !app.tests.list().some((f) => f.tests.some((x) => x.status === "running")), 10000);
        out.watched = await app.fsx.exists(dir + "/calls.log");
        app.tests.watch(false);
        return out;
      }, { dir }, 60000);
      t.eq(r.calls[0].module, "pytest", "pytest runs under the Python debugger as a module");
      t.ok(/test_farm\.py::test_good$/.test(r.calls[0].args.join(" ")), "on that test: " + JSON.stringify(r.calls[0]));
      t.ok(r.calls[1].mode === "test" && r.calls[1].args.join(" ").includes("^TestHay$"), "Go runs in test mode on that test: " + JSON.stringify(r.calls[1]));
      t.ok(/jest\/bin\/jest\.js$/.test(r.calls[2].program) && r.calls[2].args.includes("--runInBand") && r.calls[2].args.includes("^lays eggs$"), "Jest runs in one process on that test: " + JSON.stringify(r.calls[2]));
      t.ok(r.lenses.some((x) => /Run test/.test(x)) && r.lenses.includes("Debug"), "the editor shows Run test and Debug above the test: " + JSON.stringify(r.lenses));
      t.ok(r.watched, "Watch runs the tests again after a save");
    },
  },
  {
    name: "Debug test on a real Rust crate builds the test binary and points the debugger at it",
    needs: ["cargo"],
    async run(t) {
      const dir = t.dir("tv-rust", { "Cargo.toml": "[package]\nname = \"hens\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[lib]\npath = \"src/lib.rs\"\n", "src/lib.rs": "pub fn eggs() -> u32 { 3 }\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn counts_eggs() {\n        assert_eq!(super::eggs(), 3);\n    }\n}\n" });
      const env = { RUSTUP_HOME: process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup"), CARGO_HOME: process.env.CARGO_HOME || path.join(os.homedir(), ".cargo") };
      const saved = { RUSTUP_HOME: process.env.RUSTUP_HOME, CARGO_HOME: process.env.CARGO_HOME };
      Object.assign(process.env, env);
      await t.app.stop();
      await t.app.start();
      const r = await t.page(async ({ dir }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.tests.scan();
        const calls = [];
        const real = app.debug.startWith;
        app.debug.startWith = async (cfg) => { calls.push(cfg); };
        const id = app.tests.list().find((f) => f.file.endsWith("lib.rs")).tests[0].id;
        await app.tests.debug(id);
        app.debug.startWith = real;
        const c = calls[0] || {};
        return { program: c.program || "", exists: c.program ? await app.fsx.exists(c.program) : false, args: c.args || [], toasts: __t.toasts?.() };
      }, { dir }, 240000);
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      t.ok(r.exists && /target\/debug\/deps\/hens-/.test(r.program), "the test binary is built: " + JSON.stringify(r));
      t.eq(r.args.slice(0, 2), ["counts_eggs", "--exact"], "and runs just that test");
    },
  },
  {
    name: "Outline extras: the filter shows matching symbols with their parents and marks the letters, and the sort order changes between position, name and kind",
    async run(t) {
      const dir = t.dir("ol-more", { "farm.js": "function zebra() {}\nfunction apple() {}\nclass Barn {\n  feedHens() {}\n  milkCow() {}\n}\nconst count = 3;\n" });
      const r = await t.page(async ({ dir }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!document.getElementById("left-panel").classList.contains("open") || (document.getElementById("left-panel").dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer");
        app.outline.open(true);
        await app.openFile(dir + "/farm.js");
        await __t.until(() => app.outline.state().rows.length >= 4, 10000);
        const names = () => [...document.querySelectorAll("#outline .outline-row .outline-name")].map((n) => n.textContent);
        const out = { start: names() };
        app.outline.sort("name");
        out.byName = names();
        app.outline.sort("position");
        app.outline.filter("hen");
        out.filtered = names();
        out.marked = [...document.querySelectorAll("#outline .outline-name mark")].map((m) => m.textContent);
        app.outline.filter("");
        document.querySelector("#outline .outline-filter").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        out.after = names().length;
        return out;
      }, { dir }, 30000);
      t.eq(r.start.slice(0, 3), ["zebra", "apple", "Barn"], "by position first: " + JSON.stringify(r.start));
      t.ok(r.byName.indexOf("apple") < r.byName.indexOf("zebra") && r.byName.indexOf("Barn") < r.byName.indexOf("zebra"), "By name sorts alphabetically: " + JSON.stringify(r.byName));
      t.eq(r.filtered, ["Barn", "feedHens"], "the filter keeps the match and its parent");
      t.eq(r.marked, ["Hen"], "and marks the matching letters");
      t.ok(r.after >= 5, "Esc clears the filter");
    },
  },
];
