(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const AI = () => window.app.ai;
  const K = () => window.app.aiKit;
  const T = () => window.app.aiTools;
  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const MAX_STEPS = 80;
  const MODES = [
    { id: "chat", label: "Chat only", short: "Chat", note: "Just talk; the assistant cannot touch files or run commands" },
    { id: "plan", label: "Plan first", short: "Plan", note: "Looks around, writes a plan and waits for your OK before changing anything" },
    { id: "ask", label: "Ask first", short: "Ask", note: "Approve every file change and command" },
    { id: "edits", label: "Auto-edit", short: "Auto-edit", note: "File changes go ahead; commands still ask" },
    { id: "full", label: "Full control", short: "Full", note: "The assistant edits files and runs commands on its own" },
  ];

  const S = {
    host: null, log: null, input: null, sendBtn: null, chips: null, head: null,
    messages: [], root: null, busy: false, handle: null, stop: false,
    pending: new Set(), shellId: null, keySet: null, attach: { file: true, selection: true },
    lastError: null, changes: [], sets: [], chatId: null, created: 0, note: "", provider: null, cost: 0,
    compact: null, used: 0, rulesSent: new Set(), checks: [], acp: null, acpView: null, acpBusy: false, agent: "",
  };
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});

  const cfg = () => window.app.config || {};
  const mode = () => (MODES.some((m) => m.id === cfg().aiMode) ? cfg().aiMode : "ask");
  const permMode = () => {
    const m = mode() === "plan" ? "edits" : mode();
    return window.app.trust && !window.app.trust.ok() && (m === "edits" || m === "full") ? "ask" : m;
  };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function inline(text) {
    let s = esc(text);
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, t, u) => '<span class="ai-link" title="' + u + '">' + t + "</span>");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => "<code>" + codes[Number(i)] + "</code>");
  }

  function markdown(src) {
    const out = [];
    const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    let i = 0;
    let para = [];
    const flush = () => { if (para.length) { out.push({ html: "<p>" + para.map(inline).join("<br>") + "</p>" }); para = []; } };
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(/^\s*```\s*([\w+#.-]*)\s*$/);
      if (fence) {
        flush();
        const lang = fence[1] || "";
        const body = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
        const closed = i < lines.length;
        i++;
        out.push({ code: body.join("\n"), lang, closed });
        continue;
      }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) { flush(); out.push({ html: "<h" + (h[1].length + 2) + ">" + inline(h[2]) + "</h" + (h[1].length + 2) + ">" }); i++; continue; }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        flush();
        const ordered = /^\s*\d/.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          items.push((m[1].length >= 2 ? '<li class="ai-sub">' : "<li>") + inline(m[3]) + "</li>");
          i++;
        }
        out.push({ html: (ordered ? "<ol>" : "<ul>") + items.join("") + (ordered ? "</ol>" : "</ul>") });
        continue;
      }
      if (/^\s*>\s?/.test(line)) { flush(); out.push({ html: "<blockquote>" + inline(line.replace(/^\s*>\s?/, "")) + "</blockquote>" }); i++; continue; }
      if (/^\s*(---|\*\*\*)\s*$/.test(line)) { flush(); out.push({ html: "<hr>" }); i++; continue; }
      if (!line.trim()) { flush(); i++; continue; }
      para.push(line);
      i++;
    }
    flush();
    return out;
  }

  function codeBlock(code, lang) {
    const box = el("div", "ai-code");
    const bar = el("div", "ai-code-bar");
    bar.append(el("span", "ai-code-lang", lang || "text"));
    const copy = el("button", "ai-code-btn", "Copy");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(code); copy.textContent = "Copied"; setTimeout(() => (copy.textContent = "Copy"), 1200); }
      catch (_) { toast("Could not reach the clipboard", "err"); }
    });
    const insert = el("button", "ai-code-btn", "Insert");
    insert.type = "button";
    insert.title = "Insert at the cursor in the editor";
    insert.addEventListener("click", () => {
      const ed = window.editor;
      if (!ed?.getModel() || ed.getOption(monaco.editor.EditorOption.readOnly)) { toast("Open a file to insert into", "info"); return; }
      ed.focus();
      ed.executeEdits("ai", [{ range: ed.getSelection(), text: code, forceMoveMarkers: true }]);
    });
    const replace = el("button", "ai-code-btn", "Replace file");
    replace.type = "button";
    replace.title = "Replace the whole open file with this code (Ctrl+Z undoes it)";
    replace.addEventListener("click", async () => {
      const ed = window.editor;
      const model = ed?.getModel();
      const path = ex()?.active?.();
      if (!model || !path || ed.getOption(monaco.editor.EditorOption.readOnly)) { toast("Open a file to replace", "info"); return; }
      const before = model.getValue();
      const next = code.endsWith("\n") || !before.endsWith("\n") ? code : code + "\n";
      if (next === before) { toast("The file already has this content", "info"); return; }
      const n = lineCounts(before, next);
      const name = ex().nameOf?.(path) || path.split(/[\\/]/).pop();
      if (!(await window.ui.confirm?.("Replace everything in " + name + " with this code? (+" + n.added + " −" + n.removed + " lines; Ctrl+Z undoes it)", "Replace"))) return;
      ed.focus();
      ed.pushUndoStop();
      ed.executeEdits("ai", [{ range: model.getFullModelRange(), text: next, forceMoveMarkers: true }]);
      ed.pushUndoStop();
      toast(name + " replaced · save when it looks right", "info", 2500);
    });
    bar.append(copy, insert, replace);
    const pre = el("pre");
    const c = el("code", null, code);
    pre.append(c);
    box.append(bar, pre);
    if (lang && window.monaco?.editor?.colorize) {
      const id = (window.monaco.languages.getLanguages().find((l) => l.id === lang || (l.aliases || []).map((a) => a.toLowerCase()).includes(lang.toLowerCase()) || (l.extensions || []).includes("." + lang))?.id);
      if (id) window.monaco.editor.colorize(code, id, { tabSize: 4 }).then((html) => { c.innerHTML = html; }).catch(() => {});
    }
    return box;
  }

  function renderMarkdown(target, text) {
    target.replaceChildren();
    for (const part of markdown(text)) {
      if (part.code != null) target.append(codeBlock(part.code, part.lang));
      else { const d = el("div"); d.innerHTML = part.html; target.append(...d.childNodes); }
    }
  }

  function scrollDown(force) {
    const log = S.log;
    if (!log) return;
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < 140;
    if (force || near) log.scrollTop = log.scrollHeight;
  }

  function splitLines(t) {
    const a = String(t ?? "").replace(/\r\n?/g, "\n").split("\n");
    if (a.length > 1 && a[a.length - 1] === "") a.pop();
    return a;
  }

  function diffView(before, after) {
    const box = el("div", "ai-diff");
    const a = before == null ? [] : splitLines(before);
    const b = splitLines(after);
    const hunks = window.app.gitGutter?.diff ? window.app.gitGutter.diff(a, b) : [{ a: 0, al: a.length, b: 0, bl: b.length }];
    let added = 0, removed = 0, shown = 0;
    const LIMIT = 400;
    const ctx = 3;
    let lastB = -1;
    for (const h of hunks) {
      added += h.bl; removed += h.al;
      if (shown > LIMIT) continue;
      const from = Math.max(h.b - ctx, lastB + 1, 0);
      if (lastB >= 0 && from > lastB + 1) box.append(el("div", "ai-diff-gap", "⋯"));
      for (let i = from; i < h.b; i++) { box.append(line(" ", b[i], i + 1)); shown++; }
      for (let i = 0; i < h.al; i++) { box.append(line("-", a[h.a + i], "")); shown++; }
      for (let i = 0; i < h.bl; i++) { box.append(line("+", b[h.b + i], h.b + i + 1)); shown++; }
      const end = Math.min(b.length, h.b + h.bl + ctx);
      for (let i = h.b + h.bl; i < end; i++) { box.append(line(" ", b[i], i + 1)); shown++; }
      lastB = end - 1;
    }
    if (shown > LIMIT) box.append(el("div", "ai-diff-gap", "… more changes not shown"));
    if (!hunks.length) box.append(el("div", "ai-diff-gap", "No changes"));
    return { box, added, removed };

    function line(sign, text, n) {
      const row = el("div", "ai-diff-line " + (sign === "+" ? "is-add" : sign === "-" ? "is-del" : ""));
      row.append(el("span", "ai-diff-n", String(n)), el("span", "ai-diff-s", sign), el("span", "ai-diff-t", text ?? ""));
      return row;
    }
  }

  function toolCard(block) {
    const card = el("div", "ai-tool is-running");
    const head = el("div", "ai-tool-head");
    const ic = el("i", "ic ai-tool-icon");
    ic.innerHTML = icon(T().icon(block.name), 13);
    const name = el("span", "ai-tool-name", T().label(block.name));
    const what = el("span", "ai-tool-what", "");
    const state = el("span", "ai-tool-state");
    head.append(ic, name, what, state);
    const body = el("div", "ai-tool-body");
    card.append(head, body);
    head.addEventListener("click", () => { if (body.childNodes.length) card.classList.toggle("is-open"); });
    const api = {
      el: card,
      setWhat(text) { what.textContent = text; what.title = text; },
      status(kind, text) {
        card.classList.remove("is-running", "is-ok", "is-err", "is-wait");
        card.classList.add("is-" + kind);
        state.textContent = text || "";
      },
      body,
      open(on) { card.classList.toggle("is-open", on !== false); },
    };
    return api;
  }

  const ALLOW_KEY = "cooper.ai.allow:";

  function allowRule(p) {
    if (p.kind !== "command" || !p.command || p.always) return "";
    if (p.id) return "app:" + p.id;
    if (p.rule) return p.rule;
    return p.command.replace(/\s+/g, " ").trim();
  }

  function allowedList(root = S.root || ex()?.root?.() || "") {
    try { const v = JSON.parse(localStorage.getItem(ALLOW_KEY + root) || "[]"); return Array.isArray(v) ? v : []; }
    catch (_) { return []; }
  }

  function allow(rule) {
    const root = S.root || ex()?.root?.() || "";
    const list = allowedList(root);
    if (!rule || list.includes(rule)) return;
    list.push(rule);
    try { localStorage.setItem(ALLOW_KEY + root, JSON.stringify(list.slice(-200))); } catch (_) {}
    allowedHint();
  }

  function allowedKeys() {
    const keys = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(ALLOW_KEY)) keys.push(k); } } catch (_) {}
    return keys;
  }

  function allowedHint() {
    const n = allowedKeys().reduce((sum, k) => { try { return sum + (JSON.parse(localStorage.getItem(k) || "[]").length || 0); } catch (_) { return sum; } }, 0);
    const hint = document.getElementById("ai-allowed-hint");
    const btn = document.getElementById("ai-allowed-forget");
    if (hint) hint.textContent = "Commands you approved with “Always allow” run without asking in that project." + (n ? " Remembered now: " + n + "." : " None yet.");
    if (btn) btn.disabled = !n;
  }

  function forgetAllowed() {
    for (const k of allowedKeys()) try { localStorage.removeItem(k); } catch (_) {}
    allowedHint();
    toast("Every command will ask again", "info", 2000);
  }

  function isAllowed(p) {
    const rule = allowRule(p);
    return !!rule && !p.outside && allowedList().includes(rule);
  }

  const canYesAll = (p) => !p.always && !p.outside;
  const coveredByYesAll = (p) => !!S.yesAll && canYesAll(p);

  function yesToAll() {
    S.yesAll = true;
    for (const e of [...S.pending]) if (coveredByYesAll(e.p)) e.decide(true);
  }

  function approval(card, p) {
    return new Promise((resolve) => {
      const row = el("div", "ai-approve");
      const why = p.outside ? el("span", "ai-approve-note", "Outside the project folder") : null;
      const yes = el("button", "modal-btn primary", p.kind === "command" ? "Run" : "Apply");
      const no = el("button", "modal-btn", "Decline");
      yes.title = "Or press the microphone and say “yes”";
      no.title = "Or press the microphone and say “no”";
      yes.type = no.type = "button";
      if (why) row.append(why);
      const all = canYesAll(p) ? el("button", "modal-btn ai-yes-all", "Yes to all") : null;
      if (all) {
        all.type = "button";
        all.title = "Approve this and every next step of this answer without asking (risky steps and files outside the project still ask) · or say “yes to all”";
        all.addEventListener("click", () => yesToAll());
      }
      const rule = allowRule(p);
      if (rule && !p.outside) {
        const always = el("button", "ai-always", "Always allow");
        always.type = "button";
        always.title = "Run it now and never ask again for exactly this command in this project:\n" + (rule.startsWith("app:") ? p.command : rule);
        always.addEventListener("click", () => { allow(rule); entry.decide(true); });
        row.append(always);
      }
      row.append(no);
      if (all) row.append(all);
      row.append(yes);
      card.el.append(row);
      card.status("wait", "Waiting for you");
      card.open(true);
      const entry = { p, decide: (v) => { S.pending.delete(entry); row.remove(); syncSend(); resolve(v); } };
      S.pending.add(entry);
      if (H.on) setTimeout(listen, 200);
      K().notify("The assistant is waiting for you", (p.kind === "command" ? "Run: " : "") + (p.command || p.title || "Approve or decline the next step"));
      syncSend();
      yes.addEventListener("click", () => entry.decide(true));
      no.addEventListener("click", () => entry.decide(false));
      window.app.sound?.play?.("warn");
      scrollDown(true);
    });
  }

  function assistantView(container) {
    const box = el("div", "ai-msg ai-assistant");
    container.append(box);
    const parts = new Map();
    let wait = null;
    const stopWaiting = () => {
      if (!wait) return;
      clearInterval(wait.tick);
      wait.node.remove();
      wait = null;
    };
    let timer = 0;
    const dirty = new Set();
    const flush = () => {
      timer = 0;
      for (const index of dirty) {
        const p = parts.get(index);
        if (!p) continue;
        if (p.kind === "text") renderMarkdown(p.el, p.block.text);
        else if (p.kind === "thinking") p.text.textContent = p.block.thinking;
      }
      dirty.clear();
      scrollDown();
    };
    const later = (index) => { dirty.add(index); if (!timer) timer = setTimeout(flush, 40); };
    return {
      box,
      cards: new Map(),
      waiting(label) {
        stopWaiting();
        const node = el("div", "ai-wait");
        const dots = el("span", "ai-wait-dots");
        dots.append(el("i"), el("i"), el("i"));
        const text = el("span", "ai-wait-text", label);
        const secs = el("span", "ai-wait-secs", "");
        node.append(dots, text, secs);
        box.append(node);
        const start = Date.now();
        const tick = setInterval(() => {
          if (wait?.retry) return;
          const n = Math.floor((Date.now() - start) / 1000);
          secs.textContent = n >= 2 ? n + "s" : "";
          if (n === 15) text.textContent = label + " (the provider is slow to answer)";
        }, 500);
        wait = { node, tick, text, secs };
        scrollDown();
      },
      retry(info) {
        if (!wait) this.waiting("");
        wait.retry = true;
        wait.node.classList.add("is-retry");
        wait.node.title = info.message;
        wait.text.textContent = info.seconds > 0 ? (AI().providerName?.(AI().settings().provider) || "The provider") + " is busy · trying again in " : "Trying again…";
        wait.secs.textContent = info.seconds > 0 ? info.seconds + "s (" + info.attempt + "/" + info.of + ")" : "";
      },
      event(e) {
        stopWaiting();
        if (e.type === "notice") { box.append(el("div", "ai-note", e.text)); return; }
        if (e.type === "block_start") {
          const b = e.block;
          if (b.type === "text") {
            const t = el("div", "ai-text");
            box.append(t);
            parts.set(e.index, { kind: "text", el: t, block: b });
          } else if (b.type === "thinking") {
            const d = el("details", "ai-think");
            const sum = el("summary", null, "Thinking");
            const text = el("div", "ai-think-text");
            d.append(sum, text);
            box.append(d);
            parts.set(e.index, { kind: "thinking", el: d, text, block: b });
          } else if (b.type === "tool_use") {
            const card = toolCard(b);
            box.append(card.el);
            this.cards.set(b.id, card);
            parts.set(e.index, { kind: "tool", card, block: b });
          } else if (b.type === "server_tool_use") {
            const card = toolCard({ name: b.name || "web_search" });
            box.append(card.el);
            this.cards.set(b.id, card);
            parts.set(e.index, { kind: "server", card, block: b });
          } else if (b.type === "web_search_tool_result") {
            const card = this.cards.get(b.tool_use_id);
            const results = Array.isArray(b.content) ? b.content.filter((r) => r.type === "web_search_result") : [];
            if (card) {
              if (!Array.isArray(b.content)) card.status("err", b.content?.error_code ? "Search failed (" + b.content.error_code + ")" : "Search failed");
              else {
                card.status("ok", results.length + (results.length === 1 ? " result" : " results"));
                const list = el("div", "ai-web");
                for (const r of results.slice(0, 8)) {
                  const row = el("div", "ai-web-row");
                  row.append(el("span", "ai-web-title", r.title || r.url), el("span", "ai-web-url", (r.url || "").replace(/^https?:\/\//, "").slice(0, 60)));
                  row.title = r.url || "";
                  list.append(row);
                }
                card.body.append(list);
              }
            }
          } else if (b.type === "fallback") {
            box.append(el("div", "ai-note", "Continued on " + (b.to?.model || "another model")));
          }
          scrollDown();
          return;
        }
        if (e.type === "text" || e.type === "thinking") { later(e.index); return; }
        if (e.type === "tool_input") {
          const p = parts.get(e.index);
          const m = e.partial.match(/"(?:path|command|pattern|from|id)"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          if (p?.card && m) p.card.setWhat(m[1].replace(/\\(.)/g, "$1"));
          if (p?.block?.name) window.app.aiLive?.input(e.index, p.block.name, e.partial);
          return;
        }
        if (e.type === "block_stop") {
          const p = parts.get(e.index);
          if (p?.kind === "tool") { p.card.setWhat(T().preview(p.block.name, p.block.input || {})); window.app.aiLive?.stop(e.index); }
          if (p?.kind === "server") p.card.setWhat(String(p.block.input?.query || ""));
          if (p?.kind === "thinking" && !p.block.thinking.trim()) p.el.remove();
          later(e.index);
        }
      },
      finish(res) {
        stopWaiting();
        if (timer) { clearTimeout(timer); flush(); }
        const u = res?.usage || {};
        const tin = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        if (tin || u.output_tokens) {
          const k = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n));
          const c = AI().cost(res.model, u);
          if (c != null) S.cost = (S.cost || 0) + c;
          S.used = tin + (u.output_tokens || 0);
          renderChips();
          const line = el("div", "ai-usage", (res.model || "") + " · " + k(tin) + " in · " + k(u.output_tokens || 0) + " out");
          if (S.autoPick) {
            const why = el("span", "ai-auto", " · auto: " + S.autoPick.why);
            why.title = "Auto model picked " + S.autoPick.model + " for this request (" + S.autoPick.why + "). Turn it off in Settings → AI.";
            line.append(why);
          }
          if (c != null) {
            const money = el("span", "ai-cost", " · ~" + AI().money(c) + (S.cost > c ? " (chat ~" + AI().money(S.cost) + ")" : ""));
            money.title = "Estimate from the published price per token, including prompt caching. Your Claude Console shows the exact amount.";
            line.append(money);
          }
          box.append(line);
        }
      },
    };
  }

  function contextBlock() {
    const parts = [];
    const ed = window.editor;
    const path = ex()?.active?.();
    const model = ed?.getModel?.();
    if (S.attach.file && path && model && !ex().viewerOf?.(path)) {
      parts.push("Active file: " + T().rel(path) + " (" + model.getLanguageId() + ", " + model.getLineCount() + " lines, cursor at line " + (ed.getPosition()?.lineNumber || 1) + ")");
    }
    const sel = ed?.getSelection?.();
    if (S.attach.selection && model && sel && !sel.isEmpty() && path && !T().isProtected(path)) {
      const text = model.getValueInRange(sel);
      parts.push("Selected lines " + sel.startLineNumber + "–" + sel.endLineNumber + ":\n```" + model.getLanguageId() + "\n" + text.slice(0, 20000) + "\n```");
    }
    return parts.length ? "<editor_context>\n" + parts.join("\n\n") + "\n</editor_context>" : "";
  }

  function renderChips() {
    if (!S.chips) return;
    S.chips.replaceChildren();
    const ed = window.editor;
    const path = ex()?.active?.();
    const sel = ed?.getSelection?.();
    const add = (key, label, title) => {
      const chip = el("span", "ai-chip" + (S.attach[key] ? "" : " is-off"));
      chip.innerHTML = icon(key === "file" ? "file" : "list", 11);
      chip.append(el("span", null, label));
      chip.title = (S.attach[key] ? "Sent with your message · click to leave it out" : "Left out · click to include") + (title ? "\n" + title : "");
      chip.addEventListener("click", () => { S.attach[key] = !S.attach[key]; renderChips(); });
      S.chips.append(chip);
    };
    if (path && ed?.getModel?.() && !ex().viewerOf?.(path)) add("file", ex().nameOf?.(path) || path.split(/[\\/]/).pop(), path);
    if (sel && !sel.isEmpty()) add("selection", "Lines " + sel.startLineNumber + "–" + sel.endLineNumber);
    const used = contextUsed();
    const pct = Math.min(100, Math.round((used / contextLimit()) * 100));
    if (pct >= 25) {
      const meter = el("span", "ai-chip ai-meter" + (pct >= 60 ? " is-high" : ""));
      const bar = el("span", "ai-meter-bar");
      const fill = el("i");
      fill.style.width = pct + "%";
      bar.append(fill);
      meter.append(bar, el("span", null, pct + "%"));
      meter.title = "This chat uses about " + kTokens(used) + " of " + kTokens(contextLimit()) + " tokens of context. Earlier messages are summarized automatically at " + Math.round(COMPACT_AT * 100) + "%. Click to summarize them now.";
      meter.addEventListener("click", () => { if (!S.busy) compactNow(); });
      S.chips.append(meter);
    }
    const today = AI().spentToday?.() || 0;
    if ((S.cost || 0) > 0 || today > 0) {
      const money = el("span", "ai-chip ai-costmeter", "~" + AI().money(S.cost || 0) + " · today ~" + AI().money(today));
      const budget = window.app.aiCost?.budget() || 0;
      const limit = Number(cfg().aiDailyLimit) || 0;
      money.title = "Estimated cost of this chat and of today, from the published price per token." + (budget ? "\nBudget per answer: " + AI().money(budget) : "") + (limit ? "\nDaily limit: " + AI().money(limit) : "") + (window.app.aiCost?.auto() ? "\nAuto model is on: each request gets the model it needs." : "") + "\nClick for the settings.";
      money.addEventListener("click", () => window.ui?.openSettings?.("cfg-aiautomodel"));
      S.chips.append(money);
    }
  }

  const COMPACT_AT = 0.75;
  const kTokens = (n) => (n >= 1000 ? Math.round(n / 1000) + "k" : String(n));

  function contextLimit() {
    const s = AI().settings();
    if (s.kind === "ollama") return 32000;
    if (s.kind === "openai") return 128000;
    return 200000;
  }

  function apiMessages() {
    if (!S.compact) return S.messages;
    return [
      { role: "user", content: "<conversation_summary>\n" + S.compact.summary + "\n</conversation_summary>\nThe earlier part of this chat was summarized above to save space. Continue from it." + (window.app.aiSkills?.kept?.(S.messages.slice(0, S.compact.upto)) || "") },
      { role: "assistant", content: [{ type: "text", text: "Understood. I have the summary of our earlier conversation and will continue from it." }] },
      ...S.messages.slice(S.compact.upto),
    ];
  }

  function estimate(messages) {
    const text = JSON.stringify(messages, (k, v) => (k === "data" && typeof v === "string" ? "" : v));
    const images = (text.match(/"type":"image"/g) || []).length;
    return Math.round(text.length / 3.5) + images * 1600;
  }

  function contextUsed() {
    if (!S.messages.length) return 0;
    return Math.max(S.used || 0, estimate(apiMessages()));
  }

  function transcript(messages) {
    const out = [];
    const cut = (t, n) => (t.length > n ? t.slice(0, n) + " […]" : t);
    for (const m of messages) {
      const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content || [];
      for (const b of blocks) {
        if (b.type === "text") out.push((m.role === "user" ? "USER: " : "ASSISTANT: ") + cut(b.text, 6000));
        else if (b.type === "tool_use") out.push("TOOL CALL " + b.name + ": " + cut(JSON.stringify(b.input || {}), 1500));
        else if (b.type === "tool_result") out.push("TOOL RESULT" + (b.is_error ? " (error)" : "") + ": " + cut(typeof b.content === "string" ? b.content : JSON.stringify(b.content || ""), 1500));
        else if (b.type === "image") out.push((m.role === "user" ? "USER" : "ASSISTANT") + " attached an image");
        else if (b.type === "audio") out.push("USER sent a voice message");
      }
    }
    const text = out.join("\n\n");
    return text.length > 400000 ? "[…older part left out…]\n" + text.slice(-400000) : text;
  }

  async function compactNow(auto) {
    if (!S.messages.length || S.busy) return false;
    const upto = S.messages.length;
    if (S.compact && S.compact.upto >= upto) return false;
    setBusy(true);
    const wait = el("div", "ai-wait");
    const dots = el("span", "ai-wait-dots");
    dots.append(el("i"), el("i"), el("i"));
    wait.append(dots, el("span", "ai-wait-text", "Summarizing earlier messages…"));
    S.log.append(wait);
    scrollDown(true);
    S.handle = { id: null, stopped: false };
    try {
      const summary = await AI().complete(
        "Summarize this conversation between a user and a coding assistant working in their project, so the assistant can continue the work with only this summary. Keep: the user's goals and requests, decisions made, files created or changed (with paths) and why, commands run and their important results, open problems and the next steps. Leave out small talk. Write plain text, at most about 800 words.\n\n<conversation>\n" + transcript(apiMessages()) + "\n</conversation>",
        { system: "You write compact, faithful summaries of coding conversations.", handle: S.handle, override: { maxTokens: 6000, thinking: "fast" } }
      );
      if (!String(summary || "").trim()) throw new Error("The summary came back empty");
      S.compact = { upto, summary: String(summary).trim(), at: Date.now() };
      S.rulesSent = new Set();
      S.used = 0;
      wait.remove();
      S.log.append(el("div", "ai-note ai-divider ai-compacted", "Earlier messages were summarized to keep the chat fast" + (auto ? " (the chat was getting long)" : "")));
      save();
      return true;
    } catch (err) {
      wait.remove();
      if (!S.handle?.stopped) toast("Could not summarize the chat: " + String(err?.message || err), "warn", 6000);
      return false;
    } finally {
      S.handle = null;
      setBusy(false);
      renderChips();
    }
  }

  function syncSend() {
    const b = S.sendBtn;
    if (!b) return;
    const waiting = S.busy && S.pending.size > 0;
    const state = waiting ? "wait" : S.busy ? "busy" : "idle";
    const label = waiting ? "Waiting" : S.busy ? "Stop" : "Send";
    if (b.dataset.state !== state) {
      b.dataset.state = state;
      b.replaceChildren(el("span", "ai-send-label", label));
      if (state === "busy") b.insertAdjacentHTML("afterbegin", icon("stop", 11));
    }
    b.classList.toggle("is-busy", state === "busy");
    b.classList.toggle("is-wait", state === "wait");
    b.disabled = state === "idle" && !S.input?.value.trim() && !window.app.aiAttach?.count();
    b.title = waiting ? "Answer the approval above · click to stop" : S.busy ? "Stop the answer (Esc)" : "Send (Enter)";
    b.setAttribute("aria-label", waiting ? "Stop (waiting for your approval)" : S.busy ? "Stop" : "Send");
  }

  function setBusy(on) {
    S.busy = on;
    S.host?.classList.toggle("is-busy", on);
    syncSend();
  }

  function attachmentNames(blocks) {
    if (!Array.isArray(blocks)) return [];
    const out = [];
    for (const b of blocks) {
      if (b.type === "image") out.push("image");
      else if (b.type === "text") {
        const m = b.text.match(/^<attached_file path="([^"]+)">/);
        if (m) out.push("@" + m[1]);
        else { const k = b.text.match(/^<attached_(terminal|git|problems)>/); if (k) out.push("@" + k[1]); }
      }
    }
    return out;
  }

  function userBubble(text, ctx, extra, at) {
    const box = el("div", "ai-msg ai-user");
    const bubble = el("div", "ai-bubble", text);
    if (at != null) {
      const row = el("div", "ai-user-row");
      const edit = actButton("rename", "Edit and send again", () => editAt(at));
      edit.classList.add("ai-edit-msg");
      row.append(edit, bubble);
      box.append(row);
    } else {
      box.append(bubble);
    }
    if (ctx) {
      const note = el("div", "ai-ctx");
      const m = ctx.match(/Active file: (\S+)/);
      const s = ctx.match(/Selected lines (\d+)–(\d+)/);
      note.textContent = [m ? m[1] : "", s ? "lines " + s[1] + "–" + s[2] : ""].filter(Boolean).join(" · ");
      if (note.textContent) box.append(note);
    }
    if (extra?.length) {
      const att = el("div", "ai-ctx ai-ctx-att");
      att.innerHTML = icon("paperclip", 11);
      att.append(el("span", null, extra.join(" · ")));
      box.append(att);
    }
    S.log.append(box);
    scrollDown(true);
  }

  function actButton(name, title, run) {
    const b = el("button", "ai-act");
    b.type = "button";
    b.title = title;
    b.innerHTML = icon(name, 12);
    b.addEventListener("click", (e) => { e.stopPropagation(); run(b); });
    return b;
  }

  const isPrompt = (m) => m?.role === "user" && (!!textOf(m).trim() || K().hasVoice(m.content));
  const voiceLabel = (seconds) => "Voice message" + (seconds ? " · " + Math.floor(seconds / 60) + ":" + String(Math.round(seconds % 60)).padStart(2, "0") : "");
  const directVoice = () => AI().settings().kind === "gemini" && !S.pending.size;
  const VOICE_NOTE = "The user's message is the attached voice recording. Listen to it and answer what they said, in the language they spoke.";

  function turnEnd(at) {
    for (let i = at + 1; i < S.messages.length; i++) if (isPrompt(S.messages[i])) return i;
    return S.messages.length;
  }

  function answerText(at) {
    const out = [];
    for (let i = at + 1; i < turnEnd(at); i++) {
      const m = S.messages[i];
      if (m.role === "assistant" && Array.isArray(m.content)) for (const b of m.content) if (b.type === "text" && b.text.trim()) out.push(b.text.trim());
    }
    return out.join("\n\n");
  }

  function turnActions(at) {
    if (!S.log || at == null || !isPrompt(S.messages[at]) || S.messages.length <= at + 1) return;
    S.log.querySelector('.ai-actions[data-at="' + at + '"]')?.remove();
    const last = turnEnd(at) === S.messages.length;
    if (last) for (const r of S.log.querySelectorAll(".ai-act-regen")) r.remove();
    const row = el("div", "ai-actions");
    row.dataset.at = String(at);
    const text = answerText(at);
    if (text) {
      row.append(actButton("copy", "Copy the answer", (b) => {
        navigator.clipboard.writeText(text).then(() => {
          b.innerHTML = icon("check", 12);
          setTimeout(() => (b.innerHTML = icon("copy", 12)), 1200);
        }).catch(() => toast("Could not reach the clipboard", "err"));
      }));
    }
    if (text && window.app.aiSpeak && cfg().aiReadAloud !== "off") {
      const id = "turn-" + at;
      const say = actButton("speaker", "Read aloud", () => {
        if (window.app.aiSpeak.speaking(id)) window.app.aiSpeak.stop();
        else window.app.aiSpeak.speak(answerText(at), id);
      });
      say.classList.add("ai-act-speak");
      say.dataset.speak = id;
      paintSpeak(say);
      row.append(say);
    }
    if (last && S.planTurn === at && mode() === "plan" && !S.busy) {
      const go = el("button", "ai-plan-go", "Approve plan");
      go.type = "button";
      go.title = "Carry out this plan. File changes go ahead; commands still ask. To change the plan, just write what you want different.";
      go.addEventListener("click", () => approvePlan());
      row.prepend(go);
    }
    if (S.sets.some((set) => set.at > at && !set.reverted && set.changes.length)) {
      const back = actButton("history", "Rewind files to before this answer (undoes this and every later change)", () => rewind(at));
      back.classList.add("ai-act-rewind");
      row.append(back);
    }
    if (text && mode() !== "plan") {
      const other = actButton("opinion", "Second opinion from another model", (b) => secondOpinion(at, b));
      other.classList.add("ai-act-opinion");
      row.append(other);
    }
    if (last) {
      const regen = actButton("rotate", "Answer again", () => regenerate(at));
      regen.classList.add("ai-act-regen");
      row.append(regen);
    }
    if (!row.childNodes.length) return;
    S.log.append(row);
    scrollDown();
  }

  function paintSpeak(b) {
    const on = window.app.aiSpeak?.speaking(b.dataset.speak);
    b.innerHTML = icon(on ? "stop" : "speaker", on ? 10 : 12);
    b.title = on ? "Stop reading" : "Read aloud";
    b.classList.toggle("is-on", !!on);
  }

  window.app.aiSpeak?.on(() => { for (const b of document.querySelectorAll("#panel-ai .ai-act-speak")) paintSpeak(b); });

  async function secondOpinion(at, btn) {
    const cur = AI().settings().provider;
    const list = (await AI().providers().catch(() => [])).filter((p) => p.id !== cur && (!p.needs_key || p.has_key) && AI().modelOf(p.id));
    if (!list.length) { toast("Connect another model in AI → Models to get a second opinion", "info", 5000); return; }
    window.app.aiConnect.pop(btn, "Ask another model", (ui) => {
      for (const p of list) ui.item({ label: p.name, note: AI().shortModel(p.id, AI().modelOf(p.id)) || AI().modelOf(p.id), logo: window.app.aiConnect.logo(p.id, 16), run: () => askOther(at, p) });
    });
  }

  async function askOther(at, p) {
    const question = textOf(S.messages[at] || { content: "" });
    const answer = answerText(at);
    if (!answer) return;
    const model = AI().modelOf(p.id);
    const box = el("div", "ai-second");
    const head = el("div", "ai-second-head");
    head.innerHTML = icon("opinion", 12);
    head.append(el("span", null, "Second opinion · " + p.name + " · " + (AI().shortModel(p.id, model) || model)));
    const close = actButton("x", "Close", () => { handle.stopped = true; AI().cancel(handle.id); box.remove(); });
    head.append(el("span", "ai-spacer"), close);
    const body = el("div", "ai-text");
    const wait = el("div", "ai-wait");
    const dots = el("span", "ai-wait-dots");
    dots.append(el("i"), el("i"), el("i"));
    wait.append(dots, el("span", "ai-wait-text", "Asking " + p.name + "…"));
    body.append(wait);
    box.append(head, body);
    const anchor = S.log.querySelector('.ai-actions[data-at="' + at + '"]');
    if (anchor) anchor.after(box); else S.log.append(box);
    box.scrollIntoView({ block: "nearest" });
    const handle = { id: null, stopped: false };
    const override = p.id === "ollama" ? { provider: "ollama", ollamaModel: model } : { provider: p.id, model };
    try {
      const text = await AI().complete(
        "A user asked a question and another AI assistant answered it. Check the answer: say briefly what is right, what is wrong or missing, and whether there is a better approach. Be concrete, and reply in the user's language.\n\n<question>\n" + question.slice(0, 20000) + "\n</question>\n\n<answer>\n" + answer.slice(0, 40000) + "\n</answer>",
        { system: "You are a careful senior engineer giving a second opinion on another assistant's answer.", handle, override: { ...override, maxTokens: 4000, thinking: "fast" }, onText: (t) => renderMarkdown(body, t) }
      );
      if (handle.stopped) return;
      renderMarkdown(body, text || "(no answer)");
    } catch (err) {
      if (handle.stopped) return;
      body.replaceChildren(el("div", "ai-tool-err", String(err?.message || err)));
    }
  }

  async function approvePlan() {
    if (S.busy) return;
    S.planApproved = true;
    S.planTurn = null;
    for (const b of S.log?.querySelectorAll(".ai-plan-go") || []) b.remove();
    await send("The plan is approved. Carry it out now, step by step, and check your work when you can.", { display: "Approve plan" });
  }

  async function dropAfter(at, question) {
    const live = S.sets.filter((set) => set.at > at && !set.reverted && set.changes.length);
    const later = turnEnd(at) < S.messages.length;
    if (live.length || later) {
      const why = (later ? "The messages after it are removed from the chat. " : "") + (live.length ? "Files the assistant changed after it stay as they are now; use Revert first if you want them back." : "");
      if (!(await window.ui.confirm?.(question + " " + why, "Continue"))) return false;
    }
    S.sets = S.sets.filter((set) => set.at <= at);
    if (S.compact && S.compact.upto > at) S.compact = null;
    S.used = 0;
    return true;
  }

  async function regenerate(at) {
    if (S.busy || !isPrompt(S.messages[at])) return;
    if (!(await dropAfter(at + 1, "Answer this message again?"))) return;
    S.messages = S.messages.slice(0, at + 1);
    replay();
    S.turnAt = at;
    await loop();
  }

  async function editAt(at) {
    if (S.busy || !isPrompt(S.messages[at])) return;
    if (K().hasVoice(S.messages[at].content) && !textOf(S.messages[at]).trim()) { toast("A voice message cannot be edited; use Answer again or record a new one", "info", 4000); return; }
    if (!(await dropAfter(at, "Edit this message?"))) return;
    const text = textOf(S.messages[at]);
    S.messages = S.messages.slice(0, at);
    replay();
    syncNew();
    save();
    if (S.input) {
      S.input.value = text;
      S.input.dispatchEvent(new Event("input"));
      S.input.focus();
      S.input.setSelectionRange(text.length, text.length);
    }
  }

  function errorBox(message, retry) {
    const box = el("div", "ai-error");
    box.append(el("span", null, message));
    if (retry) {
      const b = el("button", "gh-btn", "Try again");
      b.type = "button";
      b.addEventListener("click", () => { box.remove(); retry(); });
      box.append(b);
    }
    S.log.append(box);
    scrollDown(true);
  }

  const RULED_TOOLS = new Set(["read_file", "edit_file", "write_file", "read_notebook", "edit_notebook"]);

  async function runTool(block, view, res) {
    const card = view.cards.get(block.id) || toolCard(block);
    if (!view.cards.has(block.id)) view.box.append(card.el);
    const result = (text, isError) => ({ type: "tool_result", tool_use_id: block.id, content: String(text), ...(isError ? { is_error: true } : {}) });
    if (S.stop) { card.status("err", "Stopped"); return result("Stopped by the user before this ran.", true); }
    if (res.stop_reason === "max_tokens") { card.status("err", "Cut off"); return result("Your output hit the length limit before this tool call was complete, so it did not run. Split the work into smaller steps.", true); }
    if (mode() === "chat") { card.status("err", "Chat only"); return result("The chat is in Chat only mode, so tools are switched off. Answer in text instead; the user can switch the mode if they want you to act.", true); }
    if (res.invalid?.[block.id] != null) { card.status("err", "Bad input"); return result(JSON.stringify({ INVALID_JSON: res.invalid[block.id].slice(0, 2000) }), true); }
    let p;
    try { p = await T().plan(block.name, block.input || {}); }
    catch (err) { window.app.aiLive?.close(); card.status("err", "Failed"); card.body.append(el("div", "ai-tool-err", err.message)); return result(err.message, true); }
    if (mode() === "plan" && !S.planApproved && !((T().readOnly(block.name) || p.kind === "read") && block.name !== "remember" && block.name !== "forget")) {
      window.app.aiLive?.close();
      card.status("err", "Waits for the plan");
      return result("Plan first mode: nothing may change before the user approves your plan, so this did not run. Do not call it again now. Answer with a short numbered plan of the files you would change and the commands you would run; the user approves it, and then you carry it out.", true);
    }

    if (p.kind === "edit" && p.after != null) {
      const d = diffView(p.before, p.after);
      card.body.append(d.box);
      card.setWhat(T().rel(p.path) + (p.before == null ? "  new file" : "  +" + d.added + " −" + d.removed));
    } else if (p.kind === "edit") {
      card.setWhat(p.title);
    } else if (p.kind === "command") {
      const cmd = el("div", "ai-cmd", (block.name === "run_command" || block.name === "run_in_terminal" ? "$ " : "") + p.command);
      card.body.append(cmd);
    }

    const hook = await window.app.aiHooks?.gate(block.name, p, block.input || {}, { conversation: S.chatId }).catch(() => null);
    if (hook?.permission === "deny") {
      window.app.aiLive?.close();
      card.status("err", "Blocked");
      card.body.append(el("div", "ai-tool-err", "Blocked by a project hook: " + (hook.userMessage || "no reason given")));
      card.open(true);
      return result(hook.agentMessage || "A project hook blocked this.", true);
    }
    if (hook?.permission === "ask" && hook.userMessage) card.body.append(el("div", "ai-note", "A project hook asks you to check this: " + hook.userMessage));
    if (hook?.permission === "ask" || (T().needsApproval(p, permMode()) && !isAllowed(p) && !coveredByYesAll(p))) {
      const ok = await approval(card, p);
      if (!ok && S.stop) { window.app.aiLive?.close(); card.status("err", "Stopped"); card.open(false); return result("Stopped by the user.", true); }
      if (!ok) { window.app.aiLive?.close(); card.status("err", "Declined"); card.open(false); return result("The user declined this action.", true); }
      if (S.stop) { window.app.aiLive?.close(); card.status("err", "Stopped"); return result("Stopped by the user.", true); }
    }
    card.status("running", "Running…");
    try {
      const r = await T().execute(block.name, block.input || {}, p, { stopped: () => S.stop, onRunning: (id) => { S.shellId = id; }, onFolder: (root) => { S.root = root; }, onWrote: (path) => follow(path, path === p.path ? { before: p.before, after: p.after } : {}) });
      S.shellId = null;
      if (p.kind === "edit") { K().recordChange(S.changes, block.name, p); window.app.aiReview?.track(block.name, p); S.edits = (S.edits || 0) + 1; }
      if (RULED_TOOLS.has(block.name) && !r.failed && typeof r.text === "string") r.text += window.app.aiRules?.attach([p.path || T().resolve(block.input?.path || "")], S.rulesSent) || "";
      const after = await window.app.aiHooks?.afterTool(block.name, block.input || {}, p, r, { conversation: S.chatId }).catch(() => null);
      if (after?.changed && typeof r.text === "string") r.text += "\nA project hook changed the file after your edit (for example a formatter). Read it again before you edit it further.";
      if (r.output != null && (block.name === "run_command" || block.name === "git")) {
        const pre = el("pre", "ai-out", r.output || "(no output)");
        card.body.append(pre);
        if (r.failed) card.open(true);
      }
      if (block.name === "read_file" || block.name === "search" || block.name === "list_files") card.body.replaceChildren();
      card.status(r.failed ? "err" : "ok", r.status || (r.count != null ? r.count + (r.count === 1 ? " result" : " results") : r.failed ? "Failed" : "Done"));
      if (r.image) {
        const shot = el("img", "ai-shot");
        shot.src = "data:" + r.image.media + ";base64," + r.image.data;
        shot.alt = r.text;
        card.body.replaceChildren(shot);
        return { type: "tool_result", tool_use_id: block.id, content: [{ type: "text", text: String(r.text) }, { type: "image", source: { type: "base64", media_type: r.image.media, data: r.image.data } }] };
      }
      return result(r.text, false);
    } catch (err) {
      S.shellId = null;
      window.app.aiLive?.close();
      card.status("err", "Failed");
      card.body.append(el("div", "ai-tool-err", String(err?.message || err)));
      return result(String(err?.message || err), true);
    }
  }

  function budgetAsk(spent, budget) {
    return new Promise((resolve) => {
      const box = el("div", "ai-budget");
      box.append(el("div", "ai-budget-text", "This answer has cost about " + AI().money(spent) + " so far, over your budget of " + AI().money(budget) + " per answer. Go on?"));
      const btns = el("div", "ai-task-ask-btns");
      const no = el("button", "modal-btn", "Stop here");
      const yes = el("button", "modal-btn primary", "Continue");
      no.type = yes.type = "button";
      btns.append(no, yes);
      box.append(btns);
      S.log.append(box);
      scrollDown(true);
      window.app.sound?.play?.("warn");
      const entry = {
        decide: (v) => {
          S.pending.delete(entry);
          box.classList.add("is-done");
          btns.replaceChildren(el("span", "ai-note", v ? "Going on" : "Stopped"));
          resolve(v);
        },
      };
      S.pending.add(entry);
      no.addEventListener("click", () => entry.decide(false));
      yes.addEventListener("click", () => entry.decide(true));
    });
  }

  async function verifyTurn(round) {
    const V = window.app.aiVerify;
    if (!V?.enabled() || !S.root || !V.trusted()) return null;
    const checks = await V.detect(S.root).catch(() => []);
    if (!checks.length || S.stop) return null;
    const entry = { at: S.messages.length, round, checks: checks.map((c) => ({ name: c.name, command: c.command })), results: [], running: true, final: false };
    const card = V.card(entry);
    S.log.append(card.el);
    scrollDown(true);
    const results = await V.run(S.root, checks, {
      stopped: () => S.stop,
      onRunning: (id) => { S.shellId = id; },
      onResult: (r) => { entry.results = entry.results.concat(r); card.set(entry); scrollDown(); },
    });
    S.shellId = null;
    entry.running = false;
    entry.results = results;
    const failed = results.some((r) => !r.ok);
    entry.final = failed && round >= V.MAX_ROUNDS;
    if (S.stop) { entry.final = true; }
    card.set(entry);
    S.checks.push({ at: entry.at, round, checks: entry.checks, results: results.map((r) => ({ ...r, output: r.ok ? "" : r.output })), final: entry.final });
    scrollDown(true);
    if (S.stop) return null;
    return { failed, report: V.report(results, round) };
  }

  async function loop() {
    const startedAt = Date.now();
    setBusy(true);
    S.stop = false;
    S.yesAll = false;
    S.changes = [];
    S.lastError = null;
    const chatOnly = mode() === "chat";
    const planning = mode() === "plan" && !S.planApproved;
    if (planning) S.planTurn = S.turnAt;
    const system = await AI().buildSystem(S.root, { chatOnly });
    let verifyRound = 0;
    let turnCost = 0;
    let budgetSteps = 1;
    S.edits = 0;
    let verifiedEdits = 0;
    const planNote = planning ? "\n\nPlan first mode: the user wants a plan before any change. Look around with the read-only tools you have, then answer with a short numbered plan: which files you would change and how, and which commands you would run. Do not try to make changes now: in this mode you only have read-only tools, and any call that would change a file or run a command is refused. The user approves the plan first, and then you carry it out." : "";
    try {
      if (S.stop) { S.log.append(el("div", "ai-note", "Stopped")); return; }
      for (let step = 0; step < MAX_STEPS; step++) {
        const view = assistantView(S.log);
        view.waiting(step === 0 ? "Thinking…" : "Working…");
        S.handle = { id: null, stopped: false };
        let res;
        try {
          const history = apiMessages();
          const tools = chatOnly && !history.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "tool_use")) ? [] : planning ? T().TOOLS.filter((x) => T().readOnly(x.name) && x.name !== "remember" && x.name !== "forget") : T().TOOLS;
          res = await AI().turn({ system: system + planNote, messages: history, tools, onEvent: (e) => view.event(e), onRetry: (info) => view.retry(info), handle: S.handle, ...(S.autoPick ? { override: { model: S.autoPick.model } } : {}) });
        } catch (err) {
          view.finish();
          if (S.stop || err instanceof AI().StopError || err?.message === "Stopped") {
            view.box.append(el("div", "ai-note", "Stopped"));
            return;
          }
          if (!view.box.childNodes.length) view.box.remove();
          S.lastError = err;
          errorBox(String(err?.message || err), () => loop());
          window.app.sound?.play?.("err");
          return;
        }
        S.messages.push({ role: "assistant", content: res.content });
        turnCost += AI().cost(res.model, res.usage) || 0;
        view.finish(res);
        if (res.stop_reason === "refusal") {
          view.box.append(el("div", "ai-note", "Claude declined to continue with this request" + (res.stop_details?.explanation ? ": " + res.stop_details.explanation : "") + "."));
          return;
        }
        if (res.stop_reason === "pause_turn") continue;
        const uses = res.content.filter((b) => b.type === "tool_use");
        if (!uses.length) {
          if (res.stop_reason === "max_tokens") view.box.append(el("div", "ai-note", "The answer was cut off at the length limit."));
          if (S.edits > verifiedEdits && res.stop_reason !== "max_tokens" && !S.stop) {
            verifiedEdits = S.edits;
            verifyRound++;
            const v = await verifyTurn(verifyRound);
            if (v?.failed && verifyRound < window.app.aiVerify.MAX_ROUNDS && !S.stop) {
              S.messages.push({ role: "user", content: [{ type: "text", text: "<cooper_note>\n" + v.report + "\n</cooper_note>" }] });
              continue;
            }
          }
          return;
        }
        const results = [];
        for (const u of uses) results.push(await runTool(u, view, res));
        S.messages.push({ role: "user", content: results });
        if (S.stop) { view.box.append(el("div", "ai-note", "Stopped")); return; }
        const budget = window.app.aiCost?.budget() || 0;
        if (budget > 0 && turnCost >= budget * budgetSteps && step < MAX_STEPS - 1) {
          if (!(await budgetAsk(turnCost, budget))) { S.log.append(el("div", "ai-note", "Stopped at your budget per answer · send a message to let it go on")); return; }
          budgetSteps++;
        }
        if (step === MAX_STEPS - 1) view.box.append(el("div", "ai-note", "Paused after " + MAX_STEPS + " steps · send a message to let it continue."));
      }
    } finally {
      S.handle = null;
      if (S.changes.length) {
        const set = { at: S.messages.length, changes: S.changes, reverted: false };
        S.sets.push(set);
        const box = renderChanges(set);
        S.changes = [];
        if (window.app.aiReviewer?.enabled() && !S.stop && !S.lastError) secondReview(set, box, S.turnAt != null ? textOf(S.messages[S.turnAt] || {}) : "");
      }
      setBusy(false);
      if (Date.now() - startedAt > 15000 && S.turnAt != null) {
        const said = answerText(S.turnAt);
        K().notify(S.lastError ? "The assistant stopped with an error" : "The assistant has finished", S.lastError ? String(S.lastError.message || S.lastError) : said || "Your answer is ready in Cooper.");
      }
      if (S.planApproved && S.planTurn == null && !S.pending.size) S.planApproved = false;
      renderChips();
      const status = S.lastError ? "error" : S.stop ? "aborted" : "completed";
      window.app.aiHooks?.run("stop", { status, loop_count: S.hookLoops || 0 }, { conversation: S.chatId }).then((h) => {
        if (h?.followup && status === "completed" && (S.hookLoops || 0) < 5 && !S.busy) {
          S.hookLoops = (S.hookLoops || 0) + 1;
          send(h.followup, { fromHook: true, display: "From a project hook: " + h.followup });
        }
      }).catch(() => {});
      turnActions(S.turnAt);
      syncRewind();
      if (cfg().aiReadAloud === "always" && !H.on && !S.stop && !S.lastError && S.turnAt != null && window.app.aiSpeak) {
        const said = answerText(S.turnAt);
        if (said) window.app.aiSpeak.speak(said, "turn-" + S.turnAt);
      }
      save();
    }
  }

  const textOf = (m) => K().textOf(m.content);

  function chatTitle() {
    const first = S.messages.find((m) => isPrompt(m));
    const t = first ? (textOf(first).replace(/\s+/g, " ").trim() || "Voice message") : "Chat";
    return t.length > 70 ? t.slice(0, 68) + "…" : t;
  }

  let saving = Promise.resolve();
  function save() {
    if (!S.messages.length) return saving;
    if (!S.chatId) {
      S.chatId = "c-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      S.created = Date.now();
    }
    const chat = { id: S.chatId, title: chatTitle(), provider: S.provider || AI().settings().provider, model: AI().settings().model, root: S.root, created: S.created, updated: Date.now(), cost: S.cost || 0, messages: S.messages, sets: S.sets, checks: S.checks, compact: S.compact, agent: S.agent || "", acpSession: (S.acp && S.acp.agent === S.agent ? S.acp.id : S.acpResume?.agent === S.agent ? S.acpResume.id : "") || "" };
    let json = JSON.stringify(chat);
    if (json.length > 20_000_000) {
      for (const set of S.sets) for (const c of set.changes) { delete c.before; delete c.after; c.lost = true; }
      json = JSON.stringify({ ...chat, sets: S.sets });
    }
    const root = S.root || "";
    saving = saving.then(() => invoke("ai_chat_save", { root, chat: json })).catch((err) => console.warn("[Cooper] chat save:", err));
    return saving;
  }

  let historySheet = null;

  function closeHistory() {
    if (!historySheet) return;
    historySheet.parentElement?.classList.remove("has-sheet");
    S.head?.querySelector(".ai-hist")?.classList.remove("is-on");
    historySheet.remove();
    historySheet = null;
  }

  function ago(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + " min ago";
    if (s < 86400) return Math.floor(s / 3600) + " h ago";
    if (s < 86400 * 7) return Math.floor(s / 86400) + " d ago";
    return new Date(ms).toLocaleDateString();
  }

  async function showHistory() {
    open();
    window.app.aiConnect?.close?.();
    if (historySheet) { closeHistory(); return; }
    const wrap = S.host.querySelector(".ai");
    const sheet = el("div", "ai-sheet ai-history");
    const head = el("div", "ai-sheet-head");
    const back = el("button", "icon-btn");
    back.type = "button";
    back.title = "Back to the chat";
    back.innerHTML = icon("chev-left", 14);
    back.addEventListener("click", closeHistory);
    const root = ex()?.root?.() || "";
    const memBtn = el("button", "ai-head-btn ai-memory-btn");
    memBtn.type = "button";
    memBtn.innerHTML = icon("sparkles", 12);
    memBtn.append(el("span", null, "Memory"));
    memBtn.title = "What the assistant remembers between chats";
    memBtn.addEventListener("click", () => { closeHistory(); window.app.aiMemory?.show(); });
    head.append(back, el("span", "ai-sheet-title", "Chat history"), el("span", "ai-sheet-sub", root ? root.split(/[\\/]/).pop() : "No folder"), el("span", "ai-spacer"), memBtn);
    const body = el("div", "ai-sheet-body");
    body.append(el("div", "ai-note", "Loading…"));
    sheet.append(head, body);
    wrap.append(sheet);
    wrap.classList.add("has-sheet");
    S.head?.querySelector(".ai-hist")?.classList.add("is-on");
    historySheet = sheet;
    await saving;
    let list = [];
    try { list = await invoke("ai_chat_list", { root }); } catch (err) { body.replaceChildren(el("div", "ai-tool-err", String(err?.message || err))); return; }
    if (historySheet !== sheet) return;
    body.replaceChildren();
    if (!list.length) {
      body.append(el("div", "ai-empty-text ai-hist-empty", "No saved chats for this project yet. Chats are saved here automatically."));
      return;
    }
    for (const c of list) {
      const row = el("div", "ai-hist-row" + (c.id === S.chatId ? " is-current" : ""));
      const text = el("div", "ai-hist-text");
      text.append(el("div", "ai-hist-title", c.title || "Chat"));
      text.append(el("div", "ai-hist-meta", [AI().providerName(c.provider), AI().shortModel(c.provider, c.model), ago(c.updated), c.count + " messages"].filter(Boolean).join(" · ")));
      const del = el("button", "icon-btn ai-hist-del");
      del.type = "button";
      del.title = "Delete this chat";
      del.innerHTML = icon("trash", 12);
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!(await window.ui.confirm?.("Delete the chat “" + (c.title || "Chat") + "”?", "Delete"))) return;
        await invoke("ai_chat_delete", { root, id: c.id }).catch(() => {});
        if (c.id === S.chatId) S.chatId = null;
        row.remove();
        if (!body.querySelector(".ai-hist-row")) body.append(el("div", "ai-empty-text ai-hist-empty", "No saved chats for this project yet."));
      });
      row.append(text, del);
      row.addEventListener("click", () => loadChat(root, c.id));
      body.append(row);
    }
  }

  async function loadChat(root, id) {
    if (S.busy) { toast("Wait until the assistant has finished", "info"); return false; }
    let chat;
    try { chat = JSON.parse(await invoke("ai_chat_load", { root, id })); }
    catch (err) { toast(String(err?.message || err), "err"); return false; }
    if (S.messages.length && S.chatId !== chat.id) await save();
    window.app.aiSpeak?.stop();
    S.messages = chat.messages || [];
    S.sets = chat.sets || [];
    S.checks = chat.checks || [];
    S.compact = chat.compact || null;
    S.used = 0;
    S.turnAt = null;
    S.planTurn = null;
    S.planApproved = false;
    S.chatId = chat.id;
    S.created = chat.created || Date.now();
    S.root = chat.root ?? (root || null);
    S.provider = chat.provider || AI().settings().provider;
    S.note = "";
    S.rulesSent = new Set();
    S.cost = chat.cost || 0;
    S.acp = null;
    S.acpView = null;
    S.agent = chat.agent || "";
    S.acpResume = chat.agent && chat.acpSession ? { agent: chat.agent, id: chat.acpSession } : null;
    if (S.agent !== (cfg().aiAgent || "") && (!S.agent || window.app.acp?.agent?.(S.agent))) {
      window.app.updateConfig("aiAgent", S.agent);
      refreshHead();
    }
    closeHistory();
    if (!S.agent && S.provider !== AI().settings().provider) {
      const ready = await AI().readiness(S.provider).catch(() => ({ ok: false }));
      if (ready.ok) AI().setProvider(S.provider);
    }
    replay();
    syncNew();
    return true;
  }

  const KEEP_SHOWN = 80;

  function foldOld(log) {
    let opened = 0;
    const fold = () => {
      const items = [...log.children].filter((n) => !n.classList.contains("ai-earlier"));
      if (items.length < opened) opened = 0;
      const limit = Math.max(opened, KEEP_SHOWN);
      let more = log.querySelector(":scope > .ai-earlier");
      if (items.length <= limit + 20) {
        if (more && !items.some((n) => n.classList.contains("ai-folded"))) more.remove();
        return;
      }
      const cut = items.length - KEEP_SHOWN;
      items.forEach((n, i) => n.classList.toggle("ai-folded", i < cut));
      if (!more) {
        more = el("button", "ai-earlier");
        more.type = "button";
        more.addEventListener("click", () => {
          opened = [...log.children].filter((n) => !n.classList.contains("ai-earlier")).length;
          for (const n of log.querySelectorAll(":scope > .ai-folded")) n.classList.remove("ai-folded");
          more.remove();
        });
      }
      more.textContent = "Show " + cut + " earlier " + (cut === 1 ? "item" : "items");
      if (log.firstElementChild !== more) log.prepend(more);
    };
    new MutationObserver(fold).observe(log, { childList: true });
  }

  function replay() {
    S.log.replaceChildren();
    const cards = new Map();
    const setsAt = new Map();
    for (const set of S.sets) setsAt.set(set.at, (setsAt.get(set.at) || []).concat(set));
    const checksAt = new Map();
    for (const c of S.checks || []) checksAt.set(c.at, (checksAt.get(c.at) || []).concat(c));
    let prompt = null;
    S.messages.forEach((m, i) => {
      if (m.role === "user") {
        const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
        for (const r of blocks.filter((b) => b.type === "tool_result")) {
          const card = cards.get(r.tool_use_id);
          if (!card) continue;
          const text = typeof r.content === "string" ? r.content : "";
          card.status(r.is_error ? "err" : "ok", r.is_error ? (/declined/i.test(text) ? "Declined" : /stopped/i.test(text) ? "Stopped" : "Failed") : "Done");
        }
        const voiced = K().hasVoice(blocks);
        const shown = textOf(m) || (voiced ? voiceLabel(Number((/seconds="([\d.]+)"/.exec(blocks.find((b) => b.type === "text" && b.text.startsWith("<voice_note"))?.text || "") || [])[1]) || 0) : "");
        if (shown.trim()) {
          if (prompt != null) turnActions(prompt);
          prompt = i;
          const ctx = blocks.find((b) => b.type === "text" && b.text.startsWith("<editor_context>"));
          userBubble(shown, ctx?.text || "", attachmentNames(blocks), i);
        }
      } else if (Array.isArray(m.content)) {
        const view = assistantView(S.log);
        m.content.forEach((b, idx) => {
          view.event({ type: "block_start", index: idx, block: b });
          if (b.type === "text") view.event({ type: "text", index: idx, block: b, text: b.text });
          view.event({ type: "block_stop", index: idx, block: b });
        });
        view.finish();
        for (const [id, card] of view.cards) { card.status("ok", "Done"); cards.set(id, card); }
      }
      for (const c of checksAt.get(i + 1) || []) if (window.app.aiVerify) S.log.append(window.app.aiVerify.card({ ...c, running: false }).el);
      for (const set of setsAt.get(i + 1) || []) renderChanges(set);
      if (S.compact && S.compact.upto === i + 1) S.log.append(el("div", "ai-note ai-divider ai-compacted", "Earlier messages were summarized to keep the chat fast"));
    });
    if (prompt != null) turnActions(prompt);
    if (!S.messages.length) emptyState();
    scrollDown(true);
  }

  function lineCounts(before, after) {
    const a = before == null ? [] : splitLines(before);
    const b = after == null ? [] : splitLines(after);
    const hunks = window.app.gitGutter?.diff ? window.app.gitGutter.diff(a, b) : [{ al: a.length, bl: b.length }];
    return hunks.reduce((acc, h) => ({ added: acc.added + h.bl, removed: acc.removed + h.al }), { added: 0, removed: 0 });
  }

  function changeLabel(c) {
    if (c.type === "rename") return { name: T().rel(c.from) + " → " + T().rel(c.to), tag: "renamed" };
    if (c.deleted) return { name: T().rel(c.path), tag: c.before === null ? "created and deleted" : "deleted" };
    if (c.before === null) return { name: T().rel(c.path), tag: "new · " + splitLines(c.after).length + " lines" };
    const n = lineCounts(c.before, c.after);
    return { name: T().rel(c.path), tag: "+" + n.added + " −" + n.removed };
  }

  function renderChanges(set, container = S.log) {
    const files = set.changes.length;
    const box = el("div", "ai-changes" + (set.reverted ? " is-reverted" : ""));
    const head = el("div", "ai-changes-head");
    const ic = el("i", "ic");
    ic.innerHTML = icon("files", 13);
    const title = el("span", "ai-changes-title", (set.reverted ? "Reverted " : "Changed ") + files + (files === 1 ? " file" : " files"));
    const review = el("button", "ai-head-btn", "Review");
    const revert = el("button", "ai-head-btn ai-revert", set.reverted ? "Reverted" : "Revert");
    review.type = revert.type = "button";
    revert.disabled = !!set.reverted || set.changes.some((c) => c.lost);
    if (set.changes.some((c) => c.lost)) revert.title = "This chat was too large to keep the old file contents";
    const acceptAll = el("button", "ai-head-btn", "Accept all");
    acceptAll.type = "button";
    acceptAll.title = "Keep every change from this answer that is still waiting for review";
    acceptAll.style.display = "none";
    head.append(ic, title, el("span", "ai-spacer"), review, acceptAll, revert);
    const list = el("div", "ai-changes-list");
    const reviewRows = [];
    for (const c of set.changes) {
      const l = changeLabel(c);
      const row = el("div", "ai-changes-row");
      const name = el("span", "ai-changes-name", l.name);
      name.title = c.path || c.from;
      row.append(name, el("span", "ai-changes-tag" + (c.deleted ? " is-del" : c.before === null ? " is-new" : ""), l.tag));
      if (c.type === "file" && c.path && !c.deleted && !c.folder) {
        const rv = el("span", "ai-changes-review");
        rv.style.display = "none";
        row.append(rv);
        reviewRows.push({ path: c.path, rv });
      }
      if (c.path && !c.deleted) row.addEventListener("click", () => window.app.openFile?.(c.path));
      list.append(row);
    }
    let painting = 0;
    box.__review = async () => {
      const R = window.app.aiReview;
      const my = ++painting;
      let any = false;
      for (const r of reviewRows) {
        const n = R && !set.reverted ? await R.count(r.path).catch(() => 0) : 0;
        if (my !== painting) return;
        any = any || n > 0;
        r.rv.replaceChildren();
        r.rv.style.display = n > 0 ? "" : "none";
        const pending = el("span", "ai-changes-pending");
        pending.dataset.n = String(n);
        pending.title = n + (n === 1 ? " block is" : " blocks are") + " waiting for you to accept or reject it in the editor";
        if (n > 0) r.rv.append(
          pending,
          reviewButton("undo", "Reject all of the AI's changes in this file", "is-reject", () => R.rejectFile(r.path)),
          reviewButton("check", "Accept all of the AI's changes in this file", "is-accept", () => R.acceptFile(r.path)),
        );
      }
      acceptAll.style.display = any ? "" : "none";
    };
    acceptAll.addEventListener("click", () => { for (const r of reviewRows) window.app.aiReview?.acceptFile(r.path); });
    if (set.review) paintSecondReview(box, set);
    box.__review();
    const diffs = el("div", "ai-changes-diffs");
    review.addEventListener("click", () => {
      if (!diffs.childNodes.length) {
        for (const c of set.changes) {
          if (c.type !== "file" || c.lost || typeof c.after !== "string") continue;
          diffs.append(el("div", "ai-changes-file", T().rel(c.path)), diffView(c.before, c.after).box);
        }
        if (!diffs.childNodes.length) diffs.append(el("div", "ai-note", "Nothing to show here (renames and deletions only)."));
      }
      box.classList.toggle("is-open");
      review.textContent = box.classList.contains("is-open") ? "Hide" : "Review";
    });
    revert.addEventListener("click", () => revertSet(set, box, revert, title));
    box.append(head, list, diffs);
    container.append(box);
    scrollDown(true);
    return box;
  }

  async function secondReview(set, box, request) {
    set.review = { running: true };
    paintSecondReview(box, set);
    try {
      const r = await window.app.aiReviewer.review(set.changes, { request });
      set.review = r || null;
    } catch (err) {
      set.review = { error: String(err?.message || err) };
    }
    paintSecondReview(box, set);
    save();
  }

  function paintSecondReview(box, set) {
    box.querySelector(".ai-reviewer")?.remove();
    const r = set.review;
    if (!r) return;
    const wrap = el("div", "ai-reviewer" + (r.running ? " is-busy" : r.error ? " is-error" : r.findings?.length ? " has-findings" : " is-clean"));
    const head = el("div", "ai-reviewer-head");
    const ic = el("i", "ic");
    ic.innerHTML = icon("search", 12);
    const title = r.running ? "A second reviewer is reading these changes…"
      : r.error ? "The second reviewer could not finish: " + r.error.slice(0, 160)
        : r.findings.length ? "Second reviewer (" + r.reviewer + ") found " + r.findings.length + (r.findings.length === 1 ? " problem" : " problems")
          : "Second reviewer (" + r.reviewer + ") found no problems";
    head.append(ic, el("span", "ai-reviewer-title", title));
    wrap.append(head);
    if (r.findings?.length) {
      const list = el("div", "ai-reviewer-list");
      for (const f of r.findings) {
        const row = el("div", "ai-reviewer-row is-" + f.severity);
        row.append(el("span", "ai-reviewer-sev", f.severity === "bug" ? "bug" : "risk"), el("span", "ai-reviewer-where", f.file + (f.line ? ":" + f.line : "")), el("span", "ai-reviewer-msg", f.message));
        row.title = f.message;
        row.addEventListener("click", async () => {
          if (!f.path) return;
          try { await window.app.openFile?.(f.path); } catch (_) { return; }
          if (f.line && window.editor) { window.editor.setPosition({ lineNumber: f.line, column: 1 }); window.editor.revealLineInCenter(f.line); }
        });
        list.append(row);
      }
      const fix = el("button", "ai-head-btn ai-reviewer-fix", "Ask to fix");
      fix.type = "button";
      fix.addEventListener("click", () => send(window.app.aiReviewer.fixPrompt(r), { display: "Fix what the second reviewer found (" + r.findings.length + ")" }));
      wrap.append(list, fix);
    }
    box.append(wrap);
    scrollDown();
  }

  function reviewButton(name, title, cls, run) {
    const b = el("button", "ai-review-btn " + cls);
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = icon(name, 12).replace(/>\s+</g, "><");
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  async function revertSet(set, box, btn, title) {
    if (set.reverted || S.busy) { if (S.busy) toast("Wait until the assistant has finished", "info"); return; }
    const touched = [];
    for (const c of set.changes) {
      if (c.type !== "file" || typeof c.after !== "string") continue;
      const now = await T().current(c.path);
      if (now !== null && now !== c.after) touched.push(T().rel(c.path));
    }
    const question = touched.length
      ? "These files changed again after the assistant edited them: " + touched.join(", ") + ". Reverting puts them back to how they were before the assistant's changes, and your later edits to them are lost. Revert anyway?"
      : "Put " + set.changes.length + (set.changes.length === 1 ? " file" : " files") + " back to how they were before this answer?";
    if (!(await window.ui.confirm?.(question, "Revert"))) return;
    btn.disabled = true;
    btn.textContent = "Reverting…";
    const failed = [];
    for (const c of [...set.changes].reverse()) {
      try {
        if (c.type === "rename") await T().restore(c);
        else if (c.folder) throw new Error(T().rel(c.path) + " was a folder; restore it from the trash");
        else await T().restore({ path: c.path, before: c.before });
      } catch (err) {
        failed.push(String(err?.message || err));
      }
    }
    set.reverted = true;
    box.classList.add("is-reverted");
    btn.textContent = "Reverted";
    title.textContent = "Reverted " + set.changes.length + (set.changes.length === 1 ? " file" : " files");
    const names = set.changes.map((c) => (c.type === "rename" ? T().rel(c.from) : T().rel(c.path))).join(", ");
    S.note = (S.note ? S.note + "\n" : "") + "The user reverted your file changes from an earlier answer (" + names + "). Those files are back to how they were before that answer.";
    if (failed.length) {
      box.append(el("div", "ai-tool-err", failed.join("\n")));
      toast("Some changes could not be reverted", "warn", 5000);
    } else {
      toast("Changes reverted", "ok");
    }
    syncRewind();
    save();
  }

  function syncRewind() {
    for (const row of S.log?.querySelectorAll(".ai-actions") || []) {
      const at = Number(row.dataset.at);
      const need = S.sets.some((set) => set.at > at && !set.reverted && set.changes.length);
      const has = row.querySelector(".ai-act-rewind");
      if (need && !has) {
        const back = actButton("history", "Rewind files to before this answer (undoes this and every later change)", () => rewind(at));
        back.classList.add("ai-act-rewind");
        const before = row.querySelector(".ai-act-opinion, .ai-act-regen");
        if (before) row.insertBefore(back, before); else row.append(back);
      } else if (!need && has) {
        has.remove();
      }
    }
  }

  async function rewind(at) {
    if (S.busy) { toast("Wait until the assistant has finished", "info"); return; }
    const sets = S.sets.filter((set) => set.at > at && !set.reverted && set.changes.length).sort((a, b) => b.at - a.at);
    if (!sets.length) return;
    const files = new Set();
    const touched = new Set();
    for (const set of sets) {
      for (const c of set.changes) {
        files.add(c.type === "rename" ? T().rel(c.from) : T().rel(c.path));
        if (c.type === "file" && typeof c.after === "string") {
          const now = await T().current(c.path);
          if (now !== null && now !== c.after && !sets.some((later) => later.at > set.at && later.changes.some((x) => x.path === c.path))) touched.add(T().rel(c.path));
        }
      }
    }
    const question = "Rewind " + files.size + (files.size === 1 ? " file" : " files") + " to how they were before this answer? This undoes " + sets.length + (sets.length === 1 ? " answer's changes" : " answers' changes") + "." + (touched.size ? " These files were edited again later and those edits are lost too: " + [...touched].join(", ") + "." : "");
    if (!(await window.ui.confirm?.(question, "Rewind"))) return;
    const failed = [];
    for (const set of sets) {
      for (const c of [...set.changes].reverse()) {
        try {
          if (c.type === "rename") await T().restore(c);
          else if (c.folder) throw new Error(T().rel(c.path) + " was a folder; restore it from the trash");
          else await T().restore({ path: c.path, before: c.before });
        } catch (err) {
          failed.push(String(err?.message || err));
        }
      }
      set.reverted = true;
    }
    S.note = (S.note ? S.note + "\n" : "") + "The user rewound the files to how they were before an earlier answer (" + [...files].join(", ") + "). Later file changes from you are undone.";
    replay();
    save();
    if (failed.length) toast("Some files could not be rewound: " + failed[0], "warn", 6000);
    else toast("Files rewound", "ok");
  }

  async function createInstructions() {
    const root = ex()?.root?.();
    if (!root) { toast("Open a folder first", "info"); return; }
    const path = window.app.fsx.joinPath(root, "AGENTS.md");
    if (!(await window.app.fsx.exists(path).catch(() => false))) {
      const name = root.split(/[\\/]/).pop();
      await window.app.fsx.writeText(path, "# " + name + "\n\nNotes for AI assistants working in this project.\n\n## Code style\n\n- \n\n## How to run and test\n\n- \n\n## Things to avoid\n\n- \n");
      await window.app.refreshExplorer?.();
    }
    await window.app.openFile(path);
    refreshHead();
  }

  async function ensureReady() {
    await AI().checkModel?.(AI().settings().provider).catch?.(() => null);
    const s = AI().settings();
    const r = await AI().readiness(s.provider);
    if (r.ok) return true;
    if (r.why === "model") return !!(await window.app.aiConnect.pickModel(s.provider)) && (await AI().readiness()).ok;
    connections();
    return false;
  }

  function connections() {
    open();
    closeHistory();
    window.app.aiGuide?.close?.();
    window.app.aiConnect.show(S.host.querySelector(".ai"));
  }

  const sendingNow = () => !!S.sending && Date.now() - S.sending < 15000;

  async function send(text, opts = {}) {
    if (sendingNow()) return false;
    const mine = Date.now();
    S.sending = mine;
    try { return await sendNow(text, opts, mine); } finally { if (S.sending === mine) S.sending = 0; }
  }

  const typedSpecials = (text) => {
    for (const m of String(text || "").matchAll(/(^|\s)@(terminal|git|problems)(?=$|[\s.,;:!?)])/g)) window.app.aiAttach?.addSpecial?.(m[2]);
  };

  async function sendNow(text, opts = {}, mine = 0) {
    text = String(text || "").trim();
    if (!text || S.busy) return false;
    if (!opts.noContext) typedSpecials(text);
    open();
    await window.app.acp?.ready?.().catch(() => {});
    const agentId = activeAgent();
    if (!agentId && !(await ensureReady())) return false;
    const root = ex()?.root?.() || null;
    const s = AI().settings();
    if (S.messages.length && (root !== S.root || (!agentId && s.provider !== S.provider) || agentId !== (S.agent || ""))) {
      const note = agentId !== (S.agent || "") ? "New chat with " + (agentId ? window.app.acp.nameOf(agentId) : AI().modelLabel()) : s.provider !== S.provider ? "New chat with " + AI().modelLabel() : "";
      const keep = S.sending;
      newChat(true);
      S.sending = keep;
      if (note) S.log.append(el("div", "ai-note ai-divider", note));
    }
    S.root = root;
    S.provider = s.provider;
    S.agent = agentId;
    if (!opts.fromHook) S.hookLoops = 0;
    const lastCheck = (S.checks || [])[S.checks.length - 1];
    S.autoPick = window.app.aiCost?.pick(text, {
      plan: mode() === "plan" && !S.planApproved,
      attachments: window.app.aiAttach?.count?.() || 0,
      failedChecks: !!(lastCheck && lastCheck.final && lastCheck.results?.some((r) => !r.ok)),
    }) || null;
    const gate = await window.app.aiHooks?.run("beforeSubmitPrompt", { prompt: text, attachments: [] }, { conversation: S.chatId }).catch(() => null);
    if (mine && S.sending !== mine) return false;
    if (gate && (gate.continue === false || gate.permission === "deny")) {
      toast("A project hook stopped this message: " + (gate.userMessage || "no reason given"), "warn", 7000);
      return false;
    }
    S.log.querySelector(".ai-empty")?.remove();
    if (agentId) {
      const actx = opts.noContext ? "" : contextBlock();
      const aatt = window.app.aiAttach ? await window.app.aiAttach.take() : { blocks: [], names: [] };
      window.app.aiSpeak?.stop();
      const aat = S.messages.length;
      S.messages.push({ role: "user", content: text });
      syncNew();
      userBubble(opts.display || text, actx, aatt.names.map((n) => (/\.(png|jpe?g|gif|webp)$|^image/i.test(n) ? n : "@" + n)), aat);
      S.turnAt = aat;
      S.sending = 0;
      await acpTurn(agentId, text, actx, aatt.blocks);
      return true;
    }
    const over = AI().overLimit?.();
    if (over && AI().settings().provider === "claude" && !opts.noLimit) {
      const go = await window.ui.confirm?.("You have spent about " + AI().money(over.spent) + " on Claude today, over your daily limit of " + AI().money(over.limit) + ". Send anyway?", "Send anyway");
      if (!go) return false;
    }
    if (S.messages.length && contextUsed() > contextLimit() * COMPACT_AT) await compactNow(true);
    const ctx = opts.noContext ? "" : contextBlock();
    const parts = [];
    const reviewed = window.app.aiReview?.takeNote?.();
    if (reviewed) S.note = (S.note ? S.note + "\n" : "") + reviewed;
    if (S.note) { parts.push({ type: "text", text: "<cooper_note>\n" + S.note + "\n</cooper_note>" }); S.note = ""; }
    if (ctx) parts.push({ type: "text", text: ctx });
    const att = window.app.aiAttach ? await window.app.aiAttach.take() : { blocks: [], names: [] };
    if (mine && S.sending !== mine) return false;
    parts.push(...att.blocks);
    const ruled = window.app.aiRules?.attach([...(ctx ? [ex()?.active?.()] : []), ...(att.paths || [])], S.rulesSent);
    if (ruled) parts.push({ type: "text", text: ruled.trim() });
    if (opts.voice) parts.push({ type: "audio", source: { type: "base64", media_type: opts.voice.media || "audio/wav", data: opts.voice.audio } }, { type: "text", text: '<voice_note seconds="' + Math.round(opts.voice.seconds || 0) + '">' + VOICE_NOTE + "</voice_note>" });
    const content = opts.voice ? parts : parts.length ? [...parts, { type: "text", text }] : text;
    window.app.aiSpeak?.stop();
    if (window.app.aiWelcome?.isOpen()) { window.app.aiWelcome.close(); if (!cfg().aiWelcomeDone) window.app.updateConfig("aiWelcomeDone", true); }
    const at = S.messages.length;
    S.messages.push({ role: "user", content });
    syncNew();
    userBubble(opts.display || text, ctx, att.names.map((n) => (/\.(png|jpe?g|gif|webp)$|^image/i.test(n) ? n : "@" + n)), at);
    S.turnAt = at;
    S.sending = 0;
    await loop();
    return true;
  }

  async function background(text) {
    text = String(text || "").trim();
    if (!window.app.aiTasks) return false;
    typedSpecials(text);
    if (!text && !window.app.aiAttach?.count()) return false;
    if (!(await ensureReady())) return false;
    if (!text) text = "Please look at what I attached.";
    const cmd = window.app.aiCommands?.expand(text);
    const ctx = contextBlock();
    const parts = [];
    if (ctx) parts.push({ type: "text", text: ctx });
    const att = window.app.aiAttach ? await window.app.aiAttach.take() : { blocks: [] };
    parts.push(...att.blocks);
    const body = cmd ? cmd.prompt : text;
    const content = parts.length ? [...parts, { type: "text", text: body }] : body;
    return !!window.app.aiTasks.start(content, { title: text.length > 60 ? text.slice(0, 58) + "…" : text });
  }

  function stop() {
    S.sending = 0;
    if (!S.busy) return;
    S.stop = true;
    if (S.acpBusy && S.acp) {
      window.app.acp?.cancel(S.acp);
      for (const entry of [...S.pending]) entry.decide(null);
      return;
    }
    if (S.handle) { S.handle.stopped = true; AI().cancel(S.handle.id); }
    if (S.shellId) AI().cancel(S.shellId);
    for (const entry of [...S.pending]) entry.decide(false);
  }

  function buildMic(input, submit, grow) {
    const b = el("button", "ai-mic");
    b.type = "button";
    let rec = null;
    const show = (node) => {
      rec?.remove();
      rec = node;
      const row = S.host?.querySelector(".ai-input-row");
      if (node && row) row.insertBefore(node, row.querySelector(".ai-chips")?.nextSibling || null);
      S.host?.querySelector(".ai-chips")?.classList.toggle("is-hidden", !!node);
    };
    const idle = () => {
      b.className = "ai-mic";
      b.disabled = false;
      b.innerHTML = icon("mic", 14);
      show(null);
      b.title = "Speak instead of typing (" + (window.app.keys?.label?.("ai.voice") || "Ctrl+M") + ")";
      S.host?.querySelector(".ai-field")?.classList.remove("is-recording");
      input.placeholder = "Ask anything · @ adds a file · / commands";
    };
    const bars = [];
    const recording = () => {
      b.className = "ai-mic is-rec";
      b.disabled = false;
      b.innerHTML = icon("stop", 11);
      const pill = el("span", "ai-rec");
      const dot = el("span", "ai-mic-dot");
      dot.innerHTML = '<svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill="currentColor"><animate attributeName="opacity" values="1;0.35;1" dur="1.6s" repeatCount="indefinite"/></circle></svg>';
      const meter = el("span", "ai-mic-bars");
      bars.length = 0;
      for (let i = 0; i < 5; i++) { const bar = el("i"); bars.push(bar); meter.append(bar); }
      const time = el("span", "ai-mic-time", "0:00");
      pill.append(dot, meter, time);
      show(pill);
      b.title = "Stop and turn it into text (" + (window.app.keys?.label?.("ai.voice") || "Ctrl+M") + ") · Esc cancels";
      S.host?.querySelector(".ai-field")?.classList.add("is-recording");
      input.placeholder = "Listening… speak now";
    };
    const busy = () => {
      b.className = "ai-mic is-busy";
      b.disabled = true;
      b.innerHTML = icon("mic", 14);
      const pill = el("span", "ai-rec is-busy");
      pill.append(el("span", "ai-mic-label", "Transcribing…"));
      show(pill);
      b.title = "Turning your voice into text";
      S.host?.querySelector(".ai-field")?.classList.remove("is-recording");
      input.placeholder = "Transcribing…";
    };
    let phase = 0;
    window.app.aiVoice?.on((e) => {
      if (e.state === "recording") recording();
      else if (e.state === "transcribing") busy();
      else if (e.state === "idle") idle();
      else if (e.state === "level") {
        if (H.on) input.placeholder = e.speaking ? "Hearing you…" : e.heard ? "Pause to send, or keep talking" : "Listening… speak now";
        const time = rec?.querySelector(".ai-mic-time");
        if (time) { const n = Math.floor(e.seconds); time.textContent = Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0"); }
        phase++;
        bars.forEach((bar, i) => {
          const wave = 0.55 + 0.45 * Math.sin(phase * 0.9 + i * 1.3);
          bar.style.transform = "scaleY(" + Math.max(0.15, Math.min(1, e.level * wave * 1.6)).toFixed(2) + ")";
        });
      }
    });
    b.addEventListener("click", () => voice(input, submit, grow));
    idle();
    return b;
  }

  const YES_WORDS = "evet|tamam|tamamdır|olur|onayla|onaylıyorum|onaylı|uygula|çalıştır|devam|devam et|yap|yapabilirsin|yes|yeah|yep|yup|ok|okay|okey|sure|apply|run|run it|approve|go|go ahead|do it";
  const SAY_YES = new RegExp("^(" + YES_WORDS + ")( (" + YES_WORDS + "|lütfen|please))*$");
  const SAY_NO = /^(hayır|yok|iptal|vazgeç|reddet|dur|durdur|yapma|no|nope|cancel|decline|stop|don t|do not)( (hayır|yapma|iptal|no|lütfen|please))*$/;
  const SAY_ALWAYS = /^(hep izin ver|her zaman izin ver|her zaman|always|always allow)$/;
  const SAY_ALL = /^((evet )?(hepsine|hepsini|tümüne|tümünü|hepsi|tümü|hepsine evet|hepsini onayla|tümüne evet|hepsini yap|hepsine izin ver)( evet| onayla| onaylıyorum| yap)?|yes to all|yes all|all|approve all|apply all|all of them)$/;

  const spoken = (text) => String(text || "").toLowerCase().replace(/̇/g, "").replace(/[.,!?;:"'“”…()\[\]]+/g, " ").replace(/\s+/g, " ").trim();

  function answerByVoice(text) {
    const said = spoken(text);
    if (!said || said.split(" ").length > 5) return false;
    const entry = [...S.pending][0];
    if (!entry) return false;
    if (SAY_ALL.test(said)) {
      if (!canYesAll(entry.p)) { toast("This step must be approved on its own; say yes or no", "info", 4000); return true; }
      yesToAll();
      toast("Approved by voice: this and the next steps of this answer", "info", 3000);
      return true;
    }
    if (SAY_ALWAYS.test(said)) {
      const rule = allowRule(entry.p);
      if (!rule || entry.p.outside) { toast("That action cannot be allowed for always; say yes or no", "info", 4000); return true; }
      allow(rule);
      entry.decide(true);
      toast("Allowed by voice, and always for this command", "info", 2500);
      return true;
    }
    if (SAY_YES.test(said)) { entry.decide(true); toast("Approved by voice: “" + text.trim() + "”", "info", 2500); return true; }
    if (SAY_NO.test(said)) { entry.decide(false); toast("Declined by voice: “" + text.trim() + "”", "info", 2500); return true; }
    return false;
  }

  const H = { on: false, misses: 0, btn: null };

  document.addEventListener("cooper:right-view", (e) => {
    const { view, open } = e.detail || {};
    if (!H.on || (open && view === "ai")) return;
    handsFree(false);
    toast("Hands-free stopped: the AI panel was closed, so the microphone is off", "info", 4000);
  });
  const SAY_STOP = /^(stop listening|stop talking|dur|durdur|bitir|konuşmayı bitir|dinlemeyi bırak|kapat)$/;

  function paintTalk() {
    if (!H.btn) return;
    H.btn.classList.toggle("is-on", H.on);
    H.btn.title = H.on ? "Hands-free is on: it listens, answers aloud and listens again · click to stop" : "Hands-free conversation: speak, hear the answer, speak again";
    S.host?.classList.toggle("is-talking", H.on);
  }

  function talkStatus(text) {
    const box = S.host?.querySelector(".ai-field textarea, .ai-field input");
    if (box) box.placeholder = text || "Ask anything · @ adds a file · / commands";
  }

  async function waitIdle() {
    for (let i = 0; H.on && i < 2400; i++) {
      const speaking = window.app.aiSpeak?.speaking();
      if (!(S.busy && !S.pending.size) && !speaking) return true;
      talkStatus(speaking ? "Speaking… click the mic to interrupt" : "Thinking…");
      await new Promise((r) => setTimeout(r, 250));
    }
    return H.on;
  }

  async function handsFree(on) {
    const V = window.app.aiVoice;
    if (on === H.on) return;
    if (!on) {
      H.on = false;
      paintTalk();
      if (V?.recording()) V.cancel();
      V?.keepOpen?.(false);
      window.app.aiSpeak?.stop();
      talkStatus("");
      return;
    }
    if (!V || !window.app.aiSpeak) { toast("Voice is not available", "err"); return; }
    const use = await V.engine().catch((e) => ({ error: e }));
    const ready = use.kind === "whisper" || (!use.error && (await AI().providers().then((list) => list.find((p) => p.id === "gemini")?.has_key).catch(() => false)));
    if (!ready) { toast("Hands-free needs Gemini (free) or Whisper to understand you. Connect one in AI → Models.", "info", 6000); connections(); return; }
    const tts = await window.app.aiSpeak.status().catch(() => null);
    const gemini = await AI().providers().then((list) => list.find((p) => p.id === "gemini")?.has_key).catch(() => false);
    H.silent = !(tts?.voices?.some((v) => v.installed) && tts.installed) && !gemini && !tts?.system;
    try { await V.keepOpen?.(true); }
    catch (err) { toast(String(err?.message || err), "err", 6000); return; }
    H.on = true;
    H.misses = 0;
    paintTalk();
    const end = directVoice() ? "Click the headphones or press Esc to end." : "Say “stop listening” or press Esc to end.";
    toast("Hands-free on · speak, then pause. " + end + (H.silent ? " Answers are not read aloud: install Piper in AI → Models for a voice." : ""), "info", H.silent ? 7000 : 4500);
    listen();
  }

  let listening = false;

  async function listen() {
    const V = window.app.aiVoice;
    if (!H.on || !V || listening) return;
    listening = true;
    try {
      if (!(await waitIdle()) || !H.on || V.recording()) return;
      talkStatus("Listening… speak now");
      await V.start({ autoStop: true, raw: () => directVoice(), onDone: (text, err) => heard(text, err) });
    } catch (err) {
      toast(String(err?.message || err), "err", 6000);
      handsFree(false);
    } finally {
      listening = false;
    }
  }

  async function answerAloud() {
    if (!H.on || S.turnAt == null) return;
    const at = S.turnAt;
    const answer = answerText(at);
    if (!answer || H.silent) return;
    talkStatus("Speaking… click the mic to interrupt");
    try { await window.app.aiSpeak.speak(answer, "turn-" + at); } catch (_) {}
  }

  async function heard(text, err) {
    if (!H.on) return;
    if (text && typeof text === "object" && text.audio) {
      H.misses = 0;
      if (!(await waitIdle())) return;
      talkStatus("Sending…");
      const ok = await send("voice", { voice: text, display: voiceLabel(text.seconds) });
      if (!H.on) return;
      if (ok) await answerAloud();
      listen();
      return;
    }
    text = String(text || "").trim();
    if (!text) {
      if (err && !err.noSpeech) { toast(String(err?.message || err), "err", 6000); handsFree(false); return; }
      if (err?.tooShort) { listen(); return; }
      if (++H.misses >= 3) { toast("Hands-free stopped: nothing was heard for a while · click the headphones to start again", "info", 5000); handsFree(false); return; }
      listen();
      return;
    }
    H.misses = 0;
    const said = spoken(text);
    if (S.pending.size && answerByVoice(text)) { setTimeout(listen, 300); return; }
    if (SAY_STOP.test(said)) { toast("Hands-free stopped", "info", 2500); handsFree(false); return; }
    if (S.pending.size) {
      toast("Heard “" + text.slice(0, 60) + "” · say “yes”, “no” or “yes to all” to answer the approval", "info", 4000);
      setTimeout(listen, 300);
      return;
    }
    if (!(await waitIdle())) return;
    talkStatus("Sending…");
    const cmd = window.app.aiCommands?.expand(text);
    const ok = await (cmd ? send(cmd.prompt, { display: text }) : send(text));
    if (!H.on) return;
    if (ok) await answerAloud();
    listen();
  }

  async function voice(input, submit, grow) {
    const V = window.app.aiVoice;
    if (!V) return;
    if (H.on) {
      if (V.recording()) {
        try { heard(await V.stop(() => directVoice())); } catch (err) { heard("", err); }
      } else if (window.app.aiSpeak?.speaking()) {
        window.app.aiSpeak.stop();
        listen();
      } else listen();
      return;
    }
    try {
      if (!V.recording()) {
        const use = await V.engine().catch((e) => ({ error: e }));
        if (use.error?.needsWhisper) { toast(use.error.message, "info", 6000); connections(); return; }
        const ready = use.kind === "whisper" || (await AI().providers().then((list) => list.find((p) => p.id === "gemini")?.has_key));
        if (!ready) {
          toast("Voice input needs Gemini (free) or Whisper on this computer. Connect Gemini, or install Whisper in AI → Models.", "info", 6000);
          await window.app.aiConnect?.keyDialog("gemini");
          return;
        }
        await V.start();
        input.focus();
        return;
      }
      const text = await V.stop(() => directVoice() && !!cfg().aiVoiceSend && !input.value.trim());
      if (text && typeof text === "object" && text.audio) {
        await send("voice", { voice: text, display: voiceLabel(text.seconds) });
        return;
      }
      if (!text) { input.focus(); return; }
      if (S.pending.size && answerByVoice(text)) return;
      const before = input.value.slice(0, input.selectionStart ?? input.value.length);
      const after = input.value.slice(input.selectionEnd ?? input.value.length);
      const glue = before && !/\s$/.test(before) ? " " : "";
      input.value = before + glue + text + (after && !/^\s/.test(after) ? " " : "") + after;
      const caret = (before + glue + text).length;
      input.focus();
      input.setSelectionRange(caret, caret);
      grow();
      syncSend();
      if (cfg().aiVoiceSend) submit();
    } catch (err) {
      if (err?.needsGemini) { toast(err.message, "info", 5000); window.app.aiConnect?.keyDialog("gemini"); return; }
      if (err?.needsWhisper) { toast(err.message, "info", 6000); connections(); return; }
      toast(String(err?.message || err), "err", 6000);
    }
  }

  function voiceToggle() {
    open();
    const btn = S.host?.querySelector(".ai-mic");
    if (btn && !btn.disabled) btn.click();
  }

  function syncNew() {
    const b = S.head?.querySelector(".ai-new");
    if (!b) return;
    const empty = !S.messages.length && !S.busy;
    b.disabled = empty;
    b.title = empty ? "New chat · this chat is still empty" : "New chat (clears this conversation)";
  }

  function activeAgent() {
    const id = cfg().aiAgent || "";
    return id && window.app.acp?.agent?.(id) ? id : "";
  }

  const ACP_TOOL = { read: "read_file", edit: "edit_file", delete: "delete_file", move: "rename_file", search: "search", execute: "run_command", fetch: "read_web_page", think: "remember", switch_mode: "set_layout", other: "app_command" };
  const ACP_LABEL = { read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", fetch: "Fetch", think: "Think", switch_mode: "Mode", other: "Step" };
  const ACP_STOP = { max_tokens: "The agent reached its answer length limit.", max_turn_requests: "The agent reached its limit of steps for one answer.", refusal: "The agent refused to go on.", cancelled: "Stopped" };

  function acpRel(path) {
    const root = String(S.acp?.cwd || S.root || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const p = String(path || "").replace(/\\/g, "/");
    return root && p.startsWith(root + "/") ? p.slice(root.length + 1) : p;
  }

  function acpView(box) {
    const cards = new Map();
    const polls = new Set();
    const ticks = new Set();
    let text = null, textBuf = "", think = null, thinkBuf = "", plan = null, wait = null, timer = 0, usage = null;
    const said = [];
    const stopWaiting = () => { if (wait) { clearInterval(wait.tick); wait.node.remove(); wait = null; } };
    const flush = () => {
      timer = 0;
      if (text) renderMarkdown(text, textBuf);
      if (think) think.text.textContent = thinkBuf;
      scrollDown();
    };
    const later = () => { if (!timer) timer = setTimeout(flush, 40); };
    const endText = () => {
      if (timer) { clearTimeout(timer); flush(); }
      if (text && textBuf.trim()) said.push(textBuf.trim());
      if (think && !thinkBuf.trim()) think.el.remove();
      text = null; textBuf = ""; think = null; thinkBuf = "";
    };
    const block = (b) => {
      if (b?.type === "text") { const d = el("div", "ai-text"); renderMarkdown(d, b.text || ""); return d; }
      if (b?.type === "image" && b.data) { const img = el("img", "ai-acp-image"); img.src = "data:" + (b.mimeType || "image/png") + ";base64," + b.data; return img; }
      if (b?.type === "resource_link") return el("div", "ai-note", (b.title || b.name || b.uri || "") + (b.uri ? " · " + b.uri : ""));
      if (b?.type === "resource") return el("pre", "ai-acp-term", String(b.resource?.text ?? "[" + (b.resource?.uri || "resource") + "]"));
      return el("div", "ai-note", "");
    };
    const terminal = (id) => {
      const pre = el("pre", "ai-acp-term", "");
      const tick = async () => {
        const r = S.acp ? await window.app.acp.terminalText(S.acp, id).catch(() => null) : null;
        if (r) { pre.textContent = (r.truncated ? "…\n" : "") + r.output + (r.exitStatus ? "\n[exit " + (r.exitStatus.exitCode ?? r.exitStatus.signal ?? "?") + "]" : ""); scrollDown(); }
        return !r || !!r.exitStatus;
      };
      const poll = setInterval(async () => { if (await tick()) { clearInterval(poll); polls.delete(poll); } }, 400);
      polls.add(poll);
      ticks.add(tick);
      tick();
      return pre;
    };
    const content = (item) => {
      if (item?.type === "diff") {
        const wrap = el("div", "ai-acp-diff");
        const d = diffView(item.oldText ?? null, item.newText ?? "");
        wrap.append(el("div", "ai-acp-path", acpRel(item.path) + " · +" + d.added + " −" + d.removed), d.box);
        return wrap;
      }
      if (item?.type === "terminal") return terminal(item.terminalId);
      if (item?.type === "content") return block(item.content);
      return el("div", "ai-note", "");
    };
    const api = {
      box,
      waiting(label) {
        stopWaiting();
        const node = el("div", "ai-wait");
        const dots = el("span", "ai-wait-dots");
        dots.append(el("i"), el("i"), el("i"));
        const t = el("span", "ai-wait-text", label);
        const secs = el("span", "ai-wait-secs", "");
        node.append(dots, t, secs);
        box.append(node);
        const start = Date.now();
        const tick = setInterval(() => { const n = Math.floor((Date.now() - start) / 1000); secs.textContent = n >= 2 ? n + "s" : ""; }, 500);
        wait = { node, tick };
        scrollDown();
      },
      card(u) {
        let c = cards.get(u.toolCallId);
        if (!c) {
          endText();
          stopWaiting();
          c = toolCard({ name: ACP_TOOL[u.kind] || "app_command" });
          c.el.querySelector(".ai-tool-name").textContent = ACP_LABEL[u.kind] || "Step";
          c.el.classList.add("ai-acp-tool");
          box.append(c.el);
          cards.set(u.toolCallId, c);
          c.status("running", "");
        }
        if (u.title) c.setWhat(u.title);
        else if (u.locations?.[0]?.path) c.setWhat(acpRel(u.locations[0].path) + (u.locations[0].line ? ":" + u.locations[0].line : ""));
        if (u.status) c.status(u.status === "completed" ? "ok" : u.status === "failed" ? "err" : "running", u.status === "completed" ? "Done" : u.status === "failed" ? "Failed" : "");
        if (Array.isArray(u.content)) {
          for (const n of [...c.body.childNodes]) if (!n.classList?.contains("ai-approve")) n.remove();
          for (const item of u.content) c.body.append(content(item));
          if (u.content.some((i) => i?.type === "diff" || i?.type === "terminal")) c.open(true);
        }
        scrollDown();
        return c;
      },
      update(u) {
        stopWaiting();
        switch (u.sessionUpdate) {
          case "agent_message_chunk":
            if (u.content?.type === "text") {
              if (think) { if (timer) { clearTimeout(timer); flush(); } if (!thinkBuf.trim()) think.el.remove(); think = null; thinkBuf = ""; }
              if (!text) { text = el("div", "ai-text"); box.append(text); }
              textBuf += u.content.text || "";
              later();
            } else { endText(); box.append(block(u.content)); }
            break;
          case "agent_thought_chunk":
            if (u.content?.type === "text") {
              if (!think) {
                if (text) endText();
                const d = el("details", "ai-think");
                const t = el("div", "ai-think-text");
                d.append(el("summary", null, "Thinking"), t);
                box.append(d);
                think = { el: d, text: t };
              }
              thinkBuf += u.content.text || "";
              later();
            }
            break;
          case "tool_call":
          case "tool_call_update":
            api.card(u);
            break;
          case "plan": {
            endText();
            const entries = Array.isArray(u.entries) ? u.entries : [];
            if (!plan) { plan = el("div", "ai-acp-plan"); box.append(plan); }
            plan.replaceChildren(el("div", "ai-acp-plan-head", "Plan"));
            for (const e of entries) plan.append(el("div", "ai-acp-plan-row is-" + (e.status || "pending"), (e.status === "completed" ? "✓ " : e.status === "in_progress" ? "▸ " : "· ") + (e.content || "")));
            scrollDown();
            break;
          }
          case "usage_update":
            usage = u;
            break;
          default:
            break;
        }
      },
      error(message) { endText(); stopWaiting(); box.append(el("div", "ai-error", message)); scrollDown(true); },
      finish(reason) {
        stopWaiting();
        endText();
        for (const p of polls) clearInterval(p);
        polls.clear();
        for (const tick of ticks) tick();
        ticks.clear();
        for (const c of cards.values()) if (c.el.classList.contains("is-running") || c.el.classList.contains("is-wait")) c.status(reason === "cancelled" ? "err" : "ok", reason === "cancelled" ? "Stopped" : "");
        if (reason && ACP_STOP[reason]) box.append(el("div", "ai-note", ACP_STOP[reason]));
        if (usage?.used) box.append(el("div", "ai-usage", (window.app.acp.nameOf(S.acp?.agent || "") || "Agent") + " · " + Math.round(usage.used / 1000) + "k of " + Math.round((usage.size || 0) / 1000) + "k context" + (usage.cost?.amount != null ? " · " + usage.cost.amount + " " + (usage.cost.currency || "") : "")));
      },
      text: () => said.join("\n\n"),
    };
    return api;
  }

  function acpPermission(p) {
    const opts = Array.isArray(p.options) ? p.options.filter((o) => o && o.optionId) : [];
    const pick = (...kinds) => { for (const k of kinds) { const o = opts.find((x) => x.kind === k); if (o) return o; } return null; };
    const t = p.toolCall || {};
    const cmd = String(t.rawInput?.command ?? (Array.isArray(t.rawInput?.cmd) ? t.rawInput.cmd.join(" ") : t.rawInput?.cmd) ?? t.title ?? "");
    const risk = window.app.commandRisk?.(cmd) || "";
    const card = S.acpView && t.toolCallId ? S.acpView.card({ ...t, status: t.status || "pending" }) : null;
    if (!risk && (mode() === "full" || S.yesAll)) {
      const o = pick("allow_once", "allow_always");
      if (o) return Promise.resolve({ outcome: "selected", optionId: o.optionId });
    }
    return new Promise((resolve) => {
      const row = el("div", "ai-approve");
      if (risk) row.append(el("span", "ai-approve-note", "Check it first: " + risk));
      const order = ["reject_always", "reject_once", "allow_always", "allow_once"];
      const entry = {
        p: { kind: t.kind === "execute" ? "command" : "edit", command: cmd, title: t.title || "", always: !!risk },
        decide: (v) => {
          if (!S.pending.has(entry)) return;
          S.pending.delete(entry);
          row.remove();
          syncSend();
          const o = v === true ? pick("allow_once", "allow_always") : v === false ? pick("reject_once", "reject_always") : v && v.optionId ? v : null;
          resolve(o ? { outcome: "selected", optionId: o.optionId } : { outcome: "cancelled" });
        },
      };
      for (const o of [...opts].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
        const b = el("button", "modal-btn" + (o.kind === "allow_once" ? " primary" : ""), o.name || o.kind);
        b.type = "button";
        b.addEventListener("click", () => entry.decide(o));
        row.append(b);
      }
      if (!opts.length) {
        const b = el("button", "modal-btn", "Cancel");
        b.type = "button";
        b.addEventListener("click", () => entry.decide(null));
        row.append(b);
      }
      (card?.el || S.acpView?.box || S.log).append(row);
      card?.status("wait", "Waiting for you");
      card?.open(true);
      S.pending.add(entry);
      syncSend();
      K().notify(window.app.acp.nameOf(S.acp?.agent || "") + " is waiting for you", t.title || cmd || "Allow or reject the next step");
      window.app.sound?.play?.("warn");
      scrollDown(true);
    });
  }

  function acpSignIn(agentId, methods, view) {
    const A = window.app.acp;
    return new Promise((resolve) => {
      const box = el("div", "ai-acp-auth");
      box.append(el("div", "ai-acp-auth-head", A.nameOf(agentId) + " needs you to sign in"));
      if (!methods?.length) {
        box.append(el("div", "ai-note", "It offers no way to sign in from here. Sign in with its own command in a terminal, then send your message again."));
        view.box.append(box);
        resolve(null);
        return;
      }
      for (const m of methods) {
        const b = el("button", "gh-btn is-primary", m.name || m.id);
        b.type = "button";
        if (m.description) b.title = m.description;
        b.addEventListener("click", () => { box.remove(); resolve(m.id); });
        box.append(b);
      }
      const no = el("button", "gh-btn", "Not now");
      no.type = "button";
      no.addEventListener("click", () => { box.remove(); resolve(null); });
      box.append(no);
      view.box.append(box);
      scrollDown(true);
    });
  }

  async function acpSession(agentId, view) {
    const A = window.app.acp;
    const root = S.root || ex()?.root?.() || "";
    if (!root) throw new Error("Open a folder first: " + A.nameOf(agentId) + " works inside a project");
    const handlers = {
      onUpdate: (u) => S.acpView?.update(u),
      onPermission: (p) => acpPermission(p),
      onWrite: (path, before, after) => {
        const p = { path, before, after };
        K().recordChange(S.changes, before == null ? "write_file" : "edit_file", p);
        window.app.aiReview?.track("write_file", p);
        S.edits = (S.edits || 0) + 1;
        follow(path, { before, after });
      },
      onExit: (e) => { if (S.acpBusy) S.lastError = e; },
    };
    const resume = S.acpResume?.agent === agentId ? S.acpResume.id : "";
    for (let tries = 0; tries < 3; tries++) {
      try {
        if (resume) {
          const back = await A.resumeSession(agentId, root, resume, handlers);
          S.acpResume = null;
          if (back) return back;
          const fresh = await A.newSession(agentId, root, handlers);
          view.box.append(el("div", "ai-note", A.nameOf(agentId) + " cannot go back to its earlier session of this chat, so it starts fresh without the earlier messages."));
          return fresh;
        }
        return await A.newSession(agentId, root, handlers);
      } catch (e) {
        if (!e.auth) throw e;
        view.waiting("");
        const method = await acpSignIn(agentId, e.auth, view);
        if (!method) return null;
        view.waiting("Signing in to " + A.nameOf(agentId) + " · finish it in the window it opens…");
        await A.authenticate(agentId, method, root);
      }
    }
    throw new Error(A.nameOf(agentId) + " still asks for a sign-in");
  }

  async function acpTurn(agentId, text, ctx, attBlocks) {
    const A = window.app.acp;
    const name = A.nameOf(agentId);
    S.stop = false;
    S.lastError = null;
    S.changes = [];
    setBusy(true);
    S.acpBusy = true;
    const startedAt = Date.now();
    const box = el("div", "ai-msg ai-assistant");
    S.log.append(box);
    const view = acpView(box);
    S.acpView = view;
    let reason = "";
    try {
      if (!S.acp || S.acp.closed || S.acp.agent !== agentId || S.acp.cwd !== (S.root || ex()?.root?.() || "")) {
        view.waiting("Starting " + name + "…");
        S.acp = await acpSession(agentId, view);
      }
      if (S.acp && !S.stop) {
        view.waiting(name + " is working…");
        const blocks = [];
        if (ctx) blocks.push({ type: "text", text: ctx });
        for (const b of attBlocks || []) {
          if (b?.type === "text" && b.text) blocks.push({ type: "text", text: b.text });
          else if (b?.type === "image" && b.source?.data) blocks.push({ type: "image", data: b.source.data, mimeType: b.source.media_type || "image/png" });
        }
        blocks.push({ type: "text", text });
        reason = await A.prompt(S.acp, blocks);
      }
    } catch (e) {
      S.lastError = e;
      view.error(errText(e));
    } finally {
      view.finish(reason || (S.stop ? "cancelled" : ""));
      S.acpBusy = false;
      const said = view.text();
      S.messages.push({ role: "assistant", content: [{ type: "text", text: said || (S.lastError ? "(" + name + " stopped: " + errText(S.lastError) + ")" : "(" + name + " did not answer in words)") }] });
      if (S.changes.length) {
        const set = { at: S.messages.length, changes: S.changes, reverted: false };
        S.sets.push(set);
        const cbox = renderChanges(set);
        S.changes = [];
        if (window.app.aiReviewer?.enabled() && !S.stop && !S.lastError) secondReview(set, cbox, text);
      }
      setBusy(false);
      if (Date.now() - startedAt > 15000) K().notify(S.lastError ? name + " stopped with an error" : name + " has finished", S.lastError ? errText(S.lastError) : said.slice(0, 200) || "The answer is ready in Cooper.");
      turnActions(S.turnAt);
      syncRewind();
      save();
    }
  }

  function agentMenu(anchor) {
    const A = window.app.acp;
    const list = A?.agents?.() || [];
    const cur = activeAgent();
    window.app.aiConnect.pop(anchor, "Who answers in this chat", (ui) => {
      ui.item({ label: "Cooper's assistant", note: "Uses the model you picked: " + AI().modelLabel(), on: !cur, run: () => { window.app.updateConfig("aiAgent", ""); refreshHead(); } });
      if (list.length) ui.section("Agents (ACP)");
      for (const a of list) ui.item({ label: a.name, note: (a.version ? "v" + a.version + " · " : "") + (A.running(a.id) ? "running" : a.kind === "custom" ? "your command" : "starts when you send"), on: cur === a.id, run: () => { window.app.updateConfig("aiAgent", a.id); refreshHead(); } });
      const modes = cur && S.acp && !S.acp.closed && S.acp.agent === cur ? S.acp.modes : null;
      if (modes?.availableModes?.length) {
        ui.section("Mode of " + A.nameOf(cur));
        for (const m of modes.availableModes) ui.item({ label: m.name || m.id, note: m.description || "", on: modes.currentModeId === m.id, run: () => A.setMode(S.acp, m.id).catch((e) => toast(errText(e), "err")) });
      }
      ui.divider();
      ui.item({ label: "Find or add agents…", note: "Claude Agent, Codex, Gemini CLI, Copilot and more", run: () => window.app.addons?.show?.("acp-none") });
    });
  }

  function newChat(silent) {
    if (H.on) handsFree(false);
    window.app.aiSpeak?.stop();
    const had = S.messages.length > 0;
    S.sending = 0;
    if (S.busy) stop();
    if (had) save();
    S.messages = [];
    S.sets = [];
    S.checks = [];
    S.planApproved = false;
    S.planTurn = null;
    S.turnAt = null;
    S.compact = null;
    S.used = 0;
    S.chatId = null;
    S.note = "";
    S.rulesSent = new Set();
    S.cost = 0;
    S.acp = null;
    S.acpView = null;
    S.acpResume = null;
    S.agent = activeAgent();
    closeHistory();
    S.root = ex()?.root?.() || null;
    if (S.log) { S.log.replaceChildren(); emptyState(); }
    syncNew();
    if (!silent) {
      S.input?.focus();
      if (had) toast("New chat started", "info", 1600);
    }
  }

  function emptyState() {
    const box = el("div", "ai-empty");
    const ic = el("i", "ic ai-empty-icon ai-empty-hen");
    ic.innerHTML = icon("hen", 30);
    box.append(ic, el("div", "ai-empty-title", "Ask " + AI().modelLabel()));
    box.append(el("div", "ai-empty-text", mode() === "chat" ? "Chat only: it answers and writes code here, but cannot open or change files or run commands. Attach files with @ or the clip." : "It can read and change files in this project, run commands and use the editor. Mode: " + MODES.find((m) => m.id === mode()).label + "."));
    const rules = el("div", "ai-empty-rules");
    box.append(rules);
    const root = ex()?.root?.();
    Promise.all([AI().projectInstructions(root), window.app.aiRules?.list(root) || [], window.app.aiHooks?.count(root) || 0]).then(([files, more, hooks]) => {
      if (!box.isConnected) return;
      if (files.length || more.length || hooks) {
        const names = files.map((f) => f.name);
        if (more.length) names.push(more.length + (more.length === 1 ? " rule" : " rules"));
        if (hooks) names.push(hooks + (hooks === 1 ? " hook" : " hooks"));
        const b = el("button", "gh-link", "Following " + names.join(" + "));
        b.type = "button";
        const kinds = { always: "always", auto: "for matching files", agent: "when relevant", manual: "when you attach it with @" };
        b.title = "Project instructions are sent with every request · click to open" +
          (more.length ? "\n\n" + more.map((r) => r.rel + " · " + kinds[r.type] + (r.globs.length && r.type === "auto" ? " (" + r.globs.join(", ") + ")" : "")).join("\n") : "");
        b.addEventListener("click", () => { const first = files[0] || more[0]; if (first) window.app.openFile?.(first.path); });
        rules.append(b);
      }
      const guide = el("button", "gh-link", "How it works");
      guide.type = "button";
      guide.addEventListener("click", () => window.app.aiGuide?.show("use"));
      rules.append(guide);
      const root = ex()?.root?.();
      if (root && window.app.aiMemory && (ex()?.index?.() || []).length >= 25) {
        window.app.aiMemory.get(root).then((mem) => {
          if (!box.isConnected || (mem.summary || "").trim() || window.app.aiMemory.scanning(root)) return;
          const b = el("button", "gh-link", "Scan this project once");
          b.type = "button";
          b.title = "The assistant reads the project in the background and keeps an overview, so later chats find their way faster";
          b.addEventListener("click", () => { window.app.aiMemory.scan(root); b.remove(); });
          rules.append(b);
        });
      }
      if (!files.length && ex()?.root?.()) {
        const b = el("button", "gh-link", "Add project instructions (AGENTS.md)");
        b.type = "button";
        b.title = "Rules the assistant follows in this project, for example code style and how to run the tests";
        b.addEventListener("click", () => createInstructions());
        rules.append(b);
      }
    });
    const ideas = el("div", "ai-ideas");
    for (const q of ["Explain how this project is organised", "Find and fix the errors in the problems panel", "Write tests for the active file"]) {
      const b = el("button", "ai-idea", q);
      b.type = "button";
      b.addEventListener("click", () => send(q));
      ideas.append(b);
    }
    box.append(ideas);
    if (window.app.aiCommands) {
      const quick = el("div", "ai-quick");
      quick.append(el("span", "ai-quick-label", "Quick commands"));
      for (const c of window.app.aiCommands.all().slice(0, 6)) {
        const b = el("button", "ai-quick-btn", "/" + c.name);
        b.type = "button";
        b.title = c.note || c.prompt;
        b.addEventListener("click", () => {
          if (!S.input) return;
          S.input.value = "/" + c.name + " ";
          S.input.dispatchEvent(new Event("input"));
          S.input.focus();
          S.input.setSelectionRange(S.input.value.length, S.input.value.length);
          window.app.aiCommands.onKey?.({ key: "Escape", preventDefault() {} });
        });
        quick.append(b);
      }
      box.append(quick);
    }
    S.log.append(box);
    explainNotReady(box);
  }

  async function explainNotReady(box) {
    const s = AI().settings();
    const r = await AI().readiness(s.provider).catch(() => ({ ok: true }));
    if (r.ok || !box.isConnected) return;
    window.app.aiWelcome?.maybe();
    const name = AI().providerName(s.provider);
    const local = s.provider === "ollama" || s.provider === "lmstudio";
    let running = true;
    if (local) running = await AI().models(s.provider, true).then(() => true).catch(() => false);
    if (!box.isConnected) return;
    const ic = el("i", "ic ai-empty-icon");
    ic.innerHTML = icon("link", 26);
    let title, text;
    if (r.why === "key") { title = "No AI connected yet"; text = "Pick an AI model and paste its API key, or run a model on this computer."; }
    else if (local && !running) { title = name + " is not running"; text = name + " runs AI models on this computer, but it is not installed or not started here. Install and start it, or use another provider."; }
    else { title = "Choose a " + name + " model"; text = "Pick which model the assistant should use."; }
    const actions = el("div", "ai-ideas");
    const add = (label, run, primary) => {
      const b = el("button", "ai-idea" + (primary ? " is-primary" : ""), label);
      b.type = "button";
      b.addEventListener("click", run);
      actions.append(b);
    };
    if (r.why === "key") add("Choose an AI…", () => connections(), true);
    else if (local && !running) {
      const claude = AI().known("claude");
      if (claude?.has_key) add("Use Claude instead", () => AI().setProvider("claude"), true);
      add("Check again", () => refreshHead(), !claude?.has_key);
      add(s.provider === "ollama" ? "Get Ollama" : "Get LM Studio", () => AI().openPage(s.provider).catch(() => {}));
    } else add("Choose a model…", () => window.app.aiConnect.pickModel(s.provider), true);
    if (r.why !== "key") add("See all ways to connect…", () => connections());
    box.replaceChildren(ic, el("div", "ai-empty-title", title), el("div", "ai-empty-text", text), actions);
    if (r.why === "key" && !S.listedOnce && !window.app.aiConnect?.isOpen?.()) { S.listedOnce = true; connections(); }
  }

  async function refreshSettings() {
    const name = document.getElementById("ai-current-name");
    if (name) name.textContent = AI().modelLabel();
    const effort = document.getElementById("row-aieffort");
    if (effort) effort.style.display = AI().settings().provider === "claude" ? "" : "none";
  }

  function chipMenu(anchor, title, items) {
    window.app.statusMenu?.(anchor, title, items, "below");
  }

  function refreshHead() {
    if (!S.head) return;
    const model = S.head.querySelector(".ai-model");
    const m = S.head.querySelector(".ai-mode");
    if (model) {
      const s = AI().settings();
      const short = s.model ? AI().shortModel(s.provider, s.model) : "";
      const name = AI().providerName(s.provider);
      model.querySelector(".ai-pill-text").textContent = s.provider === "claude" && window.app.aiCost?.auto() ? name + " · Auto" : short ? name + " · " + short : name;
      model.title = AI().modelLabel() + " · click to switch";
      const mark = window.app.aiConnect?.logo?.(s.provider, 13);
      const old = model.querySelector(":scope > .ai-logo, :scope > svg");
      if (mark && old) old.replaceWith(mark);
    }
    const ag = S.head.querySelector(".ai-agent");
    if (ag) {
      const id = activeAgent();
      ag.querySelector(".ai-pill-text").textContent = id ? window.app.acp.nameOf(id) : "Cooper";
      ag.classList.toggle("is-on", !!id);
      model?.classList.toggle("is-muted", !!id);
      if (model && id) model.title = AI().modelLabel() + " · used for Tab, code search and the second reviewer; " + window.app.acp.nameOf(id) + " answers in the chat";
    }
    if (m) {
      const cur = MODES.find((x) => x.id === mode());
      m.querySelector(".ai-pill-text").textContent = cur.short;
      m.classList.toggle("is-full", cur.id === "full");
      m.title = cur.note;
    }
    const empty = S.log?.querySelector(".ai-empty");
    if (empty) { empty.remove(); emptyState(); }
  }

  function setMode(id) {
    window.app.updateConfig("aiMode", id);
    window.app.syncControls?.();
    refreshHead();
    for (const entry of [...S.pending]) if (!T().needsApproval(entry.p, permMode()) || isAllowed(entry.p)) entry.decide(true);
  }

  document.addEventListener("cooper:ai-model-gone", (e) => {
    const { provider, gone, to } = e.detail || {};
    const name = AI().providerName?.(provider) || provider;
    toast(name + " no longer offers " + gone + ". Switched to " + to + " · pick another in AI → Models", "warn", 9000);
    refreshHead();
  });

  window.addEventListener("cooper:ai-limit", (e) => {
    const { spent, limit } = e.detail || {};
    const text = "Claude spending today passed your daily limit of " + AI().money(limit) + " (about " + AI().money(spent) + "). New messages will ask before they are sent.";
    toast(text, "warn", 8000);
    S.log?.append(el("div", "ai-note ai-limit-note", text));
  });

  function build() {
    const host = document.getElementById("panel-ai");
    if (!host || S.host) return;
    S.host = host;
    const wrap = el("div", "ai");
    const head = el("div", "ai-head");
    const model = el("button", "ai-pill ai-model");
    model.type = "button";
    model.innerHTML = icon("sparkles", 12);
    model.append(el("span", "ai-pill-text", ""));
    model.title = "Model and provider";
    model.addEventListener("click", () => window.app.aiConnect.menu(model));
    const modeBtn = el("button", "ai-pill ai-mode");
    modeBtn.type = "button";
    modeBtn.innerHTML = icon("lock", 12);
    modeBtn.append(el("span", "ai-pill-text", ""));
    modeBtn.addEventListener("click", () => window.app.aiConnect.pop(modeBtn, "Permissions", (ui) => {
      for (const x of MODES) ui.item({ label: x.label, note: x.note, on: x.id === mode(), run: () => setMode(x.id) });
    }));
    const fresh = el("button", "ai-head-btn ai-new");
    fresh.type = "button";
    fresh.innerHTML = icon("plus", 12);
    fresh.append(el("span", null, "New chat"));
    fresh.addEventListener("click", () => newChat());
    const plug = el("button", "ai-head-btn ai-plug");
    plug.type = "button";
    plug.title = "Connect providers and choose models";
    plug.innerHTML = icon("sparkles", 12);
    plug.append(el("span", null, "Models"));
    plug.addEventListener("click", () => (window.app.aiConnect.isOpen() ? window.app.aiConnect.close() : connections()));
    const hist = el("button", "ai-head-btn ai-hist");
    hist.type = "button";
    hist.title = "Earlier chats in this project";
    hist.innerHTML = icon("history", 12);
    hist.append(el("span", null, "History"));
    hist.addEventListener("click", () => showHistory());
    const tasksBtn = el("button", "ai-head-btn ai-tasks-btn");
    tasksBtn.type = "button";
    tasksBtn.title = "Background tasks";
    tasksBtn.innerHTML = icon("list", 12);
    const tasksLabel = el("span", null, "Tasks");
    tasksBtn.append(tasksLabel);
    tasksBtn.style.display = "none";
    tasksBtn.addEventListener("click", () => (window.app.aiTasks?.isOpen() ? window.app.aiTasks.close() : window.app.aiTasks?.show()));
    window.app.aiTasks?.on((n) => {
      tasksBtn.style.display = n.total ? "" : "none";
      tasksLabel.textContent = n.running ? "Tasks · " + n.running : "Tasks";
      tasksBtn.classList.toggle("is-busy", n.running > 0);
      tasksBtn.classList.toggle("is-wait", n.waiting > 0);
    });
    const agentBtn = el("button", "ai-pill ai-agent");
    agentBtn.type = "button";
    agentBtn.innerHTML = icon("command", 12);
    agentBtn.append(el("span", "ai-pill-text", "Cooper"));
    agentBtn.title = "Who answers in this chat: Cooper's assistant or an agent such as Claude Agent, Codex or Gemini CLI";
    agentBtn.addEventListener("click", () => agentMenu(agentBtn));
    head.append(model, modeBtn, agentBtn, el("span", "ai-spacer"), tasksBtn, hist, plug, fresh);

    const log = el("div", "ai-log");
    foldOld(log);
    log.addEventListener("click", (e) => {
      const link = e.target.closest?.(".ai-link");
      const url = link?.title || "";
      if (!/^https?:\/\//i.test(url)) return;
      e.preventDefault();
      Promise.resolve(window.__TAURI__?.shell?.open?.(url)).catch(() => toast("Could not open the link", "err"));
    });
    const box = el("div", "ai-input");
    const chips = el("div", "ai-chips");
    const input = el("textarea", "ai-textarea");
    input.rows = 1;
    input.spellcheck = false;
    const grow = () => {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 240) + "px";
      input.style.overflowY = input.scrollHeight > 240 ? "auto" : "hidden";
    };
    input.placeholder = "Ask anything · @ adds a file · / commands";
    input.title = "Enter sends · Ctrl+Enter runs it in the background · Shift+Enter adds a new line · @ attaches a file · / picks a quick command · paste an image to show it";
    const submit = () => {
      if (S.busy) return;
      let text = input.value;
      if (!text.trim() && window.app.aiAttach?.count()) text = "Please look at what I attached.";
      if (!text.trim()) return;
      input.value = "";
      grow();
      syncSend();
      const cmd = window.app.aiCommands?.expand(text);
      if (cmd) send(cmd.prompt, { display: text.trim() });
      else send(text);
    };
    input.addEventListener("input", () => { grow(); syncSend(); });
    input.addEventListener("focus", () => { if (!input.value) input.scrollTop = 0; });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (window.app.aiAttach?.onKey(e)) return;
      if (window.app.aiCommands?.onKey(e)) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        background(input.value).then((ok) => { if (ok) { input.value = ""; grow(); syncSend(); } });
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing) {
        e.preventDefault();
        submit();
      } else if (e.key === "Escape" && H.on) {
        e.preventDefault();
        handsFree(false);
      } else if (e.key === "Escape" && window.app.aiVoice?.recording()) {
        e.preventDefault();
        window.app.aiVoice.cancel();
      } else if (e.key === "Escape" && S.busy) {
        e.preventDefault();
        stop();
      }
    });
    input.addEventListener("focus", renderChips);
    const sendBtn = el("button", "ai-send");
    sendBtn.type = "button";
    let sentAt = 0;
    sendBtn.addEventListener("click", (e) => {
      if (e.detail > 1) return;
      if (S.busy || sendingNow()) { if (Date.now() - sentAt > 700) stop(); return; }
      sentAt = Date.now();
      submit();
    });
    const row = el("div", "ai-input-row");
    const mic = buildMic(input, submit, grow);
    const talk = el("button", "ai-clip ai-talk");
    talk.type = "button";
    talk.innerHTML = icon("headphones", 14);
    talk.addEventListener("click", () => handsFree(!H.on));
    H.btn = talk;
    paintTalk();
    const clip = el("button", "ai-clip");
    clip.type = "button";
    clip.title = "Attach files or images";
    clip.innerHTML = icon("paperclip", 14);
    clip.addEventListener("click", () => window.app.aiAttach?.choose());
    row.append(chips, clip, talk, mic, sendBtn);
    const field = el("div", "ai-field");
    const prompt = el("span", "ai-prompt");
    prompt.innerHTML = icon("prompt", 13);
    field.append(prompt, input);
    field.addEventListener("mousedown", (e) => { if (e.target === field || e.target.closest(".ai-prompt")) { e.preventDefault(); input.focus(); } });
    const attBox = el("div", "ai-attachments");
    box.append(attBox, field, row);
    window.app.aiAttach?.wire(input, attBox, syncSend);
    window.app.aiCommands?.wire(input);
    wrap.append(head, log, box);
    host.append(wrap);
    Object.assign(S, { log, input, sendBtn, chips, head });
    setBusy(false);
    refreshHead();
    emptyState();
    renderChips();
    syncNew();
  }

  function isOpen() {
    const right = document.getElementById("right-panel");
    return !!right?.classList.contains("open") && right.dataset.view === "ai";
  }

  function open() {
    build();
    if (!isOpen()) window.ui.togglePanel("ai");
    renderChips();
  }

  async function follow(path, info = {}) {
    if (!path || !isOpen() || window.app.config?.aiFollowEdits === false) { window.app.aiLive?.close(); return; }
    if (!(await window.app.fsx.exists(path).catch(() => false))) { window.app.aiLive?.close(); return; }
    const typing = document.activeElement === S.input;
    window.ui.showFilesBeside?.();
    try { await window.app.openFile(path, { quiet: true }); } catch (_) {}
    await window.app.aiLive?.done(path, info);
    if (typing || !document.activeElement || document.activeElement === document.body) S.input?.focus();
  }

  function focusInput(prefill) {
    open();
    if (prefill != null) S.input.value = prefill;
    setTimeout(() => { S.input.focus(); S.input.setSelectionRange(S.input.value.length, S.input.value.length); }, 60);
  }

  function selectionPrompt(kind) {
    const ed = window.editor;
    const sel = ed?.getSelection?.();
    const hasSel = sel && !sel.isEmpty();
    const what = hasSel ? "the selected code" : "the code around the cursor (line " + (ed?.getPosition()?.lineNumber || 1) + ")";
    if (kind === "explain") return "Explain " + what + ": what it does and anything surprising about it.";
    if (kind === "fix") return "Find and fix bugs in " + what + ". Make the change in the file, then say briefly what was wrong.";
    return "";
  }

  async function fixProblem(problem) {
    const where = T().rel(problem.path) + ":" + problem.line + (problem.col ? ":" + problem.col : "");
    S.attach.selection = false;
    await send("Fix this problem reported at " + where + ":\n" + problem.message + (problem.source ? " [" + problem.source + "]" : "") + "\n\nRead the file, make the fix, and check that the problem is gone.", { display: "Fix " + where + ": " + problem.message.split("\n")[0] });
    S.attach.selection = true;
  }

  async function fixTerminal({ command, cwd, code, output }) {
    let out = String(output || "").trim();
    if (out.length > 12000) out = "[… earlier output cut …]\n" + out.slice(-12000);
    const where = cwd ? " in " + (T().rel(cwd) || cwd) : "";
    S.attach.selection = false;
    S.attach.file = false;
    await send("This command failed" + where + " with exit code " + code + ":\n\n$ " + command + "\n\nOutput:\n```\n" + (out || "(no output)") + "\n```\n\nFind the cause and fix it. When the fix is in place, run the command again to check it.", { display: "Fix: " + command + " (exit " + code + ")" });
    S.attach.selection = true;
    S.attach.file = true;
  }

  async function commitMessage(diff, onText) {
    if (!(await ensureReady())) throw new Error("Set up the AI model first (Settings → AI)");
    const prompt = "Write a git commit message for the staged changes below. Use a short summary line in the imperative mood (at most 72 characters); if the change needs it, add a blank line and a few short lines on why. Plain text only, no Markdown, no quotes around it.\n\n" + diff;
    return (await AI().complete(prompt, { onText })).trim();
  }

  function wire() {
    build();
    refreshSettings();
    AI().providers().then(() => { refreshHead(); refreshSettings(); });
    document.getElementById("ai-current")?.addEventListener("click", (e) => window.app.aiConnect.menu(e.currentTarget));
    document.getElementById("ai-connections")?.addEventListener("click", () => connections());
    document.getElementById("cfg-aimode")?.addEventListener("change", refreshHead);
    document.addEventListener("cooper:ai-config", () => { refreshHead(); refreshSettings(); });
    document.addEventListener("cooper:editor-focus", renderChips);
    document.addEventListener("cooper:ai-review", () => { for (const b of S.log?.querySelectorAll(".ai-changes") || []) b.__review?.(); });
    if (window.app.onEditor) window.app.onEditor((ed) => { ed.onDidChangeCursorSelection(() => { if (isOpen()) renderChips(); }); ed.onDidChangeModel(() => { if (isOpen()) renderChips(); }); });
  }

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const shown = (n) => n.getBoundingClientRect().height > 0 && getComputedStyle(n).display !== "none";
    if ([...document.querySelectorAll(".modal-overlay, .context-menu, .xselect-menu, .ai-pop, .suggest-widget.visible")].some(shown)) return;
    const sheet = [...document.querySelectorAll("#panel-ai .ai-sheet")].filter(shown).pop();
    const back = sheet?.querySelector(".ai-sheet-head .icon-btn");
    if (!back) return;
    e.preventDefault();
    e.stopPropagation();
    back.click();
    setTimeout(() => focusInput?.(), 0);
  }, true);

  window.app.aiChat = {
    refreshHead,
    permMode, renderMarkdown,
    open,
    toggle: () => window.ui.togglePanel("ai"),
    send,
    stop,
    newChat,
    focusInput,
    explain: () => send(selectionPrompt("explain")),
    fix: () => send(selectionPrompt("fix")),
    fixProblem,
    fixTerminal,
    voice: voiceToggle,
    commitMessage,
    reviewChanges: (diff, staged, untracked) => {
      const files = (untracked || []).length ? "\n\nNew files that are not in the diff yet: " + untracked.slice(0, 40).join(", ") + " (read them if they matter)." : "";
      const prompt = "Review my " + (staged ? "staged" : "uncommitted") + " changes before I commit them. Look for bugs, mistakes, leftover debug code, secrets, missing error handling and missing tests. List what you find, most important first, with file and line. If everything looks fine, say so briefly. Do not change any files." + files + "\n\n<attached_git>\n" + (diff || "(no diff)") + "\n</attached_git>";
      open();
      return send(prompt, { display: "Review my " + (staged ? "staged" : "uncommitted") + " changes before commit", noContext: true });
    },
    keyDialog: (id) => window.app.aiConnect.keyDialog(id),
    connections,
    setMode,
    state: () => ({ busy: S.busy || sendingNow(), messages: S.messages.length, pending: S.pending.size, mode: mode() }),
    history: () => JSON.parse(JSON.stringify(S.messages)),
    showHistory,
    createInstructions,
    loadChat: (id) => loadChat(ex()?.root?.() || "", id),
    loadChatIn: (root, id) => loadChat(root, id),
    isAllowed: (p) => isAllowed(p),
    background: (text) => background(text),
    chatId: () => S.chatId,
    saved: () => saving,
    compact: () => compactNow(),
    agent: () => activeAgent(),
    acp: () => S.acp,
    agentCommands: () => (activeAgent() && S.acp && !S.acp.closed && S.acp.agent === activeAgent() ? S.acp.commands || [] : []).map((c) => ({ name: c.name, note: (window.app.acp.nameOf(S.acp.agent) || "Agent") + (c.description ? " · " + c.description : ""), agent: true, hint: c.input?.hint || "" })),
    context: () => ({ used: contextUsed(), limit: contextLimit(), compacted: !!S.compact }),
    forgetAllowed,
    allowedHint,
    allowed: () => allowedList(),
    closeHistory,
    handsFree: (on) => handsFree(on !== false),
    handsFreeOn: () => H.on,
    approveAll: () => { for (const e of [...S.pending]) e.decide(true); },
    declineAll: () => { for (const e of [...S.pending]) e.decide(false); },
    refreshOllamaList: () => { AI().forgetModels("ollama"); window.app.aiConnect.refresh(); },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
