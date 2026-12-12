import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { realMouse } from "../realmouse.mjs";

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

function pss(root) {
  const rows = {};
  for (const p of family(root)) {
    try {
      const s = fs.readFileSync("/proc/" + p.pid + "/smaps_rollup", "utf8");
      const kb = Number(/^Pss:\s+(\d+)/m.exec(s)?.[1] || 0);
      const key = /WebKitWeb/.test(p.name) ? "web" : /WebKitNet/.test(p.name) ? "net" : p.name === "cooper-studio" ? "app" : "child";
      rows[key] = (rows[key] || 0) + kb;
    } catch (_) {}
  }
  for (const k of Object.keys(rows)) rows[k] = Math.round(rows[k] / 1024);
  rows.total = Object.values(rows).reduce((a, b) => a + b, 0);
  return rows;
}

function detail(root) {
  const out = {};
  for (const p of family(root)) {
    const key = /WebKitWeb/.test(p.name) ? "web" : /WebKitNet/.test(p.name) ? "net" : p.name === "cooper-studio" ? "app" : null;
    if (!key) continue;
    let text = "";
    try { text = fs.readFileSync("/proc/" + p.pid + "/smaps", "utf8"); } catch (_) { continue; }
    const g = {};
    let name = "";
    for (const line of text.split("\n")) {
      const h = /^[0-9a-f]+-[0-9a-f]+ \S+ \S+ \S+ \S+\s*(.*)$/.exec(line);
      if (h) { name = h[1] || "[anon]"; name = name.replace(/^\/usr\/lib\//, "").replace(/\.so[.0-9]*$/, ".so").replace(/\(deleted\)/, "").trim(); if (/^\/memfd:/.test(name)) name = name.split(" ")[0]; continue; }
      const m = /^Pss:\s+(\d+)/.exec(line);
      if (m) g[name] = (g[name] || 0) + Number(m[1]);
    }
    out[key] = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([n, kb]) => n + "=" + Math.round(kb / 1024)).join(" ");
  }
  return out;
}

async function heap(t) {
  await t.app.insp.call("Heap.gc").catch(() => null);
  await t.sleep(800);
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

async function measure(t, root, label) {
  const h = await heap(t);
  await t.sleep(1500);
  const page = await t.page(() => ({ dom: document.getElementsByTagName("*").length, rows: document.querySelectorAll("#file-tree .file-item").length, hits: document.querySelectorAll("#global-search-bar .gs-line, #global-search-bar .gs-match").length, styles: document.querySelectorAll("style").length }));
  const row = { label, heapMB: h, ...page, ...pss(root) };
  console.log("MEM", JSON.stringify(row));
  return row;
}

export default [
  {
    name: "memory: left panel with a big project, many open folders, a search with many hits, a git view with many changes",
    timeout: 900,
    async run(t) {
      const m = realMouse(t);
      if (!m) t.skip("needs --headless");
      const root = m.pid;
      const dir = t.dir("mem-left", { "README.md": "x\n" });
      for (let d = 0; d < 40; d++) {
        const sub = path.join(dir, "src", "mod" + d);
        fs.mkdirSync(sub, { recursive: true });
        for (let i = 0; i < 100; i++) fs.writeFileSync(path.join(sub, "f" + i + ".js"), "export function needle" + i + "() {\n  return 'needle';\n}\n// needle needle\n");
      }
      const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
      git("init", "-q"); git("-c", "user.email=a@b", "-c", "user.name=a", "add", "-A"); git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "init");
      for (let d = 0; d < 10; d++) for (let i = 0; i < 60; i++) fs.appendFileSync(path.join(dir, "src", "mod" + d, "f" + i + ".js"), "export const changed = 1;\n");
      await t.page(async (dir) => {
        await __t.openFolder(dir); await __t.closeAll();
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open") || (left.dataset.view || "explorer") !== "explorer") ui.togglePanel("explorer");
        return true;
      }, dir);
      await t.sleep(6000);
      const rows = [await measure(t, root, "start")];
      await t.page(async (dir) => {
        await app.explorer.expand(dir + "/src");
        for (let d = 0; d < 40; d++) await app.explorer.expand(dir + "/src/mod" + d);
        await app.refreshExplorer();
        await __t.until(() => document.querySelectorAll("#file-tree .file-item").length > 3000, 30000);
        return true;
      }, dir, 60000);
      rows.push(await measure(t, root, "40 dirs open"));
      await t.page(async () => {
        const bar = document.getElementById("global-search-bar");
        if (bar.style.display !== "block") ui.toggleGlobalSearch();
        const input = document.getElementById("gs-input");
        input.value = "needle";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await __t.sleep(50);
        await __t.until(() => !/Searching|searching \d+/.test(bar.innerText) && /match|No match/.test(bar.innerText), 60000);
        window.__note = bar.innerText.match(/\d+ match[^\n]*/)?.[0];
        return true;
      }, null, 90000);
      console.log("MEM search " + await t.page(() => window.__note));
      rows.push(await measure(t, root, "search 16k"));
      await t.page(() => { ui.toggleGlobalSearch(); return true; });
      await t.page(async () => { ui.togglePanel("git"); await app.scm.refresh(); await __t.sleep(3000); return true; }, null, 60000);
      rows.push(await measure(t, root, "git 600 chg"));
      for (let d = 0; d < 40; d++) { const b = path.join(dir, "build", "out" + d); fs.mkdirSync(b, { recursive: true }); for (let i = 0; i < 500; i++) fs.writeFileSync(path.join(b, "o" + i + ".js"), "x"); }
      const took = await t.page(async () => { const a = performance.now(); await app.scm.refresh(); await __t.sleep(200); return Math.round(performance.now() - a); }, null, 120000);
      await t.sleep(3000);
      console.log("MEM git20k refresh ms " + took);
      rows.push(await measure(t, root, "git 20k chg"));
      await t.page(async (dir) => { ui.togglePanel("explorer"); app.explorer.collapseAll?.(); return true; }, dir);
      await t.sleep(30000);
      rows.push(await measure(t, root, "back +30s"));
      console.log("MEM table\n" + rows.map((r) => [r.label.padEnd(14), "heap " + r.heapMB, "dom " + r.dom, "rows " + r.rows, "app " + r.app, "web " + r.web, "net " + r.net, "child " + (r.child || 0), "total " + r.total].join("  ")).join("\n"));
    },
  },
];
