import http from "node:http";

const hostEnv = process.env.OLLAMA_HOST || "127.0.0.1:11434";
const i = hostEnv.lastIndexOf(":");
const host = hostEnv.slice(0, i);
const port = Number(hostEnv.slice(i + 1));
const models = new Map([["starter:1b", 800000000]]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const json = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (url.pathname === "/api/version") return json(200, { version: "0.99.1" });
  if (url.pathname === "/api/tags") return json(200, { models: [...models].map(([name, size]) => ({ name, model: name, size })) });
  if (url.pathname === "/api/delete" && req.method === "DELETE") {
    if (!models.delete(body.model)) return json(404, { error: "model not found" });
    return json(200, {});
  }
  if (url.pathname === "/api/create") {
    models.set(body.model, 2000);
    return json(200, { status: "success" });
  }
  if (url.pathname === "/api/pull") {
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    const line = (o) => res.write(JSON.stringify(o) + "\n");
    line({ status: "pulling manifest" });
    if (body.model === "missing") { line({ error: "pull model manifest: file does not exist" }); return res.end(); }
    for (const done of [0, 400, 1000]) { line({ status: "pulling sha256:aa", digest: "sha256:aa", total: 1000, completed: done }); await sleep(120); }
    line({ status: "verifying sha256 digest" });
    line({ status: "writing manifest" });
    line({ status: "success" });
    models.set(body.model, 1000);
    return res.end();
  }
  if (url.pathname === "/api/embed") {
    if (!models.has(body.model) && !models.has(body.model + ":latest")) return json(404, { error: "model \"" + body.model + "\" not found, try pulling it first" });
    const SAME = { password: "credential", credentials: "credential", secret: "credential", validated: "check", validate: "check", verify: "check", checks: "check", checking: "check" };
    const embeddings = (Array.isArray(body.input) ? body.input : [body.input]).map((text) => {
      const v = new Array(64).fill(0);
      for (let w of String(text).toLowerCase().split(/[^a-z]+/)) {
        if (!w || w === "search" || w === "document" || w === "query") continue;
        w = SAME[w] || w;
        let h = 0;
        for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % 64] += 1;
      }
      return v;
    });
    return json(200, { model: body.model, embeddings });
  }
  json(404, { error: "not found" });
});
server.listen(port, host);
process.on("SIGTERM", () => process.exit(0));
