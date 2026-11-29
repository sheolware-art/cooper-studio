(function () {
  "use strict";

  const LANGS = ["html", "xml", "php", "handlebars", "razor", "vue", "svelte", "astro"];
  const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
  const RAW = new Set(["script", "style", "textarea", "title"]);
  const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const MAX = 512 * 1024;

  function tags(text, html) {
    const out = [];
    TAG.lastIndex = 0;
    let m;
    while ((m = TAG.exec(text))) {
      if (!m[2]) continue;
      const close = m[1] === "/";
      const start = m.index + 1 + m[1].length;
      const name = m[2];
      const key = html ? name.toLowerCase() : name;
      const single = !close && (/\/\s*$/.test(m[3]) || (html && VOID.has(key)));
      out.push({ close, key, start, end: start + name.length, single });
      if (html && !close && !single && RAW.has(key)) {
        const shut = text.toLowerCase().indexOf("</" + key, TAG.lastIndex);
        if (shut < 0) break;
        TAG.lastIndex = shut;
      }
    }
    return out;
  }

  function partner(list, i) {
    const me = list[i];
    let depth = 0;
    if (!me.close) {
      for (let k = i + 1; k < list.length; k++) {
        const t = list[k];
        if (t.key !== me.key || t.single) continue;
        if (!t.close) depth++;
        else if (depth === 0) return t;
        else depth--;
      }
    } else {
      for (let k = i - 1; k >= 0; k--) {
        const t = list[k];
        if (t.key !== me.key || t.single) continue;
        if (t.close) depth++;
        else if (depth === 0) return t;
        else depth--;
      }
    }
    return null;
  }

  function ranges(model, position) {
    const text = model.getValue();
    if (text.length > MAX) return null;
    const at = model.getOffsetAt(position);
    const html = model.getLanguageId() !== "xml";
    const list = tags(text, html);
    const i = list.findIndex((t) => at >= t.start && at <= t.end);
    if (i < 0 || list[i].single) return null;
    const other = partner(list, i);
    if (!other) return null;
    const range = (t) => {
      const a = model.getPositionAt(t.start);
      const b = model.getPositionAt(t.end);
      return { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column };
    };
    return { ranges: [range(list[i]), range(other)], wordPattern: /[A-Za-z][\w:.-]*/ };
  }

  function wire() {
    if (!window.monaco?.languages?.registerLinkedEditingRangeProvider) return;
    for (const lang of LANGS) {
      monaco.languages.registerLinkedEditingRangeProvider(lang, { provideLinkedEditingRanges: (model, position) => ranges(model, position) });
    }
  }

  window.app = window.app || {};
  window.app.tagPair = { ranges };

  if (window.monaco?.languages) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
