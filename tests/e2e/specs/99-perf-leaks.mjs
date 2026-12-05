import fs from "node:fs";
import path from "node:path";
import { realMouse } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";
import { makeProject } from "../promo/project.mjs";

const TICK = 100;

function family(root) {
  const kids = new Map();
  for (const d of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = fs.readFileSync("/proc/" + d + "/stat", "utf8");
      const name = st.slice(st.indexOf("(") + 1, st.lastIndexOf(")"));
      const ppid = Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push({ pid: Number(d), name });
    } catch (_) {}
  }
  const out = [];
  const walk = (pid, name) => { out.push({ pid, name }); for (const k of kids.get(pid) || []) walk(k.pid, k.name); };
  walk(Number(root), "cooper-studio");
  return out;
}

function sample(root) {
  const rows = {};
  for (const p of family(root)) {
    try {
      const st = fs.readFileSync("/proc/" + p.pid + "/stat", "utf8").slice(fs.readFileSync("/proc/" + p.pid + "/stat", "utf8").lastIndexOf(")") + 2).split(" ");
      const rss = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync("/proc/" + p.pid + "/status", "utf8"))?.[1] || 0);
      const key = /WebKitWeb/.test(p.name) ? "web" : /WebKitNet/.test(p.name) ? "net" : p.name === "cooper-studio" ? "app" : "other";
      rows[key] ||= { rss: 0, cpu: 0, n: 0 };
      rows[key].rss += rss;
      rows[key].cpu += Number(st[11]) + Number(st[12]);
      rows[key].n++;
    } catch (_) {}
  }
  return rows;
}

const mb = (kb) => Math.round(kb / 1024);

async function heap(t) {
  await t.app.insp.call("Heap.gc").catch(() => null);
  await t.sleep(600);
  await t.app.insp.call("Heap.gc").catch(() => null);
  await t.sleep(400);
  const snap = await t.app.insp.call("Heap.snapshot").catch(() => null);
  if (!snap?.snapshotData) return null;
  try {
    const d = JSON.parse(snap.snapshotData);
    const nodes = d.nodes || [];
    const stride = Array.isArray(d.nodeFields) ? d.nodeFields.length : 4;
    const at = Array.isArray(d.nodeFields) ? Math.max(0, d.nodeFields.indexOf("size")) : 1;
    let total = 0;
    for (let i = at; i < nodes.length; i += stride) total += nodes[i];
    return Math.round(total / 1048576 * 10) / 10;
  } catch (_) { return null; }
}

async function measure(t, root, label, log) {
  const h = await heap(t);
  const page = await t.page(() => ({ models: monaco.editor.getModels().length, editors: monaco.editor.getEditors().length, dom: document.getElementsByTagName("*").length, xterms: document.querySelectorAll(".xterm").length }));
  const s = sample(root);
  const row = { label, heapMB: h, ...page, appMB: mb(s.app?.rss || 0), webMB: mb(s.web?.rss || 0), otherMB: mb((s.other?.rss || 0) + (s.net?.rss || 0)) };
  log.push(row);
  console.log("PERF", JSON.stringify(row));
  return row;
}

