import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

async function fresh(t, dir, mode = "ask") {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.aiChat.open();
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

function wavFile() {
  const n = 800;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  return buf;
}

export default [
  {
    name: "the daily Claude limit warns when it is passed and asks before the next message",
    async run(t) {
      const dir = t.dir("limit", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("one")] });
      const r = await t.page(async () => {
        const d = new Date();
        localStorage.setItem("cooper.ai.spent", JSON.stringify({ day: d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(), usd: 0.4999 }));
        app.updateConfig("aiDailyLimit", 0.5);
        await app.aiChat.send("first");
        const note = document.querySelector("#panel-ai .ai-limit-note")?.textContent;
        const confirm = ui.confirm;
        let asked = "";
        ui.confirm = async (m) => { asked = m; return false; };
        let sent;
        try { sent = await app.aiChat.send("second"); } finally { ui.confirm = confirm; }
        const spent = app.ai.spentToday();
        app.updateConfig("aiDailyLimit", 0);
        localStorage.removeItem("cooper.ai.spent");
        return { note, asked, sent, spent };
      }, null, 30000);
      t.ok(/passed your daily limit of \$0\.500/.test(r.note || ""), String(r.note));
      t.ok(/over your daily limit/.test(r.asked), r.asked);
      t.eq(r.sent, false);
      t.ok(r.spent > 0.4999, String(r.spent));
      t.eq(t.ai.claudeRequests().length, 1);
    },
  },
  {
    name: "Gemini searches the web when it is on and lists the sources",
    async run(t) {
      const dir = t.dir("gsearch", {});
      await fresh(t, dir);
      t.ai.state.gemini.push({ parts: [{ text: "Version 5 is current." }], grounding: [{ uri: "https://example.com/a", title: "example.com" }] });
      const r = await t.page(async (key) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        app.ai.setModel("gemini", "gemini-test-flash");
        app.ai.setProvider("gemini");
        app.updateConfig("aiWebSearch", true);
        try { await app.aiChat.send("what is the latest version?"); }
        finally { app.updateConfig("aiWebSearch", false); app.ai.setProvider("claude"); }
        const link = [...document.querySelectorAll("#panel-ai .ai-text .ai-link")].pop();
        return { text: [...document.querySelectorAll("#panel-ai .ai-text")].pop()?.textContent, link: link?.title };
      }, t.ai.key, 30000);
      const body = t.ai.geminiRequests()[0].body;
      t.ok(body.tools.some((x) => x.google_search), JSON.stringify(body.tools).slice(0, 200));
      t.ok(/Version 5 is current\.\s*Sources: example\.com/.test(r.text), r.text);
      t.eq(r.link, "https://example.com/a");
    },
  },
  {
    name: "slash commands expand into a prompt with the open file, and custom ones can be added",
    async run(t) {
      const dir = t.dir("slash", { "m.js": "export const a = 1;\n" });
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("tests written")] });
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/m.js");
        const input = document.querySelector("#panel-ai .ai-textarea");
        input.focus();
        input.value = "/te";
        input.setSelectionRange(3, 3);
        input.dispatchEvent(new Event("input"));
        const menu = [...document.querySelectorAll("#panel-ai .ai-commands .ai-mention-name")].map((x) => x.textContent);
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        const picked = input.value;
        input.value = "/tests use vitest";
        input.dispatchEvent(new Event("input"));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await __t.until(() => /tests written/.test(document.querySelector("#panel-ai .ai-log").textContent) && !app.aiChat.state().busy, 10000);
        const bubble = document.querySelector("#panel-ai .ai-bubble")?.textContent;
        const prompt = ui.prompt;
        const answers = ["greet", "Say hello to {target}"];
        ui.prompt = async () => answers.shift();
        try { await app.aiCommands.edit(null); } finally { ui.prompt = prompt; }
        const custom = app.aiCommands.expand("/greet loudly");
        app.updateConfig("aiCommands", []);
        return { menu, picked, bubble, custom };
      }, dir, 30000);
      t.eq(r.menu, ["/tests"]);
      t.eq(r.picked, "/tests ");
      t.eq(r.bubble, "/tests use vitest");
      const sent = JSON.stringify(t.ai.claudeRequests()[0].body.messages[0].content);
      t.ok(/Write tests for the open file m\.js/.test(sent) && /use vitest/.test(sent), sent.slice(0, 400));
      t.eq(r.custom, { name: "greet", prompt: "Say hello to the open file m.js\n\nloudly" });
    },
  },
  {
    name: "find_code ranks the files that match a plain description",
    async run(t) {
      const dir = t.dir("findcode", {
        "src/auth/login.js": "export function validatePassword(password) {\n  return password.length >= 8;\n}\n\nexport function showLoginError(message) {\n  console.log(message);\n}\n",
        "src/ui/button.css": ".button { color: red; }\n",
        "src/db/connection.js": "export function openDatabase(url) {\n  return url;\n}\n",
        "README.md": "A small app.\n",
      });
      await fresh(t, dir, "full");
      t.ai.state.claude.push({ blocks: [reply.tool("find_code", { query: "where is the password validated" })] }, { blocks: [reply.text("It is in login.js")] });
      await t.page(async () => { await __t.until(() => (app.explorer.index() || []).length >= 4, 5000); await app.aiChat.send("find it"); app.aiChat.setMode("ask"); return true; }, null, 30000);
      const result = t.ai.claudeRequests()[1].body.messages[2].content[0].content;
      t.ok(/^1\. src\/auth\/login\.js/.test(result), result);
      t.ok(/defines: 1: export function validatePassword/.test(result), result);
      t.ok(!/button\.css/.test(result), result);
    },
  },
  {
    name: "Piper installs with a voice and reads an answer aloud without code blocks",
    needs: ["tar"],
    async run(t) {
      const stage = t.dir("piper-stage", {});
      const log = path.join(t.root, "piper-said.txt");
      const wav = path.join(t.root, "piper.wav");
      fs.writeFileSync(wav, wavFile());
      t.write(path.join(stage, "piper", "piper"), `#!/bin/sh\nout=""\nmodel=""\nwhile [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; --model) model="$2"; shift;; esac; shift; done\nprintf '%s|' "$(basename "$model")" >> ${JSON.stringify(log)}\ncat >> ${JSON.stringify(log)}\ncp ${JSON.stringify(wav)} "$out"\n`);
      fs.chmodSync(path.join(stage, "piper", "piper"), 0o755);
      for (const a of ["x86_64", "aarch64"]) t.sh("tar", ["-czf", path.join(t.downloads, "piper_linux_" + a + ".tar.gz"), "-C", stage, "piper"]);
      for (const id of ["tr_TR-dfki-medium", "en_US-lessac-medium"]) {
        t.write(path.join(t.downloads, id + ".onnx"), "onnx".repeat(50000));
        t.write(path.join(t.downloads, id + ".onnx.json"), "{}");
      }
      const dir = t.dir("speak", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("Merhaba **dünya**.\n\n```js\nconst gizli = 1;\n```\n\nİkinci cümle burada.")] });
      const r = await t.page(async () => {
        const card = () => document.querySelector('#panel-ai .ai-card[data-provider="piper"]');
        const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
        const confirm = ui.confirm;
        ui.confirm = async () => true;
        const out = {};
        try {
          await app.aiSpeak.remove().catch(() => {});
          app.updateConfig("aiVoiceLang", "tr");
          app.updateConfig("aiTtsVoice", "");
          app.aiChat.connections();
          await __t.until(() => /Not installed/.test(status()), 10000);
          [...card().querySelectorAll("button")].find((b) => b.textContent === "Install").click();
          await __t.until(() => /^Ready · Turkish voice/.test(status()), 20000);
          out.ready = status();
          app.aiConnect.close();
          await app.aiChat.send("selam");
          const btn = document.querySelector("#panel-ai .ai-act-speak");
          out.title = btn?.title;
          btn.click();
          await __t.until(() => app.aiSpeak.speaking(), 3000).catch(() => {});
          await __t.until(() => !app.aiSpeak.speaking(), 15000);
        } catch (e) {
          out.err = String(e?.message || e) + " | " + status() + " | " + __t.toasts().join(" / ");
        } finally {
          ui.confirm = confirm;
          app.updateConfig("aiVoiceLang", "auto");
          await app.aiSpeak.remove().catch(() => {});
        }
        return out;
      }, null, 60000);
      t.eq(r.err, undefined, r.err);
      t.eq(r.ready, "Ready · Turkish voice");
      t.eq(r.title, "Read aloud");
      const said = fs.readFileSync(log, "utf8");
      t.ok(said.startsWith("tr_TR-dfki-medium.onnx|Merhaba dünya. İkinci cümle burada."), JSON.stringify(said));
      t.ok(!/gizli|\*\*/.test(said), said);
    },
  },
  {
    name: "reading aloud falls back to Gemini's voice when Piper is not installed",
    async run(t) {
      const dir = t.dir("gspeak", {});
      await fresh(t, dir);
      const r = await t.page(async (key) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        await app.aiSpeak.remove().catch(() => {});
        return app.aiSpeak.speak("## Title\n\nHello there, this is a **test**.", "g1");
      }, t.ai.key, 30000);
      t.eq(r, true);
      t.eq(t.ai.state.speech.length, 1);
      t.eq(t.ai.state.speech[0].model, "gemini-test-flash-tts");
      t.ok(/Title\. Hello there, this is a test\.$/.test(t.ai.state.speech[0].text), JSON.stringify(t.ai.state.speech[0].text));
    },
  },
];
