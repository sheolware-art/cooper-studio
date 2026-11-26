import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

async function fresh(t, dir, mode = "ask") {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.aiChat.open();
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

export default [
  {
    name: "a background task runs while the chat goes on, waits for approval in Tasks and is saved to History",
    async run(t) {
      const dir = t.dir("bgtask", { "a.txt": "a\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "b.txt", content: "from the task\n" })] },
        { blocks: [reply.text("Hello from the chat.")] },
        { blocks: [reply.text("Created b.txt.")] },
      );
      const r = await t.page(async () => {
        const input = document.querySelector("#panel-ai .ai-textarea");
        input.focus();
        input.value = "make b.txt";
        input.dispatchEvent(new Event("input"));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
        await __t.until(() => app.aiTasks.list()[0]?.status === "waiting", 10000);
        const cleared = input.value;
        const btn = document.querySelector("#panel-ai .ai-tasks-btn");
        const badge = { shown: btn.style.display !== "none", text: btn.textContent.trim(), wait: btn.classList.contains("is-wait") };
        await app.aiChat.send("hello");
        const chat = [...document.querySelectorAll("#panel-ai .ai-text")].pop()?.textContent;
        btn.click();
        await __t.until(() => document.querySelector("#panel-ai .ai-task.is-waiting .ai-task-ask"), 5000);
        const asked = document.querySelector("#panel-ai .ai-task-ask-text").textContent;
        document.querySelector("#panel-ai .ai-task-ask .modal-btn.primary").click();
        await __t.until(() => app.aiTasks.list()[0]?.status === "done", 10000);
        await __t.sleep(200);
        const row = document.querySelector("#panel-ai .ai-task.is-done");
        const done = { state: row?.querySelector(".ai-task-state")?.textContent, result: row?.querySelector(".ai-task-result")?.textContent, meta: row?.querySelector(".ai-task-meta")?.textContent };
        const list = await __TAURI__.core.invoke("ai_chat_list", { root: app.explorer.root() });
        row.querySelector(".ai-task-open").click();
        await __t.until(() => !app.aiTasks.isOpen() && document.querySelector("#panel-ai .ai-changes"), 5000);
        return { cleared, badge, chat, asked, done, titles: list.map((c) => c.title), changes: document.querySelector("#panel-ai .ai-changes-title")?.textContent };
      }, null, 40000);
      t.eq(r.cleared, "");
      t.eq(r.badge, { shown: true, text: "Tasks · 1", wait: true });
      t.eq(r.chat, "Hello from the chat.");
      t.ok(/^Wants to: Create b\.txt/.test(r.asked), r.asked);
      t.eq(r.done.state, "Done");
      t.eq(r.done.result, "Created b.txt.");
      t.ok(/1 file changed/.test(r.done.meta), r.done.meta);
      t.ok(r.titles.includes("Task: make b.txt"), JSON.stringify(r.titles));
      t.eq(r.changes, "Changed 1 file");
      t.eq(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "from the task\n");
      const first = t.ai.claudeRequests()[0].body;
      t.ok(/This is a background task/.test(first.system[0].text), "background note");
    },
  },
  {
    name: "Scan project reads the project in the background and later chats get the overview",
    async run(t) {
      const files = {};
      for (let i = 0; i < 30; i++) files["src/mod" + i + ".js"] = "export const v" + i + " = " + i + ";\n";
      files["README.md"] = "# Demo\n";
      const dir = t.dir("scan", files);
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.tool("read_file", { path: "README.md" })] },
        { blocks: [reply.tool("save_project_summary", { summary: "# Demo\n\nA demo project. Code lives in src/, one module per file." })] },
        { blocks: [reply.text("Saved the overview.")] },
        { blocks: [reply.text("ok")] },
      );
      const r = await t.page(async (dir) => {
        await app.aiMemory.set("summary", "", dir);
        app.aiChat.newChat(true);
        await __t.until(() => (app.explorer.index() || []).length >= 25, 5000);
        app.aiChat.newChat(true);
        await __t.until(() => [...document.querySelectorAll("#panel-ai .ai-empty-rules .gh-link")].some((b) => /Scan this project once/.test(b.textContent)), 5000);
        [...document.querySelectorAll("#panel-ai .ai-empty-rules .gh-link")].find((b) => /Scan this project once/.test(b.textContent)).click();
        await __t.until(() => app.aiTasks.list()[0]?.kind === "scan" && app.aiTasks.list()[0].status === "done", 15000);
        const mem = await app.aiMemory.get(dir);
        await app.aiChat.send("where is the code?");
        await app.aiMemory.show();
        const area = document.querySelector('#panel-ai .ai-memory-text[data-scope="summary"]')?.value;
        const btn = document.querySelector("#panel-ai .ai-memory-scan")?.textContent;
        app.aiMemory.close();
        await app.aiMemory.set("summary", "", dir);
        return { summary: mem.summary, area, btn };
      }, dir, 40000);
      t.ok(/^_Scanned \d{4}-\d\d-\d\d · \d+ files_\n\n# Demo\n\nA demo project/.test(r.summary), r.summary);
      t.eq(r.area, r.summary);
      t.eq(r.btn, "Scan again");
      const reqs = t.ai.claudeRequests();
      const names = reqs[0].body.tools.map((x) => x.name);
      t.ok(names.includes("read_file") && names.includes("find_code") && names.includes("save_project_summary") && !names.includes("write_file") && !names.includes("run_command"), names.join(","));
      t.ok(/Project overview \(written by an earlier scan[\s\S]*A demo project/.test(reqs[3].body.system[0].text), reqs[3].body.system[0].text.slice(-400));
    },
  },
];
