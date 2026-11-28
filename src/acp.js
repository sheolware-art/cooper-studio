(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const cfg = () => window.app.config || {};
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const PROTOCOL = 1;
  const AUTH_REQUIRED = -32000;
  const state = { agents: [], loaded: null, registry: null, browsing: false, registryError: "", conns: new Map(), section: null, job: null, version: "0.9.0" };
  try { TA()?.app?.getVersion?.().then((v) => { if (v) state.version = v; }).catch(() => {}); } catch (_) {}

  const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const isAbs = (p) => /^([a-zA-Z]:[\\/]|\/)/.test(String(p || ""));

  async function load() {
    state.agents = await invoke("acp_agents").catch(() => []);
    paint();
    return state.agents;
  }
  function ready() {
    if (!state.loaded) state.loaded = load();
    return state.loaded;
  }
  const agent = (id) => state.agents.find((a) => a.id === id) || null;
  const nameOf = (id) => agent(id)?.name || id;

  function send(c, msg) {
    return invoke("mcp_send", { id: c.proc, message: JSON.stringify({ jsonrpc: "2.0", ...msg }) });
  }

  function request(c, method, params, ms) {
    const id = ++c.seq;
    return new Promise((resolve, reject) => {
      const timer = ms ? setTimeout(() => { c.pending.delete(id); reject(new Error(nameOf(c.id) + " did not answer " + method + " in " + Math.round(ms / 1000) + " s")); }, ms) : 0;
      c.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      send(c, { id, method, params }).catch((e) => { c.pending.delete(id); clearTimeout(timer); reject(e); });
    });
  }

  function notify(c, method, params) {
    return send(c, { method, params }).catch(() => {});
  }

  function respond(c, id, result, error) {
    send(c, error ? { id, error } : { id, result }).catch(() => {});
  }

  function receive(c, msg) {
    if (msg.cooperExit !== undefined) {
      const why = String(msg.stderr || "").trim().split("\n").filter(Boolean).slice(-2).join(" · ");
      c.alive = false;
      const e = new Error(nameOf(c.id) + " stopped" + (msg.cooperExit != null ? " (exit " + msg.cooperExit + ")" : "") + (why ? ": " + why : ""));
      for (const p of c.pending.values()) p.reject(e);
      c.pending.clear();
      for (const s of c.sessions.values()) { s.closed = true; s.onExit?.(e); }
      for (const s of c.sessions.values()) for (const t of s.terminals.values()) invoke("acp_term_release", { id: t }).catch(() => {});
      if (state.conns.get(c.id) === c) state.conns.delete(c.id);
      paint();
      return;
    }
    if (msg.id != null && !msg.method && (msg.result !== undefined || msg.error)) {
      const p = c.pending.get(msg.id);
      if (!p) return;
      c.pending.delete(msg.id);
      if (msg.error) {
        const e = new Error(msg.error.message || "Error " + msg.error.code);
        e.code = msg.error.code;
        e.data = msg.error.data;
        p.reject(e);
      } else p.resolve(msg.result);
      return;
    }
    if (msg.method && msg.id != null) { handle(c, msg); return; }
    if (msg.method === "session/update") {
      const s = c.sessions.get(msg.params?.sessionId);
      if (s && msg.params?.update) {
        const u = msg.params.update;
        if (u.sessionUpdate === "available_commands_update") s.commands = Array.isArray(u.availableCommands) ? u.availableCommands.filter((x) => x && x.name) : [];
        if (u.sessionUpdate === "current_mode_update" && s.modes) s.modes.currentModeId = u.currentModeId;
        if (s.replaying) return;
        try { s.onUpdate?.(u); } catch (e) { console.warn("[Cooper] ACP update:", e); }
      }
    }
  }

  function inProject(s, path) {
    const root = norm(s.cwd);
    const p = norm(path);
    return !!root && (p === root || p.startsWith(root + "/"));
  }

  function checkPath(s, path) {
    if (!isAbs(path)) { const e = new Error("The path must be absolute: " + path); e.code = -32602; throw e; }
    if (!inProject(s, path)) { const e = new Error("Cooper lets agents use only files inside the project folder " + s.cwd + "; " + path + " is outside it"); e.code = -32602; throw e; }
  }

  function openText(path) {
    try {
      const m = window.monaco?.editor?.getModels?.().find((x) => norm(x.uri?.fsPath || x.uri?.path) === norm(path));
      return m && !m.isDisposed?.() ? m.getValue() : null;
    } catch (_) { return null; }
  }

  async function readFile(s, p) {
    checkPath(s, p.path);
    let text = openText(p.path);
    if (text == null) {
      if (!(await fsx().exists(p.path).catch(() => false))) { const e = new Error("There is no file " + p.path); e.code = -32002; throw e; }
      text = await fsx().readText(p.path);
    }
    if (p.line == null && p.limit == null) return { content: text };
    const lines = text.split("\n");
    const start = Math.max(0, Number(p.line || 1) - 1);
    const end = p.limit != null ? start + Math.max(0, Number(p.limit)) : lines.length;
    return { content: lines.slice(start, end).join("\n") };
  }

  async function writeFile(s, p) {
    checkPath(s, p.path);
    if (typeof p.content !== "string") { const e = new Error("content must be text"); e.code = -32602; throw e; }
    const had = await fsx().exists(p.path).catch(() => false);
    const before = had ? openText(p.path) ?? (await fsx().readText(p.path).catch(() => null)) : null;
    if (!had) await fsx().mkdir(fsx().dirName(p.path)).catch(() => {});
    await fsx().writeText(p.path, p.content);
    await ex()?.reload?.([p.path]);
    try { s.onWrite?.(p.path, before, p.content); } catch (_) {}
    return {};
  }

  async function termCreate(s, p) {
    const cwd = p.cwd ? String(p.cwd) : s.cwd;
    if (p.cwd) checkPath(s, cwd);
    const env = Object.fromEntries((Array.isArray(p.env) ? p.env : []).filter((x) => x && x.name).map((x) => [String(x.name), String(x.value ?? "")]));
    const id = await invoke("acp_term_create", { command: String(p.command || ""), args: (p.args || []).map(String), env, cwd, limit: p.outputByteLimit ?? null });
    const terminalId = "term-" + id;
    s.terminals.set(terminalId, id);
    s.onTerminal?.(terminalId, { command: [p.command, ...(p.args || [])].join(" "), cwd });
    return { terminalId };
  }

  function termOf(s, terminalId) {
    const id = s.terminals.get(String(terminalId));
    if (id == null) { const e = new Error("No such terminal " + terminalId); e.code = -32602; throw e; }
    return id;
  }

  async function terminalText(s, terminalId) {
    const id = s.terminals.get(String(terminalId));
    if (id == null) return s.terminalText.get(String(terminalId)) || null;
    const r = await invoke("acp_term_output", { id }).catch(() => null);
    if (r) s.terminalText.set(String(terminalId), r);
    return r;
  }

  async function handle(c, msg) {
    const p = msg.params || {};
    const s = c.sessions.get(p.sessionId);
    try {
      if (!s && msg.method !== "session/request_permission") { const e = new Error("Unknown session " + p.sessionId); e.code = -32602; throw e; }
      let result;
      switch (msg.method) {
        case "session/request_permission":
          result = { outcome: s && !s.closed && s.onPermission ? await s.onPermission(p) : { outcome: "cancelled" } };
          break;
        case "fs/read_text_file": result = await readFile(s, p); break;
        case "fs/write_text_file": result = await writeFile(s, p); break;
        case "terminal/create": result = await termCreate(s, p); break;
        case "terminal/output": result = await invoke("acp_term_output", { id: termOf(s, p.terminalId) }); s.terminalText.set(String(p.terminalId), result); break;
        case "terminal/wait_for_exit": result = await invoke("acp_term_wait", { id: termOf(s, p.terminalId) }); break;
        case "terminal/kill": await invoke("acp_term_kill", { id: termOf(s, p.terminalId) }); result = {}; break;
        case "terminal/release": {
          const id = termOf(s, p.terminalId);
          await terminalText(s, p.terminalId);
          await invoke("acp_term_release", { id });
          s.terminals.delete(String(p.terminalId));
          result = {};
          break;
        }
        default:
          respond(c, msg.id, null, { code: -32601, message: "Cooper does not support " + msg.method });
          return;
      }
      respond(c, msg.id, result ?? {});
    } catch (e) {
      respond(c, msg.id, null, { code: e.code || -32603, message: errText(e) });
    }
  }

  async function connect(id, root) {
    await ready();
    const a = agent(id);
    if (!a) throw new Error("The agent " + id + " is not installed");
    const old = state.conns.get(id);
    if (old?.alive) return old.ready;
    const c = { id, alive: true, seq: 0, pending: new Map(), sessions: new Map(), proc: 0, info: null, caps: {}, authMethods: [] };
    state.conns.set(id, c);
    c.ready = (async () => {
      const launch = await invoke("acp_launch", { id });
      const channel = new (TA().core.Channel)();
      channel.onmessage = (line) => { try { receive(c, JSON.parse(line)); } catch (_) {} };
      c.proc = await invoke("mcp_spawn", { command: String(launch.command), args: (launch.args || []).map(String), env: launch.env && Object.keys(launch.env).length ? launch.env : null, cwd: root || null, onMessage: channel });
      const init = await request(c, "initialize", { protocolVersion: PROTOCOL, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true }, clientInfo: { name: "cooper-studio", title: "Cooper Studio", version: state.version } }, 180000);
      if (Number(init?.protocolVersion) !== PROTOCOL) throw new Error(a.name + " speaks ACP version " + init?.protocolVersion + ", which this Cooper does not know");
      c.info = init.agentInfo || null;
      c.caps = init.agentCapabilities || {};
      c.authMethods = Array.isArray(init.authMethods) ? init.authMethods.filter((m) => m && m.id && (m.type == null || m.type === "agent")) : [];
      paint();
      return c;
    })();
    c.ready.catch(() => stop(id));
    return c.ready;
  }

  const servers = (c) => window.app.mcp?.agentServers?.({ http: !!c.caps?.mcpCapabilities?.http }).catch(() => []) || Promise.resolve([]);

  function authError(id, c) {
    const err = new Error(nameOf(id) + " needs you to sign in first");
    err.auth = c.authMethods;
    return err;
  }

  function session(c, sessionId, id, root, r, handlers) {
    return { id: sessionId, agent: id, conn: c, cwd: root, modes: r?.modes || null, configOptions: r?.configOptions || null, commands: [], terminals: new Map(), terminalText: new Map(), closed: false, replaying: false, resumed: false, ...handlers };
  }

  async function newSession(id, root, handlers) {
    const c = await connect(id, root);
    let r;
    try {
      r = await request(c, "session/new", { cwd: root, mcpServers: await servers(c) }, 180000);
    } catch (e) {
      if (e.code === AUTH_REQUIRED) throw authError(id, c);
      throw e;
    }
    const s = session(c, r.sessionId, id, root, r, handlers);
    c.sessions.set(s.id, s);
    return s;
  }

  async function resumeSession(id, root, sessionId, handlers) {
    if (!sessionId) return null;
    const c = await connect(id, root);
    const method = c.caps?.sessionCapabilities?.resume ? "session/resume" : c.caps?.loadSession ? "session/load" : "";
    if (!method) return null;
    const s = session(c, String(sessionId), id, root, null, handlers);
    s.replaying = method === "session/load";
    c.sessions.set(s.id, s);
    try {
      const r = await request(c, method, { sessionId: s.id, cwd: root, mcpServers: await servers(c) }, 180000);
      s.replaying = false;
      s.resumed = true;
      if (r?.modes) s.modes = r.modes;
      if (r?.configOptions) s.configOptions = r.configOptions;
      return s;
    } catch (e) {
      c.sessions.delete(s.id);
      if (e.code === AUTH_REQUIRED) throw authError(id, c);
      return null;
    }
  }

  async function authenticate(id, methodId, root) {
    const c = await connect(id, root);
    await request(c, "authenticate", { methodId }, 600000);
  }

  async function prompt(s, blocks) {
    if (s.closed || !s.conn.alive) throw new Error(nameOf(s.agent) + " is not running any more");
    const caps = s.conn.caps?.promptCapabilities || {};
    const list = blocks.filter((b) => b && (b.type === "text" || b.type === "resource_link" || (b.type === "image" && caps.image) || (b.type === "resource" && caps.embeddedContext)));
    const r = await request(s.conn, "session/prompt", { sessionId: s.id, prompt: list });
    return r?.stopReason || "end_turn";
  }

  function cancel(s) {
    if (!s || s.closed) return;
    notify(s.conn, "session/cancel", { sessionId: s.id });
  }

  async function setMode(s, modeId) {
    await request(s.conn, "session/set_mode", { sessionId: s.id, modeId }, 30000);
    if (s.modes) s.modes.currentModeId = modeId;
  }

  function stop(id) {
    const c = state.conns.get(id);
    state.conns.delete(id);
    if (!c) return;
    c.alive = false;
    for (const s of c.sessions.values()) { s.closed = true; for (const t of s.terminals.values()) invoke("acp_term_release", { id: t }).catch(() => {}); }
    if (c.proc) invoke("mcp_stop", { id: c.proc }).catch(() => {});
    paint();
  }

  async function browse() {
    state.browsing = true;
    state.registryError = "";
    paint();
    try {
      state.registry = await invoke("acp_registry");
    } catch (e) {
      state.registryError = errText(e);
    } finally {
      state.browsing = false;
      paint();
    }
    return state.registry;
  }

  async function install(id, opts = {}) {
    if (state.job) throw new Error("Cooper is already installing an agent");
    const entry = state.registry?.agents?.find((a) => a.id === id);
    const bar = window.app.aiKit.progress(() => invoke("acp_cancel").catch(() => {}));
    state.job = { id, el: bar.el };
    paint();
    const channel = new (TA().core.Channel)();
    const follow = bar.follow(entry?.name || id);
    channel.onmessage = (msg) => { try { follow(typeof msg === "string" ? JSON.parse(msg) : msg); } catch (_) {} };
    try {
      stop(id);
      const rec = await invoke("acp_install", { id, channel });
      await load();
      if (state.registry) state.registry.agents = state.registry.agents.map((a) => (a.id === id ? { ...a, installed: rec.version } : a));
      if (!opts.quiet) toast(rec.name + " is ready · pick it under Agent in the AI chat", "info", 6000);
      return rec;
    } finally {
      state.job = null;
      paint();
    }
  }

  function words(line) {
    const out = [];
    let cur = "";
    let quote = "";
    let has = false;
    let escaped = false;
    for (const ch of String(line)) {
      if (escaped) { cur += ch; escaped = false; continue; }
      if (ch === "\\" && quote !== "'") { escaped = true; continue; }
      if (quote) { if (ch === quote) quote = ""; else cur += ch; continue; }
      if (ch === "'" || ch === "\"") { quote = ch; has = true; continue; }
      if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ""; has = false; continue; }
      cur += ch;
    }
    if (cur || has) out.push(cur);
    return out;
  }

  async function addCustom(line, name) {
    const w = words(line);
    if (!w.length) throw new Error("Write the command that starts the agent");
    const label = String(name || "").trim() || w[0].split(/[\\/]/).pop().replace(/\.(cmd|exe|js|py)$/i, "");
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "agent";
    const rec = await invoke("acp_add_custom", { id, name: label, command: w[0], args: w.slice(1), env: null });
    await load();
    return rec;
  }

  async function remove(id, ask = true) {
    if (ask && !(await window.ui.confirm("Remove " + nameOf(id) + " from Cooper? Its download is deleted too.", "Remove"))) return false;
    stop(id);
    await invoke("acp_remove", { id });
    if (cfg().aiAgent === id) window.app.updateConfig("aiAgent", "");
    await load();
    return true;
  }

  function use(id) {
    window.app.updateConfig("aiAgent", id || "");
    window.app.aiChat?.open?.();
    window.app.aiChat?.refreshHead?.();
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(b); });
    return b;
  }

  function section() {
    const C = window.app.aiConnect;
    const sec = C.section("Agents", "Coding agents from other makers, in the open Agent Client Protocol (ACP): Claude Agent, Codex, Gemini CLI, GitHub Copilot, Cursor, OpenCode and more work in Cooper's AI chat with your own account or subscription. Pick one under Agent in the chat. An agent uses only the files of the open project, its changes wait for your review in the editor, and Cooper asks before it runs anything unless you chose Full control.");
    const bar = el("div", "ext-bar");
    bar.append(
      button("Browse agents", () => browse(), true),
      button("Add your own agent…", async () => {
        const line = await window.ui.prompt?.("The command that starts the agent in ACP mode, for example: my-agent --acp", "");
        if (!line) return;
        try { const rec = await addCustom(line); toast(rec.name + " is added · pick it under Agent in the AI chat", "info", 5000); } catch (e) { toast(errText(e), "err", 8000); }
      }),
      button("Reload", () => load()),
    );
    const share = el("label", "ai-ollama-hint acp-share");
    share.append(document.createTextNode("Give agents the MCP servers you set up in Cooper: "));
    const pick = el("select", "themed-input acp-share-select");
    for (const [value, text] of [["safe", "the ones without keys or tokens"], ["all", "all of them, with their keys and tokens"], ["off", "none"]]) { const o = el("option", null, text); o.value = value; pick.append(o); }
    pick.value = ["safe", "all", "off"].includes(cfg().acpShareMcp) ? cfg().acpShareMcp : "safe";
    pick.addEventListener("change", () => window.app.updateConfig("acpShareMcp", pick.value));
    share.append(pick);
    const list = el("div", "acp-list");
    const found = el("div", "acp-found");
    sec.append(bar, share, list, found);
    state.section = { sec, list, found };
    ready().then(paint);
    return sec;
  }

  function paint() {
    const v = state.section;
    if (!v?.sec?.isConnected) return;
    const C = window.app.aiConnect;
    const K = window.app.aiKit;
    v.list.replaceChildren();
    if (!state.agents.length) v.list.append(C.card({ id: "acp-none", title: "No agents yet", blurb: "Press Browse agents to see the agents you can add, or add your own with the command that starts it.", status: "", actions: [] }));
    for (const a of state.agents) {
      const running = state.conns.get(a.id)?.alive;
      const card = C.card({ id: "acp-" + a.id, title: a.name, tag: [a.version && "v" + a.version, a.kind === "custom" ? "your command" : a.kind].filter(Boolean).join(" · "), blurb: a.description || (a.kind === "custom" ? [a.command, ...(a.args || [])].join(" ") : "") });
      v.list.append(card);
      const { btns, setStatus } = K.cardParts(card);
      setStatus(cfg().aiAgent === a.id ? "In use in the chat" + (running ? " · running" : "") : running ? "Running" : "Ready", cfg().aiAgent === a.id);
      btns.append(button(cfg().aiAgent === a.id ? "Stop using" : "Use in chat", () => use(cfg().aiAgent === a.id ? "" : a.id), cfg().aiAgent !== a.id));
      if (running) btns.append(button("Restart", () => stop(a.id)));
      btns.append(button("Remove", () => remove(a.id).catch((e) => toast(errText(e), "err"))));
    }
    v.found.replaceChildren();
    if (state.browsing) { v.found.append(el("div", "ext-vsx-note", "Getting the list of agents…")); return; }
    if (state.registryError) v.found.append(el("div", "ext-vsx-note is-error", state.registryError));
    const reg = state.registry?.agents || [];
    if (!reg.length) return;
    v.found.append(el("div", "ext-official-head", "Agents in the ACP registry · " + reg.length));
    for (const a of reg) {
      const card = C.card({ id: "acp-reg-" + a.id, title: a.name, tag: "v" + a.version + (a.license ? " · " + a.license : ""), blurb: a.description });
      v.found.append(card);
      const { box, btns, setStatus } = K.cardParts(card);
      const can = a.ways || [];
      setStatus(can.length ? "Runs with " + can.join(" or ") : "No build for this computer", false);
      if (state.job?.id === a.id) box.append(state.job.el);
      const have = a.installed || agent(a.id)?.version || "";
      const label = !can.length ? "Not available" : !have ? "Install" : have !== a.version ? "Update to v" + a.version : "Installed";
      const b = button(label, () => install(a.id).catch((e) => toast(/cancel/i.test(errText(e)) ? "Cancelled" : errText(e), /cancel/i.test(errText(e)) ? "info" : "err", 9000)), label === "Install" || label.startsWith("Update"));
      b.disabled = !can.length || label === "Installed" || !!state.job;
      btns.append(b);
    }
  }

  window.app.acp = {
    load,
    ready,
    agents: () => state.agents.slice(),
    agent,
    nameOf,
    connect,
    newSession,
    resumeSession,
    authenticate,
    prompt,
    cancel,
    setMode,
    stop,
    terminalText,
    browse,
    install,
    addCustom,
    remove,
    use,
    section,
    running: (id) => !!state.conns.get(id)?.alive,
    registry: () => state.registry,
    _words: words,
  };

  ready();
})();
