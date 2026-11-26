import fs from "node:fs";
import { spawnSync } from "node:child_process";

export function realMouse(t) {
  const group = t.app.child?.pid;
  if (!group) return null;
  const found = spawnSync("pgrep", ["-g", String(group), "-x", "cooper-studio"], { encoding: "utf8" }).stdout.split(/\s+/).filter(Boolean)[0];
  if (!found) return null;
  const env = Object.fromEntries(fs.readFileSync("/proc/" + found + "/environ", "utf8").split("\0").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  if (!env.DISPLAY || env.DISPLAY === process.env.DISPLAY || !env.XAUTHORITY || !/xvfb/i.test(env.XAUTHORITY)) return null;
  const x = (...args) => {
    const r = spawnSync("xdotool", args.map(String), { encoding: "utf8", env: { ...process.env, DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY }, timeout: 8000 });
    if (r.status !== 0) throw new Error("xdotool " + args.join(" ") + ": " + r.stderr);
    return r.stdout.trim();
  };
  return { x, display: env.DISPLAY, pid: found };
}

export function driver(t) {
  const m = realMouse(t);
  if (!m) t.skip("needs --headless: real mouse clicks only go to the virtual display");
  const win = m.x("search", "--name", "Cooper Studio").split("\n").filter(Boolean).pop();
  if (win) m.x("windowfocus", win);
  const at = async (expr, button, arg) => {
    const measure = new Function("arg", "const n = " + expr + "; if (!n) throw new Error('not found: ' + " + JSON.stringify(expr) + "); const r = n.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) n.scrollIntoView({ block: 'center' }); return __box(n);");
    let box = await t.page(measure, arg);
    for (let i = 0; i < 10; i++) {
      await t.sleep(60);
      const again = await t.page(measure, arg);
      const same = Math.abs(again.x - box.x) < 0.5 && Math.abs(again.y - box.y) < 0.5;
      box = again;
      if (same) break;
    }
    await t.page(() => { window.__seen = []; if (!window.__spy) { window.__spy = true; for (const k of ["mousedown", "mouseup", "click", "auxclick", "contextmenu"]) document.addEventListener(k, (e) => { (window.__seen ||= []).push(k + ":" + (e.target.id || String(e.target.className).slice(0, 30) || e.target.tagName) + "@" + e.clientX + "," + e.clientY + (e.ctrlKey ? "+ctrl" : "") + (e.shiftKey ? "+shift" : "") + (e.altKey ? "+alt" : "")); }, true); } return true; });
    m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr), "click", button);
    await t.sleep(250);
    const seen = await t.page(() => window.__seen.slice());
    if (process.env.COOPER_CLICKLOG) fs.appendFileSync(process.env.COOPER_CLICKLOG, t.name?.slice?.(0, 30) + " | " + expr.slice(0, 70) + " | " + JSON.stringify(box) + " | " + JSON.stringify(seen) + "\n");
    return box;
  };
  return {
    m,
    left: (expr, arg) => at(expr, 1, arg),
    right: (expr, arg) => at(expr, 3, arg),
    op: (name) => at('document.querySelector("#context-menu [data-op=' + name + ']")', 1),
    double: async (expr) => {
      const box = await t.page(new Function("const n = " + expr + "; return __box(n);"));
      m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr), "click", "--repeat", 2, "--delay", 60, 1);
      await t.sleep(250);
    },
    middle: (expr) => at(expr, 2),
    hover: async (expr) => {
      const box = await t.page(new Function("const n = " + expr + "; return __box(n);"));
      m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr));
      await t.sleep(200);
    },
    drag: async (fromExpr, toExpr, opts = {}) => {
      const a = await t.page(new Function("const n = " + fromExpr + "; return __box(n);"));
      const b = await t.page(new Function("edge", "const n = " + toExpr + "; const box = __box(n); if (edge) { const r = n.getBoundingClientRect(); box.x = edge === 'right' ? r.right - 8 : r.left + 8; } return box;"), opts.edge || "");
      m.x("mousemove", Math.round(a.x * a.dpr), Math.round(a.y * a.dpr));
      await t.sleep(150);
      m.x("mousedown", 1);
      await t.sleep(150);
      for (let i = 1; i <= 8; i++) { m.x("mousemove", Math.round((a.x + ((b.x - a.x) * i) / 8) * a.dpr), Math.round((a.y + ((b.y - a.y) * i) / 8) * a.dpr)); await t.sleep(70); }
      await t.sleep(250);
      m.x("mouseup", 1);
      await t.sleep(500);
    },
    key: async (...keys) => { m.x("key", ...keys); await t.sleep(250); },
    type: async (text) => { m.x("type", "--delay", 15, text); await t.sleep(150); },
    mod: async (mod, expr) => {
      const box = await t.page(new Function("const n = " + expr + "; return __box(n);"));
      m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr), "keydown", mod, "click", 1, "keyup", mod);
      await t.sleep(250);
    },
  };
}

export function pageHelpers() {
  window.__box = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2, w: r.width, h: r.height, dpr: devicePixelRatio };
  };
  window.__tab = (name) => [...document.querySelectorAll(".tab[data-path]")].find((x) => x.dataset.path.split("/").pop() === name);
  window.__tabs = () => [...document.querySelectorAll(".tab[data-path]")].map((x) => x.dataset.path.split("/").pop());
  window.__row = (name) => document.querySelector('#file-tree .file-item[data-path$="/' + name + '"]');
  window.__active = () => (window.app.explorer.active() || "").split("/").pop();
  window.__menuItem = (label) => [...document.querySelectorAll(".context-menu .menu-item")].find((x) => x.querySelector("span")?.textContent.trim() === label);
  return true;
}
