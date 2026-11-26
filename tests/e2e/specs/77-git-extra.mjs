import fs from "node:fs";
import path from "node:path";

function repo(t, name, files) {
  const dir = t.dir(name, files);
  t.sh("git", ["init", "-q", "-b", "main"], dir);
  return dir;
}

const commit = (t, dir, who, message) => {
  t.sh("git", ["add", "-A"], dir);
  t.sh("git", ["-c", "user.name=" + who, "-c", "user.email=" + who.toLowerCase() + "@farm.test", "commit", "-q", "-m", message], dir);
};

export default [
  {
    name: "a merge conflict is coloured, Accept current / incoming / both resolve it in one click, it can be undone, and the palette resolves all at once",
    needs: ["git"],
    async run(t) {
      const dir = repo(t, "merge", { "farm.txt": "a\nb\nc\n" });
      commit(t, dir, "Hen", "start");
      t.sh("git", ["checkout", "-q", "-b", "feature"], dir);
      fs.writeFileSync(path.join(dir, "farm.txt"), "a\nb-feature\nc\n");
      commit(t, dir, "Hen", "feature change");
      t.sh("git", ["checkout", "-q", "main"], dir);
      fs.writeFileSync(path.join(dir, "farm.txt"), "a\nb-main\nc\n");
      commit(t, dir, "Hen", "main change");
      try { t.sh("git", ["-c", "user.name=Hen", "-c", "user.email=hen@farm.test", "merge", "feature"], dir); } catch (_) {}
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          await app.openFile(dir + "/farm.txt");
          const model = editor.getModel();
          out.regions = app.gitExtra.conflicts(model).map((c) => [c.start, c.mid, c.end, c.current, c.incoming]);
          await __t.until(() => model.getAllDecorations().some((d) => /cf-head-current/.test(d.options.className || "")), 5000);
          out.classes = [...new Set(model.getAllDecorations().map((d) => d.options.className).filter((c) => /^cf-/.test(c || "")))].sort();
          const lensText = () => [...document.querySelectorAll(".codelens-decoration")].map((n) => n.textContent).join(" ");
          await __t.until(() => /Accept incoming/.test(lensText()), 10000);
          out.lens = lensText();
          const link = [...document.querySelectorAll(".codelens-decoration a")].find((a) => a.textContent === "Accept incoming");
          const box = link.getBoundingClientRect();
          for (const type of ["mousedown", "mouseup", "click"]) link.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: box.left + 3, clientY: box.top + 3, button: 0, buttons: type === "mousedown" ? 1 : 0, view: window }));
          await __t.until(() => !app.gitExtra.conflicts(model).length, 5000);
          out.incoming = model.getValue();
          out.toast = __t.lastToast();
          editor.trigger("test", "undo", {});
          out.undone = app.gitExtra.conflicts(model).length;
          await app.commands.exec("merge.allBoth");
          out.both = model.getValue();
          editor.trigger("test", "undo", {});
          app.gitExtra.resolveAll(model, "current");
          out.current = model.getValue();
          out.paletteHasMerge = app.commands.all().some((c) => c.id === "merge.allIncoming");
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, dir, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.regions, [[2, 4, 6, "HEAD", "feature"]]);
      t.eq(r.classes, ["cf-current", "cf-head cf-head-current", "cf-head cf-head-incoming", "cf-incoming", "cf-sep"]);
      t.ok(/Accept current/.test(r.lens) && /Accept incoming/.test(r.lens) && /Accept both/.test(r.lens), r.lens);
      t.eq(r.incoming, "a\nb-feature\nc\n");
      t.ok(/No conflicts left in farm\.txt/.test(r.toast), r.toast);
      t.eq(r.undone, 1);
      t.eq(r.both, "a\nb-main\nb-feature\nc\n");
      t.eq(r.current, "a\nb-main\nc\n");
      t.eq(r.paletteHasMerge, true);
    },
  },
  {
    name: "the current line shows who changed it and when, uncommitted lines say so, the file history compares an old version, and stashes are made, listed in the git panel and popped",
    needs: ["git"],
    async run(t) {
      const dir = repo(t, "blame", { "farm.txt": "hens\neggs\nbarn\n" });
      commit(t, dir, "Hen", "first hens");
      fs.writeFileSync(path.join(dir, "farm.txt"), "hens\nmore eggs\nbarn\n");
      commit(t, dir, "Rooster", "more eggs");
      const r = await t.page(async (dir) => {
        const out = {};
        const shown = () => app.gitExtra.blameShown();
        try {
          await __t.openFolder(dir);
          await __t.closeAll();
          await app.openFile(dir + "/farm.txt");
          const model = editor.getModel();
          editor.focus();
          editor.setPosition({ lineNumber: 2, column: 1 });
          await __t.until(() => /Rooster/.test(shown()), 10000);
          out.line2 = shown();
          editor.setPosition({ lineNumber: 1, column: 1 });
          await __t.until(() => /Hen,/.test(shown()), 10000);
          out.line1 = shown();
          model.applyEdits([{ range: new monaco.Range(3, 1, 3, 5), text: "coop" }]);
          editor.setPosition({ lineNumber: 3, column: 2 });
          await __t.until(() => /not committed/.test(shown()), 10000);
          out.line3 = shown();
          app.updateConfig("gitBlame", false);
          await __t.sleep(500);
          out.off = shown();
          app.updateConfig("gitBlame", true);

          out.history = (await app.gitExtra.history(dir + "/farm.txt")).map((c) => c.subject + " by " + c.author);
          const picking = app.gitExtra.showHistory(dir + "/farm.txt");
          const rows = () => [...document.querySelectorAll("#command-palette-list .palette-item")];
          await __t.until(() => rows().some((x) => x.textContent.includes("first hens")), 5000);
          out.rows = rows().map((x) => x.querySelector(".quick-name").textContent);
          rows().find((x) => x.textContent.includes("first hens")).click();
          await picking;
          await __t.until(() => !!document.querySelector(".monaco-diff-editor"), 5000);
          out.diffOriginal = monaco.editor.getModels().some((m) => m.getValue() === "hens\neggs\nbarn\n");
          ui.closeDiff();

          let err = "";
          try { await app.gitExtra.stashPush("hens wip"); } catch (e) { err = String(e.message || e); }
          out.unsavedError = err;
          model.setValue("hens\nmore eggs\nbarn\n");
          await app.saveFile();
          await __t.until(() => !app.explorer.isDirty(dir + "/farm.txt"), 3000);
          await app.fsx.writeText(dir + "/farm.txt", "hens\nmore eggs\nbig barn\n");
          await app.fsx.writeText(dir + "/new.txt", "chick\n");
          await app.gitExtra.stashPush("hens wip");
          out.afterStash = [await app.fsx.readText(dir + "/farm.txt"), await app.fsx.exists(dir + "/new.txt")];
          out.stashes = (await app.gitExtra.stashes()).map((s) => s.ref + " " + s.message);
          ui.leftView?.("git");
          if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("git");
          await app.scm.refresh();
          await __t.until(() => !!document.querySelector("#panel-git .scm-stash-row"), 8000);
          out.panel = document.querySelector("#panel-git .scm-stashes")?.textContent || "";
          document.querySelector('#panel-git .scm-stash-row button[title^="Pop"]').click();
          await __t.until(async () => (await app.gitExtra.stashes()).length === 0, 10000);
          out.afterPop = [await app.fsx.readText(dir + "/farm.txt"), await app.fsx.exists(dir + "/new.txt")];
          await __t.until(() => !document.querySelector("#panel-git .scm-stash-row"), 8000);
          out.panelAfter = !!document.querySelector("#panel-git .scm-stashes");
          ui.togglePanel("git");
        } catch (e) {
          out.error = String(e?.stack || e);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, dir, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/^Rooster, (just now|\d+ (second|minute)s? ago) · more eggs$/.test(r.line2), r.line2);
      t.ok(/^Hen, .* · first hens$/.test(r.line1), r.line1);
      t.eq(r.line3, "You · not committed yet");
      t.eq(r.off, "");
      t.eq(r.history, ["more eggs by Rooster", "first hens by Hen"]);
      t.eq(r.rows, ["more eggs", "first hens"]);
      t.eq(r.diffOriginal, true);
      t.ok(/Save your files first: farm\.txt/.test(r.unsavedError), r.unsavedError);
      t.eq(r.afterStash, ["hens\nmore eggs\nbarn\n", false]);
      t.eq(r.stashes, ["stash@{0} hens wip"]);
      t.ok(/Stashes/.test(r.panel) && /hens wip/.test(r.panel), r.panel);
      t.eq(r.afterPop, ["hens\nmore eggs\nbig barn\n", true]);
      t.eq(r.panelAfter, false);
    },
  },
];
