(function () {
  "use strict";

  window.app = window.app || {};

  const BASE = "vendor/textmate/";
  const MAX_LINE = 20000;
  const MAP = [
    ["comment", "comment"],
    ["string.regexp", "regexp"],
    ["constant.character.escape", "string.escape"],
    ["string", "string"],
    ["constant.numeric", "number"],
    ["constant.language", "constant.language"],
    ["constant.character", "string.escape"],
    ["constant.other.color", "number"],
    ["constant", "constant"],
    ["keyword.operator.new", "keyword"],
    ["keyword.operator.expression", "keyword"],
    ["keyword.operator.logical.python", "keyword"],
    ["keyword.operator.word", "keyword"],
    ["keyword.operator", "operator"],
    ["keyword", "keyword"],
    ["storage.type.annotation", "annotation"],
    ["storage", "keyword"],
    ["meta.decorator", "annotation"],
    ["entity.name.function.decorator", "annotation"],
    ["entity.name.function.macro", "function"],
    ["entity.name.function", "function"],
    ["support.function", "function"],
    ["meta.function-call.generic", "function"],
    ["entity.name.tag", "tag"],
    ["entity.other.attribute-name", "attribute.name"],
    ["entity.other.inherited-class", "type"],
    ["entity.name.namespace", "namespace"],
    ["entity.name.module", "namespace"],
    ["entity.name.package", "namespace"],
    ["entity.name.label", "annotation"],
    ["entity.name", "type"],
    ["support.type.property-name", "variable.property"],
    ["support.type", "type"],
    ["support.class", "type"],
    ["support.constant", "constant"],
    ["support.variable", "variable.predefined"],
    ["variable.parameter", "variable.parameter"],
    ["variable.language", "variable.predefined"],
    ["variable.other.property", "variable.property"],
    ["variable.other.object.property", "variable.property"],
    ["variable.other.member", "variable.property"],
    ["variable.other.constant", "constant"],
    ["variable.other.enummember", "constant"],
    ["variable", "variable"],
    ["punctuation.definition.decorator", "annotation"],
    ["punctuation.definition.tag", "delimiter"],
    ["punctuation.definition.comment", "comment"],
    ["punctuation.definition.string", "string"],
    ["punctuation", "delimiter"],
    ["markup.heading", "keyword"],
    ["markup.bold", "strong"],
    ["markup.italic", "emphasis"],
    ["markup.underline.link", "string"],
    ["markup.inline.raw", "string"],
    ["markup.raw", "string"],
    ["invalid", "invalid"],
  ];

  const cache = new Map();
  function tokenOf(scopes) {
    const key = scopes.join(" ");
    let hit = cache.get(key);
    if (hit !== undefined) return hit;
    hit = "";
    for (let i = scopes.length - 1; i >= 0 && !hit; i--) {
      const s = scopes[i];
      for (const [prefix, token] of MAP) {
        if (s === prefix || s.startsWith(prefix + ".")) { hit = token; break; }
      }
    }
    if (cache.size > 20000) cache.clear();
    cache.set(key, hit);
    return hit;
  }

  const scripts = new Map();
  function script(src) {
    if (scripts.has(src)) return scripts.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = BASE + src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Cooper could not load " + src));
      document.head.append(s);
    });
    scripts.set(src, p);
    p.catch(() => scripts.delete(src));
    return p;
  }

  const info = () => window.COOPER_TM || { scopes: {}, langs: {}, inject: {} };
  const own = new Map();
  const ownLangs = new Map();
  const ownInject = new Map();
  const scopeOf = (id) => ownLangs.get(id) || info().langs[id];

  let engine = null;
  function start() {
    if (engine) return engine;
    engine = (async () => {
      await script("vscode-oniguruma.js");
      await script("onig-wasm.js");
      await script("vscode-textmate.js");
      const raw = atob(window.COOPER_ONIG_WASM || "");
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      delete window.COOPER_ONIG_WASM;
      await window.onig.loadWASM({ data: bytes.buffer });
      const tm = window.vscodetextmate;
      return new tm.Registry({
        onigLib: Promise.resolve({ createOnigScanner: (p) => new window.onig.OnigScanner(p), createOnigString: (s) => new window.onig.OnigString(s) }),
        loadGrammar: async (scope) => {
          if (own.has(scope)) return tm.parseRawGrammar(JSON.stringify(own.get(scope)), scope + ".json");
          const file = info().scopes[scope];
          if (!file) return null;
          try { await script("grammars/" + file + ".js"); } catch (_) { return null; }
          const data = window.COOPER_TM_DATA?.[scope];
          return data ? tm.parseRawGrammar(JSON.stringify(data), file + ".json") : null;
        },
        getInjections: (scope) => [...(info().inject[scope] || []), ...(ownInject.get(scope) || [])],
      });
    })();
    engine.catch(() => { engine = null; });
    return engine;
  }

  class State {
    constructor(stack) { this.stack = stack; }
    clone() { return new State(this.stack); }
    equals(other) { return other instanceof State && (other.stack === this.stack || !!other.stack?.equals?.(this.stack)); }
  }

  const MARKUP = new Set(["svelte", "vue", "astro", "typst"]);
  const TYPE_NAME = /\b[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*\b/g;

  function provider(id, grammar, initial) {
    const guess = !MARKUP.has(id);
    return {
      getInitialState: () => new State(initial),
      tokenize(line, state) {
        if (line.length > MAX_LINE) return { tokens: [{ startIndex: 0, scopes: "" }], endState: state };
        const r = grammar.tokenizeLine(line, state.stack, 500);
        const tokens = [];
        let last = null;
        const push = (startIndex, scopes) => {
          if (scopes === last) return;
          tokens.push({ startIndex, scopes });
          last = scopes;
        };
        for (const t of r.tokens) {
          const scopes = tokenOf(t.scopes);
          if (scopes || !guess) { push(t.startIndex, scopes); continue; }
          const text = line.slice(t.startIndex, t.endIndex);
          let at = 0;
          TYPE_NAME.lastIndex = 0;
          for (let m; (m = TYPE_NAME.exec(text)); ) {
            if (m.index > at) push(t.startIndex + at, "");
            push(t.startIndex + m.index, "type");
            at = m.index + m[0].length;
          }
          if (at < text.length) push(t.startIndex + at, "");
        }
        return { tokens, endState: new State(r.ruleStack) };
      },
    };
  }

  const done = new Map();
  const grammars = new Map();
  function attach(id) {
    const scope = scopeOf(id);
    if (!scope || !window.monaco) return Promise.resolve(false);
    if (done.has(id)) return done.get(id);
    const p = (async () => {
      const registry = await start();
      // addGrammar puts in this extension's own grammar; loadGrammar then fetches the grammars it
      // includes by scope name (its embedded grammars, or built-in ones such as source.js).
      if (own.has(scope)) await registry.addGrammar(window.vscodetextmate.parseRawGrammar(JSON.stringify(own.get(scope)), scope + ".json"));
      const grammar = await registry.loadGrammar(scope);
      if (!grammar) return false;
      grammars.set(id, grammar);
      monaco.languages.setTokensProvider(id, provider(id, grammar, window.vscodetextmate.INITIAL));
      return true;
    })().catch((e) => {
      done.delete(id);
      console.warn("TextMate colors for " + id + " failed:", e);
      return false;
    });
    done.set(id, p);
    return p;
  }

  function scopesAt(model, lineNumber) {
    const grammar = grammars.get(model.getLanguageId());
    if (!grammar) return null;
    let stack = window.vscodetextmate.INITIAL;
    let out = null;
    for (let n = 1; n <= lineNumber; n++) {
      const r = grammar.tokenizeLine(model.getLineContent(n), stack, 500);
      stack = r.ruleStack;
      if (n === lineNumber) out = r.tokens.map((t) => ({ start: t.startIndex, end: t.endIndex, scopes: t.scopes, token: tokenOf(t.scopes) }));
    }
    return out;
  }

  const checkGrammar = (raw) => {
    if (!raw || typeof raw !== "object" || typeof raw.scopeName !== "string" || !(Array.isArray(raw.patterns) || raw.repository)) throw new Error("not a TextMate grammar (it needs scopeName and patterns)");
  };

  // A grammar with no language of its own: other grammars include it by its scope name,
  // or it injects itself into the scopes in injectTo (such as code blocks in Markdown).
  function addGrammar(raw, injectTo = []) {
    checkGrammar(raw);
    own.set(raw.scopeName, raw);
    for (const target of injectTo) {
      if (!ownInject.has(target)) ownInject.set(target, new Set());
      ownInject.get(target).add(raw.scopeName);
    }
    return raw.scopeName;
  }

  function use(id, raw) {
    checkGrammar(raw);
    own.set(raw.scopeName, raw);
    ownLangs.set(id, raw.scopeName);
    done.delete(id);
    return attach(id);
  }

  function wire() {
    const seen = (id) => { if (scopeOf(id)) attach(id); };
    monaco.editor.getModels().forEach((m) => seen(m.getLanguageId()));
    monaco.editor.onDidCreateModel((m) => seen(m.getLanguageId()));
    monaco.editor.onDidChangeModelLanguage((e) => seen(e.model.getLanguageId()));
  }

  window.app.textmate = {
    languages: () => [...new Set([...Object.keys(info().langs), ...ownLangs.keys()])],
    attach,
    use,
    addGrammar,
    ready: (id) => attach(id),
    scopesAt,
    tokenOf,
  };

  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
