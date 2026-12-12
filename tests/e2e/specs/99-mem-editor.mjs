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
    name: "memory: editor with many open tabs, a split, a diff, a big file and closing them again",
    timeout: 900,
    async run(t) {
      const m = realMouse(t);
      if (!m) t.skip("needs --headless");
      const root = m.pid;
      const files = {};
      const kinds = ["py", "css", "md", "json", "rs", "go", "html", "yaml", "txt", "sh"];
      for (let i = 0; i < 30; i++) { const k = kinds[i % kinds.length]; files["f" + i + "." + k] = ("line " + i + " of some text for " + k + "\n").repeat(400); }
      const dir = t.dir("mem-editor", files);
      fs.writeFileSync(path.join(dir, "big.log"), ("2026-12-12 12:00:00 INFO something happened with id 1234567890 and more text\n").repeat(200000));
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); return true; }, dir);
      await t.sleep(5000);
      const rows = [await measure(t, root, "start")];
      await t.page(async (dir) => { for (let i = 0; i < 30; i++) { const k = ["py", "css", "md", "json", "rs", "go", "html", "yaml", "txt", "sh"][i % 10]; await app.openFile(dir + "/f" + i + "." + k); await __t.sleep(150); } return true; }, dir, 120000);
      await t.sleep(4000);
      rows.push(await measure(t, root, "30 tabs"));
      await t.page(async () => { document.getElementById("btn-split").click(); await __t.sleep(1500); return true; }, null, 30000);
      rows.push(await measure(t, root, "split"));
      await t.page(async (dir) => { await app.openFile(dir + "/big.log"); await __t.sleep(3000); return true; }, dir, 60000);
      rows.push(await measure(t, root, "big 16MB"));
      await t.page(async () => { await __t.closeAll(); return true; }, null, 60000);
      await t.sleep(5000);
      rows.push(await measure(t, root, "closed"));
      await t.sleep(30000);
      rows.push(await measure(t, root, "closed +30s"));
      console.log("MEM table\n" + rows.map((r) => [r.label.padEnd(14), "heap " + r.heapMB, "dom " + r.dom, "app " + r.app, "web " + r.web, "net " + r.net, "child " + (r.child || 0), "total " + r.total].join("  ")).join("\n"));
    },
  },
];
