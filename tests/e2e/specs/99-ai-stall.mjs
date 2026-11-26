import { reply } from "../fakeai.mjs";

export default [
  {
    name: "ai › an answer that stops arriving halfway ends with a clear message after the stall limit and the next message works",
    async run(t) {
      const dir = t.dir("ai-stall", { "a.txt": "x\n" });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        app.ai.stallMs = 3000;
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push({ delay: 60000, blocks: [reply.text("Starting the answer and then the line goes quiet")] }, { blocks: [reply.text("Here now.")] });
      const started = Date.now();
      try {
        const r = await t.page(async () => {
          await app.aiChat.send("hello");
          const err = [...document.querySelectorAll("#panel-ai .ai-error, #panel-ai [class*=error]")].map((x) => x.textContent).join(" | ");
          return { err, busy: app.aiChat.state().busy };
        }, null, 40000);
        const took = (Date.now() - started) / 1000;
        t.ok(/stopped sending in the middle of the answer/.test(r.err), "a clear message: " + r.err);
        t.ok(took < 20, "it gave up after the stall limit: " + took.toFixed(1) + " s");
        t.eq(r.busy, false);
        const again = await t.page(async () => { await app.aiChat.send("again"); return [...document.querySelectorAll("#panel-ai .ai-assistant")].map((x) => x.textContent).join(" | "); }, null, 30000);
        t.ok(/Here now\./.test(again), "the next message works: " + again);
      } finally {
        await t.page(() => { app.ai.stallMs = 0; return true; });
      }
    },
  },
];
