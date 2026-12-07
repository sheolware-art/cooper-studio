import fs from "node:fs";
import path from "node:path";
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

function helpers() {
  window.__item = (label) => [...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].find((n) => n.offsetParent && (n.querySelector("span:not(.menu-key)")?.textContent.trim() || n.textContent.trim()) === label);
  window.__items = () => [...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].filter((n) => n.offsetParent).map((n) => n.querySelector("span:not(.menu-key)")?.textContent.trim() || n.textContent.trim());
  window.__pane = () => [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent);
  window.__clip = [];
  window.__clipIn = "";
  if (!window.__clipReal) {
    window.__clipReal = { w: navigator.clipboard.writeText, r: navigator.clipboard.readText, a: app.readClipboard };
    navigator.clipboard.writeText = async (x) => { window.__clip.push(String(x)); };
    navigator.clipboard.readText = async () => window.__clipIn;
    app.readClipboard = async () => window.__clipIn;
  }
  return true;
}

function restore() {
  if (window.__clipReal) { navigator.clipboard.writeText = window.__clipReal.w; navigator.clipboard.readText = window.__clipReal.r; app.readClipboard = window.__clipReal.a; window.__clipReal = null; }
  const ta = document.querySelector("#panel-ai .ai-textarea");
  if (ta) ta.value = "";
  const r = document.getElementById("right-panel");
  if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai");
  app.splitTerminal(false);
  return true;
}

