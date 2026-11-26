export default [
  {
    name: "each provider gets its own thinking setting: OpenAI and Grok go to xhigh on Deep, Mistral turns thinking off with none on Fast, OpenRouter uses its reasoning object, and a model that refuses xhigh is asked again with high",
    async run(t) {
      const dir = t.dir("think-prov", { "a.js": "1\n" });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        for (const p of ["openai", "xai", "mistral", "openrouter", "groq"]) { await app.ai.setKey(p, key); app.ai.setModel(p, "test-model"); }
        app.aiChat.setMode("chat");
        app.aiConnect.close();
        app.aiChat.open();
        return true;
      }, { dir, key: t.ai.key });
      const ask = async (provider, thinking, steps) => {
        t.ai.reset();
        for (const s of steps || [{ content: "ok" }]) t.ai.state.openai.push(s);
        await t.page(async ({ provider, thinking }) => { app.ai.setProvider(provider); app.updateConfig("aiThinking", thinking); app.aiChat.newChat(true); await app.aiChat.send("hi"); return true; }, { provider, thinking }, 30000);
        return t.ai.state.requests.filter((r) => /chat\/completions$/.test(r.path)).map((r) => r.body.reasoning_effort ?? (r.body.reasoning ? "reasoning:" + r.body.reasoning.effort : null));
      };
      t.eq(await ask("openai", "deep"), ["xhigh"], "OpenAI Deep asks for xhigh");
      t.eq(await ask("openai", "fast"), ["low"], "OpenAI Fast asks for low");
      t.eq(await ask("xai", "deep"), ["xhigh"], "Grok Deep asks for xhigh");
      t.eq(await ask("mistral", "fast"), ["none"], "Mistral Fast turns thinking off");
      t.eq(await ask("mistral", "deep"), ["high"], "Mistral Deep asks for high");
      t.eq(await ask("openrouter", "deep"), ["reasoning:high"], "OpenRouter uses its reasoning object");
      t.eq(await ask("groq", "balanced"), [null], "Balanced leaves every provider's default");
      await t.page(() => { app.ai.setModel("openai", "older-model"); return true; });
      const refused = await ask("openai", "deep", [{ status: 400, body: { error: { message: "Unsupported value: 'reasoning_effort' does not support 'xhigh' with this model." } } }, { content: "ok" }]);
      t.eq(refused, ["xhigh", "high"], "a model that refuses xhigh is asked again with high, not without thinking");
      t.eq(await ask("openai", "deep"), ["high"], "and it remembers that for this model");
      await t.page(() => { app.updateConfig("aiThinking", "balanced"); app.ai.setProvider("claude"); app.aiChat.setMode("ask"); return true; });
    },
  },
];
