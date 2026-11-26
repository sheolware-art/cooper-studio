import fs from "node:fs";
import path from "node:path";

function repo(t, name, files) {
  const dir = t.dir(name, files);
  t.sh("git", ["init", "-q", "-b", "main"], dir);
  t.sh("git", ["add", "-A"], dir);
  t.sh("git", ["commit", "-q", "-m", "ilk"], dir);
  return dir;
}

export default [
  {
    name: "source control stages, commits and creates a branch",
    needs: ["git"],
    async run(t) {
      const dir = repo(t, "scm", { "a.txt": "a\n" });
      fs.writeFileSync(path.join(dir, "a.txt"), "a\nb\n");
      fs.writeFileSync(path.join(dir, "yeni.txt"), "yeni\n");
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        ui.leftView("git");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("git");
        await app.scm.refresh();
        await __t.until(() => document.querySelectorAll("#panel-git .scm-row").length >= 2, 8000);
        const before = [...document.querySelectorAll("#panel-git .scm-row")].map((r) => r.dataset.rel + "=" + r.querySelector(".scm-code").textContent);
        const msg = document.getElementById("scm-message");
        msg.value = 'ikinci "commit"';
        msg.dispatchEvent(new Event("input"));
        document.querySelector(".scm-commit-btn").click();
        const ask = await __t.answerConfirm(true);
        await __t.until(() => /Committed/.test(__t.lastToast()), 10000);
        document.querySelector(".scm-branch").click();
        await __t.until(() => document.querySelector(".status-menu .menu-item"), 4000);
        document.querySelector(".status-menu .menu-item").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        await __t.answerPrompt("ozellik/deneme");
        await __t.until(() => /Switched to new branch/.test(__t.lastToast()), 8000);
        ui.togglePanel("git");
        return { before, ask };
      }, dir);
      t.eq(r.before.sort(), ["a.txt=M", "yeni.txt=U"]);
      t.ok(/Stage all/.test(r.ask), r.ask);
      t.eq(t.sh("git", ["log", "-1", "--format=%s"], dir).trim(), 'ikinci "commit"');
      t.eq(t.sh("git", ["branch", "--show-current"], dir).trim(), "ozellik/deneme");
      t.eq(t.sh("git", ["status", "--porcelain"], dir).trim(), "");
    },
  },
  {
    name: "gutter marks show changes and Revert puts them back",
    needs: ["git"],
    async run(t) {
      const lines = Array.from({ length: 10 }, (_, i) => "satir " + (i + 1)).join("\n") + "\n";
      const dir = repo(t, "gutter", { "a.txt": lines });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/a.txt");
        await __t.sleep(500);
        const m = editor.getModel();
        const orig = m.getValue();
        editor.executeEdits("test", [
          { range: new monaco.Range(3, 1, 3, m.getLineMaxColumn(3)), text: "satir 3 DEGISTI" },
          { range: new monaco.Range(5, m.getLineMaxColumn(5), 5, m.getLineMaxColumn(5)), text: "\nEK" },
          { range: new monaco.Range(8, 1, 9, 1), text: "" },
        ]);
        await __t.until(() => app.gitGutter.hunks().length === 3, 5000);
        const hunks = app.gitGutter.hunks().map((h) => h.kind + ":" + h.start);
        for (let i = 0; i < 5 && app.gitGutter.hunks().length; i++) {
          editor.setPosition({ lineNumber: app.gitGutter.hunks()[0].start, column: 1 });
          app.gitGutter.peek();
          await __t.until(() => document.querySelector(".cooper-peek-btn"), 3000);
          [...document.querySelectorAll(".cooper-peek-btn")].find((b) => b.textContent.trim() === "Revert").click();
          await __t.sleep(400);
        }
        const same = m.getValue() === orig;
        await __t.closeAll();
        return { hunks, same };
      }, dir);
      t.eq(r.hunks, ["modified:3", "added:6", "deleted:8"]);
      t.eq(r.same, true);
    },
  },
];
