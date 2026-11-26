(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";
  const isWin = /windows/i.test(navigator.userAgent);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const DRIVER = String.raw`
import sys, json, ast, traceback, io, base64, builtins, os, linecache, signal
os.environ.setdefault("MPLBACKEND", "Agg")
_out = sys.__stdout__
def _send(m):
    _out.write(json.dumps(m, default=str) + "\n")
    _out.flush()
_cur = [None]
_busy = [False]
class _Stream(io.TextIOBase):
    def __init__(self, name):
        self.name = name
    def write(self, t):
        if t:
            _send({"id": _cur[0], "type": "stream", "name": self.name, "text": t})
        return len(t)
    def isatty(self):
        return False
sys.stdout = _Stream("stdout")
sys.stderr = _Stream("stderr")
def _noinput(*a, **k):
    raise RuntimeError("input() is not available in Cooper notebooks")
builtins.input = _noinput
def _on_int(sig, frame):
    if _busy[0]:
        raise KeyboardInterrupt
signal.signal(signal.SIGINT, _on_int)
_ns = {"__name__": "__main__"}
_KINDS = (("_repr_html_", "text/html"), ("_repr_markdown_", "text/markdown"), ("_repr_svg_", "image/svg+xml"), ("_repr_png_", "image/png"), ("_repr_jpeg_", "image/jpeg"), ("_repr_latex_", "text/latex"), ("_repr_json_", "application/json"))
def _bundle(v):
    d = {}
    for meth, mime in _KINDS:
        f = getattr(v, meth, None)
        if callable(f):
            try:
                r = f()
                if isinstance(r, tuple):
                    r = r[0]
                if r is None:
                    continue
                if isinstance(r, bytes):
                    r = base64.b64encode(r).decode()
                d[mime] = r
            except Exception:
                pass
    try:
        d["text/plain"] = repr(v)
    except Exception as e:
        d["text/plain"] = "<unprintable: %s>" % e
    return d
def display(*objs):
    for o in objs:
        _send({"id": _cur[0], "type": "display_data", "data": _bundle(o)})
_ns["display"] = display
def _figs():
    m = sys.modules.get("matplotlib.pyplot")
    if not m:
        return
    for n in m.get_fignums():
        f = m.figure(n)
        b = io.BytesIO()
        f.savefig(b, format="png", bbox_inches="tight")
        _send({"id": _cur[0], "type": "display_data", "data": {"image/png": base64.b64encode(b.getvalue()).decode(), "text/plain": "<Figure>"}})
    m.close("all")
_count = 0
_send({"type": "ready", "python": sys.version.split()[0], "executable": sys.executable})
while True:
    try:
        line = sys.stdin.readline()
    except KeyboardInterrupt:
        continue
    if not line:
        break
    try:
        req = json.loads(line)
    except Exception:
        continue
    _cur[0] = req.get("id")
    code = req.get("code", "")
    _count += 1
    name = "<cell %d>" % _count
    linecache.cache[name] = (len(code), None, code.splitlines(True), name)
    _busy[0] = True
    ok = True
    try:
        tree = ast.parse(code, name, "exec")
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        exec(compile(tree, name, "exec"), _ns)
        if last is not None:
            v = eval(compile(last, name, "eval"), _ns)
            if v is not None:
                _ns["_"] = v
                _send({"id": _cur[0], "type": "execute_result", "count": _count, "data": _bundle(v)})
        _figs()
    except BaseException as e:
        ok = False
        tb = traceback.format_exception(type(e), e, e.__traceback__)
        tb = [l for l in tb if 'File "<string>"' not in l]
        _send({"id": _cur[0], "type": "error", "ename": type(e).__name__, "evalue": str(e), "traceback": tb})
    finally:
        _busy[0] = False
    _send({"id": _cur[0], "type": "done", "count": _count, "ok": ok})
`;

  const books = new Map();
  let seq = 0;

  const text = (src) => (Array.isArray(src) ? src.join("") : String(src ?? ""));
  const lines = (s) => { const a = String(s).split(/(?<=\n)/); return a.length === 1 && a[0] === "" ? [] : a; };
  const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

  function parse(raw) {
    let nb;
    try { nb = JSON.parse(raw || "{}"); } catch (e) { throw new Error("This notebook is not valid JSON: " + e.message); }
    if (!raw || !raw.trim()) nb = { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 };
    const cells = (nb.cells || []).map((c) => ({
      key: ++seq, type: c.cell_type === "markdown" ? "markdown" : c.cell_type === "raw" ? "raw" : "code",
      source: text(c.source), outputs: c.outputs || [], count: c.execution_count ?? null, metadata: c.metadata || {}, id: c.id || null, editing: false,
    }));
    return { meta: nb.metadata || {}, minor: nb.nbformat_minor || 5, cells };
  }

  function serialize(b) {
    const meta = { ...b.meta };
    if (!meta.kernelspec) meta.kernelspec = { name: "python3", display_name: "Python 3", language: "python" };
    if (!meta.language_info) meta.language_info = { name: "python" };
    const out = {
      cells: b.cells.map((c) => {
        const cell = { cell_type: c.type, id: c.id || Math.random().toString(36).slice(2, 10), metadata: c.metadata || {}, source: lines(c.source) };
        if (c.type === "code") { cell.execution_count = c.count ?? null; cell.outputs = c.outputs || []; }
        return cell;
      }),
      metadata: meta, nbformat: 4, nbformat_minor: Math.max(5, b.minor || 5),
    };
    return JSON.stringify(out, null, 1) + "\n";
  }

  const language = (b) => String(b.meta?.kernelspec?.language || b.meta?.language_info?.name || "python").toLowerCase();

  async function pythonFor() {
    const root = ex()?.root?.();
    if (root) {
      for (const p of isWin ? [".venv\\Scripts\\python.exe", "venv\\Scripts\\python.exe"] : [".venv/bin/python", "venv/bin/python"]) {
        const full = fsx().joinPath(root, p);
        if (await fsx().exists(full).catch(() => false)) return full;
      }
    }
    return isWin ? "python" : "python3";
  }

  const KERNELS = new Map();

  function addKernel(def, owner) {
    const lang = String(def.language || "").toLowerCase();
    if (!/^[a-z0-9][\w.+#-]{0,40}$/.test(lang)) throw new Error("a notebook kernel needs a language such as python, r or julia");
    if (!def.command) throw new Error("a notebook kernel needs a command");
    KERNELS.set(lang, { ...def, language: lang, label: String(def.label || lang), owner, args: Array.isArray(def.args) ? def.args.map(String) : [], env: def.env && typeof def.env === "object" ? def.env : {} });
    for (const b of books.values()) paintKernel(b);
  }

  function removeKernels(owner) {
    for (const [lang, k] of [...KERNELS]) if (k.owner === owner) KERNELS.delete(lang);
    for (const b of books.values()) paintKernel(b);
  }

  const kernelFor = (b) => KERNELS.get(language(b)) || null;
  const canRun = (b) => !!kernelFor(b) || language(b) === "python";
  const kernelLabel = (b) => kernelFor(b)?.label || (language(b) === "python" ? "Python" : language(b));

  async function startKernel(b) {
    if (b.kernel?.id) return b.kernel;
    const k = { id: 0, status: "starting", pending: new Map(), python: "", version: "", ready: null };
    b.kernel = k;
    paintKernel(b);
    k.ready = new Promise(async (resolve, reject) => {
      const heard = new Promise((r) => { k.onReady = r; });
      try {
        const own = kernelFor(b);
        const channel = new (TA().core.Channel)();
        channel.onmessage = (line) => { try { onKernel(b, JSON.parse(line)); } catch (_) {} };
        if (own) {
          const dir = fsx().dirName(b.path);
          const fill = (v) => String(v).split("${notebookDirname}").join(dir).split("${workspaceFolder}").join(ex()?.root?.() || dir).split("${extensionPath}").join(window.app.extensions?.list?.().find((x) => x.id === own.owner)?.path || "");
          k.python = fill(own.command);
          k.id = await invoke("mcp_spawn", { command: k.python, args: own.args.map(fill), env: Object.fromEntries(Object.entries(own.env).map(([a, v]) => [a, fill(v)])), cwd: dir, onMessage: channel });
        } else {
          k.python = await pythonFor();
          k.id = await invoke("mcp_spawn", { command: k.python, args: ["-u", "-c", DRIVER], env: { PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" }, cwd: fsx().dirName(b.path), onMessage: channel });
        }
      } catch (e) {
        k.status = "dead";
        k.error = String(e?.message || e);
        paintKernel(b);
        reject(e);
        return;
      }
      await Promise.race([heard, new Promise((r) => setTimeout(r, 15000))]);
      resolve();
    });
    return k;
  }

  function onKernel(b, m) {
    const k = b.kernel;
    if (!k) return;
    if (m.cooperExit !== undefined) {
      k.status = "dead";
      k.error = String(m.stderr || "").trim().split("\n").slice(-3).join("\n") || "The " + kernelLabel(b) + " kernel stopped";
      k.id = 0;
      for (const p of k.pending.values()) p.done(false);
      k.pending.clear();
      paintKernel(b);
      k.onReady?.();
      return;
    }
    if (m.type === "ready") { k.status = "idle"; k.version = m.version || m.python || ""; k.exe = m.executable; paintKernel(b); k.onReady?.(); return; }
    const p = k.pending.get(m.id);
    if (!p) return;
    const c = p.cell;
    if (m.type === "stream") {
      const last = c.outputs[c.outputs.length - 1];
      if (last?.output_type === "stream" && last.name === m.name) last.text = text(last.text) + m.text;
      else c.outputs.push({ output_type: "stream", name: m.name, text: m.text });
    } else if (m.type === "execute_result") c.outputs.push({ output_type: "execute_result", execution_count: m.count, data: m.data, metadata: {} });
    else if (m.type === "display_data") c.outputs.push({ output_type: "display_data", data: m.data, metadata: {} });
    else if (m.type === "error") c.outputs.push({ output_type: "error", ename: m.ename, evalue: m.evalue, traceback: m.traceback });
    else if (m.type === "done") {
      c.count = m.count;
      c.running = false;
      k.pending.delete(m.id);
      if (!k.pending.size) k.status = "idle";
      p.done(m.ok);
      paintKernel(b);
    }
    paintOutputs(b, c);
    dirty(b);
  }

  async function runCell(b, c) {
    if (c.type !== "code") { c.editing = false; paintCell(b, c); return true; }
    if (!canRun(b)) { toast("Cooper has no kernel for " + language(b) + " notebooks · an extension can add one (notebookKernels)", "info", 6000); return false; }
    const k = await startKernel(b);
    try { await k.ready; } catch (_) { return false; }
    if (!k.id || k.status === "dead") { toast("The " + kernelLabel(b) + " kernel is not running: " + (k.error || ""), "err", 8000); return false; }
    c.outputs = [];
    c.running = true;
    c.count = null;
    k.status = "busy";
    paintKernel(b);
    paintCell(b, c);
    const id = "r" + (++seq);
    const finished = new Promise((resolve) => k.pending.set(id, { cell: c, done: resolve }));
    await invoke("mcp_send", { id: k.id, message: JSON.stringify({ id, code: c.source }) });
    const ok = await finished;
    paintCell(b, c);
    return ok;
  }

  async function runCells(b, list, stopOnError = true) {
    for (const c of list) {
      const ok = await runCell(b, c);
      if (!ok && stopOnError && c.type === "code") return false;
    }
    return true;
  }

  async function restart(b) {
    const k = b.kernel;
    if (k?.id) await invoke("mcp_stop", { id: k.id }).catch(() => {});
    if (k) for (const p of k.pending.values()) p.done(false);
    b.kernel = null;
    for (const c of b.cells) c.running = false;
    paintKernel(b);
    paint(b);
    await startKernel(b);
  }

  async function interrupt(b) {
    const k = b.kernel;
    if (!k?.id) return;
    try { await invoke("mcp_interrupt", { id: k.id }); }
    catch (_) { await restart(b); toast("The kernel was restarted", "info"); }
  }

  function dirty(b) {
    if (b.dirty) return;
    b.dirty = true;
    ex()?.setViewerDirty?.(b.path, true);
  }

  const locks = new Map();

  function serial(path, fn) {
    const prev = locks.get(path) || Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    const tail = run.catch(() => {});
    locks.set(path, tail);
    tail.then(() => { if (locks.get(path) === tail) locks.delete(path); });
    return run;
  }

  async function save(path) {
    const b = books.get(path);
    if (!b) return false;
    for (const c of b.cells) if (c.editor) c.source = c.editor.getValue();
    const textOut = serialize(b);
    b.written = textOut;
    await fsx().writeText(path, textOut);
    b.dirty = false;
    ex()?.setViewerDirty?.(path, false);
    await ex()?.restamp?.(path);
    return true;
  }

  async function reload(path) {
    const b = books.get(path);
    if (!b) return;
    const raw = await fsx().readText(path);
    if (raw === b.written) return;
    if (!raw.trim() && b.cells.length) return;
    const fresh = parse(raw);
    for (const c of b.cells) c.editor?.dispose();
    Object.assign(b, { meta: fresh.meta, minor: fresh.minor, cells: fresh.cells, dirty: false });
    paint(b);
  }

  function closed(path) {
    const b = books.get(path);
    if (!b) return;
    if (b.kernel?.id) invoke("mcp_stop", { id: b.kernel.id }).catch(() => {});
    for (const c of b.cells) c.editor?.dispose();
    books.delete(path);
  }

  function frame(html) {
    const f = document.createElement("iframe");
    f.className = "nb-html";
    f.setAttribute("sandbox", "allow-same-origin");
    f.srcdoc = "<!doctype html><meta charset=utf-8><style>body{margin:0;font:12px system-ui,sans-serif;color:#ddd;background:transparent}table{border-collapse:collapse}td,th{border:1px solid #444;padding:2px 8px;text-align:right}th{background:#2a2a32}</style>" + html;
    f.style.height = "24px";
    f.addEventListener("load", () => { try { f.style.height = Math.min(800, Math.ceil(f.contentDocument.body.getBoundingClientRect().height) + 6) + "px"; } catch (_) {} });
    return f;
  }

  function outputNode(o) {
    if (o.output_type === "stream") return el("pre", "nb-stream" + (o.name === "stderr" ? " is-err" : ""), stripAnsi(text(o.text)));
    if (o.output_type === "error") return el("pre", "nb-error", stripAnsi((o.traceback || []).join("") || o.ename + ": " + o.evalue));
    const d = o.data || {};
    if (d["text/html"]) return frame(text(d["text/html"]));
    if (d["text/markdown"]) { const box = el("div", "nb-md"); window.app.aiChat?.renderMarkdown?.(box, text(d["text/markdown"])); return box; }
    if (d["image/svg+xml"]) {
      const img = el("img", "nb-img");
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text(d["image/svg+xml"]));
      return img;
    }
    if (d["image/png"] || d["image/jpeg"]) {
      const img = el("img", "nb-img");
      img.src = "data:" + (d["image/png"] ? "image/png" : "image/jpeg") + ";base64," + text(d["image/png"] || d["image/jpeg"]).replace(/\s/g, "");
      return img;
    }
    if (d["application/json"]) return el("pre", "nb-stream", JSON.stringify(d["application/json"], null, 2));
    return el("pre", "nb-stream", text(d["text/plain"] ?? ""));
  }

  function paintOutputs(b, c) {
    const box = c.node?.querySelector(".nb-outputs");
    if (!box) return;
    box.replaceChildren(...(c.outputs || []).map(outputNode));
    box.hidden = !(c.outputs || []).length;
  }

  function iconBtn(name, title, run) {
    const btn = el("button", "icon-btn nb-btn");
    btn.type = "button";
    btn.title = title;
    btn.innerHTML = icon(name, 13);
    btn.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return btn;
  }

  function textBtn(label, title, run) {
    const btn = el("button", "gh-btn nb-tbtn", label);
    btn.type = "button";
    btn.title = title;
    btn.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return btn;
  }

  function addCell(b, at, type) {
    const c = { key: ++seq, type, source: "", outputs: [], count: null, metadata: {}, id: null, editing: type === "markdown" };
    b.cells.splice(at, 0, c);
    dirty(b);
    paint(b);
    setTimeout(() => c.editor?.focus(), 30);
    return c;
  }

  function makeEditor(b, c, host) {
    const ed = monaco.editor.create(host, {
      value: c.source, language: c.type === "code" ? language(b) : "markdown", minimap: { enabled: false }, scrollBeyondLastLine: false, lineNumbers: c.type === "code" ? "on" : "off",
      automaticLayout: true, wordWrap: "on", scrollbar: { alwaysConsumeMouseWheel: false, vertical: "hidden" }, overviewRulerLanes: 0, renderLineHighlight: "none", glyphMargin: false, folding: false,
      fontSize: window.editor?.getOption?.(monaco.editor.EditorOption.fontSize) || 13, fontFamily: window.editor?.getOption?.(monaco.editor.EditorOption.fontFamily) || undefined, padding: { top: 6, bottom: 6 },
    });
    const fit = () => { host.style.height = Math.max(32, Math.min(1200, ed.getContentHeight())) + "px"; ed.layout(); };
    ed.onDidContentSizeChange(fit);
    fit();
    ed.onDidChangeModelContent(() => { c.source = ed.getValue(); dirty(b); });
    ed.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => { runCell(b, c); const i = b.cells.indexOf(c); const next = b.cells[i + 1] || addCell(b, i + 1, "code"); setTimeout(() => next.editor?.focus(), 30); });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runCell(b, c));
    ed.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.Enter, () => { runCell(b, c); addCell(b, b.cells.indexOf(c) + 1, "code"); });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => window.app.saveFile());
    ed.onDidBlurEditorText(() => { if (c.type === "markdown" && c.editing) { c.editing = false; paintCell(b, c); } });
    return ed;
  }

  function paintCell(b, c) {
    const node = c.node;
    if (!node) return;
    const i = b.cells.indexOf(c);
    node.className = "nb-cell is-" + c.type + (c.running ? " is-running" : "");
    const gutter = node.querySelector(".nb-gutter");
    gutter.replaceChildren();
    if (c.type === "code") {
      gutter.append(iconBtn(c.running ? "stop" : "play", c.running ? "Running · click to interrupt" : "Run this cell (Ctrl+Enter)", () => (c.running ? interrupt(b) : runCell(b, c))));
      gutter.append(el("span", "nb-count", c.running ? "[*]" : c.count != null ? "[" + c.count + "]" : "[ ]"));
    }
    const body = node.querySelector(".nb-body");
    if (c.type === "markdown" && !c.editing) {
      c.editor?.dispose();
      c.editor = null;
      const md = el("div", "nb-md");
      if (c.source.trim()) window.app.aiChat?.renderMarkdown?.(md, c.source);
      else md.append(el("span", "nb-placeholder", "Empty text cell · double-click to write"));
      md.addEventListener("dblclick", () => { c.editing = true; paintCell(b, c); setTimeout(() => c.editor?.focus(), 30); });
      body.replaceChildren(md);
    } else if (!c.editor) {
      const host = el("div", "nb-editor");
      body.replaceChildren(host);
      c.editor = makeEditor(b, c, host);
    }
    const tools = node.querySelector(".nb-tools");
    tools.replaceChildren(
      textBtn(c.type === "code" ? "Text" : "Code", c.type === "code" ? "Turn into a text (Markdown) cell" : "Turn into a code cell", () => { c.source = c.editor ? c.editor.getValue() : c.source; c.editor?.dispose(); c.editor = null; c.type = c.type === "code" ? "markdown" : "code"; c.outputs = []; c.editing = c.type === "markdown"; dirty(b); paintCell(b, c); }),
      iconBtn("chev-up", "Move up", () => { if (i > 0) { b.cells.splice(i, 1); b.cells.splice(i - 1, 0, c); dirty(b); paint(b); } }),
      iconBtn("chev-down", "Move down", () => { if (i < b.cells.length - 1) { b.cells.splice(i, 1); b.cells.splice(i + 1, 0, c); dirty(b); paint(b); } }),
      iconBtn("trash", "Delete this cell", () => { c.editor?.dispose(); b.cells.splice(b.cells.indexOf(c), 1); dirty(b); paint(b); }),
    );
    paintOutputs(b, c);
  }

  function paintKernel(b) {
    const k = b.kernel;
    const box = b.host?.querySelector(".nb-kernel");
    if (!box) return;
    const lang = language(b);
    const name = kernelLabel(b);
    box.textContent = !canRun(b) ? "This notebook uses " + lang + " · no kernel for it yet" : !k ? name + " · not started" : k.status === "dead" ? "Kernel stopped" + (k.error ? ": " + k.error.split("\n").pop() : "") : (name + " " + (k.version || "")).trim() + " · " + k.status;
    box.title = k?.exe || k?.python || "";
    box.classList.toggle("is-busy", k?.status === "busy");
    box.classList.toggle("is-dead", k?.status === "dead");
  }

  function paint(b) {
    const host = b.host;
    if (!host?.isConnected) return;
    const list = host.querySelector(".nb-cells");
    for (const c of b.cells) c.editor?.dispose(), (c.editor = null);
    list.replaceChildren();
    b.cells.forEach((c, i) => {
      const node = el("div", "nb-cell");
      node.append(el("div", "nb-gutter"), el("div", "nb-body"), el("div", "nb-tools"), el("div", "nb-outputs"));
      node.querySelector(".nb-outputs").hidden = true;
      c.node = node;
      list.append(node);
      paintCell(b, c);
      const add = el("div", "nb-add");
      add.append(textBtn("+ Code", "Add a code cell here", () => addCell(b, i + 1, "code")), textBtn("+ Text", "Add a text cell here", () => addCell(b, i + 1, "markdown")));
      list.append(add);
    });
    if (!b.cells.length) {
      const add = el("div", "nb-add is-empty");
      add.append(textBtn("+ Code", "Add a code cell", () => addCell(b, 0, "code")), textBtn("+ Text", "Add a text cell", () => addCell(b, 0, "markdown")));
      list.append(add);
    }
  }

  const loading = new Map();

  async function load(path) {
    const have = books.get(path);
    if (have) return have;
    if (loading.has(path)) return loading.get(path);
    const job = (async () => {
      const raw = await fsx().readText(path);
      const b = books.get(path) || { path, ...parse(raw), kernel: null, dirty: false, host: null, written: raw };
      books.set(path, b);
      return b;
    })().finally(() => loading.delete(path));
    loading.set(path, job);
    return job;
  }

  async function render(st, entry, body, bar) {
    let b;
    try { b = await load(entry.path); } catch (e) { body.append(el("div", "viewer-problem", String(e?.message || e))); return; }
    const host = el("div", "nb");
    const top = el("div", "nb-top");
    top.append(
      textBtn("Run all", "Run every cell from the top", () => runCells(b, b.cells)),
      textBtn("Restart", "Restart the kernel (variables are cleared)", () => restart(b)),
      iconBtn("stop", "Interrupt the running cell", () => interrupt(b)),
      textBtn("Clear outputs", "Remove all outputs", () => { for (const c of b.cells) { c.outputs = []; c.count = null; paintOutputs(b, c); paintCell(b, c); } dirty(b); }),
      el("span", "nb-kernel"),
    );
    host.append(top, el("div", "nb-cells"));
    body.append(host);
    b.host = host;
    paint(b);
    paintKernel(b);
  }

  function summary(b) {
    return b.cells.map((c, i) => {
      const outs = (c.outputs || []).map((o) => o.output_type === "stream" ? text(o.text) : o.output_type === "error" ? o.ename + ": " + o.evalue : o.data?.["text/plain"] ? text(o.data["text/plain"]) : Object.keys(o.data || {}).filter((k) => k !== "text/plain").map((k) => "[" + k + "]").join(" ")).join("").trim();
      return { index: i, type: c.type, source: c.source, count: c.count, output: outs.length > 3000 ? outs.slice(0, 3000) + "…" : outs };
    });
  }

  async function ensure(path) {
    if (!(ex()?.openPaths?.() || []).includes(path)) await window.app.openFile(path, { quiet: true });
    return load(path);
  }

  async function edit(path, { action, index, cell_type, source }) {
    const b = await ensure(path);
    const i = Math.max(0, Math.min(b.cells.length, Number(index) || 0));
    if (action === "insert") b.cells.splice(i, 0, { key: ++seq, type: cell_type === "markdown" ? "markdown" : "code", source: String(source ?? ""), outputs: [], count: null, metadata: {}, id: null });
    else if (action === "replace") { const c = b.cells[i]; if (!c) throw new Error("There is no cell " + i); c.editor?.dispose(); c.editor = null; c.source = String(source ?? ""); if (cell_type) c.type = cell_type === "markdown" ? "markdown" : "code"; c.outputs = []; c.count = null; }
    else if (action === "delete") { const c = b.cells[i]; if (!c) throw new Error("There is no cell " + i); c.editor?.dispose(); b.cells.splice(i, 1); }
    else throw new Error("action must be insert, replace or delete");
    paint(b);
    await save(path);
    return summary(b);
  }

  async function run(path, cells) {
    const b = await ensure(path);
    const list = cells === "all" || cells == null ? b.cells : (Array.isArray(cells) ? cells : [cells]).map((i) => b.cells[Number(i)]).filter(Boolean);
    await runCells(b, list);
    await save(path);
    return summary(b);
  }

  window.app.notebook = { addKernel, removeKernels, kernels: () => [...KERNELS.values()].map((k) => ({ language: k.language, label: k.label, command: k.command, extension: k.owner })), render, save: (path) => serial(path, () => save(path)), reload: (path) => serial(path, () => reload(path)), closed, edit: (path, change) => serial(path, () => edit(path, change)), run: (path, cells) => serial(path, () => run(path, cells)), read: (path) => serial(path, async () => summary(await ensure(path))), _parse: parse, _serialize: serialize, isDirty: (path) => !!books.get(path)?.dirty, kernel: (path) => { const k = books.get(path)?.kernel; return k ? { status: k.status, version: k.version, python: k.exe || k.python, error: k.error || "" } : null; } };
})();
