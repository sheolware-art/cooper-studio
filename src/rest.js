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

  const LANG = "http";
  const SEND = "cooper.rest.send";
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE", "CONNECT"];
  const REQUEST = new RegExp("^\\s*(" + METHODS.join("|") + ")\\s+(\\S.*?)(?:\\s+HTTP\\/[\\d.]+)?\\s*$", "i");
  const BARE = /^\s*(https?:\/\/\S+)(?:\s+HTTP\/[\d.]+)?\s*$/i;
  const zones = new Map();

  const isComment = (l) => /^\s*(#|\/\/)/.test(l) && !/^\s*###/.test(l);
  const isVariable = (l) => /^\s*@[\w.-]+\s*=/.test(l);

  function variables(lines) {
    const vars = {};
    for (const l of lines) {
      const m = /^\s*@([\w.-]+)\s*=\s*(.*?)\s*$/.exec(l);
      if (m) vars[m[1]] = m[2];
    }
    return vars;
  }

  function parse(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    const vars = variables(lines);
    const out = [];
    let start = 0;
    const blocks = [];
    for (let i = 0; i <= lines.length; i++) {
      if (i === lines.length || /^\s*###/.test(lines[i])) {
        if (i > start || i === lines.length) blocks.push([start, i]);
        start = i + 1;
      }
    }
    for (const [from, to] of blocks) {
      let i = from;
      let name = "";
      while (i < to && (!lines[i].trim() || isComment(lines[i]) || isVariable(lines[i]))) {
        const n = /^\s*(?:#|\/\/)\s*@name\s+(\S+)/.exec(lines[i]);
        if (n) name = n[1];
        i++;
      }
      if (i >= to) continue;
      const m = REQUEST.exec(lines[i]);
      const bare = !m && BARE.exec(lines[i]);
      if (!m && !bare) continue;
      const req = { line: i + 1, end: to, method: m ? m[1].toUpperCase() : "GET", url: m ? m[2].trim() : bare[1], headers: [], body: "", name };
      let j = i + 1;
      while (j < to && /^\s*[?&][^\s=]+=/.test(lines[j])) { req.url += lines[j].trim(); j++; }
      for (; j < to; j++) {
        const l = lines[j];
        if (!l.trim()) { j++; break; }
        if (isComment(l)) continue;
        const h = /^\s*([^:\s]+)\s*:\s*(.*?)\s*$/.exec(l);
        if (h) req.headers.push([h[1], h[2]]);
      }
      const body = lines.slice(j, to);
      while (body.length && !body[body.length - 1].trim()) body.pop();
      req.body = body.filter((l) => !/^\s*###/.test(l)).join("\n");
      let last = to;
      while (last > i + 1 && !lines[last - 1].trim()) last--;
      req.end = last;
      out.push(req);
    }
    return { requests: out, vars };
  }

  function uuid() {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  function fill(text, vars, missing, depth = 0) {
    return String(text).replace(/\{\{\s*([^}]+?)\s*\}\}/g, (all, key) => {
      if (key === "$timestamp") return String(Math.floor(Date.now() / 1000));
      if (key === "$guid") return uuid();
      const rnd = /^\$randomInt\s+(-?\d+)\s+(-?\d+)$/.exec(key);
      if (rnd) { const a = Number(rnd[1]), b = Number(rnd[2]); return String(a + Math.floor(Math.random() * Math.max(1, b - a))); }
      if (Object.prototype.hasOwnProperty.call(vars, key)) return depth < 5 ? fill(vars[key], vars, missing, depth + 1) : vars[key];
      missing.add(key);
      return all;
    });
  }

  function build(req, vars) {
    const missing = new Set();
    const url = fill(req.url, vars, missing);
    const headers = req.headers.map(([k, v]) => [k, fill(v, vars, missing)]);
    const body = req.body ? fill(req.body, vars, missing) : "";
    if (missing.size) throw new Error("No value for " + [...missing].map((k) => "{{" + k + "}}").join(", ") + ": add a line like @" + [...missing][0] + " = value");
    return { method: req.method, url, headers, body };
  }

  const kb = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");

  function pretty(res) {
    const type = (res.headers.find(([k]) => k.toLowerCase() === "content-type") || [])[1] || "";
    if (res.binary) return "(" + kb(res.size) + " of binary data" + (type ? ", " + type : "") + ")";
    if (/json/i.test(type) || /^\s*[{[]/.test(res.body)) {
      try { return JSON.stringify(JSON.parse(res.body), null, 2); } catch (_) {}
    }
    return res.body;
  }

  function removeZone(ed, key) {
    const z = zones.get(key);
    if (!z) return;
    try { z.ed.changeViewZones((acc) => acc.removeZone(z.id)); } catch (_) {}
    zones.delete(key);
  }

  function showZone(ed, model, req, render) {
    const key = model.uri.toString() + "#" + req.line;
    removeZone(ed, key);
    const node = el("div", "rest-response");
    node.addEventListener("mousedown", (e) => e.stopPropagation());
    node.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
    const z = { ed, id: null, node, height: 0, model };
    zones.set(key, z);
    const place = (height) => {
      z.height = height;
      ed.changeViewZones((acc) => {
        if (z.id) acc.removeZone(z.id);
        z.id = acc.addZone({ afterLineNumber: Math.min(req.end, model.getLineCount()), heightInPx: height, domNode: node });
      });
    };
    render(node, place, () => removeZone(ed, key));
    return z;
  }

  async function send(model, index, ed = window.editor) {
    if (!model || model.isDisposed?.()) return null;
    const { requests, vars } = parse(model.getValue());
    const req = requests[index ?? 0];
    if (!req) throw new Error("There is no request here");
    let built;
    try { built = build(req, vars); } catch (e) { toast(errText(e), "warn", 7000); throw e; }
    const z = showZone(ed, model, req, (node, place) => {
      node.replaceChildren(el("div", "rest-head", "Sending " + built.method + " " + built.url + "…"));
      place(34);
    });
    let res;
    try {
      res = await invoke("http_send", { method: built.method, url: built.url, headers: built.headers, body: built.body || null, timeout: null });
    } catch (e) {
      z.node.replaceChildren(el("div", "rest-head is-error", errText(e)));
      return { error: errText(e) };
    }
    const body = pretty(res);
    const draw = (open) => {
      const node = z.node;
      node.replaceChildren();
      const head = el("div", "rest-head");
      const cls = res.status >= 500 ? "is-5xx" : res.status >= 400 ? "is-4xx" : res.status >= 300 ? "is-3xx" : "is-2xx";
      head.append(el("span", "rest-status " + cls, res.status + (res.statusText ? " " + res.statusText : "")), el("span", "rest-meta", res.ms + " ms · " + kb(res.size) + (res.url !== built.url ? " · " + res.url : "")));
      const btn = (label, run, title) => { const b = el("button", "rest-btn", label); b.type = "button"; if (title) b.title = title; b.addEventListener("click", run); head.append(b); };
      btn(open ? "Hide headers" : "Headers (" + res.headers.length + ")", () => draw(!open));
      btn("Copy", () => navigator.clipboard?.writeText(body).then(() => toast("Copied the answer", "info", 1500)).catch(() => {}), "Copy the body");
      btn("Open", () => window.app.newFile?.({ text: body, language: /^\s*[{[]/.test(body) ? "json" : "plaintext" }), "Open the body in a new tab");
      btn("✕", () => removeZone(z.ed, model.uri.toString() + "#" + req.line), "Close");
      node.append(head);
      if (open) node.append(el("pre", "rest-headers", res.version + " " + res.status + " " + res.statusText + "\n" + res.headers.map(([k, v]) => k + ": " + v).join("\n")));
      node.append(el("pre", "rest-body", body || "(empty body)"));
      const lines = (body || "x").split("\n").length;
      z.ed.changeViewZones((acc) => { if (z.id) acc.removeZone(z.id); z.id = acc.addZone({ afterLineNumber: Math.min(req.end, model.getLineCount()), heightInPx: 34 + Math.min(320, lines * 18 + 14) + (open ? Math.min(160, (res.headers.length + 1) * 17 + 12) : 0), domNode: node }); });
    };
    draw(false);
    return res;
  }

  function atCursor(ed = window.editor) {
    const model = ed?.getModel?.();
    if (!model || model.getLanguageId() !== LANG) return null;
    const line = ed.getPosition()?.lineNumber || 1;
    const { requests } = parse(model.getValue());
    let index = requests.findIndex((r, i) => line >= (i === 0 ? 1 : requests[i - 1].end + 1) && line <= r.end);
    if (index < 0) index = requests.findIndex((r) => r.line >= line);
    return index < 0 ? null : { model, index };
  }

  function start() {
    if (!monaco.languages.getLanguages().some((l) => l.id === LANG)) {
      monaco.languages.register({ id: LANG, extensions: [".http", ".rest"], aliases: ["HTTP", "REST"] });
    }
    monaco.languages.setMonarchTokensProvider(LANG, {
      ignoreCase: true,
      tokenizer: {
        root: [
          [/^\s*###.*$/, "comment.doc"],
          [/^\s*(#|\/\/).*$/, "comment"],
          [/^\s*@[\w.-]+/, "variable", "@value"],
          [new RegExp("^\\s*(?:" + METHODS.join("|") + ")\\b"), "keyword", "@target"],
          [/^\s*https?:\/\/\S+/, "string.link"],
          [/^[\w-]+(?=\s*:)/, "attribute.name"],
          [/\{\{[^}]*\}\}/, "variable"],
          [/"(?:[^"\\]|\\.)*"/, "string"],
          [/\b-?\d+(?:\.\d+)?\b/, "number"],
          [/\b(?:true|false|null)\b/, "keyword"],
        ],
        value: [
          [/\{\{[^}]*\}\}/, "variable"],
          [/[^{]+$/, "string", "@pop"],
          [/[^{]+/, "string"],
          [/$/, "", "@pop"],
        ],
        target: [
          [/\{\{[^}]*\}\}/, "variable"],
          [/HTTP\/[\d.]+\s*$/, "keyword", "@pop"],
          [/[^\s{]+$/, "string.link", "@pop"],
          [/[^\s{]+/, "string.link"],
          [/\s+/, ""],
        ],
      },
    });
    monaco.languages.setLanguageConfiguration(LANG, { comments: { lineComment: "#" }, brackets: [["{", "}"], ["[", "]"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "\"", close: "\"" }] });
    monaco.editor.registerCommand(SEND, (_, uri, index) => {
      const model = monaco.editor.getModel(uri);
      const ed = (monaco.editor.getEditors?.() || []).find((e) => e.getModel() === model) || window.editor;
      send(model, index, ed).catch(() => {});
    });
    monaco.languages.registerCodeLensProvider(LANG, {
      provideCodeLenses(model) {
        const { requests } = parse(model.getValue());
        return {
          lenses: requests.map((r, i) => ({ range: new monaco.Range(r.line, 1, r.line, 1), command: { id: SEND, title: "▶ Send request", arguments: [model.uri, i] } })),
          dispose() {},
        };
      },
    });
    window.app.commands?.register?.({ id: "rest.send", cat: "REST", title: "Send the request at the cursor", when: () => !!atCursor(), run: () => { const at = atCursor(); if (at) send(at.model, at.index).catch(() => {}); } });
  }

  window.app.rest = {
    parse,
    build,
    send,
    atCursor,
    responses: () => [...zones.entries()].map(([key, z]) => ({ key, text: z.node.textContent, height: z.height })),
  };

  if (window.editor && window.monaco) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
