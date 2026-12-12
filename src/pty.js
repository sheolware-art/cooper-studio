(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const el = (id) => document.getElementById(id);
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);

  const INTEGRATED = ["bash", "zsh", "fish", "powershell", "cmd"];
  const RAW_CAP = 512 * 1024;
  const FIRST_PROMPT_MS = 10000;

  const SEQ = /\x1b\]633;([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\[\?(1049|1047|47)([hl])|(\x1b\[0?c)|(\x1b\[>0?c)|\x1b\[([56])n|\x1b\](1[01]);\?(?:\x07|\x1b\\)|\x1b\]133;([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\]7;([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\]52;([^;\x07\x1b]*);([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\]9;([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\]777;notify;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
  const IMAGE = /\x1bP[0-9;]*q|\x1b\]1337;File=/;
  const CLIP_CAP = 1024 * 1024;
  const COMPLEX = /\x1b\[\d*[CDsu]|\x1b[78]|\x1b\[\d*;\d*r/;
  const ANSI = /\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[P_^][^\x1b]*\x1b\\|\x1b[()*+][A-Za-z0-9]|\x1b[=>78DEHMNOc]/g;

  const hooks = {};

  function available() {
    return !!(TA()?.core?.invoke && TA()?.core?.Channel);
  }

  function tailCut(t) {
    let cut = -1;
    const osc = Math.max(t.lastIndexOf("\x1b]"), t.lastIndexOf("\x1bP"), t.lastIndexOf("\x1b_"));
    if (osc >= 0 && !/\x07|\x1b\\/.test(t.slice(osc + 2))) cut = osc;
    const esc = t.lastIndexOf("\x1b");
    if (esc >= 0 && (cut < 0 || esc < cut)) {
      const rest = t.slice(esc);
      if (rest === "\x1b") cut = esc;
      else if (rest[1] === "[" && !/^\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/.test(rest)) cut = esc;
    }
    if (cut >= 0 && t.length - cut > 4096 && !(t.startsWith("\x1b]52;", cut) && t.length - cut < CLIP_CAP * 1.4)) return -1;
    return cut;
  }

  function fresh() {
    return {
      id: 0, kind: "", shell: "", starting: null,
      carry: "", phase: "idle", integrated: null, atPrompt: false, paste: false,
      outbox: [], cmd: null, inputBuf: "", postBuf: "",
      alt: false, altPending: false, altBuf: [], altTimer: 0, altOffTimer: 0,
      raw: "", live: null, mode: null, modeTimer: 0, polling: false, firstTimer: 0, heard: 0,
    };
  }

  function measure() {
    const c = window.app.config || {};
    const size = Number(c.terminalFontSize) || 12;
    const family = window.app.withSymbols?.(c.terminalFont) || c.terminalFont || "monospace";
    const ctx = (measure.ctx = measure.ctx || document.createElement("canvas").getContext("2d"));
    ctx.font = `${size}px ${family}`;
    const w = ctx.measureText("0123456789abcdefghij").width / 20 || size * 0.6;
    return { w, h: size * 1.75 };
  }

  function cardSize(s) {
    const out = el("output-content");
    const box = s?.view && out?.classList.contains("is-split") ? s.view : out;
    const { w, h } = measure();
    const width = (box?.clientWidth || 0) - 32 - 20;
    const height = (box?.clientHeight || 0) - 24;
    if (width <= 0 || height <= 0) return { cols: 120, rows: 30 };
    return { cols: Math.max(20, Math.floor(width / w)), rows: Math.max(5, Math.floor(height / h)) };
  }

  function write(s, data) {
    const pt = s.pt;
    if (!pt || !data) return;
    if (pt.cmd && data.includes("\x1a")) pt.cmd.pausedAt = Date.now();
    pt.wq = (pt.wq || "") + data;
    pump(s, pt);
  }

  function pump(s, pt) {
    if (!pt.id || pt.writing || !pt.wq) return;
    pt.writing = true;
    const next = () => {
      const chunk = pt.wq;
      pt.wq = "";
      if (!chunk || s.pt !== pt) { pt.writing = false; return; }
      invoke("pty_write", { id: pt.id, data: chunk }).catch(() => {}).then(next);
    };
    next();
  }

  function resizeOne(s) {
    const pt = s.pt;
    if (!pt?.id) return;
    if (pt.live) { fitLive(s, pt); return; }
    const { cols, rows } = cardSize(s);
    if (pt.cols === cols && pt.rows === rows) return;
    pt.cols = cols;
    pt.rows = rows;
    window.ui.termSize?.(s.pane, cols, rows);
    invoke("pty_resize", { id: pt.id, cols, rows }).catch(() => {});
  }

  function resizeAll() {
    for (const s of hooks.sessions?.() || []) resizeOne(s);
  }

  async function ensure(s) {
    if (s.pt?.id) return s.pt;
    if (s.pt?.starting) return s.pt.starting;
    if (!available()) throw new Error("terminal backend is not available");

    const pt = (s.pt = fresh());
    pt.starting = (async () => {
      const { cols, rows } = cardSize();
      const channel = new (TA().core.Channel)();
      channel.onmessage = (ev) => {
        if (s.pt !== pt) return;
        if (ev?.type === "data") feed(s, pt, ev.data || "");
        else if (ev?.type === "exit") exited(s, pt, ev.code);
        else if (ev?.type === "mode" && ev.mode) { pt.pushed = true; pt.modeSeq = (pt.modeSeq || 0) + 1; gotMode(s, pt, ev.mode); }
      };
      const remote = await hooks.remoteFor?.(s);
      const res = await invoke("pty_spawn", {
        shell: remote ? remote.program : hooks.shellFor?.(s) || null,
        cwd: hooks.cwdFor?.(s) || null,
        cols, rows, env: null, onEvent: channel, args: remote ? remote.args : null,
      });
      pt.id = res.id;
      pump(s, pt);
      pt.kind = res.kind;
      pt.shell = res.shell;
      pt.cols = cols;
      pt.rows = rows;
      window.ui.termSize?.(s.pane, cols, rows);
      pt.integrated = INTEGRATED.includes(res.kind) ? null : false;
      if (pt.integrated === null) {
        const born = Date.now();
        const wait = () => {
          if (pt.integrated !== null || s.pt !== pt) return;
          const now = Date.now();
          if (now - born < FIRST_PROMPT_MS * 3 && (!pt.heard || now - pt.heard < FIRST_PROMPT_MS)) { pt.firstTimer = setTimeout(wait, 1000); return; }
          pt.integrated = false;
          flush(s, pt);
        };
        pt.firstTimer = setTimeout(wait, FIRST_PROMPT_MS);
      }
      hooks.onSpawn?.(s, pt);
      return pt;
    })();

    try {
      await pt.starting;
    } catch (err) {
      if (s.pt === pt) s.pt = null;
      throw err;
    } finally {
      pt.starting = null;
    }
    flush(s, pt);
    return pt;
  }

  async function send(s, text, meta = {}) {
    const pt = await ensure(s);
    pt.outbox.push({ ...meta, text });
    flush(s, pt);
    return pt;
  }

  function flush(s, pt) {
    if (s.pt !== pt || !pt.id || pt.cmd) return;
    if (pt.integrated === null) return;
    if (pt.integrated && !pt.atPrompt) return;
    const item = pt.outbox.shift();
    if (!item) return;

    pt.atPrompt = false;
    pt.inputBuf = "";
    const clear = !pt.dirtyLine ? "" : pt.kind === "powershell" || pt.kind === "cmd" ? "\x1b" : "\x05\x15";
    pt.dirtyLine = false;
    const line = clear + (pt.paste ? "\x1b[200~" + item.text + "\x1b[201~" : item.text) + "\r";
    if (pt.integrated) {
      pt.cmd = item;
      item.sent = true;
      hooks.onDispatch?.(s, item, true);
      write(s, line);
    } else {
      hooks.onDispatch?.(s, item, false);
      write(s, line);
      setTimeout(() => flush(s, pt), 30);
    }
  }

  function strip(t) {
    return String(t).replace(ANSI, "");
  }

  function feed(s, pt, chunk) {
    if (!pt.heard) pt.heard = Date.now();
    let text = pt.carry + chunk;
    pt.carry = "";
    const cut = tailCut(text);
    if (cut >= 0) {
      pt.carry = text.slice(cut);
      text = text.slice(0, cut);
    }

    const paste = Math.max(text.lastIndexOf("\x1b[?2004h"), text.lastIndexOf("\x1b[?2004l"));
    if (paste >= 0) pt.paste = text[paste + 7] === "h";

    SEQ.lastIndex = 0;
    let last = 0;
    let m;
    while ((m = SEQ.exec(text))) {
      if (m.index > last) route(s, pt, text.slice(last, m.index));
      last = SEQ.lastIndex;
      if (m[1] !== undefined) { pt.own = true; marker(s, pt, m[1]); }
      else if (m[8] !== undefined) { if (!pt.own) marker(s, pt, m[8].replace(/^D;(-?\d+).*$/, "D;$1")); }
      else if (m[9] !== undefined) { if (!pt.own) marker(s, pt, "P;Cwd=" + fileUrlPath(m[9])); }
      else if (m[11] !== undefined) clipboardWrite(s, m[11]);
      else if (m[12] !== undefined) { if (!/^4;/.test(m[12])) programNotify(s, "", m[12]); }
      else if (m[13] !== undefined) { const i = m[13].indexOf(";"); programNotify(s, i < 0 ? m[13] : m[13].slice(0, i), i < 0 ? "" : m[13].slice(i + 1)); }
      else if (m[2]) altScreen(s, pt, m[3] === "h", m[0]);
      else if (pt.live) pt.live.term.write(m[0]);
      else if (m[4]) write(s, "\x1b[?62;22c");
      else if (m[5]) write(s, "\x1b[>0;10;1c");
      else if (m[6]) write(s, m[6] === "5" ? "\x1b[0n" : "\x1b[1;1R");
      else if (m[7]) write(s, "\x1b]" + m[7] + ";" + (m[7] === "10" ? "rgb:b6b6/b6b6/c0c0" : "rgb:1d1d/1d1d/2020") + "\x1b\\");
      if (s.pt !== pt) return;
    }
    if (last < text.length) route(s, pt, text.slice(last));
  }

  function clipboardWrite(s, data) {
    if (window.app.config?.termClipboardWrite === false || !data || data === "?" || data.length > CLIP_CAP * 1.4) return;
    let text = "";
    try {
      const bin = atob(data.replace(/\s+/g, ""));
      text = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    } catch (_) { return; }
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => hooks.onClipboard?.(s, text)).catch(() => {});
  }

  function programNotify(s, title, body) {
    if (window.app.config?.termProgramNotify === false) return;
    const clean = (v) => String(v || "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200);
    title = clean(title);
    body = clean(body);
    if (!title && !body) return;
    hooks.onNotify?.(s, title, body);
  }

  function openLink(uri) {
    const url = String(uri || "").trim();
    if (/^file:\/\//i.test(url)) {
      const m = /^file:\/\/[^/]*(\/[^#?]*)(?:#L?(\d+)(?::(\d+))?)?/i.exec(url);
      if (!m) return;
      let path = m[1];
      try { path = decodeURIComponent(path); } catch (_) {}
      window.app.openFromLog?.(path, m[2], m[3]);
      return;
    }
    if (!/^(https?:|mailto:)/i.test(url)) { window.ui?.toast?.("Cooper only opens web, mail and file links from the terminal", "info", 3500); return; }
    try { TA()?.shell?.open?.(url); } catch (err) { console.warn("[Cooper] could not open link:", err); }
  }

  function fileUrlPath(url) {
    const m = /^file:\/\/[^/]*(\/.*)$/.exec(String(url));
    if (!m) return "";
    try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
  }

  function rawAppend(pt, seg) {
    pt.raw += seg;
    if (pt.raw.length > RAW_CAP) pt.raw = pt.raw.slice(pt.raw.length - RAW_CAP);
  }

  function route(s, pt, seg) {
    if (!seg) return;
    if (seg.includes("\x07") && !pt.live && pt.phase === "output" && strip(seg).includes("\x07")) hooks.onBell?.(s);

    if (pt.live) {
      if (pt.live.images && IMAGE.test(seg)) pt.live.hadImage = true;
      pt.live.term.write(seg);
      if (pt.phase === "output") rawAppend(pt, seg);
      if (!pt.cmd?.silent) window.ui.noteDevServer?.(strip(seg));
      return;
    }
    if (pt.altPending) { pt.altBuf.push(seg); return; }
    if (pt.phase === "prompt") return;
    if (pt.phase === "input") {
      pt.inputBuf += seg;
      if (pt.kind === "cmd" && pt.cmd) {
        const nl = pt.inputBuf.indexOf("\n");
        if (nl >= 0) {
          const rest = pt.inputBuf.slice(nl + 1);
          marker(s, pt, "C");
          route(s, pt, rest);
        }
      }
      return;
    }
    if (pt.phase === "post") { pt.postBuf += seg; return; }

    if (pt.phase === "output") {
      rawAppend(pt, seg);
      if (pt.cmd?.silent) return;
      if (IMAGE.test(seg) && window.app.config?.termImages !== false && window.ImageAddon?.ImageAddon) {
        openLive(s, pt, "raw", pt.raw.endsWith(seg) ? pt.raw.slice(0, pt.raw.length - seg.length) : pt.raw);
        if (pt.live) {
          if (pt.live.images) pt.live.hadImage = true;
          if (pt.raw.endsWith(seg)) pt.live.term.write(seg);
          return;
        }
      }
      if (pt.mode && !pt.mode.canonical && COMPLEX.test(seg)) {
        openLive(s, pt, "raw", pt.raw);
        return;
      }
    }
    window.ui.logTo?.(s.pane, seg, pt.phase === "output" ? "pty" : "stderr");
  }

  function leftover(pt) {
    const text = pt.inputBuf;
    pt.inputBuf = "";
    const lines = text.split("\n");
    const probe = String(pt.cmd?.text || "").replace(/\s+/g, " ").trim().slice(0, 16);
    let at = 0;
    if (probe) {
      for (let i = 0; i < lines.length; i++) {
        if (strip(lines[i]).replace(/\s+/g, " ").includes(probe)) { at = i; break; }
      }
    }
    return visibleLines(lines.slice(at + 1).join("\n"));
  }

  function marker(s, pt, body) {
    if (pt.integrated !== true) {
      pt.integrated = true;
      clearTimeout(pt.firstTimer);
    }
    const at = body.indexOf(";");
    const kind = at < 0 ? body : body.slice(0, at);
    const arg = at < 0 ? "" : body.slice(at + 1);

    if (kind !== "D" && kind !== "P" && pt.phase === "post") flushPost(s, pt);

    if (kind === "A") {
      if (pt.kind === "cmd" && pt.cmd) {
        stopWatch(pt);
        finish(s, pt, null);
        pt.phase = "prompt";
        pt.atPrompt = true;
        setTimeout(() => flush(s, pt), 0);
        return;
      }
      if (pt.cmd && pt.phase === "output") return;
      if (pt.cmd) {
        const cmd = pt.cmd;
        const rest = leftover(pt);
        clearTimeout(pt.refuse);
        pt.refuse = setTimeout(() => {
          pt.refuse = 0;
          if (s.pt !== pt || pt.cmd !== cmd || pt.phase === "output") return;
          pt.dirtyLine = true;
          if (rest && !cmd.silent) window.ui.logTo?.(s.pane, rest + "\n", "stderr");
          finish(s, pt, 1);
          flush(s, pt);
        }, 400);
      }
      pt.phase = "prompt";
      pt.atPrompt = true;
      setTimeout(() => flush(s, pt), 0);
    } else if (kind === "B") {
      pt.phase = "input";
      pt.inputBuf = "";
    } else if (kind === "C") {
      clearTimeout(pt.refuse);
      pt.refuse = 0;
      pt.phase = "output";
      pt.inputBuf = "";
      pt.raw = "";
      pt.mode = null;
      watchMode(s, pt);
      hooks.onStart?.(s, pt.cmd);
    } else if (kind === "D") {
      const code = Number(arg);
      const wasInput = pt.phase === "input" || pt.phase === "prompt";
      clearTimeout(pt.refuse);
      pt.refuse = 0;
      stopWatch(pt);
      if (pt.phase !== "post") pt.postBuf = "";
      pt.phase = "post";
      if (pt.live && !pt.alt) closeLive(s, pt, true);
      if (pt.cmd) {
        if (wasInput) {
          pt.dirtyLine = true;
          const rest = leftover(pt);
          if (rest && !pt.cmd.silent) window.ui.logTo?.(s.pane, rest + "\n", "stderr");
        }
        finish(s, pt, Number.isFinite(code) ? code : 0);
      }
    } else if (kind === "P" && arg.startsWith("Path=")) {
      s.path = arg.slice(5);
    } else if (kind === "P" && arg.startsWith("Cwd=")) {
      const dir = arg.slice(4);
      if (dir && dir !== s.cwd) {
        s.cwd = dir;
        hooks.onCwd?.(s);
      }
    }
  }

  function flushPost(s, pt) {
    const text = pt.postBuf || "";
    pt.postBuf = "";
    pt.phase = "idle";
    const kept = visibleLines(text);
    if (kept) window.ui.logTo?.(s.pane, kept + "\n", "stderr");
  }

  function visibleLines(text) {
    const out = [];
    const parts = String(text).split("\n");
    const last = parts.pop();
    for (const part of parts) {
      const line = drawLine(part).text.replace(/\s+$/, "");
      if (line.trim()) out.push(line);
    }
    const tail = drawLine(last);
    if (tail.col > 0 && tail.text.trim()) out.push(tail.text.replace(/\s+$/, ""));
    return out.join("\n");
  }

  const LINE_TOKEN = /\x1b\[(\d*)K|\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[P_^][^\x1b]*\x1b\\|\x1b[()*+][A-Za-z0-9]|\x1b[=>78DEHMNOc]|\r|\x08|[^\x1b\r\x08]/gu;

  function drawLine(raw) {
    const cells = [];
    let col = 0;
    LINE_TOKEN.lastIndex = 0;
    let m;
    while ((m = LINE_TOKEN.exec(raw))) {
      const t = m[0];
      if (m[1] !== undefined) {
        if (m[1] === "" || m[1] === "0") cells.length = Math.min(cells.length, col);
        else if (m[1] === "1") for (let i = 0; i <= col && i < cells.length; i++) cells[i] = " ";
        else if (m[1] === "2") cells.length = 0;
      } else if (t === "\r") col = 0;
      else if (t === "\x08") col = Math.max(0, col - 1);
      else if (t[0] === "\x1b") continue;
      else if (t >= " " || t === "\t") { cells[col] = t; col++; }
    }
    let text = "";
    for (let i = 0; i < cells.length; i++) text += cells[i] ?? " ";
    return { text, col };
  }

  function finish(s, pt, code) {
    const cmd = pt.cmd;
    if (!cmd) return;
    pt.cmd = null;
    pt.mode = null;
    hooks.onEnd?.(s, cmd, code);
  }

  function altScreen(s, pt, on, seq) {
    pt.alt = on;
    clearTimeout(pt.altOffTimer);
    if (on) {
      if (pt.live) {
        pt.live.term.write(seq);
        if (pt.live.reason !== "alt") hooks.onFullScreen?.(s, true);
        pt.live.reason = "alt";
        pt.live.wasAlt = true;
        return;
      }
      if (pt.altPending) { pt.altBuf.push(seq); return; }
      pt.altPending = true;
      pt.altBuf = [seq];
      clearTimeout(pt.altTimer);
      pt.altTimer = setTimeout(() => {
        if (!pt.altPending || s.pt !== pt) return;
        pt.altPending = false;
        const replay = pt.altBuf.join("");
        pt.altBuf = [];
        openLive(s, pt, "alt", replay);
      }, 60);
      return;
    }

    if (pt.altPending) {
      clearTimeout(pt.altTimer);
      pt.altPending = false;
      pt.altBuf = [];
      return;
    }
    if (pt.live) {
      pt.live.term.write(seq);
      pt.altOffTimer = setTimeout(() => { if (s.pt === pt && pt.live && !pt.alt) closeLive(s, pt, false); }, 150);
    }
  }

  function watchMode(s, pt) {
    stopWatch(pt);
    if (!pt.pushed) pt.modeTimer = setInterval(() => pollMode(s, pt), 200);
    pollMode(s, pt);
  }

  function gotMode(s, pt, mode) {
    pt.lastMode = mode;
    if (s.pt !== pt || pt.phase !== "output") return;
    pt.mode = mode;
    if (mode.canonical && pt.live && pt.live.reason === "raw" && !pt.alt && !pt.live.hadImage) closeLive(s, pt, true);
    hooks.onMode?.(s, mode);
  }

  function stopWatch(pt) {
    clearInterval(pt.modeTimer);
    pt.modeTimer = 0;
  }

  async function pollMode(s, pt) {
    if (s.pt !== pt || !pt.id || pt.polling || pt.phase !== "output") return;
    pt.polling = true;
    try {
      const seq = pt.modeSeq || 0;
      const mode = await invoke("pty_mode", { id: pt.id });
      if ((pt.modeSeq || 0) === seq) gotMode(s, pt, mode);
    } catch (_) {
    } finally {
      pt.polling = false;
    }
  }

  async function mode(s) {
    const pt = s.pt;
    if (!pt?.id) return null;
    try { pt.mode = await invoke("pty_mode", { id: pt.id }); } catch (_) {}
    return pt.mode;
  }

  function theme() {
    const p = window.ui.termPalette || {};
    const css = getComputedStyle(document.documentElement);
    const accent = (css.getPropertyValue("--accent") || "").trim() || "#5ccfff";
    return {
      background: "#1d1d20",
      foreground: "#b6b6c0",
      cursor: accent,
      cursorAccent: "#1d1d20",
      selectionBackground: "rgba(255, 255, 255, 0.16)",
      black: p.black, red: p.red, green: p.green, yellow: p.yellow,
      blue: p.blue, magenta: p.magenta, cyan: p.cyan, white: p.white,
      brightBlack: p["bright-black"], brightRed: p["bright-red"], brightGreen: p["bright-green"],
      brightYellow: p["bright-yellow"], brightBlue: p["bright-blue"], brightMagenta: p["bright-magenta"],
      brightCyan: p["bright-cyan"], brightWhite: p["bright-white"],
    };
  }

  function liveHost() {
    let host = el("term-live");
    if (host) return host;
    const out = el("output-content");
    if (!out) return null;
    host = document.createElement("div");
    host.id = "term-live";
    host.className = "term-live";
    host.style.display = "none";
    out.insertAdjacentElement("afterend", host);
    return host;
  }

  function applyView() {
    const s = hooks.activeSession?.();
    const shown = hooks.visibleSessions?.() || (s ? [s] : []);
    for (const x of hooks.sessions?.() || []) {
      const live = x.pt?.live || null;
      x.view?.classList.toggle("is-live", !!live);
      if (live) live.box.style.display = "";
    }
    const out = el("output-content");
    if (out) out.classList.toggle("has-live", shown.length === 1 && !!shown[0]?.pt?.live);
    hooks.onView?.(s);
  }

  function fitLive(s, pt) {
    const live = pt.live;
    if (!live || !live.box.isConnected || !live.box.clientWidth) return;
    try { live.fit.fit(); } catch (_) { return; }
    const { cols, rows } = live.term;
    if (pt.cols === cols && pt.rows === rows) { clearTimeout(pt.sizeTimer); return; }
    clearTimeout(pt.sizeTimer);
    const send = () => {
      if (pt.cols === live.term.cols && pt.rows === live.term.rows) return;
      pt.cols = live.term.cols;
      pt.rows = live.term.rows;
      invoke("pty_resize", { id: pt.id, cols: pt.cols, rows: pt.rows }).catch(() => {});
    };
    if (document.body.classList.contains("is-resizing")) pt.sizeTimer = setTimeout(send, 100);
    else send();
  }

  function clipboardKeys(e, term) {
    if (e.type !== "keydown" || !e.ctrlKey || e.altKey || e.metaKey) return true;
    const key = e.key.toLowerCase();
    const copy = key === "c" && (e.shiftKey || term.hasSelection());
    if (copy) {
      const text = term.getSelection();
      if (text) navigator.clipboard?.writeText(text).catch(() => {});
      term.clearSelection();
      e.preventDefault();
      return false;
    }
    if (key === "v" && e.shiftKey) {
      e.preventDefault();
      navigator.clipboard?.readText?.().then((text) => { if (text) term.paste(text); }).catch(() => {});
      return false;
    }
    return true;
  }

  function stopKeys(e) {
    if (e.ctrlKey && (e.key === "`" || e.key === "Dead")) return;
    e.stopPropagation();
  }

  function unicode11(term) {
    if (!window.Unicode11Addon?.Unicode11Addon) return;
    try {
      term.loadAddon(new window.Unicode11Addon.Unicode11Addon());
      term.unicode.activeVersion = "11";
    } catch (_) {}
  }

  function webgl(live) {
    if (!window.WebglAddon?.WebglAddon || webgl.broken || window.app.config?.termGpu === false) return;
    try {
      const gl = new window.WebglAddon.WebglAddon();
      gl.onContextLoss(() => { try { gl.dispose(); } catch (_) {} if (live.gl === gl) live.gl = null; });
      live.term.loadAddon(gl);
      live.gl = gl;
    } catch (err) {
      webgl.broken = true;
      console.warn("[Cooper] terminal: WebGL is not available, using the normal renderer:", err?.message || err);
    }
  }

  function openLive(s, pt, reason, replay) {
    if (pt.live || !window.Terminal) return;
    const host = s.view || liveHost();
    if (!host) return;

    const c = window.app.config || {};
    const family = window.app.withSymbols?.(c.terminalFont) || c.terminalFont || "monospace";
    const box = document.createElement("div");
    box.className = "term-live-pane";
    host.appendChild(box);

    const term = new window.Terminal({
      fontFamily: family,
      fontSize: Number(c.terminalFontSize) || 12,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: "bar",
      scrollback: 5000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      drawBoldTextInBrightColors: false,
      minimumContrastRatio: 4.5,
      theme: theme(),
      linkHandler: { activate: (e, uri) => openLink(uri), allowNonHttpProtocols: true },
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    unicode11(term);
    let search = null;
    if (window.SearchAddon?.SearchAddon) {
      try { search = new window.SearchAddon.SearchAddon(); term.loadAddon(search); } catch (_) { search = null; }
    }

    let images = null;
    if (window.ImageAddon?.ImageAddon && c.termImages !== false) {
      try { images = new window.ImageAddon.ImageAddon({ sixelSupport: true, iipSupport: true, storageLimit: 64 }); term.loadAddon(images); } catch (_) { images = null; }
      if (images) holdUntilSixel(term, images);
    }

    pt.live = { term, fit, box, reason, wasAlt: reason === "alt", mark: null, ro: null, search, gl: null, images, hadImage: !!(images && replay && IMAGE.test(replay)) };
    applyView();
    if (reason === "alt") hooks.onFullScreen?.(s, true);
    term.open(box);
    webgl(pt.live);
    term.onData((d) => write(s, d));
    term.onBell(() => hooks.onBell?.(s));
    term.onBinary((d) => write(s, d));
    term.attachCustomKeyEventHandler((e) => clipboardKeys(e, term));
    term.onSelectionChange(() => {
      if (window.app.config?.termCopyOnSelect && term.hasSelection()) navigator.clipboard?.writeText(term.getSelection()).catch(() => {});
    });
    box.addEventListener("mousedown", (e) => {
      if (e.button !== 1 || !window.app.config?.termCopyOnSelect) return;
      e.preventDefault();
      navigator.clipboard?.readText?.().then((t) => { if (t) term.paste(t); }).catch(() => {});
    });
    box.addEventListener("keydown", stopKeys);
    box.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sel = term.getSelection();
      window.ui?.menuAt?.(e.clientX, e.clientY, [
        { label: "Copy", icon: "copy", keys: "Ctrl+Shift+C", disabled: !sel, run: () => navigator.clipboard?.writeText(sel).catch(() => {}) },
        { label: "Paste", icon: "paste", keys: "Ctrl+Shift+V", run: () => navigator.clipboard?.readText?.().then((t) => { if (t) term.paste(t); }).catch(() => {}) },
        { label: "Select all", icon: "list", run: () => term.selectAll() },
        { label: "Find…", icon: "search", run: () => window.app.termFind?.(true) },
        null,
        { label: "Clear the scrollback", icon: "broom", run: () => term.clear() },
      ], { focus: term, cls: "term-menu" });
    });

    if (window.ResizeObserver) {
      let frame = 0;
      pt.live.ro = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => fitLive(s, pt));
      });
      pt.live.ro.observe(box);
    }
    fitLive(s, pt);

    const live = pt.live;
    const markNow = () => {
      if (live.dead) return;
      const b = term.buffer.active;
      live.mark = { y: b.baseY + b.cursorY, x: b.cursorX };
    };
    if (replay) term.write(replay, markNow);
    else markNow();

    document.fonts?.ready?.then(() => {
      if (pt.live !== live) return;
      term.options.fontFamily = family;
      fitLive(s, pt);
    });

    if (hooks.activeSession?.() === s) term.focus();
  }

  function transcript(live) {
    if (!live.mark) return "";
    const b = live.term.buffer.active;
    const end = b.baseY + b.cursorY;
    const out = [];
    for (let y = live.mark.y; y <= end; y++) {
      const line = b.getLine(y);
      if (!line) continue;
      let t = line.translateToString(true);
      if (y === live.mark.y) t = t.slice(live.mark.x);
      if (line.isWrapped && out.length) out[out.length - 1] += t;
      else out.push(t);
    }
    return out.join("\n").replace(/\s+$/, "");
  }

  function holdUntilSixel(term, images) {
    const ready = () => { const h = images._handlers?.get?.("sixel"); return !h || !!h._dec; };
    if (ready()) return;
    const write = term.write.bind(term);
    let queue = [];
    term.write = (data, cb) => { if (queue) queue.push([data, cb]); else write(data, cb); };
    const started = Date.now();
    const check = () => {
      if (!ready() && Date.now() - started < 1500) { setTimeout(check, 10); return; }
      const q = queue;
      queue = null;
      term.write = write;
      for (const [data, cb] of q) write(data, cb);
    };
    check();
  }

  function liveImages(live) {
    if (!live.images || !live.hadImage || !live.mark) return [];
    const b = live.term.buffer.active;
    const end = b.baseY + b.cursorY;
    const cols = live.term.cols;
    const found = [];
    const seen = new Set();
    const cellH = live.box.clientHeight / Math.max(1, live.term.rows) || 16;
    for (let y = Math.max(live.mark.y, end - 3000); y <= end && found.length < 20; y++) {
      for (let x = 0; x < cols; x++) {
        let canvas = null;
        try { canvas = live.images.getImageAtBufferCell(x, y); } catch (_) { canvas = null; }
        if (!canvas || seen.has(canvas)) continue;
        seen.add(canvas);
        let src = "";
        try { src = canvas.toDataURL("image/png"); } catch (_) { src = ""; }
        if (src) found.push({ y, src, w: canvas.width, h: canvas.height, rows: Math.max(1, Math.ceil(canvas.height / cellH)) });
        break;
      }
    }
    return found;
  }

  function transcriptParts(live) {
    const pics = liveImages(live);
    if (!pics.length) return [{ text: transcript(live) }];
    const b = live.term.buffer.active;
    const end = b.baseY + b.cursorY;
    const parts = [];
    let lines = [];
    const push = () => { const t = lines.join("\n").replace(/\s+$/, ""); if (t) parts.push({ text: t }); lines = []; };
    let skipTo = -1;
    for (let y = live.mark.y; y <= end; y++) {
      const pic = pics.find((p) => p.y === y);
      if (pic) { push(); parts.push({ image: pic }); skipTo = y + pic.rows - 1; }
      const line = b.getLine(y);
      if (!line) continue;
      let t = line.translateToString(true);
      if (y === live.mark.y) t = t.slice(live.mark.x);
      if (y <= skipTo && !t.trim()) continue;
      if (line.isWrapped && lines.length) lines[lines.length - 1] += t;
      else lines.push(t);
    }
    push();
    return parts;
  }

  function closeLive(s, pt, keep) {
    const live = pt.live;
    if (!live) return;
    if (live.hadImage && keep && !live.wasAlt) { closeLiveWithImages(s, pt, live); return; }
    const text = keep && !live.wasAlt ? transcript(live) : "";
    const focused = live.box.contains(document.activeElement);
    live.ro?.disconnect();
    live.dead = true;
    try { live.term.dispose(); } catch (_) {}
    live.box.remove();
    pt.live = null;
    applyView();
    hooks.onFullScreen?.(s, false);
    pt.cols = pt.rows = 0;
    resizeOne(s);
    if (text) window.ui.logTo?.(s.pane, (text + "\n").replace(/\r?\n/g, "\r\n"), "pty");
    if (focused && hooks.activeSession?.() === s) hooks.focusLine?.();
  }

  function closeLiveWithImages(s, pt, live) {
    const hold = window.ui.logHold?.(s.pane);
    const focused = live.box.contains(document.activeElement);
    live.ro?.disconnect();
    const r = live.box.getBoundingClientRect();
    Object.assign(live.box.style, { position: "fixed", left: "-100000px", top: "0", width: Math.max(200, r.width) + "px", height: Math.max(100, r.height) + "px", visibility: "hidden" });
    document.body.appendChild(live.box);
    pt.live = null;
    applyView();
    hooks.onFullScreen?.(s, false);
    pt.cols = pt.rows = 0;
    resizeOne(s);
    let done = false;
    let tries = 0;
    const end = (force) => {
      if (done) return;
      if (!force && tries++ < 15 && !liveImages(live).length) { setTimeout(() => end(), 100); return; }
      done = true;
      let parts = [];
      try { parts = transcriptParts(live); } catch (err) { console.warn("[Cooper] terminal transcript:", err); }
      live.dead = true;
      try { live.term.dispose(); } catch (_) {}
      live.box.remove();
      hold?.fill(parts);
    };
    try { live.term.write("", () => end()); } catch (_) { end(true); }
    setTimeout(() => end(true), 3000);
    if (focused && hooks.activeSession?.() === s) hooks.focusLine?.();
  }

  function goLive(s) {
    const pt = s.pt;
    if (!pt?.id || pt.live) return false;
    openLive(s, pt, "raw", pt.raw);
    return !!pt.live;
  }

  function exited(s, pt, code) {
    if (s.pt !== pt) return;
    stopWatch(pt);
    clearTimeout(pt.firstTimer);
    clearTimeout(pt.altTimer);
    clearTimeout(pt.altOffTimer);
    clearTimeout(pt.refuse);
    closeLive(s, pt, true);
    const pending = pt.outbox.slice();
    if (pt.cmd) finish(s, pt, code ?? -1);
    s.pt = null;
    hooks.onExit?.(s, code, pending);
  }

  function kill(s) {
    const pt = s.pt;
    if (!pt) return;
    stopWatch(pt);
    clearTimeout(pt.firstTimer);
    clearTimeout(pt.altTimer);
    clearTimeout(pt.altOffTimer);
    clearTimeout(pt.refuse);
    if (pt.live) closeLive(s, pt, false);
    s.pt = null;
    if (pt.id) invoke("pty_kill", { id: pt.id }).catch(() => {});
  }

  async function signal(s, name) {
    const pt = s.pt;
    if (!pt?.id) return false;
    try { return await invoke("pty_signal", { id: pt.id, signal: name }); } catch (_) { return false; }
  }

  async function defaultShell() {
    if (!available()) return "";
    try { return await invoke("pty_default_shell"); } catch (_) { return ""; }
  }

  function focusLive(s) {
    s?.pt?.live?.term?.focus();
  }

  function restyle() {
    const c = window.app.config || {};
    for (const s of hooks.sessions?.() || []) {
      const live = s.pt?.live;
      if (!live) continue;
      live.term.options.fontFamily = window.app.withSymbols?.(c.terminalFont) || c.terminalFont || "monospace";
      live.term.options.fontSize = Number(c.terminalFontSize) || 12;
      live.term.options.theme = theme();
    }
    resizeAll();
  }

  document.addEventListener("DOMContentLoaded", () => {
    const out = el("output-content");
    if (out && window.ResizeObserver) {
      let timer = 0;
      new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(resizeAll, 80);
      }).observe(out);
    }
  });

  window.app.pty = {
    hooks, available, ensure, send, write, kill, signal, mode, goLive, focusLive,
    applyView, resizeAll, restyle, defaultShell, cardSize, openLink,
  };
  window.app.ptyBuild = "pty-v1";
})();
