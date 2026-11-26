(function () {
  "use strict";

  // Hooks: your own scripts that run at points of the assistant's work, in the format Cursor uses, so a
  // .cursor/hooks.json works as it is. Cooper reads .cooper/hooks.json and .cursor/hooks.json in the project:
  //
  //   { "version": 1, "hooks": { "beforeShellExecution": [{ "command": "./hooks/check.sh" }],
  //                              "afterFileEdit": [{ "command": "./hooks/format.sh", "matcher": "\\.tsx?$" }] } }
  //
  // Each command runs in the project folder and reads a JSON description of the event on stdin. Events:
  //   beforeSubmitPrompt   {prompt, attachments}            → {"continue": false, "userMessage"} stops the message
  //   beforeShellExecution {command, cwd}                   → {"permission": "allow"|"deny"|"ask", "userMessage", "agentMessage"}
  //   beforeMCPExecution   {tool_name, tool_input}          → same
  //   beforeReadFile       {file_path, content}             → same
  //   afterFileEdit        {file_path, edits}               (a formatter, a linter…)
  //   afterShellExecution  {command, cwd, output, exit_code}
  //   stop                 {status, loop_count}             → {"followup_message"} sends one more message
  // Exit code 2 denies, with stderr as the reason. Other failures are reported and do not block.
  // "matcher" (optional) is a regular expression the command, file path or tool name must match.
  // Hooks run only in a folder you trust (not in restricted mode).

  window.app = window.app || {};

  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const TA = () => window.__TAURI__;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);

  const FILES = [".cooper/hooks.json", ".cursor/hooks.json"];
  const EVENTS = ["beforeSubmitPrompt", "beforeShellExecution", "beforeMCPExecution", "beforeReadFile", "afterFileEdit", "afterShellExecution", "stop"];
  const DEFAULT_TIMEOUT = 30;
  const CACHE_MS = 2000;

  let cache = { root: null, at: 0, list: null };
  let warnedRestricted = false;
  const log = [];

  async function load(root) {
    if (!root || !fsx()) return [];
    if (cache.root === root && cache.list && Date.now() - cache.at < CACHE_MS) return cache.list;
    const list = [];
    for (const name of FILES) {
      const path = fsx().joinPath(root, name);
      let text;
      try {
        if (!(await fsx().exists(path))) continue;
        text = await fsx().readText(path);
      } catch (_) { continue; }
      let json;
      try { json = JSON.parse(text); } catch (err) { toast(name + " is not valid JSON: " + String(err?.message || err).slice(0, 120), "warn", 6000); continue; }
      const hooks = json?.hooks || {};
      for (const event of EVENTS) {
        for (const h of Array.isArray(hooks[event]) ? hooks[event] : []) {
          const command = typeof h === "string" ? h : h?.command;
          if (!command || typeof command !== "string") continue;
          let matcher = null;
          if (h.matcher) { try { matcher = new RegExp(h.matcher); } catch (_) { toast("Bad matcher in " + name + ": " + h.matcher, "warn", 5000); } }
          list.push({ event, command, matcher, timeout: Math.min(120, Math.max(1, Number(h.timeout) || DEFAULT_TIMEOUT)), file: name });
        }
      }
    }
    cache = { root, at: Date.now(), list };
    return list;
  }

  function allowed() {
    const trust = window.app.trust;
    if (!trust || trust.ok()) return true;
    if (!warnedRestricted) { warnedRestricted = true; toast("Hooks do not run in restricted mode · trust the folder to use them", "info", 5000); }
    return false;
  }

  function parse(stdout) {
    const text = String(stdout || "").trim();
    if (!text) return {};
    try { return JSON.parse(text); } catch (_) {}
    const at = text.lastIndexOf("\n{");
    if (at >= 0) { try { return JSON.parse(text.slice(at + 1)); } catch (_) {} }
    return {};
  }

  async function runOne(h, root, payload) {
    const win = /windows/i.test(navigator.userAgent) || /^[a-zA-Z]:\\/.test(root);
    const started = Date.now();
    let r;
    try {
      r = await TA().core.invoke("proc_pipe", {
        program: win ? "cmd" : "sh",
        args: win ? ["/d", "/s", "/c", h.command] : ["-c", h.command],
        input: JSON.stringify(payload),
        cwd: root,
        timeout: h.timeout,
      });
    } catch (err) {
      const entry = { event: h.event, command: h.command, ok: false, error: String(err?.message || err), ms: Date.now() - started };
      remember(entry);
      toast("Hook failed (" + h.event + "): " + entry.error.slice(0, 140), "warn", 6000);
      return { failed: true };
    }
    const out = parse(r.stdout);
    const entry = { event: h.event, command: h.command, ok: r.code === 0 || r.code === 2, code: r.code, ms: Date.now() - started, stderr: String(r.stderr || "").trim().slice(0, 2000) };
    remember(entry);
    if (r.code === 2) return { deny: true, reason: entry.stderr || "blocked by a hook", out };
    if (r.code !== 0) {
      toast("Hook failed (" + h.event + ", exit code " + r.code + "): " + (entry.stderr || h.command).slice(0, 140), "warn", 6000);
      return { failed: true, out };
    }
    return { out };
  }

  function remember(entry) {
    log.push({ ...entry, at: Date.now() });
    while (log.length > 50) log.shift();
  }

  const subjectOf = (event, payload) =>
    event === "beforeShellExecution" || event === "afterShellExecution" ? payload.command
      : event === "beforeMCPExecution" ? payload.tool_name
        : event === "beforeReadFile" || event === "afterFileEdit" ? payload.file_path
          : event === "beforeSubmitPrompt" ? payload.prompt : "";

  // Runs every hook for an event. For before* events the strictest answer wins: deny, then ask, then allow.
  async function run(event, payload, ctx = {}) {
    const root = ctx.root || ex()?.root?.();
    if (!root) return { permission: "allow" };
    const hooks = (await load(root)).filter((h) => h.event === event);
    if (!hooks.length) return { permission: "allow", none: true };
    if (!allowed()) return { permission: "allow", none: true };
    const full = { hook_event_name: event, conversation_id: ctx.conversation || null, workspace_roots: [root], source: "cooper", ...payload };
    const subject = String(subjectOf(event, payload) || "");
    let result = { permission: "allow", userMessage: "", agentMessage: "", continue: true, followup: "" };
    for (const h of hooks) {
      if (h.matcher && !h.matcher.test(subject)) continue;
      const r = await runOne(h, root, full);
      const o = r.out || {};
      const msgUser = o.userMessage || o.user_message || "";
      const msgAgent = o.agentMessage || o.agent_message || "";
      const perm = r.deny ? "deny" : String(o.permission || o.decision || "").toLowerCase();
      if (perm === "deny" || perm === "block") {
        return { permission: "deny", userMessage: msgUser || r.reason || "Blocked by a hook", agentMessage: msgAgent || r.reason || msgUser || "A project hook blocked this.", continue: false, hook: h.command };
      }
      if (perm === "ask") result = { ...result, permission: "ask", userMessage: msgUser || result.userMessage, agentMessage: msgAgent || result.agentMessage };
      if (o.continue === false) result = { ...result, continue: false, userMessage: msgUser || result.userMessage || "Stopped by a hook" };
      const follow = o.followup_message || o.followupMessage;
      if (follow) result.followup = String(follow);
      if (!result.userMessage && msgUser) result.userMessage = msgUser;
      if (!result.agentMessage && msgAgent) result.agentMessage = msgAgent;
    }
    return result;
  }

  // The hook point a tool call passes before it runs, if any.
  function beforeTool(name, p, input) {
    if (name === "run_command" || name === "run_in_terminal") return { event: "beforeShellExecution", payload: { command: p.command, cwd: p.cwd || null } };
    if (String(name).startsWith("mcp__")) return { event: "beforeMCPExecution", payload: { tool_name: name, tool_input: input || {} } };
    if (name === "read_file") {
      let path = p?.path;
      try { if (!path && input?.path) path = window.app.aiTools?.resolve?.(input.path); } catch (_) {}
      if (path) return { event: "beforeReadFile", payload: { file_path: path } };
    }
    return null;
  }

  async function gate(name, p, input, ctx = {}) {
    const point = beforeTool(name, p, input);
    if (!point) return { permission: "allow", none: true };
    if (point.event === "beforeReadFile") {
      try {
        const path = point.payload.file_path;
        let content = window.app.explorer?.textOf?.(path);
        if (content == null) content = await fsx().readText(path);
        point.payload.content = content.length > 100000 ? content.slice(0, 100000) : content;
      } catch (_) {}
    }
    return run(point.event, point.payload, ctx);
  }

  async function afterTool(name, input, p, r, ctx = {}) {
    if ((name === "write_file" || name === "edit_file") && p?.path) {
      const edits = name === "edit_file" ? [{ old_string: String(input?.old_str ?? ""), new_string: String(input?.new_str ?? "") }] : [{ old_string: p.before ?? "", new_string: String(input?.content ?? "") }];
      const res = await run("afterFileEdit", { file_path: p.path, edits }, ctx);
      if (!res.none) {
        let now = null;
        try { now = await fsx().readText(p.path); } catch (_) {}
        if (now != null && now !== p.after) {
          res.changed = true;
          try { await window.app.explorer?.reload?.([p.path]); } catch (_) {}
        }
      }
      return res;
    }
    if (name === "run_command" && p?.command) {
      return run("afterShellExecution", { command: p.command, cwd: p.cwd || null, output: String(r?.output ?? "").slice(-20000), exit_code: r?.failed ? 1 : 0 }, ctx);
    }
    return null;
  }

  window.app.aiHooks = {
    EVENTS,
    load,
    run,
    gate,
    afterTool,
    log: () => log.slice(),
    count: async (root) => (await load(root || ex()?.root?.()).catch(() => [])).length,
    forget: () => { cache = { root: null, at: 0, list: null }; },
  };
})();
