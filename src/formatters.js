(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);

  const PRETTIER = ["javascript", "typescript", "json", "css", "scss", "less", "html", "markdown", "yaml", "graphql", "handlebars", "vue", "svelte"];
  const FORMATTERS = {
    ruff: { languages: ["python"], args: (path) => ["format", "--stdin-filename", path, "-"] },
    prettier: { languages: PRETTIER, args: (path, tool) => ["--stdin-filepath", path, ...(/\.svelte$/i.test(path) && tool?.modules ? ["--plugin", window.app.fsx.joinPath(tool.modules, "prettier-plugin-svelte/plugin.js")] : [])] },
    stylua: { languages: ["lua"], args: (path) => ["--stdin-filepath", path, "-"] },
    shfmt: { languages: ["shell"], args: (path) => ["-filename", path] },
    "clang-format": { languages: ["c", "cpp"], args: (path) => ["--assume-filename=" + path] },
    rustfmt: { languages: ["rust"], args: async (path) => ["--edition", await rustEdition(path)] },
    gofmt: { languages: ["go"], args: () => [] },
    "google-java-format": { languages: ["java"], args: () => ["-"] },
    ktlint: { languages: ["kotlin"], args: () => ["--format", "--stdin", "--log-level=none"], ok: [0, 1] },
  };
  const SWITCH = { ruff: "lintRuff", shellcheck: "lintShellcheck", typos: "lintTypos", eslint: "lintEslint" };
  const on = (name) => (window.app.config || {})[SWITCH[name]] !== false;

  const LINTERS = {
    ruff: { languages: ["python"], args: (path) => ["check", "--output-format", "json", "--quiet", "--exit-zero", path], parse: parseRuff },
    shellcheck: { languages: ["shell"], args: (path) => ["-f", "json1", path], parse: parseShellcheck },
    typos: { languages: "*", args: (path) => ["--format", "json", path], parse: parseTypos },
    eslint: { languages: ["javascript", "typescript"], local: true, parse: parseEslint },
  };

  async function rustEdition(path) {
    let dir = window.app.fsx.dirName(path);
    for (let i = 0; i < 12 && dir; i++) {
      const toml = window.app.fsx.joinPath(dir, "Cargo.toml");
      try {
        const m = /^\s*edition\s*=\s*"(\d{4})"/m.exec(await window.app.fsx.readText(toml));
        if (m) return m[1];
      } catch (_) {}
      const up = window.app.fsx.dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return "2021";
  }

  async function localEslint(path) {
    let dir = window.app.fsx.dirName(path);
    for (let i = 0; i < 20 && dir; i++) {
      const js = window.app.fsx.joinPath(dir, "node_modules/eslint/bin/eslint.js");
      if (await window.app.fsx.exists(js).catch(() => false)) return { dir, js };
      const up = window.app.fsx.dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return null;
  }

  function parseEslint(out, path) {
    let list = [];
    try { list = JSON.parse(out || "[]"); } catch (_) { return []; }
    const items = [];
    for (const f of list) {
      for (const m of f.messages || []) {
        items.push({ path: f.filePath || path, marker: marker(m.severity === 2 ? 8 : 4, m.message + (m.ruleId ? " (" + m.ruleId + ")" : ""), m.line, m.column, m.endLine, m.endColumn, "eslint") });
      }
    }
    return items;
  }

  let tools = null;
  let toolsAt = 0;
  const registered = new Set();

  async function available() {
    if (tools && Date.now() - toolsAt < 60000) return tools;
    const names = [...new Set([...Object.keys(FORMATTERS), ...Object.keys(LINTERS).filter((n) => !LINTERS[n].local), "node"])];
    const [found, st] = await Promise.all([
      invoke("lsp_which", { names, check: [] }).catch(() => ({})),
      invoke("tools_status").catch(() => null),
    ]);
    tools = {};
    for (const n of names) {
      if (found?.[n]) tools[n] = { command: found[n], args: [] };
      else if (st?.launch?.[n]) tools[n] = { command: st.launch[n].command, args: st.launch[n].args || [], modules: st.launch[n].extra?.modules || "" };
    }
    toolsAt = Date.now();
    return tools;
  }

  function formatterFor(lang, have) {
    const all = Object.entries(FORMATTERS).sort(([, a], [, b]) => (b.extension ? 1 : 0) - (a.extension ? 1 : 0));
    return all.find(([name, f]) => have[name] && f.languages.includes(lang)) || null;
  }

  async function format(model) {
    if (window.app.trust && !window.app.trust.ok()) return null;
    const path = model.uri.fsPath;
    const have = await available();
    const hit = formatterFor(model.getLanguageId(), have);
    if (!hit) return null;
    if ((window.app.config || {}).formatPrefer === "lsp" && window.app.lsp?.canFormat?.(model)) return null;
    const [name, f] = hit;
    const tool = have[name];
    const text = model.getValue();
    let r;
    try {
      r = await invoke("proc_pipe", { program: tool.command, args: [...tool.args, ...(await f.args(path, tool))], input: text, cwd: window.app.explorer?.root?.() || "", timeout: 30 });
    } catch (e) {
      toast(name + " could not run: " + (e?.message || e), "err", 6000);
      return [];
    }
    if (!(f.ok || [0]).includes(r.code) || (r.code !== 0 && !r.stdout)) {
      const why = String(r.stderr || r.stdout || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "exit " + r.code;
      toast(name + ": " + why, "warn", 6000);
      return [];
    }
    if (!r.stdout || r.stdout === text) return [];
    return [{ range: model.getFullModelRange(), text: r.stdout }];
  }

  function register(lang) {
    if (registered.has(lang) || !window.monaco) return;
    registered.add(lang);
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      displayName: "Cooper add-ons",
      provideDocumentFormattingEdits: async (model) => (await format(model)) || (await window.app.lsp?.formatEdits?.(model)) || [],
    });
  }

  async function registerAll() {
    const have = await available();
    for (const [name, f] of Object.entries(FORMATTERS)) if (have[name]) f.languages.forEach(register);
  }

  function marker(sev, message, line, col, endLine, endCol, source) {
    const l = Math.max(1, Number(line) || 1);
    const c = Math.max(1, Number(col) || 1);
    const el = Math.max(l, Number(endLine) || l);
    const ec = el === l ? Math.max(c + 1, Number(endCol) || c + 1) : Math.max(1, Number(endCol) || 1);
    return { severity: sev, message, startLineNumber: l, startColumn: c, endLineNumber: el, endColumn: ec, source };
  }

  function parseRuff(out, path) {
    let list = [];
    try { list = JSON.parse(out || "[]"); } catch (_) { return []; }
    return list.map((d) => ({
      path: d.filename || path,
      marker: marker(d.code ? 4 : 8, (d.code ? d.code + " " : "") + d.message, d.location?.row, d.location?.column, d.end_location?.row, d.end_location?.column, "ruff"),
    }));
  }

  function parseShellcheck(out, path) {
    let data = null;
    try { data = JSON.parse(out || "{}"); } catch (_) { return []; }
    const SEV = { error: 8, warning: 4, info: 2, style: 1 };
    return (data.comments || []).map((c) => ({
      path: c.file && c.file !== "-" ? c.file : path,
      marker: marker(SEV[c.level] || 2, "SC" + c.code + " " + c.message, c.line, c.column, c.endLine, c.endColumn, "shellcheck"),
    }));
  }

  function parseTypos(out, path) {
    const items = [];
    for (const line of String(out || "").split("\n")) {
      let t;
      try { t = JSON.parse(line); } catch (_) { continue; }
      if (t?.type !== "typo") continue;
      const col = (t.byte_offset || 0) + 1;
      const fix = (t.corrections || []).length ? " should be " + t.corrections.map((c) => "\"" + c + "\"").join(" or ") : "";
      items.push({ path: t.path || path, marker: marker(2, "\"" + t.typo + "\"" + fix, t.line_num, col, t.line_num, col + String(t.typo).length, "typos") });
    }
    return items;
  }

  const timers = new Map();

  async function lint(model) {
    if (!model || model.isDisposed() || model.uri.scheme !== "file") return;
    const lang = model.getLanguageId();
    const path = model.uri.fsPath;
    const have = await available();
    for (const [name, l] of Object.entries(LINTERS)) {
      if (l.languages !== "*" && !l.languages.includes(lang)) continue;
      if (!on(name)) { window.app.diagnostics?.report?.(name, [], path); continue; }
      let r = null;
      if (l.local) {
        const local = await localEslint(path);
        if (!local || !have.node) continue;
        try {
          r = await invoke("proc_run", { program: have.node.command, args: [local.js, "--format", "json", path], cwd: local.dir, timeout: 60 });
        } catch (_) { continue; }
        if (r.code === 2) continue;
      } else {
        if (!have[name]) continue;
        const tool = have[name];
        try {
          r = await invoke("proc_run", { program: tool.command, args: [...tool.args, ...l.args(path)], cwd: window.app.fsx?.dirName?.(path) || "", timeout: 30 });
        } catch (_) { continue; }
      }
      const items = l.parse(r.stdout, path).map((it) => ({ ...it, path }));
      window.app.diagnostics?.report?.(name, items, path);
    }
  }

  function lintSoon(model, ms) {
    const key = model.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); lint(model); }, ms));
  }

  function wire() {
    registerAll();
    const can = window.app.canFormat;
    window.app.canFormat = function () {
      if (can?.()) return true;
      const lang = window.editor?.getModel?.()?.getLanguageId?.();
      return !!lang && !!tools && !!formatterFor(lang, tools);
    };
    const save = window.app.saveFile;
    if (typeof save === "function") {
      window.app.saveFile = async function () {
        const out = await save.apply(this, arguments);
        const model = window.editor?.getModel?.();
        if (model) lintSoon(model, 150);
        return out;
      };
      for (const k of Object.keys(save)) window.app.saveFile[k] = save[k];
    }
    monaco.editor.onDidCreateModel((m) => lintSoon(m, 400));
    for (const m of monaco.editor.getModels()) lintSoon(m, 400);
    document.addEventListener("cooper:setting", (e) => {
      const key = e.detail?.key || "";
      if (!Object.values(SWITCH).includes(key)) return;
      const name = Object.keys(SWITCH).find((n) => SWITCH[n] === key);
      if (!e.detail.value) window.app.diagnostics?.report?.(name, [], null);
      else for (const m of monaco.editor.getModels()) lintSoon(m, 50);
    });
    document.addEventListener("cooper:tools-changed", async () => {
      tools = null;
      await registerAll();
      for (const m of monaco.editor.getModels()) lintSoon(m, 50);
    });
  }

  function addExternal({ command, args = [], languages = [], extension, ok }) {
    FORMATTERS[command] = { languages, extension, ok, args: (path) => args.map((a) => String(a).split("${file}").join(path)) };
    tools = null;
    if (window.monaco) registerAll();
  }

  function removeExternal(extension) {
    for (const [name, f] of Object.entries(FORMATTERS)) if (f.extension === extension) delete FORMATTERS[name];
    tools = null;
  }

  window.app.formatters = { available: () => { tools = null; return available(); }, lint, format, addExternal, removeExternal };

  if (window.editor && window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
