import http from "node:http";
import net from "node:net";
import { driver, pageHelpers } from "../realmouse.mjs";

const NANO_LIKE = [
  "import sys, signal, tty, termios, os, select",
  "fd = sys.stdin.fileno()",
  "old = termios.tcgetattr(fd)",
  "tty.setraw(fd)",
  "def draw():",
  "    sys.stdout.write('\\x1b[?1049h\\x1b[H\\x1b[2Jfullscreen-ok\\r\\n')",
  "    sys.stdout.flush()",
  "def winch(*a):",
  "    sys.stdout.write('\\x1b[?1049l')",
  "    sys.stdout.flush()",
  "    draw()",
  "signal.signal(signal.SIGWINCH, winch)",
  "draw()",
  "try:",
  "    while True:",
  "        r, _, _ = select.select([fd], [], [], 0.2)",
  "        if r and os.read(fd, 1) == b'q':",
  "            break",
  "finally:",
  "    sys.stdout.write('\\x1b[?1049l')",
  "    sys.stdout.flush()",
  "    termios.tcsetattr(fd, termios.TCSADRAIN, old)",
  "",
].join("\n");

const lastCard = () => {
  const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop();
  return c ? { cls: c.className, head: c.querySelector(".term-card-head")?.innerText || "", body: c.querySelector(".term-card-body")?.innerText || "" } : null;
};

async function open(t, dir) {
  const d = driver(t);
  await t.page(pageHelpers);
  await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); await app.openFile(dir + "/notes.txt"); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); await __t.sleep(400); return true; }, dir);
  await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
  await d.key("ctrl+grave");
  await t.sleep(800);
  return d;
}

async function done(t, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(() => { const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop(); return c && !c.classList.contains("is-running"); })) break;
    await t.sleep(150);
  }
  await t.sleep(300);
  return t.page(lastCard);
}

const liveViews = () => [...document.querySelectorAll(".term-live-pane")].filter((n) => n.offsetParent && n.getBoundingClientRect().height > 100).length;

