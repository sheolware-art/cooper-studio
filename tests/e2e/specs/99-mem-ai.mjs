import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { realMouse } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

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

export default [{
  name: "memory: a long AI chat with code answers, then a new chat",
  timeout: 900,
  async run(t) {
    const m = realMouse(t);
    if (!m) t.skip("needs --headless");
    const root = m.pid;
    const dir = t.dir("mem-ai", { "a.js": "const a = 1;\n" });
    await t.page(async ({ dir, key }) => {
      await __t.openFolder(dir); await __t.closeAll();
      if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
      app.updateConfig("aiProvider", "claude"); app.updateConfig("aiModel", "claude-opus-5-5"); app.updateConfig("aiMode", "ask");
      app.aiChat.newChat(true);
      ui.togglePanel("ai");
      return true;
    }, { dir, key: t.ai.key });
    t.ai.reset();
    await t.sleep(3000);
    const rows = [await measure(t, root, "start")];
    const code = "```js\n" + Array.from({ length: 60 }, (_, i) => "const value" + i + " = compute(" + i + ", 'text');").join("\n") + "\n```\n";
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) t.ai.state.claude.push({ blocks: [reply.text("Answer " + i + " with **bold** text and a list:\n\n- one\n- two\n\n" + code)] });
      await t.page(async () => { for (let i = 0; i < 20; i++) await app.aiChat.send("question number " + i); return true; }, null, 300000);
      await t.sleep(2000);
      rows.push(await measure(t, root, "+" + (round + 1) * 20 + " msgs"));
    }
    const fold = await t.page(async () => {
      const log = document.querySelector("#panel-ai .ai-log");
      const more = log.querySelector(":scope > .ai-earlier");
      const out = { button: more?.textContent || "", first: log.firstElementChild === more, folded: log.querySelectorAll(":scope > .ai-folded").length, shown: [...log.children].filter((n) => !n.classList.contains("ai-folded") && !n.classList.contains("ai-earlier")).length, lastVisible: !log.lastElementChild.classList.contains("ai-folded") };
      more?.click();
      await __t.sleep(300);
      out.afterFolded = log.querySelectorAll(":scope > .ai-folded").length;
      out.afterButton = !!log.querySelector(":scope > .ai-earlier");
      out.firstUser = log.querySelector(".ai-user .ai-bubble")?.textContent;
      return out;
    });
    t.ok(/^Show \d+ earlier items$/.test(fold.button) && fold.first && fold.folded > 0 && fold.shown === 80 && fold.lastVisible, "old chat items fold behind a button: " + JSON.stringify(fold));
    t.ok(fold.afterFolded === 0 && !fold.afterButton && fold.firstUser === "question number 0", "the button shows every earlier item: " + JSON.stringify(fold));
    await t.page(async () => { app.aiChat.newChat(true); return true; });
    await t.sleep(5000);
    rows.push(await measure(t, root, "new chat"));
    await t.sleep(30000);
    rows.push(await measure(t, root, "new chat +30s"));
    console.log("MEM table\n" + rows.map((r) => [r.label.padEnd(14), "heap " + r.heapMB, "dom " + r.dom, "app " + r.app, "web " + r.web, "total " + r.total].join("  ")).join("\n"));
  },
}];
