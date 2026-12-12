import { reply } from "../fakeai.mjs";

async function fresh(t, dir) {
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
}

async function session(t, plan) {
  return t.page(async ({ key, plan }) => {
    if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
    app.ai.setModel("gemini", "gemini-test-flash");
    app.ai.setProvider("claude");
    await app.aiSpeak.remove().catch(() => {});
    await app.aiChat.handsFree(false);
    await app.aiVoice.keepOpen(false);
    const out = { opened: 0, placeholders: new Set() };
    navigator.mediaDevices.getUserMedia = async () => {
      out.opened++;
      const ctx = new AudioContext();
      await ctx.resume();
      const dest = ctx.createMediaStreamDestination();
      const tone = ctx.createOscillator();
      tone.frequency.value = 220;
      const toneGain = ctx.createGain();
      toneGain.gain.value = 0;
      tone.connect(toneGain).connect(dest);
      tone.start();
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      noise.loop = true;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = plan.noise || 0;
      noise.connect(noiseGain).connect(dest);
      noise.start();
      let at = ctx.currentTime + 0.05;
      for (const [ms, g] of plan.tone) {
        toneGain.gain.setValueAtTime(g, at);
        at += ms / 1000;
      }
      toneGain.gain.setValueAtTime(0, at);
      return dest.stream;
    };
    const watch = setInterval(() => { const p = document.querySelector("#panel-ai .ai-field textarea, #panel-ai .ai-field input")?.placeholder; if (p) out.placeholders.add(p); }, 60);
    const started = Date.now();
    try {
      document.querySelector("#panel-ai .ai-talk").click();
      await __t.until(() => app.aiVoice.recording(), 5000);
      out.answered = !!(await __t.until(() => /Selam!/.test(document.querySelector("#panel-ai .ai-log").textContent), plan.wait || 15000));
      out.seconds = Math.round((Date.now() - started) / 100) / 10;
      out.listensAgain = !!(await __t.until(() => app.aiVoice.recording(), 15000));
      out.bubbles = [...document.querySelectorAll("#panel-ai .ai-bubble")].map((b) => b.textContent);
      out.micKept = app.aiVoice.micOpen();
    } finally {
      clearInterval(watch);
      app.aiChat.handsFree(false);
      await __t.sleep(200);
    }
    out.micClosed = !app.aiVoice.micOpen() && !app.aiVoice.recording();
    out.placeholders = [...out.placeholders];
    return out;
  }, { key: t.ai.key, plan }, 60000);
}

const transcribe = (t) => t.ai.state.gemini.push((body) => ({ parts: [{ text: body.contents?.[0]?.parts?.some((p) => p.inlineData) ? "merhaba" : "NO AUDIO" }] }));

export default [
  {
    name: "hands-free hears speech over steady background noise and sends it when the speaker pauses, instead of recording until the time limit",
    async run(t) {
      await fresh(t, t.dir("voice-noise", {}));
      transcribe(t);
      t.ai.state.claude.push({ blocks: [reply.text("Selam!")] });
      const r = await session(t, { noise: 0.02, tone: [[700, 0], [1000, 0.3]] });
      t.eq(r.answered, true, JSON.stringify(r));
      t.ok(r.seconds < 8, String(r.seconds));
      t.eq(r.bubbles, ["merhaba"]);
      t.eq(r.listensAgain, true);
      t.eq(r.opened, 1);
      t.eq(r.micKept, true);
      t.eq(r.micClosed, true);
      t.ok(r.placeholders.includes("Hearing you…") && r.placeholders.includes("Listening… speak now"), JSON.stringify(r.placeholders));
    },
  },
  {
    name: "hands-free hears a quiet microphone",
    async run(t) {
      await fresh(t, t.dir("voice-quiet", {}));
      transcribe(t);
      t.ai.state.claude.push({ blocks: [reply.text("Selam!")] });
      const r = await session(t, { tone: [[600, 0], [1200, 0.012]] });
      t.eq(r.answered, true, JSON.stringify(r));
      t.eq(r.bubbles, ["merhaba"]);
    },
  },
  {
    name: "a short click is not sent as a message, hands-free keeps listening and sends the real speech after it",
    async run(t) {
      await fresh(t, t.dir("voice-click", {}));
      transcribe(t);
      t.ai.state.claude.push({ blocks: [reply.text("Selam!")] });
      const r = await session(t, { tone: [[500, 0], [120, 0.4], [2200, 0], [1000, 0.3]], wait: 20000 });
      t.eq(r.answered, true, JSON.stringify(r));
      t.eq(r.bubbles, ["merhaba"]);
      t.eq(t.ai.geminiRequests().filter((x) => JSON.stringify(x.body).includes("inlineData")).length, 1);
      t.eq(r.opened, 1);
    },
  },
];
