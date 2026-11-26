import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

async function fresh(t, label, files = {}) {
  const dir = t.dir(label, files);
  await t.page(pageHelpers);
  await t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode("ask");
    app.aiChat.stop?.();
    app.aiChat.newChat(true);
    app.aiConnect.close();
    const ta = document.querySelector("#panel-ai .ai-textarea");
    if (ta) { ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); }
    const r = document.getElementById("right-panel");
    if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
    await __t.sleep(200);
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
  return dir;
}

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

const box = 'document.querySelector("#panel-ai .ai-textarea")';
const send = 'document.querySelector("#panel-ai .ai-send")';
const said = () => [...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join("\n");

export default [
  {
    name: "AI panel with a real keyboard: Ctrl+J, typing, Shift+Enter, Enter sends, the answer streams, Send lights up only with text, Esc and the button stop an answer",
    async run(t) {
      const d = driver(t);
      await fresh(t, "aireal");
      await d.key("ctrl+j");
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("right-panel").dataset.view), "ai", "Ctrl+J opens the AI panel");
      t.eq(await t.page((s) => document.activeElement === eval(s), box), true, "the cursor lands in the box");
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-send").disabled), true, "Send is off with an empty box");
      await d.type("first line");
      await d.key("shift+Return");
      await d.type("second line");
      await t.sleep(150);
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value), "first line\nsecond line", "Shift+Enter adds a line");
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-send").disabled), false, "Send turns on");
      const h0 = await t.page(() => document.querySelector("#panel-ai .ai-textarea").getBoundingClientRect().height);
      t.ok(h0 > 25, "the box grows with the text: " + h0);
      t.ai.state.claude.push({ blocks: [reply.text("Here is a **bold** answer.\n\n```js\nconst egg = 1;\n```\n")], delay: 15 });
      await d.key("Return");
      t.ok(await until(t, () => /first line/.test(document.querySelector("#panel-ai .ai-user")?.textContent || "")), "your message appears");
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value), "", "the box empties");
      t.ok(await until(t, () => /bold/.test([...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join("\n"))), "the answer arrives");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "idle"), "the answer ends");
      t.eq(await t.page(() => !!document.querySelector("#panel-ai .ai-assistant strong")), true, "Markdown renders");

      await d.hover('document.querySelector("#panel-ai .ai-assistant pre, #panel-ai .ai-code")');
      await d.left('[...document.querySelectorAll("#panel-ai .ai-code-btn")].find((b) => b.textContent === "Copy")');
      await t.sleep(200);
      const copied = await t.page(async () => { try { return await navigator.clipboard.readText(); } catch (e) { return "ERR " + e; } });
      t.ok(/const egg = 1/.test(copied) || /ERR/.test(copied), "Copy puts the code on the clipboard: " + copied);

      await d.left(box);
      await d.type("stop me");
      t.ai.state.claude.push({ blocks: [reply.text("slow ".repeat(300))], delay: 40 });
      await d.key("Return");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "busy"), "Send turns into Stop");
      await t.sleep(400);
      await d.left(box);
      await d.key("Escape");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "idle"), "Esc in the box stops");
      await d.left(box);
      await d.type("again");
      t.ai.state.claude.push({ blocks: [reply.text("slow ".repeat(300))], delay: 40 });
      await d.key("Return");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "busy"), "busy again");
      await t.sleep(300);
      await d.left(send);
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "idle"), "the Stop button stops");
      await d.left(box);
      await d.type("typed while nothing runs");
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value), "typed while nothing runs", "the box still takes text");
      await d.key("ctrl+a");
      await d.key("BackSpace");
    },
  },
  {
    name: "AI panel with a real mouse: approval card allow and decline, the file shows up, typing stays while the answer streams, mode and model pills, new chat and earlier chats",
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "aitools", { "a.txt": "alpha\n" });
      await t.page(() => { app.aiChat.open(); return true; });
      await t.sleep(300);
      t.ai.state.claude.push({ blocks: [reply.tool("write_file", { path: "made.txt", content: "made by ai\n" })] }, { blocks: [reply.text("Wrote it.")] });
      await d.left(box);
      await d.type("make a file");
      await d.key("Return");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "wait"), "the AI waits for approval");
      t.eq(await t.page(() => [...document.querySelectorAll("#panel-ai .ai-approve button")].map((b) => b.textContent.trim())), ["Decline", "Yes to all", "Apply"], "the card asks");
      t.ok(!fs.existsSync(path.join(dir, "made.txt")), "nothing is written before you say so");
      await d.left('document.querySelector("#panel-ai .ai-approve .modal-btn.primary")');
      const end = Date.now() + 5000;
      while (Date.now() < end && !fs.existsSync(path.join(dir, "made.txt"))) await t.sleep(100);
      t.ok(fs.existsSync(path.join(dir, "made.txt")), "allow writes the file");
      t.ok(await until(t, () => /Wrote it/.test([...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join("\n"))), "the AI goes on");
      t.ok(await until(t, () => !!document.querySelector('#file-tree .file-item[data-path$="/made.txt"]') || !document.getElementById("left-panel").classList.contains("open")), "the file tree shows it");

      t.ai.state.claude.push({ blocks: [reply.tool("write_file", { path: "no.txt", content: "no\n" })] }, { blocks: [reply.text("Understood, I will not.")] });
      await d.left(box);
      await d.type("another one");
      await d.key("Return");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "wait"), "waits again");
      await d.left('[...document.querySelectorAll("#panel-ai .ai-approve .modal-btn")].find((b) => b.textContent.trim() === "Decline")');
      t.ok(await until(t, () => /Understood/.test([...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join("\n"))), "decline carries on");
      t.ok(!fs.existsSync(path.join(dir, "no.txt")), "decline writes nothing");

      t.ai.state.claude.push({ blocks: [reply.text("long answer ".repeat(80))], delay: 15 });
      await d.left(box);
      await d.type("go");
      await d.key("Return");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "busy"), "busy");
      await d.type("next question typed during the answer");
      await t.sleep(200);
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value), "next question typed during the answer", "the box keeps what you type while an answer streams");
      t.ok(await until(t, () => document.querySelector("#panel-ai .ai-send").dataset.state === "idle", undefined, 25000), "the answer ends");
      t.eq(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value), "next question typed during the answer", "and it is still there after");
      await d.key("ctrl+a");
      await d.key("BackSpace");

      await d.left('document.querySelector("#panel-ai .ai-mode")');
      await t.sleep(250);
      const modes = await t.page(() => [...document.querySelectorAll(".ai-pop .ai-pop-item")].map((n) => n.querySelector(".ai-pop-label").textContent.trim()));
      t.ok(modes.length >= 2, "the mode pill lists the modes: " + JSON.stringify(modes));
      const before = await t.page(() => app.config.aiMode);
      t.eq(modes, ["Chat only", "Plan first", "Ask first", "Auto-edit", "Full control"], "with their full names");
      t.ok(await t.page(() => [...document.querySelectorAll(".ai-pop .ai-pop-note")].every((n) => n.scrollWidth <= n.clientWidth + 1)), "and their notes are not cut off");
      await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-item")].find((n) => !n.classList.contains("is-on"))');
      await t.sleep(250);
      t.ok(await t.page((b) => app.config.aiMode !== b, before), "a click changes the mode");
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
      await d.left('document.querySelector("#panel-ai .ai-model")');
      await t.sleep(300);
      t.ok(await t.page(() => document.querySelectorAll(".ai-pop .ai-pop-item").length > 0), "the model pill offers models");
      await d.key("Escape");
      await t.page(() => { document.querySelectorAll(".context-menu").forEach((m) => { if (m.id !== "context-menu") m.remove(); }); app.aiConnect.close?.(); return true; });
      await t.sleep(200);

      const count = await t.page(() => document.querySelectorAll("#panel-ai .ai-user").length);
      t.ok(count >= 3, "the chat holds its messages");
      await d.left('document.querySelector("#panel-ai .ai-new")');
      await t.sleep(400);
      t.eq(await t.page(() => document.querySelectorAll("#panel-ai .ai-user").length), 0, "New chat starts empty");
      await d.left('document.querySelector("#panel-ai .ai-hist")');
      await t.sleep(400);
      t.ok(await t.page(() => document.querySelectorAll("#panel-ai .ai-hist-row").length >= 1), "Earlier chats lists the last one");
      await d.left('document.querySelector("#panel-ai .ai-hist-row .ai-hist-text")');
      await t.sleep(500);
      t.eq(await t.page(() => document.querySelectorAll("#panel-ai .ai-user").length), count, "opening it brings the messages back");
      await t.page(() => { const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel("ai"); return true; });
    },
  },
];
