export const FAKE_ACP = String.raw`
const fs = require("fs");
const arg = (name) => { const a = process.argv.find((x) => x.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : ""; };
const log = arg("log");
const needAuth = process.argv.includes("--auth");
const canLoad = process.argv.includes("--load");
const canResume = process.argv.includes("--resume");
const httpMcp = process.argv.includes("--http-mcp");
const hello = arg("hello");
const note = (v) => log && fs.appendFileSync(log, JSON.stringify(v) + "\n");
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
let seq = 100, authed = false, cancelled = null;
const waiting = new Map();
const call = (method, params) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); send({ id, method, params }); });
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const say = (sessionId, text) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

async function turn(m) {
  const { sessionId, prompt } = m.params;
  const text = prompt.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  note({ prompt: text, blocks: prompt.map((b) => b.type) });
  const cwd = sessions.get(sessionId);
  if (hello) { say(sessionId, hello); return { stopReason: "end_turn" }; }
  if (/slow/.test(text)) {
    say(sessionId, "Working slowly…");
    await new Promise((r) => { cancelled = r; });
    note({ cancelledTurn: true });
    return { stopReason: "cancelled" };
  }
  update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Let me look at the cart." } });
  if (/outside/.test(text)) {
    const r = await call("fs/read_text_file", { sessionId, path: "/etc/hostname" });
    note({ outside: r.error ? r.error.message : "read" });
    say(sessionId, "outside refused: " + (r.error ? r.error.message : "no"));
    return { stopReason: "end_turn" };
  }
  if (/risky/.test(text)) {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "r1", title: "rm -rf build", kind: "execute", status: "pending", rawInput: { command: "rm -rf build" } });
    const p = await call("session/request_permission", { sessionId, toolCall: { toolCallId: "r1", title: "rm -rf build", kind: "execute", rawInput: { command: "rm -rf build" } }, options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
    note({ risky: p.result });
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "r1", status: "failed" });
    say(sessionId, p.result.outcome.outcome === "selected" && p.result.outcome.optionId === "ok" ? "Deleted." : "You rejected deleting the build folder.");
    return { stopReason: "end_turn" };
  }
  if (/run/.test(text)) {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "t3", title: "node test", kind: "execute", status: "in_progress" });
    const created = await call("terminal/create", { sessionId, command: process.execPath, args: ["-e", "console.log('tests pass')"], cwd, outputByteLimit: 10000 });
    const terminalId = created.result.terminalId;
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t3", content: [{ type: "terminal", terminalId }] });
    const exit = await call("terminal/wait_for_exit", { sessionId, terminalId });
    const out = await call("terminal/output", { sessionId, terminalId });
    await call("terminal/release", { sessionId, terminalId });
    note({ exit: exit.result, output: out.result });
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t3", status: "completed" });
    say(sessionId, "Tests said: " + out.result.output.trim());
    return { stopReason: "end_turn" };
  }
  const path = cwd + "/cart.js";
  update(sessionId, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read cart.js", kind: "read", status: "pending", locations: [{ path }] });
  const read = await call("fs/read_text_file", { sessionId, path });
  const old = read.result.content;
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: "read " + old.split("\n").length + " lines" } }] });
  const part = await call("fs/read_text_file", { sessionId, path, line: 2, limit: 1 });
  note({ part: part.result.content });
  update(sessionId, { sessionUpdate: "tool_call", toolCallId: "t2", title: "Fix the loop in cart.js", kind: "edit", status: "pending", locations: [{ path, line: 3 }] });
  const p = await call("session/request_permission", { sessionId, toolCall: { toolCallId: "t2", title: "Fix the loop in cart.js", kind: "edit" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always allow", kind: "allow_always" }, { optionId: "reject", name: "Reject", kind: "reject_once" }] });
  note({ permission: p.result });
  if (p.result.outcome.outcome !== "selected" || p.result.outcome.optionId === "reject") {
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t2", status: "failed" });
    say(sessionId, "You rejected the edit.");
    return { stopReason: "end_turn" };
  }
  const neu = old.replace("let i = 1", "let i = 0");
  const w = await call("fs/write_text_file", { sessionId, path, content: neu });
  note({ wrote: !w.error });
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t2", status: "completed", content: [{ type: "diff", path, oldText: old, newText: neu }] });
  update(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read cart.js", priority: "high", status: "completed" }, { content: "Fix the loop", priority: "high", status: "completed" }] });
  say(sessionId, "Fixed ");
  say(sessionId, "the loop.");
  update(sessionId, { sessionUpdate: "usage_update", used: 12000, size: 200000 });
  return { stopReason: "end_turn" };
}

const sessions = new Map();
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.id != null && !m.method) { const r = waiting.get(m.id); waiting.delete(m.id); r && r(m); continue; }
    note({ method: m.method, params: m.method === "session/prompt" ? undefined : m.params });
    if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: canLoad, promptCapabilities: { image: true, embeddedContext: false }, mcpCapabilities: { http: httpMcp, sse: false }, sessionCapabilities: canResume ? { resume: {} } : {} }, agentInfo: { name: "fake-agent", version: "1.0.0" }, authMethods: needAuth ? [{ id: "login", name: "Log in to Fake", description: "Opens the fake sign-in" }] : [] } });
    else if (m.method === "authenticate") { authed = true; send({ id: m.id, result: {} }); }
    else if (m.method === "session/new") {
      if (needAuth && !authed) { send({ id: m.id, error: { code: -32000, message: "Authentication required" } }); continue; }
      const sessionId = "s" + (sessions.size + 1);
      sessions.set(sessionId, m.params.cwd);
      send({ id: m.id, result: { sessionId, modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "plan", name: "Plan only" }] } } });
      setTimeout(() => update(sessionId, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "review", description: "Review the changes", input: { hint: "what to review" } }] }), 20);
    }
    else if (m.method === "session/load" && canLoad) {
      sessions.set(m.params.sessionId, m.params.cwd);
      update(m.params.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "earlier question" } });
      say(m.params.sessionId, "Replayed answer");
      setTimeout(() => send({ id: m.id, result: { modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] } } }), 30);
    }
    else if (m.method === "session/resume" && canResume) { sessions.set(m.params.sessionId, m.params.cwd); send({ id: m.id, result: {} }); }
    else if (m.method === "session/set_mode") { send({ id: m.id, result: {} }); update(m.params.sessionId, { sessionUpdate: "current_mode_update", currentModeId: m.params.modeId }); }
    else if (m.method === "session/prompt") turn(m).then((result) => send({ id: m.id, result }), (e) => send({ id: m.id, error: { code: -32603, message: String(e) } }));
    else if (m.method === "session/cancel") { if (cancelled) { const c = cancelled; cancelled = null; c(); } }
    else if (m.id != null) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
  }
});
`;
