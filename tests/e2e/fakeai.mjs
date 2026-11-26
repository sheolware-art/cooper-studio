import http from "node:http";

export const GOOD_KEY = "sk-ant-test-cooper-123";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fake embeddings: words hashed into 64 dimensions, so texts that share words come out close.
export function fakeVector(text) {
  const v = new Array(64).fill(0);
  for (const w of String(text).toLowerCase().match(/[a-z0-9]{3,}/g) || []) {
    let h = 0;
    for (let i = 0; i < w.length; i++) h = (h * 31 + w.charCodeAt(i)) >>> 0;
    v[h % 64] += 1;
  }
  v[63] += 0.01;
  return v;
}

// A tiny static embedding model in the format of Model2Vec (WordPiece tokenizer + one F32 table), so
// the built-in code search can be tested without downloading the real one.
const STATIC_WORDS = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]", "add", "item", "items", "to", "the", "basket", "cart", "push", "total", "price", "export", "function", "login", "user", "password", "check", "name", "return", "body", "margin", "an", "at", "where", "is", "of", "src", "js", "css", "style", "##s", "##ed", "##ing", "a", "b", "it"];
export function staticModelFiles() {
  const dim = 32;
  const vocab = Object.fromEntries(STATIC_WORDS.map((w, i) => [w, i]));
  const data = new Float32Array(STATIC_WORDS.length * dim);
  STATIC_WORDS.forEach((w, i) => {
    let h = 7;
    for (const ch of w.replace(/^##/, "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    data[i * dim + (h % dim)] = 1;
    data[i * dim + ((h >>> 5) % dim)] += 0.5;
  });
  let header = JSON.stringify({ embeddings: { dtype: "F32", shape: [STATIC_WORDS.length, dim], data_offsets: [0, data.byteLength] } });
  while (header.length % 8) header += " ";
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(header.length));
  return {
    "config.json": Buffer.from(JSON.stringify({ normalize: true })),
    "tokenizer.json": Buffer.from(JSON.stringify({ version: "1.0", normalizer: { type: "BertNormalizer", lowercase: true }, pre_tokenizer: { type: "BertPreTokenizer" }, model: { type: "WordPiece", unk_token: "[UNK]", continuing_subword_prefix: "##", max_input_chars_per_word: 100, vocab } })),
    "model.safetensors": Buffer.concat([len, Buffer.from(header), Buffer.from(data.buffer)]),
  };
}

export const reply = {
  text: (text) => ({ type: "text", text }),
  think: (thinking, signature = "sig-" + Math.random().toString(36).slice(2)) => ({ type: "thinking", thinking, signature }),
  tool: (name, input, id = "toolu_" + Math.random().toString(36).slice(2, 10)) => ({ type: "tool_use", id, name, input }),
};

function sse(res, blocks, { stop, delay = 0, model = "claude-opus-5-5" } = {}) {
  const send = (type, data) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
  return (async () => {
    send("message_start", { message: { id: "msg_fake", type: "message", role: "assistant", model, content: [], usage: { input_tokens: 120, output_tokens: 1 } } });
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === "text") {
        send("content_block_start", { index: i, content_block: { type: "text", text: "" } });
        for (const piece of b.text.match(/.{1,7}/gs) || [""]) {
          send("content_block_delta", { index: i, delta: { type: "text_delta", text: piece } });
          if (delay) await sleep(delay);
        }
      } else if (b.type === "thinking") {
        send("content_block_start", { index: i, content_block: { type: "thinking", thinking: "" } });
        send("content_block_delta", { index: i, delta: { type: "thinking_delta", thinking: b.thinking } });
        send("content_block_delta", { index: i, delta: { type: "signature_delta", signature: b.signature } });
      } else if (b.type === "tool_use" || b.type === "server_tool_use") {
        send("content_block_start", { index: i, content_block: { type: b.type, id: b.id, name: b.name, input: {} } });
        const json = JSON.stringify(b.input);
        for (const piece of json.match(/.{1,9}/gs) || []) {
          send("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: piece } });
          if (delay) await sleep(delay);
        }
      } else {
        send("content_block_start", { index: i, content_block: b });
      }
      send("content_block_stop", { index: i });
    }
    const stopReason = stop || (blocks.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn");
    send("message_delta", { delta: { stop_reason: stopReason }, usage: { output_tokens: 42 } });
    send("message_stop", {});
    res.end();
  })();
}

export async function startFakeAI() {
  const state = {
    requests: [], claude: [], ollama: [], gemini: [], openai: [], speech: [], embeddings: [], staticDownloads: [],
    models: [{ name: "qwen-test:latest", size: 1 }],
    geminiModels: [
      { name: "models/gemini-test-flash", displayName: "Gemini Test Flash", description: "Fast test model.", supportedGenerationMethods: ["generateContent", "countTokens"] },
      { name: "models/gemini-test-embedding", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
      { name: "models/gemini-test-flash-tts", displayName: "TTS", supportedGenerationMethods: ["generateContent"] },
    ],
    openaiModels: [
      { id: "test/coder:free", name: "Test Coder (free)", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"], context_length: 128000 },
      { id: "test/big-model", name: "Test Big Model", pricing: { prompt: "0.000002", completion: "0.000008" }, supported_parameters: ["tools"] },
      { id: "text-embedding-test" },
    ],
  };

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const url = new URL(req.url, "http://x");
      let json = null;
      try { json = body ? JSON.parse(body) : null; } catch (_) {}
      state.requests.push({ method: req.method, path: url.pathname, headers: req.headers, body: json });
      const send = (code, value) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };

      const bearer = req.headers.authorization === "Bearer " + GOOD_KEY;
      const staticFile = url.pathname.match(/^\/static-model\/([\w.]+)$/);
      if (staticFile) {
        const file = staticModelFiles()[staticFile[1]];
        if (!file) return send(404, { error: "not found" });
        if (req.method === "GET") state.staticDownloads.push(staticFile[1]);
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": file.length });
        return res.end(req.method === "HEAD" ? undefined : file);
      }
      if (req.method === "POST" && /\/embeddings$/.test(url.pathname) && !url.pathname.startsWith("/v1beta/")) {
        if (!bearer) return send(401, { error: { message: "Incorrect API key provided", type: "invalid_request_error" } });
        const inputs = Array.isArray(json?.input) ? json.input : [json?.input];
        state.embeddings.push({ provider: "openai", model: json?.model, count: inputs.length });
        return send(200, { object: "list", model: json?.model, data: inputs.map((t, i) => ({ object: "embedding", index: i, embedding: fakeVector(t) })) });
      }
      if (url.pathname.startsWith("/v1beta/")) {
        if (req.headers["x-goog-api-key"] !== GOOD_KEY) return send(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } });
        if (req.method === "GET" && url.pathname === "/v1beta/models") return send(200, { models: state.geminiModels });
        const batch = url.pathname.match(/^\/v1beta\/models\/([^:]+):batchEmbedContents$/);
        if (req.method === "POST" && batch) {
          state.embeddings.push({ provider: "gemini", model: batch[1], count: (json?.requests || []).length, tasks: [...new Set((json?.requests || []).map((r) => r.taskType))] });
          return send(200, { embeddings: (json?.requests || []).map((r) => ({ values: fakeVector(r.content?.parts?.[0]?.text || "") })) });
        }
        const tts = url.pathname.match(/^\/v1beta\/models\/([^:]+):generateContent$/);
        if (req.method === "POST" && tts && json.generationConfig?.responseModalities?.includes("AUDIO")) {
          state.speech.push({ model: tts[1], text: json.contents?.[0]?.parts?.[0]?.text || "" });
          const pcm = Buffer.alloc(4800);
          for (let i = 0; i < 2400; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 6) * 8000), i * 2);
          return send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm.toString("base64") } }] } }] });
        }
        const m = url.pathname.match(/^\/v1beta\/models\/([^:]+):streamGenerateContent$/);
        if (req.method === "POST" && m) {
          if (!state.geminiModels.some((x) => x.name === "models/" + m[1])) return send(404, { error: { code: 404, message: "models/" + m[1] + " is not found" } });
          const step = state.gemini.shift();
          const out = typeof step === "function" ? step(json) : step || { parts: [{ text: "Hello from fake Gemini" }] };
          if (out.status) return send(out.status, out.body || { error: { message: "fake error" } });
          res.writeHead(200, { "content-type": "text/event-stream" });
          const chunk = (o) => res.write("data: " + JSON.stringify(o) + "\r\n\r\n");
          const parts = out.parts || [];
          parts.forEach((part, i) => chunk({ candidates: [{ content: { role: "model", parts: [part] }, ...(i === parts.length - 1 ? { finishReason: out.finish || "STOP", ...(out.grounding ? { groundingMetadata: { groundingChunks: out.grounding.map((g) => ({ web: g })) } } : {}) } : {}) }], ...(i === parts.length - 1 ? { usageMetadata: { promptTokenCount: 77, candidatesTokenCount: 11 } } : {}) }));
          return res.end();
        }
        return send(404, { error: { message: "not found" } });
      }

      const oa = url.pathname.match(/^(.*)\/(chat\/completions|models|key)$/);
      if (oa && !req.headers["x-api-key"] && url.pathname !== "/v1/models" || (oa && req.headers.authorization)) {
        if (!bearer && !oa[1].startsWith("/nokey")) return send(401, { error: { message: "Incorrect API key provided", type: "invalid_request_error" } });
        if (oa[2] === "key") return send(200, { data: { label: "test" } });
        if (oa[2] === "models") return send(200, { object: "list", data: state.openaiModels });
        const step = state.openai.shift();
        const out = typeof step === "function" ? step(json) : step || { content: "Hello from fake OpenAI" };
        if (out.status) return send(out.status, out.body || { error: { message: "fake error" } });
        res.writeHead(200, { "content-type": "text/event-stream" });
        const chunk = (delta, finish) => res.write("data: " + JSON.stringify({ id: "chatcmpl-x", object: "chat.completion.chunk", model: json.model, choices: [{ index: 0, delta, finish_reason: finish || null }] }) + "\n\n");
        if (out.reasoning) chunk({ role: "assistant", reasoning_content: out.reasoning });
        for (const piece of (out.content || "").match(/.{1,5}/gs) || []) chunk({ content: piece });
        (out.tool_calls || []).forEach((tc, i) => {
          const args = JSON.stringify(tc.arguments);
          chunk({ tool_calls: [{ index: i, id: tc.id || "call_" + i, type: "function", function: { name: tc.name, arguments: "" } }] });
          for (const piece of args.match(/.{1,6}/gs) || []) chunk({ tool_calls: [{ index: i, function: { arguments: piece } }] });
        });
        chunk({}, out.tool_calls?.length ? "tool_calls" : "stop");
        res.write("data: " + JSON.stringify({ id: "chatcmpl-x", choices: [], usage: { prompt_tokens: 33, completion_tokens: 7 } }) + "\n\n");
        res.write("data: [DONE]\n\n");
        return res.end();
      }

      if (url.pathname.startsWith("/v1/")) {
        if (req.headers["x-api-key"] !== GOOD_KEY) return send(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
        if (req.method === "GET" && url.pathname === "/v1/models") return send(200, { data: (state.claudeModels || ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"]).map((id) => ({ id })) });
        if (req.method === "POST" && url.pathname === "/v1/messages") {
          const step = state.claude.shift();
          if (typeof step === "function" && step.length === 2) return step(json, res);
          const out = typeof step === "function" ? step(json) : step || { blocks: [reply.text("Hello from fake Claude")] };
          if (out.status) return send(out.status, out.body || { type: "error", error: { message: "fake error" } });
          if (out.wait) await sleep(out.wait);
          res.writeHead(200, { "content-type": "text/event-stream" });
          return sse(res, out.blocks, out);
        }
        return send(404, { type: "error", error: { message: "not found" } });
      }

      if (req.method === "GET" && url.pathname === "/api/tags") return send(200, { models: state.models });
      if (req.method === "POST" && url.pathname === "/api/chat") {
        if (!state.models.some((m) => m.name === json?.model)) return send(404, { error: "model '" + json?.model + "' not found" });
        const step = state.ollama.shift();
        const out = typeof step === "function" ? step(json) : step || { content: "Hello from fake Ollama" };
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        const line = (o) => res.write(JSON.stringify({ model: json.model, ...o }) + "\n");
        for (const piece of (out.content || "").match(/.{1,6}/gs) || []) line({ message: { role: "assistant", content: piece }, done: false });
        if (out.tool_calls) line({ message: { role: "assistant", content: "", tool_calls: out.tool_calls }, done: false });
        line({ message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 50, eval_count: 9 });
        return res.end();
      }
      send(404, { error: "not found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port;
  return {
    url,
    key: GOOD_KEY,
    state,
    claudeRequests: () => state.requests.filter((r) => r.path === "/v1/messages"),
    ollamaRequests: () => state.requests.filter((r) => r.path === "/api/chat"),
    geminiRequests: () => state.requests.filter((r) => r.path.includes(":streamGenerateContent")),
    openaiRequests: () => state.requests.filter((r) => r.path.endsWith("/chat/completions")),
    reset() { state.embeddings.length = 0; state.speech.length = 0; state.requests.length = 0; state.claude.length = 0; state.ollama.length = 0; state.gemini.length = 0; state.openai.length = 0; },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
