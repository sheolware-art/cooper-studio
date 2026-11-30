import { driver, pageHelpers } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

async function until(t, fn, ms = 4000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(120);
  }
  return null;
}

const sheetOpen = () => [...document.querySelectorAll("#panel-ai .ai-sheet")].some((n) => n.getBoundingClientRect().height > 0);

export default [
  {
    name: "AI panel pages with a real mouse and keyboard: Esc closes AI connections and Chat history and gives the keyboard back to the chat box, and Esc on the Permissions menu closes only the menu",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("ai-sheets", { "a.js": "const a = 1;\n" });
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/a.js");
        const r = document.getElementById("right-panel");
        if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai");
        return true;
      }, dir);
      await until(t, () => !!document.querySelector("#panel-ai .ai-plug"), 6000);
      try {
        await d.left('document.querySelector("#panel-ai .ai-plug")');
        t.ok(await until(t, sheetOpen, 3000), "Models opens AI connections");
        await d.key("Escape");
        t.ok(await until(t, () => ![...document.querySelectorAll("#panel-ai .ai-sheet")].some((n) => n.getBoundingClientRect().height > 0), 3000), "Esc closes it");
        t.ok(await until(t, () => document.activeElement?.classList.contains("ai-textarea"), 2000), "and the cursor is back in the chat box");

        await d.left('document.querySelector("#panel-ai .ai-hist")');
        t.ok(await until(t, sheetOpen, 3000), "History opens Chat history");
        await d.key("Escape");
        t.ok(await until(t, () => ![...document.querySelectorAll("#panel-ai .ai-sheet")].some((n) => n.getBoundingClientRect().height > 0), 3000), "Esc closes it too");

        await d.left('document.querySelector("#panel-ai .ai-mode")');
        t.ok(await until(t, () => [...document.querySelectorAll(".ai-pop")].some((n) => n.getBoundingClientRect().height > 0), 3000), "the Permissions menu opens");
        await d.key("Escape");
        t.ok(await until(t, () => ![...document.querySelectorAll(".ai-pop")].some((n) => n.getBoundingClientRect().height > 0), 2000), "Esc closes the menu");
        t.ok(await t.page(() => document.getElementById("right-panel").classList.contains("open") && document.getElementById("right-panel").dataset.view === "ai"), "and leaves the AI panel open");
      } finally {
        await t.page(() => { for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click(); const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });
      }
    },
  },
  {
    name: "Edit with AI (Ctrl+I) with a real keyboard: the box takes the keyboard at once, and even if the editor gets it back, typing goes into the box and never over the selected code",
    async run(t) {
      const d = driver(t);
      const code = "export function price(n) {\n  return n * 2;\n}\n";
      const dir = t.dir("ai-inline-focus", { "p.js": code });
      await t.page(pageHelpers);
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); await app.openFile(dir + "/p.js"); return true; }, dir);
      await t.sleep(600);
      await d.left('document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")');
      await d.key("ctrl+a");
      await d.key("ctrl+i");
      await d.type("double");
      t.ok(await until(t, () => document.querySelector(".ai-inline-input")?.value === "double", 2000), "typing right after Ctrl+I goes into the box: " + JSON.stringify(await t.page(() => document.querySelector(".ai-inline-input")?.value ?? null)));
      t.eq(await t.page(() => editor.getValue()), code, "the code is untouched");
      await t.page(() => { editor.focus(); return true; });
      await d.type(" it");
      t.ok(await until(t, () => document.querySelector(".ai-inline-input")?.value === "double it", 2000), "even with the editor focused, letters go into the box: " + JSON.stringify(await t.page(() => document.querySelector(".ai-inline-input")?.value ?? null)));
      t.eq(await t.page(() => editor.getValue()), code, "and the selected code is still untouched");
      await d.key("Escape");
      t.ok(await until(t, () => !document.querySelector(".ai-inline-input"), 2000), "Esc closes the box");
      await d.type("x");
      t.ok(await t.page(() => editor.getValue() !== "export function price(n) {\n  return n * 2;\n}\n"), "after it closes, typing goes to the editor again");
      await t.page(() => { editor.setValue("export function price(n) {\n  return n * 2;\n}\n"); return true; });
    },
  },
  {
    name: "sending twice with a real mouse: a double-click on Send, or two sends while the first is still starting, sends the message only once",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("ai-double-send", { "a.js": "const a = 1;\n" });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        const r = document.getElementById("right-panel");
        if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai");
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("Hello once.")] }, { blocks: [reply.text("Hello twice.")] }, { blocks: [reply.text("Hello three times.")] });
      try {
        await t.page(() => { for (let i = 0; i < 3; i++) ui.toast("A long notice number " + (i + 1) + " that stays a while on the screen", "info", 20000); return true; });
        await t.sleep(400);
        t.ok(await t.page(() => { const b = document.querySelector("#panel-ai .ai-send").getBoundingClientRect(); const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!h?.closest(".ai-send"); }), "notices do not cover the Send button");
        t.ok(await t.page(() => { const s = document.querySelector("#toast-stack").getBoundingClientRect(); const p = document.getElementById("right-panel").getBoundingClientRect(); return s.right <= p.left; }), "they sit left of the open AI panel, so they cover neither Send nor the buttons under the last answer");
        await d.left('document.querySelector("#panel-ai .ai-textarea")');
        await d.type("say hello");
        await d.double('document.querySelector("#panel-ai .ai-send")');
        await until(t, () => !app.aiChat.state().busy && app.aiChat.state().messages > 0, 8000);
        await t.sleep(600);
        t.eq(await t.page(() => app.aiChat.history().filter((m) => m.role === "user").length), 1, "a double-click on Send sends one message: " + JSON.stringify(await t.page(async () => ({ st: app.aiChat.state(), ready: await app.ai.readiness().catch((e) => String(e)), provider: app.ai.settings().provider, model: app.ai.modelOf?.("claude"), sendNow: await app.aiChat.send("probe"), modals: [...document.querySelectorAll(".modal-overlay")].filter((m) => m.getBoundingClientRect().height > 0).map((m) => m.id + ":" + m.innerText.slice(0, 160)), toasts: [...document.querySelectorAll(".toast")].map((n) => n.textContent).join(" | "), log: document.querySelector("#panel-ai .ai-log")?.innerText.slice(-200) }))));
        t.ok(await t.page(() => /Hello once/.test(document.querySelector("#panel-ai .ai-log")?.innerText || "") && !/Stopped/.test(document.querySelector("#panel-ai .ai-log")?.innerText || "")), "and the second click does not stop the answer: " + (await t.page(() => document.querySelector("#panel-ai .ai-log")?.innerText.slice(-120))));
        await t.page(() => { app.aiChat.newChat(true); return true; });
        const sent = await t.page(async () => { const a = app.aiChat.send("first"); const b = app.aiChat.send("second"); return [await a, await b]; });
        await until(t, () => !app.aiChat.state().busy, 8000);
        t.eq(sent, [true, false], "a second send while the first is starting is refused");
        t.eq(await t.page(() => app.aiChat.history().filter((m) => m.role === "user").length), 1, "and only one message goes out");
      } finally {
        await t.page(() => { const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });
      }
    },
  },
  {
    name: "the AI panel's top row with a real mouse: with Tasks showing and a long model name, every button still fits in a narrow panel and New chat can be clicked",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("ai-head-fit", { "a.js": "const a = 1;\n" });
      await t.page(pageHelpers);
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); const r = document.getElementById("right-panel"); if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai"); return true; }, dir);
      await until(t, () => !!document.querySelector("#panel-ai .ai-new"), 6000);
      const fits = () => t.page(() => { const h = document.querySelector("#panel-ai .ai-head"); const r = h.getBoundingClientRect(); return [...h.children].filter((n) => n.offsetParent).every((n) => { const b = n.getBoundingClientRect(); return b.left >= r.left - 0.5 && b.right <= r.right + 0.5; }); });
      try {
        for (const w of [420, 360, 300]) {
          await t.page((w) => { document.documentElement.style.setProperty("--right-panel-w", w + "px"); document.querySelector("#panel-ai .ai-tasks-btn").style.display = ""; const p = document.querySelector("#panel-ai .ai-model .ai-pill-text"); if (p) p.textContent = "DeepSeek · deepseek-v4-pro-extra-long-name"; window.app.scheduleLayout?.(); return true; }, w);
          await t.sleep(300);
          t.ok(await fits(), "at " + w + " px every button stays inside the panel: " + JSON.stringify(await t.page(() => [...document.querySelectorAll("#panel-ai .ai-head > *")].map((n) => n.className.split(" ").pop() + ":" + Math.round(n.getBoundingClientRect().right)).concat("edge:" + Math.round(document.querySelector("#panel-ai .ai-head").getBoundingClientRect().right)))));
        }
        await t.page(() => { app.aiChat.newChat(true); return true; });
        await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = "x"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
        await t.page(() => { app.aiChat.history; return true; });
        t.ok(await t.page(() => { const b = document.querySelector("#panel-ai .ai-new").getBoundingClientRect(); const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!h?.closest(".ai-new"); }), "New chat is under the mouse at 300 px");
      } finally {
        await t.page(() => { document.documentElement.style.removeProperty("--right-panel-w"); window.app.aiChat?.refreshHead?.(); window.app.scheduleLayout?.(); const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });
      }
    },
  },
  {
    name: "typing @terminal, @git or @problems in the message with a real keyboard, without picking it from the list, still sends what it names",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("ai-typed-at", { "a.js": "const a = 1;\n" });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("chat");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        const b = document.getElementById("bottom-panel");
        if (!b.classList.contains("open")) ui.toggleBottomPanel();
        await app.runCommand("echo typed-at-check-55");
        const r = document.getElementById("right-panel");
        if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai");
        return true;
      }, { dir, key: t.ai.key });
      await until(t, () => /typed-at-check-55/.test(document.getElementById("term-section")?.innerText || ""), 10000);
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("It printed 55.")] });
      try {
        await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return true; });
        await d.left('document.querySelector("#panel-ai .ai-textarea")');
        await d.type("@terminal");
        await d.key("Escape");
        await d.type(" what number did it print?");
        await d.key("Return");
        await until(t, () => !app.aiChat.state().busy && app.aiChat.state().messages >= 2, 8000);
        const body = JSON.stringify(t.ai.claudeRequests().pop()?.body?.messages || []);
        t.ok(/attached_terminal/.test(body) && /typed-at-check-55/.test(body), "the terminal output goes along: " + body.slice(0, 200));
      } finally {
        await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); app.aiChat.setMode("ask"); return true; });
      }
    },
  },
  {
    name: "Edit with AI (Ctrl+I) on a whole long file with a real mouse: when the new code arrives the Accept and Reject bar is in view and takes a real click",
    async run(t) {
      const d = driver(t);
      const code = Array.from({ length: 40 }, (_, i) => "export const egg" + i + " = " + i + ";").join("\n") + "\n";
      const dir = t.dir("ai-inline-long", { "eggs.js": code });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        await app.openFile(dir + "/eggs.js");
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      const longer = Array.from({ length: 40 }, (_, i) => "/** Egg number " + i + ". */\nexport const egg" + i + " = " + i + ";").join("\n") + "\n";
      t.ai.state.claude.push({ blocks: [{ type: "text", text: "```js\n" + longer + "```" }] });
      await t.sleep(400);
      await d.left('document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")');
      await d.key("ctrl+a");
      await d.key("ctrl+i");
      await d.type("add a doc comment to each");
      await d.key("Return");
      t.ok(await until(t, () => !!document.querySelector(".ai-inline-btn.is-accept"), 8000), "the new code arrives");
      await t.sleep(300);
      t.ok(await t.page(() => { const b = document.querySelector(".ai-inline-btn.is-accept"); if (!b?.offsetParent) return false; const r = b.getBoundingClientRect(); const g = document.querySelector(".editor-group.is-focused .monaco-editor").getBoundingClientRect(); return r.top >= g.top && r.bottom <= g.bottom; }), "the Accept button is in view");
      await d.left('document.querySelector(".ai-inline-btn.is-accept")');
      t.ok(await until(t, () => !document.querySelector(".ai-inline-btn.is-accept") && /Egg number 39/.test(editor.getValue()), 3000), "a real click on Accept keeps the new code");
      await t.page(() => { editor.setValue(""); return true; });
    },
  },
];
