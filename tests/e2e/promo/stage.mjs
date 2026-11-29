import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";

const SCREEN = (process.env.COOPER_E2E_SCREEN || "3840x2160x24").split("x").map(Number);

function appEnv(t) {
  const pid = spawnSync("pgrep", ["-g", String(t.app.child.pid), "-x", "cooper-studio"], { encoding: "utf8" }).stdout.split(/\s+/).filter(Boolean)[0];
  const env = Object.fromEntries(fs.readFileSync("/proc/" + pid + "/environ", "utf8").split("\0").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return { ...process.env, DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY };
}

function pageSetup() {
  if (window.__promo) return true;
  const st = document.createElement("style");
  st.id = "promo-style";
  st.textContent = [
    "body { padding: 0 !important; }",
    ".app-shell { border-radius: 0 !important; box-shadow: none !important; }",
    ".resize-handles { display: none !important; }",
    "#promo-cap { position: fixed; left: 50%; z-index: 2147483000; pointer-events: none; display: flex; align-items: center; gap: 16px; padding: 16px 28px 16px 22px; border-radius: 18px; background: rgba(18, 18, 24, 0.86); border: 1px solid rgba(255, 255, 255, 0.09); box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(0, 0, 0, 0.4); backdrop-filter: blur(14px); opacity: 0; transform: translate(-50%, 14px) scale(0.98); transition: opacity 0.32s ease, transform 0.42s cubic-bezier(0.2, 0.8, 0.2, 1); }",
    "#promo-cap.on { opacity: 1; transform: translate(-50%, 0) scale(1); }",
    "#promo-cap .bar { width: 5px; align-self: stretch; border-radius: 4px; background: var(--accent, #5ccfff); box-shadow: 0 0 18px rgba(var(--accent-rgb, 92, 207, 255), 0.6); }",
    "#promo-cap .t { font-size: 27px; font-weight: 650; letter-spacing: -0.01em; color: #f4f4f8; white-space: nowrap; }",
    "#promo-cap .s { margin-top: 3px; font-size: 15px; color: #a9a9b8; white-space: nowrap; }",
    "#promo-title { position: fixed; inset: 0; z-index: 2147483001; pointer-events: none; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; background: radial-gradient(1200px 700px at 50% 45%, rgba(var(--accent-rgb, 92, 207, 255), 0.16), transparent 70%), #0d0d12; opacity: 0; transition: opacity 0.5s ease; }",
    "#promo-title.on { opacity: 1; }",
    "#promo-title .logo-big { width: 104px; height: 104px; background: center / contain no-repeat; filter: drop-shadow(0 10px 40px rgba(var(--accent-rgb, 92, 207, 255), 0.45)); }",
    "#status-lsp { display: none !important; }",
    "#promo-title .k { font-size: 18px; letter-spacing: 0.32em; text-transform: uppercase; color: var(--accent, #5ccfff); }",
    "#promo-title .h { font-size: 64px; font-weight: 700; letter-spacing: -0.02em; color: #f4f4f8; }",
    "#promo-title .p { font-size: 20px; color: #a9a9b8; }",
  ].join("\n");
  document.head.append(st);
  const cap = document.createElement("div");
  cap.id = "promo-cap";
  cap.innerHTML = '<span class="bar"></span><span><div class="t"></div><div class="s"></div></span>';
  document.body.append(cap);
  const title = document.createElement("div");
  title.id = "promo-title";
  document.body.append(title);
  let timer = 0;
  window.__promo = {
    say(t, s = "", where = "top") {
      clearTimeout(timer);
      const show = () => {
        cap.querySelector(".t").textContent = t;
        cap.querySelector(".s").textContent = s;
        cap.querySelector(".s").style.display = s ? "" : "none";
        cap.style.top = where === "top" ? "13%" : where === "middle" ? "40%" : "";
        cap.style.bottom = where === "bottom" ? "8%" : "";
        cap.classList.add("on");
      };
      if (cap.classList.contains("on")) { cap.classList.remove("on"); timer = setTimeout(show, 260); }
      else show();
      return true;
    },
    hide() { clearTimeout(timer); cap.classList.remove("on"); return true; },
    title(kicker, head, sub) {
      const bg = getComputedStyle(document.querySelector(".titlebar .logo") || document.body).backgroundImage;
      title.innerHTML = '<div class="logo-big"></div><div class="k"></div><div class="h"></div><div class="p"></div>';
      if (bg && bg !== "none") title.querySelector(".logo-big").style.backgroundImage = bg;
      title.querySelector(".k").textContent = kicker;
      title.querySelector(".h").textContent = head;
      title.querySelector(".p").textContent = sub || "";
      title.classList.add("on");
      return true;
    },
    untitle() { title.classList.remove("on"); return true; },
  };
  return true;
}

export async function stage(t) {
  const env = appEnv(t);
  const x = (...a) => {
    const r = spawnSync("xdotool", a.map(String), { env, encoding: "utf8", timeout: 8000 });
    return (r.stdout || "").trim();
  };
  const win = x("search", "--name", "Cooper Studio").split("\n").filter(Boolean).pop();
  x("windowmove", win, 0, 0);
  x("windowsize", win, SCREEN[0], SCREEN[1]);
  x("windowfocus", win);
  await t.sleep(1200);
  await t.page(pageSetup);

  const where = () => {
    const out = x("getmouselocation", "--shell");
    const v = Object.fromEntries(out.split("\n").map((l) => l.split("=")));
    return { x: Number(v.X) || 0, y: Number(v.Y) || 0 };
  };

  const boxOf = (expr) => t.page(new Function("const n = " + expr + "; if (!n) return null; let r = n.getBoundingClientRect(); const seen = (b) => { const hit = document.elementFromPoint(b.left + Math.min(b.width / 2, 60), b.top + b.height / 2); return !!hit && (hit === n || n.contains(hit) || hit.contains(n)); }; if (!seen(r)) { n.scrollIntoView({ block: 'center' }); r = n.getBoundingClientRect(); } return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, dpr: window.devicePixelRatio || 1 };"));

  async function glide(px, py, ms = 420) {
    const from = where();
    const steps = Math.max(8, Math.round(ms / 16));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      x("mousemove", Math.round(from.x + (px - from.x) * e), Math.round(from.y + (py - from.y) * e));
      await t.sleep(ms / steps);
    }
  }

  async function point(expr, { dx = 0, dy = 0, ms = 420 } = {}) {
    const b = await boxOf(expr);
    if (!b) throw new Error("not on the page: " + expr);
    await glide(Math.round((b.x + dx) * b.dpr), Math.round((b.y + dy) * b.dpr), ms);
    return b;
  }

  async function click(expr, opts = {}) {
    await point(expr, opts);
    await t.sleep(opts.pause ?? 120);
    x("click", opts.button || 1);
    await t.sleep(opts.after ?? 250);
  }

  async function drag(fromExpr, toExpr, ms = 700) {
    const a = await boxOf(fromExpr);
    const b = await boxOf(toExpr);
    if (!a || !b) throw new Error("not on the page: " + (a ? toExpr : fromExpr));
    await glide(Math.round(a.x * a.dpr), Math.round(a.y * a.dpr), 380);
    x("mousedown", 1);
    await t.sleep(160);
    const steps = 18;
    for (let i = 1; i <= steps; i++) {
      x("mousemove", Math.round((a.x + ((b.x - a.x) * i) / steps) * a.dpr), Math.round((a.y + ((b.y - a.y) * i) / steps) * a.dpr));
      await t.sleep(ms / steps);
    }
    await t.sleep(250);
    x("mouseup", 1);
    await t.sleep(400);
  }

  async function ctrlClick(expr, opts = {}) {
    await point(expr, opts);
    await t.sleep(100);
    x("keydown", "ctrl", "click", 1, "keyup", "ctrl");
    await t.sleep(opts.after ?? 250);
  }

  async function type(text, delay = 38) {
    x("type", "--delay", delay, "--", text);
    await t.sleep(120);
  }

  async function key(...keys) {
    x("key", ...keys);
    await t.sleep(160);
  }

  function shot(file) {
    spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "x11grab", "-video_size", SCREEN[0] + "x" + SCREEN[1], "-i", env.DISPLAY, "-frames:v", "1", file], { env });
  }

  let recStart = 0;

  function record(file, fps = 60) {
    recStart = Date.now();
    const ff = spawn("ffmpeg", [
      "-loglevel", "error", "-y",
      "-vaapi_device", "/dev/dri/renderD128",
      "-f", "x11grab", "-framerate", String(fps), "-video_size", SCREEN[0] + "x" + SCREEN[1], "-draw_mouse", "1", "-i", env.DISPLAY,
      "-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-qp", "17", "-g", String(fps * 2),
      file,
    ], { env, stdio: ["pipe", "ignore", "inherit"] });
    const started = Date.now();
    return {
      started,
      stop: () => new Promise((resolve) => {
        ff.on("exit", () => resolve(Date.now() - started));
        try { ff.stdin.write("q"); ff.stdin.end(); } catch (_) { ff.kill("SIGINT"); }
        setTimeout(() => ff.kill("SIGKILL"), 15000);
      }),
    };
  }

  const say = (title, sub, at) => {
    if (recStart) console.log("SCENE " + ((Date.now() - recStart) / 1000).toFixed(1) + "s " + title);
    return t.page(({ title, sub, at }) => window.__promo.say(title, sub, at), { title, sub, at });
  };
  const hide = () => t.page(() => window.__promo.hide());

  return { x, win, env, where, glide, point, click, drag, ctrlClick, type, key, shot, record, say, hide, boxOf };
}
