export default [
  {
    name: "ai › models › the Claude list comes from Anthropic, a new model gets an estimated cost, and a retired model is replaced with a warning",
    async run(t) {
      t.ai.reset();
      t.ai.state.claudeModels = ["claude-opus-6-0", "claude-sonnet-5-5", "claude-opus-5-5"];
      try {
        const r = await t.page(async (key) => {
          if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
          app.ai.setProvider("claude");
          app.ai.setModel("claude", "claude-haiku-5-5");
          app.ai.forgetModels("claude");
          const info = await app.ai.checkModel("claude", true);
          const list = await app.ai.models("claude");
          const fresh = app.ai.claudeModels().find((m) => m.id === "claude-opus-6-0");
          const again = await app.ai.checkModel("claude", true);
          return {
            info, ids: list.map((m) => m.id), model: app.ai.settings().model, note: fresh?.note, fallback: fresh?.fallback,
            estimate: app.ai.priceIsEstimate("claude-opus-6-0"), cost: app.ai.cost("claude-opus-6-0", { input_tokens: 1e6, output_tokens: 0 }),
            again, toasts: __t.toasts(),
          };
        }, t.ai.key, 30000);
        t.eq(r.ids, ["claude-opus-6-0", "claude-sonnet-5-5", "claude-opus-5-5"]);
        t.eq(r.info, { provider: "claude", gone: "claude-haiku-5-5", to: "claude-opus-5-5" });
        t.eq(r.model, "claude-opus-5-5");
        t.ok(/estimated/.test(r.note), r.note);
        t.eq(r.fallback, false);
        t.ok(r.estimate, "estimated price");
        t.eq(r.cost, 4);
        t.eq(r.again, null, "nothing to replace the second time");
        t.ok(r.toasts.some((x) => /no longer offers claude-haiku-5-5/.test(x)), JSON.stringify(r.toasts));
      } finally {
        t.ai.state.claudeModels = null;
        await t.page(async () => { app.ai.forgetModels("claude"); await app.ai.models("claude"); app.ai.setModel("claude", "claude-opus-5-5"); return true; });
      }
    },
  },
  {
    name: "ai › models › a retired DeepSeek-style model moves to the closest one in the live list",
    async run(t) {
      t.ai.reset();
      const keep = t.ai.state.openaiModels;
      t.ai.state.openaiModels = [{ id: "deepseek-chat" }, { id: "deepseek-v5-pro" }, { id: "deepseek-v5-flash" }];
      try {
        const r = await t.page(async (key) => {
          await app.ai.setKey("deepseek", key);
          app.ai.setModel("deepseek", "deepseek-v4-pro");
          app.ai.forgetModels("deepseek");
          const info = await app.ai.checkModel("deepseek", true);
          return { info, model: app.ai.settings().provider === "deepseek" ? app.ai.settings().model : app.ai.modelOf?.("deepseek") };
        }, t.ai.key, 30000);
        t.eq(r.info, { provider: "deepseek", gone: "deepseek-v4-pro", to: "deepseek-v5-pro" });
      } finally {
        t.ai.state.openaiModels = keep;
      }
    },
  },
];
