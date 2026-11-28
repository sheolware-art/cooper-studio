import http from "node:http";

const LOCAL = [{ name: "qwen2.5-coder:7b", size: 4.7e9 }, { name: "qwen2.5-coder:1.5b", size: 1e9 }, { name: "nomic-embed-text:latest", size: 2.7e8 }];

function fakeOllama() {
  const state = { answers: [], chats: [] };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const json = body ? JSON.parse(body) : null;
      const send = (code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
      if (req.url === "/api/version") return send(200, { version: "0.12.0" });
      if (req.url === "/api/tags") return send(200, { models: LOCAL });
      if (req.url === "/api/chat") {
        state.chats.push(json.model);
        const text = state.answers.shift() || "Hello from local Ollama";
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.write(JSON.stringify({ model: json.model, message: { role: "assistant", content: text }, done: false }) + "\n");
        res.write(JSON.stringify({ model: json.model, message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 10, eval_count: 3 }) + "\n");
        return res.end();
      }
      send(404, { error: "not found" });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, url: "http://127.0.0.1:" + server.address().port })));
}

async function fresh(t, dir, url) {
  await t.page(async ({ dir, key, url }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.updateConfig("ollamaUrl", url);
    app.ai.forgetModels("ollama");
    if (app.aiLocal.on()) app.aiLocal.disable();
    app.ai.setProvider("claude");
    app.ai.setModel("claude", "claude-opus-5-5");
    app.updateConfig("aiSuggestMode", "edits");
    app.updateConfig("codeSearchEngine", "openai");
    app.updateConfig("aiWebSearch", true);
    app.updateConfig("aiOfflineFallback", true);
    app.aiChat.setMode("full");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    return true;
  }, { dir, key: t.ai.key, url });
  t.ai.reset();
}

