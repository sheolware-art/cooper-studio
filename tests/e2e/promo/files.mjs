import path from "node:path";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(100);
  }
  return null;
}

export default [
  {
    name: "files promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const dir = makeProject(path.dirname(t.dir("promo-base", {})), { rich: true });
      const row = (rel) => 'document.querySelector(\'#file-tree .file-item[data-path="' + dir + "/" + rel + '"]\')';
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("treeFilter", false);
        const right = document.getElementById("right-panel");
        if (right.classList.contains("open")) right.classList.remove("open");
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open")) ui.togglePanel("explorer");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        app.explorer.expand?.(dir + "/src");
        app.explorer.expand?.(dir + "/docs");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/cart.js");
        const model = monaco.editor.getModel(monaco.Uri.file(dir + "/src/cart.js"));
        model.setValue(model.getValue().replace("return cart.filter((i) => i.id !== id);", "return cart.filter((item) => item.id !== id);"));
        await app.saveFile();
        await app.fsx.writeText(dir + "/docs/ideas.md", "# Ideas\n\n- Free delivery on Sundays\n");
        await window.app.refreshExplorer();
        await __t.sleep(900);
        return true;
      }, dir);
      const s = await stage(t);
      const park = () => s.glide(2700, 1500, 260);
      await t.page(() => { document.getElementById("left-panel").style.setProperty("--left-panel-w", "430px"); window.app.scheduleLayout?.(); return true; });
      await t.sleep(600);
      await t.page(() => window.__promo.title("Cooper Studio", "Files", "Your whole project, one click away"));
      await s.glide(2600, 1300, 10);
      await t.sleep(700);
      const rec = s.record(path.join(OUT, "files-raw.mp4"), 30);
      await t.sleep(2400);
      await t.page(() => window.__promo.untitle());
      await t.sleep(700);

      await s.say("Your whole project in one panel", "Git changes, problems and quick commands at a glance");
      await s.point(row("src/cart.js"), { dx: 30 });
      await t.sleep(500);
      await s.click('document.getElementById("btn-start-pick")');
      await until(t, () => document.getElementById("start-menu")?.offsetParent, null, 2500);
      await t.sleep(1100);
      await s.key("Escape");
      await t.sleep(400);

      await s.say("New files right where you need them", "A path makes the folders too");
      await s.click(row("src"), { button: 3 });
      await t.sleep(400);
      await s.click('document.querySelector("#context-menu [data-op=createFile]")');
      await t.sleep(300);
      await s.key("ctrl+a");
      await s.type("checkout/summary.js", 55);
      await t.sleep(300);
      await s.key("Return");
      await until(t, (p) => app.explorer.active() === p, dir + "/src/checkout/summary.js", 5000);
      await park();
      await t.sleep(300);
      await s.type("export const summary = (cart) => cart.length + \" items\";", 30);
      await s.key("ctrl+s");
      await t.sleep(700);

      await s.say("Rename in place", "Press F2, and the open tab follows");
      await s.click(row("src/checkout/summary.js"), { dx: 40 });
      await s.key("F2");
      await t.sleep(400);
      await s.key("ctrl+a");
      await s.type("receipt.js", 60);
      await t.sleep(300);
      await s.key("Return");
      await until(t, (p) => app.explorer.active() === p, dir + "/src/checkout/receipt.js", 5000);
      await park();
      await t.sleep(900);

      await s.say("Drag and drop to move");
      await s.drag(row("docs/ideas.md"), row("src/checkout"));
      await until(t, (p) => !!document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), dir + "/src/checkout/ideas.md", 5000);
      await park();
      await t.sleep(900);

      await s.say("Undo anything, even a delete", "Ctrl+Z brings it back from the trash");
      await s.click(row("src/checkout/ideas.md"), { dx: 40 });
      await s.key("Delete");
      await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 4000);
      await t.sleep(900);
      await s.click('document.getElementById("custom-confirm-ok")');
      await until(t, (p) => !document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), dir + "/src/checkout/ideas.md", 5000);
      await park();
      await t.sleep(700);
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await s.key("ctrl+z");
      await until(t, (p) => !!document.querySelector('#file-tree .file-item[data-path="' + p + '"]'), dir + "/src/checkout/ideas.md", 5000);
      await t.sleep(1300);

      await s.say("Folders stay on top as you scroll");
      await s.click(row("src/components"), { dx: 40 });
      await t.sleep(500);
      await s.point('document.getElementById("file-tree")', { dy: 120 });
      for (let i = 0; i < 7; i++) { s.x("click", 5); await t.sleep(90); }
      await t.sleep(1200);
      await s.click('document.querySelector(".tree-sticky .tree-sticky-row:last-child")');
      await t.sleep(400);
      await s.click(row("src/components"), { dx: 40 });
      await park();
      await t.sleep(500);

      await s.say("Type to find a file", "The Filter switch hides the rest");
      await t.page(() => { document.getElementById("file-tree").focus(); return true; });
      await s.type("pri", 140);
      await t.sleep(800);
      await s.click('document.querySelector(".tree-find-filter")');
      await t.sleep(1400);
      await s.key("Escape");
      await t.sleep(500);

      await s.say("Compare any two files");
      await s.click(row("src/cart.js"), { dx: 40 });
      await s.ctrlClick(row("src/prices.js"), { dx: 40 });
      await t.sleep(300);
      await s.click(row("src/prices.js"), { button: 3, dx: 40 });
      await t.sleep(400);
      await s.click('document.querySelector("#context-menu [data-op=compareSelected]")');
      await until(t, () => !!document.querySelector(".monaco-diff-editor"), null, 5000);
      await park();
      await t.sleep(1800);
      await t.page(async () => { ui.closeDiff(); await __t.sleep(200); return true; });

      await s.say("The outline of the open file", "A click jumps to it");
      await s.click(row("src/cart.js"), { dx: 40 });
      await t.sleep(700);
      const symbol = '[...document.querySelectorAll("#outline .outline-row")].find((r) => /removeItem/.test(r.textContent))';
      await until(t, new Function("return !!" + symbol), null, 5000);
      await s.click(symbol, { dx: 30 });
      await park();
      await t.sleep(1300);

      await s.say("Open a terminal in any folder");
      await s.click(row("src/components"), { button: 3, dx: 40 });
      await t.sleep(400);
      await s.click('document.querySelector("#context-menu [data-op=openInTerminal]")');
      await until(t, () => !!document.querySelector("#term-section .term-card"), null, 6000);
      await t.sleep(1800);
      await s.hide();
      await t.sleep(800);
      const ms = await rec.stop();
      console.log("PROMO recorded " + Math.round(ms / 1000) + " s");
    },
  },
];
