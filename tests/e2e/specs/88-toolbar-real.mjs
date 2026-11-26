import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const btn = (id) => 'document.getElementById("' + id + '")';

async function start(t, dir, first) {
  await t.page(pageHelpers);
  await t.page(async ({ dir, first }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (first) await app.openFile(dir + "/" + first);
    await __t.sleep(500);
    return true;
  }, { dir, first });
}

function t_panels() {
  const on = (id) => document.getElementById(id)?.classList.contains("active");
  const left = document.getElementById("left-panel");
  const right = document.getElementById("right-panel");
  const bottom = document.getElementById("bottom-panel");
  return {
    left: left.classList.contains("open") ? left.dataset.view || "explorer" : "",
    right: right.classList.contains("open") ? right.dataset.view || "settings" : "",
    bottom: bottom.classList.contains("open") ? bottom.dataset.view : "",
    lit: ["btn-explorer", "btn-git", "btn-tests", "btn-term", "btn-addons", "btn-settings", "btn-ai", "btn-search", "btn-preview"].filter(on),
  };
}

export default [
  {
    name: "toolbar with a real mouse: each panel button opens and closes its panel and lights up, and search opens with the cursor in it",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("bar", { "a.js": "const a = 1;\n" });
      await start(t, dir, "a.js");
      await t.page(() => { const l = document.getElementById("left-panel"); if (l.classList.contains("open")) ui.togglePanel(l.dataset.view || "explorer"); const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.toggleRightPanel(); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
      await t.sleep(300);
      const state = () => t.page(t_panels);
      const cases = [
        ["btn-explorer", "left", "explorer"], ["btn-git", "left", "git"], ["btn-tests", "left", "tests"],
        ["btn-term", "bottom", "terminal"],
        ["btn-addons", "right", "addons"], ["btn-settings", "right", "settings"], ["btn-ai", "right", "ai"],
      ];
      for (const [id, side, view] of cases) {
        await d.left(btn(id));
        await t.sleep(350);
        const on = await state();
        t.eq(on[side], view, id + " opens " + view);
        t.ok(on.lit.includes(id), id + " lights up: " + JSON.stringify(on.lit));
        await d.left(btn(id));
        await t.sleep(350);
        const off = await state();
        t.eq(off[side], "", id + " closes " + view);
        t.ok(!off.lit.includes(id), id + " goes dark: " + JSON.stringify(off.lit));
        await d.key("Escape");
      }
      await t.page(async () => { ui.togglePanel("git"); ui.toggleRightPanel(); ui.toggleBottomPanel("terminal"); await __t.sleep(500); return true; });
      const dupes = await t.page(() => { const seen = {}; document.querySelectorAll("[id]").forEach((n) => { seen[n.id] = (seen[n.id] || 0) + 1; }); return Object.keys(seen).filter((k) => seen[k] > 1); });
      t.eq(dupes, [], "no two elements share an id");
      await t.page(async () => { ui.toggleBottomPanel(); await __t.sleep(300); return true; });
      await t.page(() => { const r = document.getElementById("right-panel"); if (!r.classList.contains("open")) ui.toggleRightPanel(); return true; });
      await t.sleep(300);
      await d.left(btn("btn-search"));
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("global-search-bar").style.display === "block" && document.activeElement?.id === "gs-input" && document.getElementById("btn-search").classList.contains("active")), true, "search opens, focused and lit");
      t.ok(await t.page(() => document.getElementById("global-search-bar").getBoundingClientRect().top >= document.querySelector(".toolbar").getBoundingClientRect().bottom), "the search bar leaves the toolbar free");
      t.ok(await t.page(() => document.getElementById("global-search-bar").getBoundingClientRect().top >= document.getElementById("tab-row").getBoundingClientRect().bottom), "and the tabs");
      await d.left(btn("btn-search"));
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("global-search-bar").style.display), "none", "search closes with the right panel open too");
    },
  },
  {
    name: "toolbar with a real mouse: save, undo, redo, split, compare, format, preview and debug act on the open file, and say why when they cannot",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("act", { "a.js": "const a  =   1\n", "b.html": "<h1>hello hen</h1>\n", "c.py": "print('hi')\n" });
      await start(t, dir);
      const toast = () => t.page(() => [...document.querySelectorAll(".toast")].map((x) => x.textContent.trim()).pop() || "");
      await d.left(btn("btn-save"));
      t.ok(/Nothing to save/.test(await toast()), "save without a file: " + await toast());
      await d.left(btn("btn-split"));
      t.ok(/Open a file/.test(await toast()), "split without a file: " + await toast());
      t.eq(await t.page(() => document.getElementById("btn-undo").disabled && document.getElementById("btn-redo").disabled), true, "undo and redo are off without a file");

      await t.page((p) => app.openFile(p), dir + "/a.js");
      await t.sleep(400);
      const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
      const value = () => t.page(() => editor.getModel().getValue());
      await d.left(lines);
      await d.key("ctrl+End");
      await d.type("// x");
      const typed = Date.now() + 3000;
      while (Date.now() < typed && !(await value()).endsWith("// x")) await t.sleep(100);
      t.eq(await t.page(() => document.getElementById("btn-undo").disabled), false, "undo turns on after typing");
      await d.left(btn("btn-diff"));
      await t.sleep(600);
      t.eq(await t.page(() => document.getElementById("diff-view-container").style.display !== "none"), true, "compare opens");
      await d.left(btn("btn-diff"));
      await t.sleep(400);
      t.eq(await t.page(() => document.getElementById("diff-view-container").style.display), "none", "compare closes");
      await d.left(btn("btn-undo"));
      await t.sleep(200);
      for (let i = 0; i < 6 && !(await value()).endsWith("1\n"); i++) await d.left(btn("btn-undo"));
      t.eq(await value(), "const a  =   1\n", "the undo button undoes");
      await d.left(btn("btn-redo"));
      await t.sleep(200);
      t.ok((await value()).length > 15, "the redo button redoes");
      for (let i = 0; i < 6 && !(await value()).endsWith("1\n"); i++) await d.left(btn("btn-undo"));

      await d.left(btn("btn-format"));
      const fmt = Date.now() + 4000;
      while (Date.now() < fmt && /  =/.test(await value())) await t.sleep(100);
      t.ok(!/  =/.test(await value()), "format tidies: " + await value());
      await d.left(btn("btn-save"));
      const saved = Date.now() + 3000;
      while (Date.now() < saved && fs.readFileSync(path.join(dir, "a.js"), "utf8").includes("  =")) await t.sleep(100);
      t.ok(!fs.readFileSync(path.join(dir, "a.js"), "utf8").includes("  ="), "the save button writes the file");
      t.eq(await t.page(() => !!document.querySelector(".tab.active.dirty")), false, "the tab is clean");

      await d.left(btn("btn-split"));
      await t.sleep(400);
      t.eq(await t.page(() => document.querySelectorAll(".editor-group").length), 2, "split");
      await d.left(btn("btn-split"));
      await t.sleep(400);
      t.eq(await t.page(() => document.querySelectorAll(".editor-group").length), 1, "join");

      await d.left(btn("btn-preview"));
      t.ok(/\.html/.test(await toast()), "preview on a JS file says why not: " + await toast());
      await t.page((p) => app.openFile(p), dir + "/b.html");
      await t.sleep(300);
      await d.left(btn("btn-preview"));
      await t.sleep(500);
      t.eq(await t.page(() => document.getElementById("live-preview-frame").style.display === "block" && document.getElementById("btn-preview").classList.contains("active")), true, "preview opens on HTML and lights up");
      t.ok(await t.page(() => { const f = document.getElementById("live-preview-frame"); return /hello hen/.test(f.getAttribute("srcdoc") || "") || !!f.getAttribute("src"); }), "preview shows the page");
      await d.left(btn("btn-preview"));
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("live-preview-frame").style.display), "none", "preview closes");

      const dbg = await t.page(() => { const b = document.querySelector(".toolbar #btn-debug"); return { w: b.getBoundingClientRect().width, title: b.dataset.tip || b.title }; });
      t.ok(dbg.w > 0, "the debug button shows: " + JSON.stringify(dbg));
      t.ok(!/Python/.test(dbg.title), "the debug tip names no single language: " + dbg.title);
      await d.left(btn("btn-debug"));
      await t.sleep(400);
      t.ok(/debug|Python|file/i.test(await toast()) || await t.page(() => document.getElementById("bottom-panel").dataset.view === "debug"), "debug on an HTML file answers: " + await toast());
    },
  },
  {
    name: "toolbar with a real mouse: right-click on Open and Save, the Scripts buttons, and quitting with unsaved work offers Save, Quit and Cancel",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("rest", { "a.txt": "alpha\n", "package.json": JSON.stringify({ name: "rest", scripts: { dev: "echo cooper-dev-ran > ran.txt", lint: "echo cooper-lint-ran" } }) });
      await start(t, dir, "a.txt");
      await d.right(btn("btn-open"));
      await t.sleep(250);
      const recent = await t.page(() => [...document.querySelectorAll(".context-menu .menu-item")].map((x) => x.textContent.trim()));
      t.ok(recent.length > 0, "Open right-click lists recent projects: " + JSON.stringify(recent));
      await d.key("Escape");
      await t.page(() => { document.querySelectorAll(".context-menu").forEach((m) => { if (m.id !== "context-menu") m.remove(); }); return true; });
      await d.right(btn("btn-save"));
      await t.sleep(250);
      const save = await t.page(() => [...document.querySelectorAll(".context-menu .menu-item")].map((x) => x.textContent.trim()));
      t.ok(save.some((x) => /New file/.test(x)) && save.some((x) => /Save as/.test(x)), "Save right-click: " + JSON.stringify(save));
      await d.key("Escape");
      await t.page(() => { document.querySelectorAll(".context-menu").forEach((m) => { if (m.id !== "context-menu") m.remove(); }); return true; });

      await t.page(() => { const l = document.getElementById("left-panel"); if (!l.classList.contains("open") || (l.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer"); return true; });
      await t.sleep(300);
      await d.left(btn("btn-start-pick"));
      await t.sleep(300);
      t.ok(await t.page(() => [...document.querySelectorAll("#start-menu .menu-item")].some((x) => /lint/.test(x.textContent))), "the Start picker lists the scripts");
      await d.left('[...document.querySelectorAll("#start-menu .menu-item")].find((x) => /dev/.test(x.textContent))');
      const ran = Date.now() + 15000;
      while (Date.now() < ran && !fs.existsSync(path.join(dir, "ran.txt"))) await t.sleep(250);
      t.ok(fs.existsSync(path.join(dir, "ran.txt")), "the chosen script really ran");
      const bottom = await t.page(() => document.getElementById("bottom-panel").classList.contains("open"));
      t.eq(bottom, true, "running a script opens the terminal");

      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.type("zz");
      await t.sleep(300);
      await d.left(btn("btn-close"));
      await t.sleep(300);
      const ask = await t.page(() => ({ shown: document.getElementById("custom-confirm-modal").style.display === "flex", text: document.getElementById("custom-confirm-modal").textContent.replace(/\s+/g, " ").trim(), extra: document.getElementById("custom-confirm-extra")?.textContent, ok: document.getElementById("custom-confirm-ok").textContent }));
      t.eq(ask.shown, true, "quitting with unsaved work asks");
      t.eq(ask.extra, "Save");
      t.eq(ask.ok, "Quit without saving");
      await d.key("Escape");
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("custom-confirm-modal").style.display === "flex"), false, "Esc cancels");
      t.ok(await t.page(() => !!document.querySelector(".tab.active.dirty")), "the app stays open with the work intact");
      fs.chmodSync(path.join(dir, "a.txt"), 0o444);
      await d.left(btn("btn-close"));
      await t.sleep(300);
      await d.left(btn("custom-confirm-extra"));
      await t.sleep(800);
      t.ok(await t.page(() => !!document.querySelector(".tab.active.dirty")), "a save that fails keeps the app open and the work unsaved");
      fs.chmodSync(path.join(dir, "a.txt"), 0o644);
      await t.page(() => { if (document.getElementById("custom-confirm-modal").style.display === "flex") document.getElementById("custom-confirm-cancel").click(); return true; });
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+s");
      await t.sleep(400);
      t.eq(await t.page(() => !!document.querySelector(".tab.active.dirty")), false, "with the file writable again it saves");
      await t.page(() => { document.querySelectorAll(".modal-overlay").forEach((m) => { if (getComputedStyle(m).display !== "none" && m.id === "custom-confirm-modal") document.getElementById("custom-confirm-cancel")?.click(); }); return true; });
    },
  },
];
