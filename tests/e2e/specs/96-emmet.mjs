import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(100);
  }
  return false;
}

const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';

async function typeAndTab(t, d, text) {
  await d.type(text);
  const shown = await until(t, () => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /Emmet/.test(r.textContent)));
  await d.key("Tab");
  await t.sleep(250);
  return shown;
}

export default [
  {
    name: "Emmet with a real keyboard: HTML, CSS and JSX abbreviations expand with Tab, Tab moves through the fields, and it stays out of the way in tags, values and plain JS",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("emmet", { "a.html": "", "s.css": "a {\n  \n}\n", "c.jsx": "", "p.js": "" });
      await t.page(pageHelpers);
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); await app.openFile(dir + "/a.html"); await __t.sleep(400); return true; }, dir);
      t.eq(await t.page(() => !!window.emmet), false, "Emmet is not loaded until it is needed");
      await d.left(lines);
      t.ok(await typeAndTab(t, d, "ul>li.item*2>a"), "the suggestion says Emmet");
      const html = await t.page(() => editor.getModel().getValue());
      t.eq(html.replace(/^[ \t]+/gm, "  "), '<ul>\n  <li class="item"><a href=""></a></li>\n  <li class="item"><a href=""></a></li>\n</ul>', "ul>li.item*2>a expands");
      await d.type("one");
      await d.key("Tab");
      await d.type("two");
      t.ok(/<a href="one">two<\/a>/.test(await t.page(() => editor.getModel().getValue())), "Tab jumps between the fields: " + await t.page(() => editor.getModel().getValue().split("\n")[1]));
      await d.key("Escape");
      await d.key("ctrl+End");
      await d.key("Return");
      await d.type("<div cla");
      await t.sleep(600);
      t.eq(await t.page(() => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /Emmet/.test(r.textContent))), false, "no Emmet inside a tag");
      await d.key("Escape");

      await t.page((p) => app.openFile(p), dir + "/s.css");
      await t.sleep(300);
      await t.page(() => { editor.setPosition({ lineNumber: 2, column: 3 }); editor.focus(); return true; });
      t.ok(await typeAndTab(t, d, "m10"), "CSS shows Emmet");
      t.eq(await t.page(() => editor.getModel().getLineContent(2).trim()), "margin: 10px;", "m10 becomes margin: 10px;");
      await d.key("ctrl+End");
      await d.type("b10");
      await t.sleep(500);
      t.eq(await t.page(() => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /Emmet/.test(r.textContent))), false, "outside a rule block nothing expands");
      await d.key("Escape");

      await t.page((p) => app.openFile(p), dir + "/c.jsx");
      await t.sleep(300);
      await d.left(lines);
      t.ok(await typeAndTab(t, d, "div.box"), "JSX shows Emmet");
      t.ok(/<div className="box"><\/div>/.test(await t.page(() => editor.getModel().getValue())), "JSX uses className: " + await t.page(() => editor.getModel().getValue()));

      await t.page((p) => app.openFile(p), dir + "/p.js");
      await t.sleep(300);
      await d.left(lines);
      await d.type("ul>li");
      await t.sleep(600);
      t.eq(await t.page(() => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /Emmet/.test(r.textContent))), false, "plain .js files get no Emmet");
      await d.key("Escape");

      await t.page(() => { app.updateConfig("emmet", false); return true; });
      await t.page((p) => app.openFile(p), dir + "/a.html");
      await t.sleep(300);
      await d.left(lines);
      await d.key("ctrl+End");
      await d.key("Return");
      await d.type("span.x");
      await t.sleep(600);
      t.eq(await t.page(() => [...document.querySelectorAll(".suggest-widget .monaco-list-row")].some((r) => /Emmet/.test(r.textContent))), false, "the setting turns it off");
      await d.key("Escape");
      await t.page(async () => { app.updateConfig("emmet", true); for (const p of app.explorer.openPaths()) { const f = p; app.explorer.activate(f); } return true; });
      await t.page(async () => { for (const m of monaco.editor.getModels()) if (m.uri.scheme === "file") m.setValue(""); await __t.closeAll(); return true; }).catch(() => {});
      await t.page(() => { if (document.getElementById("custom-confirm-modal").style.display === "flex") document.getElementById("custom-confirm-ok").click(); return true; });
    },
  },
];
