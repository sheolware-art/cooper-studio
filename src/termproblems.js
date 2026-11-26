(function () {
  "use strict";

  window.app = window.app || {};

  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const MAX_ITEMS = 500;
  const KEEP_COMMANDS = 6;
  const SEV = { error: 8, fatal: 8, warning: 4, warn: 4, note: 2, info: 2, help: 1 };

  const runs = new Map();

  const LINE_COL = /^(?:\s*)((?:[A-Za-z]:)?[^\s:(][^:(]*?\.[A-Za-z0-9_+-]{1,8}):(\d+)(?::(\d+))?:?\s*(fatal error|error|warning|note|info)?(?:\s*\[?([A-Z]*\d+)\]?)?:?\s*(.*)$/i;
  const TSC = /^((?:[A-Za-z]:)?[^\s(][^(]*?\.[A-Za-z0-9]{1,6})\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+):\s*(.*)$/i;
  const RUST_HEAD = /^(error|warning)(?:\[(\w+)\])?:\s*(.*)$/i;
  const RUST_AT = /^\s*-->\s+(.+?):(\d+):(\d+)\s*$/;
  const PY_FRAME = /^\s*File "(.+?)", line (\d+)/;
  const PY_ERROR = /^(\w+(?:Error|Exception|Warning)|KeyboardInterrupt|SystemExit)(?::\s*(.*))?$/;
  const ESL_FILE = /^((?:[A-Za-z]:)?[\\/].+\.[A-Za-z0-9]{1,6})$/;
  const ESL_ITEM = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}([\w@/-]+))?$/;

  function abs(path, cwd) {
    const p = String(path || "").trim().replace(/^\.\//, "");
    if (!p) return "";
    if (/^([A-Za-z]:[\\/]|[\\/])/.test(p)) return p;
    const base = cwd || ex()?.root?.() || "";
    return base ? fsx().joinPath(base, p) : p;
  }

  function marker(sev, message, line, col, source) {
    const l = Math.max(1, Number(line) || 1);
    const c = Math.max(1, Number(col) || 1);
    return { severity: sev, message: String(message || "").trim() || "Problem", startLineNumber: l, startColumn: c, endLineNumber: l, endColumn: c + 1, source };
  }

  function parse(text, cwd) {
    const out = [];
    const lines = String(text || "").split(/\r?\n/);
    let rust = null;
    let eslFile = "";
    let pyFrame = null;
    for (const raw of lines) {
      if (out.length >= MAX_ITEMS) break;
      const line = raw.replace(/\s+$/, "");
      let m;
      if ((m = RUST_AT.exec(line)) && rust) {
        out.push({ path: abs(m[1], cwd), marker: marker(rust.sev, rust.message, m[2], m[3], "rustc") });
        rust = null;
        continue;
      }
      if ((m = RUST_HEAD.exec(line)) && !/^error:\s*(could not compile|aborting|process didn't exit)/i.test(line)) {
        rust = { sev: SEV[m[1].toLowerCase()], message: m[3] + (m[2] ? " [" + m[2] + "]" : "") };
        continue;
      }
      if ((m = TSC.exec(line))) {
        out.push({ path: abs(m[1], cwd), marker: marker(SEV[m[4].toLowerCase()], m[6] + " [" + m[5] + "]", m[2], m[3], "tsc") });
        continue;
      }
      if ((m = PY_FRAME.exec(line))) {
        if (!/[\\/](site-packages|lib\/python|<frozen)/.test(m[1]) && !m[1].startsWith("<")) pyFrame = { path: m[1], line: m[2] };
        continue;
      }
      if (pyFrame && (m = PY_ERROR.exec(line.trim()))) {
        out.push({ path: abs(pyFrame.path, cwd), marker: marker(/Warning$/.test(m[1]) ? 4 : 8, m[1] + (m[2] ? ": " + m[2] : ""), pyFrame.line, 1, "python") });
        pyFrame = null;
        continue;
      }
      if ((m = ESL_FILE.exec(line))) { eslFile = m[1]; continue; }
      if (eslFile && (m = ESL_ITEM.exec(line))) {
        out.push({ path: abs(eslFile, cwd), marker: marker(SEV[m[3].toLowerCase()], m[4] + (m[5] ? " (" + m[5] + ")" : ""), m[1], m[2], "eslint") });
        continue;
      }
      if (!line.trim()) eslFile = "";
      if ((m = LINE_COL.exec(line)) && (m[4] || (m[3] && /\.go$/.test(m[1])))) {
        const sev = m[4] ? SEV[m[4].toLowerCase().replace("fatal error", "fatal")] || 8 : 8;
        out.push({ path: abs(m[1], cwd), marker: marker(sev, m[6] + (m[5] ? " [" + m[5] + "]" : ""), m[2], m[3], m[4] ? "build" : "go") });
      }
    }
    return out;
  }

  async function existing(items) {
    const seen = new Map();
    const keep = [];
    for (const it of items) {
      if (!seen.has(it.path)) seen.set(it.path, await fsx().exists(it.path).catch(() => false));
      if (seen.get(it.path)) keep.push(it);
    }
    return keep;
  }

  function publish() {
    const all = [];
    for (const list of runs.values()) all.push(...list);
    window.app.diagnostics?.report?.("terminal", all.slice(0, MAX_ITEMS), null);
  }

  async function onCardEnd(e) {
    const { card, command, cwd, stopped } = e.detail || {};
    if (!card || !command || stopped || !window.app.diagnostics?.report) return;
    const text = card.querySelector(".term-card-body")?.innerText || "";
    const key = command.trim();
    const found = text ? await existing(parse(text, cwd)) : [];
    if (!found.length && !runs.has(key)) return;
    runs.delete(key);
    if (found.length) runs.set(key, found);
    while (runs.size > KEEP_COMMANDS) runs.delete(runs.keys().next().value);
    publish();
  }

  document.addEventListener("cooper:term-card-end", (e) => { onCardEnd(e).catch((err) => console.warn("[Cooper] terminal problems:", err)); });
  document.addEventListener("cooper:folder-changed", () => { runs.clear(); publish(); });

  window.app.terminalProblems = { parse, clear: () => { runs.clear(); publish(); } };
})();
