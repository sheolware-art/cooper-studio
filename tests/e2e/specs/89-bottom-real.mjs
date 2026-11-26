import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const byId = (id) => 'document.getElementById("' + id + '")';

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

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

const paneText = () => { const p = [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent); return p?.textContent || ""; };

export default [
  {
    name: "terminal with a real keyboard: commands, exit status, history, typing into a running program, Ctrl+C, clear, tabs, clickable paths, resize and the panel buttons",
    needs: ["python3"],
    async run(t) {
      const d = driver(t);
      const dir = t.dir("term", { "src/a.js": "line one\nline two\nline three\n", "hello.py": "print('from-python-file')\n" });
      await start(t, dir, "hello.py");
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
      await t.sleep(200);
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+grave");
      await t.sleep(500);
      t.eq(await t.page(() => document.getElementById("bottom-panel").classList.contains("open") && document.getElementById("bottom-panel").dataset.view), "terminal", "Ctrl+` opens the terminal");
      const focused = await t.page(() => ({ id: document.activeElement?.id, tag: document.activeElement?.tagName, cls: document.activeElement?.className }));
      t.eq(focused.id, "term-input", "the cursor lands in the command line: " + JSON.stringify(focused));

      await d.type("echo hello-$((40+2))");
      await d.key("Return");
      t.ok(await until(t, () => { const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop(); return c?.classList.contains("is-ok") && /hello-42/.test(c.textContent); }), "a command prints and ends well: " + (await t.page(paneText)).slice(-200));
      await d.type("ls /no/such/place-xyz");
      await d.key("Return");
      t.ok(await until(t, () => [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop()?.classList.contains("is-fail")), "a failing command is marked");
      await d.key("Up");
      await t.sleep(150);
      t.eq(await t.page(() => document.getElementById("term-input").value), "ls /no/such/place-xyz", "Up brings the last command back");
      await d.key("Up");
      await t.sleep(150);
      t.ok(/hello/.test(await t.page(() => document.getElementById("term-input").value)), "Up again goes further back");
      await d.key("Down");
      await d.key("Down");
      await t.sleep(150);
      t.eq(await t.page(() => document.getElementById("term-input").value), "", "Down comes back to an empty line");

      await d.type("read x; echo got-$x");
      await d.key("Return");
      await t.sleep(700);
      await d.type("abc");
      await d.key("Return");
      t.ok(await until(t, () => /got-abc/.test([...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent)?.textContent || "")), "a running program reads what you type: " + (await t.page(paneText)).slice(-220));

      await t.sleep(300);
      await d.type("sleep 40");
      await d.key("Return");
      t.ok(await until(t, () => !!document.querySelector("#term-tabs .term-tab.active.busy")), "the tab shows it is busy");
      await d.left(byId("term-input")).catch(() => {});
      await d.key("ctrl+c");
      t.ok(await until(t, () => !document.querySelector("#term-tabs .term-tab.active.busy")), "Ctrl+C stops it");

      await d.type("echo src/a.js:2:3");
      await d.key("Return");
      await t.sleep(500);
      const link = await t.page(() => { const p = [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent); const n = [...p.querySelectorAll("a, .term-link, [data-path], [data-file]")].filter((x) => /a\.js/.test(x.textContent)).pop(); if (!n) return { html: p.innerHTML.slice(-500) }; n.setAttribute("data-probe", "1"); return { ok: true, tag: n.tagName, cls: n.className }; });
      t.ok(link.ok, "a path in the output is a link: " + JSON.stringify(link));
      await d.left('document.querySelector("[data-probe]")');
      t.ok(await until(t, () => /a\.js$/.test(app.explorer.active() || "")), "clicking the path opens the file");
      t.eq(await t.page(() => editor.getPosition().lineNumber), 2, "at that line");

      await d.left(byId("term-input"));
      const heightBefore = await t.page(() => document.getElementById("bottom-panel").getBoundingClientRect().height);
      await d.drag(byId("terminal-resizer"), 'document.querySelector(".toolbar")');
      const heightAfter = await t.page(() => document.getElementById("bottom-panel").getBoundingClientRect().height);
      t.ok(heightAfter > heightBefore + 40, "dragging the top edge makes the panel taller: " + heightBefore + " → " + heightAfter);
      const roomy = await t.page(() => { const e = document.querySelector(".editor-group.is-focused")?.getBoundingClientRect(); const i = document.getElementById("term-input").getBoundingClientRect(); return { editor: e?.height, input: i.bottom <= innerHeight, panel: document.getElementById("bottom-panel").getBoundingClientRect().top }; });
      t.ok(roomy.input, "the command line stays on screen: " + JSON.stringify(roomy));
      t.ok(roomy.panel > 40, "the panel does not cover the title bar: " + JSON.stringify(roomy));
      await t.page(() => { const p = document.getElementById("bottom-panel"); p.style.height = "300px"; window.dispatchEvent(new Event("resize")); return true; });
      await t.sleep(200);

      const tabs = () => t.page(() => document.querySelectorAll("#term-tabs .term-tab").length);
      const n0 = await tabs();
      await d.left('document.querySelector("#term-tabs .term-tab-add")');
      await t.sleep(400);
      t.eq(await tabs(), n0 + 1, "+ adds a terminal");
      t.eq(await t.page(() => document.activeElement?.id), "term-input", "the cursor moves to it");
      await d.type("echo second-term");
      await d.key("Return");
      t.ok(await until(t, () => /second-term/.test([...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent)?.textContent || "")), "it runs commands");
      await d.left('document.querySelector("#term-tabs .term-tab")');
      await t.sleep(300);
      t.ok(!/second-term/.test(await t.page(paneText)), "the first terminal keeps its own output");
      await d.left('document.querySelector("#term-tabs .term-tab-split")');
      await t.sleep(400);
      t.eq(await t.page(() => [...document.querySelectorAll(".term-pane")].filter((n) => n.offsetParent).length), 2, "split shows two");
      await d.left('document.querySelector("#term-tabs .term-tab-join")');
      await t.sleep(400);
      await d.left('[...document.querySelectorAll("#term-tabs .term-tab")].pop().querySelector(".term-tab-close")');
      await t.sleep(400);
      t.eq(await tabs(), n0, "x closes a terminal");

      await d.left(byId("term-input"));
      await d.type("echo find-me-please");
      await d.key("Return");
      await t.sleep(500);
      await d.key("ctrl+f");
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("term-find").style.display !== "none" && document.activeElement?.id === "term-find-input"), true, "Ctrl+F searches the output");
      await d.type("find-me");
      await t.sleep(300);
      t.ok(/1/.test(await t.page(() => document.getElementById("term-find-count").textContent)), "and counts: " + await t.page(() => document.getElementById("term-find-count").textContent));
      await d.key("Escape");
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("term-find").style.display), "none", "Esc closes the search");

      await d.left('document.querySelector("#bottom-panel .btn-clear")');
      await t.sleep(300);
      t.ok(!/find-me-please/.test(await t.page(paneText)), "Clear empties the output");

      await t.page((p) => app.openFile(p), dir + "/hello.py");
      await t.sleep(300);
      await d.left('document.querySelector("#bottom-panel .btn-run-terminal")');
      t.ok(await until(t, () => /from-python-file/.test([...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent)?.textContent || ""), undefined, 15000), "Run code runs the open file");
      await t.sleep(300);
      await d.left('document.querySelector("#bottom-panel .btn-close-panel")');
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("bottom-panel").classList.contains("open")), false, "the x closes the panel");
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+shift+m");
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("bottom-panel").classList.contains("open") && document.getElementById("bottom-panel").dataset.view), "problems", "Ctrl+Shift+M opens Problems");
      await d.left('document.querySelector("#bottom-panel .panel-view[data-view=terminal]")');
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("bottom-panel").dataset.view), "terminal", "the tab goes back to Terminal");
      await d.left('document.querySelector("#bottom-panel .panel-view[data-view=debug]")');
      await t.sleep(250);
      t.eq(await t.page(() => document.getElementById("bottom-panel").dataset.view), "debug", "the tab goes to Debug");
      await t.page(() => { ui.toggleBottomPanel(); return true; });
    },
  },
  {
    name: "problems with a real mouse: the count, clicking a row jumps to the line, filter text, severity buttons and collapse",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("probs", { "a.js": "const ok = 1;\nconst x = ;\nconst y = 2;\n", "b.js": "function (\n" });
      await start(t, dir, "a.js");
      await t.page((p) => app.openFile(p), dir + "/b.js");
      await t.page((p) => app.openFile(p), dir + "/a.js");
      await t.page(() => { ui.bottomView("problems"); return true; });
      t.ok(await until(t, () => document.querySelectorAll("#problems-content .prob-row").length >= 2, undefined, 15000), "both files show errors");
      t.ok(/\d/.test(await t.page(() => document.getElementById("problems-count")?.textContent || "")), "the tab shows a count");
      await d.left('[...document.querySelectorAll("#problems-content .prob-row")].find((r) => r.closest("[data-path], .prob-file, .prob-group")?.textContent.includes("a.js") || /expression|expected/i.test(r.textContent))');
      await t.sleep(300);
      const at = await t.page(() => ({ f: app.explorer.active().split("/").pop(), line: editor.getPosition().lineNumber, hit: document.querySelectorAll("#problems-content .prob-row.is-active").length }));
      t.eq(at.hit, 1, "the clicked row is marked");
      t.ok(at.f === "a.js" ? at.line === 2 : at.f === "b.js", "clicking a row jumps to it: " + JSON.stringify(at));
      const rows = () => t.page(() => document.querySelectorAll("#problems-content .prob-row").length);
      const all = await rows();
      await d.left(byId("problems-filter"));
      await d.type("b.js");
      await t.sleep(400);
      const filtered = await rows();
      t.ok(filtered > 0 && filtered < all, "the filter narrows by path: " + all + " → " + filtered);
      await d.left(byId("problems-filter"));
      await d.key("ctrl+a");
      await d.key("BackSpace");
      await t.sleep(400);
      t.eq(await rows(), all, "clearing the filter brings them back");
      await d.left('document.querySelector(".problems-sev[data-sev=error]")');
      await t.sleep(300);
      t.eq(await rows(), 0, "turning errors off hides them");
      const empty = await t.page(() => document.getElementById("problems-content").textContent.trim());
      t.ok(empty.length > 0, "and says why the list is empty");
      await d.left('document.querySelector(".problems-sev[data-sev=error]")');
      await t.sleep(300);
      t.eq(await rows(), all, "turning them on brings them back");
      await d.left(byId("problems-collapse"));
      await t.sleep(300);
      t.eq(await t.page(() => [...document.querySelectorAll("#problems-content .prob-row")].filter((r) => r.offsetParent).length), 0, "collapse all hides the rows");
      await d.left(byId("problems-collapse"));
      await t.sleep(300);
      t.ok(await t.page(() => [...document.querySelectorAll("#problems-content .prob-row")].filter((r) => r.offsetParent).length) > 0, "pressing again opens them");
      await t.page(() => { ui.toggleBottomPanel(); return true; });
    },
  },
  {
    name: "debugger with a real keyboard and mouse: F9, F5, stop line, variables, step keys, the debug toolbar, console and stop",
    needs: ["node"],
    async run(t) {
      const d = driver(t);
      const dir = t.dir("dbgreal", { "loop.js": "let total = 0;\nfor (let i = 0; i < 3; i++) {\n  total += i;\n}\nconsole.log('done-' + total);\n" });
      await start(t, dir, "loop.js");
      await t.page(() => { app.debug.removeAll(); return true; });
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+g");
      await t.sleep(200);
      await d.type("3");
      await d.key("Return");
      await t.sleep(150);
      await d.key("F9");
      await t.sleep(200);
      t.eq(await t.page(() => (Object.values(app.debug.breakpoints())[0] || []).map((b) => b.line)), [3], "F9 sets a breakpoint");
      await d.key("F5");
      const stopped = () => t.page(() => app.debug.state().status === "stopped" && app.debug.state().frames.length > 0);
      let ok = false;
      const end = Date.now() + 40000;
      while (Date.now() < end && !(ok = await stopped())) await t.sleep(200);
      t.ok(ok, "F5 stops at the breakpoint");
      t.eq(await t.page(() => document.getElementById("bottom-panel").dataset.view), "debug", "the Debug tab opens");
      t.eq(await t.page(() => app.debug.state().frames[0].line), 3, "on the right line");
      t.ok(await until(t, () => /i = 0/.test(document.getElementById("debug-side").textContent)), "variables show i");
      await d.left('[...document.querySelectorAll("#debug-side .debug-scope")].find((r) => /Local/.test(r.textContent))');
      t.ok(await until(t, () => /total = 0/.test(document.getElementById("debug-side").textContent)), "a click opens the Local scope: " + await t.page(() => document.getElementById("debug-side").textContent.slice(0, 300)));
      await d.key("F10");
      t.ok(await until(t, () => app.debug.state().status === "stopped" && app.debug.state().frames[0].line !== 3), "F10 steps");
      await d.left('document.querySelector(".debug-tool[data-key=continue]")');
      t.ok(await until(t, () => app.debug.state().status === "stopped" && app.debug.state().frames[0].line === 3), "the Continue button runs to the next stop");
      await d.left(byId("debug-console-in"));
      await d.type("total + 100");
      await d.key("Return");
      t.ok(await until(t, () => /100/.test(document.getElementById("debug-console-out").textContent)), "the console evaluates: " + await t.page(() => document.getElementById("debug-console-out").textContent.slice(-120)));
      await d.key("Up");
      await t.sleep(150);
      t.eq(await t.page(() => document.getElementById("debug-console-in").value), "total + 100", "Up recalls the last expression");
      await d.key("Down");
      await t.sleep(150);
      t.eq(await t.page(() => document.getElementById("debug-console-in").value), "", "Down clears it again");
      const lineBefore = await t.page(() => app.debug.state().frames[0].line);
      await d.key("F10");
      t.ok(await until(t, (l) => app.debug.state().status === "stopped" && app.debug.state().frames[0].line !== l, lineBefore), "F10 also works from the console box");
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("shift+F5");
      t.ok(await until(t, () => app.debug.state().status === "idle", undefined, 15000), "Shift+F5 stops");
      await t.page(() => { app.debug.removeAll(); ui.toggleBottomPanel(); return true; });
    },
  },
];
