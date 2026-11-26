export default [
  {
    name: "voice › with DeepSeek as the chat model, Gemini turns speech into text and DeepSeek gets the words",
    async run(t) {
      const dir = t.dir("vds", {});
      t.ai.reset();
      t.ai.state.gemini.push((body) => {
        const audio = body.contents?.[0]?.parts?.find((p) => p.inlineData);
        return { parts: [{ text: audio ? "merhaba deepseek" : "NO AUDIO" }] };
      });
      t.ai.state.openai.push({ content: "Selam!" });
      const r = await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.ai.setKey("deepseek", key);
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        app.ai.setModel("deepseek", "deepseek-v4-pro");
        app.ai.setProvider("deepseek");
        app.aiChat.setMode("chat");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        app.updateConfig("aiVoiceSend", true);
        app.updateConfig("aiVoiceEngine", "auto");
        await __t.sleep(300);
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          await ctx.resume();
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          g.gain.value = 0.3;
          osc.connect(g);
          const dest = ctx.createMediaStreamDestination();
          g.connect(dest);
          osc.start();
          return dest.stream;
        };
        const mic = document.querySelector("#panel-ai .ai-mic");
        mic.click();
        await __t.until(() => mic.classList.contains("is-rec"), 4000);
        await __t.sleep(1200);
        mic.click();
        await __t.until(() => !app.aiChat.state().busy && app.aiChat.state().messages >= 2, 20000);
        return { toasts: __t.toasts(), log: document.querySelector("#panel-ai .ai-log")?.textContent?.slice(-300), state: app.aiChat.state() };
      }, { dir, key: t.ai.key }, 40000);
      const req = t.ai.openaiRequests().pop();
      t.ok(req, "DeepSeek got a request: " + JSON.stringify(r));
      const last = JSON.stringify(req.body.messages.at(-1));
      t.ok(/merhaba deepseek/.test(last), "DeepSeek got the words: " + last.slice(0, 400) + " · " + JSON.stringify(r));
      t.ok(!/input_audio|inlineData|"audio"/.test(last), "no raw audio went to DeepSeek: " + last.slice(0, 300));
    },
  },
];
