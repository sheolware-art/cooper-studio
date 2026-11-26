(function () {
  "use strict";

  window.app = window.app || {};

  const MARKUP = new Set(["html", "xml", "php", "handlebars", "razor", "vue", "svelte", "astro"]);
  const STYLES = new Set(["css", "scss", "less", "sass", "stylus"]);
  const JSX = new Set(["javascript", "typescript", "javascriptreact", "typescriptreact"]);
  const TAGS = new Set("a abbr address area article aside audio b bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q s samp script section select small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video".split(" "));
  const TRIGGERS = [">", "+", "*", ".", "#", ")", "]", "}", "^", "!", ":"];
  const FIELD = { "output.field": (i, p) => "${" + i + (p ? ":" + String(p).replace(/[$}\\]/g, "\\$&") : "") + "}" };

  let loading = null;

  function load() {
    if (window.emmet) return Promise.resolve(window.emmet);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "vendor/emmet/emmet.js";
      s.onload = () => (window.emmet ? resolve(window.emmet) : reject(new Error("Emmet did not load")));
      s.onerror = () => { loading = null; reject(new Error("Emmet could not be loaded")); };
      document.head.appendChild(s);
    });
    return loading;
  }

  function kindOf(model) {
    const lang = model.getLanguageId();
    if (STYLES.has(lang)) return { type: "stylesheet", syntax: lang === "stylus" ? "stylus" : lang };
    if (MARKUP.has(lang)) return { type: "markup", syntax: lang === "xml" ? "xml" : "html" };
    if (JSX.has(lang) && /\.(jsx|tsx)$/i.test(model.uri.path)) return { type: "markup", syntax: "jsx" };
    return null;
  }

  function insideTag(before) {
    const open = before.lastIndexOf("<");
    return open > before.lastIndexOf(">");
  }

  function insideBlock(text) {
    let depth = 0;
    for (const c of text) {
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
    }
    return depth > 0;
  }

  async function suggest(model, position) {
    if (window.app.config?.emmet === false) return null;
    const kind = kindOf(model);
    if (!kind) return null;
    const line = model.getLineContent(position.lineNumber);
    const before = line.slice(0, position.column - 1);
    if (!before.trim()) return null;
    const upTo = model.getValueInRange({ startLineNumber: Math.max(1, position.lineNumber - 200), startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column });
    if (kind.type === "markup" && insideTag(upTo)) return null;
    if (kind.type === "stylesheet" && kind.syntax !== "sass" && kind.syntax !== "stylus" && !insideBlock(upTo)) return null;
    const em = await load();
    const found = em.extract(line, position.column - 1, { type: kind.type, lookAhead: kind.type === "markup" });
    const abbr = found?.abbreviation;
    if (!abbr || abbr.length > 400) return null;
    if (kind.type === "stylesheet") {
      const head = before.slice(0, found.start);
      if (head.slice(Math.max(head.lastIndexOf(";"), head.lastIndexOf("{")) + 1).includes(":")) return null;
    }
    if (kind.syntax === "jsx" && !/[.#>*+\[\]{}()^!]/.test(abbr) && !TAGS.has(abbr)) return null;
    if (kind.type === "markup" && /^\d/.test(abbr)) return null;
    let out;
    try { out = em.default(abbr, { type: kind.type, syntax: kind.syntax, options: FIELD }); }
    catch (_) { return null; }
    if (!out || out === abbr) return null;
    const plain = out.replace(/\$\{\d+(?::([^}]*))?\}/g, "$1");
    const range = new monaco.Range(position.lineNumber, found.start + 1, position.lineNumber, found.end + 1);
    return {
      suggestions: [{
        label: { label: abbr, description: "Emmet" },
        kind: monaco.languages.CompletionItemKind.Snippet,
        detail: "Emmet abbreviation",
        documentation: { value: "```" + (kind.type === "stylesheet" ? "css" : "html") + "\n" + plain + "\n```" },
        insertText: out,
        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
        range,
        filterText: abbr,
        sortText: "!",
        preselect: true,
      }],
      incomplete: true,
    };
  }

  function wire() {
    const langs = [...MARKUP, ...STYLES, ...JSX];
    for (const lang of langs) {
      monaco.languages.registerCompletionItemProvider(lang, {
        triggerCharacters: TRIGGERS,
        provideCompletionItems: (model, position) => suggest(model, position).catch(() => null),
      });
    }
    window.app.commands?.register?.({
      id: "edit.emmetExpand", cat: "Edit", title: "Emmet: expand abbreviation",
      when: () => !!window.editor?.getModel?.() && !!kindOf(window.editor.getModel()),
      run: () => { window.editor.focus(); window.editor.trigger("emmet", "editor.action.triggerSuggest", {}); },
    });
  }

  window.app.emmet = { load, expand: async (abbr, opts = {}) => (await load()).default(abbr, opts) };

  if (window.monaco?.languages) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