export default [
  {
    name: "bottom panel menus one by one with a real mouse: every item of the problems row menu, the terminal output menu and the terminal tab menu",
    async run(t) {
      try { await this.body(t); } finally { await t.page(restore); }
    },
    async body(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("bottom-menus", { "a.js": "const ok = 1;\nconst x = ;\nconst y = 2;\n" });
      await t.page(pageHelpers);
      await t.page(helpers);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        app.splitTerminal(false);
        await app.openFile(p + "/a.js");
        if (!document.getElementById("bottom-panel").classList.contains("open")) ui.toggleBottomPanel("problems");
        ui.bottomView("problems");
        return true;
      }, dir);
      const results = {};
      const choose = async (target, label, check, wait = 500) => {
        await d.right(target);
        await t.sleep(250);
        if (!(await t.page((l) => !!__item(l), label))) { results[label] = "missing: " + (await t.page(() => __items())).join(" | "); await d.key("Escape"); return; }
        await d.left('__item(' + JSON.stringify(label) + ')');
        await t.sleep(wait);
        let ok;
        try { ok = await check(); } catch (e) { ok = "error " + e.message; }
        results[label] = ok === true ? "ok" : ok === false ? "did nothing" : ok;
        await d.key("Escape");
        await t.sleep(150);
      };

      t.ok(await until(t, () => document.querySelectorAll("#problems-content .prob-row").length >= 1, 15000), "the syntax error is listed");
      const row = 'document.querySelector("#problems-content .prob-row")';
      await t.page(() => { editor.setPosition({ lineNumber: 3, column: 1 }); return true; });
      await choose(row, "Go to problem", () => t.page(() => app.explorer.active().endsWith("a.js") && editor.getPosition().lineNumber === 2));
      await t.page(() => { window.__clip = []; return true; });
      await choose(row, "Copy message", () => t.page(() => window.__clip.length === 1 && window.__clip[0].length > 3 && !/a\.js:/.test(window.__clip[0])));
      await t.page(() => { window.__clip = []; return true; });
      await choose(row, "Copy with location", () => t.page(() => window.__clip.length === 1 && /a\.js:2/.test(window.__clip[0]) || JSON.stringify(window.__clip)));
      await choose(row, "Show quick fixes", () => t.page(() => !!document.querySelector(".action-widget, .context-view .monaco-list, .monaco-editor-overlaymessage")), 900);
      await t.page(() => { for (const ed of app.editors()) { try { ed.trigger("t", "hideCodeActionWidget"); } catch (_) {} } return true; });
      await choose(row, "Fix with AI", () => t.page(() => document.getElementById("right-panel")?.classList.contains("open") && !!document.querySelector("#panel-ai")?.offsetParent));
      await t.page(async () => { app.aiChat?.stop?.(); const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });

      await t.page(() => { ui.bottomView("terminal"); window.ui.clearOutput(); return true; });
      await t.sleep(1500);
      await t.page(() => { window.app.runCommand("echo OUT-MENU-$((6*7))"); return true; });
      t.ok(await until(t, () => /OUT-MENU-42/.test(__pane()?.textContent || "") && !document.querySelector("#term-tabs .term-tab.busy"), 12000), "the command ran");
      const line = '[...__pane().querySelectorAll(".log-line")].find((l) => l.textContent.trim() === "OUT-MENU-42")';
      await d.double(line);
      await t.page(() => { window.__clip = []; return true; });
      await choose(line, "Copy", () => t.page(() => window.__clip.some((x) => x.includes("MENU")) || JSON.stringify(window.__clip)));
      await t.page(() => { window.__clip = []; window.getSelection().removeAllRanges(); return true; });
      await choose(line, "Copy all", () => t.page(() => window.__clip.some((x) => x.includes("OUT-MENU-42") && x.includes("echo")) || JSON.stringify(window.__clip)));
      await t.page(() => { window.__clipIn = "echo from-paste"; document.getElementById("term-input").value = ""; return true; });
      await choose(line, "Paste", () => t.page(() => document.getElementById("term-input").value === "echo from-paste" || document.getElementById("term-input").value));
      await t.page(() => { document.getElementById("term-input").value = ""; return true; });
      await choose(line, "Find…", () => t.page(() => document.getElementById("term-find")?.style.display !== "none" && !!document.getElementById("term-find")?.offsetParent));
      await t.page(() => { document.getElementById("term-find-close")?.click(); return true; });

      const saveTo = path.join(dir, "saved-output.log");
      const dialogOk = await t.page((p) => {
        const dl = window.__TAURI__.dialog;
        const real = dl.save;
        try { dl.save = async () => p; } catch (_) {}
        const ok = dl.save !== real;
        window.__dialogReal = ok ? real : null;
        return ok;
      }, saveTo);
      if (dialogOk) {
        await choose(line, "Save to file…", async () => { for (let i = 0; i < 20 && !fs.existsSync(saveTo); i++) await t.sleep(150); return fs.existsSync(saveTo) && /OUT-MENU-42/.test(fs.readFileSync(saveTo, "utf8")) || "file " + fs.existsSync(saveTo); });
        await t.page(() => { if (window.__dialogReal) window.__TAURI__.dialog.save = window.__dialogReal; return true; });
      } else results["Save to file…"] = "skipped: the save dialog cannot be replaced in a test";

      await choose(line, "Ask AI about this output", () => t.page(() => /^@terminal/.test(document.querySelector("#panel-ai .ai-textarea")?.value || "")));
      await t.page(async () => { const ta = document.querySelector("#panel-ai .ai-textarea"); if (ta) ta.value = ""; const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });

      await choose(line, "Clear", () => t.page(() => !/OUT-MENU-42/.test(__pane()?.textContent || "")));
      await t.page(() => { window.app.runCommand("echo again-$((1+1))"); return true; });
      await until(t, () => /again-2/.test(__pane()?.textContent || "") && !document.querySelector("#term-tabs .term-tab.busy"), 8000);
      const again = '[...__pane().querySelectorAll(".log-line")].find((l) => l.textContent.trim() === "again-2")';
      const count = () => t.page(() => app.terminalSessions().length);
      const before = await count();
      await choose(again, "New terminal", async () => (await count()) === before + 1);
      await t.sleep(800);
      const pane = '__pane()';
      await choose(pane, "Split terminal", () => t.page(() => document.getElementById("output-content").classList.contains("is-split")));
      await choose(pane, "Stack the split", () => t.page(() => document.getElementById("output-content").classList.contains("is-stacked")));
      await choose(pane, "Split side by side", () => t.page(() => !document.getElementById("output-content").classList.contains("is-stacked")));
      await choose(pane, "Show one terminal", () => t.page(() => !document.getElementById("output-content").classList.contains("is-split")));

      const tab = (i) => '[...document.querySelectorAll("#term-tabs .term-tab")][' + i + ']';
      await d.right(tab(0));
      await t.sleep(250);
      await d.left('__item("Rename…")');
      t.ok(await until(t, () => document.getElementById("custom-prompt-modal")?.style.display === "flex", 3000), "Rename asks for a name");
      await t.page(() => __t.answerPrompt("hen house").then(() => true));
      results["Rename…"] = (await until(t, () => document.querySelector("#term-tabs .term-tab")?.textContent.includes("hen house"), 3000)) ? "ok" : "the tab kept its name";
      await choose(tab(0), "Split with another terminal", () => t.page(() => document.getElementById("output-content").classList.contains("is-split")));
      await choose(tab(0), "Take out of the split", () => t.page(() => !document.getElementById("output-content").classList.contains("is-split") || app.terminalSplit?.().length === 1 || JSON.stringify(app.terminalSplit?.())));
      await t.page(() => { app.splitTerminal(false); return true; });
      await t.page(() => { window.app.runCommand("sleep 60"); return true; });
      await until(t, () => !!document.querySelector("#term-tabs .term-tab.busy"), 5000);
      await choose('document.querySelector("#term-tabs .term-tab.busy")', "Stop the running command", async () => !!(await until(t, () => !document.querySelector("#term-tabs .term-tab.busy"), 5000)));
      const shells = await t.page(() => { const s = app.terminalSessions()[0]; return { shell: s.shell || null }; });
      await d.right(tab(0));
      await t.sleep(250);
      const other = await t.page(() => __items().slice(__items().indexOf("Default shell (from settings)") + 1).find((x) => /^(bash|zsh|sh|fish)/i.test(x)) || null);
      await d.key("Escape");
      if (other) {
        const before2 = await count();
        await choose(tab(0), other, async () => (await t.page(() => app.terminalSessions().some((s) => s.shell && s.shell !== "default"))) || (await count()) > before2 || JSON.stringify(await t.page(() => app.terminalSessions().map((s) => s.shell || null))));
        await choose(tab(0), "Default shell (from settings)", async () => true);
      } else results["(another shell)"] = "skipped: no other shell offered " + JSON.stringify(shells);
      const many = await count();
      if (many < 2) await t.page(() => { app.newTerminal?.(); return true; });
      await choose(tab(0), "Close other tabs", async () => (await count()) === 1 || "tabs " + (await count()));
      await t.page(() => { app.newTerminal?.() ?? window.app.runCommand("true"); return true; });
      await t.sleep(600);
      const n2 = await count();
      await choose(tab(n2 - 1), "Close", async () => (await count()) === n2 - 1 || "tabs " + (await count()));

      const bad = Object.entries(results).filter(([, v]) => v !== "ok" && !/^skipped/.test(String(v)));
      console.log("    MENU " + JSON.stringify(results));
      t.eq(bad, [], "every item works");
    },
  },
];
