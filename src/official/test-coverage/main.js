const CANDIDATES = ["coverage/lcov.info", "lcov.info", "coverage/lcov/lcov.info", "coverage.xml", "coverage/cobertura-coverage.xml", "cobertura.xml", "target/coverage/lcov.info", "coverage.out", "cover.out", "coverage.lcov"];
const fsx = () => cooper.app.fsx;
const ex = () => cooper.app.explorer;
const S = { on: true, files: new Map(), source: "", decos: new WeakMap(), timer: 0 };

cooper.style(`
.cov-hit { background: rgba(76, 175, 80, 0.07); }
.cov-miss { background: rgba(244, 67, 54, 0.09); }
.cov-hit-bar { border-left: 3px solid rgba(76, 175, 80, 0.85); margin-left: 3px; }
.cov-miss-bar { border-left: 3px solid rgba(244, 67, 54, 0.9); margin-left: 3px; }
`);

const status = cooper.statusItem({ text: "", tooltip: "Test coverage · click to show or hide", onClick: () => toggle() });
status.style.display = "none";

const norm = (p) => String(p).replace(/\\/g, "/");
const root = () => norm(ex()?.root?.() || "").replace(/\/+$/, "");

function absolute(p, base) {
  p = norm(p);
  if (/^([A-Za-z]:)?\//.test(p)) return p;
  const parts = (norm(base || root()) + "/" + p).split("/");
  const out = [];
  for (const s of parts) {
    if (s === "..") out.pop();
    else if (s !== "." && s !== "") out.push(s);
  }
  return (norm(base || root()).startsWith("/") ? "/" : "") + out.join("/");
}

function entry(map, path) {
  let e = map.get(path);
  if (!e) { e = { hit: new Set(), miss: new Set() }; map.set(path, e); }
  return e;
}

function lcov(text, base) {
  const map = new Map();
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("SF:")) cur = entry(map, absolute(line.slice(3).trim(), base));
    else if (line.startsWith("DA:") && cur) {
      const [n, count] = line.slice(3).split(",");
      const k = Number(n);
      if (Number(count) > 0) { cur.hit.add(k); cur.miss.delete(k); } else if (!cur.hit.has(k)) cur.miss.add(k);
    } else if (line === "end_of_record") cur = null;
  }
  return map;
}

function cobertura(text, base) {
  const map = new Map();
  const doc = new DOMParser().parseFromString(text, "text/xml");
  const sources = [...doc.querySelectorAll("sources > source")].map((s) => s.textContent.trim()).filter(Boolean);
  const files = new Set((ex()?.index?.() || []).map((f) => norm(f.path)));
  for (const cls of doc.querySelectorAll("class[filename]")) {
    const name = cls.getAttribute("filename");
    let path = absolute(name, base);
    for (const s of sources) {
      const p = absolute(name, absolute(s, base));
      if (files.has(p)) { path = p; break; }
    }
    const e = entry(map, path);
    for (const l of cls.querySelectorAll("lines > line")) {
      const k = Number(l.getAttribute("number"));
      if (Number(l.getAttribute("hits")) > 0) { e.hit.add(k); e.miss.delete(k); } else if (!e.hit.has(k)) e.miss.add(k);
    }
  }
  return map;
}

function goProfile(text) {
  const map = new Map();
  const files = (ex()?.index?.() || []).map((f) => norm(f.path));
  const cache = new Map();
  const find = (name) => {
    if (cache.has(name)) return cache.get(name);
    let best = null;
    for (const f of files) {
      const parts = name.split("/");
      for (let i = 0; i < parts.length; i++) {
        const tail = "/" + parts.slice(i).join("/");
        if (f.endsWith(tail)) { if (!best || tail.length > best[1]) best = [f, tail.length]; break; }
      }
    }
    cache.set(name, best?.[0] || null);
    return best?.[0] || null;
  };
  for (const line of text.split(/\r?\n/)) {
    const m = /^(.+):(\d+)\.\d+,(\d+)\.\d+ \d+ (\d+)$/.exec(line.trim());
    if (!m) continue;
    const path = find(m[1]);
    if (!path) continue;
    const e = entry(map, path);
    for (let k = Number(m[2]); k <= Number(m[3]); k++) {
      if (Number(m[4]) > 0) { e.hit.add(k); e.miss.delete(k); } else if (!e.hit.has(k)) e.miss.add(k);
    }
  }
  return map;
}

async function load() {
  const base = root();
  if (!base) { S.files = new Map(); S.source = ""; paint(); return false; }
  for (const rel of CANDIDATES) {
    const path = base + "/" + rel;
    let text;
    try { if (!(await fsx().exists(path))) continue; text = await fsx().readText(path); } catch (_) { continue; }
    try {
      S.files = rel.endsWith(".xml") ? cobertura(text, base) : /cover(age)?\.out$/.test(rel) ? goProfile(text) : lcov(text, base);
      S.source = path;
      paint();
      return true;
    } catch (_) {}
  }
  S.files = new Map();
  S.source = "";
  paint();
  return false;
}

