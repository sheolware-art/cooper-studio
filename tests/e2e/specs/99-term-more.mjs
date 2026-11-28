import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { driver, pageHelpers, realMouse } from "../realmouse.mjs";

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };

async function open(t, dir, files = ["notes.txt"]) {
  const d = driver(t);
  await t.page(pageHelpers);
  await t.page(async ({ dir, files }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    for (const f of files) await app.openFile(dir + "/" + f);
    const b = document.getElementById("bottom-panel");
    if (b.classList.contains("open")) ui.toggleBottomPanel();
    document.querySelector(".editor-card")?.classList.remove("term-max");
    await __t.sleep(400);
    return true;
  }, { dir, files });
  await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
  await d.key("ctrl+grave");
  await t.sleep(800);
  await t.page(async () => { const i = document.getElementById("term-input"); if (i) { i.value = ""; i.dispatchEvent(new Event("input")); } ui.clearOutput(); await __t.sleep(200); return true; });
  return d;
}

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

const idle = () => { const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop(); return !!c && !c.classList.contains("is-running"); };

async function run(t, d, line, ms = 15000) {
  await d.type(line);
  await d.key("Return");
  await t.sleep(300);
  await until(t, idle, null, ms);
  await t.sleep(250);
}

const lastCard = () => { const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop(); return c ? { cls: c.className, command: c.dataset.command, body: c.querySelector(".term-card-body")?.innerText || "", fixes: [...c.querySelectorAll(".term-fix")].map((b) => b.textContent.trim()) } : null; };

function freePort() {
  return new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}

