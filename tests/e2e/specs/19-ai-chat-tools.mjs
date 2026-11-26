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
    name: "an overloaded Claude is retried with a countdown, and a bad request is not",
    async run(t) {
      const dir = t.dir("retry", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }, { blocks: [reply.text("Back again")] });
      const r = await t.page(async () => {
        const done = app.aiChat.send("hello");
        await __t.until(() => /trying again in/.test(document.querySelector("#panel-ai .ai-wait.is-retry")?.textContent || ""), 6000);
        const shown = document.querySelector("#panel-ai .ai-wait.is-retry").textContent;
        await done;
        return { shown, last: [...document.querySelectorAll("#panel-ai .ai-text")].pop()?.textContent, error: !!document.querySelector("#panel-ai .ai-error") };
      }, null, 30000);
      t.ok(/busy · trying again in \ds \(1\/3\)/.test(r.shown), r.shown);
      t.eq(r.last, "Back again");
      t.eq(r.error, false);
      t.eq(t.ai.claudeRequests().length, 2);
      t.ai.reset();
      t.ai.state.claude.push({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "bad" } } });
      const r2 = await t.page(async () => {
        await app.aiChat.send("again");
        return !!document.querySelector("#panel-ai .ai-error");
      }, null, 20000);
      t.eq(r2, true);
      t.eq(t.ai.claudeRequests().length, 1);
    },
  },
  {
    name: "a compacted chat sends a summary instead of the old messages and says so",
    async run(t) {
      const dir = t.dir("compact", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("First answer")] }, { blocks: [reply.text("SUMMARY-XYZ: user greeted")] }, { blocks: [reply.text("Second answer")] });
      const r = await t.page(async () => {
        await app.aiChat.send("first question");
        const ok = await app.aiChat.compact();
        await app.aiChat.send("second question");
        return { ok, note: document.querySelector("#panel-ai .ai-compacted")?.textContent, ctx: app.aiChat.context(), bubbles: document.querySelectorAll("#panel-ai .ai-bubble").length };
      }, null, 30000);
      t.eq(r.ok, true);
      t.ok(/summarized/.test(r.note || ""), String(r.note));
      t.eq(r.ctx.compacted, true);
      t.eq(r.bubbles, 2);
      const reqs = t.ai.claudeRequests();
      t.eq(reqs.length, 3);
      t.ok(/first question/.test(JSON.stringify(reqs[1].body.messages)) && /Summarize this conversation/.test(JSON.stringify(reqs[1].body.messages)), "summary request");
      const msgs = reqs[2].body.messages;
      t.eq(msgs.length, 3);
      t.ok(/<conversation_summary>\nSUMMARY-XYZ/.test(msgs[0].content), JSON.stringify(msgs[0]));
      t.ok(!/first question/.test(JSON.stringify(msgs)), "old message left out");
    },
  },
  {
    name: "answers can be copied and answered again, and a message can be edited",
    async run(t) {
      const dir = t.dir("actions", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("Answer one")] }, { blocks: [reply.text("Answer two")] });
      const r = await t.page(async () => {
        await app.aiChat.send("tell me");
        const row = document.querySelector("#panel-ai .ai-actions");
        const buttons = [...row.querySelectorAll(".ai-act")].map((b) => b.title);
        let copied = "";
        const write = navigator.clipboard.writeText;
        navigator.clipboard.writeText = async (x) => { copied = x; };
        try { row.querySelector(".ai-act").click(); await __t.sleep(100); } finally { navigator.clipboard.writeText = write; }
        row.querySelector(".ai-act-regen").click();
        await __t.until(() => /Answer two/.test(document.querySelector("#panel-ai .ai-log").textContent), 8000);
        await __t.until(() => !app.aiChat.state().busy, 8000);
        const texts = [...document.querySelectorAll("#panel-ai .ai-text")].map((x) => x.textContent);
        const count = app.aiChat.state().messages;
        document.querySelector("#panel-ai .ai-edit-msg").click();
        await __t.sleep(200);
        return { buttons, copied, texts, count, input: document.querySelector("#panel-ai .ai-textarea").value, after: app.aiChat.state().messages, bubbles: document.querySelectorAll("#panel-ai .ai-bubble").length };
      }, null, 30000);
      t.eq(r.buttons, ["Copy the answer", "Read aloud", "Second opinion from another model", "Answer again"]);
      t.eq(r.copied, "Answer one");
      t.eq(r.texts, ["Answer two"]);
      t.eq(r.count, 2);
      t.eq(r.input, "tell me");
      t.eq(r.after, 0);
      t.eq(r.bubbles, 0);
      t.eq(t.ai.claudeRequests()[1].body.messages.length, 1);
    },
  },
  {
    name: "Always allow remembers a command for the project, and Forget all clears it",
    async run(t) {
      const dir = t.dir("allow", {});
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "echo allowed-once" })] }, { blocks: [reply.text("ran")] },
        { blocks: [reply.tool("run_command", { command: "echo allowed-once" })] }, { blocks: [reply.text("ran again")] },
      );
      const r = await t.page(async () => {
        app.aiChat.forgetAllowed();
        const first = app.aiChat.send("run it");
        await __t.until(() => app.aiChat.state().pending === 1, 15000);
        document.querySelector("#panel-ai .ai-always").click();
        await first;
        let asked = false;
        const second = app.aiChat.send("run it again");
        const watch = setInterval(() => { if (app.aiChat.state().pending) asked = true; }, 20);
        await second;
        clearInterval(watch);
        const allowed = app.aiChat.allowed();
        app.aiChat.forgetAllowed();
        return { asked, allowed, after: app.aiChat.allowed(), outs: [...document.querySelectorAll("#panel-ai .ai-out")].map((x) => x.textContent.trim()) };
      }, null, 40000);
      t.eq(r.asked, false);
      t.eq(r.allowed, ["echo allowed-once"]);
      t.eq(r.after, []);
      t.eq(r.outs, ["allowed-once", "allowed-once"]);
    },
  },
  {
    name: "Chat only mode sends no tools and its own system prompt",
    async run(t) {
      const dir = t.dir("chatonly", {});
      await fresh(t, dir, "chat");
      t.ai.state.claude.push({ blocks: [reply.text("Just chatting")] });
      const r = await t.page(async () => {
        const empty = document.querySelector("#panel-ai .ai-empty-text")?.textContent;
        const head = document.querySelector("#panel-ai .ai-mode .ai-pill-text")?.textContent;
        await app.aiChat.send("hi");
        app.aiChat.setMode("ask");
        return { empty, head };
      }, null, 20000);
      t.ok(/^Chat only/.test(r.empty || ""), String(r.empty));
      t.eq(r.head, "Chat");
      const body = t.ai.claudeRequests()[0].body;
      t.eq(body.tools, undefined);
      t.ok(/Chat only mode/.test(body.system[0].text), body.system[0].text.slice(0, 120));
    },
  },
  {
    name: "Replace file puts a code block into the open file and Ctrl+Z brings it back",
    async run(t) {
      const dir = t.dir("replace", { "m.js": "const a = 1;\n" });
      await fresh(t, dir, "chat");
      t.ai.state.claude.push({ blocks: [reply.text("Here:\n\n```js\nconst a = 2;\nconst b = 3;\n```")] });
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/m.js");
        await app.aiChat.send("change it");
        const btn = [...document.querySelectorAll("#panel-ai .ai-code-btn")].find((b) => b.textContent === "Replace file");
        const confirm = ui.confirm;
        let asked = "";
        ui.confirm = async (m) => { asked = m; return true; };
        try { btn.click(); await __t.sleep(300); } finally { ui.confirm = confirm; }
        const now = editor.getValue();
        editor.focus();
        editor.trigger("t", "undo", null);
        const undone = editor.getValue();
        app.aiChat.setMode("ask");
        return { asked, now, undone };
      }, dir, 20000);
      t.ok(/Replace everything in m\.js .*\+2 −1/.test(r.asked), r.asked);
      t.eq(r.now, "const a = 2;\nconst b = 3;\n");
      t.eq(r.undone, "const a = 1;\n");
    },
  },
];
