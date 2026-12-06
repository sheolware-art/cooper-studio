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

  const SKIP = new Set([".git", "node_modules", "target", "dist", "build", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".cache", ".idea", ".gradle", ".mypy_cache", ".pytest_cache", ".ruff_cache", "coverage", ".turbo", ".svelte-kit", "vendor"]);
  const MAX_FILES = 6000;
  const S = { root: null, files: [], byId: new Map(), running: false, scanning: null, output: "", summary: "", host: null, open: new Set(), lensEmitter: null };

  const rel = (p) => (S.root && p.startsWith(S.root) ? p.slice(S.root.length + 1) : p);
  const BUILT_IN = [
    { fw: "pytest", test: (n) => /^test_.*\.py$|_test\.py$/.test(n), parse: parsePy },
    { fw: "js", test: (n) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(n), parse: parseJs },
    { fw: "go", test: (n) => /_test\.go$/.test(n), parse: parseGo },
    { fw: "rust", test: (n) => /\.rs$/.test(n), parse: parseRust },
  ];
  const ADDED = [];
  let KINDS = BUILT_IN.slice();

  function re(src, flags, what) {
    try { return new RegExp(String(src), flags); } catch (e) { throw new Error(what + " is not a valid regular expression: " + (e?.message || e)); }
  }

  function addFramework(def, owner) {
    const id = String(def.id || def.label || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
    if (!id) throw new Error("a test framework needs an id");
    if (!def.files) throw new Error("a test framework needs \"files\", a regular expression for the test file names");
    if (!def.tests) throw new Error("a test framework needs \"tests\", a regular expression that finds the test names");
    if (!def.command) throw new Error("a test framework needs a command");
    const files = re(def.files, "", "files");
    const tests = re(def.tests, "gm", "tests");
    const fw = "ext:" + owner + ":" + id;
    const kind = { fw, label: def.label || id, owner, def, test: (n) => files.test(n), parse: (text) => parseWith(tests, text) };
    for (const [k, v] of Object.entries({ passed: def.passed, failed: def.failed, skipped: def.skipped })) if (v) re(v, "gm", k);
    const at = ADDED.findIndex((k) => k.fw === fw);
    if (at >= 0) ADDED[at] = kind; else ADDED.push(kind);
    KINDS = [...ADDED, ...BUILT_IN];
    rescanSoon();
    return fw;
  }

  function removeFrameworks(owner) {
    for (let i = ADDED.length - 1; i >= 0; i--) if (ADDED[i].owner === owner) ADDED.splice(i, 1);
    KINDS = [...ADDED, ...BUILT_IN];
    rescanSoon();
  }

  function parseWith(regex, text) {
    const out = [];
    const seen = new Set();
    regex.lastIndex = 0;
    for (const m of text.matchAll(regex)) {
      const name = (m.groups?.name ?? m[1] ?? m[0]).trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({ name, label: name, line: text.slice(0, m.index).split("\n").length, key: name });
    }
    return out;
  }

  function parsePy(text) {
    const out = [];
    let cls = null;
    text.split("\n").forEach((line, i) => {
      const c = /^class (Test\w*)\b/.exec(line);
      if (c) { cls = c[1]; return; }
      if (/^\S/.test(line) && !/^(async\s+)?def /.test(line) && !/^@/.test(line)) cls = null;
      const top = /^(?:async\s+)?def (test\w*)\s*\(/.exec(line);
      if (top) { cls = null; out.push({ name: top[1], label: top[1], line: i + 1, key: top[1] }); return; }
      const m = /^\s+(?:async\s+)?def (test\w*)\s*\(/.exec(line);
      if (m && cls) out.push({ name: m[1], label: cls + " › " + m[1], line: i + 1, key: cls + "::" + m[1], cls });
    });
    return out;
  }

  function parseJs(text) {
    const out = [];
    const stack = [];
    text.split("\n").forEach((line, i) => {
      const indent = /^\s*/.exec(line)[0].length;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      const m = /\b(describe|it|test)(?:\.(?:only|skip|concurrent|each\([^)]*\)))?\s*\(\s*(["'`])((?:\\.|(?!\2).)*)\2/.exec(line);
      if (!m) return;
      const title = m[3].replace(/\\(.)/g, "$1");
      if (m[1] === "describe") { stack.push({ indent, title }); return; }
      const full = [...stack.map((s) => s.title), title].join(" ");
      out.push({ name: title, label: [...stack.map((s) => s.title), title].join(" › "), line: i + 1, key: full });
    });
    return out;
  }

  function parseGo(text) {
    const out = [];
    text.split("\n").forEach((line, i) => {
      const m = /^func (Test\w+)\s*\(\s*\w+\s+\*testing\.T\s*\)/.exec(line);
      if (m) out.push({ name: m[1], label: m[1], line: i + 1, key: m[1] });
    });
    return out;
  }

  function parseRust(text) {
    if (!/#\[(?:[\w:]+::)?test\]/.test(text)) return [];
    const out = [];
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*#\[(?:[\w:]+::)?test\]/.test(lines[i])) continue;
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        const m = /^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/.exec(lines[j]);
        if (m) { out.push({ name: m[1], label: m[1], line: j + 1, key: m[1] }); break; }
      }
    }
    return out;
  }

  async function walk(dir, found, depth) {
    if (found.length >= MAX_FILES || depth > 14) return;
    let entries;
    try { entries = await fsx().readDir(dir); } catch (_) { return; }
    for (const e of entries) {
      if (found.length >= MAX_FILES) return;
      const p = fsx().joinPath(dir, e.name);
      if (e.isDirectory) { if (!SKIP.has(e.name) && !e.name.startsWith(".")) await walk(p, found, depth + 1); }
      else if (KINDS.some((k) => k.test(e.name))) found.push(p);
    }
  }

  async function scan() {
    if (S.scanning) return S.scanning;
    S.scanning = (async () => {
      if (S.runDone) await S.runDone.catch(() => {});
      S.root = ex()?.root?.() || null;
      const previous = new Map([...S.byId].map(([id, t]) => [id, t]));
      if (!S.root) { S.files = []; S.byId.clear(); paint(); return []; }
      const files = [];
      const byId = new Map();
      const found = [];
      await walk(S.root, found, 0);
      for (const path of found.sort()) {
        const kind = KINDS.find((k) => k.test(fsx().baseName(path)));
        let text = "";
        try {
          const model = monaco.editor.getModel(monaco.Uri.file(path));
          text = model ? model.getValue() : await fsx().readText(path);
        } catch (_) { continue; }
        if (text.length > 800000) continue;
        const tests = kind.parse(text).map((t) => {
          const id = rel(path) + "::" + t.key;
          const old = previous.get(id);
          return { ...t, id, path, fw: kind.fw, status: old?.status || "", message: old?.message || "", output: old?.output || "" };
        });
        if (!tests.length) continue;
        files.push({ path, fw: kind.fw, tests });
        for (const t of tests) byId.set(t.id, t);
      }
      S.files = files;
      S.byId.clear();
      for (const [id, t] of byId) S.byId.set(id, t);
      paint();
      S.lensEmitter?.fire();
      return S.files;
    })().finally(() => { S.scanning = null; });
    return S.scanning;
  }

  async function upFind(dir, names) {
    const top = S.root || "";
    for (let d = dir, i = 0; d && i < 30; i++) {
      for (const n of names) if (await fsx().exists(fsx().joinPath(d, n)).catch(() => false)) return { dir: d, name: n };
      if (d === top) break;
      const up = fsx().dirName(d);
      if (!up || up === d) break;
      d = up;
    }
    return null;
  }

  async function pythonFor(root) {
    for (const p of isWin ? [".venv\\Scripts\\python.exe", "venv\\Scripts\\python.exe"] : [".venv/bin/python", "venv/bin/python"]) {
      const full = fsx().joinPath(root, p);
      if (await fsx().exists(full).catch(() => false)) return full;
    }
    return isWin ? "python" : "python3";
  }

  async function jsRunner(path) {
    const pkg = await upFind(fsx().dirName(path), ["package.json"]);
    if (!pkg) return null;
    let json = {};
    try { json = JSON.parse(await fsx().readText(fsx().joinPath(pkg.dir, "package.json"))); } catch (_) {}
    const deps = { ...json.dependencies, ...json.devDependencies };
    if (deps.vitest || /vitest/.test(json.scripts?.test || "")) return { dir: pkg.dir, kind: "vitest" };
    if (deps.jest || /jest/.test(json.scripts?.test || "")) return { dir: pkg.dir, kind: "jest" };
    return { dir: pkg.dir, kind: "vitest" };
  }

  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function parseJunit(xml) {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return [...doc.querySelectorAll("testcase")].map((c) => {
      const fail = c.querySelector("failure, error");
      const skip = c.querySelector("skipped");
      return {
        file: c.getAttribute("file") || "", cls: (c.getAttribute("classname") || "").split(".").pop(), name: (c.getAttribute("name") || "").replace(/\[.*\]$/, ""),
        status: fail ? "failed" : skip ? "skipped" : "passed", message: fail ? ((fail.getAttribute("message") || "") + "\n" + (fail.textContent || "")).trim() : "", time: Number(c.getAttribute("time")) || 0,
      };
    });
  }

  function parseTap(out) {
    const cases = [];
    for (const m of out.matchAll(/^\s*(not ok|ok)\b(?:\s+\d+)?(?:\s*-)?\s*([^#\n]*?)\s*(#\s*(SKIP|TODO)[^\n]*)?$/gim)) {
      cases.push({ name: m[2].trim(), status: m[4] ? "skipped" : m[1].toLowerCase() === "ok" ? "passed" : "failed", message: "" });
    }
    return cases;
  }

  async function runAdded(kind, tests, whole) {
    const d = kind.def;
    const first = tests[0] || whole;
    const root = S.root;
    const marker = Array.isArray(d.root) && d.root.length ? await upFind(fsx().dirName(first.path), d.root) : null;
    const cwdBase = marker?.dir || root;
    const ext = window.app.extensions?.list?.().find((x) => x.id === kind.owner);
    const names = [...new Set(tests.map((t) => t.name))];
    const files = [...new Set(tests.map((t) => t.path))];
    const vars = {
      "${workspaceFolder}": root, "${cwd}": cwdBase, "${file}": first.path, "${fileDirname}": fsx().dirName(first.path),
      "${relativeFile}": first.path.slice(cwdBase.length + 1).split("\\").join("/"), "${test}": names[0] || "",
      "${testsRegex}": "^(" + names.map(escRe).join("|") + ")$", "${report}": "{report}", "${extensionPath}": ext?.path || "",
    };
    const fill = (a) => Object.entries(vars).reduce((v, [k, x]) => v.split(k).join(x), String(a));
    const argList = whole && Array.isArray(d.argsAll) ? d.argsAll : Array.isArray(d.args) ? d.args : [];
    const args = argList.flatMap((a) => a === "${files}" ? (whole ? [] : files) : a === "${tests}" ? (whole ? [] : names) : a === "${relativeFiles}" ? (whole ? [] : files.map((f) => f.slice(cwdBase.length + 1).split("\\").join("/"))) : [fill(a)]);
    const cwd = d.cwd ? fill(d.cwd) : cwdBase;
    const r = await invoke("test_run", { program: fill(d.command), args, cwd, env: d.env && typeof d.env === "object" ? Object.fromEntries(Object.entries(d.env).map(([k, v]) => [k, fill(v)])) : null, timeout: Number(d.timeout) || 1800 });
    const out = (r.stdout || "") + "\n" + (r.stderr || "");
    let cases = [];
    const format = d.report || (d.passed || d.failed ? "lines" : "tap");
    if (format === "junit") cases = parseJunit(r.report || r.stdout);
    else if (format === "tap") cases = parseTap(out);
    else if (format === "lines") {
      for (const [status, src] of [["passed", d.passed], ["failed", d.failed], ["skipped", d.skipped]]) {
        if (!src) continue;
        for (const m of out.matchAll(re(src, "gm", status))) cases.push({ name: (m.groups?.name ?? m[1] ?? "").trim(), status, message: (m.groups?.message || "").trim() });
      }
    } else throw new Error("report must be junit, tap or lines");
    if (!cases.length && !r.cancelled) {
      const fallback = r.code === 0 ? "passed" : r.code == null ? "" : "failed";
      if (!fallback) throw new Error(kind.label + " did not report any results:\n" + out.trim().slice(-1500));
      return { raw: r, apply: () => ({ status: fallback, message: fallback === "failed" ? out.trim().slice(-3000) : "" }) };
    }
    return { raw: r, apply: (t) => cases.find((c) => c.name === t.name || c.name === t.key || c.name.endsWith(t.name)) };
  }

  async function runGroup(fw, tests, whole) {
    const first = tests[0] || whole;
    const added = ADDED.find((k) => k.fw === fw);
    if (added) return runAdded(added, tests, whole);
    if (fw === "pytest") {
      const root = (await upFind(fsx().dirName(first.path), ["pyproject.toml", "pytest.ini", "setup.cfg", "tox.ini", "setup.py"]))?.dir || S.root;
      const targets = whole ? [] : tests.map((t) => t.path.slice(root.length + 1).split("\\").join("/") + "::" + t.key);
      const r = await invoke("test_run", { program: await pythonFor(S.root), args: ["-m", "pytest", "-q", "--no-header", "-p", "no:cacheprovider", "-o", "junit_family=xunit1", "--junitxml={report}", ...targets], cwd: root, env: null, timeout: 1800 });
      if (/No module named pytest/.test(r.stderr + r.stdout)) throw new Error("pytest is not installed in " + (await pythonFor(S.root)) + " · install it with: pip install pytest");
      const cases = parseJunit(r.report);
      return { raw: r, apply: (t) => cases.find((c) => c.name === t.name && (!t.cls || c.cls === t.cls) && (!c.file || t.path.endsWith(c.file.split("\\").join("/")) || t.path.split("\\").join("/").endsWith(c.file))) };
    }
    if (fw === "js") {
      const runner = await jsRunner(first.path);
      if (!runner) throw new Error("No package.json found for " + rel(first.path));
      const file = whole ? [] : [...new Set(tests.map((t) => t.path))];
      const pattern = whole || tests.length !== 1 ? [] : ["-t", "^" + escRe(tests[0].key) + "$"];
      const args = runner.kind === "jest" ? ["jest", "--ci", "--json", "--outputFile={report}", ...file, ...pattern] : ["vitest", "run", "--reporter=json", "--outputFile={report}", ...file, ...pattern];
      const r = await invoke("test_run", { program: "npx", args: ["--no-install", ...args], cwd: runner.dir, env: null, timeout: 1800 });
      let data = null;
      try { data = JSON.parse(r.report); } catch (_) {}
      if (!data) throw new Error(runner.kind + " did not report any results:\n" + (r.stderr || r.stdout).slice(-1500));
      const cases = [];
      for (const f of data.testResults || []) {
        for (const a of f.assertionResults || []) cases.push({ file: f.name || "", key: a.fullName || [...(a.ancestorTitles || []), a.title].join(" "), status: a.status === "pending" || a.status === "skipped" || a.status === "todo" ? "skipped" : a.status, message: (a.failureMessages || []).join("\n"), time: (a.duration || 0) / 1000 });
      }
      return { raw: r, apply: (t) => cases.find((c) => c.key === t.key && (!c.file || c.file.split("\\").join("/") === t.path.split("\\").join("/"))) };
    }
    if (fw === "go") {
      const mod = (await upFind(fsx().dirName(first.path), ["go.mod"]))?.dir || S.root;
      const pkgs = whole ? ["./..."] : [...new Set(tests.map((t) => "./" + (fsx().dirName(t.path).slice(mod.length + 1).split("\\").join("/") || ".")))];
      const run = whole ? [] : ["-run", "^(" + [...new Set(tests.map((t) => t.name))].join("|") + ")$"];
      const r = await invoke("test_run", { program: "go", args: ["test", "-json", ...run, ...pkgs], cwd: mod, env: null, timeout: 1800 });
      const cases = new Map();
      for (const line of r.stdout.split("\n")) {
        let e;
        try { e = JSON.parse(line); } catch (_) { continue; }
        if (!e.Test || e.Test.includes("/")) continue;
        const c = cases.get(e.Test) || { name: e.Test, status: "", message: "", pkg: e.Package };
        if (e.Action === "output") c.message += e.Output;
        if (["pass", "fail", "skip"].includes(e.Action)) { c.status = { pass: "passed", fail: "failed", skip: "skipped" }[e.Action]; c.time = e.Elapsed || 0; }
        cases.set(e.Test, c);
      }
      if (!cases.size && r.code) throw new Error((r.stderr || r.stdout).slice(-1500) || "go test failed");
      return { raw: r, apply: (t) => { const c = cases.get(t.name); return c ? { ...c, message: c.status === "failed" ? c.message.trim() : "" } : null; } };
    }
    if (fw === "rust") {
      const crate = (await upFind(fsx().dirName(first.path), ["Cargo.toml"]))?.dir || S.root;
      const filter = whole || tests.length !== 1 ? [] : [tests[0].name];
      const r = await invoke("test_run", { program: "cargo", args: ["test", "--color", "never", ...filter], cwd: crate, env: null, timeout: 3600 });
      const cases = new Map();
      for (const m of r.stdout.matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)/gm)) cases.set(m[1], { status: m[2] === "ok" ? "passed" : m[2] === "ignored" ? "skipped" : "failed", message: "" });
      for (const m of r.stdout.matchAll(/^---- (\S+) stdout ----\n([\s\S]*?)(?=\n---- |\n\nfailures:|\nfailures:)/gm)) { const c = cases.get(m[1]); if (c) c.message = m[2].trim(); }
      if (!cases.size && r.code) throw new Error((r.stderr || r.stdout).slice(-1500) || "cargo test failed");
      return { raw: r, apply: (t) => { for (const [full, c] of cases) if (full === t.name || full.endsWith("::" + t.name)) return c; return null; } };
    }
    throw new Error("Unknown test kind " + fw);
  }

  async function run(ids, opts = {}) {
    if (S.running) { toast("Tests are already running", "info"); return null; }
    if (!S.files.length) await scan();
    const want = ids === "all" ? [...S.byId.values()] : (ids || []).map((id) => S.byId.get(id)).filter(Boolean);
    if (!want.length) { toast("No tests to run", "info"); return null; }
    if (!opts.watch) W.last = ids === "all" ? "all" : want.map((t) => t.id);
    S.running = true;
    let finish;
    S.runDone = new Promise((r) => { finish = r; });
    S.output = "";
    for (const t of want) { t.status = "running"; t.message = ""; }
    paint();
    S.lensEmitter?.fire();
    const groups = new Map();
    for (const t of want) groups.set(t.fw, [...(groups.get(t.fw) || []), t]);
    const errors = [];
    try {
      for (const [fw, tests] of groups) {
        const whole = ids === "all";
        try {
          const r = await runGroup(fw, tests, whole ? tests[0] : null);
          S.output += (r.raw.stdout || "") + (r.raw.stderr ? "\n" + r.raw.stderr : "");
          if (r.raw.cancelled) { for (const t of tests) if (t.status === "running") t.status = ""; errors.push("Stopped"); continue; }
          if (r.raw.timed_out) errors.push(fw + " took too long and was stopped");
          for (const t of tests) {
            const c = r.apply(t);
            for (const x of new Set([t, S.byId.get(t.id)].filter(Boolean))) {
              x.status = c?.status || "unknown";
              x.message = c?.message || (c ? "" : "No result was reported for this test");
              x.time = c?.time || 0;
            }
          }
        } catch (e) {
          errors.push(String(e?.message || e));
          for (const t of tests) { t.status = "error"; t.message = String(e?.message || e); }
        }
      }
    } finally {
      S.running = false;
      S.runDone = null;
      finish();
    }
    const count = (s) => want.filter((t) => t.status === s).length;
    S.summary = [count("passed") && count("passed") + " passed", count("failed") && count("failed") + " failed", count("skipped") && count("skipped") + " skipped", count("error") && count("error") + " could not run"].filter(Boolean).join(" · ");
    paint();
    S.lensEmitter?.fire();
    if (!opts.quiet) toast("Tests: " + (S.summary || "nothing ran") + (errors.length ? " · " + errors[0].split("\n")[0] : ""), count("failed") || errors.length ? "warn" : "info", 6000);
    return { tests: want.map((t) => ({ id: t.id, status: t.status, message: t.message })), summary: S.summary, errors };
  }

  async function debugTest(id) {
    const t = S.byId.get(id);
    if (!t) { toast("No such test", "info"); return; }
    const D = window.app.debug;
    if (!D?.startWith) { toast("The debugger is not available", "err"); return; }
    if (S.running) { toast("Tests are running · wait for them or stop them first", "info"); return; }
    let cfg = null;
    if (t.fw === "pytest") {
      const root = (await upFind(fsx().dirName(t.path), ["pyproject.toml", "pytest.ini", "setup.cfg", "tox.ini", "setup.py"]))?.dir || S.root;
      cfg = { name: "Debug " + t.label, module: "pytest", program: undefined, args: ["-q", "-p", "no:cacheprovider", t.path.slice(root.length + 1).split("\\").join("/") + "::" + t.key], cwd: root };
    } else if (t.fw === "go") {
      cfg = { name: "Debug " + t.label, mode: "test", program: fsx().dirName(t.path), args: ["-test.run", "^" + t.name + "$", "-test.v"] };
    } else if (t.fw === "js") {
      const runner = await jsRunner(t.path);
      if (!runner) { toast("No package.json found for " + rel(t.path), "err"); return; }
      if (runner.kind !== "jest") { toast("Debugging single Vitest tests is not available yet · Run works, and Jest tests can be debugged", "info", 6000); return; }
      const jest = fsx().joinPath(fsx().joinPath(fsx().joinPath(fsx().joinPath(runner.dir, "node_modules"), "jest"), "bin"), "jest.js");
      if (!(await fsx().exists(jest).catch(() => false))) { toast("Jest is not installed in " + rel(runner.dir || S.root) + " · run npm install first", "err", 6000); return; }
      cfg = { name: "Debug " + t.label, program: jest, args: ["--runInBand", "--ci", "--watchAll=false", t.path, "-t", "^" + escRe(t.key) + "$"], cwd: runner.dir };
    } else if (t.fw === "rust") {
      const crate = (await upFind(fsx().dirName(t.path), ["Cargo.toml"]))?.dir || S.root;
      toast("Building the test binary…", "info", 3000);
      const r = await invoke("proc_run", { program: "cargo", args: ["test", "--no-run", "--message-format=json", "--color", "never"], cwd: crate, timeout: 900 }).catch((e) => ({ code: -1, stderr: String(e) }));
      const arts = [];
      for (const line of String(r.stdout || "").split("\n")) {
        let m;
        try { m = JSON.parse(line); } catch (_) { continue; }
        if (m.reason === "compiler-artifact" && m.executable && m.profile?.test) arts.push(m);
      }
      const norm = (p) => String(p || "").split("\\").join("/");
      const art = arts.find((a) => norm(a.target?.src_path) === norm(t.path)) || arts.find((a) => (a.target?.kind || []).some((k) => k === "lib")) || arts.find((a) => (a.target?.kind || []).some((k) => k === "bin")) || arts[0];
      if (!art) { toast("Could not build the test binary: " + String(r.stderr || "").trim().split("\n").slice(-2).join(" ").slice(0, 200), "err", 8000); return; }
      cfg = { name: "Debug " + t.label, program: art.executable, args: [t.name, "--exact", "--nocapture", "--test-threads=1"], cwd: crate };
    } else {
      toast("Debugging is not available for " + (KINDS.find((k) => k.fw === t.fw)?.label || t.fw) + " tests", "info", 5000);
      return;
    }
    await openAt(t.path, t.line);
    await D.startWith(cfg);
  }

  const W = { on: false, timer: 0, last: null, owed: false };

  function watchSaved(path) {
    if (!W.on || !S.root) return;
    clearTimeout(W.timer);
    W.timer = setTimeout(async () => {
      if (S.running) { W.owed = path; return; }
      if (!S.files.length || S.scanning) await scan();
      const inFile = S.files.find((f) => f.path === path);
      const ids = inFile ? inFile.tests.map((t) => t.id) : W.last && W.last !== "all" ? W.last.filter((id) => S.byId.has(id)) : "all";
      await run(ids && (ids === "all" || ids.length) ? ids : "all", { quiet: true, watch: true });
      if (W.owed) { const p = W.owed; W.owed = false; watchSaved(p); }
    }, 500);
  }

  function setWatch(on) {
    W.on = !!on;
    paint();
    toast(W.on ? "Watching · tests run again whenever you save" : "Stopped watching", "info", 2500);
    return W.on;
  }

  function statusIcon(s) {
    if (s === "passed") return el("span", "tx-status is-passed", "✓");
    if (s === "failed" || s === "error") return el("span", "tx-status is-failed", "✗");
    if (s === "skipped") return el("span", "tx-status is-skipped", "–");
    if (s === "running") return el("span", "tx-status is-running", "◌");
    return el("span", "tx-status", "○");
  }

  function button(name, title, run) {
    const b = el("button", "icon-btn tx-btn");
    b.type = "button";
    b.title = title;
    b.innerHTML = icon(name, 13);
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  async function openAt(path, line) {
    await window.app.openFile(path);
    const ed = window.editor;
    if (ed && line) { ed.setPosition({ lineNumber: line, column: 1 }); ed.revealLineInCenterIfOutsideViewport(line); ed.focus(); }
  }

  function paint() {
    const host = S.host || document.getElementById("panel-tests");
    if (!host) return;
    S.host = host;
    if (!host.getClientRects().length) { S.stale = true; return; }
    S.stale = false;
    host.replaceChildren();
    const bar = el("div", "tx-bar");
    bar.append(button("play", "Run all tests", () => run("all")), button("search", "Find tests again", () => scan()));
    const failed = [...S.byId.values()].filter((t) => t.status === "failed" || t.status === "error");
    if (failed.length) bar.append(button("refresh", "Run the failed tests again", () => run(failed.map((t) => t.id))));
    if (S.running) bar.append(button("stop", "Stop", () => invoke("test_cancel").catch(() => {})));
    const watch = button("preview", W.on ? "Watching: tests run again on every save · click to stop" : "Watch: run the tests again on every save", () => setWatch(!W.on));
    watch.classList.add("tx-watch");
    watch.classList.toggle("is-on", W.on);
    bar.append(watch);
    bar.append(el("span", "tx-summary", S.running ? "Running…" : S.summary || (S.byId.size ? S.byId.size + " tests" : "")));
    host.append(bar);
    if (!S.root) { host.append(el("div", "tx-empty", "Open a folder to see its tests.")); return; }
    if (!S.files.length) { host.append(el("div", "tx-empty", S.scanning ? "Looking for tests…" : "No tests found. Cooper finds pytest, Jest, Vitest, Go and Rust tests" + (ADDED.length ? ", and " + ADDED.map((k) => k.label).join(", ") + " from extensions" : "") + ".")); return; }
    const list = el("div", "tx-list");
    for (const f of S.files) {
      const openFile = !S.open.has("-" + f.path);
      const row = el("div", "tx-row tx-file");
      const worst = f.tests.some((t) => t.status === "failed" || t.status === "error") ? "failed" : f.tests.some((t) => t.status === "running") ? "running" : f.tests.length && f.tests.every((t) => t.status === "passed" || t.status === "skipped") ? "passed" : "";
      const chev = el("span", "tx-chev");
      chev.innerHTML = icon(openFile ? "chev-down" : "chev-right", 12);
      row.append(chev, statusIcon(worst), el("span", "tx-name", rel(f.path)), button("play", "Run the tests in this file", () => run(f.tests.map((t) => t.id))));
      row.addEventListener("click", () => { if (openFile) S.open.add("-" + f.path); else S.open.delete("-" + f.path); paint(); });
      list.append(row);
      if (!openFile) continue;
      for (const t of f.tests) {
        const r = el("div", "tx-row tx-test" + (t.status ? " is-" + t.status : ""));
        r.dataset.id = t.id;
        r.title = t.message ? t.message.split("\n").slice(0, 12).join("\n") : t.label + " · line " + t.line;
        r.append(statusIcon(t.status), el("span", "tx-name", t.label), button("bug", "Debug this test", () => debugTest(t.id)), button("play", "Run this test", () => run([t.id])));
        r.addEventListener("click", () => openAt(t.path, t.line));
        list.append(r);
        if ((t.status === "failed" || t.status === "error") && t.message) list.append(el("pre", "tx-message", t.message.split("\n").slice(0, 8).join("\n")));
      }
    }
    host.append(list);
    if (S.output) {
      const out = el("details", "tx-output");
      out.append(el("summary", null, "Output of the last run"), el("pre", null, S.output.slice(-20000)));
      host.append(out);
    }
  }

  function lenses() {
    if (!window.monaco?.languages?.registerCodeLensProvider || S.lensEmitter) return;
    S.lensEmitter = new monaco.Emitter();
    monaco.editor.registerCommand("cooper.runTest", (_, id) => run([id]));
    monaco.editor.registerCommand("cooper.debugTest", (_, id) => debugTest(id));
    for (const lang of ["python", "javascript", "typescript", "javascriptreact", "typescriptreact", "go", "rust"]) {
      monaco.languages.registerCodeLensProvider(lang, {
        onDidChange: S.lensEmitter.event,
        provideCodeLenses(model) {
          const path = model.uri.fsPath;
          const f = S.files.find((x) => x.path === path);
          const label = { passed: "  ✓ passed", failed: "  ✗ failed", error: "  ✗ could not run", skipped: "  – skipped", running: "  ◌ running" };
          return {
            lenses: (f?.tests || []).flatMap((t) => [
              { range: new monaco.Range(t.line, 1, t.line, 1), command: { id: "cooper.runTest", title: "▶ Run test" + (label[t.status] || ""), arguments: [t.id] } },
              { range: new monaco.Range(t.line, 1, t.line, 1), command: { id: "cooper.debugTest", title: "Debug", arguments: [t.id] } },
            ]),
            dispose() {},
          };
        },
        resolveCodeLens: (_, lens) => lens,
      });
    }
  }

  let rescanTimer = null;
  function rescanSoon() {
    clearTimeout(rescanTimer);
    const shown = !!document.getElementById("panel-tests")?.getClientRects().length;
    rescanTimer = setTimeout(() => scan().catch(() => {}), shown ? 600 : 8000);
  }

  function wire() {
    lenses();
    document.addEventListener("cooper:folder-changed", () => { S.summary = ""; S.output = ""; W.last = null; rescanSoon(); });
    document.addEventListener("cooper:left-view", (e) => {
      if (e.detail?.view !== "tests" || !e.detail.open) return;
      scan().then(() => { if (S.stale) requestAnimationFrame(paint); });
    });
    document.addEventListener("cooper:ai-changed", (e) => { if (KINDS.some((k) => k.test(fsx().baseName(e.detail?.path || "")))) rescanSoon(); });
    const save = window.app.saveFile;
    if (typeof save === "function") {
      const wrapped = async function () {
        const out = await save.apply(this, arguments);
        const p = ex()?.active?.() || "";
        if (KINDS.some((k) => k.test(fsx().baseName(p)))) rescanSoon();
        watchSaved(p);
        return out;
      };
      for (const k of Object.keys(save)) wrapped[k] = save[k];
      window.app.saveFile = wrapped;
    }
    window.app.commands?.register?.({ id: "test.runAll", cat: "Tests", title: "Run all tests", run: () => run("all") });
    window.app.commands?.register?.({ id: "test.runFailed", cat: "Tests", title: "Run the failed tests again", run: () => run([...S.byId.values()].filter((t) => t.status === "failed" || t.status === "error").map((t) => t.id)) });
    window.app.commands?.register?.({ id: "test.watch", cat: "Tests", title: "Watch: run tests again on every save (on/off)", run: () => setWatch(!W.on) });
    window.app.commands?.register?.({ id: "test.debugHere", cat: "Tests", title: "Debug the test under the cursor", run: () => {
      const path = ex()?.active?.();
      const line = window.editor?.getPosition()?.lineNumber || 1;
      const f = S.files.find((x) => x.path === path);
      const t = f && [...f.tests].reverse().find((x) => x.line <= line);
      if (t) debugTest(t.id); else toast("Put the cursor in a test first", "info");
    } });
    window.app.commands?.register?.({ id: "test.show", cat: "Tests", title: "Show tests", run: () => { const left = document.getElementById("left-panel"); if (!left.classList.contains("open") || left.dataset.view !== "tests") window.ui.togglePanel("tests"); } });
    if (ex()?.root?.()) rescanSoon();
  }

  window.app.tests = {
    scan, run, cancel: () => invoke("test_cancel").catch(() => {}),
    debug: debugTest,
    watch: (on) => (on === undefined ? W.on : setWatch(on)),
    list: () => S.files.map((f) => ({ file: rel(f.path), kind: f.fw, tests: f.tests.map((t) => ({ id: t.id, name: t.label, line: t.line, status: t.status })) })),
    find: (target) => {
      if (!target || target === "all") return "all";
      if (target === "failed") return [...S.byId.values()].filter((t) => t.status === "failed" || t.status === "error").map((t) => t.id);
      if (S.byId.has(target)) return [target];
      const f = S.files.find((x) => rel(x.path) === target || x.path === target);
      if (f) return f.tests.map((t) => t.id);
      const named = [...S.byId.values()].filter((t) => t.name === target || t.label === target);
      return named.map((t) => t.id);
    },
    paint,
    addFramework, removeFrameworks,
    frameworks: () => KINDS.map((k) => ({ id: k.fw, label: k.label || k.fw, extension: k.owner || "" })),
    _parsers: { parsePy, parseJs, parseGo, parseRust, parseTap },
  };

  if (window.editor && window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
