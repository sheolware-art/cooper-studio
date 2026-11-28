(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const cfg = () => window.app.config || {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const SYSTEM = "You are a code completion engine inside the Cooper Studio editor. You receive the code before and after the cursor. Reply with only the text to insert at the cursor: no explanation, no Markdown fences, no repetition of the code that is already there. Prefer completing the current line or the current small block. If nothing useful fits, reply with an empty message.";
  const EDIT_SYSTEM = [
    "You predict the user's next edits in the Cooper Studio code editor.",
    "You get the file with line numbers (\"12| code\"), or the parts of it that matter, with <|cursor|> marking the cursor, and the user's recent edits.",
    "Suggest the edits the user is most likely to make next: finishing what they are typing, and every other place in the file that their recent change requires, wherever it is (other uses of a renamed name, calls of a changed function, a matching closing line, an import).",
    "Reply only with edit blocks, at most 6, from the top of the file down:",
    "<edit line=\"N\">\n<old>\nthe current lines, copied exactly without line numbers, starting at line N\n</old>\n<new>\nthe lines that replace them\n</new>\n</edit>",
    "<old> holds whole lines, at least one. To add lines, put the line before them in both <old> and <new>. Keep the indentation of the file.",
    "If the code near the cursor uses a name that this file neither defines nor imports, and <defined_elsewhere> shows where it is defined, add the import as one of the edits, written like the file's other imports (with a path relative to this file).",
    "Never undo or reverse the user's recent edits: they are what the user wants, and your edits follow from them.",
    "Do not change anything the user has shown no need for. If no edit is likely, reply with <none/>.",
  ].join("\n");
  const PREFIX = 3500;
  const SUFFIX = 1500;
  const DELAY = 650;
  const FULL_LINES = 1200;
  const FULL_CHARS = 60000;
  const WINDOW = 100;
  const MAX_RELATED = 60;
  const MAX_RECENT = 8;
  const MAX_EDITS = 6;
  const GHOST_CMD = "cooper.aiTab.afterGhost";
  const WORD = /[A-Za-z_$][\w$]*/g;

  const cache = new Map();
  let warned = 0;
  let inflight = null;
  let stats = { requests: 0, shown: 0, edits: 0, accepted: 0, jumps: 0 };

  const enabled = () => !!cfg().aiInlineSuggest;
  const mode = () => (cfg().aiSuggestMode === "insert" ? "insert" : "edits");
  const relOf = (model) => {
    const path = window.app.explorer?.active?.() || model?.uri?.fsPath || "untitled";
    return window.app.aiTools?.rel?.(path) || path;
  };
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const FAST = /flash|haiku|mini|lite|nano|fast|instant|small|turbo/i;
  const NOT_TEXT = /embed|whisper|tts|audio|image|vision|moderation|rerank|realtime|transcribe/i;
  const fastModels = new Map();

  function fastModel(provider, current) {
    if (FAST.test(current || "")) return Promise.resolve(null);
    if (!fastModels.has(provider)) {
      fastModels.set(provider, Promise.resolve(AI().models?.(provider)).then((list) => {
        const ids = (list || []).map((m) => m.id).filter((m) => m && m !== current && FAST.test(m) && !NOT_TEXT.test(m));
        return ids.find((m) => /flash/i.test(m)) || ids.find((m) => /haiku|mini/i.test(m)) || ids[0] || null;
      }).catch(() => { fastModels.delete(provider); return null; }));
    }
    return fastModels.get(provider);
  }

  async function override(kind) {
    const s = AI().settings();
    const maxTokens = kind === "edits" ? 1024 : 400;
    if (s.provider === "claude") return { model: "claude-haiku-5-5", effort: "low", maxTokens };
    if (s.provider === "ollama") return cfg().aiLocalTab ? { maxTokens, ollamaModel: cfg().aiLocalTab } : { maxTokens };
    if (s.provider === "lmstudio") return { maxTokens };
    const fast = await fastModel(s.provider, s.model);
    return fast ? { model: fast, thinking: "fast", maxTokens } : { thinking: "fast", maxTokens };
  }

  function clean(text, prefix) {
    let t = String(text || "");
    const fence = t.match(/^\s*```[\w+#.-]*\s*\n([\s\S]*?)\n?```\s*$/);
    if (fence) t = fence[1];
    t = t.replace(/\s+$/, "");
    const lastLine = prefix.split("\n").pop();
    if (lastLine && t.startsWith(lastLine)) t = t.slice(lastLine.length);
    else if (!lastLine.trim() && lastLine && /^[ \t]+/.test(t) && !t.includes("\n")) t = t.replace(/^[ \t]+/, "");
    const lines = t.split("\n");
    if (lines.length > 14) t = lines.slice(0, 14).join("\n");
    return t;
  }

  function prompt(model, position) {
    const offset = model.getOffsetAt(position);
    const full = model.getValue();
    const prefix = full.slice(Math.max(0, offset - PREFIX), offset);
    const suffix = full.slice(offset, offset + SUFFIX);
    return {
      prefix,
      text: "File: " + relOf(model) + " (" + model.getLanguageId() + ")\n\n<code_before_cursor>\n" + prefix + "</code_before_cursor><code_after_cursor>" + suffix + "\n</code_after_cursor>\n\nWrite the text that belongs at the cursor.",
    };
  }

  const recent = [];
  const snaps = new WeakMap();
  let applying = 0;

  function snapshot(model) {
    if (!model || model.isDisposed?.()) return null;
    let s = snaps.get(model);
    if (!s) { s = { lines: model.getLinesContent(), timer: 0, skip: false, dirty: false }; snaps.set(model, s); }
    return s;
  }

  function settle(model) {
    const s = snaps.get(model);
    if (!s || model.isDisposed()) return;
    clearTimeout(s.timer);
    s.timer = 0;
    if (!s.dirty) return;
    const now = model.getLinesContent();
    const diff = window.app.gitGutter?.diff;
    if (!s.skip && diff && now.length < 20000 && s.lines.length < 20000) {
      const path = relOf(model);
      for (const h of diff(s.lines, now).slice(0, 4)) {
        const entry = { path, line: h.b + 1, old: s.lines.slice(h.a, h.a + Math.min(h.al, 8)), now: now.slice(h.b, h.b + Math.min(h.bl, 8)), lines: Math.max(h.bl, 1) };
        const last = recent[recent.length - 1];
        if (last && last.path === path && entry.line <= last.line + last.lines && entry.line + entry.lines >= last.line) {
          last.now = entry.now;
          last.line = Math.min(last.line, entry.line);
          last.lines = Math.max(entry.lines, last.lines);
        } else {
          recent.push(entry);
        }
      }
      while (recent.length > MAX_RECENT) recent.shift();
    }
    s.lines = now;
    s.skip = false;
    s.dirty = false;
  }

  function onContent(model, e) {
    const s = snapshot(model);
    if (!s) return;
    const whole = e.isFlush || e.changes.some((c) => c.rangeOffset === 0 && c.text.length === model.getValueLength() && model.getValueLength() > 0);
    if (whole) s.skip = true;
    s.dirty = true;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => settle(model), 900);
  }

  function recentBlock() {
    const list = recent.filter((r) => r.old.join("\n") !== r.now.join("\n"));
    if (!list.length) return "";
    const parts = list.map((r) => r.path + ", line " + r.line + ":\n" + r.old.map((l) => "- " + l).join("\n") + (r.old.length && r.now.length ? "\n" : "") + r.now.map((l) => "+ " + l).join("\n"));
    let text = parts.join("\n\n");
    if (text.length > 3000) text = text.slice(-3000);
    return "<recent_edits oldest_first=\"true\">\n" + text + "\n</recent_edits>\n\n";
  }

  function changedWords() {
    const words = new Set();
    for (const r of [...recent].reverse()) {
      const o = new Set(r.old.join(" ").match(WORD) || []);
      const n = new Set(r.now.join(" ").match(WORD) || []);
      for (const w of o) if (!n.has(w)) words.add(w);
      for (const w of n) if (!o.has(w)) words.add(w);
      if (words.size >= 8) break;
    }
    return [...words].filter((w) => w.length >= 3).slice(0, 8);
  }

  const KEYWORDS = new Set("if else for while do return function class const let var new this super import export from default async await try catch finally throw typeof instanceof in of switch case break continue true false null undefined void delete yield static public private protected extends implements interface type enum def self None True False and or not lambda pass with as elif fn pub mut impl struct trait use mod match loop where func package go defer chan map range string int bool float".split(" "));
  const DEF = (name) => new RegExp("(^|[^\\w$])(function\\*?|class|const|let|var|def|fn|func|interface|type|enum|struct|trait)\\s+" + name + "(?![\\w$])|import[^;\\n]*(^|[^\\w$])" + name + "(?![\\w$])|(^|[^\\w$.])" + name + "\\s*(=|:)(?!=)", "m");

  function unknownNames(model, position) {
    const text = model.getValue();
    const from = Math.max(1, position.lineNumber - 3);
    const to = Math.min(model.getLineCount(), position.lineNumber + 3);
    const near = model.getValueInRange(new monaco.Range(from, 1, to, model.getLineMaxColumn(to)));
    const out = [];
    for (const w of new Set(near.match(/[A-Za-z_$][\w$]{2,}/g) || [])) {
      if (KEYWORDS.has(w) || out.length >= 5) continue;
      const esc = w.replace(/\$/g, "\\$");
      const called = new RegExp("(^|[^\\w$.])" + esc + "\\s*\\(").test(near);
      if (!called && !/^[A-Z]/.test(w)) continue;
      try { if (DEF(esc).test(text)) continue; } catch (_) { continue; }
      out.push(w);
    }
    return out;
  }

  async function definedElsewhere(model, position) {
    const root = window.app.explorer?.root?.();
    if (!root) return "";
    const names = unknownNames(model, position);
    if (!names.length) return "";
    const alt = names.map((n) => n.replace(/\$/g, "\\$")).join("|");
    const pattern = "(export\\s+(default\\s+)?(async\\s+)?(function\\*?|class|const|let|var|interface|type|enum)\\s+(" + alt + ")\\b|^\\s*(def|class)\\s+(" + alt + ")\\b|pub\\s+(fn|struct|enum|trait)\\s+(" + alt + ")\\b|^func\\s+(" + alt + ")\\b|module\\.exports\\.(" + alt + ")\\b)";
    let r;
    try { r = await window.__TAURI__.core.invoke("proc_run", { program: "rg", args: ["--line-number", "--no-heading", "--color", "never", "--max-count", "2", "-e", pattern, "--", root], cwd: root, timeout: 5 }); } catch (_) { return ""; }
    const self = model.uri.fsPath;
    const lines = String(r.stdout || "").split("\n").filter(Boolean)
      .map((l) => /^(.*?):(\d+):(.*)$/.exec(l)).filter((m) => m && m[1] !== self && !window.app.aiTools?.isProtected?.(m[1]))
      .slice(0, 8).map((m) => (window.app.aiTools?.rel?.(m[1]) || m[1]) + ":" + m[2] + ": " + m[3].trim().slice(0, 160));
    return lines.length ? "<defined_elsewhere>\n" + lines.join("\n") + "\n</defined_elsewhere>\n\n" : "";
  }

  function openFilesBlock(model) {
    const paths = (window.app.explorer?.openPaths?.() || []).filter((p) => p !== model.uri.fsPath).slice(-4);
    const parts = [];
    for (const p of paths) {
      const text = window.app.explorer?.textOf?.(p);
      if (text == null || window.app.aiTools?.isProtected?.(p)) continue;
      const sigs = text.split("\n").filter((l) => /^\s*(export\s|def\s|class\s|function\s|async\s+function\s|pub\s|func\s|interface\s|type\s|struct\s|module\.exports)/.test(l)).slice(0, 25).map((l) => l.trim().replace(/\s*\{\s*$/, "").slice(0, 140));
      if (sigs.length) parts.push((window.app.aiTools?.rel?.(p) || p) + ":\n" + sigs.map((l) => "  " + l).join("\n"));
    }
    let text = parts.join("\n");
    if (text.length > 4000) text = text.slice(0, 4000) + "\n…";
    return text ? "<open_files>\n" + text + "\n</open_files>\n\n" : "";
  }

  function editPrompt(model, position, extra = "") {
    const lines = model.getLinesContent();
    const total = lines.length;
    const cur = position.lineNumber;
    const show = (from, to) => {
      const out = [];
      for (let n = from; n <= to; n++) {
        let l = lines[n - 1];
        if (n === cur) l = l.slice(0, position.column - 1) + "<|cursor|>" + l.slice(position.column - 1);
        out.push(n + "| " + l);
      }
      return out.join("\n");
    };
    const head = "File: " + relOf(model) + " (" + model.getLanguageId() + "), " + total + " lines. The cursor is at line " + cur + ", column " + position.column + ".\n\n";
    let body;
    if (total <= FULL_LINES && model.getValueLength() <= FULL_CHARS) {
      body = "<file>\n" + show(1, total) + "\n</file>";
    } else {
      const a = Math.max(1, cur - WINDOW);
      const b = Math.min(total, cur + WINDOW);
      const ranges = [[a, b]];
      const words = changedWords();
      if (words.length) {
        const re = new RegExp("(^|[^\\w$])(" + words.map(escRe).join("|") + ")(?![\\w$])");
        let hits = 0;
        for (let n = 1; n <= total && hits < MAX_RELATED; n++) {
          if (n >= a && n <= b) continue;
          if (re.test(lines[n - 1])) { ranges.push([Math.max(1, n - 2), Math.min(total, n + 2)]); hits++; }
        }
      }
      ranges.sort((x, y) => x[0] - y[0]);
      const merged = [];
      for (const r of ranges) {
        const last = merged[merged.length - 1];
        if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]); else merged.push([...r]);
      }
      body = "<file partial=\"true\">\n" + merged.map(([x, y]) => show(x, y)).join("\n…\n") + "\n</file>\nOnly these parts of the file are shown; lines between them are left out.";
    }
    const offset = model.getOffsetAt(position);
    return {
      prefix: model.getValue().slice(Math.max(0, offset - PREFIX), offset),
      text: head + recentBlock() + openFilesBlock(model) + extra + body + "\n\nSuggest the user's next edits.",
    };
  }

  function block(s) {
    let x = String(s).replace(/<\|cursor\|>/g, "");
    if (x.startsWith("\n")) x = x.slice(1);
    if (x.endsWith("\n")) x = x.slice(0, -1);
    return x === "" ? [] : x.split("\n");
  }

  function parseEdits(reply) {
    const t = String(reply || "").replace(/\r\n?/g, "\n");
    const out = [];
    const re = /<edit\b([^>]*)>([\s\S]*?)<\/edit>/gi;
    let m;
    while ((m = re.exec(t)) && out.length < MAX_EDITS) {
      const line = Number((/line\s*=\s*["']?(\d+)/i.exec(m[1]) || [])[1]) || 0;
      const o = /<old>([\s\S]*?)<\/old>/i.exec(m[2]);
      const n = /<new>([\s\S]*?)<\/new>/i.exec(m[2]);
      if (!o || !n) continue;
      let old = block(o[1]);
      let neu = block(n[1]);
      const num = /^\s*\d+\| ?/;
      if (old.length && old.every((l) => num.test(l))) { old = old.map((l) => l.replace(num, "")); neu = neu.map((l) => l.replace(num, "")); }
      if (old.length) out.push({ line, old, neu });
    }
    if (out.length || /<edit\b|<none\s*\/?>/i.test(t)) return out;
    return null;
  }

  function change(a, b) {
    if (a === b) return null;
    const max = Math.min(a.length, b.length);
    let p = 0;
    while (p < max && a[p] === b[p]) p++;
    let s = 0;
    while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    return { start: p, end: a.length - s, text: b.slice(p, b.length - s) };
  }

  function locate(lines, e, cursorLine) {
    const n = e.old.length;
    const found = [];
    for (const loose of [false, true]) {
      for (let i = 0; i + n <= lines.length; i++) {
        let ok = true;
        for (let k = 0; k < n && ok; k++) ok = loose ? lines[i + k].trim() === e.old[k].trim() : lines[i + k] === e.old[k];
        if (ok) found.push(i);
      }
      if (found.length) break;
    }
    if (!found.length) return null;
    const want = (e.line || cursorLine) - 1;
    const i = found.sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
    const lead = i + n < lines.length ? "" : i > 0 ? "\n" : "";
    const tail = i + n < lines.length ? "\n" : "";
    const oldText = lead + lines.slice(i, i + n).join("\n") + tail;
    const newText = e.neu.length ? lead + e.neu.join("\n") + tail : "";
    const c = change(oldText, newText);
    if (!c) return null;
    if (oldText.slice(c.start, c.end).split("\n").length > 40) return null;
    const startLine = lead ? i : i + 1;
    const startCol = lead ? lines[i - 1].length + 1 : 1;
    const at = (off) => {
      const pre = oldText.slice(0, off).split("\n");
      return pre.length === 1 ? { lineNumber: startLine, column: startCol + pre[0].length } : { lineNumber: startLine + pre.length - 1, column: pre[pre.length - 1].length + 1 };
    };
    const s = at(c.start);
    const t = at(c.end);
    return { range: [s.lineNumber, s.column, t.lineNumber, t.column], text: c.text };
  }

  const cmp = (l1, c1, l2, c2) => l1 - l2 || c1 - c2;
  const overlaps = (x, y) => cmp(x[0], x[1], y[2], y[3]) < 0 && cmp(y[0], y[1], x[2], x[3]) < 0;

  function looksLikeFile(reply, lines) {
    const mine = new Set(lines.map((l) => l.trim()).filter((l) => l.length > 3));
    let hits = 0;
    for (const l of String(reply).split("\n")) if (mine.has(l.trim())) hits++;
    return hits >= 2;
  }

  function undoes(model, lines, r) {
    const path = relOf(model);
    const mine = recent.filter((x) => x.path === path && x.old.join("\n") !== x.now.join("\n"));
    if (!mine.length) return false;
    const [a, b, c, d] = r.range;
    if (a < 1 || c > lines.length) return false;
    const after = (lines[a - 1].slice(0, b - 1) + r.text + lines[c - 1].slice(d - 1)).split("\n");
    const next = [...lines.slice(0, a - 1), ...after, ...lines.slice(c)].join("\n");
    return mine.some((x) => {
      const at = x.line - 1;
      if (lines.slice(at, at + x.now.length).join("\n") !== x.now.join("\n")) return false;
      return next === [...lines.slice(0, at), ...x.old, ...lines.slice(at + x.now.length)].join("\n");
    });
  }

  function interpret(model, position, reply, p) {
    const lines = model.getLinesContent();
    const parsed = parseEdits(reply);
    if (parsed === null) {
      if (looksLikeFile(reply, lines)) return null;
      const ins = clean(String(reply || "").replace(/<\|cursor\|>/g, ""), p.prefix);
      return ins ? { insert: true, primary: { range: [position.lineNumber, position.column, position.lineNumber, position.column], text: ins }, rest: [] } : null;
    }
    const found = [];
    for (const e of parsed) {
      const r = locate(lines, e, position.lineNumber);
      if (r && !undoes(model, lines, r) && !found.some((x) => overlaps(x.range, r.range))) found.push(r);
    }
    if (!found.length) return null;
    found.sort((a, b) => a.range[0] - b.range[0] || a.range[1] - b.range[1]);
    const dist = (r) => {
      const line = position.lineNumber;
      if (line >= r.range[0] && line <= r.range[2]) return 0;
      return line < r.range[0] ? r.range[0] - line : line - r.range[2] + 0.5;
    };
    let first = 0;
    found.forEach((r, k) => { if (dist(r) < dist(found[first])) first = k; });
    const ordered = [...found.slice(first), ...found.slice(0, first)];
    const head = ordered[0];
    const [a, b, c, d] = head.range;
    const insert = a === c && b === d && a === position.lineNumber && b === position.column;
    return { insert, primary: head, rest: ordered.slice(1) };
  }

  let queue = null;
  let stash = null;
  let stashTimer = 0;

  function dropQueue(q) {
    if (!q) return;
    try { if (!q.model.isDisposed()) q.model.deltaDecorations(q.items.map((x) => x.id), []); } catch (_) {}
    q.items = [];
  }

  function setQueue(ed, model, items) {
    dropQueue(queue);
    dropQueue(stash);
    stash = null;
    queue = null;
    if (!items.length) return;
    const ids = model.deltaDecorations([], items.map((x) => ({ range: new monaco.Range(...x.range), options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } })));
    queue = { ed, model, items: items.map((x, i) => ({ id: ids[i], old: model.getValueInRange(new monaco.Range(...x.range)), text: x.text })) };
  }

  function showNext(ed) {
    const q = queue;
    if (!q || q.ed !== ed || q.model !== ed.getModel() || q.model.isDisposed()) { dropQueue(q); queue = null; return false; }
    while (q.items.length) {
      const it = q.items.shift();
      const range = q.model.getDecorationRange(it.id);
      q.model.deltaDecorations([it.id], []);
      if (!range || q.model.getValueInRange(range) !== it.old) continue;
      if (!q.items.length) queue = null;
      showEdit(ed, q.model, { range, text: it.text });
      return true;
    }
    queue = null;
    return false;
  }

  function stashQueue() {
    if (!queue) return;
    dropQueue(stash);
    stash = queue;
    queue = null;
    clearTimeout(stashTimer);
    stashTimer = setTimeout(() => { dropQueue(stash); stash = null; }, 500);
  }

  function afterGhost() {
    stats.accepted++;
    if (!stash) return;
    clearTimeout(stashTimer);
    queue = stash;
    stash = null;
    const ed = queue.ed;
    if (!showNext(ed)) chain(ed);
  }

  let sug = null;
  let moving = 0;
  const keys = new WeakMap();

  function widget(ed, id, node, lineNumber, column) {
    const w = {
      getId: () => id,
      getDomNode: () => node,
      getPosition: () => ({ position: { lineNumber, column }, preference: [monaco.editor.ContentWidgetPositionPreference.EXACT] }),
    };
    ed.addContentWidget(w);
    return w;
  }

  function clearSug() {
    const s = sug;
    if (!s) return;
    sug = null;
    try { s.decos.clear(); } catch (_) {}
    for (const w of s.widgets) { try { s.ed.removeContentWidget(w); } catch (_) {} }
    keys.get(s.ed)?.set(false);
  }

  function dismissAll() {
    clearSug();
    dropQueue(queue);
    queue = null;
  }

  function paint(s) {
    for (const w of s.widgets) { try { s.ed.removeContentWidget(w); } catch (_) {} }
    s.widgets = [];
    const { ed, model, range } = s;
    const first = range.startLineNumber;
    const last = range.endLineNumber;
    const head = model.getValueInRange(new monaco.Range(first, 1, first, range.startColumn));
    const tail = model.getValueInRange(new monaco.Range(last, range.endColumn, last, model.getLineMaxColumn(last)));
    const decos = [{ range: new monaco.Range(first, 1, last, 1), options: { isWholeLine: true, className: "ai-tab-target", overviewRuler: { color: "#5fbf7f99", position: monaco.editor.OverviewRulerLane.Right } } }];
    if (!range.isEmpty()) decos.push({ range, options: { inlineClassName: "ai-tab-del" } });
    s.decos.set(decos);

    const box = el("div", "ai-tab-widget");
    const inner = el("div", "ai-tab-box");
    box.append(inner);
    const pre = el("pre", "ai-tab-new");
    const font = ed.getOption(monaco.editor.EditorOption.fontInfo);
    pre.style.fontFamily = font.fontFamily;
    pre.style.fontSize = font.fontSize + "px";
    pre.style.lineHeight = ed.getOption(monaco.editor.EditorOption.lineHeight) + "px";
    pre.append(document.createTextNode(head), el("span", "ai-tab-ins", s.text), document.createTextNode(tail));
    const more = queue && queue.ed === ed ? queue.items.length : 0;
    const key = el("span", "ai-tab-key", (s.state === "jump" ? "Tab ⇥ go there" : "Tab ⇥ accept") + (more ? " · " + more + " more" : ""));
    inner.append(pre, key);
    box.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    box.addEventListener("click", () => accept());
    s.widgets.push(widget(ed, "cooper.aiTab.box", box, first, model.getLineMaxColumn(first)));

    if (s.state === "jump") {
      const line = ed.getPosition()?.lineNumber || 1;
      const pill = el("div", "ai-tab-widget");
      pill.append(el("span", "ai-tab-jump", "Tab ⇥ " + (first > line ? "↓" : "↑") + " line " + first));
      pill.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      pill.addEventListener("click", () => accept());
      s.widgets.push(widget(ed, "cooper.aiTab.jump", pill, line, model.getLineMaxColumn(line)));
    }
  }

  function showEdit(ed, model, res) {
    clearSug();
    const range = res.range instanceof monaco.Range ? res.range : new monaco.Range(...res.range);
    const line = ed.getPosition()?.lineNumber || 1;
    const near = line >= range.startLineNumber - 1 && line <= range.endLineNumber + 1;
    const s = { ed, model, version: model.getAlternativeVersionId(), range, text: res.text, state: near ? "show" : "jump", decos: ed.createDecorationsCollection([]), widgets: [] };
    sug = s;
    paint(s);
    keys.get(ed)?.set(true);
    stats.shown++;
    stats.edits++;
  }

  function chain(ed) {
    setTimeout(() => { if (enabled() && mode() === "edits" && ed.hasTextFocus?.()) ed.trigger("cooper", "editor.action.inlineSuggest.trigger", {}); }, 30);
  }

  function accept() {
    const s = sug;
    if (!s || s.model.isDisposed() || s.ed.getModel() !== s.model || s.model.getAlternativeVersionId() !== s.version) { clearSug(); return false; }
    const { ed, model, range } = s;
    if (s.state === "jump") {
      moving++;
      try {
        ed.setPosition(range.getStartPosition());
        ed.revealLinesInCenterIfOutsideViewport(range.startLineNumber, range.endLineNumber + Math.max(0, s.text.split("\n").length - 1));
      } finally { moving--; }
      s.state = "show";
      paint(s);
      stats.jumps++;
      return true;
    }
    clearSug();
    const text = s.text.replace(/\n/g, model.getEOL());
    applying++;
    try {
      ed.pushUndoStop();
      ed.executeEdits("ai-tab", [{ range, text, forceMoveMarkers: true }]);
      ed.pushUndoStop();
      const parts = s.text.split("\n");
      const end = parts.length === 1
        ? { lineNumber: range.startLineNumber, column: range.startColumn + parts[0].length }
        : { lineNumber: range.startLineNumber + parts.length - 1, column: parts[parts.length - 1].length + 1 };
      moving++;
      try { ed.setPosition(end); } finally { moving--; }
    } finally { applying--; }
    stats.accepted++;
    if (!showNext(ed)) chain(ed);
    return true;
  }

  function wire(ed) {
    if (!ed || ed.__cooperTab) return;
    ed.__cooperTab = true;
    keys.set(ed, ed.createContextKey("cooperTabEdit", false));
    ed.addCommand(monaco.KeyCode.Tab, () => accept(), "cooperTabEdit && !suggestWidgetVisible && !inlineSuggestionVisible");
    ed.addCommand(monaco.KeyCode.Escape, () => dismissAll(), "cooperTabEdit && !suggestWidgetVisible");
    snapshot(ed.getModel());
    ed.onDidChangeModel(() => { if (sug?.ed === ed) clearSug(); if (queue?.ed === ed) { dropQueue(queue); queue = null; } snapshot(ed.getModel()); });
    ed.onDidChangeModelContent((e) => {
      const model = ed.getModel();
      if (model) onContent(model, e);
      if (applying) return;
      if (sug?.ed === ed) clearSug();
      if (queue?.ed === ed) stashQueue();
    });
    ed.onDidChangeCursorPosition(() => {
      if (!sug || sug.ed !== ed || moving || applying) return;
      const line = ed.getPosition()?.lineNumber || 0;
      const r = sug.range;
      if (sug.state === "jump" || line < r.startLineNumber - 1 || line > r.endLineNumber + 1) dismissAll();
    });
    ed.onDidBlurEditorText?.(() => { if (sug?.ed === ed) setTimeout(() => { if (sug?.ed === ed && !ed.hasTextFocus()) clearSug(); }, 150); });
  }

  async function ask(text, system, kind, token) {
    if (inflight) { inflight.stopped = true; AI().cancel(inflight.id); }
    const handle = { id: null, stopped: false };
    inflight = handle;
    const cancel = token.onCancellationRequested(() => { handle.stopped = true; AI().cancel(handle.id); });
    stats.requests++;
    try {
      return await AI().complete(text, { system, handle, override: await override(kind) });
    } catch (err) {
      if (!handle.stopped && Date.now() - warned > 60000) {
        warned = Date.now();
        window.ui?.toast?.("Inline suggestions: " + String(err?.message || err).slice(0, 160), "warn", 5000);
      }
      return null;
    } finally {
      cancel.dispose();
      if (inflight === handle) inflight = null;
    }
  }

  async function provide(model, position, context, token) {
    if (!enabled() || !window.app.ai) return { items: [] };
    const ed = window.editor;
    if (!ed || ed.getModel() !== model || ed.getOption(monaco.editor.EditorOption.readOnly)) return { items: [] };
    if (model.getValueLength() > 2_000_000) return { items: [] };
    if (sug && sug.ed === ed && sug.version === model.getAlternativeVersionId()) return { items: [] };
    const edits = mode() === "edits";
    if (!edits) {
      const after = model.getLineContent(position.lineNumber).slice(position.column - 1);
      if (after.trim() && !/^[\s)\]}>"'`;,]*$/.test(after)) return { items: [] };
    }
    const version = model.getAlternativeVersionId();
    const key = mode() + ":" + model.uri.toString() + ":" + version + ":" + position.lineNumber + ":" + position.column;
    let res = cache.get(key);
    if (res === undefined) {
      if (context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Automatic) {
        await sleep(DELAY);
        if (token.isCancellationRequested) return { items: [] };
      }
      const ready = await AI().readiness().catch(() => ({ ok: false }));
      if (!ready.ok || token.isCancellationRequested) return { items: [] };
      if (edits) {
        settle(model);
        const elsewhere = await definedElsewhere(model, position).catch(() => "");
        if (token.isCancellationRequested) return { items: [] };
        const p = editPrompt(model, position, elsewhere);
        const text = await ask(p.text, EDIT_SYSTEM, "edits", token);
        if (text == null || token.isCancellationRequested) return { items: [] };
        res = interpret(model, position, text, p);
      } else {
        const p = prompt(model, position);
        const text = await ask(p.text, SYSTEM, "insert", token);
        if (text == null || token.isCancellationRequested) return { items: [] };
        const insert = clean(text, p.prefix);
        res = insert ? { insert: true, primary: { range: [position.lineNumber, position.column, position.lineNumber, position.column], text: insert }, rest: [] } : null;
      }
      cache.set(key, res);
      if (cache.size > 200) cache.delete(cache.keys().next().value);
    }
    if (!res || ed.getModel() !== model || model.getAlternativeVersionId() !== version || token.isCancellationRequested) return { items: [] };
    setQueue(ed, model, res.rest);
    if (res.insert) {
      stats.shown++;
      return { items: [{ insertText: res.primary.text, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column), command: res.rest.length ? { id: GHOST_CMD, title: "Next AI edit" } : undefined }] };
    }
    showEdit(ed, model, res.primary);
    return { items: [] };
  }

  function register() {
    if (!window.monaco?.languages?.registerInlineCompletionsProvider) return;
    try { monaco.editor.registerCommand?.(GHOST_CMD, () => afterGhost()); } catch (_) {}
    window.monaco.languages.registerInlineCompletionsProvider("*", {
      provideInlineCompletions: provide,
      freeInlineCompletions: () => {},
      disposeInlineCompletions: () => {},
    });
    if (window.app.onEditor) window.app.onEditor(wire);
    else wire(window.editor);
    document.addEventListener("cooper:setting", (e) => {
      if ((e.detail?.key === "aiInlineSuggest" && !e.detail.value) || e.detail?.key === "aiSuggestMode") { dismissAll(); cache.clear(); }
    });
  }

  window.app.aiComplete = {
    enabled,
    mode,
    stats: () => ({ ...stats }),
    clearCache: () => cache.clear(),
    trigger: () => window.editor?.trigger("cooper", "editor.action.inlineSuggest.trigger", {}),
    suggestion: () => (sug ? { state: sug.state, text: sug.text, range: [sug.range.startLineNumber, sug.range.startColumn, sug.range.endLineNumber, sug.range.endColumn], more: queue && queue.ed === sug.ed ? queue.items.length : 0 } : null),
    accept,
    dismiss: dismissAll,
    recent: () => { const m = window.editor?.getModel?.(); if (m) settle(m); return recentBlock(); },
    _parse: parseEdits,
    _locate: (lines, e, line) => locate(lines, e, line),
    _editPrompt: (model, position) => editPrompt(model, position),
    _unknownNames: (model, position) => unknownNames(model, position),
  };

  if (window.monaco && window.editor) register();
  else document.addEventListener("cooper:editor-ready", register, { once: true });
})();
