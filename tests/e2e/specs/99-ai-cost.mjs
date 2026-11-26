import { reply } from "../fakeai.mjs";

async function fresh(t, dir) {
  await t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.ai.setModel("claude", "claude-opus-5-5");
    app.updateConfig("aiAutoModel", false);
    app.updateConfig("aiTurnBudget", 0);
    app.aiChat.setMode("full");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", false);
    await app.ai.claudeModels();
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

export default [
  {
    name: "Auto model gives a simple question to Haiku, ordinary work to Sonnet and hard work (also in Turkish) to your chosen model, says why under each answer, shows Auto on the model pill, and the chip under the box shows the chat's and today's cost",
    async run(t) {
      const dir = t.dir("cost-auto", { "a.js": "export const a = 1;\n" });
      await fresh(t, dir);
      const r = await t.page(async () => {
        const out = {};
        try {
          app.updateConfig("aiAutoModel", true);
          document.dispatchEvent(new CustomEvent("cooper:ai-config"));
          app.aiChat.open();
          out.pill = document.querySelector("#panel-ai .ai-model .ai-pill-text")?.textContent;
          for (const text of ["what does this function return?", "add a button that saves the form", "refactor the whole project to use async/await", "neden bu hata oluyor?"]) await app.aiChat.send(text);
          out.why = [...document.querySelectorAll("#panel-ai .ai-usage")].map((x) => x.querySelector(".ai-auto")?.textContent || "");
          out.chip = document.querySelector("#panel-ai .ai-costmeter")?.textContent || "";
          const P = app.aiCost.pick;
          out.unit = [P("fix it", { plan: true })?.model, P("look at these", { attachments: 3 })?.model, P("list the files")?.model];
          app.updateConfig("aiAutoModel", false);
          document.dispatchEvent(new CustomEvent("cooper:ai-config"));
          out.offPick = app.aiCost.pick("what is this?");
          out.pillOff = document.querySelector("#panel-ai .ai-model .ai-pill-text")?.textContent;
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.pill, "Claude · Auto");
      t.eq(t.ai.claudeRequests().map((x) => x.body.model), ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-5-5"]);
      t.eq(r.why, [" · auto: a simple question", " · auto: ordinary work", " · auto: a hard task", " · auto: a hard task"]);
      t.ok(/^~.+ · today ~/.test(r.chip), r.chip);
      t.eq(r.unit, ["claude-opus-5-5", "claude-opus-5-5", "claude-haiku-5-5"]);
      t.eq(r.offPick, null);
      t.eq(r.pillOff, "Claude · Opus 5.5");
    },
  },
  {
    name: "a budget per answer stops the assistant when one answer passes it and asks: Continue goes on, Stop here ends the answer",
    async run(t) {
      const dir = t.dir("cost-budget", { "a.js": "export const a = 1;\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("read_file", { path: "a.js" })] },
        { blocks: [reply.tool("read_file", { path: "a.js" })] },
        { blocks: [reply.tool("read_file", { path: "a.js" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          app.updateConfig("aiTurnBudget", 0.0001);
          app.aiChat.open();
          const sending = app.aiChat.send("read the file a few times");
          out.first = !!(await __t.until(() => document.querySelector("#panel-ai .ai-budget:not(.is-done)"), 10000));
          out.text = document.querySelector("#panel-ai .ai-budget-text")?.textContent;
          [...document.querySelectorAll("#panel-ai .ai-budget:not(.is-done) button")].find((b) => b.textContent === "Continue").click();
          out.second = !!(await __t.until(() => document.querySelectorAll("#panel-ai .ai-budget").length === 2 && document.querySelector("#panel-ai .ai-budget:not(.is-done)"), 10000));
          [...document.querySelectorAll("#panel-ai .ai-budget:not(.is-done) button")].find((b) => b.textContent === "Stop here").click();
          await sending;
          out.notes = [...document.querySelectorAll("#panel-ai .ai-note")].map((n) => n.textContent);
          app.updateConfig("aiTurnBudget", 0);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 40000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.first, true);
      t.ok(/^This answer has cost about .+ so far, over your budget of .+ per answer\. Go on\?$/.test(r.text), r.text);
      t.eq(r.second, true);
      t.ok(r.notes.some((n) => /Stopped at your budget per answer/.test(n)), JSON.stringify(r.notes));
      t.eq(t.ai.claudeRequests().length, 2, "it did not ask the model again after Stop here");
    },
  },
];
