import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { connect } from "./inspector.mjs";
import { startFakeGitHub } from "./fakegithub.mjs";
import { startFakeOpenVsx } from "./fakeopenvsx.mjs";
import { startFakeAI } from "./fakeai.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const isWin = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const flag = (name) => args.includes("--" + name);
const option = (name, fallback) => {
  const hit = args.find((a) => a.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const filters = args.filter((a) => !a.startsWith("--"));
const testTimeout = Number(option("timeout", 90)) * 1000;

const color = process.stdout.isTTY ? (c, s) => `\x1b[${c}m${s}\x1b[0m` : (_, s) => s;
const green = (s) => color(32, s), red = (s) => color(31, s), yellow = (s) => color(33, s), dim = (s) => color(2, s);

class Skip extends Error {}

const live = new Set();

function killTree(child, signal) {
  if (!child?.pid) return;
  if (!isWin) { try { process.kill(-child.pid, signal); return; } catch (_) {} }
  try { child.kill(signal); } catch (_) {}
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (_) { return false; }
}

function appPid(child) {
  if (!child?.pid) return null;
  if (isWin) return child.pid;
  const r = spawnSync("pgrep", ["-g", String(child.pid), "-x", "cooper-studio"], { encoding: "utf8" });
  const pids = (r.stdout || "").split(/\s+/).filter(Boolean).map(Number);
  return pids.includes(child.pid) ? child.pid : pids[0] || child.pid;
}

function groupAlive(child) {
  if (!child?.pid) return false;
  try { process.kill(isWin ? child.pid : -child.pid, 0); return true; } catch (_) { return false; }
}

process.on("exit", () => { for (const c of live) killTree(c, "SIGKILL"); });
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { for (const c of live) killTree(c, "SIGKILL"); process.exit(130); });

function which(cmd) {
  const r = spawnSync(isWin ? "where" : "sh", isWin ? [cmd] : ["-c", "command -v " + JSON.stringify(cmd)], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function startDownloads(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const server = http.createServer((req, res) => {
    const file = path.join(dir, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, ""));
    if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end("not found"); return; }
    const size = fs.statSync(file).size;
    const m = /bytes=(\d+)-/.exec(req.headers.range || "");
    const start = m ? Number(m[1]) : 0;
    if (start >= size && size > 0) { res.writeHead(416, { "content-range": "bytes */" + size }); res.end(); return; }
    res.writeHead(m ? 206 : 200, { "content-length": size - start, "accept-ranges": "bytes", ...(m ? { "content-range": `bytes ${start}-${size - 1}/${size}` } : {}) });
    if (req.method === "HEAD") { res.end(); return; }
    fs.createReadStream(file, { start }).pipe(res);
  });
  server.unref();
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ dir, url: "http://127.0.0.1:" + server.address().port, server })));
}

function binaryPath() {
  return process.env.COOPER_TEST_BINARY || path.join(repo, "src-tauri", "target", "debug", isWin ? "cooper-studio.exe" : "cooper-studio");
}

function makeProfile(root) {
  const home = path.join(root, "home");
  const dirs = {
    home,
    data: path.join(home, ".local", "share"),
    config: path.join(home, ".config"),
    cache: path.join(home, ".cache"),
    work: path.join(root, "work"),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.join(home, "Downloads"), { recursive: true });
  const exportPath = `export PATH=${JSON.stringify(process.env.PATH || "")}\n`;
  fs.writeFileSync(path.join(home, ".bash_profile"), exportPath + "[ -f ~/.bashrc ] && . ~/.bashrc\n");
  fs.writeFileSync(path.join(home, ".bashrc"), exportPath + "PS1='$ '\n");
  if (/zsh/.test(process.env.COOPER_TEST_SHELL || "")) {
    const cachy = "/usr/share/cachyos-zsh-config/cachyos-config.zsh";
    fs.writeFileSync(path.join(home, ".zshrc"), (fs.existsSync(cachy) ? "source " + cachy + "\n" : "") + exportPath + "[ -f ~/.bashrc ] && emulate sh -c '. ~/.bashrc' 2>/dev/null\n");
  }
  fs.writeFileSync(path.join(home, ".gitconfig"), "[user]\n\tname = Cooper Test\n\temail = test@cooper.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n");
  return dirs;
}

