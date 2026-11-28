import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

function fakeOAuthServer() {
  const log = { registered: [], authorize: [], token: [], mcpAuth: [] };
  const codes = new Map();
  const valid = new Set();
  let base = "";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const url = new URL(req.url, base);
      const json = (code, v, headers = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(v)); };
      if (url.pathname === "/mcp") {
        const auth = req.headers.authorization || "";
        log.mcpAuth.push(auth);
        if (!valid.has(auth.replace(/^Bearer /, ""))) return json(401, { error: "unauthorized" }, { "www-authenticate": 'Bearer resource_metadata="' + base + '/.well-known/oauth-protected-resource/mcp"' });
        const m = JSON.parse(body);
        if (m.id == null) { res.writeHead(202); return res.end(); }
        if (m.method === "initialize") return json(200, { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "secure-barn", version: "1.0" } } });
        if (m.method === "tools/list") return json(200, { jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "count_eggs", description: "Count eggs", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }] } });
        if (m.method === "tools/call") return json(200, { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "Secure barn has 9 eggs" }] } });
        return json(200, { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "nope" } });
      }
      if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return json(200, { resource: base + "/mcp", authorization_servers: [base + "/auth"], scopes_supported: ["hens:read"] });
      if (url.pathname === "/.well-known/oauth-authorization-server/auth") return json(200, { issuer: base + "/auth", authorization_endpoint: base + "/auth/authorize", token_endpoint: base + "/auth/token", registration_endpoint: base + "/auth/register", code_challenge_methods_supported: ["S256"] });
      if (url.pathname === "/auth/register" && req.method === "POST") {
        const r = JSON.parse(body);
        const id = "cooper-client-" + (log.registered.length + 1);
        log.registered.push({ id, ...r });
        return json(201, { client_id: id, redirect_uris: r.redirect_uris });
      }
      if (url.pathname === "/auth/authorize") {
        const p = Object.fromEntries(url.searchParams);
        log.authorize.push(p);
        const reg = log.registered.find((r) => r.id === p.client_id);
        if (!reg || !reg.redirect_uris.includes(p.redirect_uri) || p.code_challenge_method !== "S256" || !p.code_challenge) return json(400, { error: "invalid_request" });
        const code = "code-" + log.authorize.length;
        codes.set(code, p);
        res.writeHead(302, { location: p.redirect_uri + "?code=" + code + "&state=" + encodeURIComponent(p.state) });
        return res.end();
      }
      if (url.pathname === "/auth/token" && req.method === "POST") {
        const p = Object.fromEntries(new URLSearchParams(body));
        log.token.push(p);
        if (p.grant_type === "authorization_code") {
          const a = codes.get(p.code);
          const challenge = crypto.createHash("sha256").update(p.code_verifier || "").digest("base64url");
          if (!a || a.code_challenge !== challenge || a.redirect_uri !== p.redirect_uri || a.client_id !== p.client_id) return json(400, { error: "invalid_grant", error_description: "PKCE check failed" });
          valid.add("tok-1");
          return json(200, { access_token: "tok-1", refresh_token: "refresh-1", token_type: "Bearer", expires_in: 30 });
        }
        if (p.grant_type === "refresh_token" && p.refresh_token === "refresh-1") {
          valid.add("tok-2");
          return json(200, { access_token: "tok-2", token_type: "Bearer", expires_in: 3600 });
        }
        return json(400, { error: "invalid_grant" });
      }
      json(404, { error: "not found" });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => { base = "http://127.0.0.1:" + server.address().port; resolve({ server, log, base }); }));
}

async function withEnv(t, env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  await t.app.stop();
  await t.app.start();
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    await t.app.stop();
    await t.app.start();
  }
}

export default [
  {
    name: "a remote MCP server that asks for sign-in gets it through OAuth with dynamic registration and PKCE, the token stays in the keyring and is refreshed, and signing out asks again",
    async run(t) {
      const fake = await fakeOAuthServer();
      try {
        const r = await withEnv(t, { COOPER_OAUTH_TEST: "1" }, () => t.page(async ({ url }) => {
          const invoke = window.__TAURI__.core.invoke;
          const out = {};
          try {
            const file = await invoke("mcp_config_path");
            await app.fsx.writeText(file, JSON.stringify({ mcpServers: { barn: { url } } }));
            await app.mcp.load();
            out.before = app.mcp.servers()[0];
            app.addons.show("mcp-barn");
            const card = () => document.querySelector('#panel-addons .ai-card[data-provider="mcp-barn"]');
            await __t.until(() => /Sign in needed/.test(card()?.textContent || ""), 10000);
            out.button = [...card().querySelectorAll("button")].map((b) => b.textContent);
            const S = await app.mcp.signIn("barn");
            out.after = { status: S.status, tools: S.tools.map((x) => x.name), signedIn: S.signedIn };
            out.call = (await app.aiTools.execute("mcp__barn__count_eggs", {}, await app.aiTools.plan("mcp__barn__count_eggs", {}), {})).text;
            out.config = await app.fsx.readText(file);
            await app.mcp.signOut("barn");
            out.out = app.mcp.servers()[0].status;
            await app.fsx.writeText(file, JSON.stringify({ mcpServers: {} }));
            await app.mcp.load();
          } catch (e) { out.error = String(e?.message || e); }
          return out;
        }, { url: fake.base + "/mcp" }, 90000));
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.before.status, "signin");
        t.ok(r.button.includes("Sign in"), JSON.stringify(r.button));
        t.eq(r.after, { status: "ready", tools: ["count_eggs"], signedIn: true });
        t.eq(r.call, "Secure barn has 9 eggs");
        t.ok(!/tok-|refresh-1/.test(r.config), r.config);
        t.eq(r.out, "signin");
        const reg = fake.log.registered[0];
        t.eq(reg.client_name, "Cooper Studio");
        t.eq(reg.token_endpoint_auth_method, "none");
        t.eq(reg.application_type, "native", "a desktop app registers itself as native");
        t.ok(/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(reg.redirect_uris[0]), reg.redirect_uris[0]);
        const a = fake.log.authorize[0];
        t.eq([a.response_type, a.code_challenge_method, a.resource, a.scope], ["code", "S256", fake.base + "/mcp", "hens:read"]);
        t.eq(fake.log.token.map((x) => x.grant_type), ["authorization_code", "refresh_token"]);
        t.eq(fake.log.token[0].resource, fake.base + "/mcp");
        t.ok(fake.log.mcpAuth.includes("Bearer tok-2"), JSON.stringify(fake.log.mcpAuth));
        const store = path.join(path.dirname(t.downloads), "home");
        const leaked = [];
        const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && fs.statSync(p).size < 2e6 && /tok-2/.test(fs.readFileSync(p, "latin1")) && !/secret|token|key/i.test(p)) leaked.push(p); } };
        walk(store);
        t.eq(leaked, []);
      } finally {
        fake.server.close();
      }
    },
  },
];
