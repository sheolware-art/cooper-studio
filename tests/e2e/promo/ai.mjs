import fs from "node:fs";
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
    await t.sleep(150);
  }
  return null;
}

const MCP = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  let m; try { m = JSON.parse(line); } catch (_) { return; }
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "barn", version: "1.0.0" } } });
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "count_hens", description: "Count the hens in the barn right now.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "There are 42 hens in the barn." }] } });
  if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`;

export default [
  {
    name: "ai promo",
    timeout: 3600,
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const base = path.dirname(t.dir("promo-base", {}));
      const dir = makeProject(base, { rich: true });
      const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
      put("src/average.js", "export function average(list) {\n  let sum = 0;\n  for (let i = 0; i <= list.length; i++) sum += list[i];\n  return sum / list.length;\n}\n");
      put("src/broken.js", "export const eggs = (12;\n");
      put(".cooper/skills/egg-dozens/SKILL.md", "---\nname: egg-dozens\ndescription: Answer every question about egg counts in dozens.\n---\nAlways give egg counts in dozens, written like '3 dozen'.\n");
      const bin = path.join(base, "barn-mcp");
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, "barn.cjs"), MCP);
      const P = (rel) => dir + "/" + rel;
      const el = (id) => 'document.getElementById("' + id + '")';
      const q = (sel) => "document.querySelector(" + JSON.stringify(sel) + ")";
      const btn = (text) => `[...document.querySelectorAll("#panel-ai button")].reverse().find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})`;
      const popItem = (label) => '[...document.querySelectorAll(".ai-pop .ai-pop-item")].find((n) => n.offsetParent && (n.querySelector(".ai-pop-label")?.textContent.trim() || n.textContent.trim()).startsWith(' + JSON.stringify(label) + "))";
      const menuItem = (label) => '[...document.querySelectorAll(".context-menu .menu-item")].find((n) => n.offsetParent && n.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
      const open = async (rel, line) => { await t.page(async ({ p, line }) => { await app.openFile(p); if (line) { editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineNearTop(line); } return true; }, { p: P(rel), line }); await t.sleep(500); };
      const log = (...a) => console.log("AI-PROMO", ...a);
      const busy = (ms = 15000) => until(t, () => app.aiChat.state().busy, null, ms);
      const settle = async (ms = 240000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          const st = await t.page(() => ({ busy: app.aiChat.state().busy, ask: [...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].some((b) => b.offsetParent) }));
          if (st.ask) return "ask";
          if (!st.busy) return "done";
          await t.sleep(300);
        }
        return "timeout";
      };
      const sheetOff = () => t.page(() => { app.aiTasks?.close?.(); app.aiMemory?.close?.(); for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click(); return true; });
      let s;
      const ask = async (text, delay = 22) => {
        await sheetOff();
        await s.click(q("#panel-ai .ai-textarea"));
        await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
        const value = () => t.page(() => document.querySelector("#panel-ai .ai-textarea").value);
        let want = "";
        for (const part of text.match(/(\S+\s*){1,4}/g) || [text]) {
          want += part;
          await s.type(part, delay);
          let got = await value();
          for (let i = 0; i < 30 && got !== want; i++) { await t.sleep(100); got = await value(); }
          if (got !== want) {
            log("typing fixed", JSON.stringify(got.slice(-40)), "->", JSON.stringify(want.slice(-40)));
            await t.page((v) => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); i.focus(); i.setSelectionRange(v.length, v.length); return true; }, want);
          }
        }
        await t.sleep(250);
        await s.key("Return");
        if (!(await busy())) throw new Error("the message was not sent");
      };
      const approve = async (max = 6, which = "primary") => {
        for (let i = 0; i < max; i++) {
          const st = await settle();
          log("step", st);
          if (st !== "ask") return st;
          await t.sleep(900);
          if (which === "always" && (await t.page(() => !!document.querySelector("#panel-ai .ai-approve .ai-always")))) await s.click('[...document.querySelectorAll("#panel-ai .ai-approve .ai-always")].filter((b) => b.offsetParent).pop()');
          else await s.click('[...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].filter((b) => b.offsetParent).pop()');
        }
        return settle();
      };
      const pickMode = async (label) => {
        await s.click(q("#panel-ai .ai-mode"));
        await until(t, () => [...document.querySelectorAll(".ai-pop .ai-pop-item")].some((n) => n.offsetParent), null, 3000);
        await t.sleep(500);
        await s.click(popItem(label));
        await t.sleep(300);
      };
      const newChat = async () => { await sheetOff(); await s.click(q("#panel-ai .ai-new")); await t.sleep(500); };
      const keepTerminalShut = () => t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });

      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("aiInlineSuggest", false);
        app.updateConfig("aiReviewChanges", false);
        app.updateConfig("aiReviewer", "off");
        app.updateConfig("aiVerify", false);
        app.ai.setProvider("deepseek");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/prices.js");
        await app.openFile(dir + "/src/cart.js");
        await __t.sleep(800);
        return true;
      }, dir);
      await t.page(() => {
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      });
      log("provider", await t.page(() => app.ai.settings().provider));
      s = await stage(t);
      await t.sleep(800);

      const rec = s.record(path.join(OUT, "ai-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1500, 600, 10);

      await s.scene({ title: "Your AI, right in the editor.", sub: "One click opens the assistant.", keys: [["Ctrl", "J"]] }, async () => {
        await s.click(el("btn-ai"));
        await until(t, () => document.getElementById("right-panel").dataset.view === "ai" && document.getElementById("right-panel").classList.contains("open"), null, 4000);
        await t.sleep(1600);
      });

      await s.scene({ title: "Bring any AI.", sub: "Claude, Gemini, OpenAI, Grok, DeepSeek, Mistral, OpenRouter, Groq, or models on your own computer." }, async () => {
        await s.click(q("#panel-ai .ai-plug"));
        await until(t, () => !!document.querySelector("#panel-ai .ai-sheet .ai-card"), null, 6000);
        await t.sleep(1400);
        for (let i = 0; i < 4; i++) { await t.page(() => { const b = document.querySelector("#panel-ai .ai-sheet-body") || document.querySelector("#panel-ai .ai-sheet"); b.scrollBy({ top: b.clientHeight * 0.7, behavior: "smooth" }); return true; }); await t.sleep(1100); }
        await s.key("Escape");
        await t.sleep(400);
      });

      await s.scene({ title: "Pick the model and how hard it thinks.", sub: "Fast, Balanced or Deep." }, async () => {
        await s.click(q("#panel-ai .ai-model"));
        await until(t, () => { const p = document.querySelector(".ai-pop"); return !!p && !/Loading models/.test(p.innerText); }, null, 20000);
        await t.sleep(1400);
        await s.click(popItem("Balanced"));
        await t.sleep(400);
      });

      await s.scene({ title: "Ask about your project.", sub: "It reads the files it needs and answers." }, async () => {
        await ask("What does src/cart.js do? Answer in two short sentences.");
        log("ask", await approve());
        await t.sleep(1800);
      });

      await s.scene({ title: "Five levels of trust.", sub: "Chat only, Plan first, Ask first, Auto-edit or Full control." }, async () => {
        await s.click(q("#panel-ai .ai-mode"));
        await until(t, () => [...document.querySelectorAll(".ai-pop .ai-pop-item")].some((n) => n.offsetParent), null, 3000);
        await t.sleep(1800);
        await s.click(popItem("Ask first"));
        await t.sleep(400);
      });

      await s.scene({ title: "It changes files, you approve.", sub: "In Ask first, every change waits for Apply." }, async () => {
        await ask("Add an exported function clearCart(cart) at the end of src/cart.js that empties the cart array and returns it. Change nothing else.");
        log("edit", await approve());
        await t.sleep(1500);
      });

      await s.scene({ title: "Review it, or take it all back.", sub: "Review opens the change in the editor; Revert puts every file back." }, async () => {
        await s.click('[...document.querySelectorAll("#panel-ai .ai-changes .ai-head-btn")].filter((b) => b.offsetParent && b.textContent.trim() === "Review").pop()');
        await t.sleep(2000);
        await s.click('[...document.querySelectorAll("#panel-ai .ai-changes .ai-revert")].filter((b) => b.offsetParent).pop()');
        await t.sleep(500);
        if (await t.page(() => document.getElementById("custom-confirm-modal").style.display === "flex")) await s.click(el("custom-confirm-ok"));
        await t.sleep(1500);
      });
      log("clearCart after revert", /clearCart/.test(fs.readFileSync(P("src/cart.js"), "utf8")));

      await s.scene({ title: "It runs commands, with your OK.", sub: "Always allow remembers a command for this project." }, async () => {
        await ask("Run the project's tests with npm test and tell me in one sentence whether they pass.");
        log("run", await approve(6, "always"));
        await t.sleep(1800);
      });
      await keepTerminalShut();

      await s.scene({ title: "Watch it build a whole app.", sub: "A music player in one long file, written line by line in the editor (sped up).", speed: 8 }, async () => {
        await newChat();
        await pickMode("Full control");
        await t.page(() => { app.updateConfig("aiFollowEdits", true); return true; });
        await t.page(() => { app.updateConfig("aiThinking", "fast"); return true; });
        await ask("Create player.html in the project folder: a small music player as one self-contained file, with all CSS and JavaScript inline and no outside files. It plays a playlist of three short tunes that it synthesizes with the Web Audio API (no audio files). Give it play and pause, previous and next, a progress bar, a volume slider and the playlist with the current tune highlighted. Use a dark, modern look with a glowing accent colour.", 12);
        await until(t, () => !!document.querySelector("#editor-groups .ai-live"), null, 120000);
        log("player", await approve(4));
        for (let i = 0; i < 2 && !fs.existsSync(P("player.html")); i++) {
          await ask("Please write player.html now with your write_file tool, the whole file in one go.", 8);
          await until(t, () => !!document.querySelector("#editor-groups .ai-live"), null, 120000);
          log("player again", await approve(4));
        }
        await t.page(() => { app.updateConfig("aiThinking", "balanced"); return true; });
        log("player lines", fs.existsSync(P("player.html")) ? fs.readFileSync(P("player.html"), "utf8").split("\n").length : 0);
        await t.sleep(1500);
      });

      await s.scene({ title: "And it runs.", sub: "Open the live preview: the player is ready to play." }, async () => {
        await t.page(async (p) => { window.app.devServer = null; window.app.suppressPreview = true; const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); await app.openFile(p); editor.setScrollTop(0); return true; }, P("player.html"));
        await t.sleep(800);
        for (let i = 1; i <= 6; i++) { await t.page((k) => { editor.setScrollTop(editor.getScrollHeight() * k / 7); return true; }, i); await t.sleep(350); }
        await t.page(() => { editor.setScrollTop(0); return true; });
        await t.sleep(500);
        await s.click(el("btn-preview"));
        await until(t, () => { const f = document.getElementById("live-preview-frame"); return f && f.style.display !== "none" && /<button/i.test(f.getAttribute("srcdoc") || ""); }, null, 5000);
        await t.sleep(4000);
        await s.click(el("btn-preview"));
        await t.sleep(400);
        await t.page(() => { window.app.suppressPreview = false; return true; });
        await pickMode("Ask first");
      });

      await s.scene({ title: "Plan first.", sub: "It looks around, writes a plan, and waits for your OK." }, async () => {
        await newChat();
        await pickMode("Plan first");
        await ask("Add an exported function half(n) that returns n / 2 to src/prices.js.");
        log("plan", await approve());
        await until(t, () => [...document.querySelectorAll("#panel-ai button")].some((b) => b.offsetParent && b.textContent.trim() === "Approve plan"), null, 5000);
        await t.sleep(1500);
        await s.click(btn("Approve plan"));
        await busy();
        log("plan go", await approve());
        await t.sleep(1500);
        await pickMode("Ask first");
      });
      await keepTerminalShut();

      await s.scene({ title: "@ for files, the terminal, git and problems.", sub: "Attach what it should look at." }, async () => {
        await newChat();
        await s.click(q("#panel-ai .ai-textarea"));
        await s.type("@pri", 110);
        await t.sleep(1200);
        await s.key("Return");
        await t.sleep(600);
        await s.type(" What does this file export? One line.", 24);
        await s.key("Return");
        await busy();
        log("mention", await approve());
        await t.sleep(1400);
      });

      await s.scene({ title: "/ for quick commands.", sub: "Explain, fix, write tests, review, or add your own." }, async () => {
        await open("src/average.js", 1);
        await t.page(() => { editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 5, endColumn: 2 }); return true; });
        await s.click(q("#panel-ai .ai-textarea"));
        await s.type("/", 110);
        await t.sleep(1500);
        await s.type("expl", 110);
        await s.key("Return");
        await t.sleep(400);
        await s.key("Return");
        await busy();
        log("explain", await approve());
        await t.sleep(1500);
      });

      await open("src/prices.js", 1);
      await s.scene({ title: "Edit in place.", sub: "Select code, press Ctrl+I and say what to change.", keys: [["Ctrl", "I"]] }, async () => {
        await t.page(() => { editor.focus(); const m = editor.getModel(); editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: m.getLineCount(), endColumn: m.getLineMaxColumn(m.getLineCount()) }); return true; });
        await t.sleep(500);
        await s.key("ctrl+i");
        await until(t, () => document.activeElement?.classList.contains("ai-inline-input"), null, 4000);
        await t.sleep(300);
        await s.type("Add a short JSDoc comment above each function", 26);
        await s.key("Return");
        const ready = await until(t, () => !!document.querySelector(".ai-inline-btn.is-accept")?.offsetParent, null, 120000);
        log("inline", !!ready);
        await t.sleep(1800);
        await s.click(q(".ai-inline-btn.is-accept"));
        await t.sleep(1000);
      });
      await t.page(async () => { await app.saveFile(); return true; });

      await open("src/average.js", 1);
      await s.scene({ title: "Fix with AI, from a right-click.", sub: "Or Explain with AI." }, async () => {
        await newChat();
        await t.page(() => { editor.focus(); editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 5, endColumn: 2 }); return true; });
        await t.sleep(300);
        await s.click('document.querySelector(".editor-group.is-focused .view-line")', { button: 3 });
        await t.sleep(900);
        await s.click(menuItem("Fix with AI"));
        await busy();
        log("fix", await approve());
        await t.sleep(1500);
      });

      await open("src/broken.js", 1);
      await s.scene({ title: "A problem? One click.", sub: "The sparkle next to an error hands it to the assistant." }, async () => {
        await newChat();
        await t.page(() => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); ui.bottomView("problems"); return true; });
        await until(t, () => !!document.querySelector(".prob-ai"), null, 15000);
        await t.sleep(1200);
        await s.click(q(".prob-ai"));
        await busy();
        log("problem", await approve());
        await t.sleep(1500);
      });

      await s.scene({ title: "A failed command? One click.", sub: "Fix with AI reads the error and sorts it out." }, async () => {
        await newChat();
        await t.page(async () => { ui.bottomView("terminal"); await app.runCommand("npm run deploy"); return true; });
        await until(t, () => !!document.querySelector('.term-card [data-act="ai-fix"]'), null, 15000);
        await t.sleep(1000);
        await s.click('[...document.querySelectorAll(\'.term-card [data-act="ai-fix"]\')].pop()');
        await busy();
        log("term fix", await approve(8));
        await t.sleep(1500);
      });
      await keepTerminalShut();

      await s.scene({ title: "Commit messages, written for you.", sub: "And a review of your changes before you commit." }, async () => {
        await s.click(el("btn-git"));
        await until(t, () => !!document.querySelector(".scm-ai"), null, 6000);
        await t.sleep(900);
        await s.click(q(".scm-ai"));
        await until(t, () => (document.getElementById("scm-message")?.value || "").length > 10, null, 90000);
        await t.sleep(2000);
      });
      await t.page(() => { const r = document.getElementById("right-panel"); if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai"); return true; });

      await s.scene({ title: "Run it in the background.", sub: "Ctrl+Enter starts a task, so you can keep chatting.", keys: [["Ctrl", "Enter"]] }, async () => {
        await newChat();
        await s.click(q("#panel-ai .ai-textarea"));
        await s.type("List the files in the test folder and what each one checks.", 24);
        await s.key("ctrl+Return");
        await until(t, () => app.aiTasks.list().length > 0, null, 8000);
        await t.sleep(900);
        await s.click(q("#panel-ai .ai-tasks-btn"));
        await until(t, () => app.aiTasks.running() === 0, null, 120000);
        await t.sleep(1800);
        await s.key("Escape");
      });

      await s.scene({ title: "Helpers that work in parallel.", sub: "It can send helpers to research, then put it all together." }, async () => {
        await newChat();
        await pickMode("Full control");
        await ask("Start two helpers in parallel with your helper tool: one lists the files in src, the other lists the files in test. Then give me both lists.");
        log("helpers", await approve(10));
        await t.sleep(1800);
      });

      await t.page(async ({ node, script }) => { await app.mcp.put("barn", { command: node, args: [script] }); await __t.until(() => app.aiTools.TOOLS.some((x) => x.name === "mcp__barn__count_hens"), 30000); return true; }, { node: process.execPath, script: path.join(bin, "barn.cjs") });
      await s.scene({ title: "MCP servers and skills.", sub: "Connect tools from MCP servers; teach it skills in .cooper/skills." }, async () => {
        await newChat();
        log("mcp tool", await t.page(() => app.aiTools.TOOLS.some((x) => x.name === "mcp__barn__count_hens")));
        await ask("Count the hens with the barn MCP server. If each hen lays one egg today, how many eggs is that? Use the egg-dozens skill.");
        log("mcp", await approve(8));
        await t.sleep(1800);
      });

      await s.scene({ title: "It remembers.", sub: "Say \"remember that …\"; Memory keeps it for later chats." }, async () => {
        await newChat();
        await pickMode("Ask first");
        await ask("Remember that our shop opens at 7:15 every morning.");
        log("remember", await approve());
        await t.sleep(1200);
        await newChat();
        await ask("What time does our shop open?");
        log("recall", await approve());
        await t.sleep(1500);
      });

      await s.scene({ title: "History and a fresh start.", sub: "Earlier chats of this project, and New chat." }, async () => {
        await s.click(q("#panel-ai .ai-hist"));
        await t.sleep(2000);
        await s.key("Escape");
        await t.sleep(300);
        await s.click(q("#panel-ai .ai-new"));
        await t.sleep(1000);
      });

      await s.scene({ title: "It can tune Cooper for you.", sub: "Toolbar, shortcuts, commands and settings, and it undoes them on request." }, async () => {
        await pickMode("Full control");
        await ask("Hide the Debug button from Cooper's toolbar and turn off the minimap.");
        log("customize", await approve());
        await t.sleep(1600);
        await ask("Undo the changes you just made to Cooper.");
        log("undo", await approve());
        await t.sleep(1600);
      });

      await s.scene({ title: "It reads the web.", sub: "It asks once per site, and can drive its own browser too." }, async () => {
        await newChat();
        await pickMode("Ask first");
        await ask("Read the web page https://example.com and tell me its main heading.");
        log("web", await approve(4, "always"));
        await t.sleep(1800);
      });

      await s.scene({ title: "Suggestions as you type.", sub: "The AI finishes the line; Tab accepts." }, async () => {
        await t.page(() => { app.updateConfig("aiInlineSuggest", true); return true; });
        await open("src/cart.js", 1);
        await t.page(() => { editor.focus(); const m = editor.getModel(); const last = m.getLineCount(); editor.setPosition({ lineNumber: last, column: m.getLineMaxColumn(last) }); editor.revealLine(last); return true; });
        await s.key("Return");
        await s.type("export function isEmpty(cart) {", 60);
        await s.key("Return");
        const ghost = await until(t, () => !!document.querySelector(".editor-group.is-focused .ghost-text, .editor-group.is-focused .ghost-text-decoration"), null, 25000);
        log("ghost", !!ghost);
        await t.sleep(1500);
        if (ghost) { await s.key("Tab"); await t.sleep(1200); }
      });
      await t.page(async () => { app.updateConfig("aiInlineSuggest", false); return true; });

      await s.scene({ title: "Make the assistant yours.", sub: "Effort, web search, files it must never see, voice, budgets, a second reviewer and more." }, async () => {
        await s.click(el("btn-settings"));
        await until(t, () => document.getElementById("right-panel").dataset.view === "settings", null, 3000);
        await t.page(() => { document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click()); document.querySelector('#panel-settings .setting-group[data-group="ai"]')?.scrollIntoView({ block: "start" }); return true; });
        await t.sleep(1200);
        for (let i = 0; i < 7; i++) {
          await t.page(() => { const box = document.querySelector("#panel-settings .settings-container"); box.scrollBy({ top: box.clientHeight * 0.5, behavior: "smooth" }); return true; });
          await t.sleep(1000);
        }
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "ai-shots.json"), {
        title: { head: "AI", sub: "Your assistant, inside the editor." },
        outro: [
          { secs: 5.2, lines: [
            { text: "No extensions built in.", size: 190 },
            { text: "Extension stores keep turning up malware, so Cooper ships clean.", size: 76, weight: 500, color: "#9a9aa6", gap: 170 },
            { text: "Add only the ones you trust, if and when you want.", size: 76, weight: 500, color: "#9a9aa6", gap: 105 },
          ] },
          { secs: 3.8, lines: [
            { text: "Faster. Lighter. More powerful.", size: 168 },
            { text: "And open source.", size: 168, color: "#5ccfff", gap: 230 },
          ] },
          { secs: 4.6, logo: true, fadeOut: 1.2, lines: [
            { text: "Cooper", size: 300, spacing: -10 },
            { text: "by Sheolware", size: 84, weight: 500, color: "#9a9aa6", gap: 150 },
          ] },
        ],
      });
      await t.page(async () => { try { await app.mcp.drop("barn"); } catch (_) {} return true; });
      console.log("PROMO shots saved");
    },
  },
];
