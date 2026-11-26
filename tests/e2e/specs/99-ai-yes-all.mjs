import { reply } from "../fakeai.mjs";

export default [
  {
    name: "ai › yes to all approves the rest of the answer, the next answer asks again",
    async run(t) {
      const dir = t.dir("yesall", { "a.txt": "x\n" });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "b.txt", content: "b\n" })] },
        { blocks: [reply.tool("write_file", { path: "c.txt", content: "c\n" })] },
        { blocks: [reply.tool("write_file", { path: "d.txt", content: "d\n" })] },
        { blocks: [reply.text("Done")] },
        { blocks: [reply.tool("write_file", { path: "e.txt", content: "e\n" })] },
        { blocks: [reply.text("Done again")] },
      );
      const r = await t.page(async () => {
        const out = {};
        const done = app.aiChat.send("make three files");
        await __t.until(() => document.querySelector("#panel-ai .ai-approve"), 15000);
        out.panel = document.querySelector("#panel-ai .ai-log")?.textContent?.slice(-400) || document.querySelector("#panel-ai")?.textContent?.slice(-400);
        out.btn = !!document.querySelector("#panel-ai .ai-approve .ai-yes-all");
        if (!out.btn) return out;
        out.asks = document.querySelectorAll("#panel-ai .ai-approve").length;
        document.querySelector("#panel-ai .ai-approve .ai-yes-all").click();
        await done;
        out.left = document.querySelectorAll("#panel-ai .ai-approve").length;
        const next = app.aiChat.send("one more");
        await __t.until(() => document.querySelector("#panel-ai .ai-approve"), 15000);
        out.askedAgain = !!document.querySelector("#panel-ai .ai-approve");
        app.aiChat.approveAll();
        await next;
        return out;
      });
      t.ok(r.btn, "yes to all button: " + r.panel);
      t.eq(r.asks, 1, "one approval at a time");
      t.eq(r.left, 0, "no approval left after yes to all");
      t.ok(r.askedAgain, "a new answer asks again");
      for (const f of ["b.txt", "c.txt", "d.txt", "e.txt"]) t.ok(t.exists(dir + "/" + f), f + " was written");
    },
  },
];
