(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const OFF = "cooper.ext.off";
  const OFFICIAL = [
    { id: "git-graph", files: ["cooper-extension.json", "main.js"] },
    { id: "test-coverage", files: ["cooper-extension.json", "main.js"] },
    { id: "merge-editor", files: ["cooper-extension.json", "main.js"] },
    { id: "vim-mode", files: ["cooper-extension.json", "monaco-vim.js", "main.js", "LICENSE-monaco-vim.txt"] },
  ];
  const officialCache = new Map();
  const SETTINGS = "cooper.ext.settings";
  const store = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch (_) { return fallback; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const state = { list: [], applied: new Map(), loading: null, job: null, section: null, off: new Set(store(OFF, [])) };
  const LANG_ID = /^[A-Za-z0-9][\w.+-]{0,63}$/;

  const nameOf = (ext) => ext.manifest?.displayName || ext.manifest?.name || ext.id;
  const fill = (ext, value) => String(value ?? "").split("${extensionPath}").join(ext.path);
  const list = (v) => (Array.isArray(v) ? v : []);

  function regex(r, flags) {
    if (r instanceof RegExp) return r;
    try { return new RegExp(String(r), flags); } catch (_) { return null; }
  }

  function json(ext, value) {
    if (value == null || typeof value === "object") return value;
    const text = ext.files?.[value];
    if (text == null) throw new Error(value + " is missing");
    return JSON.parse(text);
  }

  function pairs(v) {
    return list(v).map((p) => (Array.isArray(p) ? { open: p[0], close: p[1] } : p)).filter((p) => p && p.open && p.close);
  }

  function configuration(c) {
    const out = {};
    if (c.comments) out.comments = c.comments;
    if (c.brackets) out.brackets = list(c.brackets).filter((b) => Array.isArray(b) && b.length === 2);
    if (c.autoClosingPairs) out.autoClosingPairs = pairs(c.autoClosingPairs);
    if (c.surroundingPairs) out.surroundingPairs = pairs(c.surroundingPairs);
    if (c.wordPattern) out.wordPattern = regex(c.wordPattern.pattern || c.wordPattern, c.wordPattern.flags) || undefined;
    if (c.indentationRules) {
      const r = c.indentationRules;
      out.indentationRules = Object.fromEntries(["increaseIndentPattern", "decreaseIndentPattern", "indentNextLinePattern", "unIndentedLinePattern"].filter((k) => r[k]).map((k) => [k, regex(r[k].pattern || r[k], r[k].flags)]).filter(([, v]) => v));
    }
    return out;
  }

  function summary(m) {
    const n = (k) => list(m[k]).length;
    const parts = [];
    const add = (k, one, many) => { if (n(k)) parts.push(n(k) + " " + (n(k) === 1 ? one : many)); };
    add("languages", "language", "languages");
    add("grammars", "embedded grammar", "embedded grammars");
    add("languageServers", "language server", "language servers");
    add("themes", "theme", "themes");
    add("iconThemes", "file icon theme", "file icon themes");
    add("snippets", "snippet file", "snippet files");
    add("formatters", "formatter", "formatters");
    add("debuggers", "debugger", "debuggers");
    add("testFrameworks", "test framework", "test frameworks");
    add("notebookKernels", "notebook kernel", "notebook kernels");
    add("tasks", "task", "tasks");
    add("commands", "command", "commands");
    add("keybindings", "shortcut", "shortcuts");
    add("toolbar", "toolbar button", "toolbar buttons");
    add("statusBar", "status bar item", "status bar items");
    add("styles", "style sheet", "style sheets");
    add("hide", "hidden part", "hidden parts");
    add("aiCommands", "AI command", "AI commands");
    add("scripts", "script", "scripts");
    const keys = (k) => Object.keys(m[k] && typeof m[k] === "object" ? m[k] : {}).length;
    if (keys("settings")) parts.push(keys("settings") + (keys("settings") === 1 ? " setting" : " settings"));
    if (keys("mcpServers")) parts.push(keys("mcpServers") + (keys("mcpServers") === 1 ? " MCP server" : " MCP servers"));
    if (m.aiInstructions) parts.push("AI instructions");
    return parts.join(", ");
  }

  function programs(m) {
    const out = [];
    for (const s of list(m.languageServers)) out.push(s.command + (s.download?.github ? " (downloads from github.com/" + s.download.github + ")" : ""));
    for (const f of list(m.formatters)) out.push(f.command);
    for (const d of list(m.debuggers)) out.push(d.command);
    for (const t of list(m.testFrameworks)) out.push(t.command);
    for (const k of list(m.notebookKernels)) out.push(k.command);
    for (const t of list(m.tasks)) out.push(t.command);
    for (const c of list(m.commands)) for (const st of list(c.steps)) if (st?.terminal) out.push(st.terminal);
    for (const [name, d] of Object.entries(m.mcpServers && typeof m.mcpServers === "object" ? m.mcpServers : {})) out.push(d?.url ? "MCP server " + name + " at " + d.url : "MCP server " + name + ": " + [d?.command, ...list(d?.args)].filter(Boolean).join(" "));
    for (const sc of list(m.scripts)) out.push("code inside Cooper with full access (" + sc + ")");
    return out.filter(Boolean);
  }

  const slug = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const commandId = (ext, id) => {
    const own = "ext." + ext.id + "." + slug(id);
    return (window.app.commands?.all?.() || []).some((c) => c.id === own) ? own : String(id || "");
  };
  const C = () => window.app.aiControl;

  function textOf(ext, v) {
    if (typeof v === "string") return v;
    if (v?.file) { const t = ext.files?.[v.file]; if (t == null) throw new Error(v.file + " is missing"); return t; }
    return "";
  }

  function scriptApi(ext, done) {
    const dispose = (fn) => { if (typeof fn === "function") done.cleanup.push(fn); };
    return {
      extension: { id: ext.id, path: ext.path, name: nameOf(ext), version: ext.manifest?.version || "", manifest: ext.manifest },
      app: window.app, ui: window.ui, monaco: window.monaco,
      editor: () => window.editor,
      invoke,
      toast,
      onDispose: dispose,
      on(event, fn, target) {
        const t = target || document;
        t.addEventListener(event, fn);
        dispose(() => t.removeEventListener(event, fn));
      },
      command(def) {
        const id = "ext." + ext.id + "." + slug(def.id || def.title);
        window.app.commands.register({ id, cat: def.category || nameOf(ext), title: String(def.title || def.id), run: def.run });
        dispose(() => window.app.commands.unregister(id));
        if (def.keys) { done.keys[id] = list(Array.isArray(def.keys) ? def.keys : [def.keys]); window.app.keys?.addDefaults?.(ext.id, done.keys); }
        return id;
      },
      style(css) {
        const n = document.createElement("style");
        n.dataset.extension = ext.id;
        n.textContent = String(css);
        document.head.append(n);
        done.nodes.push(n);
        return n;
      },
      element(node, parent) {
        (parent || document.body).append(node);
        done.nodes.push(node);
        return node;
      },
      statusItem(def) { return statusItem(ext, done, def); },
      readFile: (rel) => window.app.fsx.readText(window.app.fsx.joinPath(ext.path, rel)),
    };
  }

  function statusItem(ext, done, def) {
    const n = el("span", "status-pick ext-status", String(def.text || ""));
    n.dataset.extension = ext.id;
    if (def.tooltip) n.title = String(def.tooltip);
    const run = typeof def.onClick === "function" ? def.onClick : def.command ? () => window.app.commands.exec(commandId(ext, def.command)) : null;
    if (run) n.addEventListener("click", () => run());
    document.querySelector(".status-bar .status-right")?.prepend(n);
    done.nodes.push(n);
    return n;
  }

  let scriptSeq = 0;

  async function runScript(ext, rel, code, done) {
    const key = "s" + (++scriptSeq);
    const holder = (window.__cooperExtensionScripts = window.__cooperExtensionScripts || {});
    const url = URL.createObjectURL(new Blob(["window.__cooperExtensionScripts[" + JSON.stringify(key) + "] = async function (cooper) {\"use strict\";\n" + code + "\n};"], { type: "text/javascript" }));
    let syntax = "";
    const onError = (e) => { if (e.filename === url) { syntax = e.message; e.preventDefault(); } };
    window.addEventListener("error", onError);
    try {
      await new Promise((resolve, reject) => {
        const tag = document.createElement("script");
        tag.src = url;
        tag.onload = () => { tag.remove(); resolve(); };
        tag.onerror = () => { tag.remove(); reject(new Error("could not be loaded")); };
        document.head.append(tag);
      });
    } finally {
      window.removeEventListener("error", onError);
      URL.revokeObjectURL(url);
    }
    const fn = holder[key];
    delete holder[key];
    if (typeof fn !== "function") throw new Error(syntax || "the script has a syntax error");
    if (state.applied.get(ext.id) !== done) return;
    const out = await fn(scriptApi(ext, done));
    if (typeof out === "function") done.cleanup.push(out);
    else if (typeof out?.dispose === "function") done.cleanup.push(() => out.dispose());
  }

  function applySettings(ext) {
    const m = ext.manifest || {};
    const want = m.settings && typeof m.settings === "object" ? m.settings : null;
    const all = store(SETTINGS, {});
    if (!want) return [];
    const problems = [];
    const defaults = window.app.configDefaults || {};
    const locked = C()?.LOCKED || new Set();
    const set = {};
    for (const [k, v] of Object.entries(want)) {
      if (!(k in defaults)) { problems.push("there is no setting " + k); continue; }
      if (locked.has(k)) { problems.push(k + " can only be changed by the user"); continue; }
      set[k] = v;
    }
    const rec = all[ext.id];
    if (!rec || rec.version !== m.version || JSON.stringify(rec.keys) !== JSON.stringify(set)) {
      for (const [k, v] of Object.entries(set)) window.app.updateConfig(k, v);
      all[ext.id] = { version: m.version, keys: Object.fromEntries(Object.keys(set).map((k) => [k, window.app.config?.[k]])) };
      keep(SETTINGS, all);
    }
    return problems;
  }

  function forgetSettings(id) {
    const all = store(SETTINGS, {});
    const rec = all[id];
    if (!rec) return;
    for (const [k, v] of Object.entries(rec.keys || {})) {
      if (JSON.stringify(window.app.config?.[k]) === JSON.stringify(v) && k in (window.app.configDefaults || {})) window.app.updateConfig(k, window.app.configDefaults[k]);
    }
    delete all[id];
    keep(SETTINGS, all);
  }

  function apply(ext) {
    const m = ext.manifest || {};
    const done = { disposables: [], languages: [], problems: [], cleanup: [], nodes: [], keys: {}, mcp: null };
    state.applied.set(ext.id, done);
    const fail = (what, e) => done.problems.push(what + ": " + errText(e));

    for (const g of list(m.grammars)) {
      try {
        if (!window.app.textmate?.addGrammar) throw new Error("this Cooper cannot read TextMate grammars");
        window.app.textmate.addGrammar(json(ext, g.file ?? g.grammar), list(g.injectTo).map(String));
      } catch (e) { fail("grammar " + (g.scopeName || g.file || "?"), e); }
    }

    for (const lang of list(m.languages)) {
      try {
        if (!LANG_ID.test(lang.id || "")) throw new Error("bad language id");
        monaco.languages.register({
          id: lang.id, extensions: list(lang.extensions), filenames: list(lang.filenames), filenamePatterns: list(lang.filenamePatterns), mimetypes: list(lang.mimetypes),
          ...(typeof lang.firstLine === "string" && lang.firstLine ? { firstLine: lang.firstLine } : {}),
          aliases: list(lang.aliases).length ? lang.aliases : [lang.name || lang.id],
        });
        done.languages.push(lang.id);
        const g = json(ext, lang.grammar);
        if (g?.scopeName && (g.patterns || g.repository)) {
          if (!window.app.textmate) throw new Error("this Cooper cannot read TextMate grammars");
          window.app.textmate.use(lang.id, g).then((ok) => { if (!ok) toast("The grammar of " + lang.id + " in " + (m.displayName || ext.id) + " did not load", "warn", 6000); });
        } else if (g?.tokenizer) monaco.languages.setMonarchTokensProvider(lang.id, g);
        else if (g) {
          const extra = list(g.extra).map(([r, t]) => [regex(r), t]).filter(([r]) => r);
          const { grammar, conf } = window.app.lsp.grammar({ ...g, extra });
          monaco.languages.setMonarchTokensProvider(lang.id, grammar);
          monaco.languages.setLanguageConfiguration(lang.id, conf);
        }
        const c = json(ext, lang.configuration);
        if (c) monaco.languages.setLanguageConfiguration(lang.id, configuration(c));
      } catch (e) { fail("language " + (lang.id || "?"), e); }
    }

    for (const s of list(m.languageServers)) {
      try {
        const cmd = fill(ext, s.command);
        if (!cmd) throw new Error("no command");
        for (const lang of list(s.languages)) {
          window.app.lsp.addServer(lang, {
            extension: ext.id, extensionName: nameOf(ext), download: !!s.download?.github, roots: list(s.roots),
            ...(s.languageId ? { languageIdOf: () => s.languageId } : {}),
            try: [{ cmd, args: list(s.args).map((a) => fill(ext, a)), init: s.initializationOptions, settings: s.settings }],
          });
        }
      } catch (e) { fail("language server " + (s.command || "?"), e); }
    }

    list(m.themes).forEach((t, i) => {
      try {
        const def = json(ext, t.file ?? t.theme);
        const id = "ext-" + ext.id.replace(/[^a-z0-9-]/g, "-") + "-" + String(t.id || i).replace(/[^A-Za-z0-9-]/g, "-");
        const monacoDef = def.rules || def.base ? { inherit: true, rules: [], colors: {}, ...def, base: def.base || "vs-dark" } : window.app.vscodeTheme(def);
        if (!window.app.addEditorTheme(id, t.label || def.name || nameOf(ext), monacoDef, ext.id)) throw new Error("Monaco rejected it");
      } catch (e) { fail("theme " + (t.label || i), e); }
    });

    for (const t of list(m.iconThemes)) {
      try {
        if (!t.id || !t.icons) throw new Error("it needs an id and an icons file");
        window.app.iconThemes?.add(ext.id + ":" + t.id, t.label || t.id, ext.id, json(ext, t.file ?? t.map), t.icons);
      } catch (e) { fail("file icon theme " + (t.label || t.id || "?"), e); }
    }

    for (const sn of list(m.snippets)) {
      try {
        const data = json(ext, sn.file ?? sn.snippets) || {};
        const items = Object.entries(data).flatMap(([name, s]) => list(Array.isArray(s.prefix) ? s.prefix : [s.prefix]).filter(Boolean).map((prefix) => ({
          name, prefix, body: Array.isArray(s.body) ? s.body.join("\n") : String(s.body ?? ""), description: s.description || "",
        })));
        for (const lang of list(sn.languages || [sn.language])) {
          done.disposables.push(monaco.languages.registerCompletionItemProvider(lang, {
            provideCompletionItems(model, pos) {
              const w = model.getWordUntilPosition(pos);
              const range = new monaco.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn);
              return {
                suggestions: items.map((it) => ({
                  label: it.prefix, kind: monaco.languages.CompletionItemKind.Snippet, insertText: it.body,
                  insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                  detail: it.name + " · " + nameOf(ext), documentation: it.description, range,
                })),
              };
            },
          }));
        }
      } catch (e) { fail("snippets", e); }
    }

    for (const f of list(m.formatters)) {
      try {
        if (!f.command) throw new Error("no command");
        window.app.formatters?.addExternal({ command: fill(ext, f.command), args: list(f.args).map((a) => fill(ext, a)), languages: list(f.languages), extension: ext.id, ok: f.okExitCodes });
      } catch (e) { fail("formatter " + (f.command || "?"), e); }
    }

    for (const d of list(m.debuggers)) {
      try {
        if (!d.command) throw new Error("no command");
        for (const lang of list(d.languages)) {
          window.app.debug?.addAdapter(lang, { ...d, command: fill(ext, d.command), args: list(d.args).map((a) => fill(ext, a)), extension: ext.id, extensionName: nameOf(ext), extensionPath: ext.path });
        }
      } catch (e) { fail("debugger " + (d.command || "?"), e); }
    }
    list(m.testFrameworks).forEach((t, i) => {
      try {
        if (!window.app.tests?.addFramework) throw new Error("the test explorer is not ready");
        window.app.tests.addFramework({ ...t, id: t.id || t.label || "tests-" + i, command: fill(ext, t.command) }, ext.id);
      } catch (e) { fail("test framework " + (t.label || t.id || i), e); }
    });

    for (const k of list(m.notebookKernels)) {
      try {
        if (!window.app.notebook?.addKernel) throw new Error("notebooks are not ready");
        window.app.notebook.addKernel({ ...k, command: fill(ext, k.command), args: list(k.args).map((a) => fill(ext, a)) }, ext.id);
      } catch (e) { fail("notebook kernel " + (k.language || "?"), e); }
    }

    list(m.tasks).forEach((t, i) => {
      try {
        if (!t.command) throw new Error("no command");
        const id = "task." + ext.id + "." + (slug(t.id || t.label) || i);
        const label = String(t.label || t.command);
        window.app.commands.register({ id, cat: "Task", title: label, run: () => {
          const root = window.app.explorer?.root?.() || "";
          const v = (x) => fill(ext, x).split("${workspaceFolder}").join(root).split("${file}").join(window.app.explorer?.active?.() || "");
          return window.app.runCommand(v(t.command), t.cwd ? { cwd: v(t.cwd) } : root ? { cwd: root } : {});
        } });
        done.cleanup.push(() => window.app.commands.unregister(id));
        done.tasks = [...(done.tasks || []), { id, label, command: t.command, group: t.group || "" }];
      } catch (e) { fail("task " + (t.label || i), e); }
    });

    const made = [];
    list(m.commands).forEach((c, i) => {
      const id = "ext." + ext.id + "." + (slug(c.id || c.title) || i);
      made.push([id, c]);
      window.app.commands.register({ id, cat: nameOf(ext), title: String(c.title || c.id || id), run: async () => {} });
      done.cleanup.push(() => window.app.commands.unregister(id));
    });
    for (const [id, c] of made) {
      try {
        const steps = C().checkSteps(c.steps || (c.terminal ? [{ terminal: c.terminal }] : c.command ? [{ command: commandId(ext, c.command) }] : []));
        window.app.commands.register({ id, cat: nameOf(ext), title: String(c.title || c.id || id), run: () => C().runSteps(steps) });
      } catch (e) { window.app.commands.unregister(id); fail("command " + (c.title || c.id || id), e); }
    }

    for (const k of list(m.keybindings)) {
      try {
        const id = commandId(ext, k.command);
        if (!(window.app.commands?.all?.() || []).some((c) => c.id === id) && !id.startsWith("monaco:")) throw new Error("there is no command " + k.command);
        const combos = list(Array.isArray(k.key) ? k.key : [k.key || k.keys]).flat().filter(Boolean).map(String);
        if (!combos.length) throw new Error("no key");
        done.keys[id] = [...(done.keys[id] || []), ...combos];
      } catch (e) { fail("shortcut " + (k.key || "?"), e); }
    }
    if (Object.keys(done.keys).length) window.app.keys?.addDefaults?.(ext.id, done.keys);

    const bar = document.querySelector(".toolbar");
    list(m.toolbar).forEach((b, i) => {
      try {
        const cmd = commandId(ext, b.command);
        if (!(window.app.commands?.all?.() || []).some((c) => c.id === cmd)) throw new Error("there is no command " + b.command);
        const n = document.createElement("button");
        n.type = "button";
        n.className = "tool-btn is-ext";
        n.id = "btn-ext-" + ext.id.replace(/[^a-z0-9-]/g, "-") + "-" + (slug(b.id || b.label) || i);
        n.title = String(b.label || b.command);
        n.innerHTML = window.Icons?.list?.[b.icon] ? window.Icons.svg(b.icon, 15) : "";
        if (!n.innerHTML) { n.textContent = String(b.text || b.label || "?").slice(0, 2); n.classList.add("is-text"); }
        n.addEventListener("click", () => window.app.commands.exec(cmd));
        bar?.append(n);
        done.nodes.push(n);
      } catch (e) { fail("toolbar button " + (b.label || i), e); }
    });

    list(m.statusBar).forEach((b, i) => {
      try {
        if (b.command && !(window.app.commands?.all?.() || []).some((c) => c.id === commandId(ext, b.command))) throw new Error("there is no command " + b.command);
        statusItem(ext, done, b);
      } catch (e) { fail("status bar item " + (b.text || i), e); }
    });

    const hide = list(m.hide).map(String).filter((id) => {
      if (!/^[A-Za-z][\w-]*$/.test(id)) { fail("hide " + id, "use element ids such as btn-git"); return false; }
      if (C()?.KEEP?.has(id)) { fail("hide " + id, id + " stays visible so the assistant and the settings can always be reached"); return false; }
      return true;
    });
    const css = [];
    if (hide.length) css.push(hide.map((id) => "#" + id).join(", ") + " { display: none !important; }");
    for (const rel of list(m.styles)) {
      try {
        const text = ext.files?.[rel];
        if (text == null) throw new Error("missing");
        C()?.checkCss?.(text);
        css.push(text);
      } catch (e) { fail("style " + rel, e); }
    }
    if (css.length) {
      const n = document.createElement("style");
      n.dataset.extension = ext.id;
      n.textContent = css.join("\n");
      document.head.append(n);
      done.nodes.push(n);
    }

    try { done.problems.push(...applySettings(ext).map((p) => "settings: " + p)); } catch (e) { fail("settings", e); }

    if (m.mcpServers && typeof m.mcpServers === "object") {
      done.mcp = {};
      for (const [name, d] of Object.entries(m.mcpServers)) {
        if (!d || typeof d !== "object" || (!d.command && !d.url)) { fail("MCP server " + name, "it needs a command or a url"); continue; }
        done.mcp[name] = { ...d, ...(d.command ? { command: fill(ext, d.command), args: list(d.args).map((a) => fill(ext, a)) } : {}), ...(d.cwd ? { cwd: fill(ext, d.cwd) } : {}) };
      }
    }

    done.aiCommands = [];
    for (const c of list(m.aiCommands)) {
      try {
        const name = String(c.name || "").toLowerCase();
        if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(name)) throw new Error("the name must be lowercase letters, digits and dashes");
        const prompt = c.prompt ?? textOf(ext, c.file ? { file: c.file } : "");
        if (!prompt) throw new Error("no prompt");
        done.aiCommands.push({ name, note: String(c.note || c.description || nameOf(ext)), prompt: String(prompt), extension: ext.id });
      } catch (e) { fail("AI command " + (c.name || "?"), e); }
    }
    try { done.aiInstructions = textOf(ext, m.aiInstructions); } catch (e) { fail("aiInstructions", e); }

    done.ready = [];
    let chain = Promise.resolve();
    for (const rel of list(m.scripts)) {
      const code = ext.files?.[rel];
      if (code == null) { fail("script " + rel, "missing"); continue; }
      chain = chain.then(() => runScript(ext, rel, code, done)).catch((e) => fail("script " + rel, e));
    }
    done.ready.push(chain);
    if (done.problems.length) console.warn("[Cooper] extension", ext.id, done.problems);
  }

  function unapply(id) {
    const done = state.applied.get(id);
    for (const d of done?.disposables || []) { try { d.dispose(); } catch (_) {} }
    window.app.lsp?.removeServers?.(id);
    window.app.formatters?.removeExternal?.(id);
    window.app.debug?.removeAdapters?.(id);
    window.app.removeEditorThemes?.(id);
    window.app.iconThemes?.removeExtension?.(id);
    window.app.tests?.removeFrameworks?.(id);
    window.app.notebook?.removeKernels?.(id);
    window.app.keys?.removeDefaults?.(id);
    for (const fn of (done?.cleanup || []).reverse()) { try { fn(); } catch (e) { console.warn("[Cooper] extension cleanup", id, e); } }
    for (const n of done?.nodes || []) n.remove();
    state.applied.delete(id);
  }

  function setEnabled(id, on) {
    if (!state.list.some((x) => x.id === id)) throw new Error("No extension called " + id + " is installed");
    if (on) state.off.delete(id); else state.off.add(id);
    keep(OFF, [...state.off]);
    return load();
  }

  async function load() {
    if (state.loading) return state.loading;
    state.loading = (async () => {
      const exts = await invoke("extensions_list").catch(() => []);
      for (const id of [...state.applied.keys()]) unapply(id);
      state.list = exts;
      for (const ext of exts) if (!ext.error && !state.off.has(ext.id)) apply(ext);
      await Promise.all([...state.applied.values()].flatMap((d) => d.ready || []));
      window.app.mcp?.setExtensionServers?.(Object.fromEntries([...state.applied].filter(([, d]) => d.mcp).map(([id, d]) => [id, d.mcp])))?.catch?.((e) => console.warn("[Cooper] extension MCP servers:", e));
      window.app.lsp?.fixLanguages?.();
      await window.app.lsp?.refresh?.();
      document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
      paint();
      return exts;
    })().finally(() => { state.loading = null; });
    return state.loading;
  }

  const notAdded = (m) => list(m?.vscode?.notAdded).map(String).filter(Boolean);

  async function addVsix(path, opts = {}) {
    const fail = (e) => { if (opts.throw) throw e; toast(errText(e), "err", 10000); return null; };
    if (!path) {
      try { path = await TA().dialog.open({ multiple: false, directory: false, title: "Pick a VS Code extension (.vsix)", filters: [{ name: "VS Code extension", extensions: ["vsix"] }] }); } catch (_) { path = null; }
      if (!path) return null;
    }
    let peek;
    try { peek = await invoke("vsix_peek", { path }); } catch (e) { return fail(e); }
    const m = peek.manifest;
    const had = state.list.find((x) => x.id === peek.name);
    const skipped = notAdded(m);
    if (opts.ask !== false) {
      const message = "Add " + (m.displayName || peek.name) + " " + m.version + (m.publisher ? " by " + m.publisher : "") + " from VS Code?\n\nIt adds " + (summary(m) || "nothing") + "."
        + (skipped.length ? "\n\nNot added: " + skipped.join(", ") + "." : "")
        + (had ? "\n\nThis replaces the " + nameOf(had) + " " + (had.manifest?.version || "") + " you have now." : "");
      if (!(await window.ui.confirm(message, had ? "Replace" : "Add"))) return null;
    }
    let ext;
    try { ext = await invoke("vsix_add", { path }); } catch (e) { return fail(e); }
    state.off.delete(ext.id);
    keep(OFF, [...state.off]);
    await load();
    const problems = (state.applied.get(ext.id)?.problems || []).slice();
    if (!opts.quiet) {
      if (problems.length) toast(nameOf(ext) + " was added, but parts of it did not load: " + problems.join(" · ").slice(0, 240), "warn", 10000);
      else toast(nameOf(ext) + " was added · it adds " + summary(ext.manifest) + (list(ext.manifest.themes).length ? " · pick its theme in Settings → Editor theme" : "") + (list(ext.manifest.iconThemes).length ? " · pick its icons in Settings → File icon theme" : ""), "info", 6000);
    }
    return opts.details ? { ext, problems, notAdded: notAdded(ext.manifest) } : ext;
  }

  const VSX = { query: "", category: "", items: [], total: 0, busy: false, searched: false, error: "", host: "open-vsx.org", seq: 0, box: null, job: null, hints: new Map() };
  const CATEGORIES = [["", "All kinds"], ["Themes", "Themes"], ["Programming Languages", "Languages"], ["Snippets", "Snippets"]];
  const count = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n || 0));
  const sizeText = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB");

  function newer(a, b) {
    const parts = (v) => String(v || "").split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    const x = parts(a), y = parts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (x[i] === y[i]) continue;
      if (x[i] === undefined) return false;
      if (y[i] === undefined) return true;
      if (typeof x[i] === "number" && typeof y[i] === "number") return x[i] > y[i];
      return String(x[i]) > String(y[i]);
    }
    return false;
  }

  async function searchVsx(query, opts = {}) {
    const seq = ++VSX.seq;
    const more = !!opts.more;
    if (!more) VSX.query = String(query ?? VSX.query ?? "").trim();
    if (opts.category != null) VSX.category = String(opts.category);
    VSX.busy = true;
    VSX.error = "";
    if (!more) { VSX.items = []; VSX.total = 0; }
    paintVsx();
    try {
      const r = await invoke("openvsx_search", { query: VSX.query, category: VSX.category || null, offset: more ? VSX.items.length : 0 });
      if (seq !== VSX.seq) return { items: VSX.items.slice(), total: VSX.total };
      VSX.items = more ? VSX.items.concat(r.items) : r.items;
      VSX.total = r.total;
      VSX.host = r.host || VSX.host;
    } catch (e) {
      if (seq === VSX.seq) VSX.error = errText(e);
      if (opts.throw) throw e;
    } finally {
      if (seq === VSX.seq) { VSX.busy = false; VSX.searched = true; paintVsx(); }
    }
    return { items: VSX.items.slice(), total: VSX.total, error: VSX.error };
  }

  async function installVsx(id, opts = {}) {
    const fail = (e) => { if (opts.throw) throw e; toast(errText(e), "err", 10000); return null; };
    if (VSX.job) return fail(new Error("Cooper is already adding an extension from Open VSX"));
    let p = opts.preview;
    if (!p) { try { p = await invoke("openvsx_preview", { id }); } catch (e) { return fail(e); } }
    if (!p.canAdd) {
      VSX.hints.set(p.id, p.reason);
      paintVsx();
      return fail(new Error(p.reason));
    }
    const had = state.list.find((x) => x.id === p.cooper);
    const left = notAdded(p.adds);
    if (opts.ask !== false) {
      const message = (had ? "Update " : "Add ") + p.displayName + " " + p.version + " by " + p.publisher + (p.verified ? " (verified publisher)" : "") + " from Open VSX?\n\nIt adds " + (summary(p.adds) || "nothing") + "."
        + (left.length ? "\n\nNot added: " + left.join(", ") + "." : "")
        + (had ? "\n\nThis replaces the " + nameOf(had) + " " + (had.manifest?.version || "") + " you have now." : "")
        + (p.deprecated ? "\n\nIts publisher marked it as deprecated." : "")
        + "\n\nCooper downloads " + (p.size ? sizeText(p.size) : "it") + " from " + p.host + " and checks it against the SHA-256 that Open VSX lists.";
      if (!(await window.ui.confirm(message, had ? "Update" : "Add"))) return null;
    }
    const bar = window.app.aiKit.progress(() => invoke("openvsx_cancel").catch(() => {}));
    VSX.job = { id: p.id, el: bar.el };
    paintVsx();
    const channel = new (TA().core.Channel)();
    const follow = bar.follow(p.displayName);
    channel.onmessage = (msg) => { try { follow(typeof msg === "string" ? JSON.parse(msg) : msg); } catch (_) {} };
    let ext;
    try {
      ext = await invoke("openvsx_install", { id: p.id, version: p.version, channel });
    } catch (e) {
      VSX.job = null;
      paintVsx();
      if (/cancel/i.test(errText(e))) { if (!opts.quiet) toast("Download cancelled", "info"); if (opts.throw) throw new Error("Cancelled"); return null; }
      return fail(e);
    }
    VSX.job = null;
    VSX.hints.delete(p.id);
    state.off.delete(ext.id);
    keep(OFF, [...state.off]);
    await load();
    const problems = (state.applied.get(ext.id)?.problems || []).slice();
    if (!opts.quiet) {
      if (problems.length) toast(nameOf(ext) + " was added, but parts of it did not load: " + problems.join(" · ").slice(0, 240), "warn", 10000);
      else toast(nameOf(ext) + " " + (had ? "was updated" : "was added") + " · it adds " + summary(ext.manifest) + (list(ext.manifest.themes).length ? " · pick its theme in Settings → Editor theme" : ""), "info", 6000);
    }
    return opts.details ? { ext, problems, notAdded: notAdded(ext.manifest), updated: !!had } : ext;
  }

  function paintVsx() {
    const box = VSX.box;
    if (!box?.isConnected) return;
    const C = window.app.aiConnect;
    const K = window.app.aiKit;
    box.replaceChildren();
    if (VSX.busy && !VSX.items.length) { box.append(el("div", "ext-vsx-note", "Searching " + VSX.host + "…")); return; }
    if (VSX.error) box.append(el("div", "ext-vsx-note is-error", VSX.error));
    else if (VSX.searched && !VSX.items.length) box.append(el("div", "ext-vsx-note", "Nothing on " + VSX.host + " matches " + (VSX.query ? "“" + VSX.query + "”" : "this") + "."));
    for (const it of VSX.items) {
      const have = state.list.find((x) => x.id === it.cooper);
      const card = C.card({ id: "vsx-" + it.id, title: it.displayName, tag: "v" + it.version + " · " + it.namespace, blurb: it.description });
      box.append(card);
      const { box: inner, btns, setStatus } = K.cardParts(card);
      setStatus([it.verified ? "Verified publisher" : "", count(it.downloads) + " downloads", it.rating ? "★ " + Number(it.rating).toFixed(1) : "", it.deprecated ? "deprecated" : ""].filter(Boolean).join(" · "), false);
      const hint = VSX.hints.get(it.id);
      if (hint) inner.append(el("div", "ai-ollama-hint", hint));
      if (VSX.job?.id === it.id) inner.append(VSX.job.el);
      const update = have && newer(it.version, have.manifest?.version);
      const label = !have ? "Install" : update ? "Update to v" + it.version : "Installed";
      const b = button(label, () => installVsx(it.id), label !== "Installed");
      b.disabled = label === "Installed" || !!VSX.job;
      btns.append(b);
    }
    if (VSX.items.length < VSX.total) {
      const more = button(VSX.busy ? "Loading…" : "Show " + Math.min(20, VSX.total - VSX.items.length) + " more of " + VSX.total, () => searchVsx(VSX.query, { more: true }));
      more.classList.add("ext-vsx-more");
      more.disabled = VSX.busy;
      box.append(more);
    }
  }

  function vsxSearchBox() {
    const wrap = el("div", "ext-vsx");
    const row = el("div", "ext-vsx-row");
    const input = document.createElement("input");
    input.type = "text";
    input.className = "themed-input ext-vsx-input";
    input.placeholder = "Search Open VSX for VS Code themes, languages and snippets…";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = VSX.query;
    const cat = el("select", "themed-input ext-vsx-cat");
    for (const [value, text] of CATEGORIES) { const o = el("option", null, text); o.value = value; cat.append(o); }
    cat.value = VSX.category;
    const run = () => searchVsx(input.value, { category: cat.value });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
    cat.addEventListener("change", () => { if (VSX.searched) run(); });
    row.append(input, cat, button("Search", run));
    const results = el("div", "ext-vsx-results");
    wrap.append(row, results);
    VSX.box = results;
    setTimeout(paintVsx, 0);
    return wrap;
  }

  async function add(path) {
    if (path && /\.vsix$/i.test(String(path))) return addVsix(path);
    if (!path) {
      try { path = await TA().dialog.open({ directory: true, multiple: false, title: "Pick the extension folder (it holds cooper-extension.json)" }); } catch (_) { path = null; }
      if (!path) return null;
    }
    let peek;
    try { peek = await invoke("extension_peek", { path }); } catch (e) { toast(errText(e), "err", 8000); return null; }
    const m = peek.manifest;
    const runs = programs(m);
    const message = "Add " + nameOf(peek) + " " + m.version + (m.publisher ? " by " + m.publisher : "") + "?\n\nIt adds " + (summary(m) || "nothing") + "."
      + (runs.length ? "\n\nIt runs these programs on this computer: " + runs.join(", ") + ". Add it only if you trust where it came from." : "");
    if (!(await window.ui.confirm(message, "Add"))) return null;
    try {
      const ext = await invoke("extension_add", { path });
      await load();
      const problems = state.applied.get(ext.id)?.problems || [];
      if (problems.length) toast(nameOf(ext) + " was added, but parts of it did not load: " + problems.join(" · ").slice(0, 240), "warn", 10000);
      else toast(nameOf(ext) + " was added · it adds " + summary(ext.manifest), "info", 5000);
      return ext;
    } catch (e) {
      toast(errText(e), "err", 8000);
      return null;
    }
  }

  async function remove(id) {
    const ext = state.list.find((x) => x.id === id);
    if (!(await window.ui.confirm("Remove the " + (ext ? nameOf(ext) : id) + " extension?", "Remove"))) return false;
    try {
      unapply(id);
      forgetSettings(id);
      await invoke("extension_remove", { id });
      toast((ext ? nameOf(ext) : id) + " was removed", "info");
    } catch (e) { toast(errText(e), "err"); }
    await load();
    return true;
  }

  async function download(id, index) {
    if (state.job) return false;
    const ext = state.list.find((x) => x.id === id);
    const s = list(ext?.manifest?.languageServers)[index];
    if (!s) return false;
    const bar = window.app.aiKit.progress(() => invoke("tool_cancel").catch(() => {}));
    state.job = { id, el: bar.el };
    paint();
    const channel = new (TA().core.Channel)();
    const follow = bar.follow(s.command);
    channel.onmessage = (msg) => { try { follow(typeof msg === "string" ? JSON.parse(msg) : msg); } catch (_) {} };
    try {
      await invoke("extension_download", { id, server: index, channel });
      toast(s.command + " is ready · " + list(s.languages).join(", ") + " files now use it", "info", 5000);
      return true;
    } catch (e) {
      toast(/cancel/i.test(errText(e)) ? "Download cancelled" : errText(e), /cancel/i.test(errText(e)) ? "info" : "err", 8000);
      return false;
    } finally {
      state.job = null;
      await window.app.lsp?.refresh?.();
      paint();
    }
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  let paintSeq = 0;

  async function paint() {
    const sec = state.section;
    if (!sec?.isConnected) return;
    const C = window.app.aiConnect;
    const K = window.app.aiKit;
    const seq = ++paintSeq;
    const status = await invoke("tools_status").catch(() => null);
    const found = await window.app.lsp?.found?.().catch(() => ({})) || {};
    if (seq !== paintSeq || !sec.isConnected) return;
    sec.querySelectorAll(":scope > .ai-card").forEach((c) => c.remove());
    setTimeout(() => paintOfficial(sec, seq), 0);
    paintVsx();
    if (!state.list.length) {
      const c = C.card({ id: "ext-none", title: "No extensions yet", blurb: "An extension is a folder with a cooper-extension.json file. Add one to get a new language, theme, snippets, formatter, debugger or language server. A VS Code extension works too: search Open VSX above or add its .vsix file, and Cooper takes its languages, colouring, themes and snippets.", status: "", actions: [] });
      sec.append(c);
      return;
    }
    for (const ext of state.list) {
      const m = ext.manifest || {};
      const card = C.card({ id: "ext-" + ext.id, title: nameOf(ext), tag: (m.version ? "v" + m.version : "") + (m.publisher ? " · " + m.publisher : ""), blurb: m.description || "", status: "", actions: [] });
      sec.append(card);
      const { box, btns, setStatus } = K.cardParts(card);
      if (ext.error) {
        setStatus("Cannot load");
        box.append(el("div", "ai-ollama-hint", ext.error));
        btns.append(button("Remove", () => remove(ext.id)));
        continue;
      }
      const problems = state.applied.get(ext.id)?.problems || [];
      const off = state.off.has(ext.id);
      setStatus(off ? "Turned off" : problems.length ? "Partly loaded" : "Active · adds " + summary(m), !off && !problems.length);
      if (problems.length) box.append(el("div", "ai-ollama-hint", problems.join(" · ")));
      if (m.vscode?.id) box.append(el("div", "ai-ollama-hint ext-vscode", "From the VS Code extension " + m.vscode.id + (m.vscode.registry ? " on " + m.vscode.registry : "") + (notAdded(m).length ? " · not added: " + notAdded(m).join(", ") : "")));
      const runs = programs(m);
      if (runs.length) box.append(el("div", "ai-ollama-hint", "Runs: " + runs.join(", ")));
      if (state.job?.id === ext.id) box.append(state.job.el);
      list(m.languageServers).forEach((s, i) => {
        if (!s.download?.github || found[s.command] || status?.launch?.[s.command]) return;
        const b = button("Download " + s.command, () => download(ext.id, i), true);
        b.disabled = !!state.job;
        btns.append(b);
      });
      btns.append(button(off ? "Turn on" : "Turn off", () => setEnabled(ext.id, off).catch((e) => toast(errText(e), "err"))));
      btns.append(button("Remove", () => remove(ext.id)));
    }
  }

  function section() {
    const C = window.app.aiConnect;
    const sec = C.section("Extensions", "A cooper-extension.json folder can add or change anything in Cooper: languages, themes, tests, notebooks, tasks, commands, shortcuts, buttons, styles, settings, MCP servers, AI commands and scripts. A VS Code extension (a .vsix file, or one found on Open VSX below) brings its languages, colouring, themes and snippets. Cooper shows what an extension runs before adding it.");
    const bar = el("div", "ext-bar");
    bar.append(button("Add extension…", () => add(), true), button("Add VS Code extension…", () => addVsix()), button("Create with AI…", () => {
      window.app.aiChat?.focusInput?.("Make a Cooper extension that ");
    }), button("Open extensions folder", async () => {
      const system = window.fileOps?.system || invoke;
      try { await system("open_path", { path: await invoke("extensions_folder") }); } catch (e) { toast(errText(e), "err"); }
    }), button("Reload", () => load()));
    sec.append(bar, vsxSearchBox());
    state.section = sec;
    setTimeout(paint, 0);
    return sec;
  }

  async function officialManifest(id) {
    if (!officialCache.has(id)) officialCache.set(id, invoke("official_file", { path: "official/" + id + "/cooper-extension.json" }).then((t) => JSON.parse(t)).catch(() => null));
    return officialCache.get(id);
  }

  async function installOfficial(id) {
    const o = OFFICIAL.find((x) => x.id === id);
    if (!o) throw new Error("No official extension called " + id);
    const files = {};
    for (const f of o.files) {
      files[f] = await invoke("official_file", { path: "official/" + id + "/" + f });
    }
    state.off.delete(id);
    keep(OFF, [...state.off]);
    const out = await write(id, files);
    if (out.problems.length) toast(nameOf(out.ext) + " was added, but parts of it did not load: " + out.problems.join(" · ").slice(0, 240), "warn", 10000);
    else toast(nameOf(out.ext) + " is on · find it in the command palette", "info", 5000);
    return out.ext;
  }

  async function paintOfficial(sec, seq) {
    const C = window.app.aiConnect;
    const K = window.app.aiKit;
    const missing = OFFICIAL.filter((o) => !state.list.some((x) => x.id === o.id));
    sec.querySelectorAll(".ext-official-head").forEach((n) => n.remove());
    if (!missing.length) return;
    const manifests = await Promise.all(missing.map((o) => officialManifest(o.id)));
    if (seq !== paintSeq || !sec.isConnected) return;
    sec.append(el("div", "ext-official-head", "Official extensions · made by Cooper, off until you install them"));
    missing.forEach((o, i) => {
      const m = manifests[i] || {};
      const card = C.card({ id: "ext-official-" + o.id, title: m.displayName || o.id, tag: "Official" + (m.version ? " · v" + m.version : ""), blurb: m.description || "" });
      sec.append(card);
      const { btns, setStatus } = K.cardParts(card);
      setStatus("Not installed");
      const b = button("Install", async () => {
        b.disabled = true;
        try { await installOfficial(o.id); } catch (e) { toast(errText(e), "err", 8000); b.disabled = false; }
      }, true);
      btns.append(b);
    });
  }

  async function write(name, files) {
    const ext = await invoke("extension_write", { name, files });
    await load();
    return { ext, problems: (state.applied.get(ext.id)?.problems || []).slice() };
  }

  async function drop(id) {
    unapply(id);
    forgetSettings(id);
    await invoke("extension_remove", { id });
    await load();
  }

  window.app.extensions = {
    load, add, addVsix, searchVsx, installVsx, remove, download, section, write, drop, summary, programs, nameOf, setEnabled, installOfficial, notAdded,
    vsx: () => ({ query: VSX.query, category: VSX.category, total: VSX.total, items: VSX.items.slice(), busy: VSX.busy, error: VSX.error, job: VSX.job?.id || null }),
    official: () => OFFICIAL.map((o) => ({ id: o.id, installed: state.list.some((x) => x.id === o.id) })),
    list: () => state.list.slice(),
    enabled: (id) => !state.off.has(id),
    problems: (id) => (state.applied.get(id)?.problems || []).slice(),
    tasks: () => [...state.applied.values()].flatMap((d) => d.tasks || []),
    aiCommands: () => [...state.applied.values()].flatMap((d) => d.aiCommands || []),
    aiInstructions: () => [...state.applied].filter(([, d]) => d.aiInstructions?.trim()).map(([id, d]) => ({ name: id, text: d.aiInstructions })),
  };

  const start = () => {
    window.app.commands?.register?.({ id: "extensions.allOff", cat: "Extensions", title: "Turn off all extensions", run: async () => {
      for (const x of state.list) state.off.add(x.id);
      keep(OFF, [...state.off]);
      await load();
      toast("All extensions are off · turn them on again in Add-ons → Extensions", "info", 6000);
    } });
    setTimeout(() => load().catch((e) => console.warn("[Cooper] extensions:", e)), 0);
  };
  if (window.editor && window.monaco && window.app.lsp) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
