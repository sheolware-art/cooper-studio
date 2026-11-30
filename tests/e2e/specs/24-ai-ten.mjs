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

export default [
  {
    name: "memory: remember saves notes that later chats get, and the sheet edits them",
    async run(t) {
      const dir = t.dir("memory", {});
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("remember", { note: "Answer in Turkish", scope: "global" }), reply.tool("remember", { note: "Tests run with npm test" })] },
        { blocks: [reply.text("Noted.")] },
        { blocks: [reply.text("Merhaba")] },
      );
      const r = await t.page(async () => {
        await app.aiMemory.set("global", "");
        await app.aiMemory.set("project", "");
        await app.aiChat.send("remember: answer in Turkish, and tests run with npm test");
        app.aiChat.newChat(true);
        await app.aiChat.send("hi");
        await app.aiMemory.show();
        const areas = [...document.querySelectorAll("#panel-ai .ai-memory-text")].map((a) => a.value);
        const area = document.querySelector('#panel-ai .ai-memory-text[data-scope="global"]');
        area.value = "- Answer in Turkish\n- Keep answers short";
        area.closest(".ai-memory-sec").querySelector(".gh-btn").click();
        await __t.sleep(200);
        const after = await app.aiMemory.get();
        const removed = await app.aiMemory.forget("short");
        const last = await app.aiMemory.get();
        app.aiMemory.close();
        await app.aiMemory.set("global", "");
        await app.aiMemory.set("project", "");
        return { areas, after: after.global, removed, last: last.global };
      }, null, 30000);
      t.eq(r.areas, ["- Answer in Turkish\n", "- Tests run with npm test\n", ""]);
      const system = t.ai.claudeRequests()[2].body.system[0].text;
      t.ok(/<memory>[\s\S]*About the user[\s\S]*- Answer in Turkish[\s\S]*About this project:\n- Tests run with npm test/.test(system), system.slice(-500));
      t.eq(r.after, "- Answer in Turkish\n- Keep answers short\n");
      t.eq(r.removed, 1);
      t.eq(r.last, "- Answer in Turkish\n");
    },
  },
  {
    name: "plan first: only read tools while planning, then Approve plan carries it out",
    async run(t) {
      const dir = t.dir("plan", { "a.txt": "old\n" });
      await fresh(t, dir, "plan");
      t.ai.state.claude.push(
        { blocks: [reply.text("1. Change a.txt to new")] },
        { blocks: [reply.tool("write_file", { path: "a.txt", content: "new\n" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async () => {
        await app.aiChat.send("update a.txt");
        const btn = document.querySelector("#panel-ai .ai-plan-go");
        const label = btn?.textContent;
        btn.click();
        await __t.until(() => /Done\./.test(document.querySelector("#panel-ai .ai-log").textContent) && !app.aiChat.state().busy, 15000);
        const left = !!document.querySelector("#panel-ai .ai-plan-go");
        app.aiChat.setMode("ask");
        return { label, left, pending: app.aiChat.state().pending };
      }, null, 30000);
      const [first, second] = t.ai.claudeRequests();
      const names = (b) => (b.tools || []).map((x) => x.name);
      t.ok(!names(first.body).includes("write_file") && names(first.body).includes("read_file"), names(first.body).join(","));
      t.ok(/Plan first mode/.test(first.body.system[0].text), "plan note");
      t.ok(names(second.body).includes("write_file"), "tools after approval");
      t.ok(!/Plan first mode/.test(second.body.system[0].text), "no plan note after approval");
      t.eq(r.label, "Approve plan");
      t.eq(r.left, false);
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "new\n");
    },
  },
  {
    name: "plan first: a change the model tries before the plan is approved does not run, even with a tool it was not offered",
    async run(t) {
      const dir = t.dir("plan-guard", { "a.txt": "old\n" });
      await fresh(t, dir, "plan");
      t.ai.state.claude.push(
        { blocks: [reply.tool("edit_file", { path: "a.txt", old_str: "old", new_str: "sneaky" })] },
        { blocks: [reply.tool("run_command", { command: "echo hi > b.txt" })] },
        { blocks: [reply.text("1. Change a.txt to new")] },
        { blocks: [reply.tool("write_file", { path: "a.txt", content: "new\n" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async () => {
        await app.aiChat.send("update a.txt");
        const cards = [...document.querySelectorAll("#panel-ai .ai-tool")].map((c) => c.textContent.replace(/\s+/g, " ").trim());
        const btn = document.querySelector("#panel-ai .ai-plan-go");
        const had = !!btn;
        btn?.click();
        await __t.until(() => /Done\./.test(document.querySelector("#panel-ai .ai-log").textContent) && !app.aiChat.state().busy, 15000);
        app.aiChat.setMode("ask");
        return { cards, had };
      }, null, 30000);
      const reqs = t.ai.claudeRequests();
      const results = (b) => b.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((x) => x.type === "tool_result");
      const second = results(reqs[1].body).pop();
      const third = results(reqs[2].body).pop();
      t.ok(second?.is_error && /Plan first mode/.test(JSON.stringify(second.content)), "the edit is refused: " + JSON.stringify(second));
      t.ok(third?.is_error && /Plan first mode/.test(JSON.stringify(third.content)), "the command is refused: " + JSON.stringify(third));
      t.ok(r.cards.filter((c) => /Waits for the plan/.test(c)).length === 2, "both cards say they wait for the plan: " + JSON.stringify(r.cards));
      t.ok(!fs.existsSync(path.join(dir, "b.txt")), "the command did not run");
      t.ok(r.had, "the plan can still be approved");
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "new\n");
    },
  },
  {
    name: "second opinion asks another connected model about an answer",
    async run(t) {
      const dir = t.dir("opinion", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("Use a for loop.")] });
      t.ai.state.gemini.push((body) => ({ parts: [{ text: /<answer>\nUse a for loop\.\n<\/answer>/.test(body.contents[0].parts.map((p) => p.text).join("")) ? "A map would be cleaner." : "NO ANSWER SEEN" }] }));
      const r = await t.page(async (key) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        app.ai.setModel("gemini", "gemini-test-flash");
        app.ai.setProvider("claude");
        await app.aiChat.send("how do I double a list?");
        document.querySelector("#panel-ai .ai-act-opinion").click();
        await __t.until(() => document.querySelector(".ai-pop .ai-pop-item"), 5000);
        const items = [...document.querySelectorAll(".ai-pop .ai-pop-item")].map((x) => x.querySelector(".ai-pop-label").textContent + " · " + (x.querySelector(".ai-pop-note")?.textContent || ""));
        [...document.querySelectorAll(".ai-pop .ai-pop-item")].find((x) => /Gemini/.test(x.textContent)).click();
        await __t.until(() => /cleaner|NO ANSWER/.test(document.querySelector("#panel-ai .ai-second")?.textContent || ""), 10000);
        return { items, head: document.querySelector("#panel-ai .ai-second-head").textContent, text: document.querySelector("#panel-ai .ai-second .ai-text").textContent, messages: app.aiChat.state().messages };
      }, t.ai.key, 30000);
      t.ok(r.items.some((x) => /Gemini · gemini-test-flash/.test(x)), JSON.stringify(r.items));
      t.ok(/Second opinion · Gemini/.test(r.head), r.head);
      t.eq(r.text, "A map would be cleaner.");
      t.eq(r.messages, 2);
    },
  },
  {
    name: "hands-free: speech stops by itself on a pause, is sent, read aloud, and it listens again",
    async run(t) {
      const dir = t.dir("handsfree", {});
      await fresh(t, dir);
      t.ai.state.gemini.push((body) => ({ parts: [{ text: body.contents?.[0]?.parts?.some((p) => p.inlineData) ? "merhaba dünya" : "NO AUDIO" }] }));
      t.ai.state.claude.push({ blocks: [reply.text("Selam, nasılsın?")] });
      const r = await t.page(async (key) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        app.ai.setModel("gemini", "gemini-test-flash");
        app.ai.setProvider("claude");
        await app.aiSpeak.remove().catch(() => {});
        await app.aiVoice.keepOpen(false);
        let gain = null;
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          await ctx.resume();
          const osc = ctx.createOscillator();
          gain = ctx.createGain();
          gain.gain.value = 0;
          osc.connect(gain);
          const dest = ctx.createMediaStreamDestination();
          gain.connect(dest);
          osc.start();
          return dest.stream;
        };
        document.querySelector("#panel-ai .ai-talk").click();
        await __t.until(() => app.aiVoice.recording(), 5000);
        gain.gain.value = 0.3;
        setTimeout(() => { gain.gain.value = 0; }, 900);
        const on = document.querySelector("#panel-ai .ai-talk").classList.contains("is-on");
        await __t.until(() => /Selam, nasılsın\?/.test(document.querySelector("#panel-ai .ai-log").textContent), 15000);
        await __t.until(() => app.aiVoice.recording(), 15000);
        const bubble = document.querySelector("#panel-ai .ai-bubble")?.textContent;
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel("ai");
        await __t.sleep(300);
        const closedOff = !app.aiChat.handsFreeOn() && !app.aiVoice.recording();
        app.aiChat.open();
        app.aiChat.handsFree(false);
        await __t.sleep(200);
        return { on, bubble, closedOff, off: !app.aiChat.handsFreeOn() && !app.aiVoice.recording() };
      }, t.ai.key, 40000);
      t.eq(r.on, true);
      t.eq(r.bubble, "merhaba dünya");
      t.eq(r.closedOff, true, "closing the AI panel turns hands-free and the microphone off");
      t.eq(r.off, true);
      t.ok(/merhaba dünya/.test(JSON.stringify(t.ai.claudeRequests()[0].body.messages[0].content)), "sent");
      t.eq(t.ai.state.speech.length, 1);
      t.ok(/Selam, nasılsın\?/.test(t.ai.state.speech[0].text), t.ai.state.speech[0].text);
    },
  },
  {
    name: "@terminal, @git and @problems attach the terminal, the changes and the errors",
    needs: ["git"],
    async run(t) {
      const dir = t.dir("mentions", { "a.txt": "one\n" });
      t.sh("git", ["init", "-q"], dir);
      t.sh("git", ["add", "."], dir);
      t.sh("git", ["commit", "-qm", "first"], dir);
      fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo-changed\n");
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("Seen.")] });
      const r = await t.page(async (dir) => {
        await app.runCommand("echo mention-term-out", { cwd: dir });
        await __t.until(() => [...document.querySelectorAll(".term-card")].some((c) => /mention-term-out/.test(c.querySelector(".term-card-cmd")?.textContent || "") && c.classList.contains("is-ok")) && !app.terminalSessions().some((x) => x.running), 15000);
        const input = document.querySelector("#panel-ai .ai-textarea");
        input.focus();
        const pickAt = (q) => {
          input.value = q;
          input.setSelectionRange(q.length, q.length);
          input.dispatchEvent(new Event("input"));
          const rows = [...document.querySelectorAll("#panel-ai .ai-mention .ai-mention-row")].map((x) => x.textContent);
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          return rows;
        };
        const menu = pickAt("@");
        pickAt("@gi");
        pickAt("@pro");
        const pills = [...document.querySelectorAll("#panel-ai .ai-att")].map((x) => x.textContent.trim());
        input.value = "what changed?";
        input.dispatchEvent(new Event("input"));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await __t.until(() => /Seen\./.test(document.querySelector("#panel-ai .ai-log").textContent) && !app.aiChat.state().busy, 15000);
        return { menu: menu.slice(0, 3), pills, ctx: document.querySelector("#panel-ai .ai-ctx-att")?.textContent };
      }, dir, 40000);
      t.ok(/@terminal/.test(r.menu[0]) && /@git/.test(r.menu[1]) && /@problems/.test(r.menu[2]), JSON.stringify(r.menu));
      t.eq(r.pills, ["@terminal", "@git", "@problems"]);
      t.ok(/@terminal · @git · @problems/.test(r.ctx || ""), String(r.ctx));
      const sent = t.ai.claudeRequests()[0].body.messages[0].content.map((b) => b.text || "").join("\n");
      t.ok(/<attached_terminal>[\s\S]*\$ echo mention-term-out[\s\S]*mention-term-out[\s\S]*<\/attached_terminal>/.test(sent), sent.slice(0, 600));
      t.ok(/<attached_git>[\s\S]*M a\.txt[\s\S]*\+two-changed/.test(sent), sent.slice(0, 1500));
      t.ok(/<attached_problems>\nNo problems reported\n<\/attached_problems>/.test(sent), "problems");
    },
  },
  {
    name: "desktop notifications when an approval waits or a long answer ends in the background",
    async run(t) {
      const dir = t.dir("notify", {});
      await fresh(t, dir, "ask");
      const log = path.join(t.root, "notify.log");
      fs.rmSync(log, { force: true });
      t.ai.state.claude.push({ blocks: [reply.tool("run_command", { command: "echo notified" })] }, { blocks: [reply.text("All done here.")] });
      await t.page(async () => {
        const focus = document.hasFocus;
        const now = Date.now;
        let shift = 0;
        document.hasFocus = () => false;
        Date.now = () => now.call(Date) + shift;
        try {
          const done = app.aiChat.send("run it");
          await __t.until(() => app.aiChat.state().pending === 1, 15000);
          shift = 20000;
          app.aiChat.approveAll();
          await done;
        } finally {
          document.hasFocus = focus;
          Date.now = now;
        }
        return true;
      }, null, 30000);
      const lines = fs.readFileSync(log, "utf8").trim().split("\n");
      t.eq(lines, ["The assistant is waiting for you|Run: echo notified", "The assistant has finished|All done here."]);
    },
  },
  {
    name: "when nothing is connected the AI panel shows the list of AI models once, with no separate setup or Connect Claude page",
    async run(t) {
      const dir = t.dir("welcome", {});
      await fresh(t, dir);
      const r = await t.page(async () => {
        const providers = app.ai.providers;
        const readiness = app.ai.readiness;
        const keyDialog = app.aiConnect.keyDialog;
        let asked = "";
        app.ai.providers = async () => (await providers()).map((p) => ({ ...p, has_key: false }));
        app.ai.readiness = async () => ({ ok: false, why: "key" });
        app.aiConnect.keyDialog = async (id) => { asked = id; };
        try {
          app.updateConfig("aiWelcomeDone", false);
          app.aiChat.newChat(true);
          await __t.until(() => document.querySelectorAll("#panel-ai .ai-sheet .ai-card").length >= 8, 8000);
          const choices = [...document.querySelectorAll("#panel-ai .ai-sheet .ai-section-title")].map((x) => x.textContent);
          const cards = [...document.querySelectorAll("#panel-ai .ai-sheet .ai-card .ai-card-title")].map((x) => x.textContent);
          const old = !!document.querySelector("#panel-ai .ai-welcome");
          [...document.querySelector('#panel-ai .ai-card[data-provider="gemini"]').querySelectorAll("button")].find((b) => /Connect/.test(b.textContent)).click();
          await __t.until(() => [...document.querySelectorAll(".modal-overlay, .gh-modal, [role=dialog]")].some((m) => getComputedStyle(m).display !== "none" && /Connect Gemini/.test(m.textContent)), 5000);
          asked = [...document.querySelectorAll(".modal-overlay, .gh-modal, [role=dialog]")].some((m) => getComputedStyle(m).display !== "none" && /Connect Gemini/.test(m.textContent)) ? "gemini" : asked;
          [...document.querySelectorAll(".modal-overlay, .gh-modal, [role=dialog]")].filter((m) => /Connect Gemini/.test(m.textContent)).forEach((m) => [...m.querySelectorAll("button")].find((b) => /Cancel/.test(b.textContent))?.click());
          await __t.sleep(200);
          const doneFlag = app.config.aiWelcomeDone;
          app.aiConnect.close();
          await __t.until(() => document.querySelector("#panel-ai .ai-empty-title")?.textContent === "No AI connected yet", 4000).catch(() => {});
          const empty = document.querySelector("#panel-ai .ai-empty-title")?.textContent;
          app.aiChat.newChat(true);
          await __t.sleep(600);
          const again = app.aiConnect.isOpen();
          return { choices, cards, old, asked, doneFlag, empty, again };
        } finally {
          app.ai.providers = providers;
          app.ai.readiness = readiness;
          app.aiConnect.keyDialog = keyDialog;
          app.updateConfig("aiWelcomeDone", true);
        }
      }, null, 20000);
      t.eq(r.choices, ["AI models", "On this computer", "Custom"], "the first start shows the list of AI models");
      t.eq(r.old, false, "no separate setup page");
      t.ok(r.cards.slice(0, 3).join("|") === "Claude|Gemini|OpenAI" && !r.cards.some((c) => /plan/i.test(c)), JSON.stringify(r.cards));
      t.eq(r.asked, "gemini", "Connect on a card asks for its key");
      t.eq(r.doneFlag, true);
      t.eq(r.empty, "No AI connected yet", "closing the list leaves a plain note, not a Connect Claude page");
      t.eq(r.again, false, "the list does not pop up again by itself");
    },
  },
  {
    name: "Review changes in the git panel sends the diff to the assistant before commit",
    needs: ["git"],
    async run(t) {
      const dir = t.dir("review", { "a.txt": "a\n" });
      t.sh("git", ["init", "-q"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-qm", "first"], dir);
      fs.writeFileSync(path.join(dir, "a.txt"), "a\nconsole.log('debug')\n");
      fs.writeFileSync(path.join(dir, "new.txt"), "fresh\n");
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("a.txt:2 has a leftover console.log.")] });
      const r = await t.page(async () => {
        const left = document.getElementById("left-panel");
        if (!(left.classList.contains("open") && left.dataset.view === "git")) ui.togglePanel("git");
        await app.scm.refresh();
        await __t.until(() => document.querySelector("#panel-git .scm-review") && document.querySelectorAll("#panel-git .scm-row").length >= 2, 8000);
        document.querySelector("#panel-git .scm-review").click();
        await __t.until(() => /leftover console\.log/.test(document.querySelector("#panel-ai .ai-log")?.textContent || "") && !app.aiChat.state().busy, 15000);
        return { bubble: document.querySelector("#panel-ai .ai-bubble")?.textContent, title: document.querySelector("#panel-git .scm-review").title };
      }, null, 40000);
      t.eq(r.bubble, "Review my uncommitted changes before commit");
      t.eq(r.title, "Review my changes with AI before committing");
      const text = JSON.stringify(t.ai.claudeRequests()[0].body.messages[0].content);
      t.ok(/Do not change any files/.test(text) && /console\.log\('debug'\)/.test(text) && /new\.txt/.test(text), text.slice(0, 600));
    },
  },
  {
    name: "rewind puts the files back to before an earlier answer, undoing every later change",
    async run(t) {
      const dir = t.dir("rewind", { "a.txt": "v1\n" });
      await fresh(t, dir, "full");
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "a.txt", content: "v2\n" })] }, { blocks: [reply.text("first done")] },
        { blocks: [reply.tool("write_file", { path: "a.txt", content: "v3\n" }), reply.tool("write_file", { path: "b.txt", content: "new\n" })] }, { blocks: [reply.text("second done")] },
      );
      const r = await t.page(async () => {
        await app.aiChat.send("first");
        await app.aiChat.send("second");
        const rows = [...document.querySelectorAll("#panel-ai .ai-actions")];
        const had = rows.map((x) => !!x.querySelector(".ai-act-rewind"));
        const confirm = ui.confirm;
        let asked = "";
        ui.confirm = async (m) => { asked = m; return true; };
        try { rows[0].querySelector(".ai-act-rewind").click(); await __t.until(() => !document.querySelector("#panel-ai .ai-act-rewind"), 8000); }
        finally { ui.confirm = confirm; }
        app.aiChat.setMode("ask");
        return { had, asked, reverted: document.querySelectorAll("#panel-ai .ai-changes.is-reverted").length };
      }, null, 30000);
      t.eq(r.had, [true, true]);
      t.ok(/Rewind 2 files .* undoes 2 answers' changes\./.test(r.asked), r.asked);
      t.eq(r.reverted, 2);
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "v1\n");
      t.eq(fs.existsSync(path.join(dir, "b.txt")), false);
    },
  },
  {
    name: "look_at_screen takes a screenshot of a part of the window and sends it as an image",
    async run(t) {
      const dir = t.dir("look", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.tool("look_at_screen", { area: "assistant" })] }, { blocks: [reply.text("I can see the panel.")] });
      const r = await t.page(async () => {
        await app.aiChat.send("look at the assistant panel");
        const img = document.querySelector("#panel-ai .ai-shot");
        await __t.until(() => img && img.complete && img.naturalWidth > 0, 5000);
        const panel = document.getElementById("right-panel").getBoundingClientRect();
        return { w: img.naturalWidth, h: img.naturalHeight, ratio: panel.width / panel.height, last: [...document.querySelectorAll("#panel-ai .ai-text")].pop()?.textContent };
      }, null, 30000);
      const result = t.ai.claudeRequests()[1].body.messages.at(-1).content[0];
      t.eq(result.content[0].type, "text");
      t.ok(/^Screenshot of the assistant area \(\d+×\d+ px\)\.$/.test(result.content[0].text), result.content[0].text);
      t.eq(result.content[1].source.media_type, "image/jpeg");
      t.ok(result.content[1].source.data.startsWith("/9j/") && result.content[1].source.data.length > 2000, String(result.content[1].source.data.length));
      t.ok(Math.abs(r.w / r.h - r.ratio) < 0.08, JSON.stringify(r));
      t.eq(r.last, "I can see the panel.");
    },
  },
  {
    name: "with Gemini as the chat model the voice goes straight to Gemini without a separate transcript",
    async run(t) {
      const dir = t.dir("voicedirect", {});
      await fresh(t, dir);
      t.ai.state.gemini.push((body) => {
        const parts = body.contents.at(-1).parts;
        const audio = parts.some((p) => p.inlineData?.mimeType === "audio/wav");
        const note = parts.some((p) => /<voice_note seconds="\d+">/.test(p.text || ""));
        return { parts: [{ text: audio && note ? "Duydum, merhaba." : "NO AUDIO" }] };
      });
      const r = await t.page(async (key) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        app.ai.setModel("gemini", "gemini-test-flash");
        app.ai.setProvider("gemini");
        app.aiChat.newChat(true);
        app.updateConfig("aiVoiceSend", true);
        await app.aiSpeak.remove().catch(() => {});
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          await ctx.resume();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0.3;
          osc.connect(gain);
          const dest = ctx.createMediaStreamDestination();
          gain.connect(dest);
          osc.start();
          return dest.stream;
        };
        const mic = document.querySelector("#panel-ai .ai-mic");
        try {
          mic.click();
          await __t.until(() => app.aiVoice.recording(), 5000);
          await __t.sleep(1200);
          mic.click();
          await __t.until(() => /Duydum|NO AUDIO/.test(document.querySelector("#panel-ai .ai-log").textContent) && !app.aiChat.state().busy, 15000);
          const bubble = document.querySelector("#panel-ai .ai-bubble")?.textContent;
          const answer = [...document.querySelectorAll("#panel-ai .ai-text")].pop()?.textContent;
          app.aiChat.newChat(true);
          const list = await __TAURI__.core.invoke("ai_chat_list", { root: app.explorer.root() });
          await app.aiChat.loadChat(list[0].id);
          const replayed = document.querySelector("#panel-ai .ai-bubble")?.textContent;
          return { bubble, answer, replayed, title: list[0].title };
        } finally {
          app.updateConfig("aiVoiceSend", false);
          app.ai.setProvider("claude");
        }
      }, t.ai.key, 40000);
      t.ok(/^Voice message · 0:0[12]$/.test(r.bubble), r.bubble);
      t.eq(r.answer, "Duydum, merhaba.");
      t.eq(r.replayed, r.bubble);
      t.eq(r.title, "Voice message");
      t.eq(t.ai.geminiRequests().length, 1);
    },
  },
];
