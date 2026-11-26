import fs from "node:fs";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

export default [
  {
    name: "my snippets with a real keyboard: Edit opens snippets.json with examples, a saved new snippet works at once with Tab, scope limits it to its languages, and a broken file says so",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("snip", { "a.js": "", "b.py": "" });
      await t.page(pageHelpers);
      const file = await t.page(() => app.snippets.path());
      try { fs.rmSync(file); } catch (_) {}
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); const r = document.getElementById("right-panel"); if (!r.classList.contains("open") || r.dataset.view !== "settings") ui.togglePanel("settings"); await __t.sleep(300); const g = document.getElementById("edit-snippets").closest(".setting-group"); if (g.classList.contains("collapsed")) g.querySelector(".setting-group-head").click(); await __t.sleep(300); document.getElementById("edit-snippets").scrollIntoView({ block: "center" }); return true; }, dir);
      await d.left('document.getElementById("edit-snippets")');
      t.ok(await until(t, (f) => app.explorer.active() === f, file), "Edit opens snippets.json: " + await t.page((f) => JSON.stringify({ active: app.explorer.active(), f, toasts: [...document.querySelectorAll(".toast")].map((x) => x.textContent), open: app.explorer.openPaths() }), file));
      const start = JSON.parse(fs.readFileSync(file, "utf8"));
      t.ok(start["Log a value"]?.prefix === "log", "it starts with examples");
      await t.page(() => { ui.togglePanel("settings"); const m = editor.getModel(); const data = JSON.parse(m.getValue()); data["Farm hello"] = { prefix: "hen", body: ['const ${1:name} = "cluck";', "$0"], scope: "javascript" }; m.setValue(JSON.stringify(data, null, 2)); return true; });
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+s");
      t.ok(await until(t, () => app.snippets.list().some((s) => s.prefix === "hen")), "saving loads the new snippet");
      await t.page((p) => app.openFile(p), dir + "/a.js");
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.type("hen");
      t.ok(await until(t, () => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /My snippet/.test(r.textContent) && /hen/.test(r.textContent))), "typing the prefix offers it: " + await t.page(() => JSON.stringify({ rows: [...document.querySelectorAll(".suggest-widget .monaco-list-row")].map((r) => r.textContent), value: editor.getModel().getValue(), lang: editor.getModel().getLanguageId(), list: app.snippets.list().map((s) => s.prefix + ":" + s.scope.join("|")) })));
      await d.key("Tab");
      await t.sleep(200);
      await d.type("egg");
      await t.sleep(200);
      t.eq(await t.page(() => editor.getModel().getValue()), 'const egg = "cluck";\n', "Tab inserts it and the placeholder takes typing");
      await t.page((p) => app.openFile(p), dir + "/b.py");
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.type("hen");
      await t.sleep(700);
      t.eq(await t.page(() => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /My snippet/.test(r.textContent) && /\bhen\b/.test(r.textContent))), false, "scope keeps it out of Python");
      await d.key("Escape");
      await d.key("Return");
      await d.type("today");
      t.ok(await until(t, () => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /today/.test(r.textContent))), "a snippet without a scope works everywhere");
      await d.key("Escape");
      await t.page(async (f) => { await app.openFile(f); editor.getModel().setValue("{ broken"); await app.saveFile(); return true; }, file);
      t.ok(await until(t, () => /snippets.json has a mistake/.test([...document.querySelectorAll(".toast")].map((x) => x.textContent).join(" "))), "a broken file says so");
      t.ok(await t.page(() => app.snippets.list().some((s) => s.prefix === "hen")), "and the last good snippets keep working");
      try { fs.rmSync(file); } catch (_) {}
      await t.page(async () => { for (const m of monaco.editor.getModels()) if (m.uri.scheme === "file") m.setValue(""); await __t.closeAll(); return true; }).catch(() => {});
      await t.page(() => { if (document.getElementById("custom-confirm-modal").style.display === "flex") document.getElementById("custom-confirm-ok").click(); return true; });
    },
  },
];
