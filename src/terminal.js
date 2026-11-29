(function () {
  "use strict";

  window.ui = window.ui || {};
  window.app = window.app || {};

  const maxRows = () => Math.max(500, Math.min(100000, Number(window.app.config?.termScrollback) || 5000));
  const WINDOW_ROWS = 200;
  const REDUCED = !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  const PALETTE = {
    black: "#6a6a75", red: "#ff6b6b", green: "#63e6a4", yellow: "#ffd166",
    blue: "#6ea8ff", magenta: "#ff6bcb", cyan: "#5ccfff", white: "#d8d4e8",
    "bright-black": "#8a8a96", "bright-red": "#ff9a9a", "bright-green": "#9cf5c4", "bright-yellow": "#ffe29a",
    "bright-blue": "#9cc2ff", "bright-magenta": "#ff9ad9", "bright-cyan": "#9adfff", "bright-white": "#ffffff",
  };
  const NAMES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
  window.ui.termPalette = PALETTE;

  const ERR_RE = /(^|\s)(error|errors|fatal|panic|exception|traceback|failed|failure|err!|cannot find|no such file|permission denied|refused)\b/i;
  const WARN_RE = /(^|\s)(warn|warning|warnings|deprecated|obsolete|skipped)\b/i;
  const DIM_RE = /(^|\s)(notice|info|debug|verbose|npm notice|added \d+ packages)\b/i;

  const HL_RE = /(\b(?:ready|compiled(?: successfully)?|success(?:fully)?|succeeded|passed|built|done|finished|listening|started|up to date)\b|[✓✔])|(\b(?:error|errors|failed|failure|fatal|panic|exception)\b|ERR!|[✗✖])|(\b(?:warning|warnings|warn|deprecated)\b|⚠)|(\b\d+(?:[.,]\d+)?\s?(?:ms|s|sec|secs|seconds|min|mins|kB|KB|MB|GB|B)\b|\b\d+(?:\.\d+)?%)|(\bv?\d+\.\d+\.\d+(?:-[\w.]+)?\b)/gi;
  const HL_CLASS = ["", "hl-ok", "hl-err", "hl-warn", "hl-num", "hl-ver"];

  const TOKEN_RE = /(\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e])|(\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))|(\x1b[()*+][A-Za-z0-9])|(\x1b[=>78DEHMc])|(\r\n|\n|\r)|([\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f])|([^\x1b\r\n\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+)/g;

  const states = new WeakMap();
  const pendingTargets = new Set();
  let frameQueued = false;
  let frameCount = 0;

  const el = (id) => document.getElementById(id);

  function blankStyle() {
    return { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, inverse: false, strike: false };
  }

  function stateOf(target) {
    let st = states.get(target);
    if (!st) {
      st = { target, queue: [], card: null, rows: [], cursor: -1, overwrite: false, style: blankStyle(), created: 0 };
      states.set(target, st);
    }
    return st;
  }

  function containerOf(st) {
    const card = st.card;
    if (card && card.isConnected) return card.querySelector(".term-card-body");
    return st.target;
  }

  function color256(n) {
    if (n < 8) return PALETTE[NAMES[n]];
    if (n < 16) return PALETTE["bright-" + NAMES[n - 8]];
    if (n < 232) {
      const i = n - 16;
      const v = (x) => (x ? 55 + x * 40 : 0);
      return `rgb(${v(Math.floor(i / 36))}, ${v(Math.floor((i % 36) / 6))}, ${v(i % 6)})`;
    }
    const l = 8 + (n - 232) * 10;
    return `rgb(${l}, ${l}, ${l})`;
  }

  function applySgr(style, params) {
    const p = params === "" ? [0] : params.split(/[;:]/).map((x) => (x === "" ? 0 : Number(x)));
    for (let i = 0; i < p.length; i++) {
      const n = p[i];
      if (n === 0) Object.assign(style, blankStyle());
      else if (n === 1) style.bold = true;
      else if (n === 2) style.dim = true;
      else if (n === 3) style.italic = true;
      else if (n === 4) style.underline = true;
      else if (n === 7) style.inverse = true;
      else if (n === 9) style.strike = true;
      else if (n === 21 || n === 22) { style.bold = false; style.dim = false; }
      else if (n === 23) style.italic = false;
      else if (n === 24) style.underline = false;
      else if (n === 27) style.inverse = false;
      else if (n === 29) style.strike = false;
      else if (n >= 30 && n <= 37) style.fg = PALETTE[NAMES[n - 30]];
      else if (n >= 90 && n <= 97) style.fg = PALETTE["bright-" + NAMES[n - 90]];
      else if (n >= 40 && n <= 47) style.bg = PALETTE[NAMES[n - 40]];
      else if (n >= 100 && n <= 107) style.bg = PALETTE["bright-" + NAMES[n - 100]];
      else if (n === 39) style.fg = null;
      else if (n === 49) style.bg = null;
      else if (n === 38 || n === 48) {
        const key = n === 38 ? "fg" : "bg";
        if (p[i + 1] === 5 && p[i + 2] != null) { style[key] = color256(p[i + 2]); i += 2; }
        else if (p[i + 1] === 2 && p[i + 4] != null) { style[key] = `rgb(${p[i + 2]}, ${p[i + 3]}, ${p[i + 4]})`; i += 4; }
      }
    }
  }

  function newRow(st, kind) {
    const row = { el: document.createElement("div"), segs: [], kind, committed: false, dirty: true, fresh: true };
    const container = containerOf(st);
    container.appendChild(row.el);
    st.rows.push(row);
    if (st.rows.length > WINDOW_ROWS) {
      for (const old of st.rows.splice(0, st.rows.length - WINDOW_ROWS)) if (old.dirty) renderRow(old);
    }
    st.cursor = st.rows.length - 1;
    st.created++;
    return row;
  }

  function writeText(st, text, kind) {
    let row = st.rows[st.cursor];
    if (!row) {
      row = newRow(st, kind);
      st.overwrite = false;
    } else if (st.overwrite) {
      row.segs = [];
      row.committed = false;
      st.overwrite = false;
    }
    const last = row.segs[row.segs.length - 1];
    const style = { ...st.style };
    if (last && sameStyle(last.style, style)) last.text += text;
    else row.segs.push({ text, style });
    row.dirty = true;
  }

  const sameStyle = (a, b) =>
    a.fg === b.fg && a.bg === b.bg && a.bold === b.bold && a.dim === b.dim && a.italic === b.italic &&
    a.underline === b.underline && a.inverse === b.inverse && a.strike === b.strike;

  function newline(st, kind) {
    const row = st.rows[st.cursor];
    if (!row) {
      const blank = newRow(st, kind);
      blank.committed = true;
      st.cursor = st.rows.length;
      st.overwrite = false;
      return;
    }
    row.committed = true;
    row.dirty = true;
    st.cursor++;
    st.overwrite = st.cursor < st.rows.length;
  }

  function csi(st, params, final, kind) {
    if (/^[<=>]/.test(params)) return;
    const n = Math.max(1, Number(params) || 1);
    if (final === "m") { applySgr(st.style, params.replace(/^\?/, "")); return; }
    if (final === "K") {
      const row = st.rows[st.cursor];
      if (row && (params === "" || params === "0" || params === "2")) { row.segs = []; row.dirty = true; row.committed = false; st.overwrite = false; }
      return;
    }
    if (final === "G" || final === "H" || final === "f") { st.overwrite = true; return; }
    if (final === "A" || final === "F") {
      if (!st.rows.length) return;
      st.cursor = Math.max(0, Math.min(st.rows.length, st.cursor) - n);
      st.overwrite = true;
      return;
    }
    if (final === "B" || final === "E") {
      for (let i = 0; i < n; i++) newline(st, kind);
      return;
    }
    if (final === "J") {
      if (params === "2" || params === "3") {
        const box = containerOf(st);
        if (box !== st.target) box.replaceChildren();
        st.rows = [];
        st.cursor = -1;
        st.overwrite = false;
        return;
      }
      if (st.cursor >= st.rows.length) return;
      const keep = st.rows.slice(0, st.cursor + 1);
      for (const r of st.rows.slice(st.cursor + 1)) r.el.remove();
      st.rows = keep;
      const row = st.rows[st.cursor];
      if (row) { row.segs = []; row.dirty = true; row.committed = false; st.overwrite = false; }
    }
  }

  function consume(st, text, kind, budget) {
    TOKEN_RE.lastIndex = 0;
    let lines = 0;
    let m;
    while ((m = TOKEN_RE.exec(text))) {
      if (m[1]) {
        const body = m[1].slice(2);
        const final = body.slice(-1);
        csi(st, body.slice(0, -1).replace(/[ -/]+$/, ""), final, kind);
      } else if (m[5]) {
        if (m[5] === "\r") st.overwrite = true;
        else {
          newline(st, kind);
          lines++;
          if (lines >= budget) return text.slice(TOKEN_RE.lastIndex);
        }
      } else if (m[7]) {
        writeText(st, m[7], kind);
      }
    }
    return "";
  }

  function levelOf(row) {
    if (row.kind !== "stderr" && row.kind !== "out") return row.kind;
    const plain = row.segs.map((s) => s.text).join("");
    if (row.kind === "out") return "out";
    if (!plain.trim()) return "out";
    if (ERR_RE.test(plain)) return "err";
    if (WARN_RE.test(plain)) return "warn";
    if (DIM_RE.test(plain)) return "dim";
    return "out";
  }

  function rgbOf(c) {
    const s = String(c || "").trim();
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) return m[1].split("").map((h) => parseInt(h + h, 16));
    m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
    return m ? [+m[1], +m[2], +m[3]] : null;
  }

  function luminance(rgb) {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }

  function readable(fg, bg) {
    const b = rgbOf(bg), f = rgbOf(fg || "#b6b6c0");
    if (!b || !f) return fg;
    const lb = luminance(b), lf = luminance(f);
    if ((Math.max(lb, lf) + 0.05) / (Math.min(lb, lf) + 0.05) >= 4.5) return fg;
    return 1.05 / (lb + 0.05) >= (lb + 0.05) / 0.06 ? "#f4f4f6" : "#16161a";
  }

  function styleSpan(seg) {
    const s = seg.style;
    let fg = s.fg;
    let bg = s.bg;
    if (s.inverse) { const t = fg || "#d8d8e0"; fg = bg || "#1d1d20"; bg = t; }
    if (bg) fg = readable(fg, bg);
    const plain = !fg && !bg && !s.bold && !s.dim && !s.italic && !s.underline && !s.strike;
    if (plain) return null;
    const span = document.createElement("span");
    if (fg) span.style.color = fg;
    if (bg) { span.style.backgroundColor = bg; span.style.borderRadius = "2px"; }
    if (s.bold) span.style.fontWeight = "700";
    if (s.dim) span.style.opacity = "0.62";
    if (s.italic) span.style.fontStyle = "italic";
    const deco = [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ");
    if (deco) span.style.textDecoration = deco;
    return span;
  }

  function highlight(text) {
    const frag = document.createDocumentFragment();
    HL_RE.lastIndex = 0;
    let last = 0;
    let m;
    while ((m = HL_RE.exec(text))) {
      let group = 0;
      for (let g = 1; g < HL_CLASS.length; g++) if (m[g]) { group = g; break; }
      if (!group) continue;
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const span = document.createElement("span");
      span.className = HL_CLASS[group];
      span.textContent = m[0];
      frag.appendChild(span);
      last = HL_RE.lastIndex;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }

  function renderRow(row) {
    const level = levelOf(row);
    row.el.className = "log-line log-" + level;
    const smart = level === "out" || level === "dim" || level === "info";
    const frag = document.createDocumentFragment();
    for (const seg of row.segs) {
      const span = styleSpan(seg);
      if (span) {
        span.textContent = seg.text;
        frag.appendChild(span);
      } else if (smart) {
        frag.appendChild(highlight(seg.text));
      } else {
        frag.appendChild(document.createTextNode(seg.text));
      }
    }
    row.el.replaceChildren(frag);
    if (!row.segs.length) row.el.appendChild(document.createTextNode(""));
    if (row.links?.length) wrapLinks(row.el, row.links);
    linkifyElement(row.el);
    row.dirty = false;
  }

  const LINK_RE = /(?:^|[\s(["'`])((?:[A-Za-z]:[\\/]|[.\\/~])?[\w.\-@+]+(?:[\\/][\w.\-@+]+)*\.[A-Za-z]{1,8})(?::(\d+))?(?::(\d+))?/g;
  const URL_RE = /https?:\/\/[\w.\-]+(?::\d+)?(?:\/[\w.\-~:/?#[\]@!$&'()*+,;=%]*)?/g;

  function linkifyUrls(node) {
    const text = node.textContent;
    if (!text || !/https?:\/\//.test(text)) return true;
    URL_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let match;
    while ((match = URL_RE.exec(text))) {
      if (match.index > last) frag.appendChild(document.createTextNode(text.slice(last, match.index)));
      const link = document.createElement("span");
      link.className = "log-url";
      link.textContent = match[0];
      link.dataset.url = match[0];
      link.title = "Open in browser";
      frag.appendChild(link);
      last = URL_RE.lastIndex;
    }
    if (!frag.childNodes.length) return true;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
    return false;
  }

  function linkifyLine(node) {
    if (!linkifyUrls(node)) return;
    const text = node.textContent;
    if (!text || text.length > 2000 || !/[\\/.]/.test(text)) return;
    if (/https?:\/\//.test(text)) return;
    LINK_RE.lastIndex = 0;
    let match;
    let last = 0;
    let frag = null;
    while ((match = LINK_RE.exec(text))) {
      const whole = match[1];
      if (!whole.includes("/") && !whole.includes("\\")) continue;
      const startsAt = match.index + match[0].length - whole.length
        - (match[2] ? match[2].length + 1 : 0) - (match[3] ? match[3].length + 1 : 0);
      frag = frag || document.createDocumentFragment();
      if (startsAt > last) frag.appendChild(document.createTextNode(text.slice(last, startsAt)));
      const link = document.createElement("span");
      link.className = "log-link";
      link.textContent = text.slice(startsAt, LINK_RE.lastIndex);
      link.dataset.path = whole;
      if (match[2]) link.dataset.line = match[2];
      if (match[3]) link.dataset.column = match[3];
      frag.appendChild(link);
      last = LINK_RE.lastIndex;
    }
    if (!frag) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }

  function wrapLinks(node, links) {
    const texts = [];
    const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) texts.push(c); else if (c.nodeType === 1 && !c.classList.contains("log-url")) walk(c); } };
    walk(node);
    for (let t of texts) {
      for (const link of links) {
        const at = t.nodeValue.indexOf(link.text);
        if (at < 0) continue;
        const rest = t.splitText(at);
        const after = rest.splitText(link.text.length);
        const span = document.createElement("span");
        span.className = "log-url";
        span.textContent = link.text;
        span.dataset.url = link.url;
        span.title = link.url;
        rest.replaceWith(span);
        t = after;
      }
    }
  }

  function linkifyElement(node) {
    const texts = [];
    for (const child of node.childNodes) {
      if (child.nodeType === 3) texts.push(child);
      else if (child.nodeType === 1 && !child.classList.contains("log-url") && !child.classList.contains("log-link")) linkifyElement(child);
    }
    for (const t of texts) linkifyLine(t);
  }

  const scrolls = new WeakMap();

  function scroller(target) {
    return target?.closest?.(".output-content.is-split > .term-view") || el("output-content");
  }

  function scrollOf(box) {
    let sc = scrolls.get(box);
    if (sc) return sc;
    sc = { sticky: true, anim: 0, programmatic: false, userAt: 0 };
    scrolls.set(box, sc);
    box.addEventListener("scroll", () => {
      if (sc.programmatic) { sc.programmatic = false; return; }
      const away = box.scrollHeight - box.scrollTop - box.clientHeight;
      if (away < 6) sc.sticky = true;
      else if (Date.now() - sc.userAt < 1500) sc.sticky = false;
    }, { passive: true });
    const touched = () => { sc.userAt = Date.now(); };
    box.addEventListener("pointerdown", touched, { passive: true });
    box.addEventListener("keydown", touched, { passive: true });
    box.addEventListener("wheel", (e) => {
      touched();
      if (e.deltaY < 0) {
        sc.sticky = false;
        if (sc.anim) { cancelAnimationFrame(sc.anim); sc.anim = 0; }
      }
    }, { passive: true });
    return sc;
  }

  function glide(box) {
    if (!box) return;
    const sc = scrollOf(box);
    if (!sc.sticky || sc.anim) return;
    if (REDUCED) {
      sc.programmatic = true;
      box.scrollTop = box.scrollHeight;
      return;
    }
    const far = box.scrollHeight - box.clientHeight - box.scrollTop;
    if (far > box.clientHeight * 2) { sc.programmatic = true; box.scrollTop = box.scrollHeight - box.clientHeight * 2; }
    const step = () => {
      const target = box.scrollHeight - box.clientHeight;
      const diff = target - box.scrollTop;
      if (!sc.sticky || diff <= 1 || !box.clientHeight) {
        sc.anim = 0;
        return;
      }
      sc.programmatic = true;
      const before = box.scrollTop;
      box.scrollTop += Math.max(1, Math.ceil(diff * 0.14));
      if (box.scrollTop === before) { sc.anim = 0; return; }
      sc.anim = requestAnimationFrame(step);
    };
    sc.anim = requestAnimationFrame(step);
  }

  const jumps = new WeakMap();

  window.ui.termFollow = function (target) {
    const box = scroller(target);
    if (box) glide(box);
  };

  window.ui.termJump = function (pane, dir) {
    const box = scroller(pane);
    if (!box || !pane) return false;
    const cards = [...pane.querySelectorAll(".term-card")].filter((c) => c.offsetParent);
    if (!cards.length) return false;
    const sc = scrollOf(box);
    const base = box.getBoundingClientRect().top - box.scrollTop;
    const topOf = (c) => c.getBoundingClientRect().top - base - 8;
    const smooth = REDUCED ? "auto" : "smooth";
    const j = jumps.get(pane);
    let at;
    if (j && cards.includes(j.card) && (Math.abs(box.scrollTop - j.scroll) < 4 || Date.now() - j.when < 700)) at = cards.indexOf(j.card);
    else if (dir < 0) at = cards.length;
    else { const i = cards.findIndex((c) => topOf(c) > box.scrollTop + 4); at = i < 0 ? cards.length - 1 : i - 1; }
    const to = Math.max(0, at + dir);
    if (sc.anim) { cancelAnimationFrame(sc.anim); sc.anim = 0; }
    for (const c of pane.querySelectorAll(".term-card.is-jumped")) c.classList.remove("is-jumped");
    if (to >= cards.length) {
      jumps.delete(pane);
      sc.sticky = true;
      box.scrollTo({ top: box.scrollHeight, behavior: smooth });
      return true;
    }
    const card = cards[to];
    const top = Math.max(0, Math.min(topOf(card), box.scrollHeight - box.clientHeight));
    sc.sticky = false;
    sc.userAt = Date.now();
    box.scrollTo({ top, behavior: smooth });
    jumps.set(pane, { card, scroll: top, when: Date.now() });
    card.classList.add("is-jumped");
    clearTimeout(card._jumped);
    card._jumped = setTimeout(() => card.classList.remove("is-jumped"), 1200);
    return true;
  };

  function pinBottom(box) {
    const sc = scrolls.get(box);
    if (sc && !sc.sticky) return;
    if (sc?.anim) { cancelAnimationFrame(sc.anim); sc.anim = 0; }
    if (sc) sc.programmatic = true;
    box.scrollTop = box.scrollHeight;
  }

  if (window.ResizeObserver) {
    const pinRo = new ResizeObserver((entries) => { for (const e of entries) pinBottom(e.target); });
    const watchOut = () => {
      const out = el("output-content");
      if (!out || out.__pin) return;
      out.__pin = true;
      pinRo.observe(out);
      for (const v of out.children) if (v.classList.contains("term-view")) pinRo.observe(v);
      new MutationObserver((list) => {
        for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList.contains("term-view")) pinRo.observe(n);
      }).observe(out, { childList: true });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchOut, { once: true });
    else watchOut();
  }

  function visibleScrollers() {
    const out = el("output-content");
    if (!out) return [];
    if (!out.classList.contains("is-split")) return [out];
    return [...out.children].filter((v) => v.classList.contains("term-view") && v.style.display !== "none");
  }

  window.ui.termFollow = function () {
    for (const box of visibleScrollers()) {
      scrollOf(box).sticky = true;
      glide(box);
    }
  };

  function cellColor(cell, fg) {
    if (fg ? cell.isFgDefault() : cell.isBgDefault()) return null;
    const v = fg ? cell.getFgColor() : cell.getBgColor();
    if (fg ? cell.isFgPalette() : cell.isBgPalette()) return color256(v);
    if (fg ? cell.isFgRGB() : cell.isBgRGB()) return `rgb(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255})`;
    return null;
  }

  function cellStyle(cell) {
    return {
      fg: cellColor(cell, true), bg: cellColor(cell, false),
      bold: !!cell.isBold(), dim: !!cell.isDim(), italic: !!cell.isItalic(), underline: !!cell.isUnderline(),
      inverse: !!cell.isInverse(), strike: !!cell.isStrikethrough(),
    };
  }

  function lineSegs(buf, y0, y1, cell) {
    const segs = [];
    let cur = null;
    for (let y = y0; y <= y1; y++) {
      const line = buf.getLine(y);
      if (!line) continue;
      let end = line.length;
      if (y === y1) {
        while (end > 0) {
          line.getCell(end - 1, cell);
          if (cell.getChars() || !cell.isBgDefault() || cell.isInverse()) break;
          end--;
        }
      }
      for (let x = 0; x < end; x++) {
        line.getCell(x, cell);
        if (cell.getWidth() === 0) continue;
        const ch = cell.getChars() || " ";
        const st = cellStyle(cell);
        if (cur && sameStyle(cur.style, st)) cur.text += ch;
        else { cur = { text: ch, style: st }; segs.push(cur); }
      }
    }
    return segs;
  }

  const segKey = (segs) => segs.map((g) => g.text + "\u0001" + g.style.fg + g.style.bg + (+g.style.bold) + (+g.style.dim) + (+g.style.italic) + (+g.style.underline) + (+g.style.inverse) + (+g.style.strike)).join("\u0002");

  function newEmu(st) {
    const size = st.size || { cols: 120, rows: 30 };
    const term = new window.Terminal({ cols: Math.max(10, size.cols), rows: Math.max(2, size.rows), scrollback: maxRows(), allowProposedApi: true });
    if (window.Unicode11Addon?.Unicode11Addon) {
      try { term.loadAddon(new window.Unicode11Addon.Unicode11Addon()); term.unicode.activeVersion = "11"; } catch (_) {}
    }
    const emu = { term, rows: [], frozen: 0, origin: term.registerMarker(0), mark: null, dirty: false, reset: false, flushed: false, flushing: false, cell: null, links: [], open: null };
    term.parser.registerOscHandler(8, (data) => {
      const i = data.indexOf(";");
      const url = i < 0 ? "" : data.slice(i + 1);
      const b = term.buffer.active;
      const here = { y: b.baseY + b.cursorY, x: b.cursorX };
      if (emu.open) {
        const { url: was, y, x } = emu.open;
        let text = "";
        for (let row = y; row <= here.y; row++) {
          const line = b.getLine(row);
          if (!line) continue;
          text += line.translateToString(false, row === y ? x : 0, row === here.y ? here.x : undefined);
        }
        text = text.trim();
        if (text && /^(https?:|mailto:|file:)/i.test(was) && !emu.links.some((l) => l.text === text && l.url === was)) {
          emu.links.push({ text, url: was });
          if (emu.links.length > 300) emu.links.shift();
        }
        emu.open = null;
      }
      if (url) emu.open = { url, y: here.y, x: here.x };
      return false;
    });
    term.parser.registerCsiHandler({ final: "J" }, (params) => {
      const p = params[0];
      if (p === 2 || p === 3) {
        emu.origin?.dispose();
        emu.origin = term.registerMarker(-term.buffer.active.cursorY);
        emu.mark?.dispose();
        emu.mark = null;
        emu.reset = true;
      }
      return false;
    });
    return emu;
  }

  function emuTarget(st, emu) {
    emu.dirty = true;
    pendingTargets.add(st.target);
    schedule();
  }

  function feedEmu(st, text) {
    if (!st.emu) st.emu = newEmu(st);
    const emu = st.emu;
    emu.flushed = false;
    emu.term.write(text, () => { if (st.emu === emu) emuTarget(st, emu); });
  }

  function renderEmu(st, emu, limit) {
    const term = emu.term;
    const buf = term.buffer.active;
    emu.cell = emu.cell || buf.getNullCell();
    const body = containerOf(st);
    if (emu.reset) {
      for (const r of emu.rows) r.el.remove();
      emu.rows = [];
      emu.frozen = 0;
      emu.reset = false;
    }
    const origin = emu.origin && !emu.origin.isDisposed && emu.origin.line >= 0 ? emu.origin.line : 0;
    let y = emu.mark && !emu.mark.isDisposed && emu.mark.line >= 0 ? Math.max(origin, emu.mark.line) : origin;
    const cursorLine = buf.baseY + buf.cursorY;
    let end = Math.max(cursorLine, buf.baseY + term.rows - 1);
    while (end >= y) {
      const line = buf.getLine(end);
      if (line && (line.translateToString(true).length || end < cursorLine || (end === cursorLine && buf.cursorX > 0))) break;
      end--;
    }
    let idx = emu.frozen;
    let frozenTo = -1;
    let budget = limit || Infinity;
    let made = 0;
    while (y <= end && budget > 0) {
      let yEnd = y;
      while (yEnd + 1 <= end && buf.getLine(yEnd + 1)?.isWrapped) yEnd++;
      const segs = lineSegs(buf, y, yEnd, emu.cell);
      const key = segKey(segs);
      let row = emu.rows[idx];
      if (!row) {
        row = { el: document.createElement("div"), segs: [], kind: "stderr", committed: true, dirty: true, fresh: false, key: null };
        body.appendChild(row.el);
        emu.rows.push(row);
        made++;
      }
      if (row.key !== key || row.linkCount !== emu.links.length) {
        row.key = key;
        row.segs = segs;
        row.links = emu.links;
        row.linkCount = emu.links.length;
        renderRow(row);
        budget--;
      }
      if (yEnd < buf.baseY && idx === emu.frozen) { emu.frozen++; frozenTo = yEnd + 1; }
      idx++;
      y = yEnd + 1;
    }
    const done = y > end;
    if (done && emu.rows.length > idx) for (const r of emu.rows.splice(idx)) r.el.remove();
    if (frozenTo >= 0) {
      emu.mark?.dispose();
      emu.mark = term.registerMarker(frozenTo - cursorLine);
    }
    st.created += made;
    emu.dirty = !done;
    return made;
  }

  function finishEmu(st) {
    const emu = st.emu;
    if (!emu) return;
    renderEmu(st, emu);
    try { emu.term.dispose(); } catch (_) {}
    st.emu = null;
    st.rows = [];
    st.cursor = -1;
    st.overwrite = false;
  }

  window.ui.termSize = function (target, cols, rows) {
    if (!target || !cols || !rows) return;
    const st = stateOf(target);
    st.size = { cols, rows };
    if (st.emu) { try { st.emu.term.resize(Math.max(10, cols), Math.max(2, rows)); } catch (_) {} emuTarget(st, st.emu); }
  };

  function schedule() {
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(frame);
  }

  function frame() {
    frameQueued = false;
    frameCount++;
    const grew = new Set();

    for (const target of Array.from(pendingTargets)) {
      const st = stateOf(target);
      if (!target.isConnected) {
        if (target.classList?.contains("term-pane")) continue;
        window.ui.termDrop(target);
        continue;
      }

      let queued = 0;
      for (const item of st.queue) if (item.text) queued += (item.text.match(/\n/g) || []).length;
      let budget = Math.min(1200, Math.max(24, queued));
      const before = st.created;

      while (st.queue.length && budget > 0) {
        const item = st.queue[0];
        const toEmu = item.kind === "pty" && !item.type && st.card && window.Terminal;
        if (st.emu && !toEmu) {
          if (!st.emu.flushed) {
            const emu = st.emu;
            if (!emu.flushing) { emu.flushing = true; emu.term.write("", () => { emu.flushing = false; emu.flushed = true; pendingTargets.add(target); schedule(); }); }
            break;
          }
          finishEmu(st);
        }
        if (item.type === "begin") { st.queue.shift(); beginCard(st, item); continue; }
        if (item.type === "end") { st.queue.shift(); endCard(st, item); item.done?.(); continue; }
        if (item.type === "image") { st.queue.shift(); addImage(st, item); budget--; continue; }
        if (item.type === "hold") {
          if (!item.parts) break;
          st.queue.splice(0, 1, ...item.parts.map((p) => (p.image ? { type: "image", src: p.image.src, w: p.image.w, h: p.image.h } : { text: p.text + "\n", kind: "stderr" })).filter((q) => q.type || q.text.trim()));
          continue;
        }
        if (toEmu) { st.queue.shift(); feedEmu(st, item.text); budget--; continue; }
        if (item.kind === "pty") item.kind = "stderr";
        const used = (item.text.match(/\n/g) || []).length;
        const rest = consume(st, item.text, item.kind, budget);
        if (rest) {
          item.text = rest;
          budget = 0;
        } else {
          st.queue.shift();
          budget -= used;
        }
      }

      if (st.emu?.dirty) renderEmu(st, st.emu, 1500);
      if (st.emu?.dirty || (st.emu && st.queue.length)) pendingTargets.add(target);
      const added = st.created - before;
      const animate = !REDUCED && added > 0 && added <= 6;
      for (const row of st.rows) {
        if (!row.dirty) continue;
        renderRow(row);
        if (row.fresh) {
          row.fresh = false;
          if (animate) row.el.classList.add("term-enter");
        }
      }
      if (added) grew.add(scroller(target));
      if (!st.queue.length && !st.emu?.dirty) { pendingTargets.delete(target); st.pending = 0; st.shedMark = 0; }

      if (frameCount % 30 === 0) trim(target);
    }

    for (const box of grew) glide(box);
    for (const target of pendingTargets) glide(scroller(target));
    if (pendingTargets.size) schedule();
  }

  function trim(target) {
    const lines = target.getElementsByClassName("log-line");
    const extra = lines.length - maxRows();
    if (extra <= 0) return;
    const doomed = Array.prototype.slice.call(lines, 0, extra);
    const cards = new Set();
    for (const line of doomed) {
      const card = line.closest(".term-card");
      if (card) cards.add(card);
    }
    for (const line of doomed) line.remove();
    for (const card of cards) {
      if (!card.classList.contains("is-running") && !card.querySelector(".log-line")) card.remove();
    }
  }

  function addImage(st, item) {
    const body = containerOf(st);
    if (!body) return;
    const row = document.createElement("div");
    row.className = "log-line log-image";
    const img = document.createElement("img");
    img.src = item.src;
    img.alt = "Image from the terminal";
    img.draggable = false;
    if (item.w) img.style.width = item.w + "px";
    row.appendChild(img);
    body.appendChild(row);
    st.created++;
  }

  window.ui.logHold = function (target) {
    const out = target || el("output-content");
    if (!out) return null;
    const st = stateOf(out);
    const item = { type: "hold", parts: null };
    st.queue.push(item);
    const fill = (parts) => {
      if (item.parts) return;
      item.parts = Array.isArray(parts) ? parts : [];
      pendingTargets.add(out);
      schedule();
    };
    setTimeout(() => fill([]), 5000);
    return { fill };
  };

  window.ui.logImage = function (target, src, w, h) {
    const out = target || el("output-content");
    if (!out || !/^data:image\//.test(String(src))) return;
    const st = stateOf(out);
    st.queue.push({ type: "image", src, w, h });
    pendingTargets.add(out);
    schedule();
  };

  window.ui.logTo = function (target, text, kind = "out") {
    const out = target || el("output-content");
    if (!out) return;
    const raw = String(text ?? "");
    window.ui.noteDevServer?.(raw.replace(/\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, ""));
    const st = stateOf(out);
    const tail = st.queue[st.queue.length - 1];
    const structured = kind === "out" || kind === "stderr" || kind === "pty";
    const text2 = structured ? raw : raw.replace(/\r?\n?$/, "") + "\n";
    if (tail && !tail.type && tail.kind === kind && structured) tail.text += text2;
    else {
      if (!structured) {
        const row = st.rows[st.cursor];
        const lastText = [...st.queue].reverse().find((q) => !q.type);
        if ((row && !row.committed) || (lastText && !/\n$/.test(lastText.text))) st.queue.push({ text: "\n", kind: lastText?.kind || row?.kind || "out" });
      }
      st.queue.push({ text: text2, kind });
    }
    if (st.queue.length > 4000) st.queue.splice(0, st.queue.length - 4000);
    st.pending = (st.pending || 0) + text2.length;
    if (st.pending > (st.shedMark || 64 * 1024)) shed(st);
    pendingTargets.add(out);
    schedule();
  };

  function shed(st) {
    const lines = (t) => { let n = 0, i = -1; while ((i = t.indexOf("\n", i + 1)) >= 0) n++; return n; };
    let total = 0;
    for (const q of st.queue) if (!q.type) total += lines(q.text);
    let drop = total - maxRows();
    if (drop > 0) {
      for (const q of st.queue) {
        if (q.type || drop <= 0) continue;
        const n = lines(q.text);
        if (n <= drop) { drop -= n; q.text = ""; continue; }
        let at = -1;
        for (let k = 0; k < drop; k++) at = q.text.indexOf("\n", at + 1);
        q.text = q.text.slice(at + 1);
        drop = 0;
      }
      st.queue = st.queue.filter((q) => q.type || q.text);
    }
    st.pending = 0;
    for (const q of st.queue) if (!q.type) st.pending += q.text.length;
    st.shedMark = Math.max(64 * 1024, st.pending * 2);
  }

  window.ui.log = function (text, kind = "out") {
    const pane = window.app.terminalPane?.();
    window.ui.logTo(pane || el("output-content"), text, kind);
  };

  function elapsed(ms) {
    if (ms < 1000) return ms + " ms";
    if (ms < 60000) return (ms / 1000).toFixed(1) + " s";
    const m = Math.floor(ms / 60000);
    return m + " min " + Math.round((ms % 60000) / 1000) + " s";
  }

  function icon(name, size) {
    return window.Icons?.svg?.(name, size || 12) || "";
  }

  function beginCard(st, item) {
    if (st.card) endCard(st, { code: null, stopped: true, silent: true });
    const box = scroller(st.target);
    if (box) scrollOf(box).sticky = true;
    for (const row of st.rows) if (row.dirty) renderRow(row);
    const card = document.createElement("div");
    card.className = "term-card is-running" + (REDUCED ? "" : " term-enter");
    card.dataset.command = item.command;
    card.dataset.cwd = item.cwd || "";
    card.dataset.start = String(Date.now());

    const head = document.createElement("div");
    head.className = "term-card-head";

    const stateEl = document.createElement("span");
    stateEl.className = "term-card-state";
    stateEl.innerHTML = '<span class="term-spin"></span>';

    const cmd = document.createElement("span");
    cmd.className = "term-card-cmd";
    const many = item.command.split("\n");
    cmd.textContent = many.length > 1 ? many[0].trim() + "  · " + many.length + " lines" : item.command;
    if (many.length > 1) cmd.title = item.command;

    const meta = document.createElement("span");
    meta.className = "term-card-meta";
    const dir = document.createElement("span");
    dir.className = "term-card-dir";
    dir.textContent = item.label || "";
    const time = document.createElement("span");
    time.className = "term-card-time";
    time.textContent = "0.0 s";
    meta.append(dir, time);

    const actions = document.createElement("span");
    actions.className = "term-card-actions";
    for (const [act, ico, tip] of [["toggle", "chev-down", "Collapse"], ["copy", "copy", "Copy output"], ["rerun", "rotate", "Run again"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.act = act;
      b.title = tip;
      b.innerHTML = icon(ico, 12);
      actions.appendChild(b);
    }

    head.append(stateEl, cmd, meta, actions);
    const body = document.createElement("div");
    body.className = "term-card-body";
    card.append(head, body);
    st.target.appendChild(card);

    st.card = card;
    st.rows = [];
    st.cursor = -1;
    st.overwrite = false;
    st.style = blankStyle();
    card._timer = setInterval(() => {
      time.textContent = elapsed(Date.now() - Number(card.dataset.start));
    }, 1000);
  }

  function endCard(st, item) {
    const card = st.card;
    if (!card) return;
    clearInterval(card._timer);
    const open = st.rows[st.cursor];
    if (open && !open.committed) { open.committed = true; open.dirty = true; }
    for (const row of st.rows) if (row.dirty) renderRow(row);

    card.classList.remove("is-running");
    const stateEl = card.querySelector(".term-card-state");
    const time = card.querySelector(".term-card-time");
    const took = Date.now() - Number(card.dataset.start);
    if (time) time.textContent = item.took || elapsed(took);
    if (item.restored) card.classList.add("is-restored");
    if (item.detached) {
      card.classList.add("is-stopped");
      stateEl.textContent = "›";
      stateEl.title = "Sent to the shell";
      if (time) time.textContent = "";
    } else if (item.paused) {
      card.classList.add("is-paused");
      stateEl.textContent = "❚❚";
      stateEl.title = "Paused with Ctrl+Z";
      const note = document.createElement("span");
      note.className = "term-card-code term-card-paused";
      note.textContent = "paused · fg brings it back";
      card.querySelector(".term-card-meta")?.prepend(note);
    } else if (item.stopped) {
      card.classList.add("is-stopped");
      stateEl.innerHTML = '<span class="term-stop"></span>';
      stateEl.title = "Stopped";
    } else if (item.code == null && !item.error) {
      const body = card.querySelector(".term-card-body");
      while (body?.lastElementChild && !body.lastElementChild.textContent.trim()) body.lastElementChild.remove();
      card.classList.add("is-done");
      stateEl.textContent = "•";
      stateEl.title = "Finished · this shell does not report exit codes";
    } else if (item.code === 0) {
      card.classList.add("is-ok");
      stateEl.textContent = "✓";
      stateEl.title = "Finished";
    } else {
      card.classList.add("is-fail");
      stateEl.textContent = "✗";
      stateEl.title = item.error ? String(item.error) : "Exited with code " + item.code;
      const code = document.createElement("span");
      code.className = "term-card-code";
      code.textContent = item.error ? "failed" : "exit " + item.code;
      card.querySelector(".term-card-meta")?.prepend(code);
      card.dataset.code = String(item.code ?? -1);
      if (window.app.aiChat && card.dataset.command) {
        const fix = document.createElement("button");
        fix.type = "button";
        fix.className = "term-ai-fix";
        fix.dataset.act = "ai-fix";
        fix.title = "Ask the AI assistant to find and fix the problem";
        fix.innerHTML = icon("sparkles", 12) + "<span>Fix with AI</span>";
        card.querySelector(".term-card-meta")?.prepend(fix);
      }
    }
    const lines = card.querySelector(".term-card-body")?.getElementsByClassName("log-line").length || 0;
    card.dataset.lines = String(lines);
    if (!item.detached && !item.silent && !item.restored) {
      document.dispatchEvent(new CustomEvent("cooper:term-card-end", { detail: { card, command: card.dataset.command || "", cwd: card.dataset.cwd || "", code: item.code, stopped: !!item.stopped || !!item.paused } }));
    }
    st.card = null;
    st.rows = [];
    st.cursor = -1;
    st.overwrite = false;
    st.style = blankStyle();
    trim(st.target);
  }

  window.ui.termDrop = function (target) {
    const st = target && states.get(target);
    if (!st) return;
    for (const q of st.queue) q.done?.();
    st.queue = [];
    if (st.emu) { try { st.emu.term.dispose(); } catch (_) {} st.emu = null; }
    for (const card of target.querySelectorAll(".term-card")) clearInterval(card._timer);
    st.card = null;
    st.rows = [];
    pendingTargets.delete(target);
    states.delete(target);
  };

  window.ui.termBegin = function (target, info) {
    if (!target) return;
    const st = stateOf(target);
    st.queue.push({ type: "begin", command: String(info?.command || ""), cwd: info?.cwd || "", label: info?.label || "" });
    pendingTargets.add(target);
    schedule();
  };

  window.ui.termEnd = function (target, info) {
    if (!target) return Promise.resolve();
    const st = stateOf(target);
    let done;
    const drawn = new Promise((resolve) => { done = resolve; });
    st.queue.push({ type: "end", ...(info || {}), done });
    pendingTargets.add(target);
    schedule();
    return drawn;
  };

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (_) {}
      ta.remove();
      return ok;
    }
  }

  document.addEventListener("click", async (e) => {
    const btn = e.target.closest?.(".term-card-actions button, .term-ai-fix");
    if (!btn) return;
    const card = btn.closest(".term-card");
    if (!card) return;
    e.preventDefault();
    const act = btn.dataset.act;
    if (act === "toggle") {
      const closed = card.classList.toggle("collapsed");
      btn.title = closed ? "Expand" : "Collapse";
    } else if (act === "copy") {
      const body = card.querySelector(".term-card-body");
      const ok = await copyText((body?.innerText || "").replace(/\n{3,}/g, "\n\n"));
      window.ui.toast?.(ok ? "Output copied" : "Could not copy", ok ? "ok" : "err", 2000);
    } else if (act === "ai-fix") {
      const body = card.querySelector(".term-card-body");
      window.app.aiChat?.fixTerminal({
        command: card.dataset.command || "",
        cwd: card.dataset.cwd || "",
        code: card.dataset.code || "",
        output: (body?.innerText || "").replace(/\n{3,}/g, "\n\n"),
      });
    } else if (act === "rerun") {
      const command = card.dataset.command;
      if (command) window.app.runCommand?.(command, card.dataset.cwd ? { cwd: card.dataset.cwd } : undefined);
    }
  });

  window.ui.clearOutput = function () {
    const pane = window.app.terminalPane?.() || el("output-content");
    if (!pane) return;
    const st = stateOf(pane);
    st.queue = st.queue.filter((q) => q.type);
    const keep = st.card && st.card.isConnected ? st.card : null;
    pane.replaceChildren(...(keep ? [keep] : []));
    if (keep) keep.querySelector(".term-card-body")?.replaceChildren();
    if (st.emu) {
      const emu = st.emu;
      emu.rows = [];
      emu.frozen = 0;
      emu.origin?.dispose();
      emu.origin = emu.term.registerMarker(0);
      emu.mark?.dispose();
      emu.mark = null;
    }
    st.rows = [];
    st.cursor = -1;
    st.overwrite = false;
    scrollOf(scroller(pane)).sticky = true;
  };

  window.ui.ansiTokens = function (text) {
    const style = blankStyle();
    const out = [];
    const re = /\x1b\[([0-9;]*)m/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), style: { ...style } });
      applySgr(style, m[1]);
      last = re.lastIndex;
    }
    if (last < text.length) out.push({ text: text.slice(last), style: { ...style } });
    return out;
  };

  window.app.terminalBuild = "terminal-v1";
})();
