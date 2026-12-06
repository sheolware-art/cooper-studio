import { spawnSync } from "node:child_process";
import { driver, pageHelpers } from "../realmouse.mjs";

const SRC = `interface Animal { speak(): string; }
class Hen implements Animal {
  speak() { return "cluck"; }
}
function makeHen(): Animal { return new Hen(); }
const hen = makeHen();
hen.speak();
hen.speek();
let unused = 1
`;

export default [
  {
    name: "the editor's right-click menu with a real mouse: every item does what it says (definition, type definition, implementation, references, peeks, rename, quick fix, refactor, source action, cut, copy, paste, comment, change all, format, run line, breakpoints, logpoint, split, AI, history, reveal, copy path, palette) and shows the editor's real shortcut",
    timeout: 150,
    async run(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("editor-menu-real", { "farm.ts": SRC, "tsconfig.json": "{}\n" });
      spawnSync("git", ["init", "-q"], { cwd: dir });
      spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", "add", "."], { cwd: dir });
      spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", "commit", "-q", "-m", "first"], { cwd: dir });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        const __rp = document.getElementById("right-panel"); if (__rp?.classList.contains("open")) ui.togglePanel(__rp.dataset.view || "settings"); if (app.explorer.isSplit()) app.explorer.joinGroups(); await __t.openFolder(p); ui.showLeft("explorer");
        await __t.closeAll();
        if (app.explorer.isSplit()) app.explorer.joinGroups();
        await app.openFile(p + "/farm.ts");
        app.lsp.wake?.(editor.getModel().getLanguageId());
        return true;
      }, dir);
      await t.sleep(2500);
      const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
      const at = (line, col) => t.page(({ line, col }) => { editor.setSelection(new monaco.Selection(line, col, line, col)); editor.revealLineInCenter(line); editor.focus(); return true; }, { line, col });
      await t.page(() => {
        window.__clipWrites = [];
        const real = navigator.clipboard.writeText;
        navigator.clipboard.writeText = async (text) => { window.__clipWrites.push(String(text)); return real(text); };
        return true;
      });
      const lastWrite = () => t.page(async () => { const w = window.__clipWrites[window.__clipWrites.length - 1] || ""; let c = ""; for (let i = 0; i < 80 && c !== w; i++) { c = await navigator.clipboard.readText().catch(() => ""); if (c !== w) await new Promise((r) => setTimeout(r, 150)); } return w === c ? w : "wrote " + w + " but clipboard has " + c; });
      const pos = () => t.page(() => editor.getPosition().lineNumber);
      const menuItems = () => t.page(() => [...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].filter((n) => n.offsetParent).map((n) => [n.querySelector("span:not(.menu-key)")?.textContent.trim() || n.textContent.trim(), n.querySelector(".menu-key")?.textContent || ""]));
      const reset = async () => {
        await d.key("Escape");
        await d.key("Escape");
        await t.page(() => { document.querySelectorAll(".context-menu:not(#context-menu)").forEach((m) => m.remove()); for (const ed of app.editors()) { try { ed.trigger("t", "closeReferenceSearch"); } catch (_) {} } return true; });
      };
      const results = {};
      const pick = async (line, col, label, check, opts = {}) => {
        await at(line, col);
        if (opts.select) await t.page((s) => { editor.setSelection(new monaco.Selection(...s)); return true; }, opts.select);
        let coord = null;
        let lastErr = "";
        for (let i = 0; i < 30 && !coord; i++) {
          try { coord = await t.page((mid) => { const s = editor.getSelection(); const where = mid && !s.isEmpty() ? { lineNumber: s.startLineNumber, column: s.startColumn + 1 } : editor.getPosition(); editor.revealPositionInCenterIfOutsideViewport(where); const p = editor.getScrolledVisiblePosition(where); const r = editor.getDomNode().getBoundingClientRect(); if (!p) return null; const c = { x: r.left + p.left + 2, y: r.top + p.top + p.height / 2 }; const n = document.elementFromPoint(c.x, c.y); if (!n || !editor.getDomNode().contains(n)) return null; n.setAttribute("data-probe", "here"); return c; }, !!opts.select); } catch (e) { lastErr = String(e.message).split("\n")[0]; }
          if (!coord) await t.sleep(100);
        }
        if (!coord) throw new Error("no click point on the editor for " + label + (lastErr ? " (" + lastErr + ")" : "") + ": " + JSON.stringify(await t.page(() => { const ed = window.editor; const node = ed && ed.getDomNode ? ed.getDomNode() : null; const r = node ? node.getBoundingClientRect() : null; const pos = ed && ed.getPosition ? ed.getPosition() : null; const vis = pos ? ed.getScrolledVisiblePosition(pos) : null; const tag = (n) => { if (!n) return null; const out = []; for (let x = n, i = 0; x && i < 4; x = x.parentElement, i++) out.push((x.id ? "#" + x.id : "") + "." + String(x.className).slice(0, 40)); return out.join(" < "); }; const hit = r && vis ? document.elementFromPoint(r.left + vis.left + 2, r.top + vis.top + vis.height / 2) : null; const mid = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null; return { active: app.explorer.active(), open: app.explorer.openPaths().map((p) => p.split("/").pop() + (app.explorer.isDirty(p) ? "*" : "")), split: app.explorer.isSplit(), editors: app.editors().length, groups: [...document.querySelectorAll(".editor-group")].map((g) => String(g.className) + ":" + Math.round(g.getBoundingClientRect().width) + "x" + Math.round(g.getBoundingClientRect().height)), model: ed && ed.getModel && ed.getModel() ? ed.getModel().uri.path.split("/").pop() : null, pos: pos ? [pos.lineNumber, pos.column] : null, vis, rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, hit: tag(hit), mid: tag(mid), shown: [...document.querySelectorAll("[id$=-modal], .modal-overlay, .context-menu, .peekview-widget, .rename-box, .suggest-widget.visible")].filter((m) => m.getClientRects().length > 0).map((m) => m.id || String(m.className).slice(0, 40)).slice(0, 8), bottom: (document.getElementById("bottom-panel") || {}).offsetHeight, right: (document.getElementById("right-panel") || {}).className, inner: [innerWidth, innerHeight] }; }).catch((e) => "diag failed: " + e.message)));
        for (let tries = 0; ; tries++) {
          try { await d.right('document.querySelector("[data-probe=here]")'); break; }
          catch (e) {
            if (tries >= 5 || !/not found/.test(String(e.message))) throw e;
            await t.sleep(300);
            await t.page((mid) => { const s = editor.getSelection(); const where = mid && !s.isEmpty() ? { lineNumber: s.startLineNumber, column: s.startColumn + 1 } : editor.getPosition(); const p = editor.getScrolledVisiblePosition(where); const r = editor.getDomNode().getBoundingClientRect(); if (!p) return false; const n = document.elementFromPoint(r.left + p.left + 2, r.top + p.top + p.height / 2); if (!n || !editor.getDomNode().contains(n)) return false; n.setAttribute("data-probe", "here"); return true; }, !!opts.select);
          }
        }
        await t.page(() => { document.querySelector("[data-probe=here]")?.removeAttribute("data-probe"); return true; });
        await t.sleep(300);
        const all = Object.fromEntries(await menuItems());
        if (!(label in all)) { results[label] = "missing from menu: " + Object.keys(all).join(" | "); await reset(); return; }
        await d.left(`[...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].find((n) => (n.querySelector("span:not(.menu-key)")?.textContent.trim() || n.textContent.trim()) === ${JSON.stringify(label)})`);
        await t.sleep(opts.wait || 700);
        let ok;
        try { ok = await check(all[label]); } catch (e) { ok = "error " + e.message; }
        results[label] = ok === true ? "ok" : ok;
        await reset();
      };

      await pick(7, 2, "Go to definition", async (k) => (k === "F12" && (await pos()) === 6) || "key=" + k + " line=" + (await pos()));
      t.ok(await t.page(() => { editor.setPosition({ lineNumber: 7, column: 2 }); return true; }));
      await pick(7, 6, "Find references", async (k) => k === "Shift+F12" && await t.page(() => !!document.querySelector(".peekview-widget")) || "key=" + k);
      await pick(7, 2, "Peek definition", async () => await t.page(() => !!document.querySelector(".peekview-widget")));
      await pick(7, 6, "Peek references", async () => await t.page(() => !!document.querySelector(".peekview-widget")));
      await pick(6, 8, "Rename symbol", async (k) => k === "F2" && await t.page(() => !!document.querySelector(".rename-box, .rename-input")) || "key=" + k);
      await t.page(() => new Promise((r) => setTimeout(r, 1500)));
      await pick(8, 6, "Quick fix…", async (k) => (k === "Ctrl+." && await t.page(() => !!document.querySelector(".action-widget, .context-view .monaco-list"))) || "key=" + k);
      const shown = () => t.page(() => !!document.querySelector(".action-widget, .context-view .monaco-list, .monaco-editor-overlaymessage"));
      await pick(5, 10, "Refactor…", async () => (await shown()) || "nothing shown");
      await pick(5, 10, "Source action…", async () => (await shown()) || "nothing shown");
      await pick(9, 1, "Toggle comment", async (k) => (await t.page(() => editor.getModel().getLineContent(9).startsWith("//"))) || "key=" + k);
      await t.page(() => { editor.trigger("t", "undo"); return true; });
      await pick(6, 8, "Change all occurrences", async () => (await t.page(() => editor.getSelections().length)) >= 3 || "selections " + (await t.page(() => editor.getSelections().length)));
      await t.page(() => { editor.setValue(editor.getValue()); return true; });
      await pick(9, 1, "Copy", async (k) => { const w = await lastWrite(); return (k === "Ctrl+C" && /^let/.test(w)) || "key=" + k + " wrote=" + w; }, { select: [9, 1, 9, 4] });
      await pick(9, 1, "Cut", async () => (await t.page(() => editor.getModel().getLineContent(9))).startsWith(" unused") || await t.page(() => editor.getModel().getLineContent(9)), { select: [9, 1, 9, 4] });
      await pick(9, 1, "Paste", async () => /let/.test(await t.page(() => editor.getModel().getLineContent(9))) || await t.page(() => editor.getModel().getLineContent(9)));
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 200), text: "echo menu-run-line" }], () => null); return true; });
      await pick(9, 1, "Run line in terminal", async () => await t.page(async () => { await __t.until(() => [...document.querySelectorAll(".term-card")].some((c) => /menu-run-line/.test(c.dataset.command || "")), 4000).catch(() => {}); return [...document.querySelectorAll(".term-card")].some((c) => /menu-run-line/.test(c.dataset.command || "")); }), { wait: 1200 });
      await pick(7, 1, "Add breakpoint", async (k) => k === "F9" && await t.page(() => Object.values(app.debug.breakpoints()).flat().some((b) => b.line === 7)) || "key=" + k);
      await pick(7, 1, "Remove breakpoint", async () => await t.page(() => !Object.values(app.debug.breakpoints()).flat().some((b) => b.line === 7)));
      await pick(7, 1, "Add conditional breakpoint…", async () => { const open = await t.page(() => document.getElementById("custom-prompt-modal")?.style.display === "flex"); await d.key("Escape"); return open; });
      await pick(7, 1, "Add logpoint…", async () => { const open = await t.page(() => document.getElementById("custom-prompt-modal")?.style.display === "flex"); await d.key("Escape"); return open; });
      await pick(7, 1, "Reveal in file tree", async () => await t.page(() => !!document.querySelector("#file-tree .file-item.active[data-path$='farm.ts']")));
      await pick(7, 1, "Copy path", async () => { const w = await lastWrite(); return /farm\.ts$/.test(w) || "wrote=" + w; });
      await pick(7, 1, "Command palette", async (k) => { const open = await t.page(() => document.activeElement?.id === "command-palette-input"); await d.key("Escape"); return (open && /Ctrl\+Shift\+P/.test(k)) || "key=" + k + " open=" + open; });
      await pick(7, 1, "File history", async () => { await t.page(() => __t.until(() => /History of farm/.test(document.activeElement?.placeholder || ""), 12000).catch(() => {})); const open = await t.page(() => document.activeElement?.id === "command-palette-input" && /History of farm\.ts/.test(document.activeElement.placeholder || "")); await d.key("Escape"); for (let i = 0; i < 20 && (await t.page(() => document.getElementById("command-palette-modal").style.display !== "none")); i++) { await t.sleep(150); if (i % 5 === 4) await d.key("Escape"); } return open || "no history list"; });
      await pick(7, 1, "Split right", async (k) => (await t.page(() => app.explorer.isSplit())) && /Ctrl\+\\/.test(k) || "key=" + k);
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await pick(7, 1, "Ask AI…", async (k) => (await t.page(() => document.getElementById("right-panel")?.classList.contains("open") || !!document.querySelector("#panel-ai")?.offsetParent)) && k === "Ctrl+J" || "key=" + k);

      await t.page(async () => { const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); ui.showLeft("explorer"); for (const p of app.explorer.openPaths()) if (app.explorer.isDirty(p)) { await app.openFile(p); await app.saveFile(); } return true; });
      const bad = Object.entries(results).filter(([, v]) => v !== "ok");
      console.log("    MENU " + JSON.stringify(results));
      t.eq(bad, [], "every item works");
    },
  },
  {
    name: "the editor's right-click menu with a real mouse, part two: format, format selection, run selection, show what changed, move to the other side, compare with a saved version, the AI items, and the tab menu's revert, pin, sides and compare",
    timeout: 150,
    async run(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("editor-menu-real", { "farm.ts": SRC, "tsconfig.json": "{}\n" });
      spawnSync("git", ["init", "-q"], { cwd: dir });
      spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", "add", "."], { cwd: dir });
      spawnSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", "commit", "-q", "-m", "first"], { cwd: dir });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        const __rp = document.getElementById("right-panel"); if (__rp?.classList.contains("open")) ui.togglePanel(__rp.dataset.view || "settings"); if (app.explorer.isSplit()) app.explorer.joinGroups(); await __t.openFolder(p); ui.showLeft("explorer");
        await __t.closeAll();
        if (app.explorer.isSplit()) app.explorer.joinGroups();
        await app.openFile(p + "/farm.ts");
        return true;
      }, dir);
      await t.sleep(2500);
      const lines = 'document.querySelector(".editor-group.is-focused .view-lines")';
      const at = (line, col) => t.page(({ line, col }) => { editor.setSelection(new monaco.Selection(line, col, line, col)); editor.revealLineInCenter(line); editor.focus(); return true; }, { line, col });
      await t.page(() => {
        window.__clipWrites = [];
        const real = navigator.clipboard.writeText;
        navigator.clipboard.writeText = async (text) => { window.__clipWrites.push(String(text)); return real(text); };
        return true;
      });
      const lastWrite = () => t.page(async () => { const w = window.__clipWrites[window.__clipWrites.length - 1] || ""; let c = ""; for (let i = 0; i < 80 && c !== w; i++) { c = await navigator.clipboard.readText().catch(() => ""); if (c !== w) await new Promise((r) => setTimeout(r, 150)); } return w === c ? w : "wrote " + w + " but clipboard has " + c; });
      const pos = () => t.page(() => editor.getPosition().lineNumber);
      const menuItems = () => t.page(() => [...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].filter((n) => n.offsetParent).map((n) => [n.querySelector("span:not(.menu-key)")?.textContent.trim() || n.textContent.trim(), n.querySelector(".menu-key")?.textContent || ""]));
      const reset = async () => {
        await d.key("Escape");
        await d.key("Escape");
        await t.page(() => { document.querySelectorAll(".context-menu:not(#context-menu)").forEach((m) => m.remove()); for (const ed of app.editors()) { try { ed.trigger("t", "closeReferenceSearch"); } catch (_) {} } return true; });
      };
      const results = {};
      const pick = async (line, col, label, check, opts = {}) => {
        await at(line, col);
        if (opts.select) await t.page((s) => { editor.setSelection(new monaco.Selection(...s)); return true; }, opts.select);
        let coord = null;
        let lastErr = "";
        for (let i = 0; i < 30 && !coord; i++) {
          try { coord = await t.page((mid) => { const s = editor.getSelection(); const where = mid && !s.isEmpty() ? { lineNumber: s.startLineNumber, column: s.startColumn + 1 } : editor.getPosition(); editor.revealPositionInCenterIfOutsideViewport(where); const p = editor.getScrolledVisiblePosition(where); const r = editor.getDomNode().getBoundingClientRect(); if (!p) return null; const c = { x: r.left + p.left + 2, y: r.top + p.top + p.height / 2 }; const n = document.elementFromPoint(c.x, c.y); if (!n || !editor.getDomNode().contains(n)) return null; n.setAttribute("data-probe", "here"); return c; }, !!opts.select); } catch (e) { lastErr = String(e.message).split("\n")[0]; }
          if (!coord) await t.sleep(100);
        }
        if (!coord) throw new Error("no click point on the editor for " + label + (lastErr ? " (" + lastErr + ")" : "") + ": " + JSON.stringify(await t.page(() => { const ed = window.editor; const node = ed && ed.getDomNode ? ed.getDomNode() : null; const r = node ? node.getBoundingClientRect() : null; const pos = ed && ed.getPosition ? ed.getPosition() : null; const vis = pos ? ed.getScrolledVisiblePosition(pos) : null; const tag = (n) => { if (!n) return null; const out = []; for (let x = n, i = 0; x && i < 4; x = x.parentElement, i++) out.push((x.id ? "#" + x.id : "") + "." + String(x.className).slice(0, 40)); return out.join(" < "); }; const hit = r && vis ? document.elementFromPoint(r.left + vis.left + 2, r.top + vis.top + vis.height / 2) : null; const mid = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null; return { active: app.explorer.active(), open: app.explorer.openPaths().map((p) => p.split("/").pop() + (app.explorer.isDirty(p) ? "*" : "")), split: app.explorer.isSplit(), editors: app.editors().length, groups: [...document.querySelectorAll(".editor-group")].map((g) => String(g.className) + ":" + Math.round(g.getBoundingClientRect().width) + "x" + Math.round(g.getBoundingClientRect().height)), model: ed && ed.getModel && ed.getModel() ? ed.getModel().uri.path.split("/").pop() : null, pos: pos ? [pos.lineNumber, pos.column] : null, vis, rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, hit: tag(hit), mid: tag(mid), shown: [...document.querySelectorAll("[id$=-modal], .modal-overlay, .context-menu, .peekview-widget, .rename-box, .suggest-widget.visible")].filter((m) => m.getClientRects().length > 0).map((m) => m.id || String(m.className).slice(0, 40)).slice(0, 8), bottom: (document.getElementById("bottom-panel") || {}).offsetHeight, right: (document.getElementById("right-panel") || {}).className, inner: [innerWidth, innerHeight] }; }).catch((e) => "diag failed: " + e.message)));
        for (let tries = 0; ; tries++) {
          try { await d.right('document.querySelector("[data-probe=here]")'); break; }
          catch (e) {
            if (tries >= 5 || !/not found/.test(String(e.message))) throw e;
            await t.sleep(300);
            await t.page((mid) => { const s = editor.getSelection(); const where = mid && !s.isEmpty() ? { lineNumber: s.startLineNumber, column: s.startColumn + 1 } : editor.getPosition(); const p = editor.getScrolledVisiblePosition(where); const r = editor.getDomNode().getBoundingClientRect(); if (!p) return false; const n = document.elementFromPoint(r.left + p.left + 2, r.top + p.top + p.height / 2); if (!n || !editor.getDomNode().contains(n)) return false; n.setAttribute("data-probe", "here"); return true; }, !!opts.select);
          }
        }
        await t.page(() => { document.querySelector("[data-probe=here]")?.removeAttribute("data-probe"); return true; });
        await t.sleep(300);
        const all = Object.fromEntries(await menuItems());
        if (!(label in all)) { results[label] = "missing from menu: " + Object.keys(all).join(" | "); await reset(); return; }
        await d.left(`[...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].find((n) => (n.querySelector("span:not(.menu-key)")?.textContent.trim() || n.textContent.trim()) === ${JSON.stringify(label)})`);
        await t.sleep(opts.wait || 700);
        let ok;
        try { ok = await check(all[label]); } catch (e) { ok = "error " + e.message; }
        results[label] = ok === true ? "ok" : ok;
        await reset();
      };

      await t.page(async () => { const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 200), text: "let   unused   =   1" }], () => null); return true; });
      await pick(9, 1, "Format document", async () => { await t.page(() => __t.until(() => editor.getModel().getLineContent(9) !== "let   unused   =   1", 6000).catch(() => {})); const l = await t.page(() => editor.getModel().getLineContent(9)); return l !== "let   unused   =   1" || "line " + l; }, { wait: 1500 });
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 200), text: "let   unused   =   1" }], () => null); return true; });
      await pick(9, 1, "Format selection", async () => { await t.page(() => __t.until(() => editor.getModel().getLineContent(9) !== "let   unused   =   1", 6000).catch(() => {})); const l = await t.page(() => editor.getModel().getLineContent(9)); return l !== "let   unused   =   1" || "line " + l; }, { select: [9, 1, 9, 20], wait: 1500 });
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 200), text: "echo menu-run-selection; let unused = 1" }], () => null); return true; });
      await pick(9, 1, "Run selection in terminal", async () => await t.page(async () => { await __t.until(() => [...document.querySelectorAll(".term-card")].some((c) => (c.dataset.command || "") === "echo menu-run-selection"), 4000).catch(() => {}); return [...document.querySelectorAll(".term-card")].some((c) => (c.dataset.command || "") === "echo menu-run-selection"); }), { select: [9, 1, 9, 24] });
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 200), text: "let unused = 1" }], () => null); return true; });
      await t.page(async () => { await app.saveFile(); return true; });
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(3, 1, 3, 200), text: '  speak() { return "CLUCK"; }' }], () => null); return true; });
      await t.page(() => __t.until(() => (app.gitGutter.hunks() || []).some((h) => 3 >= h.start && 3 <= Math.max(h.start, h.end)), 6000).then(() => true).catch(() => true));
      await pick(3, 5, "Show what changed here", async () => await t.page(() => !!document.querySelector(".cooper-peek")));
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(3, 1, 3, 200), text: '  speak() { return "cluck"; }' }], () => null); return true; });
      await pick(7, 1, "Split right", async () => await t.page(() => app.explorer.isSplit()));
      await pick(7, 1, "Move to the other side", async () => await t.page(() => app.explorer.active().endsWith("farm.ts") && __tabs().filter((x) => x === "farm.ts").length === 1) || JSON.stringify(await t.page(() => [app.explorer.isSplit(), __tabs()])));
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await t.page(async () => { await app.saveFile(); return true; });
      await pick(7, 1, "Compare with a saved version…", async () => { const open = await t.page(() => __t.until(() => /Compare with a saved version/.test(document.getElementById("command-palette-input")?.placeholder || "") && document.getElementById("command-palette-modal").style.display === "flex", 4000).then(() => true).catch(() => false)); await t.sleep(300); await t.page(() => { if (document.getElementById("command-palette-modal").style.display === "flex") ui.togglePalette(); return true; }); return open || (await t.page(() => __t.toasts().slice(-2).join(" | "))); });
      await pick(7, 1, "Edit with AI…", async () => { const open = await t.page(() => !!document.querySelector(".ai-inline")); await d.key("Escape"); await t.page(() => { app.aiInline?.cancel?.(); document.querySelectorAll(".ai-inline").forEach((n) => n.closest(".view-zones > div, .ai-inline")?.remove?.()); return true; }); return open; });
      await pick(7, 1, "Explain with AI", async () => (await t.page(() => document.getElementById("right-panel")?.classList.contains("open") || !!document.querySelector("#panel-ai")?.offsetParent)) || "the AI panel did not open");
      await t.page(async () => { app.aiChat?.stop?.(); const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });
      await pick(7, 1, "Fix with AI", async () => (await t.page(() => document.getElementById("right-panel")?.classList.contains("open") || !!document.querySelector("#panel-ai")?.offsetParent)) || "the AI panel did not open");
      await t.page(async () => { app.aiChat?.stop?.(); return true; });

      const tabMenu = async (label, check) => {
        await d.right('__tab("farm.ts")');
        await t.sleep(300);
        const has = await t.page((l) => [...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].some((n) => n.offsetParent && n.querySelector("span:not(.menu-key)")?.textContent.trim() === l), label);
        if (!has) { results["tab: " + label] = "missing from the tab menu"; await reset(); return; }
        await d.left(`[...document.querySelectorAll(".context-menu:not(#context-menu) .menu-item")].find((n) => n.offsetParent && n.querySelector("span:not(.menu-key)")?.textContent.trim() === ${JSON.stringify(label)})`);
        await t.sleep(600);
        let ok;
        try { ok = await check(); } catch (e) { ok = "error " + e.message; }
        results["tab: " + label] = ok === true ? "ok" : ok;
        await reset();
      };
      await t.page(async () => { const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); await app.openFile(app.explorer.root() + "/farm.ts"); return true; });
      await t.page(() => { editor.getModel().pushEditOperations([], [{ range: new monaco.Range(9, 1, 9, 200), text: "let changed = 2" }], () => null); return true; });
      await tabMenu("Revert to the saved file", async () => { const asked = await t.page(() => __t.answerConfirm(true)); await t.sleep(400); return (!!asked && await t.page(() => editor.getModel().getLineContent(9) === "let unused = 1" && !app.explorer.isDirty(app.explorer.active()))) || "asked=" + asked + " line=" + (await t.page(() => editor.getModel().getLineContent(9))); });
      await tabMenu("Pin", async () => await t.page(() => __tab("farm.ts").classList.contains("pinned") || __tab("farm.ts").classList.contains("is-pinned")));
      await tabMenu("Unpin", async () => await t.page(() => !__tab("farm.ts").classList.contains("pinned") && !__tab("farm.ts").classList.contains("is-pinned")));
      await tabMenu("Move to new side", async () => await t.page(() => app.explorer.isSplit()));
      await tabMenu("Close split (keep tabs)", async () => await t.page(() => !app.explorer.isSplit() && __tabs().includes("farm.ts")));
      await tabMenu("Split right", async () => await t.page(() => app.explorer.isSplit()));
      await tabMenu("Move to other side", async () => await t.page(() => app.explorer.active().endsWith("farm.ts") && __tabs().filter((x) => x === "farm.ts").length === 1) || JSON.stringify(await t.page(() => [app.explorer.isSplit(), __tabs()])));
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await tabMenu("Compare with a saved version…", async () => { const open = await t.page(() => __t.until(() => /Compare with a saved version/.test(document.getElementById("command-palette-input")?.placeholder || ""), 4000).then(() => true).catch(() => false)); await t.sleep(300); await t.page(() => { if (document.getElementById("command-palette-modal").style.display === "flex") ui.togglePalette(); return true; }); return open; });
      await tabMenu("Reveal in file tree", async () => await t.page(() => !!document.querySelector("#file-tree .file-item.active[data-path$='farm.ts']")));

      await t.page(async () => { const r = document.getElementById("right-panel"); if (r?.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); ui.showLeft("explorer"); for (const p of app.explorer.openPaths()) if (app.explorer.isDirty(p)) { await app.openFile(p); await app.saveFile(); } return true; });
      const bad = Object.entries(results).filter(([, v]) => v !== "ok");
      console.log("    MENU " + JSON.stringify(results));
      t.eq(bad, [], "every item works");
    },
  },
];