const BOOT = [
  "window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);",
  "window.cancelAnimationFrame = (id) => clearTimeout(id);",
  "try { localStorage.setItem('cooper.inbox.dir.declined', '1'); } catch (e) {}",
  "try { const k = 'cooper.settings.v1'; const c = JSON.parse(localStorage.getItem(k) || '{}'); if (!('aiWelcomeDone' in c)) { c.aiWelcomeDone = true; localStorage.setItem(k, JSON.stringify(c)); } } catch (e) {}",
].join("\n");

class App {
  constructor(profile, logFile, github, ai) {
    this.profile = profile;
    this.github = github;
    this.ai = ai;
    this.logFile = logFile;
    this.child = null;
    this.insp = null;
  }

  async start() {
    try {
      await this.launch();
    } catch (err) {
      if (!/did not come up|did not finish loading|timed out|no page target|could not open the inspector/.test(err.message)) throw err;
      console.log(yellow("  the app did not start (" + err.message.split("\n")[0] + "), trying once more"));
      await this.stop();
      await this.launch(2);
    }
  }

  async launch(slow = 1) {
    const port = await freePort();
    const env = {
      ...process.env,
      HOME: this.profile.home,
      XDG_DATA_HOME: this.profile.data,
      XDG_CONFIG_HOME: this.profile.config,
      XDG_CACHE_HOME: this.profile.cache,
      SHELL: process.env.COOPER_TEST_SHELL || (fs.existsSync("/bin/bash") ? "/bin/bash" : process.env.SHELL || ""),
      HISTFILE: path.join(this.profile.home, ".shell_history"),
      WEBKIT_INSPECTOR_HTTP_SERVER: "127.0.0.1:" + port,
      GIT_CONFIG_GLOBAL: path.join(this.profile.home, ".gitconfig"),
      COOPER_WATCHDOG_AUTO: "1",
      COOPER_QUIET: "1",
      ...(process.env.COOPER_REAL_GITHUB ? {} : { COOPER_GITHUB_API: this.github.url }),
      COOPER_MEMORY_MB: "16384",
      ...(process.env.COOPER_REAL_ACP ? {} : { COOPER_ACP_REGISTRY: this.downloads.url + "/acp-registry.json" }),
      ...(process.env.COOPER_REAL_OPENVSX ? {} : { COOPER_OPENVSX: this.openvsx.url }),
      COOPER_TOKEN_STORE: "file",
      ...(process.env.COOPER_REAL_AI ? {} : { COOPER_AI_BASE: this.ai.url, COOPER_STATIC_MODEL_BASE: this.ai.url + "/static-model" }),
      ...(process.env.COOPER_REAL_DOWNLOADS ? {} : {
        COOPER_OLLAMA_DOWNLOAD: this.downloads.url,
        COOPER_OLLAMA_LATEST: "",
        COOPER_WHISPER_DOWNLOAD: this.downloads.url,
        COOPER_PIPER_DOWNLOAD: this.downloads.url,
      }),
      COOPER_DEBUGPY_DOWNLOAD: this.downloads.url,
      COOPER_TOOLS_DOWNLOAD: this.downloads.url,
      COOPER_NOTIFY_LOG: path.join(path.dirname(this.downloads.dir), "notify.log"),
      COOPER_WATCHDOG_SECS: process.env.COOPER_WATCHDOG_SECS || "8",
    };
    delete env.ZDOTDIR;
    const log = fs.openSync(this.logFile, "a");
    const bin = binaryPath();
    const headless = flag("headless") && which("xvfb-run");
    const group = !isWin;
    if (headless) {
      delete env.WAYLAND_DISPLAY;
      delete env.WAYLAND_SOCKET;
      env.GDK_BACKEND = "x11";
      env.XDG_SESSION_TYPE = "x11";
      env.DBUS_SESSION_BUS_ADDRESS = "disabled:";
      env.NO_AT_BRIDGE = "1";
      env.GIO_USE_VFS = "local";
      if (process.env.COOPER_E2E_SCALE) env.GDK_SCALE = process.env.COOPER_E2E_SCALE;
    }
    const child = headless
      ? spawn(headless, ["-a", "-s", "-r -screen 0 " + (process.env.COOPER_E2E_SCREEN || "1920x1200x24"), bin], { env, stdio: ["ignore", log, log], detached: group })
      : spawn(bin, [], { env, stdio: ["ignore", log, log], cwd: path.join(repo, "src-tauri"), detached: group });
    this.child = child;
    live.add(child);
    child.on("exit", () => { if (this.child === child) this.child = null; });
    this.port = port;

    let insp = await connect(port, { timeoutMs: 40000 * slow });
    await insp.call("Page.enable").catch(() => {});
    await insp.call("Page.setBootstrapScript", { source: BOOT });
    await insp.call("Page.reload");
    insp.close();
    await sleep(1500);
    insp = await connect(port, { timeoutMs: 20000 * slow });
    this.insp = insp;
    await this.ready();
  }

