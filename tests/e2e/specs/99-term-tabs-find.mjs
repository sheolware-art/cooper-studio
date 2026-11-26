import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 8000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

export default [
  {
    name: "terminal split goes up to four, side by side or stacked; tabs get a color, an icon, the running program and a bell mark; Run selection has a key; find matches case, whole words and regex and marks each match",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("term-tabs-find", { "run.sh": "echo from-editor-$((20+22))\necho second-line-x\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); app.splitTerminal(false); if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal(); return true; }, dir);
      await t.sleep(2500);
      const views = () => t.page(() => [...document.querySelectorAll("#output-content > .term-view")].filter((v) => v.style.display !== "none").map((v) => { const r = v.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }));

      await d.left('document.querySelector("#term-tabs .term-tab-split")');
      await t.sleep(400);
      t.eq((await views()).length, 2, "the split button shows two");
      await d.left('document.querySelector("#term-tabs .term-tab-split")');
      await t.sleep(400);
      const three = (await views()).length;
      await d.left('document.querySelector("#term-tabs .term-tab-split")');
      await t.sleep(600);
      let v = await views();
      t.eq([three, v.length], [3, 4], "pressing it again adds up to four");
      t.ok(v.every((x) => x.t === v[0].t) && v[1].l > v[0].l && v[3].l > v[2].l && v.every((x) => x.w > 100), "they sit side by side: " + JSON.stringify(v));
      t.ok(await t.page(() => document.querySelector("#term-tabs .term-tab-split").disabled), "at four the split button is off");
      await d.left('document.querySelector("#term-tabs .term-tab-dir")');
      await t.sleep(500);
      v = await views();
      t.ok(v.every((x) => x.l === v[0].l) && v[1].t > v[0].t && v[3].t > v[2].t && v.every((x) => x.h > 15), "stacked, they sit one under another: " + JSON.stringify(v));
      const sizes = await t.page(() => app.terminalSessions().filter((s) => s.view.style.display !== "none").map((s) => s.pt?.rows || 0));
      await d.left('[...document.querySelectorAll("#output-content > .term-view")].filter((v) => v.style.display !== "none")[2]');
      await d.type("echo in-third-pane");
      await d.key("Return");
      t.ok(await until(t, () => /in-third-pane/.test([...document.querySelectorAll("#output-content > .term-view")].filter((v) => v.style.display !== "none")[2].textContent)), "a click picks a pane and the command runs there: " + JSON.stringify(sizes));
      await d.left('document.querySelector("#term-tabs .term-tab-join")');
      await t.sleep(400);
      t.eq((await views()).length, 1, "the join button shows one terminal again");

      const firstTab = '[...document.querySelectorAll("#term-tabs .term-tab")][0]';
      await d.right(firstTab);
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((r) => r.textContent.trim() === "Color…")');
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((r) => r.textContent.trim() === "Green")');
      await t.sleep(300);
      await d.right(firstTab);
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((r) => r.textContent.trim() === "Icon…")');
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((r) => r.textContent.trim() === "Server")');
      await t.sleep(300);
      const look = await t.page(() => { const tab = document.querySelector("#term-tabs .term-tab"); return { color: tab.style.getPropertyValue("--tab-color"), icon: !!tab.querySelector(".term-tab-ic svg"), stored: JSON.parse(localStorage.getItem("cooper.term.tabs:" + app.explorer.root()) || "[]") }; });
      t.ok(look.color === "#63e6a4" && look.icon && look.stored[0]?.color === "#63e6a4" && look.stored[0]?.icon === "dev", "the tab keeps the color and the icon: " + JSON.stringify(look));

      await d.left(firstTab);
      await d.left('document.getElementById("term-input")');
      await d.type("env sleep 4");
      await d.key("Return");
      await until(t, () => document.querySelector("#term-tabs .term-tab.active .term-tab-proc")?.textContent === "sleep", 4000);
      const proc = await t.page(() => document.querySelector("#term-tabs .term-tab.active .term-tab-proc")?.textContent);
      t.eq(proc, "sleep", "the tab shows the program that runs");
      t.ok(await until(t, () => !document.querySelector("#term-tabs .term-tab.active .term-tab-proc"), 8000), "and drops it when it ends");

      const tabs = await t.page(() => app.terminalSessions().map((s) => s.id));
      await t.page((id) => { const s = app.terminalSessions().find((x) => x.id === id); app.runCommand("sleep 0.3; printf 'ding\\a\\n'", { session: s, remember: false }); return true; }, tabs[1]);
      t.ok(await until(t, (id) => { const i = app.terminalSessions().findIndex((x) => x.id === id); return !!document.querySelectorAll("#term-tabs .term-tab")[i]?.querySelector(".term-tab-bell"); }, 8000, tabs[1]), "a bell in a tab marks it");
      await t.page((id) => { const i = app.terminalSessions().findIndex((x) => x.id === id); document.querySelectorAll("#term-tabs .term-tab")[i].click(); return true; }, tabs[1]);
      await t.sleep(300);
      t.ok(await t.page((id) => { const i = app.terminalSessions().findIndex((x) => x.id === id); return !document.querySelectorAll("#term-tabs .term-tab")[i]?.querySelector(".term-tab-bell"); }, tabs[1]), "opening the tab clears the mark");

      await t.page(async (p) => { await app.openFile(p + "/run.sh"); return true; }, dir);
      await t.sleep(800);
      await t.page(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); return true; });
      await d.key("ctrl+alt+Return");
      t.ok(await until(t, () => { const p = [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent); const c = [...p.querySelectorAll(".term-card")].pop(); return c?.classList.contains("is-ok") && /from-editor-42/.test(c.textContent) && !/second-line-x/.test(c.textContent); }, 8000), "Ctrl+Alt+Enter with no selection runs the current line");
      await t.page(() => { editor.focus(); editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 30 }); return true; });
      await d.key("ctrl+alt+Return");
      t.ok(await until(t, () => { const p = [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent); const c = [...p.querySelectorAll(".term-card")].pop(); return c?.classList.contains("is-ok") && /from-editor-42[\s\S]*second-line-x/.test(c.textContent); }, 8000), "with a selection it runs the selected lines as one command");
      t.ok(await t.page(() => app.commands.all().some((c) => c.id === "term.runSelection")), "it is in the command palette");

      await d.left('document.getElementById("term-input")');
      await d.type("echo 'Apple apple APPLE pineapple'");
      await d.key("Return");
      await t.sleep(800);
      await d.key("ctrl+f");
      await d.type("apple");
      await t.sleep(300);
      const count = () => t.page(() => document.getElementById("term-find-count").textContent);
      const marks = await t.page(() => ({ api: !!(window.CSS?.highlights && window.Highlight), size: window.CSS?.highlights?.get?.("term-find")?.size ?? -1, current: window.CSS?.highlights?.get?.("term-find-current")?.size ?? -1 }));
      t.eq(await count(), "4/4", "plain find counts every match, any case");
      t.ok(!marks.api || (marks.current === 1 && marks.size === 3), "each match is marked, the current one apart: " + JSON.stringify(marks));
      await t.page(() => { const p = [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent); return true; });
      await d.left('document.getElementById("term-find-case")');
      const caseN = Number((await count()).split("/")[1]);
      await d.left('document.getElementById("term-find-word")');
      const wordN = Number((await count()).split("/")[1]);
      t.eq({ caseN, wordN }, { caseN: 2, wordN: 1 }, "Match case and Whole word narrow it");
      await d.left('document.getElementById("term-find-word")');
      await d.left('document.getElementById("term-find-regex")');
      await d.key("ctrl+a");
      await d.type("A[Pp]+LE");
      await t.sleep(300);
      t.eq(await count(), "1/1", "a regex finds APPLE: " + JSON.stringify(await t.page(() => ({ v: document.getElementById("term-find-input").value, o: app.termFindOptions(), hits: [...document.querySelectorAll(".log-line.term-hit")].map((l) => l.textContent) }))));
      await d.key("ctrl+a");
      await d.type("(");
      await t.sleep(300);
      t.eq(await count(), "bad regex", "a broken regex says so");
      await d.key("alt+r");
      await t.sleep(200);
      t.ok(await t.page(() => !document.getElementById("term-find-regex").classList.contains("is-on")), "Alt+R turns regex off");
      await d.key("Escape");
    },
  },
];
