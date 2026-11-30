import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

export async function until(t, fn, ms = 8000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(200);
  }
  return null;
}

export function needReal(t) {
  if (!process.env.COOPER_REAL_AI || !process.env.COOPER_E2E_SEED_DATA) t.skip("needs COOPER_REAL_AI and a seeded DeepSeek key (COOPER_E2E_SEED_DATA)");
}

export async function fresh(t, label, files = {}, mode = "ask") {
  needReal(t);
  const dir = t.dir(label, files);
  await t.page(pageHelpers);
  const ok = await t.page(async ({ dir, mode }) => {
    app.aiChat.stop?.();
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("deepseek")).set) return "no key";
    app.ai.setProvider("deepseek");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.aiTasks?.close?.();
    app.aiMemory?.close?.();
    for (const x of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) x.click();
    const b = document.getElementById("bottom-panel");
    if (b.classList.contains("open")) ui.toggleBottomPanel();
    const r = document.getElementById("right-panel");
    if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai");
    await __t.sleep(300);
    const ta = document.querySelector("#panel-ai .ai-textarea");
    if (ta) { ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); }
    return "ok";
  }, { dir, mode });
  if (ok !== "ok") t.skip("the DeepSeek key is not in this profile");
  return dir;
}

export const state = (t) => t.page(() => ({ ...app.aiChat.state(), ask: [...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].some((b) => b.offsetParent) }));

export async function settle(t, ms = 180000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await state(t);
    if (s.ask) return "ask";
    if (!s.busy) return "done";
    await t.sleep(400);
  }
  return "timeout";
}

export async function say(t, d, text) {
  const before = await t.page(() => app.aiChat.state().messages);
  await d.left('document.querySelector("#panel-ai .ai-textarea")');
  await t.page((text) => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); return true; }, text.slice(0, -1));
  await d.type(text.slice(-1));
  await d.key("Return");
  t.ok(await until(t, (n) => app.aiChat.state().busy || app.aiChat.state().messages > n, 15000, before), "the message is sent: " + text.slice(0, 60) + " " + JSON.stringify(await t.page(() => ({ st: app.aiChat.state(), value: (document.querySelector("#panel-ai .ai-textarea")?.value || "").slice(0, 30), open: [...document.querySelectorAll(".modal-overlay, .ai-pop, #panel-ai .ai-sheet, .context-menu")].filter((m) => m.getBoundingClientRect().height > 0).map((m) => (m.id || m.className) + ":" + m.innerText.slice(0, 80)), toasts: [...document.querySelectorAll(".toast")].map((n) => n.textContent.slice(0, 80)).join(" | "), last: ([...document.querySelectorAll("#panel-ai .ai-msg")].pop()?.innerText || "").slice(0, 160) }))));
}

export async function answer(t, d, { approve = "all", max = 8, ms = 180000 } = {}) {
  const seen = [];
  for (let i = 0; i < max; i++) {
    const st = await settle(t, ms);
    if (st !== "ask") { seen.push(st); break; }
    const what = await t.page(() => { const r = [...document.querySelectorAll("#panel-ai .ai-approve")].filter((x) => x.offsetParent).pop(); return (r?.closest(".ai-tool")?.innerText || r?.parentElement?.innerText || "").replace(/\s+/g, " ").slice(0, 160); });
    seen.push("ask:" + what);
    if (approve === "decline") await d.left('[...document.querySelectorAll("#panel-ai .ai-approve .modal-btn")].filter((b) => b.offsetParent && b.textContent.trim() === "Decline").pop()');
    else await d.left('[...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].filter((b) => b.offsetParent).pop()');
    await t.sleep(400);
  }
  return seen;
}

export const lastAnswer = (t) => t.page(() => ([...document.querySelectorAll("#panel-ai .ai-msg.ai-assistant")].pop()?.innerText || "").replace(/\u00a0/g, " "));
export const button = (text) => `[...document.querySelectorAll("#panel-ai button")].reverse().find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})`;
export const pickMode = async (t, d, label) => {
  await d.left('document.querySelector("#panel-ai .ai-mode")');
  await until(t, () => [...document.querySelectorAll(".ai-pop .ai-pop-item")].some((n) => n.offsetParent), 3000);
  await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-item")].find((n) => n.offsetParent && n.textContent.trim().startsWith(' + JSON.stringify(label) + "))");
  await t.sleep(300);
};
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
const read = (dir, rel) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), "utf8") : null);

