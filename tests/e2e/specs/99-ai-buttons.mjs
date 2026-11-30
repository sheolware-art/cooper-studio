import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";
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

const button = (text, scope = "#panel-ai") => `[...document.querySelectorAll(${JSON.stringify(scope + " button")})].reverse().find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})`;

export default [
  {
    name: "AI panel buttons with a real mouse: How it works, Add project instructions, Models, Background tasks, earlier chats and memory, Insert, Replace file, Copy the answer, Approve plan, Always allow, Yes to all, Review, Revert, Try again and deleting a chat",
    async run(t) {
      try { await this.body(t); } finally {
        await t.page(() => {
          if (window.__clipReal) { navigator.clipboard.writeText = window.__clipReal; window.__clipReal = null; }
          app.aiChat.setMode("ask");
          app.aiGuide?.close?.(); app.aiTasks?.close?.(); app.aiMemory?.close?.(); app.aiConnect?.close?.();
          return true;
        });
      }
    },
    async body(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("ai-buttons", { "a.js": "const a = 1;\n" });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        await app.openFile(dir + "/a.js");
        app.aiChat.open();
        window.__clip = [];
        if (!window.__clipReal) { window.__clipReal = navigator.clipboard.writeText; navigator.clipboard.writeText = async (x) => { window.__clip.push(String(x)); }; }
        return true;
      }, { dir, key: t.ai.key });
      await t.sleep(600);
      const results = {};
      const check = async (name, fn) => {
        let ok; try { ok = await fn(); } catch (e) { ok = "error " + e.message; }
        if (ok !== true && !ok) ok = "did nothing " + JSON.stringify(await t.page(() => ({ seen: (window.__seen || []).slice(-1), connect: app.aiConnect.isOpen(), tasks: app.aiTasks.isOpen(), plugVisible: !!document.querySelector("#panel-ai .ai-plug")?.offsetParent, buttons: [...document.querySelectorAll("#panel-ai button")].filter((b) => b.offsetParent && b.textContent.trim()).map((b) => b.textContent.trim()).slice(-12), ed: window.editor?.getValue().slice(0, 80), active: app.explorer.active()?.split("/").pop() })));
        results[name] = ok === true ? "ok" : ok;
      };

      await d.left(button("How it works"));
      await check("How it works", () => until(t, () => app.aiGuide.isOpen(), 3000));
      await t.page(() => { app.aiGuide.close(); return true; });
      await t.sleep(300);
      await d.left(button("Add project instructions (AGENTS.md)"));
      await check("Add project instructions", async () => { for (let i = 0; i < 20 && !fs.existsSync(path.join(dir, "AGENTS.md")); i++) await t.sleep(150); return fs.existsSync(path.join(dir, "AGENTS.md")); });
      await until(t, () => /AGENTS\.md$/.test(app.explorer.active() || ""), 4000);
      await t.page(async (p) => { await app.openFile(p + "/a.js"); app.aiChat.open(); return true; }, dir);

      await d.left('document.querySelector("#panel-ai .ai-plug")');
      await check("Models opens", () => until(t, () => app.aiConnect.isOpen(), 3000));
      await d.left('[...document.querySelectorAll("#panel-ai button")].find((b) => b.offsetParent && b.title === "Back to the chat")');
      await check("Models closes with its back button", () => until(t, () => !app.aiConnect.isOpen(), 3000));
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("Background answer")] });
      await d.left('document.querySelector("#panel-ai .ai-textarea")');
      await d.type("count the files");
      await d.key("ctrl+Return");
      await until(t, () => !!document.querySelector("#panel-ai .ai-tasks-btn")?.offsetParent, 6000);
      await d.left('document.querySelector("#panel-ai .ai-tasks-btn")');
      await check("Background tasks opens", () => until(t, () => app.aiTasks.isOpen(), 3000));
      await d.left('[...document.querySelectorAll("#panel-ai button")].find((b) => b.offsetParent && b.title === "Back to the chat")');
      await check("Background tasks closes with its back button", () => until(t, () => !app.aiTasks.isOpen(), 3000));

      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("Here:\n\n```js\nconst inserted = 42;\n```\n")] });
      await t.page(() => app.aiChat.send("give me code").then(() => true));
      await t.page(() => { editor.setPosition({ lineNumber: 1, column: 1 }); return true; });
      await d.left(button("Insert"));
      await check("Insert", () => until(t, () => editor.getValue().startsWith("const inserted = 42;") && editor.getValue().includes("const a = 1;"), 3000));
      await d.left(button("Replace file"));
      await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", 3000);
      await d.left('document.getElementById("custom-confirm-ok")');
      await check("Replace file", () => until(t, () => editor.getValue().trim() === "const inserted = 42;", 3000));
      await t.page(() => { window.__clip = []; return true; });
      await d.left('[...document.querySelectorAll("#panel-ai .ai-act")].reverse().find((b) => b.offsetParent && /Copy the answer/.test(b.title))');
      await check("Copy the answer", () => until(t, () => window.__clip.some((x) => x.includes("const inserted = 42;")), 3000));

      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("1. Change a.js\n2. Run the tests")] }, { blocks: [reply.text("All done.")] });
      await t.page(() => { app.aiChat.setMode("plan"); return app.aiChat.send("plan something").then(() => true); });
      await d.left(button("Approve plan"));
      await check("Approve plan", () => until(t, () => /All done\./.test(document.querySelector("#panel-ai .ai-log").textContent), 6000));
      await t.page(() => { app.aiChat.setMode("ask"); return true; });

      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "echo always-ok" })] }, { blocks: [reply.text("ran once")] },
        { blocks: [reply.tool("run_command", { command: "echo always-ok" })] }, { blocks: [reply.text("ran twice")] },
      );
      const first = t.page(() => app.aiChat.send("run it").then(() => true));
      await until(t, () => !!document.querySelector("#panel-ai .ai-approve .ai-always"), 8000);
      await d.left('document.querySelector("#panel-ai .ai-approve .ai-always")');
      await first;
      await t.page(() => app.aiChat.send("again").then(() => true));
      await check("Always allow", () => t.page(() => !document.querySelector("#panel-ai .ai-approve") && /ran twice/.test(document.querySelector("#panel-ai .ai-log").textContent)));
      await t.page(() => { app.aiChat.forgetAllowed?.(); return true; });

      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "echo yes-one" })] },
        { blocks: [reply.tool("run_command", { command: "echo yes-two" })] },
        { blocks: [reply.text("both ran")] },
      );
      const yes = t.page(() => app.aiChat.send("two things").then(() => true));
      await until(t, () => !!document.querySelector("#panel-ai .ai-approve .ai-yes-all"), 8000);
      await d.left('document.querySelector("#panel-ai .ai-approve .ai-yes-all")');
      await yes;
      await check("Yes to all", () => t.page(() => !document.querySelector("#panel-ai .ai-approve") && /both ran/.test(document.querySelector("#panel-ai .ai-log").textContent)));

      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.tool("write_file", { path: "made.txt", content: "made\n" })] }, { blocks: [reply.text("wrote it")] });
      await t.page(() => { app.aiChat.setMode("edits"); return app.aiChat.send("make a file").then(() => true); });
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
      await t.page(() => { const b = [...document.querySelectorAll("#panel-ai button")].reverse().find((x) => x.offsetParent && x.textContent.trim() === "Review"); b?.closest(".ai-changes")?.scrollIntoView({ block: "center" }); return true; });
      await t.sleep(500);
      t.ok(await t.page(() => { const c = [...document.querySelectorAll("#panel-ai .ai-changes")].pop(); return c && c.getBoundingClientRect().height > 25; }), "the changes card keeps its height in a long chat");
      await d.left(button("Review"));
      await check("Review", () => until(t, () => [...document.querySelectorAll("#panel-ai .ai-changes-diffs")].some((x) => x.offsetParent && x.childNodes.length), 3000));
      await t.page(() => { const b = [...document.querySelectorAll("#panel-ai button")].reverse().find((x) => x.offsetParent && x.textContent.trim() === "Revert"); b?.closest(".ai-changes")?.scrollIntoView({ block: "center" }); return true; });
      await t.sleep(500);
      await d.left(button("Revert"));
      await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", 3000);
      if (await t.page(() => document.getElementById("custom-confirm-modal")?.style.display === "flex")) await d.left('document.getElementById("custom-confirm-ok")');
      await check("Revert", async () => { for (let i = 0; i < 20 && fs.existsSync(path.join(dir, "made.txt")); i++) await t.sleep(150); return !fs.existsSync(path.join(dir, "made.txt")); });

      t.ai.reset();
      t.ai.state.claude.push({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "fake bad request" } } }, { blocks: [reply.text("Second time lucky")] });
      await t.page(() => app.aiChat.send("this fails").then(() => true));
      await until(t, () => !!document.querySelector("#panel-ai .ai-error, #panel-ai [class*=error]"), 6000);
      await d.left(button("Try again"));
      await check("Try again", () => until(t, () => /Second time lucky/.test(document.querySelector("#panel-ai .ai-log").textContent), 6000));

      await t.page(() => { app.aiChat.newChat(); return true; });
      await t.sleep(400);
      await d.left('document.querySelector("#panel-ai .ai-hist")');
      await until(t, () => document.querySelectorAll("#panel-ai .ai-hist-del").length > 0, 4000);
      const chats = await t.page(() => document.querySelectorAll("#panel-ai .ai-hist-del").length);
      await d.left('document.querySelector("#panel-ai .ai-memory-btn")');
      await check("Memory", () => until(t, () => app.aiMemory.isOpen(), 3000));
      await t.page(() => { app.aiMemory.close(); return true; });
      await t.sleep(300);
      if (!(await t.page(() => document.querySelectorAll("#panel-ai .ai-hist-del").length))) await d.left('document.querySelector("#panel-ai .ai-hist")');
      await until(t, () => document.querySelectorAll("#panel-ai .ai-hist-del").length > 0, 4000);
      await d.left('document.querySelector("#panel-ai .ai-hist-del")');
      await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", 3000);
      await d.left('document.getElementById("custom-confirm-ok")');
      await check("Delete a chat", () => until(t, (n) => document.querySelectorAll("#panel-ai .ai-hist-del").length === n - 1, 4000, chats));

      console.log("    AI " + JSON.stringify(results));
      t.eq(Object.entries(results).filter(([, v]) => v !== "ok"), [], "every button works");
    },
  },
];
