import http from "node:http";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const TOOLS = `[
  { name: "count_eggs", description: "Count the eggs in the nest.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "lay_egg", description: "Lay one egg.", inputSchema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { color: { type: "string" } }, required: ["color"] } },
  { name: "broken", description: "Always fails.", inputSchema: { type: "object", properties: {} } },
]`;

export const FAKE_MCP = `
const fs = require("fs");
const log = process.env.FAKE_LOG;
const note = (v) => log && fs.appendFileSync(log, JSON.stringify(v) + "\\n");
let tools = ${TOOLS};
let roots = null, seq = 1000;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    note(m.method || ("reply:" + m.id));
    if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: "fake-hens", version: "9.9.9" } } });
    else if (m.method === "notifications/initialized") send({ id: ++seq, method: "roots/list" });
    else if (m.method === "tools/list") send({ id: m.id, result: { tools } });
    else if (m.method === "tools/call") {
      const n = m.params.name;
      if (n === "count_eggs") send({ id: m.id, result: { content: [{ type: "text", text: "There are 3 eggs in " + (roots && roots[0] ? roots[0].name : "no folder") }] } });
      else if (n === "lay_egg") {
        send({ id: m.id, result: { content: [{ type: "text", text: "Laid a " + m.params.arguments.color + " egg" }] } });
        if (!tools.some((t) => t.name === "hatch")) { tools = [...tools, { name: "hatch", description: "Hatch an egg.", inputSchema: { type: "object", properties: {} } }]; send({ method: "notifications/tools/list_changed" }); }
      }
      else if (n === "broken") send({ id: m.id, result: { isError: true, content: [{ type: "text", text: "The nest is empty" }] } });
      else send({ id: m.id, error: { code: -32602, message: "Unknown tool " + n } });
    } else if (m.id != null && m.result && m.result.roots) { roots = m.result.roots; note({ roots }); }
    else if (m.id != null && m.method) send({ id: m.id, error: { code: -32601, message: "Method not found: " + m.method } });
  }
});
process.stderr.write("fake mcp ready\\n");
`;

async function fresh(t, dir) {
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
}

function fakeHttp(token) {
  const tools = eval(TOOLS);
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      if (req.headers.authorization !== "Bearer " + token) { res.writeHead(401, { "content-type": "text/plain" }); res.end("bad token"); return; }
      const m = JSON.parse(body);
      seen.push({ method: m.method, session: req.headers["mcp-session-id"] || "" });
      if (m.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "barn-42" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "barn", version: "1.0" } } }));
        return;
      }
      if (req.headers["mcp-session-id"] !== "barn-42") { res.writeHead(400); res.end("no session"); return; }
      if (m.id == null) { res.writeHead(202); res.end(); return; }
      if (m.method === "tools/list") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools } })); return; }
      if (m.method === "tools/call") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } }) + "\n\n");
        res.end("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "Remote barn counted 7 eggs" }] } }) + "\n\n");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "nope" } }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, url: "http://127.0.0.1:" + server.address().port + "/mcp" })));
}