export default [
  {
    name: "the command of a long output stays at the top while you scroll through it, and Ctrl+Up / Ctrl+Down jump from command to command and back to the newest line",
    async run(t) {
      const dir = t.dir("term-nav", { "notes.txt": "x\n" });
      const d = await open(t, dir);
      await run(t, d, "seq 1 300");
      await run(t, d, "echo second-card");
      await run(t, d, "seq 1 200");
      const sticky = await t.page(() => {
        const box = document.getElementById("output-content");
        const cards = [...box.querySelectorAll(".term-card")].filter((c) => c.offsetParent);
        const first = cards[0];
        const head = first.querySelector(".term-card-head");
        box.scrollTop = first.offsetTop + 2500;
        const b = box.getBoundingClientRect();
        const h = head.getBoundingClientRect();
        const hit = document.elementFromPoint(h.left + 40, h.top + h.height / 2);
        return { cards: cards.length, offset: Math.round(h.top - b.top), onTop: head.contains(hit), position: getComputedStyle(head).position };
      });
      t.eq(sticky.cards, 3);
      t.eq(sticky.position, "sticky");
      t.ok(sticky.onTop && sticky.offset >= -1 && sticky.offset <= 2, "the first command's title stays on top while its output scrolls: " + JSON.stringify(sticky));

      const where = () => {
        const box = document.getElementById("output-content");
        const cards = [...box.querySelectorAll(".term-card")].filter((c) => c.offsetParent);
        const b = box.getBoundingClientRect();
        const jumped = cards.findIndex((c) => c.classList.contains("is-jumped"));
        const top = jumped >= 0 ? Math.round(cards[jumped].getBoundingClientRect().top - b.top) : null;
        return { jumped, top, gap: Math.round(box.scrollHeight - box.clientHeight - box.scrollTop) };
      };
      await d.left('document.getElementById("term-input")');
      const steps = [];
      for (const key of ["ctrl+Up", "ctrl+Up", "ctrl+Up", "ctrl+Down"]) {
        await d.key(key);
        await t.sleep(700);
        steps.push(await t.page(where));
      }
      t.eq(steps.map((s) => s.jumped), [2, 1, 0, 1], JSON.stringify(steps));
      t.ok(steps.every((s) => s.top !== null && s.top >= -2 && s.top <= 40), "each command it jumps to is brought to the top: " + JSON.stringify(steps));
      await d.key("ctrl+Down");
      await t.sleep(700);
      await d.key("ctrl+Down");
      await t.sleep(900);
      const back = await t.page(where);
      t.ok(back.gap < 8, "Ctrl+Down past the last command goes back to the newest line: " + JSON.stringify(back));
      t.eq(await t.page(() => document.activeElement?.id), "term-input", "the command line keeps the keyboard");
    },
  },
  {
    name: "the maximize button gives the whole editor area to the panel; the same button, closing the panel or opening a file bring the editor back, and a double-click on the panel's title bar maximizes too",
    async run(t) {
      const dir = t.dir("term-max", { "notes.txt": "x\n", "other.txt": "y\n" });
      const d = await open(t, dir);
      const state = () => {
        const card = document.querySelector(".editor-card");
        const panel = document.getElementById("bottom-panel");
        const btn = document.getElementById("bottom-max");
        return { max: card.classList.contains("term-max"), editor: !!document.querySelector(".split-container")?.offsetParent, share: Math.round((panel.getBoundingClientRect().height / card.getBoundingClientRect().height) * 100), title: btn?.title, open: panel.classList.contains("open") };
      };
      const before = await t.page(state);
      await d.left('document.getElementById("bottom-max")');
      await t.sleep(300);
      const maxed = await t.page(state);
      await d.left('document.getElementById("bottom-max")');
      await t.sleep(300);
      const restored = await t.page(state);
      await t.page(() => { document.querySelector("#bottom-panel > .panel-header").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); return true; });
      await t.sleep(300);
      const dbl = await t.page(state);
      await t.page(async (dir) => { await app.openFile(dir + "/other.txt"); return true; }, dir);
      await t.sleep(300);
      const opened = await t.page(state);
      await d.left('document.getElementById("bottom-max")');
      await t.sleep(200);
      await t.page(() => { ui.toggleBottomPanel(); return true; });
      await t.sleep(200);
      const closed = await t.page(state);
      t.eq([before.max, before.editor], [false, true]);
      t.ok(maxed.max && !maxed.editor && maxed.share > 85 && maxed.title === "Restore panel size", JSON.stringify(maxed));
      t.ok(!restored.max && restored.editor && restored.share < 70 && restored.title === "Maximize panel", JSON.stringify(restored));
      t.ok(dbl.max && !dbl.editor, "a double-click on the title bar maximizes: " + JSON.stringify(dbl));
      t.ok(!opened.max && opened.editor, "opening a file brings the editor back: " + JSON.stringify(opened));
      t.ok(!closed.max && !closed.open, "closing the panel ends the maximized view: " + JSON.stringify(closed));
    },
  },
  {
    name: "Ctrl+= / Ctrl+- / Ctrl+0 and Ctrl+wheel change the terminal's font size while the terminal has the keyboard, and the editor's font size while the editor has it",
    async run(t) {
      const dir = t.dir("term-zoom", { "notes.txt": "x\n" });
      const d = await open(t, dir);
      const sizes = () => ({ term: Number(app.config.terminalFontSize), editor: Number(app.config.fontSize), css: getComputedStyle(document.documentElement).getPropertyValue("--term-font").trim() });
      await t.page(() => { app.updateConfig("terminalFontSize", 12); return true; });
      const s0 = await t.page(sizes);
      await d.left('document.getElementById("term-input")');
      await d.key("ctrl+equal");
      const up = await t.page(sizes);
      await d.key("ctrl+minus");
      await d.key("ctrl+minus");
      const down = await t.page(sizes);
      await d.key("ctrl+0");
      const reset = await t.page(sizes);
      const box = await t.page(() => __box(document.getElementById("output-content")));
      const m = realMouse(t);
      m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr), "keydown", "ctrl", "click", "4", "keyup", "ctrl");
      await t.sleep(300);
      const wheel = await t.page(sizes);
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+equal");
      const editor = await t.page(sizes);
      await d.key("ctrl+minus");
      await t.page(() => { app.updateConfig("terminalFontSize", 12); return true; });
      t.eq([up.term, up.editor, up.css], [s0.term + 1, s0.editor, s0.term + 1 + "px"], "Ctrl+= in the terminal");
      t.eq(down.term, s0.term - 1, "Ctrl+- in the terminal");
      t.eq(reset.term, 12, "Ctrl+0 in the terminal");
      t.eq(wheel.term, 13, "Ctrl+wheel up over the terminal");
      t.eq([editor.term, editor.editor], [13, s0.editor + 1], "Ctrl+= in the editor changes only the editor");
    },
  },
  {
    name: "a failed command offers quick fixes without AI: free the port it needs and run it again, push with the upstream git suggests, and did-you-mean for a mistyped command or git subcommand",
    needs: ["python3", "git"],
    async run(t) {
      const dir = t.dir("term-quickfix", { "notes.txt": "x\n", "README.md": "hi\n" });
      const remote = path.join(path.dirname(dir), "term-quickfix-remote.git");
      fs.rmSync(remote, { recursive: true, force: true });
      execFileSync("git", ["init", "-q", "--bare", remote], { env: GIT_ENV });
      for (const args of [["init", "-q", "-b", "feature"], ["config", "user.name", "Rosie"], ["config", "user.email", "rosie@example.com"], ["add", "."], ["commit", "-q", "-m", "first"], ["remote", "add", "origin", remote]]) execFileSync("git", args, { cwd: dir, env: GIT_ENV });

      const port = await freePort();
      const holder = spawn("python3", ["-c", "import socket,time\ns=socket.socket()\ns.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)\ns.bind(('127.0.0.1'," + port + "))\ns.listen()\ntime.sleep(120)"], { stdio: "ignore" });
      let holderGone = false;
      holder.on("exit", () => { holderGone = true; });
      try {
        await t.sleep(500);
        const d = await open(t, dir);
        await t.page(() => { window.__confirm = ui.confirm; window.__asked = []; ui.confirm = async (m) => { window.__asked.push(m); return true; }; return true; });

        let held = false;
        for (let i = 0; i < 50 && !held; i++) {
          held = await new Promise((resolve) => { const c = net.connect(port, "127.0.0.1", () => { c.destroy(); resolve(true); }); c.on("error", () => resolve(false)); });
          if (!held) await t.sleep(100);
        }
        t.ok(held && !holderGone, "the test's own program holds the port");
        await run(t, d, "python3 -m http.server " + port + " --bind 127.0.0.1");
        const busy = await t.page(lastCard);
        t.ok(/is-fail/.test(busy.cls) && busy.fixes.includes("Free port " + port + " and run again"), JSON.stringify(busy));
        await d.left('[...document.querySelectorAll(".term-card")].filter((x) => x.offsetParent).pop().querySelector(".term-fix")');
        const rerun = await until(t, (cmd) => { const c = [...document.querySelectorAll(".term-pane .term-card")].filter((x) => x.offsetParent).pop(); return c && c.dataset.command === cmd && c.classList.contains("is-running") && /Serving HTTP/i.test(c.textContent); }, "python3 -m http.server " + port + " --bind 127.0.0.1", 15000);
        const asked = await t.page(() => window.__asked.slice());
        t.ok(holderGone, "the program that held the port was stopped");
        t.ok(asked.length === 1 && asked[0].includes(String(holder.pid)) && /python/.test(asked[0]), "Cooper said what it would stop: " + JSON.stringify(asked));
        t.ok(rerun, "the command ran again and the server started");
        await d.key("ctrl+c");
        await until(t, idle);

        await run(t, d, "GIT_CONFIG_GLOBAL=/dev/null git push");
        const push = await t.page(lastCard);
        t.ok(push.fixes.includes("Run git push --set-upstream origin feature"), JSON.stringify(push));
        await d.left('[...document.querySelectorAll(".term-card")].filter((x) => x.offsetParent).pop().querySelector(".term-fix")');
        await t.sleep(400);
        await until(t, idle, null, 15000);
        const pushed = await t.page(lastCard);
        t.ok(/is-ok/.test(pushed.cls) && pushed.command === "git push --set-upstream origin feature", JSON.stringify(pushed));
        t.ok(execFileSync("git", ["--git-dir", remote, "branch"], { env: GIT_ENV, encoding: "utf8" }).includes("feature"), "the branch reached the remote");

        await run(t, d, "GIT_CONFIG_GLOBAL=/dev/null git stauts");
        const sub = await t.page(lastCard);
        t.ok(sub.fixes.includes("Did you mean GIT_CONFIG_GLOBAL=/dev/null git status"), JSON.stringify(sub));

        await run(t, d, "gti --no-pager log --oneline");
        const typo = await t.page(lastCard);
        t.ok(typo.fixes.includes("Did you mean git --no-pager log --oneline"), JSON.stringify(typo));
        await d.left('[...document.querySelectorAll(".term-card")].filter((x) => x.offsetParent).pop().querySelector(".term-fix")');
        await t.sleep(400);
        await until(t, idle);
        const fixed = await t.page(lastCard);
        t.ok(/is-ok/.test(fixed.cls) && /first/.test(fixed.body), JSON.stringify(fixed));

        await run(t, d, "echo all good");
        t.eq((await t.page(lastCard)).fixes, [], "a command that works gets no quick fix");

        const parsed = await t.page(() => ({
          node: app.termFix.portOf("Error: listen EADDRINUSE: address already in use :::3000\n    at Server.setupListenHandle", "npm run dev"),
          vite: app.termFix.portOf("Port 5173 is in use, trying another one...\nerror when starting dev server", "npx vite --strictPort"),
          none: app.termFix.portOf("Error: something else", "node app.js 3000"),
          cargo: app.termFix.suggested("error: no such command: `buidl`\n\n\tDid you mean `build`?\n", "cargo buidl --release"),
          pip: app.termFix.suggested('ERROR: unknown command "instal" - maybe you meant "install"', "pip instal requests"),
          npm: app.termFix.suggested('npm error Missing script: "strt"\nnpm error\nnpm error Did you mean this?\nnpm error   npm run start # run the "start" package script\n', "npm run strt"),
        }));
        t.eq(parsed, { node: 3000, vite: 5173, none: 0, cargo: "cargo build --release", pip: "pip install requests", npm: "npm run start" });
      } finally {
        holder.kill("SIGKILL");
        await t.page(() => { if (window.__confirm) ui.confirm = window.__confirm; return true; }).catch(() => {});
      }
    },
  },
];