export default [
  {
    name: "offline mode moves the chat, Tab and code search to local models in one step, shows what is installed, and turning it off brings back the previous settings",
    async run(t) {
      const dir = t.dir("local-mode", { "m.py": "def add(a, b):\n    \n" });
      const o = await fakeOllama();
      await fresh(t, dir, o.url);
      o.state.answers.push("Local answer.", "return a + b");
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          const st = await app.aiLocal.status();
          out.status = { chat: [st.chat.model, st.chat.ok], tab: [st.tab.model, st.tab.ok], embed: [st.embed.model, st.embed.ok], on: st.on };
          const box = document.getElementById("ai-local-box");
          app.aiLocal.mount(box);
          await __t.until(() => /Chat and tasks/.test(box.textContent) && /Ollama is running/.test(box.textContent), 5000);
          out.box = box.textContent;
          [...box.querySelectorAll("button")].find((b) => b.textContent === "Turn offline mode on").click();
          await __t.until(() => app.aiLocal.on(), 5000);
          const c = app.config;
          out.on = { provider: c.aiProvider, model: c.ollamaModel, suggest: c.aiSuggestMode, tab: c.aiLocalTab, search: c.codeSearchEngine, web: c.aiWebSearch };
          app.aiChat.open();
          await app.aiChat.send("hello");
          out.answer = [...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join(" ");
          app.updateConfig("aiInlineSuggest", true);
          await app.openFile(dir + "/m.py");
          editor.focus();
          editor.setPosition({ lineNumber: 2, column: 5 });
          const before = app.aiComplete.stats().shown;
          app.aiComplete.trigger();
          await __t.until(() => app.aiComplete.stats().shown > before, 10000);
          app.updateConfig("aiInlineSuggest", false);
          app.aiLocal.disable();
          const d = app.config;
          out.off = { provider: d.aiProvider, suggest: d.aiSuggestMode, search: d.codeSearchEngine, web: d.aiWebSearch, on: app.aiLocal.on() };
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, dir, 40000);
      o.server.close();
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.status, { chat: ["qwen2.5-coder:7b", true], tab: ["qwen2.5-coder:1.5b", true], embed: ["nomic-embed-text:latest", true], on: false });
      t.ok(/Chat and tasks.*qwen2\.5-coder:7b/.test(r.box) && /Tab suggestions.*qwen2\.5-coder:1\.5b/.test(r.box) && /Code search/.test(r.box), r.box);
      t.eq(r.on, { provider: "ollama", model: "qwen2.5-coder:7b", suggest: "insert", tab: "qwen2.5-coder:1.5b", search: "ollama", web: false });
      t.ok(/Local answer\./.test(r.answer), r.answer);
      t.eq(o.state.chats, ["qwen2.5-coder:7b", "qwen2.5-coder:1.5b"]);
      t.eq(t.ai.claudeRequests().length, 0, "nothing went to the internet");
      t.eq(r.off, { provider: "claude", suggest: "edits", search: "openai", web: true, on: false });
    },
  },
  {
    name: "when the connection to the AI service drops, the local model answers instead and the chat says so; with the fallback off the error shows",
    async run(t) {
      const dir = t.dir("local-fallback", {});
      const o = await fakeOllama();
      await fresh(t, dir, o.url);
      t.ai.state.claude.push(...Array.from({ length: 8 }, () => (json, res) => res.socket.destroy()));
      o.state.answers.push("Answered offline.");
      const r = await t.page(async () => {
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("are you there?");
          out.notes = [...document.querySelectorAll("#panel-ai .ai-note")].map((n) => n.textContent);
          out.answer = [...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join(" ");
          app.updateConfig("aiOfflineFallback", false);
          app.aiChat.newChat(true);
          await app.aiChat.send("still there?");
          out.error = document.querySelector("#panel-ai .ai-error, #panel-ai .ai-tool-err, #panel-ai .ai-err")?.textContent || [...document.querySelectorAll("#panel-ai .ai-assistant, #panel-ai .ai-note")].map((n) => n.textContent).join(" ");
          app.updateConfig("aiOfflineFallback", true);
        } catch (e) { out.failure = String(e?.stack || e); }
        return out;
      }, null, 40000);
      o.server.close();
      t.eq(r.failure, undefined, JSON.stringify(r));
      t.ok(r.notes.some((n) => /No connection to the AI service .*answering with the local model qwen2\.5-coder:7b/.test(n)), JSON.stringify(r.notes));
      t.ok(/Answered offline\./.test(r.answer), r.answer);
      t.eq(o.state.chats, ["qwen2.5-coder:7b"]);
      t.ok(/Could not reach Claude|connection|reset|empty/i.test(r.error), r.error);
    },
  },
  {
    name: "local models are suggested by this computer's memory: offline mode picks a chat model that fits, keeps the models you already have, and the Ollama card marks the ones that need more memory",
    async run(t) {
      const dir = t.dir("local-memory", { "a.py": "x = 1\n" });
      const o = await fakeOllama();
      await fresh(t, dir, o.url);
      const r = await t.page(async () => {
        const out = {};
        try {
          out.tiers = [0, 7800, 11700, 16000, 32000].map((mb) => app.aiLocal.suggest(mb).chat);
          out.memory = (await app.ai.ollama.status()).memory_mb;
          const st = await app.aiLocal.status();
          out.suggested = app.aiLocal.SUGGESTED.chat;
          out.chat = st.chat.model;
          app.aiChat.connections();
          const card = () => document.querySelector('#panel-ai .ai-card[data-provider="ollama"]');
          await __t.until(() => card()?.querySelector(".ai-ollama-idea"), 10000);
          out.chips = [...card().querySelectorAll(".ai-ollama-idea")].map((c) => c.querySelector(".ai-ollama-name").textContent + (c.classList.contains("is-big") ? " big" : ""));
          out.bigNote = [...card().querySelectorAll(".ai-ollama-idea.is-big .ai-ollama-size")].map((x) => x.textContent)[0];
          out.memoryHint = /This computer has 16 GB of memory\./.test(card().textContent);
          app.aiConnect.close();
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 30000);
      o.server.close();
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.tiers, ["qwen3:8b", "qwen3:4b", "qwen3:4b", "qwen3:8b", "qwen3-coder:30b"]);
      t.eq(r.memory, 16384);
      t.eq(r.suggested, "qwen3:8b");
      t.eq(r.chat, "qwen2.5-coder:7b", "a chat model you already have is used instead of downloading the suggested one");
      t.eq(r.chips, ["qwen3:4b", "qwen3:8b", "qwen3-coder:30b big", "devstral:24b big", "gpt-oss:20b big"]);
      t.eq(r.bigNote, "19 GB · best for code, quick for its size · needs 30 GB memory");
      t.eq(r.memoryHint, true);
    },
  },
];
