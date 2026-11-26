(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const can = () => !!TA()?.core?.invoke;

  const HISTORY_TTL = 60 * 1000;
  const SPECIAL = /[\s'"()&;|<>$`!*?[\]{}#~\\]/;

  let api = null;
  let input = null;
  let host = null;

  const shellHistory = new Map();
  const nav = { list: null, at: -1, original: "" };
  const menu = { el: null, items: [], at: -1, start: 0, end: 0, before: "", token: "" };
  const search = { el: null, field: null, list: [], at: 0, matches: [] };
  let ghost = null;
  let suggestion = "";
  let ticket = 0;

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  async function loadShellHistory(kind) {
    const hit = shellHistory.get(kind);
    if (hit && Date.now() - hit.at < HISTORY_TTL) return hit.list;
    let list = hit?.list || [];
    if (can() && kind) {
      try { list = (await invoke("pty_history", { kind })) || []; } catch (_) {}
    }
    shellHistory.set(kind, { at: Date.now(), list });
    return list;
  }

  function merged(ses) {
    const kind = api.kind(ses);
    const parts = [...(shellHistory.get(kind)?.list || []), ...api.localHistory(ses)];
    const seen = new Set();
    const out = [];
    for (let i = parts.length - 1; i >= 0; i--) {
      const c = parts[i];
      if (!c || seen.has(c)) continue;
      seen.add(c);
      out.push(c);
    }
    return out.reverse();
  }

  function warm(ses) {
    if (!ses) return;
    loadShellHistory(api.kind(ses)).then(() => refreshGhost());
  }

  function remember(ses, line) {
    const kind = api.kind(ses);
    const hit = shellHistory.get(kind);
    if (hit) hit.list = [...hit.list.filter((c) => c !== line), line];
    nav.list = null;
  }

  function historyStep(ses, dir) {
    if (!nav.list) {
      nav.original = input.value;
      const all = merged(ses);
      const prefix = input.value;
      nav.list = prefix ? all.filter((c) => c.startsWith(prefix) && c !== prefix) : all;
      nav.at = nav.list.length;
    }
    if (!nav.list.length) return;
    nav.at = Math.max(0, Math.min(nav.list.length, nav.at + dir));
    const value = nav.at === nav.list.length ? nav.original : nav.list[nav.at];
    setValue(value);
  }

  function ensureGhost() {
    if (ghost && ghost.isConnected) return ghost;
    ghost = el("div", "term-ghost");
    ghost.setAttribute("aria-hidden", "true");
    ghost.append(el("span", "term-ghost-typed"), el("span", "term-ghost-rest"));
    input.parentNode.insertBefore(ghost, input);
    return ghost;
  }

  function placeGhost() {
    const g = ensureGhost();
    const css = getComputedStyle(input);
    g.style.left = input.offsetLeft + "px";
    g.style.top = input.offsetTop + "px";
    g.style.width = input.offsetWidth + "px";
    g.style.height = input.offsetHeight + "px";
    g.style.font = css.font;
    g.style.letterSpacing = css.letterSpacing;
    g.style.paddingTop = css.paddingTop;
    g.style.paddingLeft = css.paddingLeft;
    g.style.lineHeight = css.lineHeight;
  }

  function refreshGhost() {
    if (!input) return;
    const ses = api?.active();
    const value = input.value;
    const atEnd = input.selectionStart === value.length && input.selectionEnd === value.length;
    suggestion = "";
    if (ses && !api.busy(ses) && value.trim() && atEnd && input.type !== "password" && !menu.el && !search.el) {
      const all = merged(ses);
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i].length > value.length && all[i].startsWith(value) && !all[i].includes("\n")) { suggestion = all[i]; break; }
      }
    }
    const g = ensureGhost();
    if (!suggestion || input.scrollLeft > 0) {
      g.style.display = "none";
      return;
    }
    placeGhost();
    g.firstChild.textContent = value;
    g.lastChild.textContent = suggestion.slice(value.length);
    g.style.display = "";
  }

  function acceptSuggestion(wordOnly) {
    if (!suggestion) return false;
    let next = suggestion;
    if (wordOnly) {
      const rest = suggestion.slice(input.value.length);
      const m = /^\s*\S+/.exec(rest);
      next = input.value + (m ? m[0] : rest);
    }
    setValue(next);
    return true;
  }

  function tokenStart(head) {
    let start = 0;
    let quote = "";
    for (let i = 0; i < head.length; i++) {
      const ch = head[i];
      if (ch === "\\" && quote !== "'") { i++; continue; }
      if (quote) { if (ch === quote) quote = ""; continue; }
      if (ch === "'" || ch === '"') { quote = ch; continue; }
      if (/\s/.test(ch)) start = i + 1;
    }
    return start;
  }

  function escapeFor(kind, text, token) {
    if (kind === "powershell" || kind === "cmd") return text;
    if (/^['"]/.test(token) || text.includes("\\")) return text;
    if (!SPECIAL.test(text.replace(/^~(?=\/|$)/, ""))) return text;
    return text.replace(/^~(?=\/|$)/, "\u0000").replace(/([\s'"()&;|<>$`!*?[\]{}#\\])/g, "\\$1").replace("\u0000", "~");
  }

  function commonPrefix(list) {
    if (!list.length) return "";
    let p = list[0];
    for (const s of list) {
      let i = 0;
      while (i < p.length && i < s.length && p[i] === s[i]) i++;
      p = p.slice(0, i);
    }
    return p;
  }

  function replaceToken(start, end, text) {
    const v = input.value;
    const next = v.slice(0, start) + text + v.slice(end);
    input.value = next;
    const caret = start + text.length;
    input.setSelectionRange(caret, caret);
    menu.end = caret;
  }

  async function complete(ses) {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const head = value.slice(0, caret);
    const start = tokenStart(head);
    const token = head.slice(start);
    const kind = api.kind(ses);
    const my = ++ticket;

    let items = [];
    if (can() && kind !== "cmd" && kind !== "other") {
      try {
        items = (await invoke("pty_complete", { kind, line: head, cwd: api.cwd(ses), path: ses.path || null })) || [];
      } catch (_) { items = []; }
    }
    if (my !== ticket || input.value !== value) return;

    if (!items.length) {
      await api.fallback(input, ses);
      return;
    }

    const texts = items.map((c) => escapeFor(kind, c.text, token));
    if (texts.length === 1) {
      const t = texts[0];
      const tail = /[/=]$/.test(t) || value.slice(caret).startsWith(" ") ? "" : " ";
      replaceToken(start, caret, t + tail);
      refreshGhost();
      return;
    }

    const prefix = commonPrefix(texts);
    if (prefix.length > token.length) replaceToken(start, caret, prefix);
    openMenu(items.map((c, i) => ({ text: texts[i], desc: c.desc })), start, input.selectionStart, value.slice(0, start) + token);
  }

  function openMenu(items, start, end, before) {
    closeMenu(false);
    menu.items = items;
    menu.at = -1;
    menu.start = start;
    menu.end = end;
    menu.before = input.value;
    menu.restore = before;

    const box = el("div", "term-complete");
    box.setAttribute("role", "listbox");
    items.slice(0, 300).forEach((item, i) => {
      const row = el("div", "term-complete-row");
      row.dataset.index = String(i);
      row.append(el("span", "term-complete-text", item.text));
      if (item.desc) row.append(el("span", "term-complete-desc", item.desc));
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        pick(i);
        acceptMenu();
      });
      box.appendChild(row);
    });
    const count = el("div", "term-complete-count", items.length + (items.length === 1 ? " match" : " matches") + " · Tab next · Enter pick · Esc cancel");
    box.appendChild(count);
    host.appendChild(box);
    menu.el = box;
    placeMenu(box);
    refreshGhost();
  }

  function placeMenu(box) {
    box.style.left = Math.max(8, input.offsetLeft - 8) + "px";
  }

  function pick(i) {
    if (!menu.el) return;
    const n = Math.min(menu.items.length, 300);
    menu.at = ((i % n) + n) % n;
    menu.el.querySelectorAll(".is-active").forEach((r) => r.classList.remove("is-active"));
    const row = menu.el.querySelector(`[data-index="${menu.at}"]`);
    row?.classList.add("is-active");
    row?.scrollIntoView({ block: "nearest" });
    replaceToken(menu.start, menu.end, menu.items[menu.at].text);
  }

  function acceptMenu() {
    if (!menu.el) return;
    const item = menu.items[menu.at];
    closeMenu(false);
    if (item && !/[/=]$/.test(item.text) && !input.value.slice(input.selectionStart).startsWith(" ")) {
      replaceToken(input.selectionStart, input.selectionStart, " ");
    }
    input.focus();
    refreshGhost();
  }

  function closeMenu(restore) {
    if (!menu.el) return;
    menu.el.remove();
    menu.el = null;
    if (restore && menu.restore != null) {
      input.value = menu.restore + input.value.slice(menu.end);
      const caret = menu.restore.length;
      input.setSelectionRange(caret, caret);
    }
    menu.items = [];
    refreshGhost();
  }

  function openSearch(ses) {
    closeMenu(false);
    if (search.el) { stepSearch(1); return; }
    search.list = merged(ses).slice().reverse();

    const box = el("div", "term-complete term-search");
    const bar = el("div", "term-search-bar");
    bar.append(el("span", "term-search-label", "history"));
    const field = el("input", "term-search-field");
    field.type = "text";
    field.placeholder = "search commands…";
    field.value = input.value;
    field.autocomplete = "off";
    field.spellcheck = false;
    bar.append(field);
    const list = el("div", "term-search-list");
    box.append(bar, list);
    host.appendChild(box);
    placeMenu(box);

    search.el = box;
    search.field = field;
    search.box = list;
    field.addEventListener("input", () => filterSearch());
    field.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); closeSearch(); input.focus(); }
      else if (e.key === "ArrowUp" || (e.key === "r" && e.ctrlKey)) { e.preventDefault(); stepSearch(1); }
      else if (e.key === "ArrowDown" || (e.key === "s" && e.ctrlKey)) { e.preventDefault(); stepSearch(-1); }
      else if (e.key === "Enter" || e.key === "Tab" || e.key === "ArrowRight") { e.preventDefault(); takeSearch(); }
      e.stopPropagation();
    });
    field.addEventListener("blur", () => setTimeout(() => { if (search.el && document.activeElement !== search.field) closeSearch(); }, 150));
    filterSearch();
    field.focus();
    field.select();
    refreshGhost();
  }

  function filterSearch() {
    const q = search.field.value.toLowerCase();
    search.matches = (q ? search.list.filter((c) => c.toLowerCase().includes(q)) : search.list).slice(0, 200);
    search.at = 0;
    search.box.replaceChildren();
    if (!search.matches.length) {
      search.box.append(el("div", "term-complete-count", q ? "no command contains “" + search.field.value + "”" : "history is empty"));
      return;
    }
    search.matches.forEach((c, i) => {
      const row = el("div", "term-complete-row");
      row.dataset.index = String(i);
      const text = el("span", "term-complete-text");
      const at = q ? c.toLowerCase().indexOf(q) : -1;
      if (at >= 0) {
        text.append(c.slice(0, at), el("b", null, c.slice(at, at + q.length)), c.slice(at + q.length));
      } else {
        text.textContent = c;
      }
      row.append(text);
      row.addEventListener("mousedown", (e) => { e.preventDefault(); search.at = i; takeSearch(); });
      search.box.appendChild(row);
    });
    markSearch();
  }

  function stepSearch(dir) {
    if (!search.matches.length) return;
    search.at = Math.max(0, Math.min(search.matches.length - 1, search.at + dir));
    markSearch();
  }

  function markSearch() {
    search.box.querySelectorAll(".is-active").forEach((r) => r.classList.remove("is-active"));
    const row = search.box.querySelector(`[data-index="${search.at}"]`);
    row?.classList.add("is-active");
    row?.scrollIntoView({ block: "nearest" });
  }

  function takeSearch() {
    const c = search.matches[search.at];
    closeSearch();
    if (c != null) setValue(c);
    input.focus();
  }

  function closeSearch() {
    if (!search.el) return;
    search.el.remove();
    search.el = null;
    search.field = null;
    refreshGhost();
  }

  function setValue(v) {
    if (v.includes("\n") && api?.openMulti) {
      closeMenu(false);
      input.value = "";
      api.openMulti(v);
      return;
    }
    input.value = v;
    input.setSelectionRange(v.length, v.length);
    input.scrollLeft = input.scrollWidth;
    refreshGhost();
  }

  function handleKey(e, ses) {
    if (menu.el) {
      if (e.key === "Tab" || e.key === "ArrowDown") { e.preventDefault(); pick(menu.at + (e.shiftKey && e.key === "Tab" ? -1 : 1)); return true; }
      if (e.key === "ArrowUp") { e.preventDefault(); pick(menu.at < 0 ? -1 : menu.at - 1); return true; }
      if (e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        if (menu.at < 0) pick(0);
        acceptMenu();
        return true;
      }
      if (e.key === "Escape") { e.preventDefault(); closeMenu(true); return true; }
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) closeMenu(false);
    }

    if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      nav.list = null;
      complete(ses);
      return true;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      loadShellHistory(api.kind(ses)).then(() => openSearch(ses));
      return true;
    }
    const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
    if (atEnd && suggestion && (e.key === "ArrowRight" || e.key === "End") && !e.shiftKey) {
      e.preventDefault();
      acceptSuggestion((e.ctrlKey || e.altKey) && e.key === "ArrowRight");
      return true;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      historyStep(ses, e.key === "ArrowUp" ? -1 : 1);
      return true;
    }
    if (e.key === "Enter") {
      nav.list = null;
      suggestion = "";
      if (ghost) ghost.style.display = "none";
    }
    return false;
  }

  function attach(options) {
    api = options;
    input = options.input;
    host = options.host;
    host.classList.add("has-termline");
    input.addEventListener("input", () => { nav.list = null; refreshGhost(); });
    input.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") refreshGhost(); });
    input.addEventListener("click", refreshGhost);
    input.addEventListener("scroll", refreshGhost);
    input.addEventListener("blur", () => setTimeout(() => {
      if (menu.el && document.activeElement !== input) closeMenu(false);
    }, 150));
    window.addEventListener("resize", () => { if (menu.el) placeMenu(menu.el); refreshGhost(); });
  }

  window.app.termLine = {
    attach, handleKey, warm, remember, refresh: refreshGhost,
    close() { closeMenu(false); closeSearch(); },
  };
})();