export default [
  {
    name: "a local MCP server is added from its command line: its tools reach the AI, read-only tools run at once, others ask first, errors and new tools come through, and off/remove take them away",
    async run(t) {
      const dir = t.dir("mcp-farm", { "README.md": "farm\n" });
      const bin = t.dir("mcp-bin", { "fake-mcp.js": FAKE_MCP });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("mcp__hens__count_eggs", {})] },
        { blocks: [reply.tool("mcp__hens__lay_egg", { color: "brown" })] },
        { blocks: [reply.tool("mcp__hens__broken", {})] },
        { blocks: [reply.text("Done with the hens.")] },
      );
      const r = await t.page(async ({ cmd, dir }) => {
        const out = {};
        const confirm = ui.confirm;
        const prompt = ui.prompt;
        try {
          ui.confirm = async (m) => { out.asked = out.asked || m; return true; };
          const S = await app.mcp.add(cmd, "hens");
          out.status = S?.status + ":" + (S?.error || "");
          out.servers = app.mcp.servers();
          const names = app.aiTools.TOOLS.map((x) => x.name);
          out.toolNames = names.filter((n) => n.startsWith("mcp__"));
          const lay = app.aiTools.TOOLS.find((x) => x.name === "mcp__hens__lay_egg");
          out.laySchema = lay?.input_schema;
          out.readOnly = [app.aiTools.readOnly("mcp__hens__count_eggs"), app.aiTools.readOnly("mcp__hens__lay_egg")];
          out.label = app.aiTools.label("mcp__hens__lay_egg");
          const done = app.aiChat.send("look after the hens");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.approval = document.querySelector("#panel-ai .ai-approve")?.closest(".ai-tool, .ai-card, div")?.textContent || "";
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await done;
          await __t.until(() => app.mcp.servers()[0]?.tools.includes("hatch"), 10000);
          out.afterChange = app.mcp.servers()[0].tools;
          await app.mcp.setEnabled("hens", false);
          out.offStatus = app.mcp.servers()[0]?.status;
          out.offTools = app.aiTools.TOOLS.filter((x) => x.name.startsWith("mcp__")).length;
          await app.mcp.setEnabled("hens", true);
          out.onTools = app.aiTools.TOOLS.filter((x) => x.name.startsWith("mcp__")).length;
          app.addons.show("mcp-hens");
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="mcp-hens"]');
          await __t.until(() => /Connected · 3 tools · fake-hens 9\.9\.9/.test(card()?.textContent || ""), 10000);
          out.card = card()?.querySelector(".ai-card-status")?.textContent;
          out.removed = await app.mcp.remove("hens");
          out.afterRemove = app.mcp.servers().length;
          out.config = JSON.parse(await app.fsx.readText(await window.__TAURI__.core.invoke("mcp_config_path")));
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          ui.confirm = confirm;
          ui.prompt = prompt;
        }
        return out;
      }, { cmd: JSON.stringify(process.execPath) + " " + JSON.stringify(path.join(bin, "fake-mcp.js")), dir }, 120000);
      t.eq(r.error, undefined, JSON.stringify(r).slice(0, 600));
      t.eq(r.status, "ready:");
      t.ok(/Cooper will run this program on this computer/.test(r.asked) && /fake-mcp\.js/.test(r.asked), r.asked);
      t.eq(r.toolNames, ["mcp__hens__count_eggs", "mcp__hens__lay_egg", "mcp__hens__broken"]);
      t.eq(r.laySchema, { type: "object", properties: { color: { type: "string" } }, required: ["color"] });
      t.eq(r.readOnly, [true, false]);
      t.eq(r.label, "hens · lay_egg");
      const reqs = t.ai.claudeRequests();
      t.ok(reqs[0].body.tools.some((x) => x.name === "mcp__hens__count_eggs" && /\[hens MCP\]/.test(x.description)), "tools sent to Claude");
      const results = reqs.slice(1).map((q) => q.body.messages[q.body.messages.length - 1].content[0]);
      t.eq(results[0].content, "There are 3 eggs in " + path.basename(dir));
      t.ok(!results[0].is_error);
      t.eq(results[1].content, "Laid a brown egg");
      t.eq(results[2].is_error, true);
      t.ok(/The nest is empty/.test(results[2].content), results[2].content);
      t.eq(r.afterChange, ["count_eggs", "lay_egg", "broken", "hatch"]);
      t.eq(r.offStatus, "off");
      t.eq(r.offTools, 0);
      t.eq(r.onTools, 3);
      t.ok(/Connected · 3 tools · fake-hens 9\.9\.9/.test(r.card), r.card);
      t.eq(r.removed, true);
      t.eq(r.afterRemove, 0);
      t.eq(r.config, { mcpServers: {} });
    },
  },
  {
    name: "a remote MCP server over https-style HTTP keeps its session, sends the token from mcp.json and reads answers from an event stream; a server that will not start says why",
    async run(t) {
      const fake = await fakeHttp("hen-secret");
      try {
        const r = await t.page(async ({ url }) => {
          const invoke = window.__TAURI__.core.invoke;
          const out = {};
          try {
            const file = await invoke("mcp_config_path");
            await app.fsx.writeText(file, JSON.stringify({ mcpServers: { barn: { url, headers: { Authorization: "Bearer hen-secret" } }, nope: { command: "cooper-no-such-mcp-server" }, badtoken: { url, headers: { Authorization: "Bearer wrong" } }, web: { url: "http://example.com/mcp" } } }));
            await app.mcp.load();
            out.servers = Object.fromEntries(app.mcp.servers().map((s) => [s.name, s.status + (s.error ? ":" + s.error : "")]));
            out.tools = app.aiTools.TOOLS.filter((x) => x.name.startsWith("mcp__barn__")).map((x) => x.name);
            out.call = await app.aiTools.execute("mcp__barn__count_eggs", {}, app.aiTools.plan ? await app.aiTools.plan("mcp__barn__count_eggs", {}) : null, {});
            await app.fsx.writeText(file, JSON.stringify({ mcpServers: {} }));
            await app.mcp.load();
            out.after = app.mcp.servers().length;
          } catch (e) {
            out.error = String(e?.message || e);
          }
          return out;
        }, { url: fake.url }, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.servers.barn, "ready");
        t.ok(/could not start|No such file|not found/i.test(r.servers.nope), r.servers.nope);
        t.ok(/401/.test(r.servers.badtoken), r.servers.badtoken);
        t.ok(/must use https/.test(r.servers.web), r.servers.web);
        t.eq(r.tools, ["mcp__barn__count_eggs", "mcp__barn__lay_egg", "mcp__barn__broken"]);
        t.eq(r.call.text, "Remote barn counted 7 eggs");
        t.eq(r.after, 0);
        const barn = fake.seen.filter((x) => x.method !== "initialize" && x.method !== "server/discover");
        t.ok(barn.length >= 3 && barn.every((x) => x.session === "barn-42"), JSON.stringify(fake.seen));
      } finally {
        fake.server.close();
      }
    },
  },
  {
    name: "the command line typed into Add server is split like a shell would, and the name is guessed from the package",
    async run(t) {
      const r = await t.page(async () => ({
        words: app.mcp._words(`npx -y "@scope/my server" --root '/tmp/a b' ""`),
        names: [
          app.mcp._name({ command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/x"] }),
          app.mcp._name({ command: "uvx", args: ["mcp-server-git"] }),
          app.mcp._name({ command: "npx", args: ["-y", "figma-developer-mcp@latest"] }),
          app.mcp._name({ url: "https://mcp.linear.app/sse" }),
        ],
      }), null, 10000);
      t.eq(r.words, ["npx", "-y", "@scope/my server", "--root", "/tmp/a b", ""]);
      t.eq(r.names, ["filesystem", "git", "figma-developer", "linear"]);
    },
  },
];
