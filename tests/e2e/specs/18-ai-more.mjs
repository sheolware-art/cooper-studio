import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

async function fresh(t, dir, mode = "full") {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

export default [
  {
    name: "an answer that changed files shows a summary and Revert puts every file back",
    async run(t) {
      const dir = t.dir("revert", { "a.txt": "one\n", "b.txt": "keep me\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("edit_file", { path: "a.txt", old_str: "one", new_str: "ONE" }), reply.tool("write_file", { path: "sub/c.txt", content: "new file\n" }), reply.tool("delete_file", { path: "b.txt" })] },
        { blocks: [reply.text("All done.")] },
        { blocks: [reply.text("Understood.")] },
      );
      const r = await t.page(async () => {
        await app.aiChat.send("change things");
        const card = document.querySelector("#panel-ai .ai-changes");
        const out = {
          title: card?.querySelector(".ai-changes-title")?.textContent,
          rows: [...(card?.querySelectorAll(".ai-changes-row") || [])].map((r) => r.textContent),
        };
        card.querySelector(".ai-head-btn").click();
        out.diffs = card.querySelectorAll(".ai-diff").length;
        const done = (async () => { card.querySelector(".ai-revert").click(); return true; })();
        out.question = await __t.answerConfirm(true, 4000);
        await done;
        await __t.until(() => card.classList.contains("is-reverted"), 8000);
        out.after = card.querySelector(".ai-changes-title").textContent;
        await app.aiChat.send("ok thanks");
        return out;
      }, null, 60000);
      t.eq(r.title, "Changed 3 files");
      t.eq(r.rows, ["a.txt+1 −1", "sub/c.txtnew · 1 lines", "b.txtdeleted"]);
      t.eq(r.diffs, 2);
      t.ok(/back to how they were/.test(r.question || ""), r.question);
      t.eq(r.after, "Reverted 3 files");
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\n");
      t.eq(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "keep me\n");
      t.eq(fs.existsSync(path.join(dir, "sub", "c.txt")), false);
      const last = t.ai.claudeRequests()[2].body.messages.at(-1).content;
      t.ok(last[0].text.startsWith("<cooper_note>") && /reverted/.test(last[0].text), JSON.stringify(last[0]));
    },
  },
  {
    name: "chats are saved per project and an old chat can be reopened, continued and deleted",
    async run(t) {
      const dir = t.dir("history", { "x.txt": "x\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.text("First answer.")] },
        { blocks: [reply.text("Second chat answer.")] },
        { blocks: [reply.text("Continued.")] },
      );
      const r = await t.page(async () => {
        await app.aiChat.send("remember the word banana");
        const firstId = app.aiChat.chatId();
        app.aiChat.newChat(true);
        await app.aiChat.send("another topic");
        await app.aiChat.saved();
        await app.aiChat.showHistory();
        await __t.until(() => document.querySelectorAll("#panel-ai .ai-hist-row").length === 2, 8000);
        const titles = [...document.querySelectorAll("#panel-ai .ai-hist-title")].map((n) => n.textContent);
        const current = document.querySelector("#panel-ai .ai-hist-row.is-current .ai-hist-title")?.textContent;
        [...document.querySelectorAll("#panel-ai .ai-hist-row")].find((row) => row.textContent.includes("banana")).click();
        await __t.until(() => app.aiChat.chatId() === firstId, 8000);
        const bubbles = [...document.querySelectorAll("#panel-ai .ai-user .ai-bubble")].map((n) => n.textContent);
        const answers = [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].map((n) => n.textContent);
        await app.aiChat.send("what was the word?");
        await app.aiChat.saved();
        await app.aiChat.showHistory();
        await __t.until(() => document.querySelectorAll("#panel-ai .ai-hist-row").length === 2, 8000);
        const order = [...document.querySelectorAll("#panel-ai .ai-hist-title")].map((n) => n.textContent);
        const row = [...document.querySelectorAll("#panel-ai .ai-hist-row")].find((r) => r.textContent.includes("another"));
        const del = (async () => { row.querySelector(".ai-hist-del").click(); return true; })();
        await __t.answerConfirm(true, 4000);
        await del;
        await __t.sleep(300);
        const left = document.querySelectorAll("#panel-ai .ai-hist-row").length;
        return { titles, current, bubbles, answers, order, left };
      }, null, 60000);
      t.eq(r.titles, ["another topic", "remember the word banana"]);
      t.eq(r.current, "another topic");
      t.eq(r.bubbles, ["remember the word banana"]);
      t.eq(r.answers, ["First answer."]);
      t.eq(r.order[0], "remember the word banana");
      t.eq(r.left, 1);
      const msgs = t.ai.claudeRequests()[2].body.messages;
      t.eq(msgs.length, 3);
      t.ok(JSON.stringify(msgs[0]).includes("banana"), "old history sent");
      const saved = [];
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.includes(path.sep + "chats" + path.sep) && p.endsWith(".json")) saved.push(p); } };
      walk(t.root);
      const texts = saved.map((f) => fs.readFileSync(f, "utf8"));
      t.eq(texts.filter((x) => x.includes("banana")).length, 1);
      t.eq(texts.filter((x) => x.includes("another topic")).length, 0);
    },
  },
  {
    name: "Ctrl+I edits the selection in place with Accept and Reject",
    async run(t) {
      const dir = t.dir("inline", { "calc.py": "def add(a, b):\n    return a - b\n\nprint(add(2, 3))\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.text("```python\n    return a + b\n```")] },
        { blocks: [reply.text("def add(x, y):")] },
        { blocks: [reply.text("return a + b  # sum")] },
      );
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/calc.py");
        editor.focus();
        editor.setSelection(new monaco.Range(2, 5, 2, 9));
        __t.key({ key: "i", ctrlKey: true });
        await __t.until(() => document.querySelector(".ai-inline-input"), 3000);
        const input = document.querySelector(".ai-inline-input");
        const focused = !!(await __t.until(() => document.activeElement === input, 2000));
        input.value = "fix the sign";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await __t.until(() => app.aiInline.state()?.state === "review", 15000);
        await __t.until(() => document.querySelectorAll(".ai-inline-added").length > 0, 3000);
        const during = { line2: editor.getModel().getLineContent(2), old: document.querySelector(".ai-inline-old")?.textContent, added: document.querySelectorAll(".ai-inline-added").length > 0 };
        document.querySelector(".ai-inline-btn.is-accept").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
        await __t.sleep(100);
        const accepted = { state: app.aiInline.state(), line2: editor.getModel().getLineContent(2), widget: !!document.querySelector(".ai-inline") };
        editor.setPosition({ lineNumber: 1, column: 3 });
        app.aiInline.start();
        await __t.until(() => document.querySelector(".ai-inline-input"), 3000);
        app.aiInline.type("rename the arguments");
        app.aiInline.run();
        await __t.until(() => app.aiInline.state()?.state === "review", 15000);
        const proposed = editor.getModel().getLineContent(1);
        document.querySelector(".ai-inline-btn:not(.is-accept)").click();
        await __t.sleep(100);
        const rejected = { line1: editor.getModel().getLineContent(1), state: app.aiInline.state() };
        editor.setSelection(new monaco.Range(2, 1, 2, 17));
        app.aiInline.start();
        await __t.until(() => document.querySelector(".ai-inline-input"), 3000);
        app.aiInline.type("comment it");
        app.aiInline.run();
        await __t.until(() => app.aiInline.state()?.state === "review", 15000);
        const reindented = editor.getModel().getLineContent(2);
        app.aiInline.reject();
        await app.saveFile();
        return { focused, during, accepted, proposed, rejected, reindented };
      }, dir, 60000);
      t.eq(r.focused, true);
      t.eq(r.during, { line2: "    return a + b", old: "    return a - b", added: true });
      t.eq(r.accepted, { state: null, line2: "    return a + b", widget: false });
      t.eq(r.proposed, "def add(x, y):");
      t.eq(r.rejected, { line1: "def add(a, b):", state: null });
      t.eq(r.reindented, "    return a + b  # sum");
      t.eq(fs.readFileSync(path.join(dir, "calc.py"), "utf8"), "def add(a, b):\n    return a + b\n\nprint(add(2, 3))\n");
      const req = t.ai.claudeRequests()[0].body;
      t.eq(req.tools, undefined);
      const text = req.messages[0].content;
      t.ok(text.includes("<selection>\n    return a - b\n</selection>") && text.includes("Instruction: fix the sign"), text);
    },
  },
  {
    name: "AGENTS.md rules go into the system prompt and the empty chat says so",
    async run(t) {
      const dir = t.dir("rules", { "AGENTS.md": "# Rules\n\nAlways answer like a pirate.\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("Arr.")] });
      const r = await t.page(async () => {
        app.aiChat.newChat(true);
        await __t.until(() => /Following AGENTS\.md/.test(document.querySelector("#panel-ai .ai-empty")?.textContent || ""), 8000);
        const link = document.querySelector("#panel-ai .ai-empty-rules")?.textContent;
        await app.aiChat.send("hello");
        return link;
      }, null, 40000);
      t.ok(r.includes("Following AGENTS.md") && r.includes("How it works"), r);
      const system = t.ai.claudeRequests()[0].body.system[0].text;
      t.ok(system.includes('<file name="AGENTS.md">') && system.includes("Always answer like a pirate."), system.slice(-300));
    },
  },
  {
    name: "@ attaches a project file and pasted images go along as image blocks",
    async run(t) {
      const dir = t.dir("attach", { "src/util.js": "export const twice = (x) => x * 2;\n", "README.md": "# demo\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("Seen.")] });
      const r = await t.page(async () => {
        await __t.until(() => (app.explorer.index() || []).length >= 2, 8000);
        const input = document.querySelector("#panel-ai .ai-textarea");
        input.focus();
        input.value = "what does @uti";
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event("input"));
        await __t.until(() => document.querySelector("#panel-ai .ai-mention-row"), 3000);
        const first = document.querySelector("#panel-ai .ai-mention-row .ai-mention-name").textContent;
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await __t.sleep(100);
        const afterPick = input.value;
        const pills = [...document.querySelectorAll("#panel-ai .ai-att > span")].map((p) => p.textContent);
        app.aiAttach.addImageData("image/png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "shot.png");
        input.value = "what does this do?";
        input.dispatchEvent(new Event("input"));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await __t.until(() => !app.aiChat.state().busy && app.aiChat.state().messages >= 2, 15000);
        return { first, afterPick, pills, note: document.querySelector("#panel-ai .ai-ctx-att")?.textContent, left: document.querySelectorAll("#panel-ai .ai-att").length };
      }, null, 40000);
      t.eq(r.first, "util.js");
      t.eq(r.afterPick, "what does ");
      t.eq(r.pills, ["src/util.js"]);
      t.ok(r.note.includes("@src/util.js") && r.note.includes("shot.png"), r.note);
      t.eq(r.left, 0);
      const content = t.ai.claudeRequests()[0].body.messages[0].content;
      t.ok(content.some((b) => b.type === "text" && b.text.startsWith('<attached_file path="src/util.js">') && b.text.includes("twice")), JSON.stringify(content).slice(0, 400));
      t.ok(content.some((b) => b.type === "image" && b.source.media_type === "image/png"), "image block");
    },
  },
  {
    name: "a failed terminal command offers Fix with AI with the output",
    async run(t) {
      const dir = t.dir("termfix", {});
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("The script exits with 3 on purpose.")] });
      const r = await t.page(async (dir) => {
        await app.runCommand("echo boom-output; exit 3", { cwd: dir });
        const mine = () => [...document.querySelectorAll(".term-card.is-fail")].filter((c) => c.textContent.includes("echo boom-output")).pop()?.querySelector(".term-ai-fix");
        await __t.until(() => mine(), 15000);
        mine().click();
        await __t.until(() => app.aiChat.state().messages >= 2 && !app.aiChat.state().busy, 15000);
        return document.querySelector("#panel-ai .ai-user .ai-bubble")?.textContent;
      }, dir, 40000);
      t.ok(/^Fix: echo boom-output; exit 3 \(exit 3\)$/.test(r), r);
      const text = t.ai.claudeRequests()[0].body.messages[0].content;
      const all = typeof text === "string" ? text : text.map((b) => b.text || "").join("\n");
      t.ok(all.includes("exit code 3") && all.includes("boom-output"), all.slice(0, 300));
    },
  },
  {
    name: "Claude answers show an approximate cost",
    async run(t) {
      const dir = t.dir("cost", {});
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("one")] }, { blocks: [reply.text("two")] });
      const r = await t.page(async () => {
        await app.aiChat.send("a");
        await app.aiChat.send("b");
        return [...document.querySelectorAll("#panel-ai .ai-usage")].map((n) => n.textContent);
      }, null, 40000);
      t.ok(/~<\$0\.01$/.test(r[0]), r[0]);
      t.ok(/~<\$0\.01 \(chat ~<\$0\.01\)$/.test(r[1]), r[1]);
    },
  },
  {
    name: "AI suggestions while typing use Haiku and Tab-style commit inserts them",
    async run(t) {
      const dir = t.dir("suggest", { "m.py": "def add(a, b):\n    \n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("return a + b")] });
      const r = await t.page(async (dir) => {
        app.updateConfig("aiInlineSuggest", true);
        app.updateConfig("aiSuggestMode", "insert");
        await app.openFile(dir + "/m.py");
        editor.focus();
        editor.setPosition({ lineNumber: 2, column: 5 });
        app.aiComplete.trigger();
        await __t.until(() => app.aiComplete.stats().shown > 0, 15000);
        await __t.sleep(300);
        editor.trigger("test", "editor.action.inlineSuggest.commit", {});
        await __t.sleep(200);
        const line = editor.getModel().getLineContent(2);
        app.updateConfig("aiInlineSuggest", false);
        app.updateConfig("aiSuggestMode", "edits");
        await app.explorer.close(dir + "/m.py", { force: true });
        return line;
      }, dir, 40000);
      t.eq(r, "    return a + b");
      const req = t.ai.claudeRequests()[0].body;
      t.eq(req.model, "claude-haiku-5-5");
      t.eq(req.output_config.effort, "low");
      t.eq(req.max_tokens, 400);
      t.eq(req.tools, undefined);
      t.eq(req.fallbacks, undefined);
    },
  },
  {
    name: "Claude web search is sent when turned on and its results show in the chat",
    async run(t) {
      const dir = t.dir("web", {});
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [
        { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "monaco 0.45 release" } },
        { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", title: "Monaco Editor", url: "https://example.com/monaco", encrypted_content: "x" }, { type: "web_search_result", title: "Release notes", url: "https://example.com/notes", encrypted_content: "y" }] },
        reply.text("It was released in 2023."),
      ] });
      const r = await t.page(async () => {
        app.updateConfig("aiWebSearch", true);
        await app.aiChat.send("when was monaco 0.45 released?");
        app.updateConfig("aiWebSearch", false);
        const card = [...document.querySelectorAll("#panel-ai .ai-tool")].find((c) => c.textContent.includes("Web search"));
        return { what: card?.querySelector(".ai-tool-what")?.textContent, state: card?.querySelector(".ai-tool-state")?.textContent, titles: [...(card?.querySelectorAll(".ai-web-title") || [])].map((n) => n.textContent), history: app.aiChat.history()[1].content.map((b) => b.type) };
      }, null, 40000);
      t.eq(r.what, "monaco 0.45 release");
      t.eq(r.state, "2 results");
      t.eq(r.titles, ["Monaco Editor", "Release notes"]);
      t.eq(r.history, ["server_tool_use", "web_search_tool_result", "text"]);
      const tools = t.ai.claudeRequests()[0].body.tools;
      t.ok(tools.some((x) => x.type === "web_search_20260209" && x.name === "web_search" && x.eager_input_streaming === undefined), JSON.stringify(tools.at(-1)));
    },
  },
  {
    name: "the AI guide opens with every section and its buttons lead to the right place",
    async run(t) {
      const dir = t.dir("guide", {});
      await fresh(t, dir, "ask");
      const r = await t.page(async () => {
        app.aiGuide.show();
        const sections = [...document.querySelectorAll("#panel-ai .ai-guide-sec .ai-guide-title")].map((n) => n.textContent);
        const open = document.querySelector("#panel-ai .ai-guide-sec[open] .ai-guide-title").textContent;
        const codes = [...document.querySelectorAll("#panel-ai .ai-guide-code code")].map((n) => n.textContent);
        [...document.querySelectorAll("#panel-ai .ai-guide-sec .gh-btn")].find((b) => b.textContent === "Open Models").click();
        await __t.until(() => app.aiConnect.isOpen(), 3000);
        const connections = app.aiConnect.isOpen();
        const guideClosed = !app.aiGuide.isOpen();
        app.aiConnect.close();
        return { sections, open, codes, connections, guideClosed };
      });
      t.eq(r.sections.length, 6);
      t.eq(r.open, "Claude with an API key");
      t.ok(r.codes.includes("/login") && r.codes.includes("sudo pacman -S ollama && sudo systemctl enable --now ollama"), JSON.stringify(r.codes));
      t.eq(r.connections, true);
      t.eq(r.guideClosed, true);
    },
  },
  {
    name: "a live Thinking… indicator with seconds shows until the first words arrive",
    async run(t) {
      const dir = t.dir("wait", {});
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("Here I am.")], wait: 2600 });
      const r = await t.page(async () => {
        const done = app.aiChat.send("slow please");
        await __t.until(() => document.querySelector("#panel-ai .ai-wait"), 3000);
        const label = document.querySelector("#panel-ai .ai-wait-text").textContent;
        await __t.until(() => /\ds$/.test(document.querySelector("#panel-ai .ai-wait-secs")?.textContent || ""), 4000);
        const secs = document.querySelector("#panel-ai .ai-wait-secs").textContent;
        await done;
        return { label, secs, gone: !document.querySelector("#panel-ai .ai-wait"), text: [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent };
      }, null, 40000);
      t.eq(r.label, "Thinking…");
      t.ok(/^[2-9]s$/.test(r.secs), r.secs);
      t.eq(r.gone, true);
      t.eq(r.text, "Here I am.");
    },
  },
  {
    name: "thinking depth reaches Gemini, OpenRouter and Ollama, with a fallback when a model rejects it",
    async run(t) {
      const dir = t.dir("depth", {});
      await fresh(t, dir, "ask");
      t.ai.state.gemini.push(
        (body) => body.generationConfig?.thinkingConfig?.thinkingLevel ? { status: 400, body: { error: { code: 400, message: "thinking_level is not supported for this model." } } } : { parts: [{ text: "fast gemini" }] },
        (body) => body.generationConfig?.thinkingConfig?.thinkingLevel ? { status: 400, body: { error: { code: 400, message: "thinking_level is not supported for this model." } } } : { parts: [{ text: "fast gemini" }] },
        (body) => ({ parts: [{ text: "again" }] }),
      );
      t.ai.state.openai.push({ content: "deep router" });
      t.ai.state.ollama.push({ content: "deep local" });
      const r = await t.page(async ({ key, url }) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        if (!(await app.ai.keyStatus("openrouter")).set) await app.ai.setKey("openrouter", key);
        app.updateConfig("aiThinking", "fast");
        app.ai.setModel("gemini", "gemini-test-flash");
        app.ai.setProvider("gemini");
        app.aiChat.newChat(true);
        await app.aiChat.send("hi");
        await app.aiChat.send("hi again");
        app.updateConfig("aiThinking", "deep");
        app.ai.setModel("openrouter", "test/coder:free");
        app.ai.setProvider("openrouter");
        await app.aiChat.send("think hard");
        app.updateConfig("ollamaUrl", url);
        app.ai.setModel("ollama", "qwen-test:latest");
        app.ai.setProvider("ollama");
        await app.aiChat.send("local");
        app.updateConfig("aiThinking", "balanced");
        app.ai.setProvider("claude");
        return [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].map((n) => n.textContent);
      }, { key: t.ai.key, url: t.ai.url }, 60000);
      t.eq(r.at(-1), "deep local");
      const g = t.ai.geminiRequests().map((q) => q.body.generationConfig?.thinkingConfig);
      t.eq(g[0], { includeThoughts: true, thinkingLevel: "low" });
      t.eq(g[1], { includeThoughts: true, thinkingBudget: 0 });
      t.eq(g[2], { includeThoughts: true, thinkingBudget: 0 });
      t.eq(t.ai.openaiRequests()[0].body.reasoning, { effort: "high" });
      t.eq(t.ai.ollamaRequests()[0].body.think, true);
    },
  },
  {
    name: "voice input records, shows a live meter, and Gemini's transcript lands in the box",
    async run(t) {
      const dir = t.dir("voice", {});
      await fresh(t, dir, "ask");
      t.ai.state.gemini.push((body) => {
        const audio = body.contents?.[0]?.parts?.find((p) => p.inlineData);
        return { parts: [{ text: audio && audio.inlineData.mimeType === "audio/wav" ? "merhaba dünya" : "NO AUDIO" }] };
      });
      t.ai.state.claude.push({ blocks: [reply.text("Selam!")] });
      const r = await t.page(async (key) => {
        if (!(await app.ai.keyStatus("gemini")).set) await app.ai.setKey("gemini", key);
        app.ai.setProvider("claude");
        app.aiChat.open();
        await __t.sleep(300);
        app.updateConfig("aiVoiceLang", "tr");
        let gain = 0.3;
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          await ctx.resume();
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          g.gain.value = gain;
          osc.connect(g);
          const dest = ctx.createMediaStreamDestination();
          g.connect(dest);
          osc.start();
          return dest.stream;
        };
        const input = document.querySelector("#panel-ai .ai-textarea");
        input.value = "";
        const mic = document.querySelector("#panel-ai .ai-mic");
        const idleTitle = mic.title;
        mic.click();
        await __t.until(() => mic.classList.contains("is-rec"), 4000);
        await __t.sleep(1300);
        const during = {
          placeholder: input.placeholder,
          field: document.querySelector("#panel-ai .ai-field").classList.contains("is-recording"),
          time: document.querySelector("#panel-ai .ai-rec .ai-mic-time")?.textContent,
          moving: [...document.querySelectorAll("#panel-ai .ai-rec .ai-mic-bars i")].some((b) => b.style.transform && b.style.transform !== "scaleY(0.15)"),
        };
        mic.click();
        await __t.until(() => input.value === "merhaba dünya", 15000);
        const after = { value: input.value, idle: mic.className === "ai-mic", focused: document.activeElement === input };
        gain = 0;
        input.value = "";
        mic.click();
        await __t.until(() => mic.classList.contains("is-rec"), 4000);
        await __t.sleep(900);
        mic.click();
        await __t.sleep(400);
        const silent = { value: input.value, toast: __t.lastToast() };
        app.updateConfig("aiVoiceLang", "auto");
        return { idleTitle, during, after, silent };
      }, t.ai.key, 60000);
      t.eq(r.idleTitle, "Speak instead of typing (Ctrl+M)");
      t.eq(r.during.placeholder, "Listening… speak now");
      t.eq(r.during.field, true);
      t.ok(/^0:0[1-2]$/.test(r.during.time), r.during.time);
      t.eq(r.during.moving, true);
      t.eq(r.after, { value: "merhaba dünya", idle: true, focused: true });
      t.eq(r.silent.value, "");
      t.ok(/No sound came from the microphone/.test(r.silent.toast), r.silent.toast);
      const reqs = t.ai.geminiRequests();
      t.eq(reqs.length, 1);
      const parts = reqs[0].body.contents[0].parts;
      t.eq(parts[0].inlineData.mimeType, "audio/wav");
      t.ok(parts[0].inlineData.data.length > 20000, String(parts[0].inlineData.data.length));
      t.ok(/in Turkish/.test(parts[1].text), parts[1].text);
      t.eq(reqs[0].body.tools, undefined);
      const raw = Buffer.from(parts[0].inlineData.data, "base64");
      t.eq(raw.toString("ascii", 0, 4) + raw.toString("ascii", 8, 12), "RIFFWAVE");
      t.eq(raw.readUInt32LE(24), 16000);
    },
  },
  {
    name: "files dropped on the AI panel or picked with the clip only join the chat",
    async run(t) {
      const dir = t.dir("attach", { "main.txt": "inside\n" });
      const out = t.dir("attach-out", { "notes.md": "outside notes 42\n" });
      fs.writeFileSync(path.join(out, "blob.bin"), Buffer.from([1, 2, 0, 3, 4]));
      fs.writeFileSync(path.join(out, "dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
      fs.mkdirSync(path.join(out, "sub"), { recursive: true });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push({ blocks: [reply.text("Got them")] });
      const r = await t.page(async (out) => {
        app.aiChat.open();
        await __t.sleep(300);
        const clip = document.querySelector("#panel-ai .ai-clip");
        const field = document.querySelector("#panel-ai .ai-field").getBoundingClientRect();
        const inAi = app.aiAttach.dropAt(field.left + field.width / 2, field.top + field.height / 2, true);
        const lit = document.querySelector("#panel-ai .ai-input").classList.contains("is-drop");
        app.aiAttach.dropAt(-1, -1, false);
        const ed = document.querySelector("#monaco-container").getBoundingClientRect();
        const inEditor = app.aiAttach.dropAt(ed.left + 20, ed.top + 20, true);
        await app.aiAttach.addPaths([out + "/notes.md", out + "/blob.bin", out + "/dot.png", out + "/sub"]);
        const pills = [...document.querySelectorAll("#panel-ai .ai-att")].map((p) => p.textContent.trim());
        const toasts = __t.toasts().join(" | ");
        const input = document.querySelector("#panel-ai .ai-textarea");
        input.value = "look";
        input.dispatchEvent(new Event("input"));
        document.querySelector("#panel-ai .ai-send").click();
        await __t.until(() => /Got them/.test(document.querySelector("#panel-ai .ai-log")?.textContent || ""), 8000);
        return { clip: !!clip && clip.title, inAi, lit, inEditor, pills, toasts };
      }, out);
      t.eq(r.clip, "Attach files or images");
      t.eq(r.inAi, true);
      t.eq(r.lit, true);
      t.eq(r.inEditor, false);
      t.eq(r.pills.length, 2, JSON.stringify(r.pills));
      t.ok(/not a text file/.test(r.toasts) && /Folders cannot be attached/.test(r.toasts), r.toasts);
      const body = JSON.stringify(t.ai.claudeRequests()[0].body.messages);
      t.ok(body.includes("outside notes 42") && body.includes("attached_file"), "file text sent");
      t.ok(body.includes("\"media_type\":\"image/png\""), "image sent");
      t.eq(fs.readdirSync(dir).sort().join(","), "main.txt");
    },
  },
];
