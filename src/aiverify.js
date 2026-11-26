(function () {
  "use strict";

  // The assistant checks its own work: when a turn changed files, Cooper runs the project's checks (lint,
  // type check, tests; or a build when there is nothing else), shows a report in the chat and, when one
  // fails, gives the output back to the assistant to fix, up to three rounds. The checks are found in the
  // project (package.json scripts, Cargo, Go, Python, a Makefile) or listed in .cooper/checks.json:
  //   { "checks": [{ "name": "Tests", "command": "npm test", "timeout": 300 }] }
  // They run only in folders you trust.

  window.app = window.app || {};

  const fsx = () => window.app.fsx;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const cfg = () => window.app.config || {};
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";

  const MAX_OUTPUT = 6000;
  const DEFAULT_TIMEOUT = 300;
  const MAX_ROUNDS = 3;
  const windows = () => /windows/i.test(navigator.userAgent);

  const enabled = () => cfg().aiVerify !== false;
  const trusted = () => !window.app.trust || window.app.trust.ok();

  async function readText(path) {
    try { return await fsx().readText(path); } catch (_) { return null; }
  }
  async function readJson(path) {
    const t = await readText(path);
    if (t == null) return null;
    try { return JSON.parse(t); } catch (_) { return null; }
  }
  async function exists(path) {
    try { return await fsx().exists(path); } catch (_) { return false; }
  }

  async function detect(root) {
    if (!root) return [];
    const at = (n) => fsx().joinPath(root, n);
    const custom = await readJson(at(".cooper/checks.json"));
    if (custom && Array.isArray(custom.checks)) {
      return custom.checks.filter((c) => c && typeof c.command === "string" && c.command.trim())
        .map((c) => ({ name: String(c.name || c.command), command: c.command.trim(), timeout: Math.min(1800, Number(c.timeout) || DEFAULT_TIMEOUT), from: ".cooper/checks.json" }));
    }
    const out = [];
    const pkg = await readJson(at("package.json"));
    if (pkg && pkg.scripts && typeof pkg.scripts === "object") {
      const pm = (await exists(at("pnpm-lock.yaml"))) ? "pnpm" : (await exists(at("yarn.lock"))) ? "yarn" : ((await exists(at("bun.lockb"))) || (await exists(at("bun.lock")))) ? "bun" : "npm";
      const run = (s) => (pm === "npm" ? (s === "test" ? "npm test" : "npm run " + s) : pm === "yarn" ? "yarn " + s : pm + " run " + s);
      const s = pkg.scripts;
      if (s.lint) out.push({ name: "Lint", command: run("lint") });
      const tc = ["typecheck", "type-check", "check-types", "types", "tsc"].find((k) => s[k]);
      if (tc) out.push({ name: "Type check", command: run(tc) });
      if (s.test && !/no test specified/i.test(s.test)) out.push({ name: "Tests", command: (windows() ? "" : "CI=1 ") + run("test") });
      if (!tc && !(s.test && !/no test specified/i.test(s.test)) && s.build) out.push({ name: "Build", command: run("build") });
    }
    if (await exists(at("Cargo.toml"))) {
      out.push({ name: "Cargo check", command: "cargo check --quiet --all-targets" });
      out.push({ name: "Cargo tests", command: "cargo test --quiet" });
    }
    if (await exists(at("go.mod"))) {
      out.push({ name: "Go vet", command: "go vet ./..." });
      out.push({ name: "Go tests", command: "go test ./..." });
    }
    const pyText = [await readText(at("pyproject.toml")), await readText(at("requirements.txt")), await readText(at("requirements-dev.txt")), await readText(at("setup.cfg"))].filter(Boolean).join("\n");
    if (pyText || (await exists(at("setup.py")))) {
      const py = windows() ? "python" : "python3";
      if (/\bruff\b/.test(pyText)) out.push({ name: "Ruff", command: "ruff check ." });
      if (/\bmypy\b/.test(pyText)) out.push({ name: "Mypy", command: "mypy ." });
      if (/\bpytest\b/.test(pyText) || (await exists(at("pytest.ini"))) || (await exists(at("tests")))) out.push({ name: "Tests", command: py + " -m pytest -q" });
    }
    if (!out.length) {
      const mk = await readText(at("Makefile"));
      if (mk && /^test\s*:/m.test(mk)) out.push({ name: "Tests", command: "make test" });
    }
    return out.map((c) => ({ ...c, timeout: DEFAULT_TIMEOUT, from: "detected" }));
  }

  async function run(root, checks, opts = {}) {
    const results = [];
    for (const c of checks) {
      if (opts.stopped?.()) break;
      const id = "verify-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      opts.onRunning?.(id, c, results.length);
      const started = Date.now();
      let r;
      try { r = await invoke("ai_shell", { id, command: c.command, cwd: root, timeout: c.timeout || DEFAULT_TIMEOUT }); }
      catch (err) { r = { code: -1, output: String(err?.message || err) }; }
      const output = String(r.output || "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trimEnd();
      results.push({
        name: c.name, command: c.command,
        ok: r.code === 0 && !r.timed_out && !r.stopped,
        code: r.code, timedOut: !!r.timed_out, stopped: !!r.stopped,
        ms: Date.now() - started,
        output: output.length > MAX_OUTPUT ? "[… the start is cut …]\n" + output.slice(-MAX_OUTPUT) : output,
      });
      opts.onResult?.(results[results.length - 1], results.length);
    }
    return results;
  }

  function report(results, round) {
    const failed = results.filter((r) => !r.ok);
    const lines = ["Cooper ran the project's checks after your changes (round " + round + " of " + MAX_ROUNDS + "):"];
    for (const r of results) {
      lines.push((r.ok ? "PASSED " : "FAILED ") + r.name + " (" + r.command + ")" + (r.ok ? "" : r.timedOut ? ": stopped after the time limit" : ": exit code " + r.code));
    }
    for (const r of failed) lines.push("", "Output of " + r.name + ":", "```", r.output || "(no output)", "```");
    lines.push("", failed.length
      ? "Fix the cause of what fails, in the code rather than in the checks, unless the check itself is wrong. When you are done, end your answer; Cooper runs the checks again."
      : "Everything passes.");
    return lines.join("\n");
  }

  const seconds = (ms) => (ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + " s");

  // The report card in the chat (also used when a saved chat is shown again).
  function card(entry) {
    const box = el("div", "ai-verify");
    const head = el("div", "ai-verify-head");
    const ic = el("i", "ic");
    ic.innerHTML = icon("flask", 13);
    const title = el("span", "ai-verify-title");
    head.append(ic, title);
    const list = el("div", "ai-verify-list");
    box.append(head, list);
    const api = {
      el: box,
      set(e) {
        const results = e.results || [];
        const failed = results.filter((r) => !r.ok).length;
        const done = !e.running;
        box.classList.toggle("is-ok", done && !failed && results.length > 0);
        box.classList.toggle("is-fail", done && failed > 0);
        title.textContent = e.running
          ? "Checking its work" + (e.round > 1 ? " · round " + e.round : "") + "…"
          : failed ? failed + " of " + results.length + (results.length === 1 ? " check fails" : " checks fail") + (e.final ? " · it stopped trying after " + e.round + " rounds" : " · it is fixing it")
            : "Checks pass" + (e.round > 1 ? " after " + e.round + " rounds" : "") + " · " + results.map((r) => r.name).join(", ");
        list.replaceChildren();
        for (const [i, c] of (e.checks || results).entries()) {
          const r = results[i];
          const row = el("div", "ai-verify-row" + (r ? (r.ok ? " is-ok" : " is-fail") : i === results.length && e.running ? " is-running" : ""));
          const mark = el("span", "ai-verify-mark", r ? (r.ok ? "✓" : "✗") : i === results.length && e.running ? "…" : "·");
          const name = el("span", "ai-verify-name", c.name);
          const cmd = el("span", "ai-verify-cmd", c.command);
          const time = el("span", "ai-verify-time", r ? (r.timedOut ? "timed out" : seconds(r.ms)) : "");
          row.append(mark, name, cmd, time);
          list.append(row);
          if (r && !r.ok && r.output) {
            const out = el("pre", "ai-verify-out", r.output.split("\n").slice(-40).join("\n"));
            out.style.display = "none";
            row.classList.add("has-out");
            row.addEventListener("click", () => { out.style.display = out.style.display === "none" ? "" : "none"; });
            list.append(out);
          }
        }
      },
    };
    api.set(entry);
    return api;
  }

  window.app.aiVerify = { enabled, trusted, detect, run, report, card, MAX_ROUNDS };
})();