function modelsOpen() {
  return cooper.monaco.editor.getModels().filter((m) => m.uri.scheme === "file");
}

function paint() {
  for (const m of modelsOpen()) {
    const e = S.on ? S.files.get(norm(m.uri.fsPath)) : null;
    const decos = [];
    if (e) {
      const line = (k, hit) => ({ range: new cooper.monaco.Range(k, 1, k, 1), options: { isWholeLine: true, className: hit ? "cov-hit" : "cov-miss", linesDecorationsClassName: hit ? "cov-hit-bar" : "cov-miss-bar", overviewRuler: { color: hit ? "rgba(76,175,80,0.6)" : "rgba(244,67,54,0.7)", position: 1 } } });
      for (const k of e.hit) if (k <= m.getLineCount()) decos.push(line(k, true));
      for (const k of e.miss) if (k <= m.getLineCount()) decos.push(line(k, false));
    }
    S.decos.set(m, m.deltaDecorations(S.decos.get(m) || [], decos));
  }
  paintStatus();
}

function percent(e) {
  const total = e.hit.size + e.miss.size;
  return total ? Math.round((e.hit.size / total) * 1000) / 10 : null;
}

function paintStatus() {
  const m = cooper.editor()?.getModel?.();
  if (!S.files.size) { status.style.display = "none"; return; }
  const e = m && S.files.get(norm(m.uri.fsPath));
  let hit = 0, all = 0;
  for (const f of S.files.values()) { hit += f.hit.size; all += f.hit.size + f.miss.size; }
  const project = all ? Math.round((hit / all) * 1000) / 10 : 0;
  status.style.display = "";
  status.textContent = (S.on ? "☂ " : "☂̸ ") + (e && percent(e) != null ? percent(e) + "% file · " : "") + project + "% project";
  status.title = (S.on ? "Coverage from " : "Coverage hidden · from ") + S.source.slice(root().length + 1) + " · click to " + (S.on ? "hide" : "show");
}

function toggle(on) {
  S.on = on ?? !S.on;
  paint();
  if (S.on && !S.files.size) cooper.toast("No coverage report found · run your tests with coverage first (Coverage: Run tests with coverage)", "info", 7000);
}

async function exists(rel) {
  try { return await fsx().exists(root() + "/" + rel); } catch (_) { return false; }
}

async function command() {
  if (await exists("package.json")) {
    let pkg = {};
    try { pkg = JSON.parse(await fsx().readText(root() + "/package.json")); } catch (_) {}
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.vitest) return "npx vitest run --coverage --coverage.reporter=lcov --coverage.reporter=text";
    if (deps.jest) return "npx jest --coverage --coverageReporters=lcov --coverageReporters=text";
    return "node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=lcov.info --test-reporter=spec --test-reporter-destination=stdout";
  }
  if (await exists("go.mod")) return "go test -coverprofile=coverage.out ./...";
  if (await exists("Cargo.toml")) return "cargo llvm-cov --lcov --output-path lcov.info";
  if (await exists("pyproject.toml") || await exists("setup.py") || await exists("pytest.ini") || await exists("requirements.txt")) return "python -m pytest --cov --cov-report=xml --cov-report=term";
  return null;
}

async function runWithCoverage() {
  if (!root()) { cooper.toast("Open a folder first", "warn"); return; }
  const cmd = await command();
  if (!cmd) { cooper.toast("Cooper does not know how to measure coverage for this project · run your tests so they write lcov.info or coverage.xml", "info", 8000); return; }
  S.on = true;
  cooper.app.runCommand?.(cmd, { cwd: root() });
}

cooper.command({ id: "toggle", title: "Coverage: Show or hide in the editor", run: () => toggle() });
cooper.command({ id: "run", title: "Coverage: Run tests with coverage", run: runWithCoverage });
cooper.command({ id: "reload", title: "Coverage: Reload the report", run: async () => { if (!(await load())) cooper.toast("No coverage report found in " + CANDIDATES.slice(0, 5).join(", ") + "…", "info", 6000); } });

cooper.on("cooper:disk-changed", (e) => {
  const paths = (e.detail?.paths || []).map(norm);
  if (paths.some((p) => CANDIDATES.some((c) => p.endsWith("/" + c)))) { clearTimeout(S.timer); S.timer = setTimeout(load, 400); }
});
cooper.on("cooper:folder-changed", () => { S.files = new Map(); setTimeout(load, 500); });
const created = cooper.monaco.editor.onDidCreateModel(() => setTimeout(paint, 0));
const ed = cooper.editor();
const changed = ed?.onDidChangeModel(() => paintStatus());

cooper.app.coverage = { load, toggle, files: () => S.files, source: () => S.source, percent: (path) => { const e = S.files.get(norm(path)); return e ? percent(e) : null; }, command };

load();

return () => {
  created.dispose();
  changed?.dispose();
  for (const m of modelsOpen()) m.deltaDecorations(S.decos.get(m) || [], []);
  delete cooper.app.coverage;
};
