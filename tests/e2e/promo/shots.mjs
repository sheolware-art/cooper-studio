import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";

const OUT = process.env.COOPER_PROMO_OUT;
const ONLY = (process.env.COOPER_SHOTS || "").split(",").map((s) => s.trim()).filter(Boolean);
const [W, H] = (process.env.COOPER_E2E_SCREEN || "3840x2160x24").split("x").map(Number);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const VERSION = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8")).version;
const WHO = "Sheolware";
const MAIL = "sheolware@users.noreply.github.com";

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

function copyCooper(home) {
  const dir = path.join(home, "cooper");
  fs.rmSync(dir, { recursive: true, force: true });
  const env = { ...process.env, FILTER_BRANCH_SQUELCH_WARNING: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const run = (cwd, ...a) => {
    const r = spawnSync("git", a, { cwd, env, encoding: "utf8" });
    if (r.status !== 0) throw new Error("git " + a.join(" ") + ": " + (r.stderr || "").slice(0, 400));
    return r.stdout;
  };
  run(home, "clone", "-q", "--no-tags", "--no-hardlinks", repo, dir);
  const local = spawnSync("git", ["ls-files", "-m", "-o", "--exclude-standard"], { cwd: repo, env, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  for (const rel of local) {
    const from = path.join(repo, rel);
    if (!fs.existsSync(from) || !fs.statSync(from).isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(from, path.join(dir, rel));
  }
  if (local.length) {
    run(dir, "add", "-A");
    run(dir, "-c", "user.name=" + WHO, "-c", "user.email=" + MAIL, "commit", "-q", "--amend", "--no-edit");
  }
  const who = "export GIT_AUTHOR_NAME='" + WHO + "' GIT_AUTHOR_EMAIL='" + MAIL + "' GIT_COMMITTER_NAME='" + WHO + "' GIT_COMMITTER_EMAIL='" + MAIL + "'";
  run(dir, "filter-branch", "-f", "--env-filter", who, "--", "--all");
  for (const ref of run(dir, "for-each-ref", "--format=%(refname)", "refs/original").split("\n").filter(Boolean)) run(dir, "update-ref", "-d", ref);
  for (const ref of run(dir, "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin").split("\n").filter(Boolean)) {
    if (ref !== "origin/main" && ref !== "origin" && ref !== "origin/HEAD") run(dir, "branch", "-rd", ref);
  }
  for (const b of ["feature/ship-watch", "fix/menu-shortcuts", "docs/screenshots"]) run(dir, "branch", b);
  const bare = path.join(home, "cooper-remote.git");
  fs.rmSync(bare, { recursive: true, force: true });
  run(home, "init", "-q", "--bare", "-b", "main", bare);
  run(dir, "push", "-q", bare, "main");
  run(dir, "remote", "set-url", "origin", "https://github.com/sheolware-art/cooper-studio.git");
  run(dir, "remote", "set-url", "--push", "origin", bare);
  run(dir, "config", "url." + bare + ".insteadOf", "https://github.com/sheolware-art/cooper-studio.git");
  run(dir, "config", "user.name", WHO);
  run(dir, "config", "user.email", MAIL);
  run(dir, "fetch", "-q", "origin");
  run(dir, "reflog", "expire", "--expire=now", "--all");
  run(dir, "gc", "-q", "--prune=now");
  fs.mkdirSync(path.join(dir, ".cooper"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".cooper", "checks.json"), JSON.stringify({ checks: [
    { name: "Version files agree", command: "node scripts/set-version.mjs --check " + VERSION },
    { name: "JavaScript syntax", command: "node --check src/ship.js && node --check src/inbox.js" },
  ] }, null, 2) + "\n");
  fs.appendFileSync(path.join(dir, ".git", "info", "exclude"), ".cooper/\n");
  return { dir, bare, git: (...a) => run(dir, ...a) };
}

function makeChanges(dir, git) {
  const edit = (rel, fn) => {
    const f = path.join(dir, rel);
    fs.writeFileSync(f, fn(fs.readFileSync(f, "utf8")));
  };
  edit("src/inbox.js", (s) => s.replace("const SAFETY_MS = 60000;", "const SAFETY_MS = 45000;"));
  edit("src/ship.js", (s) => s.replace(`  function trim(text, max) {
    const s = String(text || "");
    return s.length > max ? s.slice(0, max) + "\\n[cut here]" : s;
  }`, `  function trim(text, max = 4000) {
    const s = String(text || "").trim();
    if (s.length <= max) return s;
    const cut = s.lastIndexOf("\\n", max);
    return s.slice(0, cut > max / 2 ? cut : max) + "\\n[cut here]";
  }`));
  edit("README.md", (s) => s.replace('<h1 align="center">Cooper Studio</h1>', '<h1 align="center">Cooper Studio</h1>\n\n<p align="center"><img src="docs/screenshot.png" width="900" alt="Cooper Studio"></p>'));
  fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
  fs.writeFileSync(path.join(dir, "docs", "screenshots.md"), "# Screenshots\n\nEvery picture on the website comes from Cooper Studio itself.\n");
  git("add", "README.md");
}

export default [
  {
    name: "shots promo",
    timeout: 3600,
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      fs.mkdirSync(OUT, { recursive: true });
      if (!ONLY.length) for (const f of fs.readdirSync(OUT)) if (/\.png$/.test(f)) fs.rmSync(path.join(OUT, f));
      const home = t.app?.profile?.home || path.dirname(t.dir("shots-base", {}));
      fs.mkdirSync(path.join(home, "Projects"), { recursive: true });
      const { dir, git } = copyCooper(path.join(home, "Projects"));
      const REPO = "sheolware-art/cooper-studio";
      if (t.github) {
        t.github.state.user = { login: "sheolware", name: "Sheolware" };
        t.github.linkBare(REPO, path.join(home, "Projects", "cooper-remote.git"));
      }
      const P = (rel) => dir + "/" + rel;
      const q = (sel) => "document.querySelector(" + JSON.stringify(sel) + ")";
      const el = (id) => 'document.getElementById("' + id + '")';
      const row = (rel) => q('#file-tree .file-item[data-path="' + P(rel) + '"]');
      const tab = (rel) => q('#tab-row .tab[data-path="' + P(rel) + '"]');
      const lineWith = (text) => '[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.replace(/\u00a0/g, " ").includes(' + JSON.stringify(text) + "))";
      const shown = (expr, ms = 4000) => until(t, new Function("try { const n = " + expr + "; return !!n && n.getBoundingClientRect().height > 0; } catch (_) { return false; }"), null, ms);
      const menuUp = () => until(t, () => [...document.querySelectorAll(".context-menu")].some((m) => m.getBoundingClientRect().height > 0), null, 3000);
      const watchBtn = (label) => '[...document.querySelectorAll("#ship-sheet .ship-watch button")].find((b) => b.offsetParent && b.textContent.trim() === ' + JSON.stringify(label) + ")";
      const log = (...a) => console.log("SHOTS", ...a);
      const open = (rel, line, top) => t.page(async ({ p, line, top }) => {
        await app.openFile(p);
        if (line) {
          editor.setPosition({ lineNumber: line, column: 1 });
          editor.revealLineNearTop(top || line);
        }
        editor.focus();
        return true;
      }, { p: P(rel), line, top });
      const home0 = () => open("src/ship.js", 692, 668);
      const layout = (o) => t.page(async ({ left, right, bottom, termH, leftW }) => {
        const L = document.getElementById("left-panel");
        const R = document.getElementById("right-panel");
        const B = document.getElementById("bottom-panel");
        if (termH) document.documentElement.style.setProperty("--term-h", termH);
        document.documentElement.style.setProperty("--left-panel-w", leftW || "260px");
        if (B.classList.contains("open") !== !!bottom) ui.toggleBottomPanel(bottom || undefined);
        else if (bottom && B.dataset.view && B.dataset.view !== bottom) ui.toggleBottomPanel(bottom);
        if (right) { if (!R.classList.contains("open") || R.dataset.view !== right) ui.togglePanel(right); }
        else if (R.classList.contains("open")) ui.togglePanel(R.dataset.view || "settings");
        if (left) { if (!L.classList.contains("open") || (L.dataset.view || "explorer") !== left) ui.togglePanel(left); }
        else if (L.classList.contains("open")) ui.togglePanel(L.dataset.view || "explorer");
        window.app.scheduleLayout?.();
        await __t.sleep(500);
        return { left: L.classList.contains("open") && (L.dataset.view || "explorer"), right: R.classList.contains("open") && R.dataset.view, bottom: B.classList.contains("open") && B.dataset.view };
      }, { left: null, right: null, bottom: null, ...o });
      const outline = (open) => t.page((open) => {
        const box = document.querySelector(".outline-head")?.parentElement;
        if (box && box.classList.contains("is-collapsed") === open) document.querySelector(".outline-head").click();
        return true;
      }, open);
      const tidyTree = (rel) => t.page(async ({ dir, rel }) => {
        document.getElementById("btn-tree-collapse")?.click();
        await __t.sleep(300);
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await __t.sleep(400);
        const r = document.querySelector('#file-tree .file-item[data-path="' + dir + "/" + rel + '"]');
        r?.scrollIntoView({ block: "center" });
        return !!r;
      }, { dir, rel });
      const sheetOff = () => t.page(() => { app.aiTasks?.close?.(); app.aiMemory?.close?.(); for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click(); return true; });

      let s;
      const made = [];
      const park = async () => { s.x("mousemove", Math.round(W / 2), 2); await t.sleep(400); };
      const snap = async (name, { mouse = false, wait = 600 } = {}) => {
        await t.page(() => { for (const b of document.querySelectorAll("#toast-stack .toast-x")) b.click(); return true; });
        if (!mouse) await park();
        await t.sleep(wait);
        const file = path.join(OUT, name + ".png");
        spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-video_size", W + "x" + H, "-i", s.env.DISPLAY, "-frames:v", "1", file], { env: s.env });
        const ok = fs.existsSync(file);
        if (ok) made.push(name);
        log("SHOT", name, ok ? "" : "(not saved)");
      };
      const scene = async (name, fn) => {
        if (ONLY.length && !ONLY.some((o) => name.includes(o))) return;
        try {
          await fn();
        } catch (e) {
          log("SKIP", name, String(e?.message || e).slice(0, 300));
        }
        try {
          s.x("key", "Escape");
          await t.sleep(150);
          s.x("key", "Escape");
          await t.sleep(250);
        } catch (_) {}
      };

      await t.page(pageHelpers);
      await t.page(async ({ dir, token }) => {
        if (token) { try { await window.__TAURI__.core.invoke("github_sign_in", { token }); await app.github?.reload?.(); } catch (_) {} }
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("terminalFontSize", 13);
        app.updateConfig("aiInlineSuggest", false);
        app.updateConfig("aiReviewChanges", false);
        app.updateConfig("aiReviewer", "off");
        app.updateConfig("aiVerify", false);
        app.updateConfig("gitBlame", false);
        app.ai?.setProvider?.("deepseek");
        app.ai?.setModel?.("deepseek", "deepseek-v4-pro");
        app.aiChat?.setMode?.("ask");
        app.aiChat?.newChat?.(true);
        localStorage.setItem("cooper.ship.auto", "1");
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await __t.sleep(800);
        return true;
      }, { dir, token: t.github?.token || "" });
      await layout({ left: "explorer" });
      await outline(false);
      s = await stage(t);
      await t.sleep(1500);

      await scene("01-karsilama", async () => {
        await t.page(async () => { await __t.closeAll(); return true; });
        await layout({ left: "explorer" });
        await t.sleep(900);
        await snap("01-karsilama");
      });

      await t.page(async ({ dir }) => {
        for (const rel of ["src/main.js", "src/style.css", "src/index.html", "src/ship.js"]) await app.openFile(dir + "/" + rel);
        return true;
      }, { dir });
      await home0();
      await tidyTree("src/ship.js");

      await scene("02-editor", async () => {
        await layout({ left: "explorer" });
        await home0();
        await t.sleep(1500);
        await snap("02-editor");
      });

      await scene("03-dosya-menusu", async () => {
        await tidyTree("src/ship.js");
        await s.click(row("src/ship.js"), { button: 3, dx: -20 });
        if (!(await menuUp())) throw new Error("no menu");
        await snap("03-dosya-menusu", { mouse: true });
      });

      await scene("04-klasor-menusu", async () => {
        await t.page(new Function("const n = " + row("src") + "; n?.scrollIntoView({ block: 'start' }); return true;"));
        await t.sleep(300);
        await s.click(row("src"), { button: 3, dx: 10 });
        if (!(await menuUp())) throw new Error("no menu");
        await snap("04-klasor-menusu", { mouse: true });
      });

      await scene("05-editor-menusu", async () => {
        await open("src/ship.js", 692, 676);
        await t.sleep(500);
        await t.page(() => {
          const m = editor.getModel();
          const hit = m.findMatches("summarize", false, false, true, null, false)[0];
          if (hit) editor.setSelection(hit.range);
          editor.focus();
          return true;
        });
        await t.sleep(300);
        await s.click(lineWith("function summarize"), { button: 3, dx: 160 });
        if (!(await menuUp())) throw new Error("no menu");
        await snap("05-editor-menusu", { mouse: true });
      });

      await scene("06-sekme-menusu", async () => {
        await t.page(() => { app.updateConfig("gitBlame", true); editor.setPosition({ lineNumber: 692, column: 1 }); editor.focus(); return true; });
        await t.sleep(2500);
        await s.click(tab("src/ship.js"), { button: 3 });
        if (!(await menuUp())) throw new Error("no menu");
        await snap("06-sekme-menusu", { mouse: true });
      });
      await t.page(() => { app.updateConfig("gitBlame", false); return true; });

      await scene("07-komut-paleti", async () => {
        await home0();
        await s.key("ctrl+shift+p");
        if (!(await shown(el("command-palette-input")))) throw new Error("no palette");
        await t.sleep(700);
        await snap("07-komut-paleti");
      });

      await scene("08-hizli-ac", async () => {
        await home0();
        await s.key("ctrl+p");
        if (!(await shown(el("quick-open-modal")))) throw new Error("no quick open");
        await t.sleep(300);
        await s.type("ship", 60);
        await t.sleep(1000);
        await snap("08-hizli-ac");
      });

      await scene("09-bul-degistir", async () => {
        await home0();
        await s.key("ctrl+f");
        await t.sleep(400);
        await s.type("S.watch", 60);
        await t.sleep(300);
        await s.key("ctrl+h");
        await t.sleep(400);
        await s.type("S.view", 60);
        await t.sleep(900);
        await snap("09-bul-degistir");
      });

      await scene("10-proje-aramasi", async () => {
        await home0();
        await t.page(() => { if (document.getElementById("global-search-bar")?.style.display !== "block") ui.toggleGlobalSearch(); return true; });
        if (!(await shown(el("gs-input")))) throw new Error("no search bar");
        await t.sleep(300);
        await s.click(el("gs-input"));
        await s.type("togglePanel", 50);
        await s.key("Return");
        await t.sleep(2500);
        await snap("10-proje-aramasi");
      });
      await t.page(() => { const bar = document.getElementById("global-search-bar"); if (bar && bar.style.display === "block") ui.toggleGlobalSearch(); return true; });

      await scene("11-markdown-onizleme", async () => {
        await open("README.md", 1);
        await outline(true);
        await t.sleep(400);
        await s.click(el("btn-preview"));
        await t.sleep(3000);
        await snap("11-markdown-onizleme");
        await s.click(el("btn-preview"));
        await t.sleep(600);
      });
      await outline(false);

      await scene("12-yan-yana", async () => {
        await layout({ left: "explorer" });
        await home0();
        await s.click(el("btn-split"));
        await t.sleep(900);
        await open("src-tauri/src/github.rs", 15, 9);
        await t.sleep(1200);
        await snap("12-yan-yana");
      });
      await t.page(async ({ dir }) => {
        await __t.closeAll();
        for (const rel of ["src/main.js", "src/style.css", "src/index.html", "src/ship.js"]) await app.openFile(dir + "/" + rel);
        return true;
      }, { dir });
      await home0();
      await tidyTree("src/ship.js");

      makeChanges(dir, git);
      await t.sleep(2000);
      await home0();

      const idle = () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return !!c && !c.classList.contains("is-running"); };
      const lastCard = '[...document.querySelectorAll("#term-section .term-card")].filter((c) => c.offsetParent).pop()';
      const runCmd = async (line, ms = 15000) => {
        await s.click(el("term-input"), { dx: -300 });
        await s.type(line, 40);
        await s.key("Return");
        await t.sleep(300);
        await until(t, idle, null, ms);
        await t.sleep(400);
      };

      await scene("13-terminal", async () => {
        await layout({ left: "explorer", bottom: "terminal", termH: "60%" });
        await t.sleep(1500);
        await t.page(async () => { ui.clearOutput?.(); await __t.sleep(200); return true; });
        await runCmd("git status --short");
        await runCmd("git log --oneline -6");
        await runCmd("node scripts/set-version.mjs");
        await t.sleep(600);
        await snap("13-terminal");
      });

      await scene("14-terminal-menusu", async () => {
        await s.click(lastCard, { button: 3, dy: -10 });
        if (!(await menuUp())) throw new Error("no menu");
        await snap("14-terminal-menusu", { mouse: true });
      });

      await scene("15-sorunlar", async () => {
        await open("src/ship.js", 62, 52);
        await t.page(() => {
          const m = editor.getModel();
          const hit = m.findMatches("function trim(text, max = 4000) {", false, false, true, null, false)[0];
          if (hit) editor.executeEdits("shots", [{ range: hit.range, text: "function trim(text, max = 4000 {" }]);
          return true;
        });
        await t.sleep(3500);
        await layout({ left: "explorer", bottom: "problems", termH: "36%" });
        await t.sleep(1200);
        await snap("15-sorunlar");
      });
      await t.page(() => { editor.trigger("shots", "undo"); return true; });
      await t.sleep(600);

      await scene("16-hata-ayiklama", async () => {
        await layout({ left: "explorer", bottom: null });
        await open("scripts/set-version.mjs", 23, 1);
        await t.sleep(600);
        const r = await t.page(async () => {
          const D = app.debug;
          D.removeAll();
          for (const w of D.watches?.() || []) D.removeWatch(w.expression);
          editor.setPosition({ lineNumber: 23, column: 1 });
          D.toggleBreakpoint();
          await D.addWatch?.("Object.keys(files)");
          editor.focus();
          __t.key({ key: "F5" });
          const ok = !!(await __t.until(() => D.state().status === "stopped" && D.state().frames.length, 40000));
          D.show?.();
          await __t.sleep(800);
          return { ok, status: D.state().status };
        });
        log("debug", JSON.stringify(r));
        if (!r.ok) throw new Error("the debugger did not stop");
        await layout({ left: "explorer", bottom: "debug", termH: "44%" });
        await t.sleep(1500);
        await snap("16-hata-ayiklama");
      });
      await t.page(async () => { try { app.debug.removeAll(); app.debug.stop(); await __t.until(() => app.debug.state().status === "idle", 15000); } catch (_) {} return true; });
      await layout({ left: "explorer", bottom: null });
      await home0();

      await scene("17-git", async () => {
        await layout({ left: "git" });
        await t.page(async () => { await app.scm?.refresh?.(); return true; });
        await until(t, () => document.querySelectorAll("#panel-git .scm-row").length >= 3, null, 8000);
        await t.sleep(1200);
        await snap("17-git");
      });

      await scene("18-git-fark", async () => {
        await s.click(q('#panel-git .scm-row[data-rel="src/ship.js"]'), { dx: -40 });
        if (!(await until(t, () => !!document.querySelector(".monaco-diff-editor"), null, 6000))) throw new Error("no diff");
        await t.sleep(2000);
        await snap("18-git-fark");
      });
      await t.page(() => { ui.closeDiff?.(); return true; });

      await scene("19-git-dallar", async () => {
        await layout({ left: "git" });
        await home0();
        await s.click(q("#panel-git .scm-branch"));
        await t.sleep(900);
        await snap("19-git-dallar", { mouse: true });
      });

      await scene("20-dosya-gecmisi", async () => {
        await open("src/main.js", 1);
        await s.key("ctrl+shift+p");
        await t.sleep(300);
        await s.type("history of this file", 35);
        await t.sleep(400);
        await s.key("Return");
        await until(t, () => (document.getElementById("command-palette-input")?.placeholder || "").startsWith("History of") && document.querySelectorAll("#command-palette-list .quick-item").length > 1, null, 6000);
        await t.sleep(900);
        await snap("20-dosya-gecmisi");
      });
      await home0();

      await scene("21-ship", async () => {
        if (!t.github) throw new Error("no fake GitHub");
        await layout({ left: "git", leftW: "400px" });
        await t.page(async () => { app.ship?.stopWatching?.(); localStorage.setItem("cooper.ship.auto", "1"); await app.scm?.refresh?.(); return true; });
        await t.sleep(800);
        await s.click(q("#panel-git .scm-ship"));
        const done = await until(t, () => !!document.querySelector("#ship-sheet .ship-pr"), null, 300000);
        log("ship", done ? "pull request open" : "no pull request", (await t.page(() => document.querySelector("#ship-sheet")?.innerText.slice(0, 600) || "")).replace(/\s+/g, " "));
        if (!done) throw new Error("Ship did not reach the pull request");
        await t.sleep(1500);
        await t.page(() => { document.querySelector("#ship-sheet")?.scrollTo?.(0, 0); return true; });
        await snap("21-ship");
      });

      await scene("22-ship-izleme", async () => {
        if (!t.github) throw new Error("no fake GitHub");
        const pr = t.github.pull(REPO, 1);
        if (!pr) throw new Error("no pull request");
        const job = (id, name, status, conclusion) => ({ id, name, status, conclusion, html_url: "https://github.com/" + REPO + "/runs/" + id, details_url: "https://github.com/" + REPO + "/actions/runs/88/job/" + id, app: { slug: "github-actions" } });
        t.github.setChecks(pr.head.sha, [
          job(701, "Linux build", "completed", "success"),
          job(702, "Windows build", "completed", "failure"),
          job(703, "macOS build", "in_progress", null),
        ]);
        t.github.setLog(702, [
          "2026-12-05T10:00:00.0000000Z Run npm run tauri build -- --bundles nsis,msi",
          "2026-12-05T10:03:12.0000000Z    Compiling cooper-studio v" + VERSION,
          "2026-12-05T10:03:40.0000000Z error[E0308]: mismatched types",
          "2026-12-05T10:03:40.0000000Z   --> src\\\\window.rs:88:31",
          "2026-12-05T10:03:40.0000000Z    |",
          "2026-12-05T10:03:40.0000000Z 88 |     let hwnd = webview.hwnd().unwrap_or(0);",
          "2026-12-05T10:03:40.0000000Z    |                               ^ expected `HWND`, found integer",
          "2026-12-05T10:03:41.0000000Z ##[error]Process completed with exit code 101.",
        ].join("\n") + "\n");
        const box = t.github.talk(REPO, 1);
        box.review_comments.push({ id: 401, path: "src/inbox.js", line: 65, body: "Is 45 seconds still enough when the Downloads folder is on a slow network drive?", user: { login: "reviewer" }, diff_hunk: "@@ -65 +65 @@\n-  const SAFETY_MS = 60000;\n+  const SAFETY_MS = 45000;" });
        t.github.addThread(REPO, 1, { id: "T401", comment: 401 });
        await s.click(q("#ship-sheet .ship-refresh"));
        await until(t, () => /failed/.test(document.querySelector("#ship-sheet .ship-watch")?.innerText || ""), null, 15000);
        await t.sleep(800);
        const why = await shown(watchBtn("Why did it fail?"), 4000);
        if (why) {
          await s.click(watchBtn("Why did it fail?"));
          await until(t, () => (document.querySelector("#ship-sheet .ship-explain")?.innerText || "").length > 40 && !/Reading|Thinking|…$/.test(document.querySelector("#ship-sheet .ship-explain")?.innerText || ""), null, 120000);
          await t.sleep(2500);
        }
        await snap("22-ship-izleme");
      });
      await t.page(() => { app.ship?.close?.(); return true; });
      await layout({ left: "explorer" });
      await home0();
      await tidyTree("src/ship.js");

      await scene("23-testler", async () => {
        await layout({ left: "tests", leftW: "400px" });
        await t.sleep(4000);
        await snap("23-testler");
      });

      await scene("24-ayarlar", async () => {
        await layout({ right: "settings" });
        await t.sleep(1200);
        await snap("24-ayarlar");
      });

      const group = (name) => q('#panel-settings .setting-group[data-group="' + name + '"] .setting-group-head');
      const isOpen = (name) => t.page((name) => !document.querySelector('#panel-settings .setting-group[data-group="' + name + '"]')?.classList.contains("collapsed"), name);
      const only = async (name) => {
        for (const g of ["appearance", "indentation", "editor", "formatting", "files-save", "files", "sync", "ai", "terminal"]) {
          if ((await isOpen(g)) !== (g === name)) {
            await t.page(new Function("const n = " + group(g) + "; n?.scrollIntoView({ block: 'center' }); return true;"));
            await t.sleep(200);
            await s.click(group(g));
            await t.sleep(450);
          }
        }
        await t.page(new Function("const n = " + group(name) + "; n?.scrollIntoView({ block: 'start' }); return true;"));
        await t.sleep(700);
      };

      await scene("24a-ayarlar-editor", async () => {
        await layout({ right: "settings" });
        await t.sleep(800);
        await only("editor");
        await snap("24a-ayarlar-editor");
      });

      await scene("24b-ayarlar-bicimlendirme", async () => {
        await layout({ right: "settings" });
        await t.sleep(800);
        await only("formatting");
        await snap("24b-ayarlar-bicimlendirme");
      });
      if (!ONLY.length || ONLY.some((o) => o.startsWith("24"))) {
        await layout({ right: "settings" });
        await only("appearance");
        await t.page(() => { document.getElementById("panel-settings")?.scrollTo?.(0, 0); return true; });
      }

      await scene("25-yazi-tipleri", async () => {
        await layout({ right: "settings" });
        const btn = 'document.getElementById("cfg-fontfamily").closest(".xselect").querySelector(".xselect-btn")';
        await t.page(new Function("const n = " + btn + "; n?.scrollIntoView({ block: 'start' }); return true;"));
        await t.sleep(400);
        await s.click(btn);
        await until(t, () => !!document.querySelector(".xselect-menu"), null, 3000);
        await t.sleep(900);
        await snap("25-yazi-tipleri");
      });

      await scene("26-tema", async () => {
        await layout({ right: "settings" });
        await t.page(() => { document.querySelector('.theme-card[data-theme="tokyo-night"]')?.scrollIntoView({ block: "center" }); return true; });
        await t.sleep(300);
        await s.click(q('.theme-card[data-theme="tokyo-night"]'));
        await t.sleep(1200);
        await snap("26-tema");
      });
      await t.page(() => { document.querySelector('.theme-card[data-theme="sheolware-purple"]')?.scrollIntoView({ block: "center" }); document.querySelector('.theme-card[data-theme="sheolware-purple"]')?.click(); return true; });
      await t.sleep(800);

      await scene("27-eklentiler", async () => {
        await layout({ right: "addons" });
        await t.sleep(1500);
        await t.page(() => { document.querySelector(".ext-vsx-input")?.scrollIntoView({ block: "start" }); return true; });
        await t.sleep(400);
        await s.click(q(".ext-vsx-input"));
        await s.type("python", 60);
        await s.key("Return");
        await until(t, () => (document.querySelector(".ext-vsx-results")?.children.length || 0) > 2, null, 30000);
        await t.sleep(2500);
        await t.page(() => { const i = document.querySelector(".ext-vsx-input"); let n = i?.parentElement; while (n && n !== document.body) { if (n.scrollHeight > n.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(n).overflowY)) { n.scrollTop = Math.max(0, n.scrollTop + i.getBoundingClientRect().top - n.getBoundingClientRect().top - 12); break; } n = n.parentElement; } return true; });
        await t.sleep(600);
        await snap("27-eklentiler");
      });

      await layout({ left: "explorer", right: "ai" });
      await home0();
      await t.sleep(800);

      await scene("28-yapay-zeka-saglayicilar", async () => {
        await layout({ left: "explorer", right: "ai" });
        await s.click(q("#panel-ai .ai-plug"));
        await until(t, () => !!document.querySelector("#panel-ai .ai-sheet .ai-card"), null, 6000);
        await t.sleep(1400);
        await snap("28-yapay-zeka-saglayicilar");
      });
      await sheetOff();

      await scene("29-yapay-zeka-modlari", async () => {
        await s.click(q("#panel-ai .ai-mode"));
        await until(t, () => [...document.querySelectorAll(".ai-pop .ai-pop-item")].some((n) => n.offsetParent), null, 3000);
        await t.sleep(700);
        await snap("29-yapay-zeka-modlari");
      });

      await scene("30-yapay-zeka-modeller", async () => {
        await s.click(q("#panel-ai .ai-model"));
        await until(t, () => { const p = document.querySelector(".ai-pop"); return !!p && !/Loading models/.test(p.innerText); }, null, 20000);
        await t.sleep(900);
        await snap("30-yapay-zeka-modeller");
      });

      const settle = async (ms = 240000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          const st = await t.page(() => ({ busy: app.aiChat.state().busy, ask: [...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].some((b) => b.offsetParent) }));
          if (st.ask) return "ask";
          if (!st.busy) return "done";
          await t.sleep(400);
        }
        return "timeout";
      };
      const ask = async (text) => {
        await sheetOff();
        await s.click(q("#panel-ai .ai-textarea"));
        await t.page((v) => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); i.focus(); i.setSelectionRange(v.length, v.length); return true; }, text);
        await t.sleep(400);
        await s.key("Return");
        if (!(await until(t, () => app.aiChat.state().busy, null, 15000))) return "not sent";
        for (let i = 0; i < 6; i++) {
          const st = await settle();
          log("ai step", st);
          if (st !== "ask") return st;
          await t.sleep(600);
          await s.click('[...document.querySelectorAll("#panel-ai .ai-approve .modal-btn.primary")].filter((b) => b.offsetParent).pop()');
        }
        return "many";
      };

      await scene("31-yapay-zeka", async () => {
        await layout({ left: "explorer", right: "ai" });
        await home0();
        await t.page(() => { app.aiChat?.newChat?.(true); return true; });
        await t.sleep(500);
        const st = await ask("What does the Ship button in src/ship.js do? Answer in four short bullet points.");
        if (st !== "done") throw new Error("ai: " + st);
        await t.sleep(1500);
        await snap("31-yapay-zeka");
      });

      await scene("32-yapay-zeka-satir-ici", async () => {
        await layout({ left: "explorer", right: "ai" });
        await open("scripts/updater-json.mjs", 18, 10);
        await t.sleep(600);
        await t.page(() => { editor.focus(); editor.setSelection({ startLineNumber: 18, startColumn: 1, endLineNumber: 31, endColumn: 3 }); return true; });
        await t.sleep(400);
        await s.key("ctrl+i");
        await until(t, () => document.activeElement?.classList.contains("ai-inline-input"), null, 4000);
        await t.sleep(300);
        await s.type("Add a short JSDoc comment above each helper", 30);
        await s.key("Return");
        const ready = await until(t, () => !!document.querySelector(".ai-inline-btn.is-accept")?.offsetParent, null, 150000);
        if (!ready) throw new Error("no inline answer");
        await t.sleep(1500);
        await snap("32-yapay-zeka-satir-ici");
      });
      await t.page(() => { const b = document.querySelector(".ai-inline-btn.is-reject, .ai-inline-btn.is-discard"); if (b) b.click(); return true; });
      await t.sleep(600);

      await scene("00-cooper-studio", async () => {
        await layout({ left: "explorer", right: "ai", bottom: "terminal", termH: "34%" });
        for (let i = 0; i < 6; i++) {
          const more = await t.page(() => { const x = [...document.querySelectorAll(".term-tab .term-tab-close")].pop(); if (x) x.click(); return !!x; });
          if (!more) break;
          await t.sleep(500);
        }
        await t.page(async () => { ui.clearOutput?.(); await __t.sleep(200); return true; });
        await runCmd("git log --oneline -3");
        await runCmd("node scripts/set-version.mjs --check " + VERSION);
        await home0();
        await tidyTree("src/ship.js");
        await t.sleep(1500);
        await snap("00-cooper-studio");
      });

      const warn = await t.page(({ p }) => monaco.editor.getModelMarkers({}).filter((m) => m.resource.path.endsWith("/style.css")).map((m) => m.startLineNumber + ": " + m.message), { p: P("src/style.css") }).catch(() => []);
      log("style.css markers", JSON.stringify(warn));
      fs.writeFileSync(path.join(OUT, "liste.json"), JSON.stringify(made, null, 2) + "\n");
      log("DONE", made.length, "pictures");
    },
  },
];
