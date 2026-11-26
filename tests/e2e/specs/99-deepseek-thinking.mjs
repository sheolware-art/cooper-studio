import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "DeepSeek shows Fast, Balanced and Deep thinking in the model menu, and each choice sends DeepSeek's own setting: thinking off, its default, or max",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("ds-think", { "a.js": "1\n" });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await app.ai.setKey("deepseek", key);
        app.ai.setModel("deepseek", "deepseek-v4-pro");
        app.ai.setProvider("deepseek");
        app.updateConfig("aiThinking", "balanced");
        app.aiChat.setMode("chat");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        return true;
      }, { dir, key: t.ai.key });
      const sent = async (label) => {
        t.ai.reset();
        t.ai.state.openai.push({ reasoning: "thinking a bit", content: "ok" });
        await t.page(async () => { app.aiChat.newChat(true); await app.aiChat.send("hi"); return true; }, null, 30000);
        const req = t.ai.state.requests.filter((r) => /chat\/completions$/.test(r.path)).pop();
        return { effort: req?.body?.reasoning_effort ?? null, thinking: req?.body?.thinking ?? null, label };
      };
      t.eq(await sent("balanced"), { effort: null, thinking: null, label: "balanced" }, "Balanced leaves DeepSeek's default");

      const pick = async (name) => {
        await d.left('document.querySelector("#panel-ai .ai-model")');
        t.ok(await t.page(async () => { for (let i = 0; i < 30; i++) { if (document.querySelector(".ai-pop")) return true; await __t.sleep(100); } return false; }), "the model menu opens");
        const items = await t.page(() => [...document.querySelectorAll(".ai-pop .ai-pop-label")].map((x) => x.textContent));
        t.ok(["Fast", "Balanced", "Deep"].every((x) => items.includes(x)), "the menu offers thinking for DeepSeek: " + JSON.stringify(items));
        await d.left('[...document.querySelectorAll(".ai-pop .ai-pop-item")].find((x) => x.querySelector(".ai-pop-label").textContent === "' + name + '")');
        await t.sleep(200);
      };
      await pick("Deep");
      t.eq(await sent("deep"), { effort: "max", thinking: null, label: "deep" }, "Deep asks DeepSeek for max effort");
      await pick("Fast");
      t.eq(await sent("fast"), { effort: null, thinking: { type: "disabled" }, label: "fast" }, "Fast turns DeepSeek's thinking off");
      const shown = await t.page(() => document.querySelector("#panel-ai .ai-think-text")?.textContent || "");
      t.ok(shown.includes("thinking a bit"), "DeepSeek's thoughts show in the chat: " + shown);
      await t.page(() => { app.updateConfig("aiThinking", "balanced"); app.aiChat.setMode("ask"); return true; });
    },
  },
];
