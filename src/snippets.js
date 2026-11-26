(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const fsx = () => window.app.fsx;
  const NAME = "snippets.json";
  const EXAMPLE = {
    "Log a value": {
      prefix: "log",
      body: ["console.log(\"$1\", $1);", "$0"],
      description: "Print a value with its name",
      scope: "javascript,typescript,javascriptreact,typescriptreact",
    },
    "Today's date": {
      prefix: "today",
      body: ["$CURRENT_YEAR-$CURRENT_MONTH-$CURRENT_DATE"],
      description: "The date, in any file",
    },
  };

  let file = "";
  let disposables = [];
  let list = [];

  async function where() {
    if (file) return file;
    let base = "";
    try { base = await TA().path.appDataDir(); } catch (_) {}
    if (!base) throw new Error("Cooper has no data folder");
    file = String(base).replace(/[\\/]+$/, "") + (String(base).includes("\\") ? "\\" : "/") + NAME;
    return file;
  }

  function parse(text) {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("the file must hold one { } object of snippets");
    const out = [];
    for (const [name, s] of Object.entries(data)) {
      if (!s || typeof s !== "object") continue;
      const prefixes = (Array.isArray(s.prefix) ? s.prefix : [s.prefix]).map((p) => String(p || "").trim()).filter(Boolean);
      if (!prefixes.length) continue;
      const body = Array.isArray(s.body) ? s.body.map(String).join("\n") : String(s.body ?? "");
      const scope = String(s.scope || "").split(",").map((x) => x.trim()).filter(Boolean);
      for (const prefix of prefixes) out.push({ name, prefix, body, description: String(s.description || ""), scope });
    }
    return out;
  }

  function apply(items) {
    disposables.forEach((d) => d.dispose());
    disposables = [];
    list = items;
    if (!window.monaco || !items.length) return;
    const all = items.some((s) => !s.scope.length);
    const ids = all ? monaco.languages.getLanguages().map((l) => l.id) : [...new Set(items.flatMap((s) => s.scope))];
    const provider = {
      provideCompletionItems(model, pos) {
        const lang = model.getLanguageId();
        const w = model.getWordUntilPosition(pos);
        const range = new monaco.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn);
        return {
          suggestions: list.filter((s) => !s.scope.length || s.scope.includes(lang)).map((s) => ({
            label: { label: s.prefix, description: "My snippet" },
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: s.body,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: s.name,
            documentation: s.description ? s.description : undefined,
            range,
            sortText: "0" + s.prefix,
          })),
        };
      },
    };
    for (const id of ids) disposables.push(monaco.languages.registerCompletionItemProvider(id, provider));
  }

  async function load(text, loud) {
    try {
      const path = await where();
      if (text == null) {
        if (!(await fsx().exists(path))) { apply([]); return []; }
        text = await fsx().readText(path);
      }
      const items = parse(text);
      apply(items);
      if (loud) toast(items.length + " snippet" + (items.length === 1 ? "" : "s") + " ready", "info", 2500);
      return items;
    } catch (e) {
      if (loud || text != null) toast("snippets.json has a mistake: " + (e?.message || e), "err", 8000);
      return null;
    }
  }

  async function edit() {
    const path = await where();
    if (!(await fsx().exists(path))) await fsx().writeText(path, JSON.stringify(EXAMPLE, null, 2) + "\n");
    await window.app.openFile(path);
    toast("Type a prefix in any file and pick the snippet · save this file to use your changes", "info", 6000);
  }

  function wire() {
    window.app.commands?.register?.({ id: "snippets.edit", cat: "Snippets", title: "Edit my snippets", run: edit });
    window.app.commands?.register?.({ id: "snippets.reload", cat: "Snippets", title: "Reload my snippets", run: () => load(null, true) });
    document.addEventListener("cooper:saved", (e) => {
      if (file && e.detail?.path === file) load(e.detail.text, true);
    });
    load(null, false);
  }

  window.app.snippets = { edit, load, path: where, list: () => list.slice(), parse };

  if (window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