export default [
  {
    name: "speed and memory: idle work, and memory that piles up when files, terminals, settings, search, AI chats and folders are opened and closed again and again",
    timeout: 900,
    async run(t) {
      const m = realMouse(t);
      if (!m) t.skip("needs --headless");
      const root = m.pid;
      const base = path.dirname(t.dir("perf-base", {}));
      const dirA = makeProject(base, { rich: true });
      const dirB = t.dir("perf-other", { "README.md": "# other\n", "main.js": "console.log(1);\n" });
      const files = [];
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith(".") || e.name === "node_modules") continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|json|md|css|html)$/.test(e.name)) files.push(p); } };
      walk(dirA);
      const list = files.slice(0, 40);
      const log = [];

      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        return true;
      }, { dir: dirA, key: t.ai.key });
      await t.sleep(6000);

      await t.page(() => {
        window.__calls = {};
        const I = window.__TAURI_INTERNALS__;
        if (!I.__counted) {
          const orig = I.invoke.bind(I);
          I.invoke = (cmd, args, opts) => { window.__calls[cmd] = (window.__calls[cmd] || 0) + 1; return orig(cmd, args, opts); };
          I.__counted = true;
        }
        return true;
      });
      const c0 = sample(root);
      await t.sleep(30000);
      const c1 = sample(root);
      const calls = await t.page(() => window.__calls);
      const cpu = (k) => Math.round(((c1[k]?.cpu || 0) - (c0[k]?.cpu || 0)) / TICK / 30 * 1000) / 10;
      console.log("PERF idle 30s cpu% app=" + cpu("app") + " web=" + cpu("web") + " net=" + cpu("net") + " other=" + cpu("other"));
      console.log("PERF idle 30s calls " + JSON.stringify(Object.entries(calls).sort((a, b) => b[1] - a[1])));

      const start = await measure(t, root, "start", log);

      for (let round = 0; round < 3; round++) {
        await t.page(async (list) => { for (const p of list) await app.openFile(p); return true; }, list);
        await t.page(async () => { await __t.closeAll(); return true; });
      }
      await measure(t, root, "files x3 (" + list.length + " files)", log);

      for (let i = 0; i < 20; i++) {
        await t.page(() => { ui.togglePanel("settings"); return true; });
        await t.sleep(150);
        await t.page(() => { ui.togglePanel("settings"); return true; });
        await t.sleep(100);
      }
      await measure(t, root, "settings x20", log);

      for (let i = 0; i < 15; i++) {
        await t.page(() => { app.terminalKeys("new"); return true; });
        await t.sleep(700);
        await t.page(() => { app.terminalKeys("close"); return true; });
        await t.sleep(400);
      }
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
      await measure(t, root, "terminal x15", log);

      for (let i = 0; i < 15; i++) {
        await t.page(async () => {
          ui.toggleGlobalSearch();
          const input = document.getElementById("gs-input");
          input.value = "cart";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          await __t.sleep(500);
          ui.toggleGlobalSearch();
          return true;
        });
      }
      await measure(t, root, "search x15", log);

      t.ai.reset();
      for (let i = 0; i < 15; i++) t.ai.state.claude.push({ blocks: [reply.text("Here is code number " + i + ":\n\n```js\nexport const n" + i + " = " + i + ";\nexport function f" + i + "(x) {\n  return x * " + i + ";\n}\n```\n\nAnd a list:\n\n- one\n- two\n- three\n")] });
      for (let i = 0; i < 15; i++) {
        await t.page(async (i) => { await app.aiChat.send("question " + i); app.aiChat.newChat(true); return true; }, i);
      }
      await measure(t, root, "ai chats x15", log);

      for (let i = 0; i < 6; i++) {
        await t.page(async (d) => { await __t.openFolder(d); await __t.sleep(400); return true; }, i % 2 ? dirA : dirB);
      }
      await t.page(async (d) => { await __t.openFolder(d); await __t.closeAll(); return true; }, dirA);
      await t.sleep(1500);
      await measure(t, root, "folders x6", log);

      for (let i = 0; i < 20; i++) {
        await t.page(() => { ui.togglePanel("git"); return true; });
        await t.sleep(200);
        await t.page(() => { ui.togglePanel("explorer"); return true; });
        await t.sleep(100);
      }
      await measure(t, root, "git panel x20", log);

      await t.page(async (list) => { for (const p of list) await app.openFile(p); return true; }, list);
      await t.page(async () => { await __t.closeAll(); return true; });
      const end = await measure(t, root, "end", log);
      console.log("PERF table\n" + log.map((r) => [r.label.padEnd(28), "heap " + r.heapMB, "models " + r.models, "editors " + r.editors, "dom " + r.dom, "xterm " + r.xterms, "app " + r.appMB + "MB", "web " + r.webMB + "MB", "other " + r.otherMB + "MB"].join("  ")).join("\n"));
      t.ok(end.models <= start.models + 2, "editor models go back after files close: " + start.models + " -> " + end.models);
    },
  },
];