  async reconnect() {
    this.insp?.close();
    this.insp = await connect(this.port, { timeoutMs: 30000 });
    await this.ready({ dismiss: false });
  }

  async ready({ dismiss = true } = {}) {
    const until = Date.now() + 40000;
    let last = "";
    while (Date.now() < until) {
      try {
        const where = await this.insp.evaluate("location.protocol + ' ' + (document.body ? document.body.textContent.slice(0, 120) : '')", 5000);
        if (/^(http|about)/.test(where) && /Could not connect/.test(where)) {
          throw new Error("this build of the app waits for the `tauri dev` server (it was built by `npm run dev`). Rebuild it with `cargo build` in src-tauri, or run the tests with --build");
        }
        const ok = await this.insp.evaluate("!!(window.app && window.app.explorer && window.editor && window.monaco && window.app.debug && window.app.keys && document.readyState === 'complete')", 5000);
        if (ok) {
          await this.helpers();
          await this.insp.evaluate("(window.app?.config && !window.app.config.aiWelcomeDone && window.app.updateConfig('aiWelcomeDone', true), window.app?.config && !window.__trustSet && (window.__trustSet = true, window.app.updateConfig('trustAsk', false)), window.app?.config && !window.__reviewerSet && (window.__reviewerSet = true, window.app.updateConfig('aiReviewer', 'off'), window.app.updateConfig('codeSearchAutoDownload', false)), window.app?.aiWelcome?.close?.(), true)", 5000).catch(() => {});
          if (dismiss) await this.insp.evaluate("(window.__t.dismissDialogs(), true)", 5000);
          return;
        }
      } catch (err) {
        if (/tauri dev/.test(err.message)) throw err;
        last = err.message;
      }
      await sleep(300);
    }
    throw new Error("the app did not finish loading" + (last ? " (" + last.split("\n")[0] + ")" : ""));
  }

  async helpers() {
    await this.insp.script(fs.readFileSync(path.join(here, "page.js"), "utf8"), 10000);
  }

  async stop() {
    this.insp?.close();
    const child = this.child;
    if (!child) return;
    const main = appPid(child);
    if (main) {
      try { process.kill(main, "SIGTERM"); } catch (_) {}
      for (let i = 0; i < 50 && pidAlive(main); i++) await sleep(100);
    }
    killTree(child, "SIGTERM");
    for (let i = 0; i < 30 && groupAlive(child); i++) await sleep(100);
    killTree(child, "SIGKILL");
    live.delete(child);
    this.child = null;
    await sleep(200);
  }
}

