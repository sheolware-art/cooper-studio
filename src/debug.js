(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const el = (id) => document.getElementById(id);
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 14) || "";
  const isWin = /Windows/i.test(navigator.userAgent);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let homeDir = null;
  async function short(p) {
    const s = String(p || "");
    if (homeDir === null) homeDir = String(await TA()?.path?.homeDir?.().catch(() => "") || "").replace(/[\\/]+$/, "");
    if (!homeDir || !/^[\\/]|^[A-Za-z]:/.test(s)) return s;
    const same = isWin ? s.toLowerCase().startsWith(homeDir.toLowerCase()) : s.startsWith(homeDir);
    return same && (s.length === homeDir.length || /[\\/]/.test(s[homeDir.length])) ? "~" + s.slice(homeDir.length) : s;
  }

  const bps = new Map();
  const bpDecos = new WeakMap();
  let bpTimer = 0;

  const S = {
    B: null, kind: null, status: "idle", path: null, root: null, reason: null, exception: null,
    frames: [], frameId: null, scopes: [], expanded: new Set(), children: new Map(),
    terminal: null, exitCode: undefined, runtime: null,
  };
  let stoppedDecos = [];
  let stoppedModel = null;

  const storeKey = () => "cooper.breakpoints:" + String(ex()?.root?.() || "").replace(/[\\/]+$/, "");

  function loadBreakpoints() {
    bps.clear();
    try {
      const data = JSON.parse(localStorage.getItem(storeKey()) || "{}");
      for (const [p, list] of Object.entries(data)) if (Array.isArray(list) && list.length) bps.set(p, list.map((b) => ({ line: b.line, condition: b.condition || "", hit: b.hit || "", log: b.log || "" })));
    } catch (_) {}
    for (const m of monaco.editor.getModels()) paintBreakpoints(m);
  }

  function saveBreakpoints() {
    if (!ex()?.root?.()) return;
    const data = {};
    for (const [p, list] of bps) if (list.length) data[p] = list.map((b) => ({ line: b.line, ...(b.condition ? { condition: b.condition } : {}), ...(b.hit ? { hit: b.hit } : {}), ...(b.log ? { log: b.log } : {}) }));
    try {
      if (Object.keys(data).length) localStorage.setItem(storeKey(), JSON.stringify(data));
      else localStorage.removeItem(storeKey());
    } catch (_) {}
  }

  function pathOfModel(model) {
    if (!model || model.uri.scheme !== "file") return null;
    const uri = model.uri.toString();
    return (ex()?.openPaths?.() || []).find((p) => !ex().isUntitled?.(p) && monaco.Uri.file(p).toString() === uri) || model.uri.fsPath;
  }

  function modelOfPath(path) {
    return monaco.editor.getModel(monaco.Uri.file(path));
  }

  function paintBreakpoints(model) {
    if (!model || model.isDisposed()) return;
    const path = pathOfModel(model);
    const list = (path && bps.get(path)) || [];
    const decos = list.map((b) => ({
      range: new monaco.Range(b.line, 1, b.line, 1),
      options: {
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        glyphMarginClassName: "cooper-bp" + (b.log ? " is-log" : b.condition || b.hit ? " is-cond" : "") + (b.verified === false ? " is-unverified" : ""),
        glyphMarginHoverMessage: { value: describe(b) + " · click to remove" },
      },
    }));
    bpDecos.set(model, model.deltaDecorations(bpDecos.get(model) || [], decos));
    syncGlyphMargin();
  }

  const md = (t) => String(t).replace(/[`*_[\]]/g, "\\$&");

  function describe(b) {
    const parts = [];
    if (b.condition) parts.push("when " + md(b.condition));
    if (b.hit) parts.push("after " + md(hitLabel(b.hit)));
    return (b.log ? "Logpoint · logs \"" + md(b.log) + "\"" : "Breakpoint") + (parts.length ? " " + parts.join(", ") : "");
  }

  function hitLabel(hit) {
    const m = /^\s*(>=|>|==|=|%)?\s*(\d+)\s*$/.exec(String(hit));
    if (!m) return String(hit);
    const n = Number(m[2]);
    const op = m[1] || ">=";
    return op === "%" ? "every " + n + " hits" : op === ">" ? "more than " + n + " hits" : op === "=" || op === "==" ? "exactly hit " + n : n + " hits";
  }

  function hitValid(hit) {
    return !hit || /^\s*(>=|>|==|=|%)?\s*\d+\s*$/.test(String(hit));
  }

  function setOptions(path, line, opts) {
    if (!path || !line) return null;
    const list = bps.get(path) || [];
    let b = list.find((x) => x.line === line);
    if (!b) { b = { line, condition: "", hit: "", log: "" }; list.push(b); }
    for (const k of ["condition", "hit", "log"]) if (opts[k] !== undefined) b[k] = String(opts[k] || "");
    if (!hitValid(b.hit)) throw new Error("A hit count looks like 5, >=5, >5, =5 or %5");
    list.sort((x, y) => x.line - y.line);
    bps.set(path, list);
    saveBreakpoints();
    const model = modelOfPath(path);
    if (model) paintBreakpoints(model);
    if (live()) sendBreakpoints(path);
    renderPanel();
    return { ...b };
  }

  function cdpCondition(b, key) {
    const parts = [];
    if (b.condition) parts.push("(" + b.condition + ")");
    if (b.hit) {
      const m = /^\s*(>=|>|==|=|%)?\s*(\d+)\s*$/.exec(b.hit);
      if (m) {
        const count = "((globalThis.__cooperHits || (globalThis.__cooperHits = {}))[" + JSON.stringify(key) + "] = (globalThis.__cooperHits[" + JSON.stringify(key) + "] || 0) + 1)";
        const n = Number(m[2]);
        const op = m[1] || ">=";
        parts.push(op === "%" ? "(" + count + " % " + n + " === 0)" : "(" + count + " " + (op === "=" || op === "==" ? "===" : op) + " " + n + ")");
      }
    }
    if (b.log) {
      const tpl = String(b.log).replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${").replace(/\{([^{}]+)\}/g, "${$1}");
      parts.push("(console.log(`" + tpl + "`), false)");
    }
    return parts.join(" && ");
  }

  function trackMoves(model) {
    const path = pathOfModel(model);
    const ids = bpDecos.get(model);
    const list = path && bps.get(path);
    if (!ids?.length || !list?.length) return;
    let moved = false;
    ids.forEach((id, i) => {
      const r = model.getDecorationRange(id);
      if (r && list[i] && list[i].line !== r.startLineNumber) { list[i].line = r.startLineNumber; moved = true; }
    });
    if (!moved) return;
    const seen = new Set();
    bps.set(path, list.filter((b) => !seen.has(b.line) && seen.add(b.line)));
    saveBreakpoints();
    clearTimeout(bpTimer);
    bpTimer = setTimeout(() => { paintBreakpoints(model); if (live()) sendBreakpoints(path); }, 400);
  }

  function toggleBreakpoint(path, line, condition) {
    if (!path || !line) return;
    const list = bps.get(path) || [];
    const at = list.findIndex((b) => b.line === line);
    if (condition !== undefined) {
      if (at >= 0) list[at].condition = condition; else list.push({ line, condition });
    } else if (at >= 0) list.splice(at, 1);
    else list.push({ line, condition: "" });
    list.sort((a, b) => a.line - b.line);
    if (list.length) bps.set(path, list); else bps.delete(path);
    saveBreakpoints();
    const model = modelOfPath(path);
    if (model) paintBreakpoints(model);
    if (live()) sendBreakpoints(path);
    renderPanel();
  }

  const JS_FILE = /\.(m|c)?js$/i;
  const TS_FILE = /\.(m|c)?ts$/i;

  const EXT_DEBUG = new Map();

  function expand(value, vars) {
    if (typeof value === "string") return value.replace(/\$\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    if (Array.isArray(value)) return value.map((v) => expand(v, vars));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expand(v, vars)]));
    return value;
  }

  function addAdapter(lang, spec) {
    EXT_DEBUG.set(lang, {
      name: spec.label || lang,
      extension: spec.extension,
      handles: { test: () => true },
      async prepare({ path, root, dir }) {
        const found = (await which([spec.command]))[spec.command];
        if (!found) { toast("Debugging " + (spec.label || lang) + " needs " + spec.command + " (from the " + spec.extensionName + " extension), which was not found", "err", 8000); return null; }
        const base = fsx().baseName(path);
        const vars = { file: path, fileDirname: dir, fileBasename: base, fileBasenameNoExtension: base.replace(/\.[^.]+$/, ""), workspaceFolder: root || dir, extensionPath: spec.extensionPath || "" };
        const launch = expand({ name: "Debug " + base, request: spec.request || "launch", ...(spec.launch || {}) }, vars);
        return { command: found, args: expand(spec.args || [], vars), adapterID: spec.type || lang, label: spec.label || spec.command, runtime: launch.program || path, target: launch.program || path, request: spec.request || "launch", launch };
      },
    });
  }

  function removeAdapters(extension) {
    for (const [lang, spec] of [...EXT_DEBUG]) if (spec.extension === extension) EXT_DEBUG.delete(lang);
  }

  function kindOf(model) {
    if (!model || model.uri.scheme !== "file") return null;
    const lang = model.getLanguageId();
    if (lang === "python") return "python";
    if (lang === "rust" || lang === "c" || lang === "cpp" || lang === "zig") return "native";
    if (lang === "kotlin" && /\.kt$/i.test(model.uri.path)) return "kotlin";
    if (lang === "swift") return "swift";
    if (lang === "elixir") return "elixir";
    if (lang === "go") return "go";
    if (lang === "java" || lang === "csharp" || lang === "ruby" || lang === "php" || lang === "dart") return lang;
    if (lang === "javascript" && JS_FILE.test(model.uri.path)) return "node";
    if (lang === "typescript" && TS_FILE.test(model.uri.path)) return "node";
    if (EXT_DEBUG.has(lang)) return "ext:" + lang;
    return null;
  }

  function wantsGlyphs(ed) {
    const m = (ed || window.editor)?.getModel();
    if (!m) return false;
    const p = pathOfModel(m);
    return !!kindOf(m) || !!(p && bps.get(p)?.length);
  }

  function syncGlyphMargin(target) {
    for (const ed of target ? [target] : (window.app.editors?.() || [window.editor])) {
      if (!ed) continue;
      const want = !!window.app.config?.glyphMargin || wantsGlyphs(ed);
      if (ed.getOption(monaco.editor.EditorOption.glyphMargin) !== want) ed.updateOptions({ glyphMargin: want, lineNumbersMinChars: want ? 3 : 5 });
    }
  }

  const live = () => S.status !== "idle" && !!S.B;

  let bpQueue = Promise.resolve();

  function sendBreakpoints(path) {
    bpQueue = bpQueue.then(() => pushBreakpoints(path));
    return bpQueue;
  }

  async function pushBreakpoints(path) {
    if (!S.B?.handles(path)) return;
    const list = bps.get(path) || [];
    try {
      const res = await S.B.setBreakpoints(path, list);
      (res || []).forEach((r, i) => {
        if (!list[i] || !r) return;
        list[i].verified = r.verified !== false;
        if (r.line && r.line !== list[i].line) list[i].line = r.line;
      });
      const model = modelOfPath(path);
      if (model) paintBreakpoints(model);
    } catch (_) {}
  }

  async function sendAllBreakpoints() {
    for (const path of bps.keys()) await sendBreakpoints(path);
  }

  async function runInTerminal({ cwd, env, args }) {
    let s = S.terminal;
    const alive = s && (window.app.terminalSessions?.() || []).includes(s) && !s.running;
    if (!alive) { s = window.app.newTerminal?.("debug"); S.terminal = s; }
    const line = " " + window.app.shellCommandLine(s, { cwd, env, args });
    const used = await window.app.runCommand(line, { session: s, remember: false });
    if (used) S.terminal = used;
    return S.terminal;
  }

  const core = {
    runInTerminal,
    sendAllBreakpoints,
    log: (text, kind) => log(text, kind),
    async stopped({ reason, exception }) {
      S.status = "stopped";
      if (S.afterStop) { const f = S.afterStop; S.afterStop = null; try { f(); } catch (_) {} }
      window.app.sound?.play("pause");
      S.reason = reason;
      S.exception = exception || null;
      if (exception) log(exception, "err");
      await loadStack();
      showView();
    },
    continued() { running(); },
    invalidated() {
      if (S.status !== "stopped") return;
      const frame = S.frames.find((f) => f.id === S.frameId);
      if (frame) selectFrame(frame, false);
    },
    ended(code) { finish(code); },
    exitCode(code) { S.exitCode = code; },
  };

  function dapBackend(lang) {
    const P = { id: 0, seq: 0, pending: new Map(), threadId: null };

    function send(command, args) {
      if (!P.id) return Promise.reject(new Error("not debugging"));
      const seq = ++P.seq;
      const msg = { seq, type: "request", command, arguments: args || {} };
      return new Promise((resolve, reject) => {
        P.pending.set(seq, { resolve, reject, command });
        TA().core.invoke("lsp_send", { id: P.id, message: JSON.stringify(msg) }).catch((err) => {
          P.pending.delete(seq);
          reject(err);
        });
      });
    }

    function reply(req, body, ok = true, message) {
      const msg = { seq: ++P.seq, type: "response", request_seq: req.seq, command: req.command, success: ok, body: body || {} };
      if (message) msg.message = message;
      TA().core.invoke("lsp_send", { id: P.id, message: JSON.stringify(msg) }).catch(() => {});
    }

    function onMessage(raw) {
      let msg;
      try { msg = JSON.parse(raw); } catch (_) { return; }
      if (msg.cooperExit !== undefined) { P.id = 0; rejectAll(); core.ended(msg.cooperExit); return; }
      if (msg.type === "response") {
        const p = P.pending.get(msg.request_seq);
        if (!p) return;
        P.pending.delete(msg.request_seq);
        if (msg.success) p.resolve(msg.body || {});
        else p.reject(new Error(msg.message || msg.body?.error?.format || p.command + " failed"));
      } else if (msg.type === "event") {
        onEvent(msg.event, msg.body || {});
      } else if (msg.type === "request") {
        onReverse(msg);
      }
    }

    function rejectAll() {
      for (const p of P.pending.values()) p.reject(new Error("debugging ended"));
      P.pending.clear();
    }

    async function onReverse(req) {
      if (req.command !== "runInTerminal") { reply(req, {}, false, "not supported"); return; }
      try {
        await core.runInTerminal(req.arguments || {});
        reply(req, {});
      } catch (err) {
        reply(req, {}, false, String(err?.message || err));
      }
    }

    async function onEvent(name, body) {
      if (name === "initialized") {
        try {
          await core.sendAllBreakpoints();
          await send("setExceptionBreakpoints", { filters: lang.exceptions || [] }).catch(() => {});
          await send("configurationDone");
        } catch (err) {
          core.log("Could not start: " + (err?.message || err), "err");
        }
      } else if (name === "stopped") {
        P.threadId = body.threadId ?? P.threadId;
        if (lang.skipFirstStop && !P.skipped && body.reason !== "breakpoint" && body.reason !== "exception") {
          P.skipped = true;
          send("continue", { threadId: P.threadId }).catch(() => {});
          return;
        }
        P.skipped = true;
        let exception = null;
        if (body.reason === "exception") {
          try {
            const info = await send("exceptionInfo", { threadId: P.threadId });
            exception = (info.details?.typeName || info.exceptionId || "Exception") + ": " + (info.description || info.details?.message || "");
          } catch (_) {}
        }
        await core.stopped({ reason: body.reason, exception });
      } else if (name === "invalidated") {
        core.invalidated();
      } else if (name === "continued") {
        if (body.allThreadsContinued !== false || body.threadId === P.threadId) core.continued();
      } else if (name === "output") {
        if (body.category === "telemetry") return;
        core.log(body.output, body.category === "stderr" ? "err" : body.category === "console" ? "info" : "out");
      } else if (name === "terminated") {
        api.stop(true);
      } else if (name === "exited") {
        core.exitCode(body.exitCode);
      }
    }

    const api = {
      name: lang.name,
      handles: (path) => lang.handles.test(path),
      async start({ path, root, dir, config }) {
        const run = await lang.prepare({ path, root, dir, config });
        if (!run) return false;
        if (config) {
          const { type, name, request, preLaunchTask, postDebugTask, presentation, internalConsoleOptions, ...rest } = config;
          run.request = request || run.request;
          run.launch = { ...(run.launch || {}), ...rest };
          if (rest.cwd) run.cwd = run.cwd || rest.cwd;
        }
        P.adapter = run.adapterID;
        S.runtime = run.runtime;
        core.log("Debugging " + fsx().baseName(run.target || path) + " with " + await short(run.label), "info");
        const channel = new (TA().core.Channel)();
        channel.onmessage = onMessage;
        P.id = await TA().core.invoke("lsp_start", { command: run.command, args: run.args, cwd: run.cwd || root || dir, onMessage: channel, tcp: !!run.tcp, env: run.env || null, connect: run.connect || null });
        await send("initialize", {
          clientID: "cooper", clientName: "Cooper Studio", adapterID: run.adapterID, locale: "en",
          linesStartAt1: true, columnsStartAt1: true, pathFormat: "path",
          supportsVariableType: true, supportsRunInTerminalRequest: true, supportsProgressReporting: false,
        });
        send(run.request || "launch", run.launch).catch((err) => { core.log("Launch failed: " + (err?.message || err), "err"); api.stop(true); });
        return true;
      },
      async setBreakpoints(path, list) {
        const res = await send("setBreakpoints", {
          source: { path, name: fsx().baseName(path) },
          breakpoints: list.map((b) => ({ line: b.line, ...(b.condition ? { condition: b.condition } : {}), ...(b.hit ? { hitCondition: b.hit.trim() } : {}), ...(b.log ? { logMessage: b.log } : {}) })),
          lines: list.map((b) => b.line),
        });
        return (res.breakpoints || []).map((r) => ({ verified: r.verified !== false, line: r.line }));
      },
      async stack() {
        const res = await send("stackTrace", { threadId: P.threadId, startFrame: 0, levels: 60 });
        return (res.stackFrames || []).map((f) => (f.source?.path?.startsWith("file://") ? { ...f, source: { ...f.source, path: pathOfUrl(f.source.path) } } : f));
      },
      async scopes(frameId) {
        const res = await send("scopes", { frameId });
        return res.scopes || [];
      },
      async variables(ref) {
        const res = await send("variables", { variablesReference: ref });
        return (res.variables || []).filter((v) => !/^(special|function) variables$/.test(v.name));
      },
      async step(kind) { await send(kind, { threadId: P.threadId }); },
      async pause() {
        let tid = P.threadId;
        if (!tid) { try { tid = (await send("threads")).threads?.[0]?.id; } catch (_) {} }
        if (tid) await send("pause", { threadId: tid });
      },
      async evaluate(expression, frameId, context) {
        const ctx = P.adapter === "gdb" && (context || "repl") === "repl" ? "watch" : context || "repl";
        const res = await send("evaluate", { expression, frameId: frameId ?? undefined, context: ctx });
        return { result: res.result };
      },
      async stop(quiet) {
        if (!P.id) { core.ended(); return; }
        const id = P.id;
        if (!quiet) await Promise.race([send("disconnect", { terminateDebuggee: true }).catch(() => {}), sleep(2000)]);
        else { send("disconnect", { terminateDebuggee: true }).catch(() => {}); await sleep(300); }
        if (P.id === id) {
          P.id = 0;
          rejectAll();
          TA().core.invoke("lsp_stop", { id }).catch(() => {});
          core.ended();
        }
      },
      kill() { if (P.id) TA().core.invoke("lsp_stop", { id: P.id }).catch(() => {}); },
    };
    return api;
  }

  const PYTHON = {
    name: "python",
    handles: /\.pyw?$/i,
    exceptions: ["uncaught"],
    async prepare({ path, root, dir }) {
      let found = await findPython(root, dir);
      if (!found.adapter && await installHint(found)) found = await findPython(root, dir);
      if (!found.adapter) return null;
      return {
        command: found.adapter, args: found.args, adapterID: "python", runtime: found.program, label: found.program,
        launch: {
          name: "Python: " + fsx().baseName(path), type: "python", request: "launch",
          program: path, cwd: root || dir, python: [found.program],
          console: "integratedTerminal", justMyCode: true, showReturnValue: true, stopOnEntry: false,
        },
      };
    },
  };

  const which = (names) => TA().core.invoke("lsp_which", { names, check: [] }).catch(() => ({}));
  const addonLaunch = async (cmd) => (await TA().core.invoke("tools_status").catch(() => null))?.launch?.[cmd] || null;

  function buildInTerminal(args, cwd, key) {
    return new Promise((resolve) => {
      const done = (e) => {
        if (!String(e.detail?.command || "").includes(key)) return;
        document.removeEventListener("cooper:term-card-end", done);
        resolve(e.detail.code === 0 && !e.detail.stopped);
      };
      document.addEventListener("cooper:term-card-end", done);
      const line = " " + window.app.shellCommandLine(null, { cwd, args });
      Promise.resolve(window.app.runCommand(line, { remember: false })).then((used) => {
        if (!used) { document.removeEventListener("cooper:term-card-end", done); resolve(false); }
      });
    });
  }

  async function upFind(dir, top, file) {
    let d = dir;
    while (d) {
      if (await fsx().exists(fsx().joinPath(d, file)).catch(() => false)) return d;
      const up = fsx().dirName(d);
      if (!up || up === d || (top && d === top)) return null;
      d = up;
    }
    return null;
  }

  async function buildRust(path, root, dir) {
    const crate = await upFind(dir, root, "Cargo.toml");
    if (!crate) { toast("No Cargo.toml was found above this file", "err", 6000); return null; }
    const cargo = (await which(["cargo"])).cargo;
    if (!cargo) { toast("cargo was not found. Install Rust from rustup.rs first.", "err", 7000); return null; }
    core.log("Building with cargo…", "info");
    if (!(await buildInTerminal([cargo, "build"], crate, "build"))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
    const r = await TA().core.invoke("proc_run", { program: cargo, args: ["build", "--message-format=json"], cwd: crate, timeout: 120 }).catch(() => null);
    const bins = String(r?.stdout || "").split("\n").map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
      .filter((m) => m?.reason === "compiler-artifact" && m.executable && (m.target?.kind || []).includes("bin"));
    const pick = bins.find((b) => b.target.src_path === path) || bins.find((b) => !b.target.src_path.includes("/examples/")) || bins[0];
    if (!pick) { toast("This crate has no program to run (no bin target)", "err", 6000); return null; }
    return { program: pick.executable, cwd: crate };
  }

  async function buildC(path, dir) {
    const cpp = !/\.c$/i.test(path);
    const names = cpp ? ["c++", "g++", "clang++"] : ["cc", "gcc", "clang"];
    const found = await which(names);
    const cc = names.map((n) => found[n]).find(Boolean);
    if (!cc) { toast("No " + (cpp ? "C++" : "C") + " compiler was found. Install GCC or Clang first.", "err", 7000); return null; }
    const out = fsx().joinPath(await TA().core.invoke("debug_build_dir"), fsx().baseName(path).replace(/\.[^.]+$/, "") + (isWin ? ".exe" : ""));
    core.log("Compiling " + fsx().baseName(path) + "…", "info");
    if (!(await buildInTerminal([cc, "-g", "-O0", path, "-o", out], dir, fsx().baseName(path)))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
    return { program: out, cwd: dir };
  }

  async function buildZig(path, dir) {
    const zig = (await which(["zig"])).zig;
    if (!zig) { toast("zig was not found. Install Zig from ziglang.org first.", "err", 7000); return null; }
    const out = fsx().joinPath(await TA().core.invoke("debug_build_dir"), fsx().baseName(path).replace(/\.[^.]+$/, "") + (isWin ? ".exe" : ""));
    core.log("Compiling " + fsx().baseName(path) + "…", "info");
    if (!(await buildInTerminal([zig, "build-exe", path, "-femit-bin=" + out], dir, fsx().baseName(path)))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
    return { program: out, cwd: dir };
  }

  let gdbOk = null;
  async function gdbDap(gdb) {
    if (gdbOk !== null) return gdbOk;
    const r = await TA().core.invoke("proc_run", { program: gdb, args: ["-nx", "-batch", "-ex", "python print('cooper-dap')", "-ex", "show version"], cwd: "", timeout: 20 }).catch(() => null);
    const major = Number(/GNU gdb[^\d]*(\d+)/.exec(r?.stdout || "")?.[1] || 0);
    gdbOk = !!r && /cooper-dap/.test(r.stdout || "") && major >= 14;
    return gdbOk;
  }

  async function nativeDebugger() {
    const found = await which(["lldb-dap", "lldb-vscode", "gdb"]);
    const lldb = found["lldb-dap"] || found["lldb-vscode"];
    if (lldb) return { command: lldb, args: [], adapterID: "lldb-dap", label: "lldb-dap", extra: {} };
    const codelldb = await addonLaunch("codelldb");
    if (codelldb) return { command: codelldb.command, args: ["--port", "{port}"], tcp: true, adapterID: "lldb", label: "CodeLLDB", extra: { type: "lldb", terminal: "console" } };
    if (found.gdb && await gdbDap(found.gdb)) return { command: found.gdb, args: ["-q", "-i", "dap"], adapterID: "gdb", label: "gdb", extra: {} };
    return null;
  }

  async function offerAddon(text, id) {
    if (!window.app.addons) return false;
    if (!(await window.ui.confirm(text, "Install"))) return false;
    return window.app.addons.installServer(id);
  }

  const NATIVE = {
    name: "native",
    handles: /\.(rs|zig|c|h|cc|cpp|cxx|hpp|hxx)$/i,
    async prepare({ path, root, dir, config }) {
      let dbg = await nativeDebugger();
      if (!dbg && await offerAddon("Debugging C, C++, Rust and Zig needs a debugger, and none was found. Download CodeLLDB as a Cooper add-on? It comes from GitHub, needs no password and stays in Cooper's own folder.", "codelldb")) dbg = await nativeDebugger();
      if (!dbg) return null;
      const built = config?.program ? { program: config.program, cwd: config.cwd || root || dir } : /\.rs$/i.test(path) ? await buildRust(path, root, dir) : /\.zig$/i.test(path) ? await buildZig(path, dir) : await buildC(path, dir);
      if (!built) return null;
      return {
        command: dbg.command, args: dbg.args, tcp: dbg.tcp, adapterID: dbg.adapterID, label: dbg.label, runtime: built.program, target: built.program,
        launch: { name: "Debug " + fsx().baseName(built.program), request: "launch", program: built.program, args: [], cwd: built.cwd, stopOnEntry: false, ...dbg.extra },
      };
    },
  };

  const errOf = (e) => String(e?.message || e || "unknown error");

  const JAVA = {
    name: "java",
    handles: /\.java$/i,
    async prepare({ path, root, dir }) {
      const L = window.app.lsp;
      let jar = await addonLaunch("java-debug");
      if (!jar && await offerAddon("Debugging Java needs the Java debugger plug-in for the Java language server. Download it from Maven Central as a Cooper add-on? It is small and needs no password.", "java-debug")) {
        jar = await addonLaunch("java-debug");
        if (jar) await L?.restartLanguage?.("java");
      }
      if (!jar) return null;
      if (!L?.command) return null;
      try {
        core.log("Asking the Java language server for the main class…", "info");
        const mains = (await L.command(path, "java", "vscode.java.resolveMainClass", [])) || [];
        const main = mains.find((m) => m.filePath === path) || mains[0];
        if (!main) { toast("No main method was found in this project", "err", 6000); return null; }
        const [modulePaths, classPaths] = (await L.command(path, "java", "vscode.java.resolveClasspath", [main.mainClass, main.projectName])) || [[], []];
        const port = Number(await L.command(path, "java", "vscode.java.startDebugSession", []));
        if (!port) throw new Error("the Java debugger did not start");
        const java = (await addonLaunch("jdtls"))?.command || (await which(["java"])).java || "java";
        return {
          command: "", args: [], connect: port, adapterID: "java", label: "java-debug", runtime: java, target: main.mainClass + ".java",
          launch: { type: "java", name: "Debug " + main.mainClass, request: "launch", mainClass: main.mainClass, projectName: main.projectName, modulePaths: modulePaths || [], classPaths: classPaths || [], cwd: root || dir, console: "internalConsole", stopOnEntry: false, javaExec: java },
        };
      } catch (e) {
        toast("Could not start Java debugging: " + errOf(e), "err", 8000);
        return null;
      }
    },
  };

  async function buildSwift(path, root, dir) {
    const found = await which(["swift", "swiftc"]);
    if (!found.swift && !found.swiftc) { toast("Swift was not found. Install it from swift.org first.", "err", 7000); return null; }
    const pkg = await upFind(dir, root, "Package.swift");
    if (pkg && found.swift) {
      core.log("Building with swift build…", "info");
      if (!(await buildInTerminal([found.swift, "build"], pkg, "build"))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
      const bin = await TA().core.invoke("proc_run", { program: found.swift, args: ["build", "--show-bin-path"], cwd: pkg, timeout: 120 }).catch(() => null);
      const desc = await TA().core.invoke("proc_run", { program: found.swift, args: ["package", "describe", "--type", "json"], cwd: pkg, timeout: 120 }).catch(() => null);
      let product = null;
      try { product = (JSON.parse(desc?.stdout || "{}").products || []).find((p) => p.type && "executable" in p.type)?.name || null; } catch (_) {}
      const binDir = String(bin?.stdout || "").trim().split("\n").pop();
      if (!product || !binDir) { toast("This Swift package has no executable product to debug", "err", 6000); return null; }
      return { program: fsx().joinPath(binDir, product + (isWin ? ".exe" : "")), cwd: pkg };
    }
    if (!found.swiftc) { toast("swiftc was not found. It comes with the Swift toolchain from swift.org.", "err", 7000); return null; }
    const out = fsx().joinPath(await TA().core.invoke("debug_build_dir"), fsx().baseName(path).replace(/\.[^.]+$/, "") + (isWin ? ".exe" : ""));
    core.log("Compiling " + fsx().baseName(path) + "…", "info");
    if (!(await buildInTerminal([found.swiftc, "-g", "-Onone", path, "-o", out], dir, fsx().baseName(path)))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
    return { program: out, cwd: dir };
  }

  async function swiftDebugger() {
    const found = await which(["swift", "lldb-dap"]);
    const name = isWin ? "lldb-dap.exe" : "lldb-dap";
    const beside = found.swift ? fsx().joinPath(fsx().dirName(found.swift), name) : "";
    if (beside && (await fsx().exists(beside).catch(() => false))) return beside;
    return found["lldb-dap"] || null;
  }

  const SWIFT = {
    name: "swift",
    handles: /\.swift$/i,
    async prepare({ path, root, dir }) {
      const dbg = await swiftDebugger();
      if (!dbg) { toast("Debugging Swift needs lldb-dap, which comes with the Swift toolchain from swift.org. Add the toolchain's bin folder to PATH.", "err", 9000); return null; }
      const built = await buildSwift(path, root, dir);
      if (!built) return null;
      return {
        command: dbg, args: [], adapterID: "lldb-dap", label: "lldb-dap", runtime: built.program, target: built.program,
        launch: { name: "Debug " + fsx().baseName(built.program), request: "launch", program: built.program, args: [], cwd: built.cwd, stopOnEntry: false },
      };
    },
  };

  async function elixirAdapter() {
    const found = await which(["elixir-ls-debugger", "elixir-debug-adapter"]);
    const own = found["elixir-ls-debugger"] || found["elixir-debug-adapter"];
    if (own) return own;
    const ls = (await addonLaunch("elixir-ls"))?.command;
    if (!ls) return null;
    const sibling = fsx().joinPath(fsx().dirName(ls), isWin ? "debug_adapter.bat" : "debug_adapter.sh");
    return (await fsx().exists(sibling).catch(() => false)) ? sibling : null;
  }

  const ELIXIR = {
    name: "elixir",
    handles: /\.exs?$/i,
    async prepare({ path, root, dir }) {
      const project = await upFind(dir, root, "mix.exs");
      if (!project) { toast("Debugging Elixir needs a Mix project · no mix.exs was found above this file", "err", 6000); return null; }
      let adapter = await elixirAdapter();
      if (!adapter && await offerAddon("Debugging Elixir needs ElixirLS, which brings the Elixir debugger. Download it from GitHub as a Cooper add-on? It needs no password and stays in Cooper's own folder.", "elixir-ls")) adapter = await elixirAdapter();
      if (!adapter) return null;
      const rel = path.slice(project.length + 1).replace(/\\/g, "/");
      const test = /_test\.exs$/i.test(path);
      const script = !test && /\.exs$/i.test(path);
      return {
        command: adapter, args: [], adapterID: "mix_task", label: "ElixirLS", runtime: "elixir", target: fsx().baseName(path),
        launch: {
          type: "mix_task", name: "Debug " + fsx().baseName(path), request: "launch", projectDir: project,
          task: test ? "test" : "run", taskArgs: test || script ? [rel] : [], startApps: test,
          requireFiles: test ? ["test/**/test_helper.exs", rel] : [], exitAfterTaskReturns: true,
        },
      };
    },
  };

  function kotlinMainClass(path, text) {
    const pkg = /^\s*package\s+([\w.]+)/m.exec(text)?.[1];
    const stem = fsx().baseName(path).replace(/\.kt$/i, "");
    const cls = /@file:JvmName\(\s*"([^"]+)"\s*\)/.exec(text)?.[1] || (stem.charAt(0).toUpperCase() + stem.slice(1)).replace(/[^\w$]/g, "_") + "Kt";
    return (pkg ? pkg + "." : "") + cls;
  }

  async function kotlinAsk(L, path, command, args) {
    const since = Date.now();
    let said = false;
    for (;;) {
      try { return await L.command(path, "kotlin", command, args); } catch (e) {
        const c = L.clients?.().find((x) => x.spec === L.servers?.kotlin && path.startsWith(x.root));
        const busy = !!c?.progress?.size;
        if (!/No module found/i.test(errOf(e)) || (!busy && Date.now() - since > 15000) || Date.now() - since > 600000) throw e;
        if (!said) { core.log("Waiting for the Kotlin language server to finish importing the project…", "info"); said = true; }
        await sleep(1000);
      }
    }
  }

  async function kotlinSettled(L, path) {
    const c = () => L.clients?.().find((x) => x.spec === L.servers?.kotlin && path.startsWith(x.root));
    const until = Date.now() + 600000;
    let quiet = 0;
    let said = false;
    while (quiet < 2000 && Date.now() < until) {
      if (c()?.progress?.size) {
        quiet = 0;
        if (!said) { core.log("Waiting for the Kotlin language server to finish indexing…", "info"); said = true; }
      } else quiet += 250;
      await sleep(250);
    }
  }

  const KOTLIN = {
    name: "kotlin",
    handles: /\.kt$/i,
    async prepare({ path, root, dir }) {
      const L = window.app.lsp;
      if (!L?.command) return null;
      const text = await fsx().readText(path).catch(() => "");
      if (!/^(suspend\s+)?fun\s+main\s*\(/m.test(text)) { toast("This file has no top-level main function to debug", "err", 6000); return null; }
      const mainClass = kotlinMainClass(path, text);
      const uri = monaco.Uri.file(path).toString();
      try {
        core.log("Asking the Kotlin language server how to build and run " + mainClass + "…", "info");
        const build = await kotlinAsk(L, path, "intellij.java.resolveBuildCommand", [{ uri }]);
        if (build?.supported === true && build.command?.length) {
          if (!(await buildInTerminal(build.command, build.cwd || root || dir, fsx().baseName(build.command[0])))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
        }
        const cwd = root || dir;
        const run = (await kotlinAsk(L, path, "intellij.java.resolveLaunch", [{ uri, cwd, overrides: {} }])) || {};
        await kotlinSettled(L, path);
        const top = L.clients?.().find((c) => c.spec === L.servers?.kotlin && path.startsWith(c.root))?.root || cwd;
        const port = Number(await L.command(path, "kotlin", "start_debug_server", [monaco.Uri.file(top).toString()]));
        if (!port) throw new Error("the Kotlin debugger did not start");
        return {
          command: "", args: [], connect: port, adapterID: "intellij_jvm", label: "the Kotlin language server", runtime: run.javaExec || "java", target: mainClass + ".kt",
          launch: {
            type: "intellij_jvm", name: "Debug " + mainClass, request: "launch", mainClass, file: path, args: [],
            cwd: run.workingDirectory || cwd, classPaths: run.classpath || [], modulePaths: run.modulePath || [],
            ...(run.moduleName ? { moduleName: run.moduleName } : {}), ...(run.javaExec ? { javaExec: run.javaExec } : {}),
            vmArgs: run.vmArgs || [], console: "integratedTerminal", stopOnEntry: false,
          },
        };
      } catch (e) {
        toast(/No module found/i.test(errOf(e)) ? "Debugging Kotlin needs a Gradle or Maven project. Open the folder with its build.gradle.kts or pom.xml and wait for the import to finish."
          : "Could not start Kotlin debugging: " + errOf(e), "err", 8000);
        return null;
      }
    },
  };

  async function projectFile(dir, top, ext) {
    let d = dir;
    while (d) {
      let entries = [];
      try { entries = await fsx().readDir(d); } catch (_) {}
      const hit = entries.find((e) => !e.isDirectory && e.name.toLowerCase().endsWith(ext));
      if (hit) return { dir: d, name: hit.name.slice(0, -ext.length) };
      const up = fsx().dirName(d);
      if (!up || up === d || (top && d === top)) return null;
      d = up;
    }
    return null;
  }

  const CSHARP = {
    name: "csharp",
    handles: /\.cs$/i,
    async prepare({ dir, root }) {
      const dotnet = (await which(["dotnet"])).dotnet;
      if (!dotnet) { toast("The .NET SDK was not found. Install it first.", "err", 7000); return null; }
      const find = async () => (await which(["netcoredbg"])).netcoredbg || (await addonLaunch("netcoredbg"))?.command || null;
      let dbg = await find();
      if (!dbg && await offerAddon("Debugging C# needs netcoredbg, which is not installed. Download it from GitHub as a Cooper add-on? No password is needed.", "netcoredbg")) dbg = await find();
      if (!dbg) return null;
      const proj = await projectFile(dir, root, ".csproj");
      if (!proj) { toast("No .csproj file was found above this file", "err", 6000); return null; }
      core.log("Building with dotnet…", "info");
      if (!(await buildInTerminal([dotnet, "build"], proj.dir, "build"))) { core.log("The build failed · fix the errors shown in the terminal and Problems", "err"); return null; }
      const debugDir = fsx().joinPath(proj.dir, "bin/Debug");
      let tfms = [];
      try { tfms = (await fsx().readDir(debugDir)).filter((e) => e.isDirectory).map((e) => e.name).sort().reverse(); } catch (_) {}
      let program = null;
      for (const t of tfms) {
        const p = fsx().joinPath(debugDir, t + "/" + proj.name + ".dll");
        if (await fsx().exists(p).catch(() => false)) { program = p; break; }
      }
      if (!program) { toast("The build did not produce " + proj.name + ".dll", "err", 6000); return null; }
      return {
        command: dbg, args: ["--interpreter=vscode"], adapterID: "coreclr", label: "netcoredbg", runtime: dotnet, target: program, cwd: proj.dir,
        launch: { type: "coreclr", name: "Debug " + proj.name, request: "launch", program, args: [], cwd: proj.dir, stopAtEntry: false, console: "internalConsole", justMyCode: true },
      };
    },
  };

  const RUBY = {
    name: "ruby",
    handles: /\.rb$/i,
    skipFirstStop: true,
    async prepare({ path, dir }) {
      const found = await which(["ruby", "rdbg"]);
      if (!found.ruby) { toast("Ruby was not found. Install Ruby first.", "err", 7000); return null; }
      let add = found.rdbg ? null : await addonLaunch("rdbg");
      if (!found.rdbg && !add && await offerAddon("Debugging Ruby needs the debug gem (rdbg), which is not installed. Install it with your Ruby as a Cooper add-on? No password is needed.", "rdbg")) add = await addonLaunch("rdbg");
      const base = found.rdbg ? { command: found.rdbg, args: [], env: null } : add ? { command: add.command, args: add.args || [], env: add.env || null } : null;
      if (!base) return null;
      return {
        command: base.command, args: [...base.args, "--open", "--host=127.0.0.1", "--port={port}", "--", path], env: base.env, tcp: true, adapterID: "rdbg", label: "rdbg", runtime: found.ruby,
        launch: { type: "rdbg", name: "Debug " + fsx().baseName(path), request: "launch", script: path, cwd: dir },
      };
    },
  };

  const PHP = {
    name: "php",
    handles: /\.php$/i,
    async prepare({ path, dir }) {
      const php = (await which(["php"])).php;
      if (!php) { toast("PHP was not found. Install PHP first.", "err", 7000); return null; }
      const mods = await TA().core.invoke("proc_run", { program: php, args: ["-m"], cwd: "", timeout: 20 }).catch(() => null);
      if (!/^xdebug$/im.test(mods?.stdout || "")) {
        toast("Debugging PHP needs the Xdebug extension inside your PHP. Install it (for example the php-xdebug package, or pecl install xdebug) and press F5 again.", "err", 12000);
        return null;
      }
      let ad = await addonLaunch("php-debug");
      if (!ad && await offerAddon("Debugging PHP needs PHP Debug, the Xdebug adapter Visual Studio Code uses. Download it from Open VSX as a Cooper add-on? No password is needed.", "php-debug")) ad = await addonLaunch("php-debug");
      if (!ad) return null;
      return {
        command: ad.command, args: ad.args || [], adapterID: "php", label: "PHP Debug", runtime: php,
        launch: { type: "php", name: "Debug " + fsx().baseName(path), request: "launch", program: path, cwd: dir, port: 0, runtimeExecutable: php, stopOnEntry: false },
      };
    },
  };

  const DART = {
    name: "dart",
    handles: /\.dart$/i,
    skipFirstStop: true,
    async prepare({ path, root, dir }) {
      const find = async () => {
        const f = await which(["dart", "flutter"]);
        return { dart: f.dart || (await addonLaunch("dart"))?.command || null, flutter: f.flutter || (await addonLaunch("flutter"))?.command || null };
      };
      let tools = await find();
      if (!tools.dart && !tools.flutter && await offerAddon("Debugging Dart needs the Dart SDK, which is not installed. Download the official Dart SDK (about 230 MB) from Google as a Cooper add-on? No password is needed.", "dart")) tools = await find();
      if (!tools.dart && !tools.flutter) return null;
      const project = await upFind(dir, root, "pubspec.yaml");
      let pubspec = "";
      if (project) { try { pubspec = await fsx().readText(fsx().joinPath(project, "pubspec.yaml")); } catch (_) {} }
      const isFlutter = /^\s*flutter\s*:\s*$[\s\S]*?^\s*sdk\s*:\s*flutter/m.test(pubspec);
      if (isFlutter && !tools.flutter && await offerAddon("This is a Flutter app, and Flutter is not installed. Download the official Flutter SDK (about 1 GB, more on first run) from Google as a Cooper add-on? No password is needed. Building for Linux or Android also needs their own tools, which flutter doctor lists.", "flutter")) tools = await find();
      if (isFlutter && !tools.flutter) return null;
      const cwd = project || dir;
      const flutterMain = isFlutter ? fsx().joinPath(cwd, "lib/main.dart") : null;
      const program = isFlutter && !/[\\/]lib[\\/]main\.dart$/.test(path) && (await fsx().exists(flutterMain).catch(() => false)) ? flutterMain : path;
      const command = isFlutter ? tools.flutter : tools.dart;
      return {
        command, args: ["debug_adapter"], adapterID: "dart", label: isFlutter ? "Flutter" : "Dart", runtime: command, target: program, cwd,
        launch: { type: "dart", name: "Debug " + fsx().baseName(program), request: "launch", program, cwd, console: "debugConsole", stopOnEntry: false },
      };
    },
  };

  const GO = {
    name: "go",
    handles: /\.go$/i,
    async prepare({ path, root, dir }) {
      const find = async () => (await which(["dlv"])).dlv || (await addonLaunch("dlv"))?.command || null;
      let dlv = await find();
      if (!dlv) {
        if (!(await which(["go"])).go) { toast("Go was not found. Install Go first.", "err", 7000); return null; }
        if (await offerAddon("Debugging Go needs Delve, which is not installed. Build it now with your Go as a Cooper add-on? No password is needed.", "dlv")) dlv = await find();
      }
      if (!dlv) return null;
      return {
        command: dlv, args: ["dap", "--listen=127.0.0.1:{port}"], tcp: true, adapterID: "go", label: "Delve", runtime: dlv,
        launch: { name: "Debug " + fsx().baseName(path), type: "go", request: "launch", mode: "debug", program: dir, cwd: root || dir, stopOnEntry: false },
      };
    },
  };

  async function interpreters(root, dir) {
    const out = [];
    const bases = [root, dir].filter(Boolean);
    const rels = isWin ? [".venv\\Scripts\\python.exe", "venv\\Scripts\\python.exe", "env\\Scripts\\python.exe"]
      : [".venv/bin/python", "venv/bin/python", "env/bin/python"];
    for (const b of bases) {
      for (const r of rels) {
        const p = fsx().joinPath(b, r);
        if (!out.includes(p) && await fsx().exists(p).catch(() => false)) out.push(p);
      }
    }
    try {
      const names = isWin ? ["python", "py"] : ["python3", "python"];
      const found = await TA().core.invoke("lsp_which", { names, check: [] });
      for (const n of names) if (found[n] && !out.includes(found[n])) out.push(found[n]);
    } catch (_) {}
    const own = (await addonLaunch(isWin ? "python" : "python3"))?.command;
    if (own && !out.includes(own)) out.push(own);
    return out;
  }

  async function findPython(root, dir) {
    const list = await interpreters(root, dir);
    let adapter = null;
    for (const py of list) {
      let r = null;
      try { r = await TA().core.invoke("proc_run", { program: py, args: ["-c", "import debugpy"], cwd: dir || "", timeout: 20 }); } catch (_) {}
      if (r && r.code === 0) { adapter = py; break; }
    }
    let args = ["-m", "debugpy.adapter"];
    if (!adapter && list.length) {
      const lib = await window.app.addons?.debugpyLib?.();
      if (lib) {
        adapter = list[list.length - 1];
        args = ["-c", "import sys, runpy; sys.path.insert(0, " + JSON.stringify(lib) + "); runpy.run_module('debugpy.adapter', run_name='__main__', alter_sys=True)"];
      }
    }
    return { adapter, args, program: list[0] || adapter, all: list };
  }

  async function installHint(found) {
    if (!found.all.length) {
      toast("Python was not found. Install Python 3 first.", "err", 7000);
      return false;
    }
    if (!window.app.addons) return false;
    const ok = await window.ui.confirm("Debugging Python needs debugpy, which is not installed. Download it now as a Cooper add-on? It is about 5 MB from PyPI, needs no password and leaves your Python untouched.", "Install");
    if (!ok) return false;
    window.app.addons.show("debugpy");
    return window.app.addons.installDebugpy();
  }

  function fileUrlOf(path) {
    const p = isWin ? "/" + path.replace(/\\/g, "/") : path;
    return "file://" + p.split("/").map((seg, i) => (isWin && i === 1 ? seg : encodeURIComponent(seg))).join("/");
  }

  function pathOfUrl(url) {
    if (!url) return null;
    if (/^(\/|[A-Za-z]:\\)/.test(url)) return url;
    if (!url.startsWith("file://")) return null;
    let p = decodeURIComponent(url.slice(7));
    if (isWin) p = p.replace(/^\/([A-Za-z]:)/, "$1").replace(/\//g, "\\");
    return p;
  }

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function parseSourceMap(text) {
    let map;
    try { map = JSON.parse(text); } catch (_) { return null; }
    const lines = [];
    let oLine = 0, oCol = 0;
    String(map.mappings || "").split(";").forEach((row, gLine) => {
      const segs = [];
      let gCol = 0;
      for (const part of row.split(",")) {
        if (!part) continue;
        const v = [];
        let shift = 0, value = 0;
        for (const ch of part) {
          const d = B64.indexOf(ch);
          value += (d & 31) << shift;
          if (d & 32) { shift += 5; continue; }
          v.push(value & 1 ? -(value >> 1) : value >> 1);
          value = 0;
          shift = 0;
        }
        gCol += v[0];
        if (v.length >= 4) { oLine += v[2]; oCol += v[3]; segs.push([gCol, oLine, oCol]); }
      }
      lines[gLine] = segs;
    });
    return { lines };
  }

  function toOriginal(map, line, column) {
    const segs = map?.lines[line];
    if (!segs?.length) return { line, column };
    let hit = segs[0];
    for (const seg of segs) if (seg[0] <= column) hit = seg;
    return { line: hit[1], column: hit[2] };
  }

  function toGenerated(map, line) {
    let best = null;
    map.lines.forEach((segs, gLine) => {
      for (const seg of segs || []) {
        if (seg[1] < line) continue;
        if (!best || seg[1] < best.orig || (seg[1] === best.orig && (gLine < best.line || (gLine === best.line && seg[0] < best.column)))) best = { orig: seg[1], line: gLine, column: seg[0] };
      }
    });
    return best || { line, column: 0 };
  }

  function inlineMap(url) {
    const m = /^data:application\/json[^,]*?(;base64)?,(.*)$/.exec(url || "");
    if (!m) return null;
    try { return parseSourceMap(m[1] ? new TextDecoder().decode(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))) : decodeURIComponent(m[2])); } catch (_) { return null; }
  }

  function nodeBackend() {
    const N = { ws: null, next: 0, pending: new Map(), frames: [], refs: new Map(), refSeq: 0, bpIds: new Map(), first: true, closing: false, session: null, path: null, scripts: new Map(), maps: new Map(), mapsByPath: new Map(), bpSync: null };
    const urlOf = (f) => f.url || N.scripts.get(f.location?.scriptId) || "";
    const where = (f) => {
      const map = N.maps.get(f.location?.scriptId);
      return map ? toOriginal(map, f.location.lineNumber, f.location.columnNumber) : { line: f.location.lineNumber, column: f.location.columnNumber };
    };

    function call(method, params) {
      if (!N.ws || N.ws.readyState !== 1) return Promise.reject(new Error("not debugging"));
      const id = ++N.next;
      return new Promise((resolve, reject) => {
        N.pending.set(id, { resolve, reject, method });
        N.ws.send(JSON.stringify({ id, method, params: params || {} }));
      });
    }

    function ref(objectId) {
      const r = ++N.refSeq;
      N.refs.set(r, objectId);
      return r;
    }

    function previewText(p) {
      const inner = (p.properties || []).map((x) => {
        const val = x.type === "string" ? JSON.stringify(x.value) : x.type === "object" ? (x.subtype === "null" ? "null" : x.value || "{…}") : x.type === "function" ? "ƒ" : x.value;
        return p.subtype === "array" ? val : x.name + ": " + val;
      });
      if (p.overflow) inner.push("…");
      if (p.subtype === "array") return (p.description && !/^Array/.test(p.description) ? p.description + " " : "") + "[" + inner.join(", ") + "]";
      const label = p.description && p.description !== "Object" ? p.description + " " : "";
      return label + "{" + inner.join(", ") + "}";
    }

    function fmt(v) {
      if (!v) return "undefined";
      if (v.type === "object" && v.subtype !== "null" && v.preview && !["map", "set", "error", "date", "regexp"].includes(v.subtype)) return previewText(v.preview);
      if (v.type === "string") return JSON.stringify(v.value);
      if (v.type === "number" || v.type === "boolean") return String(v.value ?? v.unserializableValue ?? v.description);
      if (v.type === "undefined") return "undefined";
      if (v.type === "bigint") return v.unserializableValue || v.description;
      if (v.type === "function") return "ƒ " + String(v.description || "").split("\n")[0].replace(/^(async\s+)?function\s*/, "").slice(0, 80);
      if (v.type === "object" && v.subtype === "null") return "null";
      return v.description || v.type;
    }

    const expandable = (v) => !!v?.objectId && v.type === "object" && v.subtype !== "null";

    function onEvent(method, params) {
      if (method === "Debugger.scriptParsed") {
        if (params.url) N.scripts.set(params.scriptId, params.url);
        const map = params.sourceMapURL ? inlineMap(params.sourceMapURL) : null;
        const path = map && pathOfUrl(params.url);
        if (map) N.maps.set(params.scriptId, map);
        if (path) {
          N.mapsByPath.set(path, map);
          if (bps.get(path)?.length) N.bpSync = core.sendAllBreakpoints();
        }
      }
      else if (method === "Debugger.paused") onPaused(params);
      else if (method === "Debugger.resumed") { N.frames = []; N.refs.clear(); core.continued(); }
      else if (method === "Runtime.executionContextDestroyed") end();
    }

    async function onPaused(params) {
      N.frames = params.callFrames || [];
      N.refs.clear();
      if (N.first) {
        N.first = false;
        const top = N.frames[0];
        const path = top ? pathOfUrl(urlOf(top)) : null;
        await N.bpSync;
        const line = top ? where(top).line + 1 : 0;
        const hit = path && (bps.get(path) || []).some((b) => b.line === line);
        if (!hit) { call("Debugger.resume").catch(() => {}); return; }
      }
      const exception = /exception|promiseRejection/i.test(params.reason) ? (params.data?.description || params.data?.value || "Exception").split("\n").slice(0, 3).join("\n") : null;
      const mine = (f) => !INTERNAL.test(urlOf(f));
      const onBreakpoint = !!params.hitBreakpoints?.length || params.reason === "Breakpoint";
      if (!exception && !onBreakpoint && N.frames.length && !mine(N.frames[0]) && (N.skips || 0) < 200) {
        N.skips = (N.skips || 0) + 1;
        call(N.frames.some(mine) ? "Debugger.stepOut" : "Debugger.stepInto").catch(() => {});
        return;
      }
      N.skips = 0;
      const reason = exception ? "exception" : onBreakpoint ? "breakpoint" : N.stepping ? "step" : /^(other|PauseOnNextStatement)$/.test(params.reason) ? "pause" : params.reason;
      N.stepping = false;
      await core.stopped({ reason, exception });
    }

    function end() {
      if (N.closing) return;
      N.closing = true;
      try { N.ws?.close(); } catch (_) {}
      for (const p of N.pending.values()) p.reject(new Error("debugging ended"));
      N.pending.clear();
      core.ended();
    }

    async function connect(port) {
      const until = Date.now() + 15000;
      if (N.webkit) {
        const url = "ws://127.0.0.1:" + port + "/cooper";
        for (;;) {
          try { await open(url); return; } catch (err) {
            if (Date.now() > until || N.closing) throw new Error("Bun did not open its debugger port");
            await sleep(200);
          }
        }
      }
      let url = null;
      while (Date.now() < until && !url && !N.closing) {
        try {
          const list = JSON.parse(await TA().core.invoke("inspector_targets", { port }));
          url = list.find((t) => t.webSocketDebuggerUrl)?.webSocketDebuggerUrl || null;
        } catch (_) {}
        if (!url) await sleep(150);
      }
      if (!url) throw new Error("Node did not open its debugger port");
      await open(url);
    }

    function open(url) {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        N.ws = ws;
        let opened = false;
        ws.onopen = () => { opened = true; resolve(); };
        ws.onerror = () => { if (!opened) reject(new Error("could not connect to the debugger")); };
        ws.onclose = () => { if (opened) end(); };
        ws.onmessage = (e) => {
          let msg;
          try { msg = JSON.parse(e.data); } catch (_) { return; }
          if (msg.id) {
            const p = N.pending.get(msg.id);
            if (!p) return;
            N.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || p.method + " failed"));
            else p.resolve(msg.result || {});
          } else if (msg.method) {
            onEvent(msg.method, msg.params || {});
          }
        };
      });
    }

    async function attachTo(runtime, argsFor, cwd, path, cfg) {
      S.runtime = runtime;
      core.log("Debugging " + fsx().baseName(path) + " with " + await short(runtime), "info");
      const port = await TA().core.invoke("free_port");
      N.path = path;
      const extra = Array.isArray(cfg?.args) ? cfg.args.map(String) : [];
      const env = cfg?.env && typeof cfg.env === "object" ? Object.fromEntries(Object.entries(cfg.env).map(([k, v]) => [k, String(v)])) : undefined;
      N.session = await core.runInTerminal({ cwd: cfg?.cwd || cwd, env, args: [...argsFor(port), ...extra] });
      await connect(port);
      if (N.webkit) core.log("Bun keeps running while the debugger is connected · press Stop (Shift+F5) when your program is done", "info");
      if (N.webkit) await call("Inspector.enable").catch(() => {});
      await call("Runtime.enable");
      await call("Debugger.enable");
      if (N.webkit) await call("Debugger.setBreakpointsActive", { active: true }).catch(() => {});
      await call("Debugger.setPauseOnExceptions", { state: "uncaught" });
      await core.sendAllBreakpoints();
      await call(N.webkit ? "Inspector.initialized" : "Runtime.runIfWaitingForDebugger");
      return true;
    }

    const INTERNAL = /^(node|ext|bun|builtin):|^$/;
    const SCOPE_NAMES = { local: "Local", closure: "Closure", block: "Block", script: "Script", module: "Module", global: "Global", catch: "Catch", with: "With", eval: "Eval", functionName: "Function", globalLexicalEnvironment: "Script", nestedLexical: "Block" };

    const api = {
      name: "node",
      handles: (path) => JS_FILE.test(path) || TS_FILE.test(path),
      async start({ path, root, dir, config }) {
        const denoDir = (await upFind(dir, root, "deno.json")) || (await upFind(dir, root, "deno.jsonc"));
        if (denoDir) {
          const deno = (await which(["deno"])).deno || (await addonLaunch("deno"))?.command;
          if (!deno) { toast("Deno was not found. Install it from Add-ons to debug this Deno project.", "err", 7000); return false; }
          return attachTo(deno, (port) => [deno, "run", "--inspect-brk=127.0.0.1:" + port, "--allow-all", path], denoDir, path);
        }
        const bunDir = (await upFind(dir, root, "bun.lock")) || (await upFind(dir, root, "bun.lockb"));
        if (bunDir) {
          const bun = (await which(["bun"])).bun || (await addonLaunch("bun"))?.command;
          if (!bun) { toast("Bun was not found. Install it from Add-ons to debug this Bun project.", "err", 7000); return false; }
          N.webkit = true;
          return attachTo(bun, (port) => [bun, "--inspect-brk=127.0.0.1:" + port + "/cooper", path], bunDir, path);
        }
        const ts = TS_FILE.test(path);
        let node = "node";
        try { node = (await TA().core.invoke("lsp_which", { names: ["node"], check: [] })).node || null; } catch (_) { node = null; }
        if (!node) { toast("Node.js was not found. Install Node.js to debug " + (ts ? "TypeScript." : "JavaScript."), "err", 7000); return false; }
        const flags = [];
        if (ts) {
          const r = await TA().core.invoke("proc_run", { program: node, args: ["--version"], cwd: "", timeout: 20 }).catch(() => null);
          const [major, minor] = String(r?.stdout || "").replace(/^v/, "").split(".").map(Number);
          if (!(major > 22 || (major === 22 && minor >= 6))) {
            toast("Debugging TypeScript needs Node.js 22.6 or newer" + (major ? " (this one is " + String(r.stdout).trim() + ")" : "") + ". Update Node.js, or debug the .js file tsc produces.", "err", 8000);
            return false;
          }
          if (major === 22 && minor < 18) flags.push("--experimental-strip-types");
          flags.push("--disable-warning=ExperimentalWarning");
        }
        const runtimeArgs = Array.isArray(config?.runtimeArgs) ? config.runtimeArgs.map(String) : [];
        const script = typeof config?.program === "string" && config.program ? config.program : path;
        return attachTo(node, (port) => [node, ...flags, ...runtimeArgs, "--inspect-brk=127.0.0.1:" + port, script], root || dir, path, config);
      },
      async setBreakpoints(path, list) {
        for (const id of N.bpIds.get(path) || []) await call("Debugger.removeBreakpoint", { breakpointId: id }).catch(() => {});
        const ids = [];
        const out = [];
        const urlRegex = "^(" + [fileUrlOf(path), "file://" + (isWin ? "/" + path.replace(/\\/g, "/") : path), path].map(escapeRe).join("|") + ")$";
        for (const b of list) {
          try {
            const map = N.mapsByPath.get(path);
            const at = map ? toGenerated(map, b.line - 1) : { line: b.line - 1, column: 0 };
            const res = await call("Debugger.setBreakpointByUrl", N.webkit
              ? { urlRegex, lineNumber: at.line, columnNumber: at.column, options: cdpCondition(b, path + ":" + b.line) ? { condition: cdpCondition(b, path + ":" + b.line) } : {} }
              : { urlRegex, lineNumber: at.line, columnNumber: at.column, condition: cdpCondition(b, path + ":" + b.line) });
            ids.push(res.breakpointId);
            const loc = res.locations?.[0];
            out.push({ verified: true, line: loc && !map ? loc.lineNumber + 1 : b.line });
          } catch (_) {
            out.push({ verified: false });
          }
        }
        N.bpIds.set(path, ids);
        return out;
      },
      async stack() {
        return N.frames.map((f, i) => {
          const url = urlOf(f);
          const path = pathOfUrl(url);
          return {
            id: i, name: f.functionName || (i === N.frames.length - 1 || !f.functionName ? "(anonymous)" : f.functionName),
            line: where(f).line + 1, column: where(f).column + 1,
            source: path ? { path, name: fsx().baseName(path) } : { name: url.replace(/^node:/, "") },
            internal: INTERNAL.test(url),
          };
        }).filter((f) => !f.internal);
      },
      async scopes(frameId) {
        const f = N.frames[frameId];
        if (!f) return [];
        const chain = f.scopeChain.filter((sc) => sc.object?.objectId);
        const own = N.webkit ? chain.filter((sc) => sc.type === "closure" && sc.name && sc.name === f.functionName) : [];
        const out = own.length ? [{ name: "Local", variablesReference: ref(own.map((sc) => sc.object.objectId)), expensive: false }] : [];
        const seen = new Set(out.map((sc) => sc.name));
        for (const sc of chain) {
          if (own.includes(sc)) continue;
          const base = SCOPE_NAMES[sc.type] || sc.type;
          let name = base;
          for (let n = 2; seen.has(name); n++) name = base + " " + n;
          seen.add(name);
          out.push({ name, variablesReference: ref(sc.object.objectId), expensive: sc.type === "global" });
        }
        return out;
      },
      async variables(r) {
        const target = N.refs.get(r);
        if (!target) return [];
        const props = [];
        for (const objectId of [].concat(target)) {
          const res = await call("Runtime.getProperties", { objectId, ownProperties: true, generatePreview: true });
          for (const p of res.result || res.properties || []) if (!props.some((q) => q.name === p.name)) props.push(p);
        }
        return props
          .filter((p) => p.name !== "__proto__" && (p.value || p.get))
          .map((p) => ({
            name: p.name,
            value: p.value ? fmt(p.value) : "(getter)",
            type: p.value?.className || p.value?.type || "",
            variablesReference: expandable(p.value) ? ref(p.value.objectId) : 0,
          }));
      },
      async step(kind) {
        const method = { continue: "Debugger.resume", next: "Debugger.stepOver", stepIn: "Debugger.stepInto", stepOut: "Debugger.stepOut" }[kind];
        N.stepping = kind !== "continue";
        await call(method);
      },
      async pause() { await call("Debugger.pause"); },
      async evaluate(expression, frameId, context) {
        const f = N.frames[frameId];
        const res = f
          ? await call("Debugger.evaluateOnCallFrame", { callFrameId: f.callFrameId, expression, silent: context === "hover", generatePreview: true })
          : await call("Runtime.evaluate", { expression, silent: context === "hover", generatePreview: true });
        if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description?.split("\n")[0] || res.exceptionDetails.text || "error");
        if (res.wasThrown) throw new Error(String(res.result?.description || res.result?.value || "error").split("\n")[0]);
        return { result: fmt(res.result) };
      },
      async stop() {
        const s = N.session;
        if (s && s.running) window.app.stopTerminalCommand?.(s);
        else end();
        await Promise.race([new Promise((r) => { const t = setInterval(() => { if (N.closing) { clearInterval(t); r(); } }, 100); }), sleep(4000)]);
        if (!N.closing) end();
      },
      kill() { try { N.ws?.close(); } catch (_) {} },
    };
    return api;
  }

  const W = { list: [], values: new Map() };
  const watchKey = () => "cooper.watch:" + String(ex()?.root?.() || "").replace(/[\\/]+$/, "");

  function loadWatches() {
    try { W.list = JSON.parse(localStorage.getItem(watchKey()) || "[]").filter((x) => typeof x === "string"); } catch (_) { W.list = []; }
    W.values.clear();
  }

  function saveWatches() {
    try { if (W.list.length) localStorage.setItem(watchKey(), JSON.stringify(W.list)); else localStorage.removeItem(watchKey()); } catch (_) {}
  }

  async function refreshWatches() {
    W.values = new Map();
    if (S.status !== "stopped" || !S.B) return;
    for (const expr of W.list) {
      try { W.values.set(expr, { value: (await S.B.evaluate(expr, S.frameId, "watch")).result }); }
      catch (e) { W.values.set(expr, { error: String(e?.message || e).split("\n")[0] }); }
    }
  }

  async function addWatch(expr) {
    expr = String(expr || "").trim();
    if (!expr) return watches();
    if (!W.list.includes(expr)) W.list.push(expr);
    saveWatches();
    await refreshWatches();
    renderPanel();
    return watches();
  }

  function removeWatch(expr) {
    W.list = W.list.filter((x) => x !== expr);
    W.values.delete(expr);
    saveWatches();
    renderPanel();
    return watches();
  }

  function watches() {
    return W.list.map((expr) => ({ expression: expr, ...(W.values.get(expr) || { value: S.status === "stopped" ? "" : "not paused" }) }));
  }

  async function loadStack() {
    try { S.frames = await S.B.stack(); } catch (_) { S.frames = []; }
    const first = S.frames.find((f) => f.source?.path) || S.frames[0];
    await selectFrame(first, true);
  }

  let selectSeq = 0;

  async function selectFrame(frame, reveal) {
    const seq = ++selectSeq;
    const view = { scopes: [], children: new Map() };
    S.frameId = frame?.id ?? null;
    if (frame) {
      try {
        view.scopes = await S.B.scopes(frame.id);
        if (!S.expanded.size && view.scopes[0]) S.expanded.add(view.scopes[0].name);
        for (const sc of view.scopes) {
          if (sc.expensive || !S.expanded.has(sc.name)) continue;
          await loadChildren(sc.variablesReference, sc.name, view);
        }
        for (const key of S.expanded) {
          const r = refOf(key, view);
          if (r) await loadChildren(r, key, view);
        }
      } catch (_) {}
    }
    if (seq !== selectSeq) return;
    S.scopes = view.scopes;
    S.children = view.children;
    await refreshWatches();
    if (seq !== selectSeq) return;
    if (frame && reveal !== false) await revealFrame(frame);
    renderPanel();
  }

  function refOf(key, view = S) {
    for (const list of view.children.values()) {
      for (const v of list) if (v.key === key && v.variablesReference) return v.variablesReference;
    }
    return 0;
  }

  async function loadChildren(r, parentKey, view = S) {
    if (!r || view.children.has(r)) return;
    try {
      const list = await S.B.variables(r);
      const base = parentKey || (view.scopes.find((s) => s.variablesReference === r)?.name ?? String(r));
      view.children.set(r, list.map((v) => ({ ...v, key: base + "/" + v.name })));
    } catch (_) {
      view.children.set(r, []);
    }
  }

  async function revealFrame(frame) {
    const path = frame?.source?.path;
    clearStopped();
    if (!path || !(await fsx().exists(path).catch(() => false))) return;
    await window.app.openFile(path);
    const ed = window.editor;
    const model = ed?.getModel();
    if (!model || pathOfModel(model) !== path) return;
    const line = Math.min(frame.line || 1, model.getLineCount());
    const top = frame === S.frames.find((f) => f.source?.path);
    stoppedModel = model;
    stoppedDecos = model.deltaDecorations([], [{
      range: new monaco.Range(line, 1, line, 1),
      options: {
        isWholeLine: true,
        className: top ? (S.reason === "exception" ? "cooper-debug-line is-exception" : "cooper-debug-line") : "cooper-debug-frame",
        glyphMarginClassName: top ? "cooper-debug-arrow" : "cooper-debug-arrow is-frame",
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    }]);
    ed.revealLineInCenterIfOutsideViewport(line);
    ed.setPosition({ lineNumber: line, column: Math.max(1, frame.column || 1) });
  }

  function clearStopped() {
    if (stoppedModel && !stoppedModel.isDisposed()) stoppedModel.deltaDecorations(stoppedDecos, []);
    stoppedDecos = [];
    stoppedModel = null;
  }

  function running() {
    if (S.status === "idle") return;
    S.status = "running";
    S.frames = [];
    S.scopes = [];
    S.children.clear();
    S.exception = null;
    W.values = new Map();
    clearStopped();
    renderPanel();
    paintToolbar();
  }

  async function start(opts = {}) {
    if (S.status === "stopped" && !opts.config) return cont();
    if (live() || S.status === "starting") { toast("A debug session is already running", "info"); return; }
    const path = ex()?.active?.();
    const model = window.editor?.getModel();
    const kind = path && !ex().isUntitled?.(path) && !ex().viewerOf?.(path) ? kindOf(model) : null;
    if (!kind) {
      const tsx = model && /typescript/.test(model.getLanguageId()) && /\.tsx$/i.test(model.uri.path);
      toast(tsx ? "Node.js cannot run .tsx files · debug the .ts or .js entry file instead"
        : "Open a Python, JavaScript, TypeScript, Rust, C, C++, Zig, Swift, Go, Java, Kotlin, C#, Ruby, PHP, Dart or Elixir file to debug it (F5)", "info", 5000);
      return;
    }
    if (ex().isDirty(path)) await window.app.saveFile();

    const root = ex()?.root?.() || null;
    const dir = fsx().dirName(path);
    clearConsole();
    S.status = "starting";
    S.kind = kind;
    S.path = path;
    S.root = root;
    S.exitCode = undefined;
    S.expanded.clear();
    S.B = kind === "node" ? nodeBackend() : kind.startsWith("ext:") ? dapBackend(EXT_DEBUG.get(kind.slice(4))) : dapBackend({ python: PYTHON, go: GO, java: JAVA, kotlin: KOTLIN, swift: SWIFT, elixir: ELIXIR, csharp: CSHARP, ruby: RUBY, php: PHP, dart: DART }[kind] || NATIVE);
    paintToolbar();
    renderPanel();
    try {
      const ok = await S.B.start({ path, root, dir, config: opts.config || null });
      if (!ok) { S.B = null; S.status = "idle"; paintToolbar(); renderPanel(); return; }
      if (S.status === "starting") S.status = "running";
      paintToolbar();
      renderPanel();
    } catch (err) {
      log("Could not start: " + (err?.message || err), "err");
      const b = S.B;
      if (b) await b.stop(true).catch(() => {});
      finish();
      toast("Could not start debugging: " + (err?.message || err), "err", 7000);
    }
  }

  async function stop(quiet) {
    if (!S.B) { finish(); return; }
    await S.B.stop(quiet);
    finish();
  }

  function finish(code) {
    if (S.afterStop) { const f = S.afterStop; S.afterStop = null; try { f(); } catch (_) {} }
    if (S.status === "idle" && !S.B) return;
    const exit = S.exitCode ?? (typeof code === "number" ? code : undefined);
    S.B = null;
    S.status = "idle";
    S.frames = [];
    S.scopes = [];
    S.children.clear();
    clearStopped();
    log("Debugging ended" + (exit != null ? " (exit code " + exit + ")" : ""), "info");
    renderPanel();
    paintToolbar();
  }

  async function restart() {
    const path = S.path;
    await stop();
    if (path) { await window.app.openFile(path); start(); }
  }

  const stepCmd = (kind) => async () => {
    if (S.status !== "stopped" || !S.B) return;
    running();
    try { await bpQueue; await S.B.step(kind); } catch (err) { log(kind + " failed: " + (err?.message || err), "err"); }
  };
  const cont = stepCmd("continue");
  const stepOver = stepCmd("next");
  const stepInto = stepCmd("stepIn");
  const stepOut = stepCmd("stepOut");

  async function pause() {
    if (S.status !== "running" || !S.B) return;
    S.B.pause().catch(() => {});
  }

  async function evaluate(expression, context) {
    if (!live()) throw new Error("Start debugging first (F5)");
    return S.B.evaluate(expression, S.frameId, context || "repl");
  }

  function log(text, kind) {
    const box = el("debug-console-out");
    if (!box || text == null) return;
    const line = document.createElement("div");
    line.className = "debug-log is-" + (kind || "out");
    line.textContent = String(text).replace(/\n$/, "");
    box.append(line);
    while (box.childElementCount > 2000) box.firstElementChild.remove();
    box.scrollTop = box.scrollHeight;
  }

  function clearConsole() {
    el("debug-console-out")?.replaceChildren();
  }

  function showView() {
    window.ui.bottomView?.("debug");
    paintToolbar();
  }

  function varRow(v, depth) {
    const row = document.createElement("div");
    row.className = "debug-var";
    row.style.paddingLeft = (8 + depth * 14) + "px";
    const open = S.expanded.has(v.key);
    const chev = document.createElement("i");
    chev.className = "ic debug-chev" + (v.variablesReference ? "" : " is-leaf") + (open ? " is-open" : "");
    chev.innerHTML = v.variablesReference ? icon("chev-right", 11) : "";
    const name = Object.assign(document.createElement("span"), { className: "debug-var-name", textContent: v.name });
    const value = Object.assign(document.createElement("span"), { className: "debug-var-value", textContent: v.value });
    row.append(chev, name, document.createTextNode(" = "), value);
    if (v.type) row.title = v.name + ": " + v.type + "\n" + v.value;
    if (v.variablesReference) {
      row.classList.add("is-expandable");
      row.addEventListener("click", async () => {
        if (S.expanded.has(v.key)) S.expanded.delete(v.key);
        else { S.expanded.add(v.key); await loadChildren(v.variablesReference, v.key); }
        renderPanel();
      });
    }
    return row;
  }

  function renderVars(box, r, depth) {
    for (const v of S.children.get(r) || []) {
      box.append(varRow(v, depth));
      if (v.variablesReference && S.expanded.has(v.key)) renderVars(box, v.variablesReference, depth + 1);
    }
  }

  function section(title, extra) {
    const head = document.createElement("div");
    head.className = "debug-head";
    head.append(Object.assign(document.createElement("span"), { textContent: title }));
    if (extra) head.append(extra);
    return head;
  }

  function renderPanel() {
    const side = el("debug-side");
    if (!side) return;
    side.replaceChildren();
    const status = el("debug-status");
    if (status) {
      const top = S.frames.find((f) => f.source?.path);
      status.textContent = S.status === "idle" ? "Not debugging · open a file and press F5"
        : S.status === "starting" ? "Starting…"
        : S.status === "running" ? "Running " + (S.path ? fsx().baseName(S.path) : "")
        : "Paused" + (S.reason ? " on " + S.reason : "") + (top ? " · " + (top.source.name || fsx().baseName(top.source.path)) + ":" + top.line : "");
      status.classList.toggle("is-paused", S.status === "stopped");
    }

    side.append(section("Variables"));
    const vars = document.createElement("div");
    vars.className = "debug-list";
    if (S.status !== "stopped") vars.append(Object.assign(document.createElement("div"), { className: "debug-empty", textContent: S.status === "idle" ? "—" : "Pause or hit a breakpoint to see variables" }));
    for (const sc of S.scopes) {
      const open = S.expanded.has(sc.name);
      const row = document.createElement("div");
      row.className = "debug-var debug-scope is-expandable";
      row.innerHTML = '<i class="ic debug-chev' + (open ? " is-open" : "") + '">' + icon("chev-right", 11) + "</i>";
      row.append(Object.assign(document.createElement("span"), { textContent: sc.name }));
      row.addEventListener("click", async () => {
        if (open) S.expanded.delete(sc.name);
        else { S.expanded.add(sc.name); await loadChildren(sc.variablesReference, sc.name); }
        renderPanel();
      });
      vars.append(row);
      if (open) renderVars(vars, sc.variablesReference, 1);
    }
    side.append(vars);

    const plus = document.createElement("button");
    plus.type = "button";
    plus.className = "icon-btn debug-mini";
    plus.title = "Add a watch expression";
    plus.innerHTML = icon("plus", 12);
    plus.addEventListener("click", async (e) => { e.stopPropagation(); const v = await window.ui.prompt("Watch this expression", "", "Watch"); if (v) addWatch(v); });
    side.append(section("Watch", plus));
    const wbox = document.createElement("div");
    wbox.className = "debug-list debug-watch";
    for (const w of watches()) {
      const row = document.createElement("div");
      row.className = "debug-var debug-watch-row" + (w.error ? " is-error" : "");
      row.dataset.expr = w.expression;
      row.append(
        Object.assign(document.createElement("span"), { className: "debug-var-name", textContent: w.expression }),
        document.createTextNode(" = "),
        Object.assign(document.createElement("span"), { className: "debug-var-value", textContent: w.error ? w.error : w.value }),
      );
      const del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn debug-mini debug-bp-del";
      del.title = "Stop watching";
      del.innerHTML = icon("x", 11);
      del.addEventListener("click", (e) => { e.stopPropagation(); removeWatch(w.expression); });
      row.append(del);
      wbox.append(row);
    }
    if (!wbox.childElementCount) wbox.append(Object.assign(document.createElement("div"), { className: "debug-empty", textContent: "Press + to watch an expression" }));
    side.append(wbox);

    side.append(section("Call stack"));
    const stack = document.createElement("div");
    stack.className = "debug-list";
    for (const f of S.frames) {
      const row = document.createElement("div");
      row.className = "debug-frame" + (f.id === S.frameId ? " is-active" : "") + (f.source?.path ? "" : " is-external");
      row.append(
        Object.assign(document.createElement("span"), { className: "debug-frame-name", textContent: f.name }),
        Object.assign(document.createElement("span"), { className: "debug-frame-at", textContent: (f.source?.name || (f.source?.path ? fsx().baseName(f.source.path) : "")) + (f.line ? ":" + f.line : "") }),
      );
      row.addEventListener("click", () => selectFrame(f));
      stack.append(row);
    }
    if (!S.frames.length) stack.append(Object.assign(document.createElement("div"), { className: "debug-empty", textContent: "—" }));
    side.append(stack);

    const clearAll = document.createElement("button");
    clearAll.type = "button";
    clearAll.className = "icon-btn debug-mini";
    clearAll.title = "Remove all breakpoints";
    clearAll.innerHTML = icon("trash", 12);
    clearAll.addEventListener("click", (e) => { e.stopPropagation(); removeAll(); });
    side.append(section("Breakpoints", clearAll));
    const list = document.createElement("div");
    list.className = "debug-list";
    const root = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    for (const [p, items] of bps) {
      for (const b of items) {
        const row = document.createElement("div");
        row.className = "debug-bp-row";
        const rel = root && p.startsWith(root) ? p.slice(root.length + 1) : p;
        row.innerHTML = '<span class="debug-bp-dot' + (b.log ? " is-log" : b.condition || b.hit ? " is-cond" : "") + '"></span>';
        const what = [b.log ? "log \"" + b.log + "\"" : "", b.condition ? "if " + b.condition : "", b.hit ? hitLabel(b.hit) : ""].filter(Boolean).join(" · ");
        row.append(
          Object.assign(document.createElement("span"), { className: "debug-frame-name", textContent: fsx().baseName(p) + ":" + b.line }),
          Object.assign(document.createElement("span"), { className: "debug-frame-at", textContent: what || rel }),
        );
        const del = document.createElement("button");
        del.type = "button";
        del.className = "icon-btn debug-mini debug-bp-del";
        del.title = "Remove";
        del.innerHTML = icon("x", 11);
        del.addEventListener("click", (e) => { e.stopPropagation(); toggleBreakpoint(p, b.line); });
        row.append(del);
        row.addEventListener("click", async () => {
          await window.app.openFile(p);
          window.editor?.revealLineInCenter(b.line);
          window.editor?.setPosition({ lineNumber: b.line, column: 1 });
          window.editor?.focus();
        });
        list.append(row);
      }
    }
    if (!list.childElementCount) list.append(Object.assign(document.createElement("div"), { className: "debug-empty", textContent: "Click left of a line number or press F9" }));
    side.append(list);
    paintToolbar();
  }

  function removeAll() {
    const paths = [...bps.keys()];
    bps.clear();
    saveBreakpoints();
    for (const p of paths) {
      const m = modelOfPath(p);
      if (m) paintBreakpoints(m);
      if (live()) sendBreakpoints(p);
    }
    renderPanel();
  }

  function toolbar() {
    let bar = el("debug-toolbar");
    if (bar) return bar;
    const host = document.querySelector(".split-container");
    if (!host) return null;
    bar = document.createElement("div");
    bar.id = "debug-toolbar";
    bar.className = "debug-toolbar";
    const items = [
      ["continue", "play", "Continue (F5)", () => cont()],
      ["pause", "pause", "Pause (F6)", () => pause()],
      ["over", "step-over", "Step over (F10)", () => stepOver()],
      ["into", "step-into", "Step into (F11)", () => stepInto()],
      ["out", "step-out", "Step out (Shift+F11)", () => stepOut()],
      ["restart", "rotate", "Restart (Ctrl+Shift+F5)", () => restart()],
      ["stop", "stop", "Stop (Shift+F5)", () => stop()],
    ];
    for (const [key, name, title, run] of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "debug-tool";
      b.dataset.key = key;
      b.title = title;
      b.innerHTML = icon(name, 15);
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", run);
      bar.append(b);
    }
    host.append(bar);
    return bar;
  }

  function paintToolbar() {
    const bar = toolbar();
    if (!bar) return;
    bar.classList.toggle("is-on", S.status !== "idle");
    const stopped = S.status === "stopped";
    for (const b of bar.querySelectorAll(".debug-tool")) {
      const k = b.dataset.key;
      b.disabled = (["continue", "over", "into", "out"].includes(k) && !stopped) || (k === "pause" && S.status !== "running");
    }
    bar.querySelector('[data-key="continue"]').hidden = !stopped;
    bar.querySelector('[data-key="pause"]').hidden = stopped;
    el("btn-debug")?.classList.toggle("active", S.status !== "idle");
  }

  function lineExpression(model, position) {
    const text = model.getLineContent(position.lineNumber);
    const re = /[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*/g;
    let m;
    while ((m = re.exec(text))) {
      const a = m.index + 1, b = a + m[0].length;
      if (position.column >= a && position.column <= b) {
        const upto = text.slice(m.index, position.column - 1 + text.slice(position.column - 1).search(/[^A-Za-z0-9_$]|$/));
        return { expr: upto, range: new monaco.Range(position.lineNumber, a, position.lineNumber, a + upto.length) };
      }
    }
    return null;
  }

  const KEYWORDS = new Set(["def", "class", "if", "else", "elif", "for", "while", "return", "import", "from", "as", "in", "is", "not", "and", "or", "try", "except", "finally", "with", "lambda", "pass", "break", "continue", "None", "True", "False", "yield", "global", "nonlocal", "raise", "assert", "del", "async", "await",
    "function", "const", "let", "var", "new", "typeof", "instanceof", "void", "delete", "switch", "case", "default", "do", "throw", "catch", "this", "super", "extends", "export", "true", "false", "null", "undefined", "of",
    "fn", "mut", "pub", "impl", "struct", "enum", "match", "use", "mod", "trait", "where", "loop", "unsafe", "crate", "dyn", "ref", "move", "self", "Self",
    "int", "char", "float", "double", "long", "short", "unsigned", "signed", "static", "sizeof", "typedef", "auto", "bool", "include", "define", "namespace", "using", "template", "typename", "public", "private", "protected", "virtual", "override", "final",
    "func", "package", "go", "defer", "chan", "range", "type", "interface", "select", "fallthrough", "nil",
    "val", "fun", "when", "object", "companion", "data", "sealed", "open", "internal", "lateinit", "suspend",
    "end", "begin", "elsif", "unless", "until", "then", "module", "require", "puts", "echo", "foreach", "abstract", "implements", "late", "required", "dynamic", "comptime", "errdefer", "usize", "isize", "i32", "i64", "u8", "u32", "u64", "f32", "f64", "string", "String", "string?"]);

  function wireEditor(ed) {
    if (!ed || ed.__cooperDebug) return;
    ed.__cooperDebug = true;
    ed.onMouseDown((e) => {
      if (e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
      const path = pathOfModel(ed.getModel());
      const line = e.target.position?.lineNumber;
      if (!path || !line) return;
      if (e.event.rightButton) { conditionPrompt(path, line); return; }
      toggleBreakpoint(path, line);
    });
    ed.onDidChangeModel(() => syncGlyphMargin(ed));
    ed.onDidChangeModelLanguage?.(() => syncGlyphMargin(ed));
    syncGlyphMargin(ed);
  }

  async function conditionPrompt(path, line) {
    const now = (bps.get(path) || []).find((b) => b.line === line);
    const cond = await window.ui.prompt("Stop at line " + line + " only when this expression is true (empty: always)", now?.condition || "", "Set");
    if (cond === null && !now) return;
    toggleBreakpoint(path, line, cond || "");
  }

  async function logpointPrompt(path, line) {
    const now = (bps.get(path) || []).find((b) => b.line === line);
    const msg = await window.ui.prompt("Log this when line " + line + " runs, without stopping · put expressions in braces, for example: x is {x}", now?.log || "", "Set");
    if (msg === null || msg === undefined) return;
    if (!msg && !now) return;
    setOptions(path, line, { log: msg });
  }

  async function hitPrompt(path, line) {
    const now = (bps.get(path) || []).find((b) => b.line === line);
    const hit = await window.ui.prompt("Stop at line " + line + " only after this many hits · 5 (5th hit and later), >5, =5 or %5 (every 5th)", now?.hit || "", "Set");
    if (hit === null || hit === undefined) return;
    try { setOptions(path, line, { hit }); } catch (e) { toast(String(e.message || e), "err", 5000); }
  }

  const here = () => {
    const ed = window.editor;
    const path = pathOfModel(ed?.getModel());
    const line = ed?.getPosition()?.lineNumber;
    return path && line && !ex()?.viewerOf?.(path) ? { path, line } : null;
  };

  function hoverProvider(lang) {
    return {
      provideHover: async (model, position) => {
        if (S.status !== "stopped" || !S.B?.handles(pathOfModel(model) || "")) return null;
        const hit = lineExpression(model, position);
        if (!hit || KEYWORDS.has(hit.expr)) return null;
        try {
          const res = await evaluate(hit.expr, "hover");
          return { range: hit.range, contents: [{ value: "```" + lang + "\n" + hit.expr + " = " + res.result + "\n```" }] };
        } catch (_) { return null; }
      },
    };
  }

  function start0() {
    window.app.onEditor ? window.app.onEditor(wireEditor) : wireEditor(window.editor);
    monaco.editor.onDidCreateModel((m) => setTimeout(() => {
      if (m.isDisposed()) return;
      paintBreakpoints(m);
      m.onDidChangeContent(() => trackMoves(m));
    }, 0));
    for (const m of monaco.editor.getModels()) m.onDidChangeContent(() => trackMoves(m));
    loadBreakpoints();

    for (const lang of ["python", "javascript", "typescript", "kotlin", "java", "c", "cpp", "rust", "go", "csharp", "ruby", "php", "dart", "zig", "swift", "elixir"]) {
      monaco.languages.registerHoverProvider(lang, hoverProvider(lang));
    }

    const input = el("debug-console-in");
    if (input) input.placeholder = "Evaluate an expression while paused…";
    const asked = [];
    let askedAt = 0;
    input?.addEventListener("keydown", async (e) => {
      e.stopPropagation();
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && asked.length) {
        e.preventDefault();
        askedAt = Math.max(0, Math.min(asked.length, askedAt + (e.key === "ArrowUp" ? -1 : 1)));
        input.value = asked[askedAt] || "";
        input.setSelectionRange(input.value.length, input.value.length);
        return;
      }
      if (e.key !== "Enter" || !input.value.trim()) return;
      const expr = input.value;
      input.value = "";
      if (asked[asked.length - 1] !== expr) asked.push(expr);
      askedAt = asked.length;
      log("› " + expr, "cmd");
      try {
        const res = await evaluate(expr, "repl");
        log(res.result, "result");
        if (S.status === "stopped") {
          const frame = S.frames.find((f) => f.id === S.frameId);
          if (frame) await selectFrame(frame, false);
        }
      } catch (err) {
        log(String(err?.message || err), "err");
      }
    });
    el("debug-console-clear")?.addEventListener("click", clearConsole);

    document.addEventListener("cooper:folder-changed", () => { if (live()) stop(true); loadBreakpoints(); loadWatches(); renderPanel(); });
    loadWatches();
    const C = window.app.commands;
    const has = () => !!here();
    C?.register?.({ id: "debug.logpoint", cat: "Debug", title: "Add logpoint…", when: has, run: () => { const h = here(); if (h) logpointPrompt(h.path, h.line); } });
    C?.register?.({ id: "debug.runToCursor", cat: "Debug", title: "Run to cursor", when: () => S.status === "stopped", run: () => window.app.debug.runToCursor() });
    C?.register?.({ id: "debug.hitCount", cat: "Debug", title: "Add hit count breakpoint…", when: has, run: () => { const h = here(); if (h) hitPrompt(h.path, h.line); } });
    C?.register?.({ id: "debug.addWatch", cat: "Debug", title: "Add watch expression…", run: async () => { const v = await window.ui.prompt("Watch this expression", "", "Watch"); if (v) { await addWatch(v); showView(); } } });
    window.addEventListener("beforeunload", () => S.B?.kill());
    toolbar();
    renderPanel();
  }

  window.app.debug = {
    start, stop: () => stop(), restart, cont, pause, stepOver, stepInto, stepOut, addAdapter, removeAdapters,
    toggleBreakpoint: () => {
      const ed = window.editor;
      const path = pathOfModel(ed?.getModel());
      const line = ed?.getPosition()?.lineNumber;
      if (!path || ex()?.viewerOf?.(path)) { toast("Breakpoints go in text files", "info"); return; }
      toggleBreakpoint(path, line);
    },
    conditional: () => {
      const ed = window.editor;
      const path = pathOfModel(ed?.getModel());
      const line = ed?.getPosition()?.lineNumber;
      if (path && line) conditionPrompt(path, line);
    },
    runToCursor: async () => {
      if (S.status !== "stopped") { toast("Run to cursor works while the program is paused at a breakpoint", "info", 3500); return false; }
      const h = here();
      if (!h) return false;
      const had = (bps.get(h.path) || []).some((b) => b.line === h.line);
      if (!had) await toggleBreakpoint(h.path, h.line);
      S.afterStop = () => { if (!had && (bps.get(h.path) || []).some((b) => b.line === h.line)) toggleBreakpoint(h.path, h.line); };
      cont();
      return true;
    },
    removeAll,
    evaluate,
    startWith: (config) => start({ config }),
    logpoint: () => { const h = here(); if (h) logpointPrompt(h.path, h.line); },
    hitCount: () => { const h = here(); if (h) hitPrompt(h.path, h.line); },
    setOptions,
    addWatch,
    removeWatch,
    watches,
    setBreakpoint: (path, line, on = true, condition) => {
      const has = (bps.get(path) || []).some((b) => b.line === line);
      if (on && condition !== undefined) toggleBreakpoint(path, line, condition);
      else if (on !== has) toggleBreakpoint(path, line);
      return (bps.get(path) || []).map((b) => ({ ...b }));
    },
    console: (max = 4000) => (document.getElementById("debug-console-out")?.textContent || "").slice(-max),
    state: () => ({ status: S.status, kind: S.kind, path: S.path, runtime: S.runtime, frames: S.frames.map((f) => ({ name: f.name, line: f.line, path: f.source?.path })) }),
    variables: () => {
      const out = {};
      for (const sc of S.scopes) out[sc.name] = (S.children.get(sc.variablesReference) || []).map((v) => v.name + "=" + v.value);
      return out;
    },
    breakpoints: () => Object.fromEntries([...bps].map(([p, l]) => [p, l.map((b) => ({ ...b }))])),
    wantsGlyphs,
    syncGlyphs: () => syncGlyphMargin(),
    show: showView,
    live,
  };
  window.app.debugBuild = "debug-v2";

  if (window.editor && window.monaco) start0();
  else document.addEventListener("cooper:editor-ready", start0, { once: true });
})();
