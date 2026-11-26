import fs from "node:fs";
import path from "node:path";

async function shot(t, name) {
  const dir = process.env.COOPER_SHOT;
  if (!dir) return;
  const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" }).catch(() => null);
  if (r?.dataURL) fs.writeFileSync(path.join(dir, name + ".png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
}

function setupMenus() {
window.__right = (node, x, y) => {
  const r = node.getBoundingClientRect();
  const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: x ?? r.left + 10, clientY: y ?? r.top + 5 });
  node.dispatchEvent(ev);
  return ev.defaultPrevented;
};
window.__menu = () => {
  const m = [...document.querySelectorAll(".context-menu")].find((n) => getComputedStyle(n).display !== "none" && n.getBoundingClientRect().height > 0);
  return m ? [...m.querySelectorAll(".menu-item")].filter((x) => getComputedStyle(x).display !== "none").map((x) => (x.querySelector("span")?.textContent || x.textContent).trim() + (x.classList.contains("is-disabled") ? " (off)" : "")) : null;
};
window.__closeMenus = () => { window.ui.closeMenu?.(); document.querySelectorAll(".context-menu").forEach((m) => { if (m.id === "context-menu") m.style.display = "none"; else m.remove(); }); };
return true;
}

export default [
  {
    name: "right-click menus: the file tree, editor tabs, terminal, git panel and problems offer the expected actions, fields get cut/copy/paste, and the browser's own menu never shows",
    needs: ["git"],
    async run(t) {
      const dir = t.dir("menus", { "a.txt": "alpha\n", "b.txt": "beta\n", "src/main.js": "const x = ;\n", "package.json": JSON.stringify({ name: "menus", scripts: { dev: "echo dev", lint: "echo lint" } }), ".vscode/tasks.json": JSON.stringify({ version: "2.0.0", tasks: [{ label: "Say hi", type: "shell", command: "echo hi" }] }) });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test", "commit", "-q", "-m", "start"], dir);
      fs.writeFileSync(path.join(dir, "a.txt"), "alpha changed\n");
      await t.page(setupMenus);
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          const left = document.getElementById("left-panel");
          if (!left.classList.contains("open") || left.dataset.view !== "explorer") ui.togglePanel("explorer");
          await __t.until(() => document.querySelector('#file-tree .file-item[data-path$="/a.txt"]'), 5000);
          const row = (name) => document.querySelector('#file-tree .file-item[data-path$="/' + name + '"]');

          out.treeFile = __right(row("a.txt")) && __menu();
          __closeMenus();
          out.treeDir = __right(row("src")) && __menu();
          __closeMenus();
          app.explorer.select([dir + "/a.txt", dir + "/b.txt"], dir + "/b.txt");
          row("b.txt").classList.add("selected");
          out.treeTwo = __right(row("b.txt")) && __menu();
          [...document.querySelectorAll("#context-menu [data-op=compareSelected]")][0].click();
          await __t.until(() => !!document.querySelector(".monaco-diff-editor"), 5000);
          out.compared = monaco.editor.getModels().some((m) => m.getValue() === "beta\n");
          ui.closeDiff();
          app.explorer.select([dir + "/a.txt"], dir + "/a.txt");
          __right(row("a.txt"));
          const writes = [];
          const write = navigator.clipboard.writeText;
          navigator.clipboard.writeText = async (x) => { writes.push(x); };
          try {
            document.querySelector("#context-menu [data-op=copyRelativePath]").click();
            await __t.sleep(100);
          } finally { navigator.clipboard.writeText = write; }
          out.relative = writes[0] || "";

          await app.openFile(dir + "/a.txt");
          await app.openFile(dir + "/b.txt");
          await app.openFile(dir + "/src/main.js");
          const tab = (name) => [...document.querySelectorAll(".tab[data-path]")].find((x) => x.dataset.path.endsWith("/" + name));
          out.tab = __right(tab("a.txt")) && __menu();
          await window.__shotTab?.();
          [...document.querySelectorAll(".context-menu .menu-item")].find((x) => /Close to the right/.test(x.textContent)).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
          await __t.until(() => document.querySelectorAll(".tab[data-path]").length === 1, 5000);
          out.tabsLeft = [...document.querySelectorAll(".tab[data-path]")].map((x) => x.dataset.path.split("/").pop());

          if (!document.getElementById("bottom-panel").classList.contains("open")) ui.toggleBottomPanel("terminal");
          else ui.bottomView("terminal");
          await __t.until(() => document.querySelector(".term-pane"), 5000);
          out.termOutput = __right(document.querySelector(".term-pane")) && __menu();
          __closeMenus();
          out.termTab = __right(document.querySelector("#term-tabs .term-tab")) && __menu();
          __closeMenus();

          await app.openFile(dir + "/src/main.js");
          ui.bottomView("problems");
          await __t.until(() => document.querySelector("#problems-content .prob-row"), 15000);
          out.problems = __right(document.querySelector("#problems-content .prob-row")) && __menu();
          __closeMenus();
          await __t.until(() => app.workspace.tasks().length === 1, 5000);
          await app.chooseStart(document.getElementById("btn-start-pick"));
          await __t.until(() => document.getElementById("start-menu"), 5000);
          out.scriptRows = [...document.querySelectorAll("#start-menu .menu-item")].map((x) => x.querySelector("span").textContent);
          out.taskRow = !!document.querySelector("#start-menu .start-task");
          const plain = [...document.querySelectorAll("#start-menu .menu-item")].find((x) => /lint/.test(x.textContent));
          plain.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 200, clientY: 200 }));
          out.scriptMenu = [...document.querySelectorAll(".context-menu.start-item-menu .menu-item")].map((x) => x.querySelector("span").textContent);
          __closeMenus();
          document.getElementById("start-menu")?.remove();
          document.getElementById("btn-start-pick")?.classList.remove("is-open");
          if (left.dataset.view !== "git") ui.togglePanel("git");
          await app.scm.refresh();
          await __t.until(() => document.querySelector("#panel-git .scm-row"), 8000);
          out.git = __right(document.querySelector("#panel-git .scm-row")) && __menu();
          __closeMenus();

          app.updateConfig?.("aiWelcomeDone", true);
          const input = document.getElementById("term-input") || document.querySelector("input[type=text]");
          input.value = "hello";
          input.focus();
          input.setSelectionRange(0, 5);
          out.field = __right(input) && __menu();
          __closeMenus();

          const note = document.createElement("div");
          note.textContent = "some plain text";
          note.style.cssText = "position:fixed;left:400px;top:300px;z-index:9999";
          document.body.append(note);
          const range = document.createRange();
          range.selectNodeContents(note);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          out.text = __right(note) && __menu();
          __closeMenus();
          getSelection().removeAllRanges();
          out.emptyPrevented = __right(note);
          out.emptyMenu = __menu();
          note.remove();
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          __closeMenus();
          await __t.closeAll();
        }
        return out;
      }, dir, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(["Open", "Open to the side", "Duplicate", "Open in terminal", "Show in file manager", "File history", "Ask AI about this", "Copy relative path", "Rename", "Delete"].every((x) => r.treeFile.includes(x)), JSON.stringify(r.treeFile));
      t.ok(!r.treeFile.includes("Compare selected files") && !r.treeFile.includes("Search in folder"), JSON.stringify(r.treeFile));
      t.ok(r.treeDir.includes("Search in folder") && r.treeDir.includes("Open in terminal") && !r.treeDir.includes("Open"), JSON.stringify(r.treeDir));
      t.ok(r.treeTwo.includes("Compare selected files") && !r.treeTwo.includes("Rename"), JSON.stringify(r.treeTwo));
      t.eq(r.compared, true);
      t.eq(r.relative, "a.txt");
      t.ok(["Save", "Close", "Close others", "Close to the right", "Close saved", "Close all", "Reveal in file tree", "Copy relative path"].every((x) => r.tab.includes(x)), JSON.stringify(r.tab));
      t.eq(r.tabsLeft, ["a.txt"]);
      t.ok(["Copy (off)", "Paste", "Copy all", "Find…", "Clear", "New terminal"].every((x) => r.termOutput.includes(x)), JSON.stringify(r.termOutput));
      t.ok(r.termTab.includes("Rename…") && r.termTab.includes("Close") && r.termTab.includes("Default shell (from settings)"), JSON.stringify(r.termTab));
      t.ok(r.scriptRows.some((x) => /lint/.test(x)) && r.scriptRows.includes("Say hi") && r.taskRow, JSON.stringify(r.scriptRows));
      t.ok(["Run and make it the Start command", "Run once", "Run in a new terminal", "Make it the Start command", "Debug it", "Copy command"].every((x) => r.scriptMenu.includes(x)), JSON.stringify(r.scriptMenu));
      t.ok(["Go to problem", "Show quick fixes", "Fix with AI", "Copy message", "Copy with location"].every((x) => r.problems.includes(x)), JSON.stringify(r.problems));
      t.ok(["Open file", "Open changes", "Stage", "Discard changes", "Reveal in file tree", "Copy relative path"].every((x) => r.git.includes(x)), JSON.stringify(r.git));
      t.ok(r.field[0] === "Cut" && r.field.includes("Copy") && r.field.includes("Paste") && r.field.includes("Select all"), JSON.stringify(r.field));
      t.ok(r.text[0] === "Copy" && r.text.some((x) => /^Ask AI about/.test(x)), JSON.stringify(r.text));
      t.eq(r.emptyPrevented, true);
      t.eq(r.emptyMenu, null);
    },
  },
  {
    name: "right-click menu screenshots",
    async run(t) {
      if (!process.env.COOPER_SHOT) t.skip("only for screenshots");
      const dir = t.dir("menu-shots", { "a.txt": "alpha\n", "b.txt": "beta\n" });
      await t.page(setupMenus);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open") || left.dataset.view !== "explorer") ui.togglePanel("explorer");
        await __t.until(() => document.querySelector('#file-tree .file-item[data-path$="/a.txt"]'), 5000);
        await __t.sleep(800);
        __right(document.querySelector('#file-tree .file-item[data-path$="/a.txt"]'));
        await __t.sleep(400);
        return true;
      }, dir);
      await shot(t, "menu-tree");
      await t.page(async (dir) => {
        __closeMenus();
        await app.openFile(dir + "/a.txt");
        await app.openFile(dir + "/b.txt");
        __right(document.querySelector(".tab[data-path]"));
        await __t.sleep(400);
        return true;
      }, dir);
      await shot(t, "menu-tab");
      await t.page(async () => {
        __closeMenus();
        const lines = document.querySelector(".monaco-editor .view-lines");
        const r = lines.getBoundingClientRect();
        lines.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: r.left + 60, clientY: r.top + 10 }));
        await __t.sleep(400);
        return true;
      });
      await shot(t, "menu-editor");
      await t.page(async () => { __closeMenus(); app.editorMenu.close(); await __t.closeAll(); return true; });
    },
  },
];
