import { reply } from "../fakeai.mjs";

export default [
  {
    name: "when the AI service never answers, the chat stops waiting after the time limit, says so plainly without retrying, writes the reason to the log, and the next message works",
    async run(t) {
      const dir = t.dir("ai-timeout", { "a.txt": "x\n" });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        app.ai.firstAnswerMs = 3000;
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push({ wait: 60000, blocks: [reply.text("too late")] }, { blocks: [reply.text("Here now.")] });
      const started = Date.now();
      const r = await t.page(async () => {
        await app.aiChat.send("hello");
        const err = [...document.querySelectorAll("#panel-ai .ai-error, #panel-ai [class*=error]")].map((x) => x.textContent).join(" | ");
        return { err, busy: app.aiChat.state().busy };
      }, null, 40000);
      const took = (Date.now() - started) / 1000;
      t.ok(/No answer from Claude within 3 seconds/.test(r.err), "a clear message: " + r.err);
      t.ok(took < 15, "it gave up after the limit, without three retries: " + took.toFixed(1) + " s");
      t.eq(r.busy, false, "the chat is free again");
      const log = await t.page(() => window.__TAURI__.core.invoke("app_log_tail", { lines: 40 }).catch((e) => String(e)), null, 10000);
      const text = typeof log === "string" ? log : JSON.stringify(log);
      t.ok(/\[ai\] claude \/v1\/messages · status 0 · .* first data never/.test(text), "the log says what happened: " + text.slice(-400));
      const again = await t.page(async () => { await app.aiChat.send("again"); return [...document.querySelectorAll("#panel-ai .ai-assistant")].map((x) => x.textContent).join(" | "); }, null, 30000);
      t.ok(/Here now\./.test(again), "the next message works: " + again);
      await t.page(() => { app.ai.firstAnswerMs = 0; return true; });
    },
  },
];
