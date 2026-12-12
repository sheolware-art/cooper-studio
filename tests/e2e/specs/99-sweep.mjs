import { reply } from "../fakeai.mjs";

const FILES = {
  "src/app.js": "export function add(a, b) {\n  return a + b;\n}\n\nexport class Farm {\n  count() { return 3; }\n}\n",
  "src/util.ts": "export const twice = (n: number): number => n * 2;\n",
  "src/style.css": "body { color: #ff0000; margin: 0; }\n",
  "src/page.html": "<!doctype html>\n<html><body><h1>Hi</h1></body></html>\n",
  "data.json": "{ \"name\": \"sweep\", \"items\": [1, 2, 3] }\n",
  "main.py": "def hello(name):\n    return 'hi ' + name\n\nprint(hello('farm'))\n",
  "README.md": "# Sweep\n\nA project for the sweep test.\n\n- one\n- two\n",
  "notes.txt": "plain notes\n",
};


function collector() {
  if (window.__sw) { window.__sw.errs = []; window.__sw.toasts = []; return true; }
  const sw = { errs: [], toasts: [] };
  window.__sw = sw;
  window.addEventListener("error", (e) => sw.errs.push("error: " + (e.message || e.error) + " @ " + (e.filename || "").split("/").pop() + ":" + e.lineno));
  window.addEventListener("unhandledrejection", (e) => sw.errs.push("rejection: " + String(e.reason?.stack || e.reason?.message || e.reason).split("\n").slice(0, 3).join(" | ")));
  const ce = console.error.bind(console);
  console.error = (...a) => { sw.errs.push("console: " + a.map((x) => String(x?.stack || x?.message || x)).join(" ").slice(0, 400)); ce(...a); };
  const toast = window.ui.toast;
  window.ui.toast = (msg, tip, ms) => { if (tip === "err") sw.toasts.push(String(msg).slice(0, 200)); return toast(msg, tip, ms); };
  return true;
}

