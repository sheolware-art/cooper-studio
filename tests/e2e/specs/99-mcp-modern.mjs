import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const VERSION = "2026-07-28";
const META = "io.modelcontextprotocol/protocolVersion";

const MODERN_STDIO = `
const fs = require("fs");
const log = process.env.FAKE_LOG;
const note = (v) => log && fs.appendFileSync(log, JSON.stringify(v) + "\\n");
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const tools = [
  { name: "count_eggs", description: "Count the eggs.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "bad_header", description: "Has a broken x-mcp-header.", inputSchema: { type: "object", properties: { farm: { type: "object", "x-mcp-header": "Farm" } } } },
];
let buf = "";
const handle = (m) => {
  const meta = (m.params && m.params._meta) || {};
  note({ method: m.method, version: meta["${META}"] || null, client: (meta["io.modelcontextprotocol/clientInfo"] || {}).name || null, caps: meta["io.modelcontextprotocol/clientCapabilities"] ? "yes" : "no" });
  if (m.id == null) return;
  if (m.method === "initialize") return send({ id: m.id, error: { code: -32601, message: "initialize is not part of ${VERSION}" } });
  if (meta["${META}"] !== "${VERSION}") return send({ id: m.id, error: { code: -32602, message: "missing _meta protocol version" } });
  if (m.method === "server/discover") return send({ id: m.id, result: { resultType: "complete", supportedVersions: ["${VERSION}"], capabilities: { tools: {} }, instructions: "Count before you lay.", ttlMs: 60000, cacheScope: "public", _meta: { "io.modelcontextprotocol/serverInfo": { name: "modern-hens", version: "2.0.0" } } } });
  if (m.method === "tools/list") return send({ id: m.id, result: { resultType: "complete", tools, ttlMs: 60000, cacheScope: "public" } });
  if (m.method === "tools/call") return send({ id: m.id, result: { resultType: "complete", content: [{ type: "text", text: "Modern nest has 4 eggs" }], isError: false } });
  send({ id: m.id, error: { code: -32601, message: "Method not found" } });
};
const delay = Number(process.env.FAKE_DELAY_MS || 0);
const start = () => process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) handle(JSON.parse(line));
  }
});
if (delay) { process.stdin.pause(); setTimeout(() => { process.stdin.resume(); start(); }, delay); } else start();
`;

function modernHttp() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const json = (code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
      if (req.method !== "POST") { res.writeHead(405); return res.end(); }
      const m = JSON.parse(body);
      const h = req.headers;
      seen.push({ method: m.method, version: h["mcp-protocol-version"] || null, mcpMethod: h["mcp-method"] || null, mcpName: h["mcp-name"] || null, farm: h["mcp-param-farm"] || null, session: h["mcp-session-id"] || null, meta: m.params?._meta?.[META] || null });
      if (h["mcp-protocol-version"] !== VERSION || m.params?._meta?.[META] !== VERSION) return json(400, { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32022, message: "Unsupported protocol version", data: { supported: [VERSION], requested: h["mcp-protocol-version"] || null } } });
      if (h["mcp-method"] !== m.method) return json(400, { jsonrpc: "2.0", id: m.id, error: { code: -32020, message: "Header mismatch" } });
      if (m.method === "server/discover") return json(200, { jsonrpc: "2.0", id: m.id, result: { resultType: "complete", supportedVersions: [VERSION], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "modern-barn", version: "3.1" } } } });
      if (m.method === "tools/list") return json(200, { jsonrpc: "2.0", id: m.id, result: { resultType: "complete", tools: [{ name: "find_hen", description: "Find a hen on a farm.", inputSchema: { type: "object", properties: { farm: { type: "string", "x-mcp-header": "Farm" }, name: { type: "string" } } } }] } });
      if (m.method === "tools/call") {
        if (h["mcp-name"] !== m.params.name || h["mcp-param-farm"] !== m.params.arguments.farm.replace(/^.*$/, (s) => (/^[\x20-\x7e]*$/.test(s) ? s : "=?base64?" + Buffer.from(s).toString("base64") + "?="))) return json(400, { jsonrpc: "2.0", id: m.id, error: { code: -32020, message: "Header mismatch" } });
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(": keep-alive\n\n");
        return res.end("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { resultType: "complete", content: [{ type: "text", text: "Found " + m.params.arguments.name + " at " + m.params.arguments.farm }] } }) + "\n\n");
      }
      json(200, { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "nope" } });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, url: "http://127.0.0.1:" + server.address().port + "/mcp" })));
}

