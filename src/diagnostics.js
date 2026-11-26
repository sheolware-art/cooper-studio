(function () {
  "use strict";

  window.ui = window.ui || {};
  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;

  const FAMILY = /Windows/i.test(navigator.userAgent) ? "windows" : "unix";
  const OWNER = { rust: "cooper-rust", python: "cooper-python" };

  const norm = (p) => String(p || "")
    .replace(/\\/g, "/")
    .replace(/^\/([a-zA-Z]:)/, "$1")
    .replace(/^([a-zA-Z]):/, (m, d) => d.toLowerCase() + ":")
    .replace(/\/+$/, "");

  const quote = (p) => FAMILY === "windows"
    ? '"' + String(p).replace(/"/g, "") + '"'
    : "'" + String(p).replace(/'/g, "'\\''") + "'";

  let pyBin = null;

  const disabled = new Set();
  let running = false;
  let pending = null;

  function severity(level) {
    const M = window.monaco?.MarkerSeverity;
    if (!M) return 8;
    if (level === "error" || level === "fatal") return M.Error;
    if (level === "warning") return M.Warning;
    if (level === "note" || level === "info") return M.Info;
    return M.Hint;
  }

  function parseCargo(stdout, root) {
    const join = (p) => (fsx()?.joinPath ? fsx().joinPath(root, p) : root + "/" + p);
    const out = [];

    for (const line of String(stdout).split("\n")) {
      const text = line.trim();
      if (!text.startsWith("{")) continue;

      let obj;
      try { obj = JSON.parse(text); } catch (_) { continue; }
      if (obj.reason !== "compiler-message" || !obj.message) continue;

      const msg = obj.message;
      const level = String(msg.level || "").toLowerCase();
      if (level === "failure-note") continue;

      const span = (msg.spans || []).find((s) => s.is_primary) || (msg.spans || [])[0];
      if (!span) continue;

      const detail = msg.code && msg.code.code ? `${msg.message} [${msg.code.code}]` : msg.message;
      out.push({
        path: /^([a-zA-Z]:[\\/]|[\\/])/.test(span.file_name) ? span.file_name : join(span.file_name),
        marker: {
          severity: severity(level),
          message: detail,
          startLineNumber: span.line_start,
          startColumn: span.column_start,
          endLineNumber: span.line_end || span.line_start,
          endColumn: span.column_end || span.column_start + 1,
          source: "cargo",
        },
      });
    }
    return out;
  }

  function parseRuff(stdout) {
    let items;
    try { items = JSON.parse(stdout); } catch (_) { return []; }
    if (!Array.isArray(items)) return [];

    return items.map((it) => ({
      path: it.filename,
      marker: {
        severity: severity("warning"),
        message: it.code ? `${it.message} [${it.code}]` : it.message,
        startLineNumber: it.location?.row || 1,
        startColumn: it.location?.column || 1,
        endLineNumber: it.end_location?.row || it.location?.row || 1,
        endColumn: it.end_location?.column || (it.location?.column || 1) + 1,
        source: "ruff",
      },
    }));
  }

  function parsePyCompile(text, fallbackPath) {
    const out = [];
    const file = /File "([^"]+)", line (\d+)/.exec(text);
    const detail = /(SyntaxError|IndentationError|TabError|ValueError)[:\s]+(.+)/.exec(text);
    if (!file && !detail) return out;

    const line = file ? Number(file[2]) : 1;
    const caret = /\n(\s*)\^/.exec(text);
    const column = Math.max(1, caret ? caret[1].length : 1);

    out.push({
      path: file ? file[1] : fallbackPath,
      marker: {
        severity: severity("error"),
        message: detail ? detail[1] + ": " + detail[2].trim() : "Syntax error",
        startLineNumber: line,
        startColumn: column,
        endLineNumber: line,
        endColumn: column + 1,
        source: "python",
      },
    });
    return out;
  }

  function parsePyflakes(text, fallbackPath) {
    const out = [];
    for (const line of String(text).split("\n")) {
      const m = line.match(/^(.*?):(\d+):(?:(\d+):)?\s*(.+)$/);
      if (!m) continue;
      const col = Number(m[3] || 1);
      out.push({
        path: m[1] || fallbackPath,
        marker: {
          severity: severity(/syntax|invalid/i.test(m[4]) ? "error" : "warning"),
          message: m[4],
          startLineNumber: Number(m[2]),
          startColumn: col,
          endLineNumber: Number(m[2]),
          endColumn: col + 1,
          source: "python",
        },
      });
    }
    return out;
  }

  async function findUp(path, file, stop) {
    const top = norm(stop);
    let dir = fsx().dirName(path);
    while (dir && norm(dir).length >= top.length) {
      try { if (await fsx().exists(fsx().joinPath(dir, file))) return dir; } catch (_) {}
      const up = fsx().dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return null;
  }

  async function python(root) {
    if (pyBin !== null) return pyBin;
    const list = FAMILY === "windows" ? ["python", "py", "python3"] : ["python3", "python"];
    for (const bin of list) {
      const res = await runQuiet(bin + " --version", root);
      if (res && res.code === 0 && /python\s+\d/i.test(String(res.stdout || "") + String(res.stderr || ""))) {
        pyBin = bin;
        return bin;
      }
    }
    pyBin = "";
    return "";
  }

  async function runQuiet(command, cwd) {
    if (!TA()?.shell?.Command) return null;
    const [program, args] = FAMILY === "windows"
      ? ["cmd", ["/C", command]]
      : ["bash", ["-lc", command]];
    try {
      return await TA().shell.Command.create(program, args, cwd ? { cwd } : undefined).execute();
    } catch (err) {
      console.warn("[Cooper] diagnostics failed:", err);
      return null;
    }
  }

  const found = new Map();

  function apply(items, owner, scope) {
    if (!window.monaco) return;

    const byPath = new Map();
    const original = new Map();
    for (const it of items) {
      if (!it.path) continue;
      const key = norm(it.path);
      const list = byPath.get(key) || [];
      list.push(it.marker);
      byPath.set(key, list);
      if (!original.has(key)) original.set(key, it.path);
    }

    const only = scope ? norm(scope) : null;
    const kept = found.get(owner) || new Map();
    for (const key of Array.from(kept.keys())) {
      if (!only || key === only || key.startsWith(only + "/")) kept.delete(key);
    }
    for (const [key, markers] of byPath) kept.set(key, { path: original.get(key), markers });
    found.set(owner, kept);
    document.dispatchEvent(new CustomEvent("cooper:problems"));

    for (const model of monaco.editor.getModels()) {
      if (model.uri.scheme !== "file") continue;
      const key = norm(model.uri.fsPath || model.uri.path);
      if (only && key !== only && !key.startsWith(only + "/")) continue;
      monaco.editor.setModelMarkers(model, owner, byPath.get(key) || []);
    }
  }

  function missingTool(result) {
    if (!result) return true;
    if (result.code === 127 || result.code === 9009) return true;
    const text = String(result.stderr || "");
    return /command not found|is not recognized as|no module named|modulenotfounderror/i.test(text);
  }

  async function check(path) {
    if (path && window.app.lsp?.handles(path)) { off(path); return; }
    if (!path || running) { pending = path; return; }
    const root = ex()?.root?.();
    if (!root) return;

    const ext = String(path).split(".").pop().toLowerCase();
    running = true;

    try {
      if (ext === "rs" && !disabled.has("rust")) {
        const crate = await findUp(path, "Cargo.toml", root);
        if (!crate) return;

        const res = await runQuiet("cargo check --message-format=json --quiet", crate);
        if (!res) return;
        if (missingTool(res)) {
          disabled.add("rust");
          window.ui.toast?.("cargo not found — Rust checks are off", "warn", 5000);
          return;
        }

        const found = parseCargo(res.stdout, crate);
        apply(found, OWNER.rust, crate);
        if (!found.length && res.code !== 0 && String(res.stderr || "").trim()) {
          console.warn("[Cooper] cargo check:", String(res.stderr).slice(0, 400));
        }
        return;
      }

      if (ext === "py" && !disabled.has("python")) {
        const quoted = quote(path);
        let res = await runQuiet(`ruff check --output-format=json ${quoted}`, root);

        if (res && !missingTool(res) && String(res.stdout).trim().startsWith("[")) {
          apply(parseRuff(res.stdout).map((it) => ({ ...it, path: it.path || path })), OWNER.python, path);
          return;
        }

        const py = await python(root);
        if (!py) {
          disabled.add("python");
          window.ui.toast?.("Python not found — Python checks are off", "warn", 5000);
          return;
        }

        res = await runQuiet(`${py} -m pyflakes ${quoted}`, root);
        if (res && !missingTool(res)) {
          const text = String(res.stdout || "").trim() || String(res.stderr || "").trim();
          if (res.code === 0 && !text) { apply([], OWNER.python, path); return; }
          const items = parsePyflakes(text, path);
          if (items.length) { apply(items, OWNER.python, path); return; }
        }

        res = await runQuiet(`${py} -m py_compile ${quoted}`, root);
        if (!res) return;
        if (res.code === 0) { apply([], OWNER.python, path); return; }
        apply(parsePyCompile(String(res.stderr || res.stdout), path), OWNER.python, path);
      }
    } finally {
      running = false;
      const next = pending;
      pending = null;
      if (next && next !== path) check(next);
    }
  }

  function off(path) {
    let changed = false;
    for (const kept of found.values()) changed = kept.delete(norm(path)) || changed;
    if (changed) document.dispatchEvent(new CustomEvent("cooper:problems"));
    const model = window.monaco?.editor?.getModel(monaco.Uri.file(path));
    if (!model) return;
    monaco.editor.setModelMarkers(model, OWNER.rust, []);
    monaco.editor.setModelMarkers(model, OWNER.python, []);
  }

  window.app.checkDiagnostics = check;
  window.app.checkDiagnosticsOff = off;
  window.app.diagnostics = {
    parseCargo, parseRuff, parsePyflakes,
    report: (owner, items, scope) => apply(items, owner, scope),
    found() {
      const out = new Map();
      for (const kept of found.values()) {
        for (const { path, markers } of kept.values()) out.set(path, (out.get(path) || []).concat(markers));
      }
      return out;
    },
  };

  function restoreMarkers(model) {
    if (model.uri.scheme !== "file") return;
    const key = norm(model.uri.fsPath || model.uri.path);
    for (const [owner, kept] of found) {
      const hit = kept.get(key);
      if (hit) monaco.editor.setModelMarkers(model, owner, hit.markers);
    }
  }

  function watchModels() {
    if (!window.monaco?.editor?.onDidCreateModel) return;
    monaco.editor.onDidCreateModel((m) => setTimeout(() => { if (!m.isDisposed()) restoreMarkers(m); }, 0));
  }

  if (window.monaco) watchModels();
  else document.addEventListener("cooper:editor-ready", watchModels, { once: true });
  document.addEventListener("cooper:folder-changed", () => {
    found.clear();
    document.dispatchEvent(new CustomEvent("cooper:problems"));
  });
  window.app.diagBuild = "diag-v2";

  function hookSave() {
    const previous = window.app.saveFile;
    if (typeof previous !== "function" || previous.__diag) return;

    const wrapped = async function () {
      const out = await previous.apply(this, arguments);
      const path = ex()?.active?.();
      if (path) check(path);
      return out;
    };
    wrapped.__diag = true;
    window.app.saveFile = wrapped;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hookSave);
  } else {
    hookSave();
  }
})();
