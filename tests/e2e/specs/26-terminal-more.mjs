import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const prep = `
  const runIn = async (line, opts = {}) => {
    const s = await app.runCommand(line, { remember: false, ...opts });
    await __t.until(() => s && !s.running, 20000);
    await __t.until(() => ![...s.pane.querySelectorAll(".term-card")].some((c) => c.classList.contains("is-running")), 5000);
    return s;
  };
  const key = (target, init) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
`;

async function reset(t, dir) {
  await t.page(async (dir) => {
    await __t.openFolder(dir);
    app.splitTerminal(false);
    for (const s of app.terminalSessions().slice(1)) await app.terminalKeys?.("noop");
    if (!document.getElementById("bottom-panel").classList.contains("open")) ui.toggleBottomPanel("terminal");
    ui.bottomView?.("terminal");
    return true;
  }, dir, 20000);
}

export default [
  {
    name: "split shows two terminals side by side with their own output and focus",
    async run(t) {
      const dir = t.dir("tsplit", {});
      await reset(t, dir);
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        await runIn("echo left-out", { cwd: dir });
        app.splitTerminal(true);
        await __t.sleep(300);
        const [a, b] = app.terminalSplit();
        const right = app.terminalSessions().find((s) => s.id === b);
        const left = app.terminalSessions().find((s) => s.id === a);
        await runIn("echo right-out", { session: right, cwd: dir });
        const la = left.view.getBoundingClientRect(), rb = right.view.getBoundingClientRect();
        left.view.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        const activeAfterClick = document.querySelector("#output-content > .term-view.is-active")?.dataset.id;
        const out = { sideBySide: la.right <= rb.left + 1 && Math.abs(la.top - rb.top) < 2, leftText: left.pane.textContent.includes("left-out") && !left.pane.textContent.includes("right-out"), rightText: right.pane.textContent.includes("right-out"), activeAfterClick: Number(activeAfterClick) === a, splitClass: document.getElementById("output-content").classList.contains("is-split") };
        app.splitTerminal(false);
        out.unsplit = !document.getElementById("output-content").classList.contains("is-split") && [...document.querySelectorAll("#output-content > .term-view")].filter((v) => v.style.display !== "none").length === 1;
        return out;
      })()`), dir, 40000);
      t.eq(r, { sideBySide: true, leftText: true, rightText: true, activeAfterClick: true, splitClass: true, unsplit: true });
    },
  },
  {
    name: "tabs can be renamed, keep their name, reorder, and terminal shortcuts work",
    async run(t) {
      const dir = t.dir("ttabs", {});
      await reset(t, dir);
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        const before = app.terminalSessions().length;
        const input = document.getElementById("term-input");
        input.focus();
        key(input, { key: "%", code: "Digit5", ctrlKey: true, shiftKey: true });
        await __t.sleep(200);
        const splitByKey = !!app.terminalSplit();
        key(document.activeElement, { key: "%", code: "Digit5", ctrlKey: true, shiftKey: true });
        await __t.sleep(200);
        const unsplitByKey = app.terminalSplit()?.length === 3;
        app.terminalKeys("unsplit");
        await __t.sleep(200);
        const base = app.terminalSessions().length;
        key(input, { key: "~", code: "Backquote", ctrlKey: true, shiftKey: true });
        await __t.sleep(200);
        const added = app.terminalSessions().length - base;
        const sessions = app.terminalSessions();
        const s = sessions[sessions.length - 1];
        app.renameTerminal(s.id, "server");
        await runIn("echo still-named", { session: s, cwd: dir });
        const tabs = () => [...document.querySelectorAll("#term-tabs .term-tab span")].map((x) => x.textContent);
        const named = tabs()[tabs().length - 1];
        app.moveTerminal(s.id, 0);
        const first = tabs()[0];
        document.getElementById("term-input").focus();
        const activeBefore = document.querySelector("#term-tabs .term-tab.active span")?.textContent;
        key(document.getElementById("term-input"), { key: "PageDown", code: "PageDown", ctrlKey: true });
        await __t.sleep(100);
        const activeAfter = document.querySelector("#term-tabs .term-tab.active span")?.textContent;
        await runIn("echo to-clear", { cwd: dir });
        document.getElementById("term-input").focus();
        key(document.getElementById("term-input"), { key: "l", code: "KeyL", ctrlKey: true });
        await __t.sleep(100);
        const cleared = !app.terminalPane().textContent.includes("to-clear");
        const stored = JSON.parse(localStorage.getItem("cooper.term.tabs:" + app.explorer.root()) || "[]");
        return { splitByKey, unsplitByKey, added, named, first, switched: activeBefore !== activeAfter, cleared, storedName: stored.find((x) => x.title === "server")?.named };
      })()`), dir, 40000);
      t.eq(r, { splitByKey: true, unsplitByKey: true, added: 1, named: "server", first: "server", switched: true, cleared: true, storedName: true });
    },
  },
  {
    name: "dropped files become quoted paths in the terminal input",
    async run(t) {
      const dir = t.dir("tdrop", {});
      await reset(t, dir);
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        const input = document.getElementById("term-input");
        input.value = "cat";
        input.setSelectionRange(3, 3);
        app.terminalDrop([dir + "/my file.txt", dir + "/b.txt"]);
        const out = document.getElementById("output-content").getBoundingClientRect();
        const ed = document.getElementById("monaco-container").getBoundingClientRect();
        const value = input.value;
        input.value = "";
        return { value, over: app.terminalDropAt(out.left + 20, out.top + 20, false), notOver: app.terminalDropAt(ed.left + 20, ed.top + 20, false) };
      })()`), dir, 20000);
      t.eq(r.value, "cat '" + dir + "/my file.txt' '" + dir + "/b.txt' ");
      t.eq(r.over, true);
      t.eq(r.notOver, false);
    },
  },
  {
    name: "build errors in terminal output reach Problems and clear when the build passes",
    async run(t) {
      const dir = t.dir("tprob", { "src/x.c": "int main() {}\n", "build.sh": "printf 'src/x.c:3:5: error: expected semicolon\\nsrc/x.c:1:1: warning: old style\\n'; exit 1\n" });
      await reset(t, dir);
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        await runIn("sh build.sh", { cwd: dir });
        await __t.until(() => (app.problems.list() || []).some((f) => f.path.endsWith("x.c")), 5000);
        const file = app.problems.list().find((f) => f.path.endsWith("x.c"));
        const items = file.items.map((i) => i.severity + ":" + i.line + ":" + i.message);
        await window.__TAURI__.fs.writeTextFile(dir + "/build.sh", "echo built\\n");
        await runIn("sh build.sh", { cwd: dir });
        await __t.until(() => !(app.problems.list() || []).some((f) => f.path.endsWith("x.c")), 5000);
        return { items };
      })()`), dir, 40000);
      t.eq(r.items.sort(), ["error:3:expected semicolon", "warning:1:old style"]);
    },
  },
  {
    name: "a # description becomes an AI-suggested command that only runs on Enter",
    async run(t) {
      const dir = t.dir("tai", {});
      await reset(t, dir);
      await t.page(async (key) => { if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key); app.ai.setProvider("claude"); return true; }, t.ai.key);
      t.ai.reset();
      t.ai.state.claude.push({ blocks: [reply.text("ls -la")] });
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        const s = app.terminalSessions()[0];
        const cards = s.pane.querySelectorAll(".term-card").length;
        const input = document.getElementById("term-input");
        input.focus();
        input.value = "# list every file here";
        key(input, { key: "Enter", code: "Enter" });
        await __t.until(() => input.value === "ls -la", 10000);
        const hint = document.querySelector(".term-ai-hint")?.textContent;
        const ran = s.pane.querySelectorAll(".term-card").length !== cards;
        key(input, { key: "Escape", code: "Escape" });
        return { hint, ran, after: input.value, hintGone: !document.querySelector(".term-ai-hint") };
      })()`), dir, 30000);
      t.eq(r, { hint: "AI suggestion · Enter runs it · Esc clears", ran: false, after: "", hintGone: true });
      const body = t.ai.claudeRequests()[0].body;
      t.ok(/Request: list every file here/.test(JSON.stringify(body.messages)) && /ONE shell command/.test(body.system[0].text), "prompt");
    },
  },
  {
    name: "a long command that ends in the background sends a notification, and cards finish quickly",
    async run(t) {
      const dir = t.dir("tnotify", {});
      await reset(t, dir);
      const log = path.join(t.root, "notify.log");
      fs.rmSync(log, { force: true });
      const r = await t.page(new Function("dir", `return (async () => {${prep}
        const focus = document.hasFocus;
        const now = Date.now;
        document.hasFocus = () => false;
        try {
          const s = await app.runCommand("sleep 1; echo done-long", { cwd: dir, remember: false });
          await __t.sleep(500);
          Date.now = () => now.call(Date) + 20000;
          await __t.until(() => !s.running, 10000);
        } finally { document.hasFocus = focus; Date.now = now; }
        const s2 = await app.runCommand("seq 1 60", { cwd: dir, remember: false });
        const t0 = performance.now();
        await __t.until(() => !s2.running, 10000);
        const ended = performance.now();
        await __t.until(() => !s2.pane.querySelector(".term-card.is-running"), 5000);
        return { lag: Math.round(performance.now() - ended) };
      })()`), dir, 30000);
      t.ok(r.lag < 400, "card lag " + r.lag + " ms");
      const lines = fs.readFileSync(log, "utf8").trim().split("\n");
      t.ok(lines.some((l) => /^Command finished\|sleep 1; echo done-long/.test(l)), lines.join(" / "));
    },
  },
  {
    name: "terminal output comes back after the app restarts",
    async run(t) {
      const dir = t.dir("trestore", {});
      await reset(t, dir);
      await t.page(new Function("dir", `return (async () => {${prep}
        await runIn("echo survives-restart-42", { cwd: dir });
        await __t.sleep(700);
        return true;
      })()`), dir, 20000);
      await t.app.stop();
      await t.app.start();
      const r = await t.page(async () => {
        await __t.until(() => app.terminalSessions?.().length, 10000);
        if (!document.getElementById("bottom-panel").classList.contains("open")) ui.toggleBottomPanel("terminal");
        const find = () => app.terminalSessions().map((x) => x.pane).find((p) => /survives-restart-42/.test(p.textContent));
        await __t.until(() => find(), 10000).catch(() => {});
        const pane = find() || app.terminalSessions()[0].pane;
        return { text: /Output from the last session/.test(pane.textContent) && /survives-restart-42/.test(pane.textContent), restored: !!pane.querySelector(".term-card.is-restored"), dump: pane.textContent.slice(0, 400) };
      }, null, 30000);
      t.eq({ text: r.text, restored: r.restored }, { text: true, restored: true }, r.dump);
    },
  },
];