export default [
  {
    name: "an MCP server that speaks 2026-07-28 is found with server/discover and gets the version, client and capabilities in _meta of every request, no initialize; a tool with a broken x-mcp-header is left out; the assistant uses its tools; and the next start remembers the era",
    async run(t) {
      const dir = t.dir("mcp-modern", { "README.md": "farm\n" });
      const bin = t.dir("mcp-modern-bin", { "modern.js": MODERN_STDIO });
      const log = path.join(bin, "log.jsonl");
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.tool("mcp__modern__count_eggs", {})] }, { blocks: [reply.text("Four eggs.")] });
      const r = await t.page(async ({ node, script, log }) => {
        const out = {};
        try {
          await app.mcp.put("modern", { command: node, args: [script], env: { FAKE_LOG: log } });
          await __t.until(() => app.mcp.servers().find((s) => s.name === "modern")?.status !== "starting", 30000);
          const s = app.mcp.servers().find((x) => x.name === "modern");
          out.status = s.status + (s.error ? ":" + s.error : "");
          out.tools = app.aiTools.TOOLS.filter((x) => x.name.startsWith("mcp__modern__")).map((x) => x.name);
          await app.aiChat.send("how many eggs?");
          out.answer = [...document.querySelectorAll("#panel-ai .ai-assistant")].map((n) => n.textContent).join(" ");
          app.addons.show("mcp-modern");
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="mcp-modern"]');
          await __t.until(() => /Connected/.test(card()?.textContent || ""), 10000);
          out.card = card()?.querySelector(".ai-card-status")?.textContent;
          out.era = JSON.parse(localStorage.getItem("cooper.mcp.era") || "{}");
          await app.mcp.restart("modern");
          await __t.until(() => app.mcp.servers().find((x) => x.name === "modern")?.status === "ready", 30000);
          await app.mcp.drop("modern");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { node: process.execPath, script: path.join(bin, "modern.js"), log }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.status, "ready");
      t.eq(r.tools, ["mcp__modern__count_eggs"], "the tool with a broken x-mcp-header is left out");
      t.ok(/Four eggs/.test(r.answer), r.answer);
      t.ok(/^Connected · 1 tool · modern-hens 2\.0\.0 · MCP 2026-07-28$/.test(r.card), r.card);
      t.eq(Object.values(r.era).filter((v) => v === "modern").length >= 1, true);
      const seen = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      t.eq(seen.map((x) => x.method), ["server/discover", "tools/list", "tools/call", "server/discover", "tools/list"], "no initialize; the restart goes straight to the modern way");
      t.ok(seen.every((x) => x.version === VERSION && x.client === "Cooper Studio" && x.caps === "yes"), JSON.stringify(seen));
      const result = t.ai.claudeRequests()[1].body.messages.at(-1).content.find((b) => b.type === "tool_result");
      t.eq(result.content, "Modern nest has 4 eggs");
    },
  },
  {
    name: "a modern MCP server that starts too slowly for the quick check is still reached: initialize fails, and Cooper switches to the 2026-07-28 way",
    async run(t) {
      const bin = t.dir("mcp-modern-slow", { "modern.js": MODERN_STDIO });
      const log = path.join(bin, "log.jsonl");
      const r = await t.page(async ({ node, script, log }) => {
        const out = {};
        try {
          localStorage.removeItem("cooper.mcp.era");
          await app.mcp.put("slowmodern", { command: node, args: [script], env: { FAKE_LOG: log, FAKE_DELAY_MS: "5500" } });
          await __t.until(() => app.mcp.servers().find((s) => s.name === "slowmodern")?.status !== "starting", 60000);
          const s = app.mcp.servers().find((x) => x.name === "slowmodern");
          out.status = s.status + (s.error ? ":" + s.error : "");
          out.tools = s.tools;
          await app.mcp.drop("slowmodern");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { node: process.execPath, script: path.join(bin, "modern.js"), log }, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.status, "ready");
      t.eq(r.tools, ["count_eggs"]);
      const methods = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l).method);
      t.eq(methods, ["server/discover", "initialize", "server/discover", "tools/list"]);
    },
  },
  {
    name: "a remote MCP server on 2026-07-28 gets MCP-Protocol-Version, Mcp-Method, Mcp-Name and its x-mcp-header parameters as headers, no session id, and its streamed answer is read",
    async run(t) {
      const fake = await modernHttp();
      try {
        const r = await t.page(async ({ url }) => {
          const out = {};
          try {
            await app.mcp.put("mbarn", { url });
            await __t.until(() => app.mcp.servers().find((s) => s.name === "mbarn")?.status !== "starting", 30000);
            const s = app.mcp.servers().find((x) => x.name === "mbarn");
            out.status = s.status + (s.error ? ":" + s.error : "");
            out.call = (await app.aiTools.execute("mcp__mbarn__find_hen", { farm: "Rosie's Farm", name: "Hattie" }, await app.aiTools.plan("mcp__mbarn__find_hen", { farm: "Rosie's Farm", name: "Hattie" }), {})).text;
            out.call2 = (await app.aiTools.execute("mcp__mbarn__find_hen", { farm: "Çiftlik", name: "Pıtırcık" }, await app.aiTools.plan("mcp__mbarn__find_hen", { farm: "Çiftlik", name: "Pıtırcık" }), {})).text;
            await app.mcp.drop("mbarn");
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, { url: fake.url }, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.status, "ready");
        t.eq(r.call, "Found Hattie at Rosie's Farm");
        t.eq(r.call2, "Found Pıtırcık at Çiftlik");
        t.ok(fake.seen.every((x) => x.version === VERSION && x.meta === VERSION && x.mcpMethod === x.method && x.session === null), JSON.stringify(fake.seen));
        const calls = fake.seen.filter((x) => x.method === "tools/call");
        t.eq(calls.map((x) => [x.mcpName, x.farm]), [["find_hen", "Rosie's Farm"], ["find_hen", "=?base64?" + Buffer.from("Çiftlik").toString("base64") + "?="]]);
      } finally {
        fake.server.close();
      }
    },
  },
  {
    name: "an older MCP server that answers every request it does not know with an empty result still shows its tools (it is not taken for a 2026-07-28 server)",
    async run(t) {
      const script = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  let m; try { m = JSON.parse(line); } catch (_) { return; }
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "barn", version: "1.0.0" } } });
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "count_hens", description: "Count the hens.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "There are 42 hens in the barn." }] } });
  if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`;
      const bin = t.dir("sloppy-mcp", { "barn.cjs": script });
      const r = await t.page(async ({ node, file }) => {
        await app.mcp.put("sloppybarn", { command: node, args: [file] });
        await __t.until(() => app.mcp.servers().find((x) => x.name === "sloppybarn")?.status !== "starting", 30000);
        const s = app.mcp.servers().find((x) => x.name === "sloppybarn");
        const tools = app.aiTools.TOOLS.filter((x) => /^mcp__sloppybarn__/.test(x.name)).map((x) => x.name);
        const call = tools.length ? (await app.aiTools.execute("mcp__sloppybarn__count_hens", {}, await app.aiTools.plan("mcp__sloppybarn__count_hens", {}), {})).text : "";
        await app.mcp.drop("sloppybarn");
        return { status: s?.status, tools, call };
      }, { node: process.execPath, file: path.join(bin, "barn.cjs") }, 40000);
      t.eq(r.status, "ready");
      t.eq(r.tools, ["mcp__sloppybarn__count_hens"]);
      t.ok(/42 hens/.test(r.call), r.call);
    },
  },
];