async function settle(dir, file) {
  const esc = () => (document.activeElement || document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  const shown = () => [...document.querySelectorAll(".modal-overlay, [id$=-modal]")].filter((m) => getComputedStyle(m).display !== "none" && m.getBoundingClientRect().width > 0);
  for (let i = 0; i < 4; i++) {
    __t.dismissDialogs();
    window.ui.closeMenu?.();
    for (const m of shown()) {
      const f = m.querySelector("input, textarea, button, [tabindex]");
      if (f) f.focus();
      (m.contains(document.activeElement) ? document.activeElement : m).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
    }
    await __t.sleep(80);
    if (i >= 2) for (const m of shown()) m.querySelector(".modal-close, [data-close], .modal-btn:not(.primary)")?.click();
    if (!shown().length) break;
  }
  window.__swStuck = shown().map((m) => m.id || String(m.className));
  if (app.explorer.root() !== dir) await __t.openFolder(dir);
  if (app.explorer.isSplit?.()) app.explorer.joinGroups();
  if (window.app.zen?.active?.()) window.app.zen.toggle?.();
  if (app.explorer.active() !== file) await app.openFile(file);
  return true;
}

export default [
  {
    name: "every command in the command palette runs without an error",
    timeout: 900,
    async run(t) {
      const dir = t.dir("sweep-cmds", FILES);
      t.sh("git", ["init", "-q"], dir);
      t.sh("git", ["-c", "user.email=a@b", "-c", "user.name=t", "add", "."], dir);
      t.sh("git", ["-c", "user.email=a@b", "-c", "user.name=t", "commit", "-qm", "first"], dir);
      await t.page(collector);
      await t.page(() => { window.__swStore = JSON.stringify(Object.entries(localStorage)); return true; });
      await t.page(async (dir) => { await __t.openFolder(dir); await app.openFile(dir + "/src/app.js"); await __t.sleep(800); return true; }, dir);
      const ids = await t.page(() => app.commands.list().map((c) => c.id));
      const skip = (id) => [/^file\.openFolder$/, /^file\.saveAs$/, /^file\.closeFolder$/, /^file\.openRecent$/, /^file\.compareFolders$/, /^window\./, /^remote\./, /^git\.(clone|publish|signIn|createPullRequest|ship|shipStatus)$/, /^github\./, /^term\.claudeCode$/, /^ai\.(voice|key|offline)$/, /^app\.checkUpdate$/, /^help\.reportBug$/, /^sync\./, /^profiles\.(new|newEmpty)$/, /^extensions\.allOff$/, /^cooper\.undoAssistant$/, /^debug\.(start|launchConfig)$/, /^test\.(runAll|runFailed|debugHere|watch)$/, /^run\.file$/, /^task\.(run|build)$/, /^file\.clean$/, /debugEditorGpuRenderer|openLink|inspectTokens/].some((r) => r.test(id));
      const bad = [];
      const toasts = [];
      let ran = 0;
      for (const id of ids) {
        if (skip(id)) continue;
        const file = dir + "/src/app.js";
        const r = await t.page(async ({ id, dir, file }) => {
          __sw.errs = [];
          __sw.toasts = [];
          const before = editor.getModel()?.getValue();
          let thrown = "";
          try {
            await Promise.race([app.commands.run(id), new Promise((res) => setTimeout(res, 6000))]);
          } catch (e) { thrown = String(e?.message || e); }
          await __t.sleep(250);
          const errs = __sw.errs.slice();
          const toasts = __sw.toasts.slice();
          const m = editor.getModel();
          if (m && before != null && m.getValue() !== before && app.explorer.active() === file) { m.setValue(before); }
          return { thrown, errs, toasts };
        }, { id, dir, file }, 30000).catch((e) => ({ thrown: "page: " + e.message, errs: [], toasts: [] }));
        ran++;
        if (r.thrown || r.errs.length) bad.push([id, r.thrown, ...r.errs]);
        if (r.toasts.length) toasts.push([id, ...r.toasts]);
        await t.page("(async () => { for (const p of app.explorer.openPaths()) if (app.explorer.isDirty(p)) await app.explorer.close(p, { force: true }); return (" + settle.toString() + ")(" + JSON.stringify(dir) + ", " + JSON.stringify(dir + "/src/app.js") + "); })()", null, 30000).catch((e) => bad.push(["settle after " + id, e.message]));
        const stuck = await t.page(() => window.__swStuck || []);
        if (stuck.length) bad.push([id, "left open: " + stuck.join(", ")]);
      }
      await t.page(async (file) => {
        localStorage.clear();
        for (const [k, v] of JSON.parse(window.__swStore)) localStorage.setItem(k, v);
        app.explorer.joinGroups();
        await app.openFile(file);
        app.explorer.split();
        app.explorer.joinGroups();
        return true;
      }, dir + "/src/app.js", 30000);
      console.log("    SWEEP commands ran " + ran + " of " + ids.length);
      if (toasts.length) console.log("    SWEEP error toasts " + JSON.stringify(toasts));
      t.eq(bad, [], "commands that threw or logged an error");
    },
  },
  {
    name: "every setting in the settings panel changes and comes back without an error",
    timeout: 600,
    async run(t) {
      const dir = t.dir("sweep-settings", FILES);
      await t.page(collector);
      await t.page(() => { window.__swStore = JSON.stringify(Object.entries(localStorage)); return true; });
      await t.page(async (dir) => { await __t.openFolder(dir); await app.openFile(dir + "/src/app.js"); ui.showRight?.("settings") ?? ui.togglePanel("settings"); await __t.sleep(400); return true; }, dir);
      const r = await t.page(async () => {
        const right = document.getElementById("right-panel");
        if (!right.classList.contains("open") || right.dataset.view !== "settings") ui.togglePanel("settings");
        await __t.sleep(300);
        for (const g of document.querySelectorAll("#right-panel .setting-group-head[aria-expanded='false']")) g.click();
        const skipIds = /cfg-(restore|profile|aikey|apikey|token)/i;
        const out = { bad: [], toasts: [], count: 0 };
        const controls = [...document.querySelectorAll("#right-panel .settings-container select, #right-panel .settings-container input[type=checkbox], #right-panel .settings-container input[type=number], #right-panel .settings-container input[type=range]")];
        for (const c of controls) {
          if (skipIds.test(c.id || "") || c.disabled) continue;
          __sw.errs = [];
          __sw.toasts = [];
          out.count++;
          const label = (c.id || c.closest(".setting-item")?.querySelector("label")?.textContent || c.name || "?").trim();
          try {
            if (c.tagName === "SELECT") {
              const orig = c.value;
              for (const o of [...c.options]) { if (o.disabled) continue; c.value = o.value; c.dispatchEvent(new Event("change", { bubbles: true })); await __t.sleep(60); }
              c.value = orig;
              c.dispatchEvent(new Event("change", { bubbles: true }));
            } else if (c.type === "checkbox") {
              c.click(); await __t.sleep(80); c.click();
            } else {
              const orig = c.value;
              const alt = String(Number(c.min || 1) + 1);
              c.value = alt;
              c.dispatchEvent(new Event("input", { bubbles: true }));
              c.dispatchEvent(new Event("change", { bubbles: true }));
              await __t.sleep(60);
              c.value = orig;
              c.dispatchEvent(new Event("input", { bubbles: true }));
              c.dispatchEvent(new Event("change", { bubbles: true }));
            }
          } catch (e) { __sw.errs.push("thrown: " + e.message); }
          await __t.sleep(120);
          __t.dismissDialogs();
          if (__sw.errs.length) out.bad.push([label, ...__sw.errs]);
          if (__sw.toasts.length) out.toasts.push([label, ...__sw.toasts]);
        }
        return out;
      }, null, 500000);
      console.log("    SWEEP settings checked " + r.count);
      if (r.toasts.length) console.log("    SWEEP error toasts " + JSON.stringify(r.toasts));
      t.ok(r.count > 60, "the settings panel has its controls: " + r.count);
      t.eq(r.bad, [], "settings that threw or logged an error");
    },
  },
  {
    name: "every panel, view and right-click menu opens without an error",
    timeout: 300,
    async run(t) {
      const dir = t.dir("sweep-views", FILES);
      t.sh("git", ["init", "-q"], dir);
      await t.page(collector);
      await t.page(() => { window.__swStore = JSON.stringify(Object.entries(localStorage)); return true; });
      await t.page(async (dir) => { await __t.openFolder(dir); await app.openFile(dir + "/src/app.js"); await __t.sleep(600); return true; }, dir);
      const r = await t.page(async (dir) => {
        const out = { bad: [], empty: [], toasts: [] };
        const step = async (name, fn) => {
          __sw.errs = [];
          __sw.toasts = [];
          try { await fn(); } catch (e) { __sw.errs.push("thrown: " + (e?.message || e)); }
          await __t.sleep(250);
          if (__sw.errs.length) out.bad.push([name, ...__sw.errs]);
          if (__sw.toasts.length) out.toasts.push([name, ...__sw.toasts]);
        };
        for (const v of ["explorer", "git", "tests"]) await step("left " + v, async () => { ui.showLeft(v); await __t.sleep(300); if (!document.getElementById("left-panel").classList.contains("open")) throw new Error("left panel did not open"); });
        for (const v of ["settings", "ai", "addons"]) await step("right " + v, async () => { const r = document.getElementById("right-panel"); if (!(r.classList.contains("open") && r.dataset.view === v)) ui.togglePanel(v); await __t.sleep(400); if (!r.classList.contains("open") || r.dataset.view !== v) throw new Error("right panel did not show " + v); });
        for (const v of ["terminal", "problems", "debug", "todo"]) await step("bottom " + v, async () => { ui.bottomView(v); await __t.sleep(400); if (document.getElementById("bottom-panel").classList.contains("collapsed")) throw new Error("bottom panel stayed closed"); });
        const menuAt = async (name, target) => {
          await step("menu " + name, async () => {
            if (!target) throw new Error("no target");
            const b = target.getBoundingClientRect();
            target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + Math.min(20, b.width / 2), clientY: b.top + Math.min(8, b.height / 2), button: 2 }));
            await __t.sleep(250);
            const menu = [...document.querySelectorAll(".context-menu")].find((m) => m.getBoundingClientRect().width > 0 && getComputedStyle(m).display !== "none");
            const items = menu ? [...menu.querySelectorAll(".menu-item")].filter((i) => i.getBoundingClientRect().width > 0).length : 0;
            if (!items) out.empty.push(name);
            (document.activeElement || document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
            window.ui.closeMenu?.();
            document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            await __t.sleep(100);
          });
        };
        ui.showLeft("explorer");
        await __t.sleep(300);
        await menuAt("file tree file", document.querySelector("#file-tree .file-item[data-path$='app.js']") || document.querySelector("#file-tree .file-item"));
        await menuAt("file tree folder", document.querySelector("#file-tree .file-item.folder, #file-tree .folder-item"));
        await menuAt("editor", document.querySelector(".editor-group.is-focused .view-lines"));
        await menuAt("editor tab", document.querySelector(".tab.active, .editor-tab.active, .tab"));
        ui.bottomView("terminal");
        await __t.sleep(500);
        await menuAt("terminal", document.querySelector("#bottom-panel .xterm-screen, #bottom-panel .term-pane, #bottom-panel .xterm"));
        await menuAt("terminal tab", document.querySelector("#bottom-panel .term-tab"));
        ui.showLeft("git");
        await __t.sleep(600);
        await menuAt("git change", document.querySelector("#panel-git .scm-file, #panel-git .scm-row, #panel-git [data-path]"));
        await step("quick open", async () => { ui.toggleQuickOpen(); await __t.sleep(400); (document.activeElement || document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true })); });
        await step("global search", async () => { ui.toggleGlobalSearch(); await __t.sleep(300); ui.toggleGlobalSearch(); });
        await step("command palette", async () => { window.app.palette?.open?.() ?? ui.togglePalette?.(); await __t.sleep(300); (document.activeElement || document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true })); });
        for (const f of ["src/util.ts", "src/style.css", "src/page.html", "data.json", "main.py", "README.md", "notes.txt"]) await step("open " + f, async () => { await app.openFile(dir + "/" + f); await __t.sleep(500); if (app.explorer.active() !== dir + "/" + f) throw new Error("did not open"); });
        const rp = document.getElementById("right-panel");
        if (rp?.classList.contains("open")) ui.togglePanel(rp.dataset.view || "settings");
        ui.showLeft("explorer");
        ui.bottomView("terminal");
        await __t.sleep(300);
        out.left = [...document.querySelectorAll(".modal-overlay, [id$=-modal]")].filter((m) => getComputedStyle(m).display !== "none" && m.getBoundingClientRect().width > 0).map((m) => m.id);
        return out;
      }, dir, 250000);
      t.eq(r.left, [], "Escape closes every box the sweep opened");
      if (r.toasts.length) console.log("    SWEEP error toasts " + JSON.stringify(r.toasts));
      t.eq(r.bad, [], "views and menus that threw or logged an error");
      t.eq(r.empty, [], "right-click menus that did not show any item");
    },
  },
  {
    name: "the AI assistant answers, and its panel's buttons work without an error",
    timeout: 180,
    async run(t) {
      const dir = t.dir("sweep-ai", FILES);
      await t.page(collector);
      await t.page(() => { window.__swStore = JSON.stringify(Object.entries(localStorage)); return true; });
      await t.page(async (dir) => { await __t.openFolder(dir); await app.openFile(dir + "/src/app.js"); return true; }, dir);
      await t.page(async (key) => {
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        return true;
      }, t.ai.key);
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("Hello from the sweep.")] });
      const r = await t.page(async () => {
        __sw.errs = [];
        __sw.toasts = [];
        await __t.sleep(300);
        await app.aiChat.send("say hello");
        const answered = !!(await __t.until(() => /Hello from the sweep/.test(document.querySelector("#panel-ai")?.textContent || ""), 20000));
        const buttons = [...document.querySelectorAll("#panel-ai .ai-head button, #panel-ai .ai-head .icon-btn")].filter((b) => b.offsetParent);
        const clicked = [];
        for (const b of buttons) {
          const name = (b.title || b.textContent || b.className).trim().slice(0, 40);
          if (/close|voice|mic|key/i.test(name)) continue;
          b.click();
          await __t.sleep(300);
          __t.dismissDialogs();
          (document.activeElement || document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
          await __t.sleep(100);
          clicked.push(name);
        }
        return { answered, clicked, errs: __sw.errs.slice(), toasts: __sw.toasts.slice() };
      }, null, 120000);
      await t.page(async () => {
        const rp = document.getElementById("right-panel");
        if (rp?.classList.contains("open")) ui.togglePanel(rp.dataset.view || "ai");
        ui.showLeft("explorer");
        await __t.sleep(200);
        return true;
      });
      console.log("    SWEEP ai buttons " + JSON.stringify(r.clicked));
      if (r.toasts.length) console.log("    SWEEP error toasts " + JSON.stringify(r.toasts));
      t.eq(r.answered, true, "the assistant answered");
      t.eq(r.errs, [], "errors in the AI panel");
    },
  },
];