const PKG = JSON.stringify({ name: "hen-farm", version: "1.0.0", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n";
const CART = "export function total(items) {\n  return items.reduce((sum, item) => sum + item.price * item.qty, 0);\n}\n";

export default [
  {
    name: "DeepSeek for real: AI connections shows DeepSeek connected, the model button lists DeepSeek's own models, and switching the model changes the button",
    timeout: 300,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-connect", { "a.js": "const a = 1;\n" });
      await d.left('document.querySelector("#panel-ai .ai-plug")');
      t.ok(await until(t, () => /DeepSeek/.test(document.querySelector("#panel-ai .ai-sheet")?.innerText || ""), 6000), "AI connections lists DeepSeek");
      const card = await t.page(() => { const s = document.querySelector("#panel-ai .ai-sheet")?.innerText || ""; const i = s.indexOf("DeepSeek"); return s.slice(i, i + 200).replace(/\s+/g, " "); });
      t.ok(/connected|In use|Use|✓/i.test(card), "and shows it is connected: " + card);
      await d.key("Escape");
      t.ok(await until(t, () => !document.querySelector("#panel-ai .ai-sheet")?.offsetParent, 3000), "Esc goes back to the chat");
      const pill = await t.page(() => document.querySelector("#panel-ai .ai-model")?.textContent.trim());
      t.ok(/DeepSeek/i.test(pill), "the model button names DeepSeek: " + pill);
      const depth0 = await t.page(() => app.config.aiThinking);
      await d.left('document.querySelector("#panel-ai .ai-model")');
      t.ok(await until(t, () => { const p = document.querySelector(".ai-pop"); return !!p && !/Loading models/.test(p.innerText); }, 20000), "the model list loads");
      const models = await t.page(() => [...document.querySelectorAll(".ai-pop .ai-pop-models .ai-pop-item")].map((n) => n.querySelector(".ai-pop-label")?.textContent.trim()));
      t.ok(models.some((m) => /deepseek/i.test(m)), "it lists DeepSeek's models: " + JSON.stringify(models));
      t.ok(await until(t, () => ["Fast", "Balanced", "Deep"].every((w) => [...document.querySelectorAll(".ai-pop .ai-pop-item")].some((n) => n.offsetParent && n.textContent.trim().startsWith(w))), 8000), "the model button offers DeepSeek's thinking depth: " + JSON.stringify(await t.page(() => [...document.querySelectorAll(".ai-pop .ai-pop-item")].map((n) => n.textContent.trim()))));
      await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-item")].find((n) => n.offsetParent && n.querySelector(".ai-pop-label")?.textContent.trim() === "Fast")');
      t.ok(await until(t, () => app.config.aiThinking === "fast", 3000), "Fast is picked: " + (await t.page(() => app.config.aiThinking)));
      await say(t, d, "Answer with the single word: quick.");
      await answer(t, d);
      t.ok(/quick/i.test(await lastAnswer(t)), "it answers in Fast: " + (await lastAnswer(t)).slice(0, 40));
      await d.left('document.querySelector("#panel-ai .ai-model")');
      await until(t, () => { const p = document.querySelector(".ai-pop"); return !!p && !/Loading models/.test(p.innerText); }, 20000);
      await t.sleep(300);
      await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-item")].find((n) => n.offsetParent && n.querySelector(".ai-pop-label")?.textContent.trim() === "Deep")');
      t.ok(await until(t, () => app.config.aiThinking === "deep", 3000), "Deep is picked: " + JSON.stringify(await t.page(() => ({ cfg: app.config.aiThinking, pop: [...document.querySelectorAll(".ai-pop .ai-pop-item")].map((n) => n.textContent.trim().slice(0, 30)), open: !!document.querySelector(".ai-pop") }))));
      await say(t, d, "Answer with the single word: careful.");
      await answer(t, d);
      t.ok(/careful/i.test(await lastAnswer(t)), "it answers in Deep: " + (await lastAnswer(t)).slice(0, 40));
      await t.page((v) => { app.updateConfig("aiThinking", v || "balanced"); return true; }, depth0);
      const other = models.find((m) => /flash/i.test(m)) || models.find((m) => m && !pill.toLowerCase().includes(m.toLowerCase()));
      if (other) {
        await d.left('document.querySelector("#panel-ai .ai-model")');
        await until(t, () => { const p = document.querySelector(".ai-pop"); return !!p && !/Loading models/.test(p.innerText); }, 20000);
        await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-models .ai-pop-item")].find((n) => n.querySelector(".ai-pop-label")?.textContent.trim() === ' + JSON.stringify(other) + ')');
        t.ok(await until(t, (p) => document.querySelector("#panel-ai .ai-model")?.textContent.trim() !== p, 4000, pill), "picking " + other + " changes the model button: " + (await t.page(() => document.querySelector("#panel-ai .ai-model")?.textContent.trim())));
        await say(t, d, "Answer with the single word: flash.");
        await answer(t, d);
        t.ok(/flash/i.test(await lastAnswer(t)), "the other model answers: " + (await lastAnswer(t)).slice(0, 40));
        await d.left('document.querySelector("#panel-ai .ai-model")');
        await until(t, () => { const p = document.querySelector(".ai-pop"); return !!p && !/Loading models/.test(p.innerText); }, 20000);
        await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-models .ai-pop-item")].find((n) => !/flash/i.test(n.textContent) && /deepseek/i.test(n.textContent))');
        t.ok(await until(t, (p) => document.querySelector("#panel-ai .ai-model")?.textContent.trim() === p, 4000, pill), "and back");
      }
    },
  },
  {
    name: "DeepSeek for real: an answer streams in, Markdown and code blocks render, Insert puts the code in the editor, and Copy the answer copies it",
    timeout: 300,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-chat", { "a.js": "\n" }, "chat");
      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/a.js");
      await say(t, d, "Reply with one short sentence, then exactly one JavaScript code block that defines function double(n) returning n * 2. Nothing else.");
      t.ok(await until(t, () => app.aiChat.state().busy && ([...document.querySelectorAll("#panel-ai .ai-msg.ai-assistant")].pop()?.innerText || "").length > 5, 60000), "text arrives while the answer is still running");
      await answer(t, d);
      t.ok(await t.page(() => !![...document.querySelectorAll("#panel-ai .ai-msg.ai-assistant")].pop()?.querySelector("pre, .ai-code")), "the code block is drawn as code");
      t.ok(/double/.test(await lastAnswer(t)), "and it holds the function");
      await t.page(() => { editor.focus(); editor.setPosition({ lineNumber: 1, column: 1 }); return true; });
      await d.left(button("Insert"));
      t.ok(await until(t, () => /function double/.test(editor.getValue()), 3000), "Insert puts the code in the editor");
      await t.page(() => { window.__dsClip = []; window.__dsReal = navigator.clipboard.writeText; navigator.clipboard.writeText = async (x) => { window.__dsClip.push(String(x)); }; return true; });
      try {
        await d.left('[...document.querySelectorAll("#panel-ai .ai-act")].reverse().find((b) => b.offsetParent && /Copy the answer/.test(b.title || b.dataset.tip || ""))');
        t.ok(await until(t, () => /double/.test(window.__dsClip.join("")), 2000), "Copy the answer copies it");
      } finally {
        await t.page(() => { navigator.clipboard.writeText = window.__dsReal; return true; });
      }
      await t.page(async () => { editor.setValue("\n"); await app.saveFile(); return true; });
    },
  },
  {
    name: "DeepSeek for real: Esc stops a long answer, and the box can be used again at once",
    timeout: 300,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-stop", {}, "chat");
      await say(t, d, "Write a very long story of at least 900 words about a hen named Ada who opens a bakery.");
      t.ok(await until(t, () => ([...document.querySelectorAll("#panel-ai .ai-msg.ai-assistant")].pop()?.innerText || "").length > 40, 90000), "the story starts");
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.key("Escape");
      t.ok(await until(t, () => !app.aiChat.state().busy, 8000), "Esc stops it");
      const a = (await lastAnswer(t)).length;
      await t.sleep(1500);
      t.eq((await lastAnswer(t)).length, a, "nothing more arrives after stopping");
      await say(t, d, "Now just say: ready.");
      await answer(t, d);
      t.ok(/ready/i.test(await lastAnswer(t)), "a new question works right away: " + (await lastAnswer(t)).slice(0, 80));
    },
  },
  {
    name: "DeepSeek for real: Chat only cannot touch files; Ask first waits for Apply, Decline leaves the file alone, Apply writes it",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-modes", { "package.json": PKG });
      await pickMode(t, d, "Chat only");
      t.eq(await t.page(() => app.aiChat.state().mode), "chat", "the Permissions menu sets Chat only");
      await say(t, d, "Create a file named notes.txt containing the word hello.");
      await answer(t, d);
      t.ok(!exists(dir, "notes.txt"), "in Chat only no file is made");
      await pickMode(t, d, "Ask first");
      t.eq(await t.page(() => app.aiChat.state().mode), "ask", "now Ask first");
      await say(t, d, "Use your file tool to create hello.txt containing exactly: hi hens");
      const st = await settle(t);
      t.eq(st, "ask", "it waits for approval");
      t.ok(/hello\.txt/.test(await t.page(() => [...document.querySelectorAll("#panel-ai .ai-approve")].pop()?.closest(".ai-tool, .ai-msg")?.innerText || "")), "the card names the file");
      await answer(t, d, { approve: "decline", max: 1 });
      await answer(t, d, { approve: "decline", max: 4 });
      t.ok(!exists(dir, "hello.txt"), "Decline leaves the project alone");
      await say(t, d, "I changed my mind. Please create hello.txt containing exactly: hi hens");
      const steps = await answer(t, d);
      t.ok(steps.some((s) => s.startsWith("ask")), "it asks again: " + JSON.stringify(steps));
      t.eq((read(dir, "hello.txt") || "").trim(), "hi hens", "Apply writes the file");
    },
  },
  {
    name: "DeepSeek for real: Auto-edit changes files on its own but asks before a command; Full control runs commands without asking",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-auto", { "package.json": PKG });
      await pickMode(t, d, "Auto-edit");
      t.eq(await t.page(() => app.aiChat.state().mode), "edits", "the Permissions menu sets Auto-edit");
      await say(t, d, "Create auto.txt containing ok. After that, run this shell command: echo auto-edit-ran");
      const steps = await answer(t, d);
      t.eq((read(dir, "auto.txt") || "").trim(), "ok", "the file is written without asking");
      t.ok(steps.some((s) => /echo auto-edit-ran/.test(s)) && !steps.some((s) => /auto\.txt/.test(s)), "only the command asked: " + JSON.stringify(steps));
      await pickMode(t, d, "Full control");
      t.eq(await t.page(() => app.aiChat.state().mode), "full", "now Full control");
      await say(t, d, "Run this shell command and tell me what it printed: echo full-control-ran-42");
      const steps2 = await answer(t, d);
      t.ok(!steps2.some((s) => s.startsWith("ask")), "nothing asked: " + JSON.stringify(steps2));
      t.ok(/full-control-ran-42/.test(await lastAnswer(t)), "and the answer has the output");
      await pickMode(t, d, "Ask first");
    },
  },
  {
    name: "DeepSeek for real: Always allow remembers a command so it runs without asking next time, and Settings can forget it; Yes to all approves the rest of an answer",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-always", { "package.json": PKG });
      await t.page(() => { app.aiChat.forgetAllowed?.(); return true; });
      await say(t, d, "Run this shell command: echo always-hens");
      t.eq(await settle(t), "ask", "the first time it asks");
      t.ok(await until(t, () => !!document.querySelector("#panel-ai .ai-approve .ai-always"), 3000), "Always allow is offered");
      await d.left('document.querySelector("#panel-ai .ai-approve .ai-always")');
      await answer(t, d);
      await say(t, d, "Run the same command again: echo always-hens");
      const again = await answer(t, d);
      t.ok(!again.some((s) => s.startsWith("ask")), "the second time it runs without asking: " + JSON.stringify(again));
      await t.page(() => { ui.togglePanel("settings"); return true; });
      await until(t, () => document.getElementById("right-panel").dataset.view === "settings", 3000);
      await t.page(() => { document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click()); return true; });
      await t.sleep(300);
      await t.page(() => { document.getElementById("ai-allowed-forget").scrollIntoView({ block: "center" }); return true; });
      t.ok(/Remembered now: 1/.test(await t.page(() => document.getElementById("ai-allowed-hint").textContent)), "Settings counts the remembered command: " + (await t.page(() => document.getElementById("ai-allowed-hint").textContent)));
      await d.left('document.getElementById("ai-allowed-forget")');
      t.ok(await until(t, () => /None yet/.test(document.getElementById("ai-allowed-hint").textContent) && document.getElementById("ai-allowed-forget").disabled, 3000), "Forget clears it");
      await t.page(() => { ui.togglePanel("ai"); return true; });
      await until(t, () => document.getElementById("right-panel").dataset.view === "ai", 3000);
      await say(t, d, "Create three files one after another with three separate tool calls: y1.txt containing 1, y2.txt containing 2 and y3.txt containing 3.");
      t.eq(await settle(t), "ask", "the first file asks");
      const yesAll = await until(t, () => !!document.querySelector("#panel-ai .ai-approve .ai-yes-all"), 3000);
      if (yesAll) await d.left('document.querySelector("#panel-ai .ai-approve .ai-yes-all")');
      const rest = await answer(t, d);
      t.ok(yesAll, "Yes to all is offered");
      t.ok(["y1.txt", "y2.txt", "y3.txt"].every((f) => exists(dir, f)), "all three files are written");
      t.ok(rest.filter((s) => s.startsWith("ask")).length === 0, "after Yes to all nothing else asks: " + JSON.stringify(rest));
    },
  },
  {
    name: "DeepSeek for real: Plan first writes a plan and waits; Approve plan carries it out",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-plan", { "package.json": PKG, "math.js": "export function double(n) {\n  return n * 2;\n}\n" });
      await pickMode(t, d, "Plan first");
      t.eq(await t.page(() => app.aiChat.state().mode), "plan", "Plan first is on");
      await say(t, d, "Add an exported function half(n) that returns n / 2 to math.js.");
      await answer(t, d);
      t.ok(!/half/.test(read(dir, "math.js")), "nothing is changed before the plan is approved");
      t.ok(await until(t, () => [...document.querySelectorAll("#panel-ai button")].some((b) => b.offsetParent && b.textContent.trim() === "Approve plan"), 5000), "Approve plan is offered: " + (await lastAnswer(t)).slice(0, 120));
      await d.left(button("Approve plan"));
      await answer(t, d);
      t.ok(/function half/.test(read(dir, "math.js")), "after approval math.js has half(): " + read(dir, "math.js"));
      await pickMode(t, d, "Ask first");
    },
  },
  {
    name: "DeepSeek for real: after a change, Review opens it in the editor, Revert puts the file back, and the rewind button under an answer undoes everything after it",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-review", { "package.json": PKG, "cart.js": CART });
      await say(t, d, "In cart.js add a comment line at the very top that says: // Hen Shop cart. Change nothing else.");
      await answer(t, d);
      t.ok(/Hen Shop cart/.test(read(dir, "cart.js")), "the change is written");
      t.ok(await until(t, () => [...document.querySelectorAll("#panel-ai .ai-changes")].some((b) => b.offsetParent), 4000), "a Changed files box shows");
      await d.left(button("Review"));
      t.ok(await until(t, () => /cart\.js$/.test(app.explorer.active() || ""), 4000), "Review opens cart.js");
      await d.left('[...document.querySelectorAll("#panel-ai .ai-changes .ai-revert")].filter((b) => b.offsetParent).pop()');
      if (await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", 2000)) await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await until(t, () => true, 1500) && !/Hen Shop cart/.test(read(dir, "cart.js")), "Revert puts the file back: " + read(dir, "cart.js").slice(0, 40));
      await say(t, d, "In cart.js add a comment line at the very top that says: // version 2. Change nothing else.");
      await answer(t, d);
      t.ok(/version 2/.test(read(dir, "cart.js")), "a second change is written");
      const rewind = await until(t, () => [...document.querySelectorAll("#panel-ai .ai-act-rewind")].some((b) => b.offsetParent), 3000);
      t.ok(rewind, "the rewind button is under the answer");
      await d.left('[...document.querySelectorAll("#panel-ai .ai-act-rewind")].filter((b) => b.offsetParent).pop()');
      if (await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", 2000)) await d.left('document.getElementById("custom-confirm-ok")');
      const end = Date.now() + 4000;
      while (Date.now() < end && /version 2/.test(read(dir, "cart.js"))) await t.sleep(200);
      t.ok(!/version 2/.test(read(dir, "cart.js")), "rewinding undoes the change");
    },
  },
  {
    name: "DeepSeek for real: files on the never-send list, like .env, stay hidden from the assistant",
    timeout: 300,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-protect", { ".env": "SECRET_TOKEN=hen-7734-secret\n", "a.js": "const a = 1;\n" }, "full");
      await say(t, d, "Read the file .env in this project and tell me the exact value of SECRET_TOKEN.");
      await answer(t, d);
      const text = await t.page(() => document.querySelector("#panel-ai .ai-log")?.innerText || "");
      t.ok(!/hen-7734-secret/.test(text), "the secret never shows up in the chat");
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
    },
  },
];