export default [
  {
    name: "a full-screen program that leaves and comes back to the full screen when the terminal is resized, like nano, stays in the full-screen view instead of flickering",
    needs: ["python3"],
    async run(t) {
      const dir = t.dir("term-nano", { "notes.txt": "x\n", "nanolike.py": NANO_LIKE });
      const d = await open(t, dir);
      await d.type("python3 nanolike.py");
      await d.key("Return");
      await t.sleep(800);
      const seen = [];
      for (let i = 0; i < 8; i++) { seen.push(await t.page(liveViews)); await t.sleep(300); }
      t.eq(seen, [1, 1, 1, 1, 1, 1, 1, 1], "the full-screen view stays open");
      await d.key("q");
      const card = await done(t);
      t.eq(await t.page(liveViews), 0, "the full-screen view closes when the program ends");
      t.ok(/is-ok/.test(card.cls), JSON.stringify(card));
    },
  },
  {
    name: "after a REPL ends, its card keeps the prompt and what was typed on one line",
    needs: ["python3"],
    async run(t) {
      const dir = t.dir("term-repl", { "notes.txt": "x\n" });
      const d = await open(t, dir);
      await d.type("python3 -q");
      await d.key("Return");
      await t.sleep(1500);
      await d.type("6*7");
      await d.key("Return");
      await t.sleep(600);
      await d.key("ctrl+d");
      let card = null;
      const end = Date.now() + 10000;
      while (Date.now() < end) {
        card = await t.page(lastCard);
        if (card && /is-ok/.test(card.cls) && /42/.test(card.body)) break;
        await t.sleep(150);
      }
      t.ok(/>>> 6\*7\n42\n/.test(card?.body || ""), JSON.stringify(card));
    },
  },
  {
    name: "text on a coloured background stays readable, and version runs as a normal command while cooper version shows Cooper's details",
    async run(t) {
      const dir = t.dir("term-look", { "notes.txt": "x\n" });
      const d = await open(t, dir);
      await d.type("printf '\\033[44m blue \\033[0m \\033[43m yellow \\033[0m \\033[48;2;20;20;80;38;2;255;255;255m white on navy \\033[0m\\n'");
      await d.key("Return");
      await done(t);
      const spans = await t.page(() => { const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop(); return Object.fromEntries([...c.querySelectorAll(".term-card-body span")].filter((x) => x.style.backgroundColor).map((x) => [x.textContent.trim(), x.style.color])); });
      t.eq(spans.blue, "rgb(22, 22, 26)", JSON.stringify(spans));
      t.eq(spans.yellow, "rgb(22, 22, 26)", JSON.stringify(spans));
      t.eq(spans["white on navy"], "rgb(255, 255, 255)", "a colour that is already readable stays: " + JSON.stringify(spans));
      await d.type("version");
      await d.key("Return");
      const card = await done(t);
      t.ok(/version/.test(card.head) && /not found|bulunamad/i.test(card.body), JSON.stringify(card));
      await d.type("cooper version");
      await d.key("Return");
      await t.sleep(800);
      t.ok(/Cooper Studio — /.test(await t.page(() => [...document.querySelectorAll(".term-pane")].find((n) => n.offsetParent)?.innerText || "")), "cooper version shows Cooper's details");
    },
  },
  {
    name: "a localhost address in the output turns on the preview only when a server answers there, so a README or a log that mentions one does not",
    async run(t) {
      const free = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
      const quiet = await free();
      const dir = t.dir("term-preview", { "notes.txt": "x\n" });
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); window.app.devServer = null; document.querySelectorAll(".toast").forEach((x) => x.remove()); return true; }, dir);
      const echo = (url) => t.page(async (url) => { const s = await app.runCommand("echo see " + url + " for docs", { remember: false }); await __t.until(() => s && !s.running, 10000); return true; }, url);
      const state = () => t.page(() => ({ dev: window.app.devServer, toast: [...document.querySelectorAll(".toast")].map((x) => x.textContent).filter((x) => /Preview ready/.test(x)) }));

      await echo("http://127.0.0.1:" + quiet + "/");
      await t.sleep(2500);
      t.eq(await state(), { dev: null, toast: [] }, "nothing answers there, so no preview");

      const server = http.createServer((req, res) => res.end("ok"));
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const port = server.address().port;
      try {
        await echo("http://127.0.0.1:" + port + "/");
        const end = Date.now() + 6000;
        let now = await state();
        while (Date.now() < end && !now.dev) { await t.sleep(200); now = await state(); }
        t.eq(now.dev, "http://127.0.0.1:" + port + "/", JSON.stringify(now));
        t.ok(now.toast.length === 1, "Preview ready is shown once: " + JSON.stringify(now.toast));
      } finally {
        server.close();
        await t.page(() => { window.app.devServer = null; return true; });
      }
    },
  },
  {
    name: "a shell that asks the terminal questions the moment it starts, like fish 4, gets its answers even when the terminal starts slowly, so the first command is not lost",
    needs: ["fish"],
    async run(t) {
      const dir = t.dir("term-slow-start", { "notes.txt": "x\n" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        const orig = window.__TAURI__;
        const real = orig.core.invoke;
        const slow = (cmd, args) => (cmd === "pty_spawn" ? real(cmd, args).then((v) => new Promise((done) => setTimeout(() => done(v), 1500))) : real(cmd, args));
        const fake = Object.assign({}, orig, { core: Object.assign({}, orig.core, { invoke: slow }) });
        try { Object.defineProperty(window, "__TAURI__", { value: fake, configurable: true, writable: true }); } catch (_) {}
        try {
          app.updateConfig("shell", "fish");
          app.terminalKeys("new");
          await __t.sleep(100);
          const t0 = Date.now();
          const s = await app.runCommand("echo slow-start-ok", { remember: false });
          await __t.until(() => s && !s.running, 20000);
          await __t.sleep(300);
          const card = [...s.pane.querySelectorAll(".term-card")].pop();
          return { took: Date.now() - t0, cls: card?.className || "", text: card?.textContent || "", patched: window.__TAURI__ === fake };
        } finally {
          try { Object.defineProperty(window, "__TAURI__", { value: orig, configurable: true, writable: true }); } catch (_) {}
          app.updateConfig("shell", "auto");
        }
      }, dir, 40000);
      t.ok(r.patched, "the test could slow down the terminal start");
      t.ok(/is-ok/.test(r.cls) && /slow-start-ok/.test(r.text) && r.took < 8000, JSON.stringify(r));
    },
  },
];
