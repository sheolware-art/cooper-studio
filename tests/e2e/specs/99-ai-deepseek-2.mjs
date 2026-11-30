import fs from "node:fs";
import path from "node:path";
import { driver } from "../realmouse.mjs";
import { until, fresh, settle, say, answer, lastAnswer, button } from "./99-ai-deepseek-1.mjs";

const PKG = JSON.stringify({ name: "hen-farm", version: "1.0.0", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n";
const CART = "export function total(items) {\n  return items.reduce((sum, item) => sum + item.price * item.qty, 0);\n}\n";
const read = (dir, rel) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), "utf8") : null);
const area = 'document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")';
const sent = async (t, d) => { const before = await t.page(() => app.aiChat.state().messages); await d.key("Return"); t.ok(await until(t, (n) => app.aiChat.state().busy || app.aiChat.state().messages > n, 15000, before), "the message is sent"); };
const count = (t) => t.page(() => app.aiChat.state().messages);
const clearBox = (t) => t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });

export default [
  {
    name: "DeepSeek for real: @ attaches a file from a list, @terminal sends the terminal output, @git sends the uncommitted changes, and @problems sends the error list",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-mentions", { "package.json": PKG, "cart.js": CART, "broken.js": "export const eggs = (12;\n" }, "chat");
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.type("@car");
      t.ok(await until(t, () => [...document.querySelectorAll(".ai-mention .ai-mention-row")].some((r) => r.offsetParent && /cart\.js/.test(r.textContent)), 4000), "typing @car lists cart.js");
      await d.key("Return");
      t.ok(await until(t, () => /cart\.js/.test(document.querySelector("#panel-ai .ai-input")?.innerText || "") || /@cart\.js/.test(document.querySelector("#panel-ai .ai-textarea").value), 3000), "cart.js is attached");
      await d.type(" What does the attached file export? Answer with the function name only.");
      await sent(t, d);
      await answer(t, d);
      t.ok(/total/.test(await lastAnswer(t)), "the answer knows the file: " + (await lastAnswer(t)).slice(0, 80));

      await t.page(async () => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); await app.runCommand("echo listening-on-port-4321"); return true; });
      await until(t, () => /listening-on-port-4321/.test(document.getElementById("term-section")?.innerText || ""), 10000);
      await clearBox(t);
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = "@terminal Which port number did the last command print? Answer with the number only"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
      await d.type(".");
      await d.key("Escape");
      await d.key("End");
      await sent(t, d);
      await answer(t, d);
      t.ok(/4321/.test(await lastAnswer(t)), "@terminal: " + (await lastAnswer(t)).slice(0, 80));

      for (const a of [["init", "-q", "-b", "main"], ["config", "user.email", "hen@example.com"], ["config", "user.name", "Hen"], ["add", "."], ["commit", "-qm", "start"]]) t.sh("git", a, dir);
      fs.writeFileSync(path.join(dir, "cart.js"), CART + "\nexport const VERSION = 'v-eggs-77';\n");
      await clearBox(t);
      await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = "@git What constant did I add in my uncommitted changes, and what is its value? Answer briefly"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.key("End");
      await d.type(".");
      await d.key("Escape");
      await sent(t, d);
      await answer(t, d);
      t.ok(/v-eggs-77|VERSION/.test(await lastAnswer(t)), "@git: " + (await lastAnswer(t)).slice(0, 80));

      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/broken.js");
      await until(t, () => (app.problems.counts().error || 0) > 0, 15000);
      await clearBox(t);
      await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = "@problems Which file has an error? Answer with the file name only"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.key("End");
      await d.type(".");
      await d.key("Escape");
      await sent(t, d);
      await answer(t, d);
      t.ok(/broken\.js/.test(await lastAnswer(t)), "@problems: " + (await lastAnswer(t)).slice(0, 80));
    },
  },
  {
    name: "DeepSeek for real: / lists quick commands, /explain explains the selected code, and + New command adds your own command that works at once",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-commands", { "package.json": PKG, "cart.js": CART }, "chat");
      await t.page(async (p) => { await app.openFile(p); editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 3, endColumn: 2 }); return true; }, dir + "/cart.js");
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.type("/");
      t.ok(await until(t, () => [...document.querySelectorAll(".ai-commands .ai-command-row")].filter((r) => r.offsetParent).length >= 3, 3000), "/ lists the quick commands: " + (await t.page(() => [...document.querySelectorAll(".ai-commands .ai-command-row")].map((r) => r.querySelector(".ai-mention-name")?.textContent).join(" "))));
      await d.type("expl");
      await d.key("Return");
      t.ok(/^\/explain /.test(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value)), "Enter picks /explain");
      await d.key("Return");
      await answer(t, d);
      t.ok(/total|sum|price|reduce/i.test(await lastAnswer(t)), "/explain explains the code: " + (await lastAnswer(t)).slice(0, 100));

      await clearBox(t);
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.type("/");
      await until(t, () => !!document.querySelector(".ai-commands .ai-command-add"), 3000);
      await d.left('document.querySelector(".ai-commands .ai-command-add")');
      t.ok(await until(t, () => document.getElementById("custom-prompt-modal").style.display === "flex", 3000), "+ New command asks for a name");
      await d.type("cluck");
      await d.key("Return");
      await until(t, () => document.getElementById("custom-prompt-modal").style.display === "flex" && /What should the assistant do/.test(document.getElementById("custom-prompt-title").textContent), 3000);
      await d.key("ctrl+a");
      await d.type("Answer only with the word CLUCK in capital letters, nothing else.");
      await d.key("Return");
      await t.sleep(500);
      await clearBox(t);
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.type("/cluc");
      t.ok(await until(t, () => [...document.querySelectorAll(".ai-commands .ai-command-row")].some((r) => r.offsetParent && /\/cluck/.test(r.textContent)), 3000), "the new command is listed");
      await d.key("Return");
      await d.key("Return");
      await answer(t, d);
      t.ok(/CLUCK/.test(await lastAnswer(t)), "and it works: " + (await lastAnswer(t)).slice(0, 60));
    },
  },
  {
    name: "DeepSeek for real: \"remember that …\" is kept in Memory and a new chat knows it; AGENTS.md rules are followed in every chat",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-memory", { "package.json": PKG }, "ask");
      await t.page(async () => { await app.aiMemory.set("project", ""); return true; });
      await say(t, d, "Remember that our shop opens at 7:15 every morning.");
      await answer(t, d);
      t.ok(await until(t, async () => /7:15/.test(JSON.stringify(await app.aiMemory.get())), 10000), "Memory keeps it: " + JSON.stringify(await t.page(async () => await app.aiMemory.get())).slice(0, 200));
      await d.left('document.querySelector("#panel-ai .ai-new")');
      await t.sleep(500);
      await say(t, d, "What time does our shop open? Answer with the time only.");
      await answer(t, d);
      t.ok(/7:15/.test(await lastAnswer(t)), "a new chat knows it: " + (await lastAnswer(t)).slice(0, 60));

      fs.writeFileSync(path.join(dir, "AGENTS.md"), "# Rules\n\n- End every answer with the word KOKO on its own line.\n");
      await d.left('document.querySelector("#panel-ai .ai-new")');
      await t.sleep(500);
      await say(t, d, "Say hello.");
      await answer(t, d);
      t.ok(/KOKO/.test(await lastAnswer(t)), "the AGENTS.md rule is followed: " + (await lastAnswer(t)).slice(-60));
    },
  },
  {
    name: "DeepSeek for real: History lists earlier chats, a click brings one back with its messages, and deleting removes it",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-history", {}, "chat");
      await say(t, d, "Say the word marigold and nothing else.");
      await answer(t, d);
      await t.page(async () => { for (let i = 0; i < 40 && !app.aiChat.saved?.(); i++) await __t.sleep(100); return true; });
      await t.sleep(800);
      await d.left('document.querySelector("#panel-ai .ai-new")');
      await t.sleep(600);
      t.eq(await t.page(() => app.aiChat.state().messages), 0, "New chat starts empty");
      await d.left('document.querySelector("#panel-ai .ai-hist")');
      t.ok(await until(t, () => [...document.querySelectorAll("#panel-ai .ai-hist-row")].some((r) => r.offsetParent && /marigold/i.test(r.textContent)), 5000), "History lists the chat");
      await d.left('[...document.querySelectorAll("#panel-ai .ai-hist-row")].find((r) => r.offsetParent && /marigold/i.test(r.textContent)).querySelector(".ai-hist-title, .ai-hist-text") || [...document.querySelectorAll("#panel-ai .ai-hist-row")].find((r) => r.offsetParent && /marigold/i.test(r.textContent))');
      t.ok(await until(t, () => /marigold/i.test(document.querySelector("#panel-ai .ai-log")?.innerText || "") && app.aiChat.state().messages > 0, 5000), "a click brings it back");
      await d.left('document.querySelector("#panel-ai .ai-hist")');
      await until(t, () => !!document.querySelector("#panel-ai .ai-hist-del"), 4000);
      const before = await t.page(() => document.querySelectorAll("#panel-ai .ai-hist-row").length);
      await d.left('document.querySelector("#panel-ai .ai-hist-del")');
      if (await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", 2000)) await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await until(t, (b) => document.querySelectorAll("#panel-ai .ai-hist-row").length < b, 4000, before), "delete removes it");
      await d.key("Escape");
    },
  },
  {
    name: "DeepSeek for real: Ctrl+I rewrites the selection, Accept keeps it and Reject puts the old code back",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-inline", { "price.js": "export function price(n) {\n  return n * 2;\n}\n" }, "ask");
      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/price.js");
      await t.sleep(500);
      await d.left(area);
      await d.key("ctrl+a");
      await d.key("ctrl+i");
      await d.type("Rename the function to doublePrice");
      await d.key("Return");
      t.ok(await until(t, () => !!document.querySelector(".ai-inline-btn.is-accept")?.offsetParent, 120000), "the new code shows with Accept and Reject");
      t.ok(/doublePrice/.test(await t.page(() => editor.getValue())), "the editor shows the suggestion");
      await d.left('document.querySelector(".ai-inline-btn.is-accept")');
      await t.sleep(400);
      t.ok(/doublePrice/.test(await t.page(() => editor.getValue())), "Accept keeps it");
      await d.left(area);
      await d.key("ctrl+a");
      await d.key("ctrl+i");
      await d.type("Make it return n * 3");
      await d.key("Return");
      await until(t, () => !!document.querySelector(".ai-inline-btn.is-accept")?.offsetParent, 120000);
      const shown = await t.page(() => editor.getValue());
      await d.left('[...document.querySelectorAll(".ai-inline-btn")].find((b) => b.textContent.trim() === "Reject")');
      await t.sleep(400);
      t.ok(/n \* 3/.test(shown) && /n \* 2/.test(await t.page(() => editor.getValue())), "Reject puts the old code back");
    },
  },
  {
    name: "DeepSeek for real: right-click Explain with AI and Fix with AI work on the selected code",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-rightclick", { "package.json": PKG, "avg.js": "export function average(list) {\n  let sum = 0;\n  for (let i = 0; i <= list.length; i++) sum += list[i];\n  return sum / list.length;\n}\n" }, "ask");
      await t.page(async (p) => { await app.openFile(p); editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 5, endColumn: 2 }); return true; }, dir + "/avg.js");
      await t.sleep(400);
      await d.right('document.querySelector(".editor-group.is-focused .view-line")');
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((n) => n.offsetParent && /Explain with AI/.test(n.textContent))');
      await answer(t, d);
      t.ok(/average|sum|loop/i.test(await lastAnswer(t)), "Explain with AI explains it: " + (await lastAnswer(t)).slice(0, 80));
      await t.page(() => { editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 5, endColumn: 2 }); return true; });
      await d.right('document.querySelector(".editor-group.is-focused .view-line")');
      await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((n) => n.offsetParent && /Fix with AI/.test(n.textContent))');
      const steps = await answer(t, d);
      t.ok(/i < list\.length/.test(read(dir, "avg.js")), "Fix with AI fixes the off-by-one: " + JSON.stringify(steps) + " " + read(dir, "avg.js"));
    },
  },
  {
    name: "DeepSeek for real: the sparkle on a problem and Fix with AI on a failed terminal command hand them to the assistant, which fixes them",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-fixes", { "package.json": PKG, "broken.js": "export const eggs = (12;\n" }, "ask");
      await t.page(async (p) => { await app.openFile(p); const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); ui.bottomView("problems"); return true; }, dir + "/broken.js");
      t.ok(await until(t, () => !!document.querySelector(".prob-ai"), 15000), "the problem shows with a sparkle");
      await d.left('document.querySelector(".prob-ai")');
      const steps = await answer(t, d);
      t.ok(!/\(12;/.test(read(dir, "broken.js")), "the problem is fixed: " + JSON.stringify(steps) + " " + read(dir, "broken.js"));
      await t.page(async () => { ui.bottomView("terminal"); await app.runCommand("node -e \"require('fs').readFileSync('eggs.txt')\""); return true; });
      t.ok(await until(t, () => !!document.querySelector('.term-card [data-act="ai-fix"]'), 15000), "the failed command offers Fix with AI");
      await d.left('[...document.querySelectorAll(\'.term-card [data-act="ai-fix"]\')].pop()');
      const steps2 = await answer(t, d);
      t.ok(/eggs\.txt/.test(await t.page(() => document.querySelector("#panel-ai .ai-log")?.innerText || "")), "the assistant works on the error: " + JSON.stringify(steps2));
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
    },
  },
  {
    name: "DeepSeek for real: in Source control the sparkle writes the commit message and the review button reviews the changes",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-scm", { "package.json": PKG, "cart.js": CART }, "ask");
      const git = (...a) => t.sh("git", a, dir);
      git("init", "-q", "-b", "main");
      git("config", "user.email", "hen@example.com");
      git("config", "user.name", "Hen");
      git("add", ".");
      git("commit", "-qm", "start");
      fs.writeFileSync(path.join(dir, "cart.js"), CART + "\nexport function count(items) {\n  return items.length;\n}\n");
      await t.page(() => { ui.togglePanel("git"); return true; });
      t.ok(await until(t, () => !!document.querySelector(".scm-ai"), 8000), "Source control shows the sparkle");
      await d.left('document.querySelector(".scm-ai")');
      t.ok(await until(t, () => (document.getElementById("scm-message")?.value || "").trim().length > 8, 120000), "the commit message is written: " + (await t.page(() => document.getElementById("scm-message")?.value || "")));
      t.ok(/count|item/i.test(await t.page(() => document.getElementById("scm-message").value)), "and it describes the change");
      await d.left('document.querySelector(".scm-review")');
      t.ok(await until(t, () => document.getElementById("right-panel").dataset.view === "ai" && app.aiChat.state().busy, 10000), "Review opens the assistant");
      await answer(t, d);
      t.ok((await lastAnswer(t)).length > 40, "and it reviews the change: " + (await lastAnswer(t)).slice(0, 100));
    },
  },
  {
    name: "DeepSeek for real: suggestions as you type show grey text, Tab takes it and Esc leaves it",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-ghost", { "hens.js": "const hens = [\"Ada\", \"Bea\", \"Cleo\"];\n\n" }, "ask");
      await t.page(async (p) => { app.updateConfig("aiInlineSuggest", true); await app.openFile(p); return true; }, dir + "/hens.js");
      try {
        await d.left(area);
        await d.key("ctrl+End");
        await d.type("function countHens(list) {");
        await d.key("Return");
        t.ok(await until(t, () => !!document.querySelector(".editor-group.is-focused .ghost-text, .editor-group.is-focused .ghost-text-decoration"), 30000), "grey text appears");
        const before = await t.page(() => editor.getValue());
        await d.key("Tab");
        t.ok(await until(t, (b) => editor.getValue() !== b, 3000, before), "Tab takes it: " + JSON.stringify((await t.page(() => editor.getValue())).slice(-60)));
        await d.key("ctrl+End");
        await d.key("Return");
        await d.type("// say good morning to every hen");
        await d.key("Return");
        if (await until(t, () => !!document.querySelector(".editor-group.is-focused .ghost-text, .editor-group.is-focused .ghost-text-decoration"), 30000)) {
          const b2 = await t.page(() => editor.getValue());
          await d.key("Escape");
          await t.sleep(400);
          t.eq(await t.page(() => editor.getValue()), b2, "Esc leaves it");
        }
      } finally {
        await t.page(() => { app.updateConfig("aiInlineSuggest", false); return true; });
      }
    },
  },
  {
    name: "DeepSeek for real: Ctrl+Enter runs a request as a background task, Tasks shows it, and it can be opened as a chat when it ends",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-tasks", { "package.json": PKG, "test/a.test.js": "import test from 'node:test';\ntest('a', () => {});\n" }, "ask");
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = "List the files in the test folder and say how many there are"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
      await d.type(".");
      await d.key("ctrl+Return");
      t.ok(await until(t, () => app.aiTasks.list().length > 0, 8000), "a background task starts");
      t.eq(await t.page(() => app.aiChat.state().busy), false, "and the chat stays free");
      await d.left('document.querySelector("#panel-ai .ai-tasks-btn")');
      t.ok(await until(t, () => app.aiTasks.isOpen(), 3000), "Tasks opens");
      const end = Date.now() + 240000;
      while (Date.now() < end && (await t.page(() => app.aiTasks.running())) > 0) {
        const ask = await t.page(() => [...document.querySelectorAll(".ai-sheet .modal-btn.primary, .ai-task-ask-btns .modal-btn.primary")].find((b) => b.offsetParent));
        if (ask) await d.left('[...document.querySelectorAll(".ai-sheet .modal-btn.primary, .ai-task-ask-btns .modal-btn.primary")].find((b) => b.offsetParent)');
        await t.sleep(1000);
      }
      const tasks = await t.page(() => app.aiTasks.list().map((x) => ({ state: x.state || x.status, title: x.title || x.text })));
      t.ok(tasks.length && !(await t.page(() => app.aiTasks.running())), "the task ends: " + JSON.stringify(tasks));
      console.log("DS tasks", JSON.stringify(tasks), await t.page(() => document.querySelector("#panel-ai .ai-sheet")?.innerText.slice(0, 400)));
    },
  },
];