function context(app, root, test) {
  const t = {
    root,
    github: app.github,
    openvsx: app.openvsx,
    ai: app.ai,
    downloads: app.downloads.dir,
    downloadsUrl: app.downloads.url,
    assert,
    eq: assert.deepStrictEqual,
    ok: assert.ok,
    async page(fn, arg, ms) {
      if (!app.insp || app.insp.closed) throw new Error("no connection to the app");
      const src = typeof fn === "function" ? `(${fn.toString()})(${JSON.stringify(arg ?? null)})` : String(fn);
      try {
        return await app.insp.evaluate(src, ms || testTimeout);
      } catch (err) {
        if (/is not defined|undefined is not an object \(evaluating 'window.__t/.test(String(err.message)) && !(await app.insp.evaluate("!!window.__t", 5000).catch(() => false))) {
          await app.helpers();
          return app.insp.evaluate(src, ms || testTimeout);
        }
        throw err;
      }
    },
    dir(name, files = {}) {
      const dir = path.join(root, "work", test.file + "-" + name.replace(/[^\w.-]+/g, "-"));
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      for (const [rel, content] of Object.entries(files)) t.write(path.join(dir, rel), content);
      return dir;
    },
    write(file, content) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    },
    read: (file, enc = "utf8") => fs.readFileSync(file, enc),
    exists: (file) => fs.existsSync(file),
    has: which,
    sh(cmd, cmdArgs, cwd) {
      const r = spawnSync(cmd, cmdArgs, { cwd, encoding: "utf8", env: { ...process.env, HOME: app.profile.home, GIT_CONFIG_GLOBAL: path.join(app.profile.home, ".gitconfig") } });
      if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(" ")} failed: ${r.stderr || r.stdout}`);
      return r.stdout;
    },
    skip(why) { throw new Skip(why); },
    reconnect: () => app.reconnect(),
    sleep,
    app,
  };
  return t;
}

function purgeTrash(root, profile) {
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  const places = [path.join(profile.data, "Trash")];
  if (uid != null) places.push(path.join(os.tmpdir(), ".Trash-" + uid));
  let removed = 0;
  for (const base of places) {
    const info = path.join(base, "info");
    if (!fs.existsSync(info)) continue;
    for (const f of fs.readdirSync(info)) {
      if (!f.endsWith(".trashinfo")) continue;
      const text = fs.readFileSync(path.join(info, f), "utf8");
      const m = text.match(/^Path=(.*)$/m);
      if (!m) continue;
      let p = m[1];
      try { p = decodeURIComponent(p); } catch (_) {}
      if (!p.startsWith(root)) continue;
      fs.rmSync(path.join(base, "files", f.slice(0, -".trashinfo".length)), { recursive: true, force: true });
      fs.rmSync(path.join(info, f), { force: true });
      removed++;
    }
  }
  return removed;
}

async function loadSpecs() {
  const dir = path.join(here, option("specs", "specs"));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".mjs")).sort();
  const tests = [];
  for (const f of files) {
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    const name = f.replace(/^\d+-/, "").replace(/\.mjs$/, "");
    for (const t of mod.default || []) tests.push({ ...t, file: name, full: name + " › " + t.name });
  }
  return tests.filter((t) => !filters.length || filters.some((q) => t.full.toLowerCase().includes(q.toLowerCase())));
}

async function main() {
  if (flag("build")) {
    const r = spawnSync("cargo", ["build"], { cwd: path.join(repo, "src-tauri"), stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status || 1);
  }
  if (!fs.existsSync(binaryPath())) {
    console.error(red("No app binary at " + binaryPath()));
    console.error("Build it first: (cd src-tauri && cargo build), or run with --build");
    process.exit(1);
  }

  const tests = await loadSpecs();
  if (!tests.length) { console.log("No tests match."); return; }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cooper-e2e-"));
  const profile = makeProfile(root);
  if (process.env.COOPER_E2E_SEED_DATA) {
    const wanted = String(process.env.COOPER_E2E_SEED_TOOLS || "").split(",").map((x) => x.trim()).filter(Boolean);
    const heavy = process.env.COOPER_REAL_DOWNLOADS ? [] : ["ollama", "whisper", "piper"].filter((h) => !wanted.includes(h));
    fs.cpSync(process.env.COOPER_E2E_SEED_DATA, profile.data, { recursive: true, filter: (src) => !heavy.some((h) => src.endsWith(path.sep + "com.cooper.studio" + path.sep + h)) && !src.endsWith(path.sep + "ollama-models") });
  }
  const logFile = path.join(root, "app.log");
  const github = await startFakeGitHub(root);
  const ai = await startFakeAI();
  const app = new App(profile, logFile, github, ai);
  app.downloads = await startDownloads(path.join(root, "downloads"));
  app.openvsx = await startFakeOpenVsx();
  console.log(dim(`Cooper Studio end-to-end tests · ${tests.length} tests · profile ${root}`));

  const results = [];
  const started = Date.now();
  try {
    await app.start();
    for (const test of tests) {
      const t0 = Date.now();
      let status = "pass", detail = "";
      try {
        if (!app.insp || app.insp.closed || !app.child) { await app.stop(); await app.start(); }
        await app.insp.evaluate("(window.__t ? (window.__t.dismissDialogs(), true) : false)", 5000).catch(() => {});
        await app.insp.evaluate("(document.documentElement.style.removeProperty('--term-h'), window.app?.scheduleLayout?.(), true)", 5000).catch(() => {});
        await app.insp.evaluate("(window.app?.config && (window.app.config.aiReviewer !== 'off' && window.app.updateConfig('aiReviewer', 'off'), window.app.config.codeSearchAutoDownload !== false && window.app.updateConfig('codeSearchAutoDownload', false)), true)", 5000).catch(() => {});
        for (const need of test.needs || []) if (!which(need)) throw new Skip(need + " is not installed");
        const t = context(app, root, test);
        let timer;
        await Promise.race([
          test.run(t),
          new Promise((_, reject) => { const limit = Number(test.timeout) * 1000 || testTimeout; timer = setTimeout(() => reject(new Error(`timed out after ${limit / 1000} s`)), limit); }),
        ]).finally(() => clearTimeout(timer));
      } catch (err) {
        if (err instanceof Skip) { status = "skip"; detail = err.message; }
        else {
          status = "fail";
          detail = String(err?.stack || err?.message || err).split("\n").slice(0, 40).join("\n");
          const alive = await app.insp?.evaluate("true", 5000).catch(() => false);
          if (!alive) {
            detail += "\n(the page stopped answering; restarting the app)";
            await app.stop();
            await app.start().catch((e) => { detail += "\n(restart failed: " + e.message + ")"; });
          }
        }
      }
      const ms = Date.now() - t0;
      results.push({ test, status, detail, ms });
      const mark = status === "pass" ? green("✓") : status === "skip" ? yellow("–") : red("✗");
      console.log(`${mark} ${test.full} ${dim("(" + (ms / 1000).toFixed(1) + " s)")}${status === "skip" ? dim(" skipped: " + detail) : ""}`);
      if (status === "fail") console.log(red(detail.replace(/^/gm, "    ")));
    }
  } catch (err) {
    console.error(red("Could not run the tests: " + (err?.message || err)));
    results.push({ test: { full: "setup" }, status: "fail", detail: String(err), ms: 0 });
  } finally {
    await app.stop();
    await github.close();
    await app.openvsx.close();
    await ai.close();
    const removed = purgeTrash(root, profile);
    if (removed) console.log(dim(`removed ${removed} test file(s) from the trash`));
    if (!flag("keep") && !results.some((r) => r.status === "fail")) fs.rmSync(root, { recursive: true, force: true });
    else console.log(dim("kept the test profile and app log: " + root));
  }

  const n = (s) => results.filter((r) => r.status === s).length;
  console.log(`\n${green(n("pass") + " passed")}, ${n("fail") ? red(n("fail") + " failed") : "0 failed"}, ${n("skip")} skipped · ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exit(n("fail") ? 1 : 0);
}

main();
