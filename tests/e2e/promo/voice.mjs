import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

function speech(t, text, file) {
  const bin = path.join(t.app.profile.data, "com.cooper.studio", "piper", "bin");
  const tool = path.join(path.dirname(file), "espeak-ng");
  if (!fs.existsSync(tool)) { fs.copyFileSync(path.join(bin, "espeak-ng"), tool); fs.chmodSync(tool, 0o755); }
  const r = spawnSync(tool, ["--path=" + bin, "-v", "en-us", "-s", "150", "-w", file, text], { env: { ...process.env, LD_LIBRARY_PATH: bin } });
  if (r.status !== 0 || !fs.existsSync(file)) throw new Error("could not make the spoken sentence: " + String(r.stderr || ""));
  return fs.readFileSync(file).toString("base64");
}

export default [
  {
    name: "voice promo",
    timeout: 1200,
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const base = path.dirname(t.dir("promo-base", {}));
      const dir = makeProject(base, { rich: true });
      const work = t.dir("voice-files", {});
      const w1 = speech(t, "What does the cart file do? Answer in one sentence.", path.join(work, "one.wav"));
      const w2 = speech(t, "Which function adds an item to the cart? Answer in one short sentence.", path.join(work, "two.wav"));
      const el = (id) => 'document.getElementById("' + id + '")';
      const q = (sel) => "document.querySelector(" + JSON.stringify(sel) + ")";
      const log = (...a) => console.log("VOICE-PROMO", ...a);
      const settle = async (ms = 180000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          const st = await t.page(() => ({ busy: app.aiChat.state().busy, ask: [...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].some((b) => b.offsetParent) }));
          if (st.ask) return "ask";
          if (!st.busy) return "done";
          await t.sleep(300);
        }
        return "timeout";
      };

      await t.page(pageHelpers);
      log("tools", JSON.stringify(await t.page(async () => ({ whisper: await app.aiVoice.whisper.status().then((s) => ({ installed: s.installed, models: (s.models || []).filter((m) => m.installed).map((m) => m.name) })).catch((e) => String(e)), piper: await app.aiSpeak.status().then((s) => ({ installed: s.installed, voices: (s.voices || []).filter((v) => v.installed).map((v) => v.id || v.name) })).catch((e) => String(e)) }))));
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("aiInlineSuggest", false);
        app.updateConfig("aiReviewer", "off");
        app.updateConfig("aiVerify", false);
        app.updateConfig("aiVoiceSend", true);
        app.updateConfig("aiVoiceEngine", "auto");
        app.updateConfig("aiVoiceLang", "en");
        app.ai.setProvider("deepseek");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/cart.js");
        await __t.sleep(800);
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        const r = document.getElementById("right-panel");
        if (!r.classList.contains("open") || r.dataset.view !== "ai") ui.togglePanel("ai");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      }, dir);
      await t.page(() => { window.__wav = { w1: "", w2: "" }; return true; });
      for (const [k, b64] of Object.entries({ w1, w2 })) {
        for (let i = 0; i < b64.length; i += 40000) await t.page(({ k, part }) => { window.__wav[k] += part; return true; }, { k, part: b64.slice(i, i + 40000) });
      }
      await t.page(async () => {
        const ctx = new AudioContext();
        const bufs = {};
        for (const [k, b64] of Object.entries(window.__wav)) bufs[k] = await ctx.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
        const mics = [];
        window.__say = async (k) => { await ctx.resume(); const s = ctx.createBufferSource(); s.buffer = bufs[k]; for (const m of mics) if (m.stream.getAudioTracks().some((x) => x.readyState === "live")) s.connect(m); s.start(); return bufs[k].duration; };
        MediaDevices.prototype.getUserMedia = async function () { await ctx.resume(); const m = ctx.createMediaStreamDestination(); mics.push(m); return m.stream; };
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (dest, ...rest) {
          if (this instanceof AudioBufferSourceNode && dest instanceof AudioDestinationNode) {
            const quiet = this.context.createGain();
            quiet.gain.value = 0;
            connect.call(this, quiet);
            return connect.call(quiet, dest);
          }
          return connect.call(this, dest, ...rest);
        };
        return true;
      });

      const s = await stage(t);
      await t.sleep(800);
      const rec = s.record(path.join(OUT, "voice-raw.mp4"), 30);
      await t.sleep(1000);

      await s.scene({ title: "Talk to it.", sub: "Press the mic and speak. Whisper writes down your words on this computer, offline." }, async () => {
        await s.click(q("#panel-ai .ai-mic"));
        log("rec", !!(await until(t, () => document.querySelector("#panel-ai .ai-mic")?.classList.contains("is-rec"), null, 6000)));
        await t.sleep(600);
        const secs = await t.page(() => window.__say("w1"));
        await t.sleep(Math.round(secs * 1000) + 900);
        await s.click(q("#panel-ai .ai-mic"));
        log("sent", !!(await until(t, () => app.aiChat.state().messages > 0, null, 60000)));
        log("heard", await t.page(() => app.aiChat.history().filter((m) => m.role === "user").map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join(" | ").slice(0, 200)));
        log("answer", await settle());
        await t.sleep(1800);
      });

      await s.scene({ title: "It reads answers aloud.", sub: "Piper gives the answer a natural voice, offline too." }, async () => {
        await s.click('[...document.querySelectorAll("#panel-ai .ai-act-speak")].filter((b) => b.offsetParent).pop()');
        log("speaking", !!(await until(t, () => app.aiSpeak.speaking(), null, 20000)));
        const at = await t.page(() => { const r = [...document.querySelectorAll("#panel-ai .ai-act-speak")].filter((b) => b.offsetParent).pop().getBoundingClientRect(); const d = window.devicePixelRatio || 1; return { x: Math.round((r.left + r.width / 2) * d), y: Math.round((r.top + r.height / 2) * d) }; });
        for (let i = 0; i < 4; i++) { await s.glide(at.x + 140 + i * 60, at.y + 160 + i * 40, 700); await t.sleep(300); await s.glide(at.x + 2, at.y + 2, 700); await t.sleep(350); }
        if (await t.page(() => app.aiSpeak.speaking())) await s.click('[...document.querySelectorAll("#panel-ai .ai-act-speak")].filter((b) => b.offsetParent).pop()');
        await until(t, () => !app.aiSpeak.speaking(), null, 20000);
        await t.sleep(800);
      });

      await s.scene({ title: "Hands-free conversation.", sub: "Speak, hear the answer, speak again. Click the headphones to end." }, async () => {
        const before = await t.page(() => app.aiChat.history().filter((m) => m.role === "user").length);
        await s.click(q("#panel-ai .ai-talk"));
        log("listening", !!(await until(t, () => /Listening/.test(document.querySelector("#panel-ai .ai-field textarea")?.placeholder || ""), null, 30000)));
        await t.sleep(900);
        const secs = await t.page(() => window.__say("w2"));
        await t.sleep(Math.round(secs * 1000));
        log("asked", !!(await until(t, (n) => app.aiChat.history().filter((m) => m.role === "user").length > n, before, 240000)));
        log("answer2", await settle());
        log("spoken", !!(await until(t, () => app.aiSpeak.speaking(), null, 60000)));
        await t.sleep(3000);
        log("listening again", !!(await until(t, () => /Listening/.test(document.querySelector("#panel-ai .ai-field textarea")?.placeholder || ""), null, 30000)));
        await t.sleep(1200);
        await s.click(q("#panel-ai .ai-talk"));
        await t.sleep(1000);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "voice-shots.json"), {});
      console.log("PROMO shots saved");
    },
  },
];
