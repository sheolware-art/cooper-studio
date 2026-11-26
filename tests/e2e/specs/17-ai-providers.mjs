import fs from "node:fs";
import path from "node:path";

async function fresh(t, dir) {
  await t.page(async (dir) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    app.ai.setProvider("claude");
    app.aiChat.setMode("edits");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    return true;
  }, dir);
  t.ai.reset();
}

const restore = async (t) => t.page(async () => {
  app.ai.setProvider("claude");
  app.aiChat.setMode("ask");
  app.aiChat.newChat(true);
  return true;
});

export default [
  {
    name: "the connections screen groups every way to connect and marks the one in use",
    async run(t) {
      const dir = t.dir("screen", {});
      await fresh(t, dir);
      const r = await t.page(async () => {
        app.aiChat.connections();
        await __t.until(() => document.querySelectorAll(".ai-sheet .ai-card").length >= 10, 8000);
        await __t.until(() => !/Looking for/.test(document.querySelector(".ai-sheet").textContent), 15000);
        const sheet = document.querySelector(".ai-sheet");
        const out = {
          sections: [...sheet.querySelectorAll(".ai-section-title")].map((n) => n.textContent),
          cards: [...sheet.querySelectorAll(".ai-card .ai-card-title")].map((n) => n.textContent),
          logos: [...sheet.querySelectorAll(".ai-card")].filter((c) => c.querySelector(".ai-card-head .ai-logo")).map((c) => c.querySelector(".ai-card-title").textContent),
          current: sheet.querySelector(".ai-card.is-current .ai-card-title")?.textContent,
          ollama: sheet.querySelector('.ai-card[data-provider="ollama"] .ai-card-status')?.textContent,
          hidden: getComputedStyle(document.querySelector("#panel-ai .ai-input")).visibility,
        };
        app.aiConnect.close();
        out.closed = !document.querySelector(".ai-sheet");
        return out;
      }, null, 40000);
      t.eq(r.sections, ["AI models", "On this computer", "Custom"]);
      t.ok(!r.cards.includes("Claude plan (Pro or Max)"), "no Claude plan card in the AI panel");
      for (const name of ["Claude", "Gemini", "OpenRouter", "Groq", "OpenAI", "DeepSeek", "Mistral", "Grok (xAI)", "Ollama", "LM Studio"]) t.ok(r.cards.includes(name), name + " card");
      const providers = ["Claude", "Gemini", "OpenAI", "Grok (xAI)", "DeepSeek", "Mistral", "OpenRouter", "Groq", "Ollama", "LM Studio"];
      t.eq(r.cards.filter((n) => providers.includes(n)), providers);
      t.eq(r.logos.filter((n) => providers.includes(n)), providers);
      t.eq(r.current, "Claude");
      t.ok(/^Ollama is (running|not installed|installed.* but not running)/.test(r.ollama), r.ollama);
      t.eq(r.hidden, "hidden");
      t.eq(r.closed, true);
    },
  },
  {
    name: "Gemini connects with a key, lists its chat models and edits a file through tool calls",
    async run(t) {
      const dir = t.dir("gemini", { "hello.txt": "hello\n" });
      await fresh(t, dir);
      t.ai.state.gemini.push(
        { parts: [{ text: "Planning.", thought: true }, { text: "I will update it." }, { functionCall: { name: "edit_file", args: { path: "hello.txt", old_str: "hello", new_str: "hello gemini" } }, thoughtSignature: "gsig-1" }] },
        { parts: [{ text: "Updated hello.txt." }] },
      );
      const r = await t.page(async (key) => {
        const done = app.aiConnect.keyDialog("gemini");
        await __t.until(() => document.querySelector(".gh-modal .gh-token"), 4000);
        const steps = [...document.querySelectorAll(".gh-modal .ai-steps li")].length;
        const field = document.querySelector(".gh-modal .gh-token");
        field.value = "AIza-wrong";
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await __t.until(() => document.querySelector(".gh-modal .gh-error")?.textContent, 15000);
        const wrong = document.querySelector(".gh-modal .gh-error").textContent;
        field.value = key;
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await __t.until(() => document.querySelector(".gh-modal .ai-model-row"), 15000);
        const models = [...document.querySelectorAll(".gh-modal .ai-model-row .gh-repo-name")].map((n) => n.textContent);
        document.querySelector(".gh-modal .ai-model-row").click();
        await done;
        const label = document.querySelector("#panel-ai .ai-model .ai-pill-text").textContent;
        await app.aiChat.send("add gemini to the greeting");
        return { steps, wrong, models, label, provider: app.ai.settings().provider, model: app.ai.settings().model, last: [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent, think: document.querySelector("#panel-ai .ai-think-text")?.textContent };
      }, t.ai.key, 60000);
      t.eq(r.steps, 3);
      t.ok(/did not accept/.test(r.wrong), r.wrong);
      t.eq(r.models, ["Gemini Test Flash"]);
      t.eq(r.provider, "gemini");
      t.eq(r.model, "gemini-test-flash");
      t.eq(r.label, "Gemini · gemini-test-flash");
      t.eq(r.last, "Updated hello.txt.");
      t.eq(r.think, "Planning.");
      t.eq(fs.readFileSync(path.join(dir, "hello.txt"), "utf8"), "hello gemini\n");
      const [first, second] = t.ai.geminiRequests();
      t.eq(first.headers["x-goog-api-key"], t.ai.key);
      t.ok(first.body.tools[0].functionDeclarations.length >= 10, "tools sent");
      t.ok(!JSON.stringify(first.body.tools).includes("additionalProperties"), "schema cleaned");
      t.eq(first.body.systemInstruction.parts[0].text.startsWith("You are the coding assistant built into Cooper Studio"), true);
      const call = second.body.contents[1].parts.find((p) => p.functionCall);
      t.eq(call.thoughtSignature, "gsig-1");
      const resp = second.body.contents[2].parts[0].functionResponse;
      t.eq(resp.name, "edit_file");
      t.ok(/Edited hello.txt/.test(resp.response.result), JSON.stringify(resp));
      await restore(t);
    },
  },
  {
    name: "an OpenAI-compatible provider streams tool calls and marks free models",
    async run(t) {
      const dir = t.dir("openrouter", { "app.py": "print('hi')\n" });
      await fresh(t, dir);
      t.ai.state.openai.push(
        { reasoning: "check file", content: "Reading it.", tool_calls: [{ id: "call_a", name: "read_file", arguments: { path: "app.py" } }] },
        { content: "It prints hi." },
      );
      const r = await t.page(async (key) => {
        const done = app.aiConnect.keyDialog("openrouter");
        await __t.until(() => document.querySelector(".gh-modal .gh-token"), 4000);
        document.querySelector(".gh-modal .gh-token").value = key;
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await __t.until(() => document.querySelector(".gh-modal .ai-model-row"), 15000);
        const rows = [...document.querySelectorAll(".gh-modal .ai-model-row")].map((row) => ({ name: row.querySelector(".gh-repo-name").textContent, free: !!row.querySelector(".is-free") }));
        [...document.querySelectorAll(".gh-modal .ai-model-row")].find((row) => row.textContent.includes("Test Coder")).click();
        await done;
        await app.aiChat.send("what does app.py do?");
        return { rows, model: app.ai.settings().model, last: [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent };
      }, t.ai.key, 60000);
      t.eq(r.rows, [{ name: "Test Big Model", free: false }, { name: "Test Coder (free)", free: true }]);
      t.eq(r.model, "test/coder:free");
      t.eq(r.last, "It prints hi.");
      const reqs = t.ai.openaiRequests();
      t.eq(reqs[0].path, "/api/v1/chat/completions");
      t.eq(reqs[0].headers.authorization, "Bearer " + t.ai.key);
      t.eq(reqs[0].headers["x-title"], "Cooper Studio");
      t.eq(reqs[0].body.tools[0].type, "function");
      const msgs = reqs[1].body.messages;
      t.eq(msgs[0].role, "system");
      t.eq(msgs[2].tool_calls[0].id, "call_a");
      t.eq(JSON.parse(msgs[2].tool_calls[0].function.arguments), { path: "app.py" });
      t.eq(msgs[3].role, "tool");
      t.eq(msgs[3].tool_call_id, "call_a");
      t.ok(msgs[3].content.includes("1\tprint('hi')"), msgs[3].content);
      await restore(t);
    },
  },
  {
    name: "a custom OpenAI-compatible server can be added, used and removed",
    async run(t) {
      const dir = t.dir("custom", {});
      await fresh(t, dir);
      t.ai.state.openai.push({ content: "Hi from my server." });
      const r = await t.page(async (base) => {
        const done = app.aiConnect.customDialog();
        await __t.until(() => document.querySelectorAll(".gh-modal input.modal-field").length === 3, 4000);
        const [name, url] = document.querySelectorAll(".gh-modal input.modal-field");
        name.value = "Home Box";
        url.value = base + "/nokey/v1";
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await __t.until(() => document.querySelector(".gh-modal .ai-model-row"), 15000);
        [...document.querySelectorAll(".gh-modal .ai-model-row")][0].click();
        await done;
        const provider = app.ai.settings().provider;
        await app.aiChat.send("hello");
        const last = [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent;
        const listed = (await app.ai.providers(true)).filter((p) => p.custom).map((p) => p.name);
        await app.ai.removeCustom(provider);
        const after = (await app.ai.providers(true)).filter((p) => p.custom).length;
        return { provider, last, listed, after };
      }, t.ai.url, 60000);
      t.eq(r.provider, "custom-home-box");
      t.eq(r.last, "Hi from my server.");
      t.eq(r.listed, ["Home Box"]);
      t.eq(r.after, 0);
      t.eq(t.ai.openaiRequests()[0].path, "/nokey/v1/chat/completions");
      await restore(t);
    },
  },
  {
    name: "a custom service can speak the Claude or the Gemini API: the dialog asks for the format, models come from the right place, chats go out in that format, and it survives a restart",
    async run(t) {
      const dir = t.dir("custom-kinds", {});
      await fresh(t, dir);
      const add = (base, key, kind, label) => t.page(async ({ base, key, kind, label }) => {
        const done = app.aiConnect.customDialog();
        await __t.until(() => document.querySelector(".gh-modal select.ai-kind"), 4000);
        const [name, url, secret] = document.querySelectorAll(".gh-modal input.modal-field");
        const sel = document.querySelector(".gh-modal select.ai-kind");
        const options = [...sel.options].map((o) => o.value);
        sel.value = kind;
        sel.dispatchEvent(new Event("change"));
        const placeholder = url.placeholder;
        name.value = label;
        url.value = base;
        secret.value = key;
        document.querySelector(".gh-modal .modal-btn.primary").click();
        await __t.until(() => document.querySelector(".gh-modal .ai-model-row") || /error|not|could/i.test(document.querySelector(".gh-modal .gh-error, .gh-modal .modal-error")?.textContent || ""), 15000);
        const models = [...document.querySelectorAll(".gh-modal .ai-model-row")].map((r) => r.textContent.trim());
        document.querySelector(".gh-modal .ai-model-row")?.click();
        await done;
        return { options, placeholder, models, provider: app.ai.settings().provider, kind: app.ai.settings().kind, error: document.querySelector(".gh-modal .gh-error, .gh-modal .modal-error")?.textContent || "" };
      }, { base, key, kind, label }, 40000);
      const chat = (text) => t.page(async (text) => {
        app.aiChat.newChat(true);
        await app.aiChat.send(text);
        return [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent;
      }, text, 30000);

      const lala = await add(t.ai.url, t.ai.key, "anthropic", "Lala Claude");
      t.eq(lala.options, ["openai", "anthropic", "gemini"], "three formats to pick from");
      t.eq(lala.placeholder, "https://example.com", "the address hint follows the format");
      t.eq(lala.kind, "anthropic", JSON.stringify(lala));
      t.ok(lala.models.some((m) => /claude-opus-5-5/.test(m)), "models come from /v1/models: " + JSON.stringify(lala.models));
      t.ai.state.claude.push({ blocks: [{ type: "text", text: "Hi from Lala." }] });
      t.eq(await chat("hello lala"), "Hi from Lala.");
      const req = t.ai.claudeRequests().pop();
      t.eq(req.headers["x-api-key"], t.ai.key, "it sends the key the Claude way");
      t.eq(req.body.output_config, undefined, "and leaves out Claude-only extras");

      const gem = await add(t.ai.url, t.ai.key, "gemini", "Lala Gemini");
      t.eq(gem.kind, "gemini", JSON.stringify(gem));
      t.ok(gem.models.some((m) => /Gemini Test Flash/.test(m)) && !gem.models.some((m) => /Embedding/.test(m)), "chat models only: " + JSON.stringify(gem.models));
      t.ai.state.gemini.push({ parts: [{ text: "Hi from Lala Gemini." }] });
      t.eq(await chat("hello gemini lala"), "Hi from Lala Gemini.");
      t.ok(t.ai.state.requests.some((r) => /^\/v1beta\/models\/gemini-test-flash:streamGenerateContent$/.test(r.path) && r.headers["x-goog-api-key"] === t.ai.key), "it streams the Gemini way");

      await t.app.stop();
      await t.app.start();
      const after = await t.page(async () => { const list = await app.ai.providers(true); return { kinds: list.filter((p) => p.custom).map((p) => p.name + ":" + p.kind), now: app.ai.settings().kind }; });
      t.eq(after.kinds.sort(), ["Lala Claude:anthropic", "Lala Gemini:gemini"], "the formats are kept");
      t.eq(after.now, "gemini", "and used right after a restart");
      await t.page(async (key) => { for (const p of (await app.ai.providers(true)).filter((x) => x.custom)) await app.ai.removeCustom(p.id); if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key); app.ai.setProvider("claude"); return true; }, t.ai.key);
      await restore(t);
    },
  },
  {
    name: "a broken saved model is cleaned up and an unreachable Ollama explains what to do",
    async run(t) {
      const dir = t.dir("junk", {});
      await fresh(t, dir);
      const r = await t.page(async () => {
        app.updateConfig("ollamaUrl", "http://127.0.0.1:9");
        app.updateConfig("ollamaModel", "Loading…");
        await app.ai.providers(true);
        app.ai.setProvider("ollama");
        app.aiChat.newChat(true);
        await __t.until(() => /not running/.test(document.querySelector("#panel-ai .ai-empty")?.textContent || ""), 15000);
        const out = {
          saved: app.config.ollamaModel,
          pill: document.querySelector("#panel-ai .ai-model .ai-pill-text").textContent,
          title: document.querySelector("#panel-ai .ai-empty-title").textContent,
          buttons: [...document.querySelectorAll("#panel-ai .ai-empty .ai-idea")].map((b) => b.textContent),
        };
        document.querySelector("#panel-ai .ai-empty .ai-idea.is-primary").click();
        await __t.sleep(200);
        out.after = { provider: app.ai.settings().provider, title: document.querySelector("#panel-ai .ai-empty-title")?.textContent };
        return out;
      }, null, 40000);
      t.eq(r.saved, "");
      t.eq(r.pill, "Ollama");
      t.eq(r.title, "Ollama is not running");
      t.eq(r.buttons, ["Use Claude instead", "Check again", "Get Ollama", "See all ways to connect…"]);
      t.eq(r.after, { provider: "claude", title: "Ask Claude Opus 5.5" });
      await restore(t);
    },
  },
  {
    name: "switching provider starts a fresh chat",
    async run(t) {
      const dir = t.dir("switch", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [{ type: "text", text: "from claude" }] });
      t.ai.state.ollama.push({ content: "from ollama" });
      const r = await t.page(async (url) => {
        await app.aiChat.send("one");
        const before = app.aiChat.history().length;
        app.updateConfig("ollamaUrl", url);
        app.ai.setModel("ollama", "qwen-test:latest");
        app.ai.setProvider("ollama");
        await app.aiChat.send("two");
        const out = { before, after: app.aiChat.history().length, note: document.querySelector("#panel-ai .ai-divider")?.textContent, bubbles: document.querySelectorAll("#panel-ai .ai-user").length };
        return out;
      }, t.ai.url, 40000);
      t.eq(r.before, 2);
      t.eq(r.after, 2);
      t.eq(r.bubbles, 1);
      t.ok(/New chat with qwen-test · Ollama/.test(r.note), r.note);
      await restore(t);
    },
  },
];
