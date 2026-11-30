import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { driver } from "../realmouse.mjs";
import { until, fresh, say, answer, lastAnswer } from "./99-ai-deepseek-1.mjs";

const need = (t) => { if (!process.env.COOPER_REAL_DOWNLOADS) t.skip("needs COOPER_REAL_DOWNLOADS: it downloads Whisper, Piper and Ollama for real"); };
const card = (title) => '[...document.querySelectorAll("#panel-ai .ai-sheet .ai-card")].find((c) => (c.querySelector(".ai-card-title, .ai-card-name, h3, strong")?.textContent || c.textContent).trim().startsWith(' + JSON.stringify(title) + "))";
const cardButton = (title, label) => card(title) + '?.querySelectorAll("button") && [...' + card(title) + '.querySelectorAll("button")].find((b) => b.offsetParent && b.textContent.trim() === ' + JSON.stringify(label) + ")";

function keep(t, name) {
  const seed = process.env.COOPER_E2E_SEED_DATA;
  if (!seed) return;
  const from = path.join(t.app.profile.data, "com.cooper.studio", name);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(seed, "com.cooper.studio", name), { recursive: true });
}

async function openConnections(t, d) {
  await t.page(() => { for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click(); return true; });
  await d.left('document.querySelector("#panel-ai .ai-plug")');
  await until(t, () => !!document.querySelector("#panel-ai .ai-sheet .ai-card"), 8000);
  await t.sleep(500);
}

async function confirmIfAsked(t, d) {
  if (await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", 4000)) {
    const text = await t.page(() => document.getElementById("custom-confirm-message").textContent);
    await d.left('document.getElementById("custom-confirm-ok")');
    return text;
  }
  return "";
}

