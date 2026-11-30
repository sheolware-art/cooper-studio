(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const MODERN = "2026-07-28";
  const LEGACY = "2025-06-18";
  const PROBE_MS = 4000;
  const ERA_KEY = "cooper.mcp.era";
  const MODERN_ERRORS = new Set([-32020, -32021, -32022]);
  let clientVersion = "0.9.0";
  try { TA()?.app?.getVersion?.().then((v) => { if (v) clientVersion = v; }).catch(() => {}); } catch (_) {}
  const client = () => ({ name: "Cooper Studio", version: clientVersion });
  const modernMeta = () => ({ "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": client() });

  function eraKey(def) {
    if (def.url) { try { const u = new URL(def.url); return "url:" + u.origin + u.pathname; } catch (_) { return "url:" + def.url; } }
    return "cmd:" + [def.command, ...(def.args || [])].map(String).join("\u0000");
  }
  function savedEra(def) { try { return (JSON.parse(localStorage.getItem(ERA_KEY)) || {})[eraKey(def)] || ""; } catch (_) { return ""; } }
  function saveEra(def, era) {
    try {
      const all = JSON.parse(localStorage.getItem(ERA_KEY)) || {};
      if (era) all[eraKey(def)] = era; else delete all[eraKey(def)];
      localStorage.setItem(ERA_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  function headerValue(v) {
    const s = String(v);
    if (/^[\x20-\x7e]*$/.test(s) && s === s.trim() && !/^=\?base64\?/i.test(s)) return s;
    return "=?base64?" + btoa(String.fromCharCode(...new TextEncoder().encode(s))) + "?=";
  }

  function headersFor(S, method, params) {
    const h = { ...(S.def.headers || {}) };
    h["MCP-Protocol-Version"] = MODERN;
    if (method) h["Mcp-Method"] = method;
    const name = method === "tools/call" || method === "prompts/get" ? params?.name : method === "resources/read" ? params?.uri : null;
    if (name != null) h["Mcp-Name"] = headerValue(name);
    if (method === "tools/call") {
      const tool = S.tools.find((t) => t.name === params?.name);
      for (const [prop, spec] of Object.entries(tool?.inputSchema?.properties || {})) {
        const header = spec?.["x-mcp-header"];
        const v = params?.arguments?.[prop];
        if (typeof header === "string" && v != null && ["string", "number", "boolean"].includes(typeof v)) h["Mcp-Param-" + header] = headerValue(v);
      }
    }
    return h;
  }

  function headersOk(tool) {
    for (const [prop, spec] of Object.entries(tool?.inputSchema?.properties || {})) {
      if (spec?.["x-mcp-header"] === undefined) continue;
      const h = spec["x-mcp-header"];
      if (typeof h !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(h) || !["string", "number", "integer", "boolean"].includes(spec.type)) {
        console.warn("[Cooper] MCP tool " + tool.name + " left out: its x-mcp-header on " + prop + " is not valid");
        return false;
      }
    }
    return true;
  }
  const NAME_OK = /^[A-Za-z0-9][\w.-]{0,40}$/;
  const state = { servers: new Map(), byTool: new Map(), path: null, section: null, loading: null, configError: "", added: new Map() };

  const clean = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_");
  const root = () => window.app.explorer?.root?.() || "";

  function toolName(server, tool) {
    let name = "mcp__" + clean(server) + "__" + clean(tool);
    if (name.length > 64) name = name.slice(0, 55) + "_" + Math.abs([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36).slice(0, 8);
    return name;
  }

  function schema(s) {
    if (!s || typeof s !== "object" || s.type !== "object") return { type: "object", properties: {} };
    const out = { ...s };
    delete out.$schema;
    if (!out.properties) out.properties = {};
    return out;
  }

  function shellWords(line) {
    const out = [];
    let cur = "", quote = null, any = false;
    for (const ch of String(line).trim()) {
      if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
      if (ch === "\"" || ch === "'") { quote = ch; any = true; continue; }
      if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ""; any = false; continue; }
      cur += ch;
    }
    if (cur || any) out.push(cur);
    return out;
  }

  async function readConfig() {
    state.path = state.path || await invoke("mcp_config_path");
    let text = "";
    try { text = await fsx().readText(state.path); } catch (_) { text = ""; }
    if (!text.trim()) return {};
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error("mcp.json is not valid JSON: " + errText(e)); }
    const servers = data.mcpServers || data.servers || {};
    if (typeof servers !== "object" || Array.isArray(servers)) throw new Error("mcp.json needs an \"mcpServers\" object");
    return servers;
  }

  async function writeConfig(servers) {
    state.path = state.path || await invoke("mcp_config_path");
    await fsx().writeText(state.path, JSON.stringify({ mcpServers: servers }, null, 2) + "\n");
  }

  function send(S, msg) {
    return S.http ? Promise.resolve() : invoke("mcp_send", { id: S.proc, message: JSON.stringify({ jsonrpc: "2.0", ...msg }) });
  }

  const hasAuth = (def) => Object.keys(def?.headers || {}).some((k) => k.toLowerCase() === "authorization");

  async function http(S, msg, modern = S.era === "modern") {
    const r = await invoke("mcp_http", { url: S.def.url, body: JSON.stringify({ jsonrpc: "2.0", ...msg }), headers: modern ? headersFor(S, msg.method, msg.params) : S.def.headers || null, session: modern ? null : S.session || null, oauth: !hasAuth(S.def) });
    if (!modern && r.session) S.session = r.session;
    if (r.status === 401 && !hasAuth(S.def)) {
      const e = new Error(S.name + " needs you to sign in");
      e.signin = r.auth || "";
      throw e;
    }
    const parsed = [];
    for (const m of r.messages) {
      try {
        const p = JSON.parse(m);
        parsed.push(...(Array.isArray(p) ? p : [p]));
      } catch (_) {}
    }
    if (r.status >= 400 && !parsed.some((p) => p && p.error && p.id != null && S.pending.has(p.id))) {
      const e = new Error("The server answered " + r.status + (r.text ? ": " + r.text.slice(0, 160) : ""));
      e.status = r.status;
      e.rpc = parsed.find((p) => p && p.error)?.error || null;
      throw e;
    }
    for (const one of parsed) receive(S, one);
  }

  function request(S, method, params, ms, opts = {}) {
    const id = ++S.seq;
    const modern = opts.modern ?? S.era === "modern";
    const body = modern ? { ...(params || {}), _meta: { ...(params?._meta || {}), ...modernMeta() } } : params;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { S.pending.delete(id); const e = new Error(S.name + " did not answer " + method + " in " + Math.round(ms / 1000) + " s"); e.timeout = true; reject(e); }, ms);
      S.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      const msg = { id, method, ...(body ? { params: body } : {}) };
      (S.http ? http(S, msg, modern) : send(S, msg)).then(() => {
        if (S.http && S.pending.has(id)) S.pending.get(id).reject(new Error(S.name + " sent no answer to " + method));
      }).catch((e) => { const p = S.pending.get(id); S.pending.delete(id); p?.reject(e); });
    });
  }

  function notify(S, method, params) {
    const msg = { method, ...(params ? { params } : {}) };
    return (S.http ? http(S, msg) : send(S, msg)).catch(() => {});
  }

  function answer(S, id, result, error) {
    const msg = error ? { id, error } : { id, result };
    (S.http ? http(S, msg) : send(S, msg)).catch(() => {});
  }

  function receive(S, msg) {
    if (msg.cooperExit !== undefined) {
      const why = String(msg.stderr || "").trim().split("\n").filter(Boolean).slice(-2).join(" · ");
      S.status = S.stopping ? "off" : "error";
      if (!S.stopping) S.error = "Stopped" + (msg.cooperExit != null ? " (exit " + msg.cooperExit + ")" : "") + (why ? ": " + why : "");
      S.proc = 0;
      for (const p of S.pending.values()) p.reject(new Error(S.error || "The server stopped"));
      S.pending.clear();
      rebuild();
      return;
    }
    if (msg.id != null && (msg.result !== undefined || msg.error) && !msg.method) {
      const p = S.pending.get(msg.id);
      if (!p) return;
      S.pending.delete(msg.id);
      if (msg.error) {
        const e = new Error(msg.error.message || "Error " + msg.error.code);
        e.code = msg.error.code;
        e.data = msg.error.data;
        p.reject(e);
      } else p.resolve(msg.result);
      return;
    }
    if (msg.method && msg.id != null) {
      if (msg.method === "ping") answer(S, msg.id, {});
      else if (msg.method === "roots/list") answer(S, msg.id, { roots: root() ? [{ uri: "file://" + root(), name: fsx().baseName(root()) }] : [] });
      else answer(S, msg.id, null, { code: -32601, message: "Cooper does not support " + msg.method });
      return;
    }
    if (msg.method === "notifications/tools/list_changed" && S.status === "ready") listTools(S).catch(() => {});
  }

  async function listTools(S) {
    const tools = [];
    let cursor;
    for (let i = 0; i < 20; i++) {
      const r = await request(S, "tools/list", cursor ? { cursor } : {}, 60000);
      tools.push(...(r?.tools || []));
      cursor = r?.nextCursor;
      if (!cursor) break;
    }
    S.tools = tools.filter((t) => t && t.name && headersOk(t));
    rebuild();
  }

  async function probe(S) {
    try {
      const r = await request(S, "server/discover", {}, S.http ? 30000 : PROBE_MS, { modern: true });
      if (!r || typeof r !== "object") return { era: "legacy" };
      const versions = Array.isArray(r.supportedVersions) ? r.supportedVersions.map(String) : [];
      if (!versions.length && !r.capabilities) return { era: "legacy" };
      if (!versions.length || versions.includes(MODERN)) return { era: "modern", discover: r };
      return versions.some((v) => v < "2026") ? { era: "legacy" } : { era: "unsupported", versions };
    } catch (e) {
      if (e?.signin !== undefined) throw e;
      const code = e?.code ?? e?.rpc?.code;
      if (code === -32022) {
        const supported = ((e.data || e.rpc?.data)?.supported || []).map(String);
        if (supported.includes(MODERN)) return { era: "modern" };
        return supported.some((v) => v < "2026") || !supported.length ? { era: "legacy" } : { era: "unsupported", versions: supported };
      }
      if (MODERN_ERRORS.has(code)) return { era: "broken", error: e };
      return { era: "legacy" };
    }
  }

  async function connectLegacy(S) {
    S.era = "legacy";
    const init = await request(S, "initialize", { protocolVersion: LEGACY, capabilities: { roots: { listChanged: false } }, clientInfo: client() }, 120000, { modern: false });
    S.info = init?.serverInfo || null;
    S.version = String(init?.protocolVersion || LEGACY);
    await notify(S, "notifications/initialized");
    if (init?.capabilities?.tools) await listTools(S);
  }

  async function connectModern(S, discover) {
    S.era = "modern";
    const d = discover || await request(S, "server/discover", {}, 120000, { modern: true });
    S.info = d?._meta?.["io.modelcontextprotocol/serverInfo"] || d?.serverInfo || null;
    S.version = MODERN;
    S.instructions = typeof d?.instructions === "string" ? d.instructions : "";
    if (d?.capabilities?.tools) await listTools(S);
  }

  async function connect(S) {
    const cached = savedEra(S.def);
    if (cached === "modern") {
      try { await connectModern(S, null); return; } catch (e) { if (e?.signin !== undefined) throw e; saveEra(S.def, ""); }
    } else if (cached === "legacy") {
      try { await connectLegacy(S); return; } catch (e) { if (e?.signin !== undefined || e?.timeout) throw e; saveEra(S.def, ""); }
    }
    const p = await probe(S);
    if (p.era === "unsupported") throw new Error(S.name + " speaks MCP " + p.versions.join(", ") + ", which this version of Cooper does not know yet");
    if (p.era === "broken") throw new Error(S.name + " refused Cooper: " + errText(p.error));
    if (p.era === "modern") return connectModern(S, p.discover);
    try {
      await connectLegacy(S);
    } catch (e) {
      if (e?.signin !== undefined || e?.code == null) throw e;
      S.tools = [];
      await connectModern(S, null).catch(() => { throw e; });
    }
  }

  async function start(name, def) {
    const S = { name, def, status: "starting", error: "", tools: [], seq: 0, pending: new Map(), proc: 0, session: "", http: !!def.url, stopping: false, info: null, era: "", version: "", instructions: "" };
    state.servers.set(name, S);
    paint();
    try {
      if (!S.http) {
        if (!def.command) throw new Error("It has neither a command nor a url");
        const channel = new (TA().core.Channel)();
        channel.onmessage = (line) => { try { receive(S, JSON.parse(line)); } catch (_) {} };
        S.proc = await invoke("mcp_spawn", { command: String(def.command), args: (def.args || []).map(String), env: def.env || null, cwd: def.cwd || root() || null, onMessage: channel });
      }
      if (S.http) S.signedIn = await invoke("mcp_oauth_signed_in", { server: def.url }).catch(() => false);
      await connect(S);
      saveEra(def, S.era);
      S.status = "ready";
    } catch (e) {
      if (e?.signin !== undefined) {
        S.status = "signin";
        S.auth = e.signin;
        S.error = S.signedIn ? "The sign-in ran out; sign in again." : "This server needs you to sign in with your account.";
      } else {
        S.status = "error";
        S.error = S.error || errText(e);
      }
      if (S.proc) invoke("mcp_stop", { id: S.proc }).catch(() => {});
    }
    rebuild();
    return S;
  }

  const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  async function getJson(url) {
    try {
      const r = await invoke("oauth_http", { method: "GET", url, headers: { accept: "application/json" }, body: null });
      return r.status === 200 ? JSON.parse(r.body) : null;
    } catch (_) { return null; }
  }

  async function signIn(name) {
    const S = state.servers.get(name);
    if (!S?.def?.url) throw new Error("Only remote MCP servers (with a url) use sign-in");
    const url = S.def.url;
    const u = new URL(url);
    let auth = S.auth || "";
    if (!auth) {
      const knock = await invoke("oauth_http", { method: "POST", url, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "MCP-Protocol-Version": MODERN, "Mcp-Method": "server/discover" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: modernMeta() } }) }).catch(() => null);
      auth = knock?.headers?.["www-authenticate"] || "";
    }
    const metaUrl = /resource_metadata="([^"]+)"/.exec(auth)?.[1];
    const resource = (metaUrl && await getJson(metaUrl)) || await getJson(u.origin + "/.well-known/oauth-protected-resource" + (u.pathname !== "/" ? u.pathname : "")) || await getJson(u.origin + "/.well-known/oauth-protected-resource");
    const issuer = new URL(resource?.authorization_servers?.[0] || u.origin);
    const ipath = issuer.pathname.replace(/\/$/, "");
    const meta = await getJson(issuer.origin + "/.well-known/oauth-authorization-server" + ipath) || await getJson(issuer.origin + "/.well-known/openid-configuration" + ipath) || (ipath ? await getJson(issuer.origin + ipath + "/.well-known/openid-configuration") : null)
      || { authorization_endpoint: issuer.origin + "/authorize", token_endpoint: issuer.origin + "/token", registration_endpoint: issuer.origin + "/register" };
    if (!meta.authorization_endpoint || !meta.token_endpoint) throw new Error(name + "'s sign-in server did not say where to sign in");
    const port = await invoke("oauth_listen");
    const redirect = "http://127.0.0.1:" + port + "/callback";
    let clientId = S.def.oauth?.client_id;
    if (!clientId) {
      if (!meta.registration_endpoint) throw new Error(name + " does not let apps register themselves; put its client id in mcp.json as \"oauth\": { \"client_id\": \"…\" }");
      const reg = await invoke("oauth_http", { method: "POST", url: meta.registration_endpoint, headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ client_name: "Cooper Studio", application_type: "native", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
      if (reg.status !== 200 && reg.status !== 201) throw new Error(name + "'s sign-in server refused Cooper (" + reg.status + "): " + reg.body.slice(0, 160));
      clientId = JSON.parse(reg.body).client_id;
      if (!clientId) throw new Error(name + "'s sign-in server sent no client id");
    }
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    const check = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const go = new URL(meta.authorization_endpoint);
    const params = { response_type: "code", client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: check, resource: url };
    const scopes = S.def.oauth?.scope || (resource?.scopes_supported || []).join(" ");
    if (scopes) params.scope = scopes;
    for (const [k, v] of Object.entries(params)) go.searchParams.set(k, v);
    await invoke("oauth_open", { url: go.toString() });
    toast("Sign in to " + name + " in your browser · Cooper waits for it", "info", 8000);
    const q = new URLSearchParams(await invoke("oauth_wait", { port, timeout: 300 }));
    if (q.get("error")) throw new Error("The sign-in was refused: " + (q.get("error_description") || q.get("error")));
    if (q.get("state") !== check || !q.get("code")) throw new Error("The sign-in answer did not match; try again");
    if (q.get("iss") && meta.issuer && q.get("iss") !== meta.issuer) throw new Error("The sign-in answer came from " + q.get("iss") + ", not from " + meta.issuer + "; Cooper did not use it");
    await invoke("mcp_oauth_finish", { server: url, tokenEndpoint: meta.token_endpoint, clientId, code: q.get("code"), verifier, redirect });
    await restart(name);
    return state.servers.get(name);
  }

  async function signOut(name) {
    const S = state.servers.get(name);
    if (!S?.def?.url) return;
    await invoke("mcp_oauth_clear", { server: S.def.url });
    await restart(name);
  }

  function stop(S) {
    S.stopping = true;
    if (S.proc) invoke("mcp_stop", { id: S.proc }).catch(() => {});
    for (const p of S.pending.values()) p.reject(new Error(S.name + " was stopped"));
    S.pending.clear();
    S.status = "off";
  }

  function rebuild() {
    state.byTool.clear();
    for (const S of state.servers.values()) {
      if (S.status !== "ready" && S.status !== "starting") continue;
      for (const t of S.tools) state.byTool.set(toolName(S.name, t.name), { S, tool: t });
    }
    paint();
  }

  async function load() {
    if (state.loading) return state.loading;
    state.loading = (async () => {
      let config = {};
      try { config = await readConfig(); state.configError = ""; } catch (e) { state.configError = errText(e); }
      for (const [owner, servers] of state.added) for (const [name, def] of Object.entries(servers)) if (!(name in config)) config[name] = { ...def, extension: owner };
      const wanted = Object.entries(config).filter(([name, def]) => NAME_OK.test(name) && def && typeof def === "object");
      for (const [name, S] of [...state.servers]) {
        const next = config[name];
        if (!next || next.disabled || JSON.stringify(next) !== JSON.stringify(S.def)) { stop(S); state.servers.delete(name); }
      }
      const jobs = [];
      for (const [name, def] of wanted) {
        if (state.servers.has(name)) continue;
        if (def.disabled) { state.servers.set(name, { name, def, status: "off", error: "", tools: [], pending: new Map() }); continue; }
        jobs.push(start(name, def));
      }
      await Promise.all(jobs);
      rebuild();
      return [...state.servers.values()];
    })().finally(() => { state.loading = null; });
    return state.loading;
  }

  function tools() {
    return [...state.byTool.entries()].map(([name, { S, tool }]) => ({
      name, description: "[" + S.name + " MCP] " + (tool.description || tool.title || tool.name), input_schema: schema(tool.inputSchema),
    }));
  }

  const has = (name) => state.byTool.has(name);
  const readOnly = (name) => state.byTool.get(name)?.tool.annotations?.readOnlyHint === true;

  function plan(name, input) {
    const hit = state.byTool.get(name);
    if (!hit) throw new Error("The MCP tool " + name + " is not available any more");
    const args = JSON.stringify(input || {});
    return { kind: readOnly(name) ? "read" : "command", title: hit.S.name + " · " + (hit.tool.title || hit.tool.name), command: (hit.tool.title || hit.tool.name) + " " + (args.length > 300 ? args.slice(0, 300) + "…" : args), rule: "mcp:" + hit.S.name + ":" + hit.tool.name };
  }

  async function call(name, input) {
    const hit = state.byTool.get(name);
    if (!hit) throw new Error("The MCP tool " + name + " is not available any more");
    if (hit.S.status !== "ready") throw new Error(hit.S.name + " is not connected" + (hit.S.error ? ": " + hit.S.error : ""));
    let r;
    try {
      r = await request(hit.S, "tools/call", { name: hit.tool.name, arguments: input || {} }, 300000);
    } catch (e) {
      if (e?.code !== -32020 || hit.S.era !== "modern") throw e;
      await listTools(hit.S);
      r = await request(hit.S, "tools/call", { name: hit.tool.name, arguments: input || {} }, 300000);
    }
    if (r?.resultType === "input_required") throw new Error(hit.S.name + " asked for more input before it can run " + hit.tool.name + ", which Cooper cannot give yet");
    const parts = [];
    for (const c of r?.content || []) {
      if (c.type === "text") parts.push(c.text);
      else if (c.type === "image") parts.push("[image " + (c.mimeType || "") + "]");
      else if (c.type === "audio") parts.push("[audio " + (c.mimeType || "") + "]");
      else if (c.type === "resource") parts.push(c.resource?.text ?? "[resource " + (c.resource?.uri || "") + "]");
      else if (c.type === "resource_link") parts.push("[link " + (c.uri || "") + "]");
    }
    if (!parts.length && r?.structuredContent) parts.push(JSON.stringify(r.structuredContent, null, 2));
    const text = parts.join("\n") || "(no output)";
    if (r?.isError) throw new Error(text);
    return { text, label: hit.S.name + " · " + hit.tool.name };
  }

  function guessName(def) {
    if (def.url) {
      try { return new URL(def.url).hostname.split(".").filter((p) => !/^(www|mcp|api)$/.test(p))[0] || "server"; } catch (_) { return "server"; }
    }
    const pkg = (def.args || []).find((a) => !a.startsWith("-")) || def.command || "server";
    return pkg.replace(/^@[^/]+\//, "").replace(/@[\w.^~-]+$/, "").replace(/^(mcp-server-|server-)/, "").replace(/[-_]?mcp(-server)?$/, "").replace(/[^\w.-]/g, "-").slice(0, 40) || "server";
  }

  async function add(line, name) {
    line = line ?? await window.ui.prompt("MCP server: the command that starts it (for example npx -y @modelcontextprotocol/server-memory) or its https:// address", "", "Next");
    if (!line) return null;
    const words = shellWords(line);
    if (!words.length) return null;
    const def = /^https?:\/\//i.test(words[0]) ? { url: words[0] } : { command: words[0], args: words.slice(1) };
    name = name ?? await window.ui.prompt("Name for this server", guessName(def), "Add");
    if (!name) return null;
    if (!NAME_OK.test(name)) { toast("Use letters, digits, dots, dashes or underscores for the name", "err", 6000); return null; }
    const servers = await readConfig().catch((e) => { toast(errText(e), "err", 8000); return null; });
    if (!servers) return null;
    const what = def.url ? "The assistant will send requests to " + def.url + "." : "Cooper will run this program on this computer while the assistant is used: " + [def.command, ...def.args].join(" ") + ".";
    if (!(await window.ui.confirm("Add the " + name + " MCP server?\n\n" + what + " Add only servers you trust. The assistant asks before using a tool that changes something.", servers[name] ? "Replace" : "Add"))) return null;
    servers[name] = def;
    await writeConfig(servers);
    await load();
    const S = state.servers.get(name);
    if (S?.status === "ready") toast(name + " is connected · the assistant can use its " + S.tools.length + " tool" + (S.tools.length === 1 ? "" : "s"), "info", 5000);
    else toast(name + " could not start: " + (S?.error || "unknown error"), "err", 9000);
    return S;
  }

  async function remove(name) {
    if (!(await window.ui.confirm("Remove the " + name + " MCP server?", "Remove"))) return false;
    const servers = await readConfig().catch(() => ({}));
    delete servers[name];
    await writeConfig(servers);
    await load();
    return true;
  }

  async function absolute(command) {
    const c = String(command || "");
    if (/^([a-zA-Z]:[\\/]|\/)/.test(c)) return c;
    if (/[\\/]/.test(c)) return null;
    const found = await invoke("lsp_which", { names: [c], check: [] }).catch(() => ({}));
    return found?.[c] || null;
  }

  async function agentServers(opts = {}) {
    const level = opts.level || window.app.config?.acpShareMcp || "safe";
    if (level === "off") return [];
    await (state.loading || Promise.resolve());
    const out = [];
    const pairs = (m) => Object.entries(m && typeof m === "object" ? m : {}).map(([name, value]) => ({ name, value: String(value) }));
    for (const S of state.servers.values()) {
      const d = S.def || {};
      if (S.status === "off" || d.disabled) continue;
      const keys = Object.keys(d.env || {}).length > 0 || Object.keys(d.headers || {}).length > 0;
      if (level !== "all" && keys) continue;
      if (d.url) {
        if (opts.http) out.push({ type: "http", name: S.name, url: String(d.url), headers: pairs(d.headers) });
      } else if (d.command) {
        const command = await absolute(d.command);
        if (command) out.push({ name: S.name, command, args: (d.args || []).map(String), env: pairs(d.env) });
      }
    }
    return out;
  }

  async function setEnabled(name, on) {
    const servers = await readConfig().catch((e) => { toast(errText(e), "err"); return null; });
    if (!servers?.[name]) return;
    if (on) delete servers[name].disabled; else servers[name].disabled = true;
    await writeConfig(servers);
    await load();
  }

  async function restart(name) {
    const S = state.servers.get(name);
    if (!S) return;
    stop(S);
    state.servers.delete(name);
    await load();
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  function paint() {
    const sec = state.section;
    if (!sec?.isConnected) return;
    const C = window.app.aiConnect;
    const K = window.app.aiKit;
    sec.querySelectorAll(".ai-card").forEach((c) => c.remove());
    if (state.configError) {
      const c = C.card({ id: "mcp-config", title: "mcp.json has a problem", blurb: state.configError, status: "", actions: [] });
      c.querySelector(".ai-card-actions").append(button("Edit mcp.json", openConfig, true));
      sec.append(c);
    }
    if (!state.servers.size && !state.configError) {
      sec.append(C.card({ id: "mcp-none", title: "No MCP servers yet", blurb: "Add the command or address of an MCP server, or paste a configuration from its documentation into mcp.json.", status: "", actions: [] }));
      return;
    }
    for (const S of state.servers.values()) {
      const card = C.card({ id: "mcp-" + S.name, title: S.name, tag: S.def.url ? "remote" : "local", blurb: S.def.url || [S.def.command, ...(S.def.args || [])].join(" "), status: "", actions: [] });
      sec.append(card);
      const { box, btns, setStatus } = K.cardParts(card);
      if (S.status === "ready") {
        setStatus("Connected · " + S.tools.length + " tool" + (S.tools.length === 1 ? "" : "s") + (S.info?.name ? " · " + S.info.name + (S.info.version ? " " + S.info.version : "") : "") + (S.version ? " · MCP " + S.version : ""), true);
        if (S.tools.length) box.append(el("div", "ai-ollama-hint", S.tools.slice(0, 12).map((t) => t.name).join(", ") + (S.tools.length > 12 ? " and " + (S.tools.length - 12) + " more" : "")));
      } else if (S.status === "signin") {
        setStatus("Sign in needed");
        box.append(el("div", "ai-ollama-hint", S.error + " Cooper opens the sign-in page in your browser and keeps the login in your system keyring."));
        btns.append(button("Sign in", () => signIn(S.name).then((x) => toast(x?.status === "ready" ? S.name + " is connected" : S.name + ": " + (x?.error || "not connected"), x?.status === "ready" ? "ok" : "warn", 6000)).catch((e) => toast(errText(e), "err", 8000)), true));
      } else if (S.status === "starting") setStatus("Starting…");
      else if (S.status === "off") setStatus("Off");
      else {
        setStatus("Not connected");
        box.append(el("div", "ai-ollama-hint", S.error || "It could not start."));
      }
      if (S.status === "off") btns.append(button("Turn on", () => setEnabled(S.name, true), true));
      else {
        if (S.signedIn && S.http) btns.append(button("Sign out", () => signOut(S.name)));
        btns.append(button("Restart", () => restart(S.name)));
        btns.append(button("Turn off", () => setEnabled(S.name, false)));
      }
      btns.append(button("Remove", () => remove(S.name)));
    }
  }

  async function openConfig() {
    try {
      state.path = state.path || await invoke("mcp_config_path");
      await window.app.openFile(state.path);
      toast("Save mcp.json and Cooper reconnects the servers", "info", 4000);
    } catch (e) { toast(errText(e), "err"); }
  }

  function section() {
    const C = window.app.aiConnect;
    const sec = C.section("AI tools (MCP)", "Connect Model Context Protocol servers so the assistant can use their tools: databases, issue trackers, design files, browsers and more. Local servers run on this computer; remote ones are reached over https.");
    const bar = el("div", "ext-bar");
    bar.append(button("Add server…", () => add(), true), button("Edit mcp.json", openConfig), button("Reload", () => load()));
    sec.append(bar);
    state.section = sec;
    setTimeout(paint, 0);
    return sec;
  }

  function hookSave() {
    const save = window.app.saveFile;
    if (typeof save !== "function" || save.mcpHooked) return;
    const wrapped = async function () {
      const out = await save.apply(this, arguments);
      if (state.path && window.app.explorer?.active?.() === state.path) load();
      return out;
    };
    for (const k of Object.keys(save)) wrapped[k] = save[k];
    wrapped.mcpHooked = true;
    window.app.saveFile = wrapped;
  }

  async function put(name, def) {
    if (!NAME_OK.test(name)) throw new Error("Use letters, digits, dots, dashes or underscores for the server name");
    const servers = await readConfig();
    servers[name] = def;
    await writeConfig(servers);
    await load();
    return state.servers.get(name);
  }

  async function drop(name) {
    const servers = await readConfig();
    if (!servers[name]) throw new Error("No MCP server called " + name);
    delete servers[name];
    await writeConfig(servers);
    await load();
  }

  async function setExtensionServers(all) {
    const next = new Map(Object.entries(all || {}).filter(([, v]) => v && Object.keys(v).length));
    if (JSON.stringify([...next]) === JSON.stringify([...state.added])) return;
    state.added = next;
    if (state.loading) await state.loading.catch(() => {});
    await load();
  }

  async function configs() {
    const servers = await readConfig();
    for (const [owner, list] of state.added) for (const [name, def] of Object.entries(list)) if (!(name in servers)) servers[name] = { ...def, extension: owner };
    return Object.entries(servers).map(([name, def]) => {
      const S = state.servers.get(name);
      return {
        name, extension: def.extension, url: def.url, command: def.command, args: def.args, cwd: def.cwd, disabled: !!def.disabled,
        env: def.env ? Object.keys(def.env) : undefined, headers: def.headers ? Object.keys(def.headers) : undefined,
        status: S?.status || "off", error: S?.error || "", tools: (S?.tools || []).map((t) => t.name),
      };
    });
  }

  function report() {
    return [...state.servers.values()].map((S) => S.name + ": " + (S.status === "ready" ? "connected, " + S.tools.length + " tools" : S.status === "off" ? "off" : "not connected" + (S.error ? " (" + S.error + ")" : ""))).join("\n") || "No MCP servers are configured";
  }

  async function afterWrite(path) {
    state.path = state.path || await invoke("mcp_config_path").catch(() => null);
    if (!state.path || path !== state.path) return "";
    await load();
    return (state.configError ? "mcp.json has a problem: " + state.configError + "\n" : "") + "Cooper reconnected the MCP servers:\n" + report();
  }

  window.app.mcp = { agentServers, setExtensionServers, signIn, signOut, load, put, drop, configs, report, afterWrite, add, remove, restart, setEnabled, tools, has, readOnly, plan, call, section, openConfig, servers: () => [...state.servers.values()].map((S) => ({ name: S.name, status: S.status, error: S.error, tools: S.tools.map((t) => t.name) })), _words: shellWords, _name: guessName };

  const begin = () => setTimeout(() => { hookSave(); load().catch((e) => console.warn("[Cooper] mcp:", e)); }, 1500);
  if (window.editor && window.monaco) begin();
  else document.addEventListener("cooper:editor-ready", begin, { once: true });
})();
