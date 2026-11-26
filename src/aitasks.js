(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const K = () => window.app.aiKit;
  const T = () => window.app.aiTools;
  const W = () => window.app.aiWorktree;
  const cfg = () => window.app.config || {};
  const ex = () => window.app.explorer;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const MAX_RUNNING = 4;
  const BACKGROUND_NOTE = "\n\nThis is a background task: the user is busy with other things and is not watching. Work on your own until the task is done, then end with a short report of what you did and anything left open. Do not ask questions; when something is unclear, make a sensible choice and mention it in the report.";
  const MAX_STEPS = 60;
  const KEEP = 20;
  const SKIP_TOOLS = new Set(["look_at_screen"]);
  const STATUS = { running: "Running", waiting: "Waiting for you", done: "Done", failed: "Failed", stopped: "Stopped" };
  const HELPER_NOTE = "\n\nYou are a helper that the main assistant started to research one part of a bigger task, next to other helpers. You can only read: look things up and report what you found, with file paths and line numbers, as briefly as you can while keeping every fact the main assistant needs. Do not ask questions and do not propose changes it did not ask for.";
  const copyNote = (wt) => "\n\nYou work in your own copy of the project (a git worktree) at " + wt.wroot + ", not in the user's folder, so you cannot disturb their files or other tasks. Relative paths, searches and commands all run inside this copy. Folders that git ignores, such as node_modules or build output, are not in the copy; install or build them first if you need to run something. When you finish, the user reviews your changes and applies them to their project, so leave the copy in a finished state and do not commit.";
  let cleaned = new Set();

  const tasks = [];
  const listeners = new Set();
  let sheet = null;
  let ticker = 0;

  const live = (t) => t.status === "running" || t.status === "waiting";

  function changed() {
    const n = tasks.filter(live).length;
    for (const fn of listeners) {
      try { fn({ total: tasks.length, running: n, waiting: tasks.filter((t) => t.status === "waiting").length }); } catch (err) { console.error("[Cooper] tasks:", err); }
    }
    paint();
  }

  function titleOf(text) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    return t.length > 60 ? t.slice(0, 58) + "…" : t || "Task";
  }

  function permission() {
    const m = cfg().aiMode;
    if (m === "plan") return "edits";
    return ["ask", "edits", "full", "chat"].includes(m) ? m : "ask";
  }

  function tell(title, body, sound) {
    if (!K().notify(title, body, sound)) window.app.sound?.play?.(sound || "ok");
  }

  function start(content, opts = {}) {
    const text = K().textOf(content).trim();
    if (!text) return null;
    if (!opts.force && tasks.filter(live).length >= MAX_RUNNING) { toast("At most " + MAX_RUNNING + " background tasks can run at once", "warn"); return null; }
    const s = AI().settings();
    const provider = opts.provider || s.provider;
    const copy = opts.readOnly ? false : opts.worktree !== undefined ? opts.worktree : (cfg().aiTaskWorktree !== false ? "auto" : false);
    const t = {
      id: "t-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: opts.title || titleOf(text),
      kind: opts.kind || "task",
      root: opts.root !== undefined ? opts.root : ex()?.root?.() || null,
      provider,
      model: opts.model || (provider === s.provider ? (s.provider === "ollama" ? s.ollamaModel || s.model : s.model) : AI().modelOf(provider)),
      copy,
      wt: null,
      diff: null,
      outcome: "",
      group: opts.group || null,
      showDiff: false,
      mode: opts.readOnly ? "read" : permission(),
      readOnly: !!opts.readOnly,
      extra: opts.tools || [],
      system: opts.system || "",
      status: "running",
      steps: 0,
      startedAt: Date.now(),
      endedAt: 0,
      activity: "Starting…",
      messages: [{ role: "user", content }],
      changes: [],
      pending: null,
      handle: null,
      stop: false,
      result: "",
      error: "",
      chatId: null,
      reverted: false,
      onDone: opts.onDone,
    };
    tasks.unshift(t);
    while (tasks.length > KEEP) {
      const i = tasks.map(live).lastIndexOf(false);
      if (i < 0) break;
      tasks.splice(i, 1);
    }
    changed();
    run(t);
    if (!opts.quiet) toast("Running in the background · open Tasks to follow it", "info", 3500);
    return t;
  }

  function toolsFor(t) {
    let list;
    if (t.readOnly) list = T().TOOLS.filter((x) => T().readOnly(x.name) && !["remember", "forget", "run_subagents"].includes(x.name));
    else if (t.mode === "chat") list = [];
    else if (t.wt) list = T().TOOLS.filter((x) => W().TOOLS.has(x.name));
    else list = T().TOOLS;
    return list.filter((x) => !SKIP_TOOLS.has(x.name)).concat(t.extra.map((x) => x.def));
  }

  async function verifyTask(t) {
    const V = window.app.aiVerify;
    const root = t.wt ? t.wt.wroot : t.root;
    if (!V?.enabled() || !root || !V.trusted()) return null;
    const checks = await V.detect(root).catch(() => []);
    if (!checks.length) return null;
    t.activity = "Checking its work…";
    changed();
    const results = await V.run(root, checks, {
      stopped: () => t.stop,
      onRunning: (id, c) => { t.handle = { id, stopped: false }; t.activity = "Checking: " + c.command; changed(); },
    });
    t.handle = null;
    t.checks = { round: t.verifyRound, results };
    changed();
    if (t.stop) return null;
    return { failed: results.some((r) => !r.ok), report: V.report(results, t.verifyRound) };
  }

  async function makeCopy(t) {
    if (!t.copy || !t.root || !W()) return;
    t.activity = "Making a copy of the project…";
    changed();
    try {
      if (!cleaned.has(t.root)) {
        cleaned.add(t.root);
        const keep = new Set(tasks.filter((x) => x.wt).map((x) => String(x.wt.path).replace(/\\/g, "/").replace(/\/+$/, "")));
        W().cleanup(t.root, keep).catch(() => {});
      }
      t.wt = await W().create(t.root, t.id);
    } catch (err) {
      if (t.copy === true) throw err;
      t.wt = null;
      t.copyNote = errText(err);
    }
  }

  async function run(t) {
    try {
      await makeCopy(t);
      if (t.stop) throw new Error("Stopped");
      const system = await AI().buildSystem(t.wt ? t.wt.wroot : t.root, { chatOnly: t.mode === "chat" }) + BACKGROUND_NOTE + (t.wt ? copyNote(t.wt) : "") + (t.system || "");
      const tools = toolsFor(t);
      const override = t.provider === "ollama" ? { provider: "ollama", ollamaModel: t.model } : { provider: t.provider, model: t.model };
      for (let step = 0; step < MAX_STEPS; step++) {
        if (t.stop) throw new Error("Stopped");
        t.activity = step ? "Working…" : "Thinking…";
        changed();
        t.handle = { id: null, stopped: false };
        const res = await AI().turn({ system, messages: t.messages, tools, handle: t.handle, override });
        t.messages.push({ role: "assistant", content: res.content });
        t.steps++;
        const uses = res.content.filter((b) => b.type === "tool_use");
        if (!uses.length) {
          t.result = res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
          if ((t.edited || 0) > (t.verifiedEdits || 0) && !t.readOnly && !t.stop) {
            t.verifiedEdits = t.edited;
            t.verifyRound = (t.verifyRound || 0) + 1;
            const v = await verifyTask(t);
            if (v?.failed && t.verifyRound < window.app.aiVerify.MAX_ROUNDS && !t.stop) {
              t.messages.push({ role: "user", content: [{ type: "text", text: "<cooper_note>\n" + v.report + "\n</cooper_note>" }] });
              continue;
            }
          }
          break;
        }
        const results = [];
        for (const u of uses) results.push(await tool(t, u, res));
        t.messages.push({ role: "user", content: results });
        if (step === MAX_STEPS - 1) t.result = "Paused after " + MAX_STEPS + " steps. Open the chat and send a message to let it continue.";
      }
      t.status = "done";
    } catch (err) {
      if (t.stop || err instanceof AI().StopError || /^Stopped$/.test(errText(err))) t.status = "stopped";
      else { t.status = "failed"; t.error = errText(err); }
    } finally {
      t.endedAt = Date.now();
      t.pending = null;
      t.handle = null;
      t.activity = t.wt ? "Collecting its changes…" : "";
      if (t.wt) {
        changed();
        try { t.diff = await W().changes(t.wt); } catch (err) { t.diff = { files: [], text: "", error: errText(err) }; }
        t.activity = "";
        if (!t.diff.files.length && !t.diff.error) { await W().remove(t.wt).catch(() => {}); t.outcome = "empty"; }
        else if (t.diff.files.length && window.app.aiReviewer?.enabled() && t.status === "done") {
          t.activity = "A second reviewer is reading its changes…";
          changed();
          try { t.review = await window.app.aiReviewer.review([], { diff: t.diff.text, request: K().textOf(t.messages[0]?.content) }); }
          catch (err) { t.review = { error: errText(err) }; }
          t.activity = "";
        }
      }
      await persist(t).catch((err) => console.warn("[Cooper] task save:", err));
      try { t.onDone?.(t); } catch (err) { console.error("[Cooper] task:", err); }
      changed();
      if (t.status === "done" && t.wt && t.diff?.files.length) tell("Background task finished", t.title + " · " + t.diff.files.length + (t.diff.files.length === 1 ? " file" : " files") + " changed in its copy · review and apply them in Tasks");
      else if (t.status === "done") tell("Background task finished", t.title + (t.result ? " · " + t.result : ""));
      else if (t.status === "failed") tell("Background task failed", t.title + " · " + t.error, "err");
    }
  }

  async function tool(t, u, res) {
    const result = (text, isError) => ({ type: "tool_result", tool_use_id: u.id, content: String(text), ...(isError ? { is_error: true } : {}) });
    if (t.stop) return result("Stopped by the user before this ran.", true);
    if (res.stop_reason === "max_tokens") return result("Your output hit the length limit before this tool call was complete, so it did not run. Split the work into smaller steps.", true);
    if (res.invalid?.[u.id] != null) return result(JSON.stringify({ INVALID_JSON: String(res.invalid[u.id]).slice(0, 2000) }), true);
    const extra = t.extra.find((x) => x.def.name === u.name);
    if (extra) {
      t.activity = extra.label || u.name;
      changed();
      try { return result(await extra.run(u.input || {}, t)); }
      catch (err) { return result(errText(err), true); }
    }
    if (SKIP_TOOLS.has(u.name) || !toolsFor(t).some((x) => x.name === u.name)) return result(t.wt ? "That tool is not available while this task works in its own copy of the project." : "That tool is not available in a background task.", true);
    let input = u.input || {};
    if (t.wt) {
      try { input = W().mapInput(t.wt, u.name, input); }
      catch (err) { return result(errText(err), true); }
    }
    let p;
    try { p = await T().plan(u.name, input); }
    catch (err) { return result(t.wt ? W().mapOutput(t.wt, errText(err)) : errText(err), true); }
    if (t.wt && p.kind === "edit") p.outside = false;
    t.activity = T().label(u.name) + (T().preview(u.name, u.input || {}) ? " " + T().preview(u.name, u.input || {}) : "");
    changed();
    const hookCtx = { root: t.wt ? t.wt.wroot : t.root, conversation: t.chatId || t.id };
    const hook = await window.app.aiHooks?.gate(u.name, p, input, hookCtx).catch(() => null);
    if (hook?.permission === "deny") return result(hook.agentMessage || "A project hook blocked this.", true);
    if (hook?.permission === "ask" && !t.readOnly) {
      const ok = await ask(t, p);
      if (!ok) return result("The user declined this action.", true);
    } else if (p.kind !== "read" && (t.readOnly || T().needsApproval(p, t.mode)) && !(window.app.aiChat?.isAllowed?.(p))) {
      if (t.readOnly) return result("This task may only read.", true);
      const ok = await ask(t, p);
      if (!ok) return result("The user declined this action.", true);
      if (t.stop) return result("Stopped by the user.", true);
    }
    try {
      if (t.wt && u.name === "git") {
        const g = await invoke("git_run", { cwd: t.wt.wroot, args: p.args, input: null, timeout: 300 });
        const out = ((g.stdout || "") + (g.stderr ? (g.stdout ? "\n" : "") + g.stderr : "")).trimEnd();
        return result(W().mapOutput(t.wt, "exit code " + g.code + "\n" + (out || "(no output)")), false);
      }
      const r = await T().execute(u.name, input, p, {});
      if (p.kind === "edit") t.edited = (t.edited || 0) + 1;
      if (p.kind === "edit" && !t.wt) { K().recordChange(t.changes, u.name, p); window.app.aiReview?.track(u.name, p); }
      let text = typeof r.text === "string" ? r.text : String(r.text ?? "");
      const after = await window.app.aiHooks?.afterTool(u.name, input, p, r, hookCtx).catch(() => null);
      if (after?.changed) text += "\nA project hook changed the file after your edit (for example a formatter). Read it again before you edit it further.";
      if (/^(read_file|edit_file|write_file|read_notebook|edit_notebook)$/.test(u.name)) {
        t.rulesSent = t.rulesSent || new Set();
        const at = p.path || T().resolve(input.path || "");
        text += window.app.aiRules?.attach([at], t.rulesSent, t.wt ? t.wt.wroot : t.root) || "";
      }
      return result(t.wt ? W().mapOutput(t.wt, text) : text, false);
    } catch (err) {
      return result(t.wt ? W().mapOutput(t.wt, errText(err)) : errText(err), true);
    }
  }

  function ask(t, p) {
    return new Promise((resolve) => {
      t.status = "waiting";
      t.pending = {
        p,
        decide: (v) => {
          t.pending = null;
          if (t.status === "waiting") t.status = "running";
          changed();
          resolve(v);
        },
      };
      changed();
      toast("A background task is waiting for your approval · open Tasks", "warn", 6000);
      tell("A background task is waiting for you", t.title + " · " + (p.command || p.title || "approve the next step"), "warn");
    });
  }

  async function persist(t) {
    if (t.kind === "scan" || t.kind === "helper" || t.messages.length < 2) return;
    t.chatId = t.chatId || "c-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const messages = t.messages.slice();
    if (t.status !== "done") messages.push({ role: "assistant", content: [{ type: "text", text: t.status === "failed" ? "The background task stopped with an error: " + t.error : "The background task was stopped." }] });
    const chat = {
      id: t.chatId,
      title: "Task: " + t.title,
      provider: t.provider,
      model: t.model,
      root: t.root,
      created: t.startedAt,
      updated: Date.now(),
      cost: 0,
      messages,
      sets: t.changes.length ? [{ at: messages.length, changes: t.changes, reverted: t.reverted }] : [],
    };
    await invoke("ai_chat_save", { root: t.root || "", chat: JSON.stringify(chat) });
  }

  function stop(t) {
    if (!live(t)) return;
    t.stop = true;
    if (t.handle) { t.handle.stopped = true; AI().cancel(t.handle.id); }
    t.pending?.decide(false);
    t.activity = "Stopping…";
    changed();
  }

  async function open(t) {
    if (!t.chatId) return;
    close();
    if (await window.app.aiChat?.loadChatIn?.(t.root || "", t.chatId)) window.app.aiChat.open();
  }

  const waitingResult = (t) => !!(t.wt && !t.outcome && !live(t) && t.diff?.files.length);

  async function discard(t, quiet) {
    if (!t.wt || t.outcome || live(t)) return false;
    if (!quiet && !(await window.ui?.confirm?.("Throw away the changes this task made in its copy of the project?", "Discard"))) return false;
    t.busy = true;
    changed();
    await W().remove(t.wt).catch(() => {});
    t.busy = false;
    t.outcome = "discarded";
    changed();
    return true;
  }

  async function applyTask(t) {
    if (!waitingResult(t) || t.busy) return false;
    const others = t.group ? tasks.filter((x) => x !== t && x.group === t.group && x.wt && !x.outcome) : [];
    if (others.some(live)) { toast("Wait until the other tasks in this comparison have finished, or stop them", "info", 4000); return false; }
    if (others.length && !(await window.ui?.confirm?.("Apply this result to your project and discard the other " + (others.length === 1 ? "result" : others.length + " results") + "?", "Apply"))) return false;
    t.busy = true;
    changed();
    let r;
    try { r = await W().apply(t.wt); } catch (err) { r = { ok: false, error: errText(err) }; }
    t.busy = false;
    if (!r.ok) {
      t.applyError = r.error;
      toast("Could not apply the changes: " + String(r.error).slice(0, 200), "err", 8000);
      changed();
      return false;
    }
    await W().remove(t.wt).catch(() => {});
    for (const f of t.review?.findings || []) if (f.file && f.line) window.app.aiReview?.note?.(W().mainPath(t.wt, f.file), f.line, f.severity, f.message);
    t.outcome = "applied";
    t.conflicts = !!r.conflicts;
    t.applyError = "";
    for (const o of others) await discard(o, true);
    if (r.conflicts) toast("Applied with conflicts: some files have conflict markers to resolve", "warn", 8000);
    else toast("Applied " + r.files.length + (r.files.length === 1 ? " file" : " files") + " to your project", "ok", 3500);
    window.app.sound?.play?.("ok");
    changed();
    return true;
  }

  async function remove(t) {
    if (live(t)) return;
    if (waitingResult(t) && !(await discard(t))) return;
    const i = tasks.indexOf(t);
    if (i >= 0) tasks.splice(i, 1);
    changed();
  }

  function ago(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + "s";
    const m = Math.floor(s / 60);
    return m < 60 ? m + "m " + (s % 60) + "s" : Math.floor(m / 60) + "h " + (m % 60) + "m";
  }

  function row(t) {
    const box = el("div", "ai-task is-" + t.status);
    box.dataset.task = t.id;
    const head = el("div", "ai-task-head");
    head.append(el("span", "ai-task-title", t.title), el("span", "ai-task-state", STATUS[t.status]));
    box.append(head);
    const files = t.wt ? t.diff?.files.length || 0 : t.changes.length;
    const meta = [AI().shortModel?.(t.provider, t.model) || t.model || t.provider, t.steps + (t.steps === 1 ? " step" : " steps"), ago((t.endedAt || Date.now()) - t.startedAt), files ? files + (files === 1 ? " file changed" : " files changed") : "", t.wt ? "own copy" : ""].filter(Boolean).join(" · ");
    box.append(el("div", "ai-task-meta", meta));
    if (t.copyNote && t.copy) box.append(el("div", "ai-task-note", "Works in your folder: " + t.copyNote));
    if (t.review && !live(t)) {
      const f = t.review.findings || [];
      const line = el("div", "ai-task-checks " + (t.review.error ? "" : f.length ? "is-fail" : "is-ok"),
        t.review.error ? "Second reviewer could not finish: " + t.review.error
          : f.length ? "⚠ Second reviewer (" + t.review.reviewer + ") found " + f.length + (f.length === 1 ? " problem: " : " problems: ") + f.map((x) => x.file + (x.line ? ":" + x.line : "") + " " + x.message).join(" · ")
            : "✓ Second reviewer (" + t.review.reviewer + ") found no problems");
      line.title = f.map((x) => x.file + ":" + x.line + " " + x.message).join("\n");
      box.append(line);
    }
    if (t.checks?.results.length && !live(t)) {
      const bad = t.checks.results.filter((r) => !r.ok);
      box.append(el("div", "ai-task-checks " + (bad.length ? "is-fail" : "is-ok"), bad.length
        ? "✗ " + bad.length + " of " + t.checks.results.length + (t.checks.results.length === 1 ? " check fails: " : " checks fail: ") + bad.map((r) => r.name).join(", ")
        : "✓ Checks pass" + (t.checks.round > 1 ? " after " + t.checks.round + " rounds" : "") + ": " + t.checks.results.map((r) => r.name).join(", ")));
    }
    if (live(t) && t.activity) box.append(el("div", "ai-task-activity", t.activity));
    if (t.status === "done" && t.result) box.append(el("div", "ai-task-result", t.result.length > 280 ? t.result.slice(0, 278) + "…" : t.result));
    if (t.status === "failed") box.append(el("div", "ai-tool-err", t.error));
    if (t.wt && !live(t)) box.append(resultView(t));
    if (t.pending) {
      const p = t.pending.p;
      const ask = el("div", "ai-task-ask");
      const what = (p.kind === "command" ? "Wants to run: " : "Wants to: ") + (p.command || p.title || "do the next step") + (p.outside ? " (outside the project folder)" : "");
      ask.append(el("div", "ai-task-ask-text", t.wt ? W().mapOutput(t.wt, what) : what));
      const btns = el("div", "ai-task-ask-btns");
      const no = el("button", "modal-btn", "Decline");
      const yes = el("button", "modal-btn primary", p.kind === "command" ? "Run" : "Apply");
      no.type = yes.type = "button";
      no.addEventListener("click", () => t.pending?.decide(false));
      yes.addEventListener("click", () => t.pending?.decide(true));
      btns.append(no, yes);
      ask.append(btns);
      box.append(ask);
    }
    const foot = el("div", "ai-task-foot");
    const button = (label, run, cls) => {
      const b = el("button", "ai-code-btn" + (cls ? " " + cls : ""), label);
      b.type = "button";
      b.addEventListener("click", run);
      foot.append(b);
    };
    if (live(t)) button("Stop", () => stop(t), "ai-task-stop");
    else {
      if (waitingResult(t)) {
        button(t.showDiff ? "Hide changes" : "Review", () => { t.showDiff = !t.showDiff; paint(); }, "ai-task-review");
        button(t.busy ? "Applying…" : "Apply", () => applyTask(t), "ai-task-apply");
        button("Discard", () => discard(t), "ai-task-discard");
      }
      if (t.chatId) button("Open chat", () => open(t), "ai-task-open");
      button("Remove", () => remove(t), "ai-task-remove");
    }
    if (foot.childNodes.length) box.append(foot);
    return box;
  }

  function resultView(t) {
    const box = el("div", "ai-task-changes");
    if (t.diff?.error) { box.append(el("div", "ai-tool-err", "Could not read its changes: " + t.diff.error)); return box; }
    if (t.outcome === "empty" || (t.diff && !t.diff.files.length)) { box.append(el("div", "ai-task-note", "It made no changes.")); return box; }
    if (t.outcome === "applied") { box.append(el("div", "ai-task-note is-ok", t.conflicts ? "Applied to your project, with conflicts to resolve" : "Applied to your project · each block waits for review in the editor")); return box; }
    if (t.outcome === "discarded") { box.append(el("div", "ai-task-note", "Discarded")); return box; }
    if (!t.diff) return box;
    if (t.applyError) box.append(el("div", "ai-tool-err", "Could not apply: " + t.applyError));
    const list = el("div", "ai-task-files");
    for (const f of t.diff.files) {
      const row = el("div", "ai-task-file");
      row.append(el("span", "ai-task-file-name", f.path), el("span", "ai-task-file-tag" + (f.status === "A" ? " is-new" : f.status === "D" ? " is-del" : ""),
        f.binary ? "binary" : f.status === "A" ? "new · +" + f.added : f.status === "D" ? "deleted" : "+" + f.added + " −" + f.removed));
      list.append(row);
    }
    box.append(list);
    if (t.showDiff) {
      const pre = el("div", "ai-task-diff");
      for (const line of t.diff.text.split("\n")) {
        const cls = /^(\+\+\+|---|diff |index |new file|deleted file)/.test(line) ? " is-head" : line.startsWith("@@") ? " is-hunk" : line.startsWith("+") ? " is-add" : line.startsWith("-") ? " is-del" : "";
        pre.append(el("div", "ai-task-diff-line" + cls, line || " "));
      }
      box.append(pre);
    }
    return box;
  }

  async function modelChoices() {
    const out = [];
    const list = await AI().providers().catch(() => []);
    const s = AI().settings();
    for (const p of list) {
      if (p.id === "ollama") { const m = AI().modelOf("ollama"); if (m) out.push({ provider: "ollama", model: m, label: "Ollama · " + AI().shortModel("ollama", m) }); continue; }
      if (p.needs_key !== false && !p.has_key) continue;
      if (p.id === "claude") {
        for (const m of AI().claudeModels?.() || []) out.push({ provider: "claude", model: m.id, label: m.label || m.id });
        continue;
      }
      const m = AI().modelOf(p.id);
      if (m) out.push({ provider: p.id, model: m, label: AI().providerName(p.id) + " · " + AI().shortModel(p.id, m) });
    }
    for (const o of out) o.current = o.provider === s.provider && o.model === (s.provider === "ollama" ? s.ollamaModel || s.model : s.model);
    return out;
  }

  // One request, several models, each in its own copy: their results can be compared and one applied.
  function startMany(text, models, opts = {}) {
    const list = (models || []).filter(Boolean);
    if (!String(text || "").trim() || !list.length) return [];
    const room = MAX_RUNNING - tasks.filter(live).length;
    if (list.length > room) { toast("Only " + room + " more " + (room === 1 ? "task" : "tasks") + " can run right now (at most " + MAX_RUNNING + " at once)", "warn", 5000); return []; }
    const group = list.length > 1 ? "g-" + Date.now().toString(36) : null;
    const out = [];
    for (const m of list) {
      const t = start(String(text), { ...opts, provider: m.provider, model: m.model, group, quiet: true, worktree: opts.worktree ?? (list.length > 1 ? true : undefined), title: titleOf(text) + (list.length > 1 ? " · " + (AI().shortModel?.(m.provider, m.model) || m.model) : "") });
      if (t) out.push(t);
    }
    if (out.length) toast(out.length > 1 ? "Running " + out.length + " tasks side by side, each in its own copy" : "Running in the background · open Tasks to follow it", "info", 3500);
    return out;
  }

  function buildForm() {
    const form = el("div", "ai-task-new");
    const input = el("textarea", "ai-task-input");
    input.rows = 3;
    input.placeholder = "What should the task do? It works on its own while you keep going.";
    input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } });
    const models = el("div", "ai-task-models");
    models.append(el("span", "ai-task-models-note", "Loading models…"));
    const copy = el("label", "ai-task-copy");
    const check = el("input");
    check.type = "checkbox";
    check.checked = cfg().aiTaskWorktree !== false;
    check.addEventListener("change", () => window.app.updateConfig?.("aiTaskWorktree", check.checked));
    copy.append(check, document.createTextNode(" Each task works in its own copy of the project (git worktree)"));
    const startBtn = el("button", "modal-btn primary ai-task-start", "Start");
    startBtn.type = "button";
    startBtn.addEventListener("click", () => go());
    const foot = el("div", "ai-task-new-foot");
    foot.append(copy, startBtn);
    form.append(input, models, foot);
    modelChoices().then((list) => {
      models.replaceChildren();
      if (!list.length) { models.append(el("span", "ai-task-models-note", "Connect an AI model first (Models)")); return; }
      models.append(el("span", "ai-task-models-note", "Run with:"));
      for (const m of list) {
        const lab = el("label", "ai-task-model");
        const box = el("input");
        box.type = "checkbox";
        box.checked = !!m.current;
        box.dataset.provider = m.provider;
        box.dataset.model = m.model;
        lab.append(box, document.createTextNode(" " + m.label));
        models.append(lab);
      }
      if (!list.some((m) => m.current)) models.querySelector("input")?.click();
    });
    function go() {
      const picked = [...models.querySelectorAll("input:checked")].map((b) => ({ provider: b.dataset.provider, model: b.dataset.model }));
      if (!input.value.trim()) { input.focus(); return; }
      if (!picked.length) { toast("Pick at least one model", "info"); return; }
      const started = startMany(input.value.trim(), picked, { worktree: check.checked ? (picked.length > 1 ? true : "auto") : false });
      if (started.length) input.value = "";
    }
    return form;
  }

  function paint() {
    if (!sheet) return;
    const body = sheet.querySelector(".ai-task-list");
    if (!body) return;
    body.replaceChildren();
    body.append(el("div", "ai-sheet-lead", "Background tasks"));
    body.append(el("div", "ai-section-note", "Press Ctrl+Enter in the message box, or use the box above, to run a request in the background while you keep chatting. Tick several models to have each do the same task in its own copy and keep the best result. Up to " + MAX_RUNNING + " run at once; each one is saved in History when it ends."));
    if (!tasks.length) { body.append(el("div", "ai-empty-text ai-hist-empty", "No background tasks yet.")); return; }
    for (const t of tasks) body.append(row(t));
  }

  function close() {
    if (!sheet) return;
    clearInterval(ticker);
    sheet.parentElement?.classList.remove("has-sheet");
    sheet.remove();
    sheet = null;
  }

  function show() {
    window.app.aiChat?.open?.();
    const wrap = document.querySelector("#panel-ai .ai");
    if (!wrap) return;
    window.app.aiConnect?.close?.();
    window.app.aiGuide?.close?.();
    window.app.aiMemory?.close?.();
    window.app.aiChat?.closeHistory?.();
    close();
    sheet = el("div", "ai-sheet ai-tasks");
    const head = el("div", "ai-sheet-head");
    const back = el("button", "icon-btn");
    back.type = "button";
    back.title = "Back to the chat";
    back.innerHTML = icon("chev-left", 14);
    back.addEventListener("click", close);
    head.append(back, el("span", "ai-sheet-title", "Tasks"));
    const body = el("div", "ai-sheet-body");
    body.append(buildForm(), el("div", "ai-task-list"));
    sheet.append(head, body);
    wrap.append(sheet);
    wrap.classList.add("has-sheet");
    paint();
    ticker = setInterval(() => { if (tasks.some(live)) paint(); }, 1000);
  }

  // Helpers for the main assistant (the run_subagents tool): up to four read-only tasks side by side,
  // each ending with a report. Stopping the chat stops them.
  function helpers(list, opts = {}) {
    return new Promise((resolve) => {
      const results = new Array(list.length);
      const running = new Set();
      let left = list.length;
      const finish = (i, value) => {
        results[i] = value;
        if (--left === 0) { clearInterval(watch); resolve(results); }
      };
      list.forEach((x, i) => {
        const title = String(x.title || titleOf(x.prompt)).slice(0, 60);
        const t = start(String(x.prompt), {
          readOnly: true, quiet: true, force: true, kind: "helper", worktree: false,
          title: "Helper: " + title, system: HELPER_NOTE,
          onDone: (task) => { running.delete(task); finish(i, { title, status: task.status, result: task.result, error: task.error, steps: task.steps }); },
        });
        if (!t) finish(i, { title, status: "failed", error: "could not start" });
        else running.add(t);
      });
      const watch = setInterval(() => { if (opts.stopped?.()) for (const t of [...running]) stop(t); }, 300);
      if (!list.length) { clearInterval(watch); resolve(results); }
    });
  }

  window.app.aiTasks = {
    start,
    helpers,
    startMany,
    apply: applyTask,
    discard,
    modelChoices,
    show,
    close,
    stop,
    list: () => tasks.slice(),
    running: () => tasks.filter(live).length,
    isOpen: () => !!sheet,
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();