export default [
  {
    name: "Whisper and Piper for real: both install from AI connections with a real mouse, and Piper's spoken sentence comes back as the same words through Whisper",
    timeout: 1800,
    async run(t) {
      need(t);
      const d = driver(t);
      await fresh(t, "local-voice", {}, "chat");
      await openConnections(t, d);
      if (!(await t.page(async () => (await app.aiVoice.whisper.status()).installed))) {
        await t.page((sel) => { new Function("return " + sel)()?.scrollIntoView({ block: "center" }); return true; }, card("Whisper"));
        await d.left(cardButton("Whisper", "Install"));
        const asked = await confirmIfAsked(t, d);
        t.ok(/Whisper/.test(asked), "Install asks first and names what it downloads: " + asked.slice(0, 160));
      }
      t.ok(await until(t, async () => { const s = await app.aiVoice.whisper.status(); return s.installed && (s.models || []).some((m) => m.installed); }, 900000), "Whisper is installed with a speech model: " + JSON.stringify(await t.page(async () => await app.aiVoice.whisper.status())).slice(0, 200));
      await openConnections(t, d);
      if (!(await t.page(async () => { const s = await app.aiSpeak.status(); return s.installed && (s.voices || []).some((v) => v.installed); }))) {
        await t.page((sel) => { new Function("return " + sel)()?.scrollIntoView({ block: "center" }); return true; }, card("Piper"));
        await d.left(cardButton("Piper", "Install"));
        const asked = await confirmIfAsked(t, d);
        t.ok(/Piper/.test(asked), "Install asks first and names what it downloads: " + asked.slice(0, 160));
      }
      t.ok(await until(t, async () => { const s = await app.aiSpeak.status(); return s.installed && (s.voices || []).some((v) => v.installed); }, 900000), "Piper is installed with a voice: " + JSON.stringify(await t.page(async () => await app.aiSpeak.status())).slice(0, 200));
      const round = await t.page(async () => {
        const tts = await app.aiSpeak.status();
        const stt = await app.aiVoice.whisper.status();
        const voice = (tts.voices || []).find((v) => v.installed);
        const lang = String(voice?.lang || voice?.id || "en").slice(0, 2).toLowerCase();
        const sentence = lang === "tr" ? "Günaydın tavuklar. Dükkan sabah yedide açılıyor." : "Good morning, hens. The shop opens at seven.";
        const wav = await window.__TAURI__.core.invoke("tts_speak", { text: sentence, engine: "piper", voice: voice?.id || voice, lang, rate: 1 });
        const model = (stt.models || []).find((m) => m.installed);
        const raw = app.aiKit.bytes(wav);
        const ac = new (window.AudioContext || window.webkitAudioContext)();
        const decoded = await ac.decodeAudioData(raw.buffer.slice(0));
        const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
        const src = off.createBufferSource();
        src.buffer = decoded;
        src.connect(off.destination);
        src.start();
        const done = await off.startRendering();
        const f = done.getChannelData(0);
        const pcm = new Int16Array(f.length);
        for (let i = 0; i < f.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(f[i] * 32767)));
        const at16 = app.aiKit.base64(new Uint8Array(app.aiKit.wav(pcm, 16000)));
        const text = await window.__TAURI__.core.invoke("whisper_transcribe", { audio: at16, lang, model: model?.name || model });
        return { bytes: wav.length, rate: decoded.sampleRate, text, lang, voice: voice?.id };
      });
      keep(t, "whisper");
      keep(t, "piper");
      t.ok(round.bytes > 1000, "Piper speaks the sentence into sound");
      const heard = round.lang === "tr" ? /günaydın/i.test(round.text) && /tavuk/i.test(round.text) && /(yedi|7)/i.test(round.text) : /good morning/i.test(round.text) && /seven|7/i.test(round.text);
      t.ok(heard, "and Whisper hears the same words (" + round.voice + "): " + round.text);
      await d.key("Escape");
      await say(t, d, "Say exactly: the eggs are ready.");
      await answer(t, d);
      await d.left('[...document.querySelectorAll("#panel-ai .ai-act-speak")].filter((b) => b.offsetParent).pop()');
      const spoke = await until(t, () => app.aiSpeak.speaking() || [...document.querySelectorAll(".toast")].some((n) => /audio|sound|play/i.test(n.textContent)), 15000);
      console.log("LOCAL speak", spoke, await t.page(() => [...document.querySelectorAll(".toast")].map((n) => n.textContent).join(" | ")));
      t.ok(spoke, "the speaker button reads the answer with Piper (or says the computer has no sound output)");
      await t.page(() => { app.aiSpeak.stop(); return true; });
    },
  },
  {
    name: "Ollama for real: it installs from AI connections, downloads qwen3:4b, answers as the local model, and steps in when the AI service cannot be reached",
    timeout: 3600,
    async run(t) {
      need(t);
      const d = driver(t);
      await fresh(t, "local-ollama", {}, "chat");
      await openConnections(t, d);
      if (!(await t.page(async () => { const s = await app.ai.ollama.status(); return !!(s.local || s.system); }))) {
        await t.page((sel) => { new Function("return " + sel)()?.scrollIntoView({ block: "center" }); return true; }, card("Ollama"));
        await d.left(cardButton("Ollama", "Install"));
        const asked = await confirmIfAsked(t, d);
        console.log("LOCAL ollama ask", asked.slice(0, 200));
      }
      t.ok(await until(t, async () => { const s = await app.ai.ollama.status(); return !!(s.local || s.system); }, 1800000), "Ollama is installed: " + JSON.stringify(await t.page(async () => await app.ai.ollama.status())).slice(0, 200));
      const have = async () => t.page(async () => { const names = (await app.ai.ollamaModels().catch(() => [])).map((m) => m.name); return names.some((n) => /^qwen3:4b/.test(n)); });
      if (!(await have())) {
        await openConnections(t, d);
        await t.page((sel) => { new Function("return " + sel)()?.scrollIntoView({ block: "center" }); return true; }, card("Ollama"));
        await d.left(card("Ollama") + '.querySelector(".ai-ollama-input")');
        await d.key("ctrl+a");
        await d.type("qwen3:4b");
        await d.left(cardButton("Ollama", "Download"));
        await confirmIfAsked(t, d);
      }
      const end = Date.now() + 2400000;
      while (Date.now() < end && !(await have())) await t.sleep(5000);
      t.ok(await have(), "qwen3:4b is downloaded");
      keep(t, "ollama");
      await t.page(async () => { app.updateConfig("aiThinking", "fast"); app.ai.setModel("ollama", "qwen3:4b"); app.ai.setProvider("ollama"); app.aiChat.newChat(true); for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click(); return true; });
      await say(t, d, "Answer with one word: hello");
      await answer(t, d, { ms: 600000 });
      t.ok(/hello/i.test(await lastAnswer(t)), "the local model answers: " + (await lastAnswer(t)).slice(0, 120));
      const flaky = http.createServer((req, res) => {
        if (/\/models/.test(req.url)) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ object: "list", data: [{ id: "gone-model", object: "model" }] })); return; }
        req.socket.destroy();
      });
      await new Promise((r) => flaky.listen(0, "127.0.0.1", r));
      const id = await t.page(async (base) => {
        const id = (await app.ai.addCustom("Gone service", base, "sk-local-test", "openai")).id;
        app.ai.setModel(id, "gone-model");
        app.ai.setProvider(id);
        app.updateConfig("aiOfflineFallback", true);
        app.aiChat.newChat(true);
        for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click();
        return id;
      }, "http://127.0.0.1:" + flaky.address().port + "/v1");
      try {
        await say(t, d, "Answer with one word: offline");
        await answer(t, d, { ms: 600000 });
        const log = await t.page(() => document.querySelector("#panel-ai .ai-log")?.innerText || "");
        t.ok(/No connection to the AI service/i.test(log) && /local model/i.test(log), "with the service out of reach the local model answers instead: " + log.slice(-300));
        t.ok((await lastAnswer(t)).replace(/Thinking/g, "").trim().length > 0, "and an answer arrives: " + (await lastAnswer(t)).slice(0, 120));
      } finally {
        flaky.close();
        await t.page(async (id) => { app.updateConfig("aiThinking", "balanced"); app.ai.setProvider("deepseek"); try { await app.ai.removeCustom(id); } catch (_) {} await window.__TAURI__.core.invoke("ollama_stop").catch(() => {}); return true; }, id);
      }
    },
  },
];
