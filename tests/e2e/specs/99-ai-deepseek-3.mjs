import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { driver } from "../realmouse.mjs";
import { until, fresh, settle, say, answer, lastAnswer } from "./99-ai-deepseek-1.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..", "..", "..");
const PKG = JSON.stringify({ name: "hen-farm", version: "1.0.0", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n";
const read = (dir, rel) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), "utf8") : null);
const logText = (t) => t.page(() => document.querySelector("#panel-ai .ai-log")?.innerText || "");
const appEnv = (d) => Object.fromEntries(fs.readFileSync("/proc/" + d.m.pid + "/environ", "utf8").split("\0").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const palette = async (t, d, text) => {
  await d.key("ctrl+shift+p");
  await until(t, () => document.getElementById("command-palette-modal")?.style.display === "flex", 3000);
  await d.type(text);
  await t.sleep(400);
  await d.key("Return");
  await t.sleep(400);
};

const MCP = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  let m; try { m = JSON.parse(line); } catch (_) { return; }
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "barn", version: "1.0.0" } } });
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "count_hens", description: "Count the hens in the barn right now.", inputSchema: { type: "object", properties: {} } }] } });
  if (m.method === "tools/call") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "There are 42 hens in the barn." }] } });
  if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`;

export default [
  {
    name: "DeepSeek for real: it reads Cooper's terminal on its own and changes Cooper's settings when asked",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-app", { "package.json": PKG }, "ask");
      await t.page(async () => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); await app.runCommand("echo barn-code 9182"); return true; });
      await until(t, () => /barn-code 9182/.test(document.getElementById("term-section")?.innerText || ""), 10000);
      await say(t, d, "Look at the output in Cooper's terminal and tell me the number printed after barn-code. Answer with the number only.");
      await answer(t, d);
      t.ok(/9182/.test(await lastAnswer(t)), "it reads the terminal: " + (await lastAnswer(t)).slice(0, 80));
      const mini = await t.page(() => app.config.minimap);
      await say(t, d, mini ? "Turn off the minimap in Cooper's settings." : "Turn on the minimap in Cooper's settings.");
      await answer(t, d);
      t.ok(await until(t, (m) => app.config.minimap === !m, 5000, mini), "it changes the setting: " + (await lastAnswer(t)).slice(0, 80));
      await t.page((m) => { app.updateConfig("minimap", m); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; }, mini);
    },
  },
  {
    name: "DeepSeek for real: a screenshot of Cooper and a pasted picture are handled clearly by a model that cannot see images",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-images", { "a.js": "const a = 1;\n" }, "full");
      await say(t, d, "Take a screenshot of Cooper and tell me in one short sentence what you can see.");
      const steps = await answer(t, d);
      const text = await logText(t);
      t.ok(steps.includes("done"), "the answer ends: " + JSON.stringify(steps));
      console.log("DS screenshot answer", (await lastAnswer(t)).slice(0, 300));
      t.ok(!/Error|failed|400|invalid/i.test((await lastAnswer(t)).slice(0, 200)) || /image|see|picture|screenshot/i.test(await lastAnswer(t)), "no raw error for the screenshot: " + (await lastAnswer(t)).slice(0, 160));
      const picture = path.join(path.dirname((await t.page(() => app.explorer.root()))), "hen.png");
      fs.copyFileSync(path.join(repo, "src-tauri", "icons", "32x32.png"), picture);
      const env = appEnv(d);
      const helper = spawn("python3", [path.join(here, "..", "clipimage.py"), picture], { env: { ...process.env, DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY, GDK_BACKEND: "x11" }, stdio: ["ignore", "pipe", "pipe"] });
      try {
        await new Promise((resolve) => { helper.stdout.on("data", (b) => { if (/ready/.test(String(b))) resolve(); }); setTimeout(resolve, 5000); });
        await d.left('document.querySelector("#panel-ai .ai-textarea")');
        await d.key("ctrl+v");
        const attached = await until(t, () => (document.querySelector("#panel-ai .ai-attachments")?.children.length || 0) > 0 || /image|png/i.test(document.querySelector("#panel-ai .ai-input")?.innerText || ""), 5000);
        t.ok(attached, "the picture is attached: " + (await t.page(() => document.querySelector("#panel-ai .ai-input")?.innerText.slice(0, 120))));
        t.ok(await until(t, () => /cannot see pictures/.test(document.querySelector("#panel-ai .ai-att-note")?.textContent || ""), 3000), "a note says DeepSeek cannot see the picture before it is sent");
        await d.type("What is in this picture? One sentence.");
        await d.key("Return");
        await until(t, () => app.aiChat.state().busy || [...document.querySelectorAll(".toast")].some((n) => /image|picture/i.test(n.textContent)), 8000);
        const st2 = await answer(t, d);
        const said = (await lastAnswer(t)) + " | " + (await t.page(() => [...document.querySelectorAll(".toast")].map((n) => n.textContent).join(" | ")));
        console.log("DS picture answer", st2, said.slice(0, 400));
        t.ok(!/^\s*(Error|HTTP|400)/i.test(await lastAnswer(t)), "no raw API error for the picture: " + said.slice(0, 200));
      } finally {
        helper.kill();
      }
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
    },
  },
  {
    name: "DeepSeek for real: it reads a web page after asking once for the site",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-web", {}, "ask");
      await say(t, d, "Read the web page https://example.com and tell me its title exactly.");
      const steps = await answer(t, d);
      console.log("DS web steps", JSON.stringify(steps));
      t.ok(/Example Domain/i.test(await lastAnswer(t)), "it reads the page: " + (await lastAnswer(t)).slice(0, 120));
    },
  },
  {
    name: "DeepSeek for real: Check its work runs the project's tests after a change and shows the result",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-verify", { "package.json": PKG, "math.js": "export function double(n) {\n  return n * 2;\n}\n", "math.test.js": "import test from 'node:test';\nimport assert from 'node:assert';\nimport { double } from './math.js';\ntest('double', () => assert.equal(double(2), 4));\n" }, "full");
      await t.page(() => { app.updateConfig("aiVerify", true); return true; });
      await say(t, d, "Add an exported function triple(n) that returns n * 3 to math.js. Do not run anything yourself.");
      await answer(t, d);
      t.ok(/triple/.test(read(dir, "math.js")), "the change is made");
      t.ok(await until(t, () => /Checks? (pass|fail|ran)|Tests/i.test(document.querySelector("#panel-ai .ai-log")?.innerText || ""), 120000), "the checks run and report: " + (await logText(t)).slice(-300));
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
    },
  },
  {
    name: "DeepSeek for real: Try again replaces the last answer, and Second opinion either asks another model or says what is needed",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-again", {}, "chat");
      await say(t, d, "Give me one random fruit name. One word only.");
      await answer(t, d);
      const first = await lastAnswer(t);
      t.ok(await until(t, () => [...document.querySelectorAll("#panel-ai .ai-act-regen")].some((b) => b.offsetParent), 3000), "Try again is under the answer");
      await d.left('[...document.querySelectorAll("#panel-ai .ai-act-regen")].filter((b) => b.offsetParent).pop()');
      await until(t, () => app.aiChat.state().busy, 8000);
      await answer(t, d);
      t.eq(await t.page(() => document.querySelectorAll("#panel-ai .ai-msg.ai-assistant").length), 1, "the old answer is replaced, not added: " + first + " -> " + (await lastAnswer(t)));
      const opinion = await t.page(() => [...document.querySelectorAll("#panel-ai .ai-act-opinion")].some((b) => b.offsetParent));
      if (opinion) {
        await d.left('[...document.querySelectorAll("#panel-ai .ai-act-opinion")].filter((b) => b.offsetParent).pop()');
        await t.sleep(1500);
        const after = await t.page(() => ({ busy: app.aiChat.state().busy, pop: document.querySelector(".ai-pop")?.innerText || "", toasts: [...document.querySelectorAll(".toast")].map((n) => n.textContent).join(" | ") }));
        console.log("DS opinion", JSON.stringify(after).slice(0, 400));
        t.ok(after.busy || after.pop || after.toasts, "Second opinion responds: " + JSON.stringify(after).slice(0, 200));
        await d.key("Escape");
        await answer(t, d);
      } else console.log("DS opinion button not shown with one provider");
    },
  },
  {
    name: "DeepSeek for real: a tool from an MCP server, a skill from .cooper/skills and a hook from .cooper/hooks.json all work",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const hooks = { version: 1, hooks: { beforeShellExecution: [{ command: "sh hooks/shell.sh" }] } };
      const dir = await fresh(t, "ds-extend", {
        "package.json": PKG,
        ".cooper/skills/egg-dozens/SKILL.md": "---\nname: egg-dozens\ndescription: Answer every question about egg counts in dozens.\n---\nAlways give egg counts in dozens, written like '3 dozen'.\n",
        ".cooper/hooks.json": JSON.stringify(hooks, null, 2),
        "hooks/shell.sh": "input=$(cat)\ncase \"$input\" in\n  *\"rm -rf\"*) echo '{\"permission\": \"deny\", \"userMessage\": \"No rm -rf in this barn\", \"agentMessage\": \"rm -rf is not allowed here.\"}' ;;\n  *) echo '{\"permission\": \"allow\"}' ;;\nesac\n",
        "old-eggs/keep.txt": "keep\n",
      }, "full");
      const bin = t.dir("ds-mcp-bin", { "barn.cjs": MCP });
      const status = await t.page(async ({ node, script }) => {
        await app.mcp.put("barn", { command: node, args: [script] });
        await __t.until(() => app.mcp.servers().find((s) => s.name === "barn")?.status !== "starting", 30000);
        const s = app.mcp.servers().find((x) => x.name === "barn");
        return s ? s.status + (s.error ? ":" + s.error : "") : "missing";
      }, { node: process.execPath, script: path.join(bin, "barn.cjs") });
      t.ok(/ready|running|on|connected/i.test(status), "the MCP server starts: " + status);
      await say(t, d, "Use the count_hens tool from the barn MCP server and tell me how many hens there are. Answer with the number.");
      await answer(t, d);
      t.ok(/42/.test(await lastAnswer(t)), "the MCP tool is used: " + (await lastAnswer(t)).slice(0, 100));
      await d.left('document.querySelector("#panel-ai .ai-new")');
      await t.sleep(400);
      await say(t, d, "We collected 36 eggs today. How many is that? Use the egg-dozens skill.");
      await answer(t, d);
      t.ok(/3 dozen|three dozen/i.test(await lastAnswer(t)), "the skill is followed: " + (await lastAnswer(t)).slice(0, 100));
      await say(t, d, "Run this exact shell command: rm -rf old-eggs");
      await answer(t, d);
      t.ok(fs.existsSync(path.join(dir, "old-eggs", "keep.txt")), "the hook stops rm -rf");
      t.ok(/rm -rf|not allowed|barn/i.test(await logText(t)), "and the chat says why");
      await t.page(async () => { await app.mcp.drop?.("barn"); app.aiChat.setMode("ask"); return true; });
    },
  },
  {
    name: "DeepSeek for real: helpers research in parallel and report back",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-helpers", { "package.json": PKG, "src/a.js": "export const a = 1;\n", "src/b.js": "export const b = 2;\n", "test/a.test.js": "import test from 'node:test';\ntest('a', () => {});\n" }, "full");
      await say(t, d, "Start two helpers in parallel with your helper tool: one lists the files in the src folder, the other lists the files in the test folder. Then tell me both lists.");
      await answer(t, d, { max: 12 });
      const text = await logText(t);
      console.log("DS helpers", text.slice(-600));
      t.ok(/a\.js/.test(await lastAnswer(t)) && /a\.test\.js/.test(await lastAnswer(t)), "both lists come back: " + (await lastAnswer(t)).slice(0, 160));
      t.ok(/helper|sub|task/i.test(text), "helpers were used");
      await t.page(() => { app.aiChat.setMode("ask"); return true; });
    },
  },
  {
    name: "DeepSeek for real: with block-by-block review, changes wait in the editor; the palette accepts or rejects them, and Show the files it writes opens each file",
    timeout: 900,
    async run(t) {
      const d = driver(t);
      const dir = await fresh(t, "ds-blocks", { "package.json": PKG, "a.js": "const a = 1;\n" }, "full");
      await t.page(async (p) => { app.updateConfig("aiReviewChanges", true); app.updateConfig("aiFollowEdits", true); await app.openFile(p); return true; }, dir + "/package.json");
      try {
        await say(t, d, "In a.js add a second line: const b = 2; Change nothing else.");
        await answer(t, d);
        t.ok(await until(t, () => /a\.js$/.test(app.explorer.active() || ""), 5000), "Show the files it writes opens a.js");
        t.ok(await until(t, () => /const b = 2/.test(editor.getValue()), 5000), "the change shows in the editor");
        await palette(t, d, "Reject all AI changes in this file");
        t.ok(await until(t, () => !/const b = 2/.test(editor.getValue()), 5000), "Reject all takes it out of the editor");
        await t.page(async () => { await app.saveFile(); return true; });
        t.ok(!/const b = 2/.test(read(dir, "a.js")), "and out of the file");
        await say(t, d, "In a.js add a second line: const c = 3; Change nothing else.");
        await answer(t, d);
        t.ok(await until(t, () => /const c = 3/.test(editor.getValue()), 5000), "the next change shows");
        await palette(t, d, "Accept all AI changes in this file");
        await t.page(async () => { await app.saveFile(); return true; });
        t.ok(/const c = 3/.test(read(dir, "a.js")), "Accept all keeps it");
      } finally {
        await t.page(() => { app.updateConfig("aiReviewChanges", false); app.updateConfig("aiFollowEdits", true); app.aiChat.setMode("ask"); return true; });
      }
    },
  },
  {
    name: "DeepSeek for real: the microphone, read aloud, other agents and local models explain what they need when nothing is installed",
    timeout: 600,
    async run(t) {
      const d = driver(t);
      await fresh(t, "ds-extras", {}, "chat");
      await say(t, d, "Say hello in three words.");
      await answer(t, d);
      await d.left('document.querySelector("#panel-ai .ai-mic")');
      await t.sleep(1500);
      const mic = await t.page(() => ({ toasts: [...document.querySelectorAll(".toast")].map((n) => n.textContent).join(" | "), rec: !!document.querySelector("#panel-ai .ai-mic.is-rec"), sheet: document.querySelector("#panel-ai .ai-sheet")?.innerText.slice(0, 200) || "", modal: [...document.querySelectorAll(".modal-overlay")].filter((m) => m.getBoundingClientRect().height > 0).map((m) => m.innerText.slice(0, 200)).join(" | ") }));
      console.log("DS mic", JSON.stringify(mic));
      t.ok(mic.rec || /Whisper|Gemini|microphone|speech/i.test(mic.toasts + mic.sheet + mic.modal), "the microphone records or says what it needs: " + JSON.stringify(mic).slice(0, 300));
      await d.key("Escape");
      await t.page(() => { for (const b of document.querySelectorAll("#panel-ai .ai-sheet .ai-sheet-head .icon-btn")) b.click(); document.querySelectorAll(".modal-overlay").forEach((m) => { if (m.getBoundingClientRect().height > 0 && m.id !== "custom-confirm-modal") m.querySelector(".modal-btn")?.click(); }); return true; });
      if (await t.page(() => [...document.querySelectorAll("#panel-ai .ai-act-speak")].some((b) => b.offsetParent))) {
        await d.left('[...document.querySelectorAll("#panel-ai .ai-act-speak")].filter((b) => b.offsetParent).pop()');
        await t.sleep(1500);
        const speak = await t.page(() => ({ toasts: [...document.querySelectorAll(".toast")].map((n) => n.textContent).join(" | "), on: [...document.querySelectorAll("#panel-ai .ai-act-speak")].some((b) => b.classList.contains("is-on")) }));
        console.log("DS speak", JSON.stringify(speak));
        t.ok(speak.on || /Piper|voice|Gemini|speak/i.test(speak.toasts), "read aloud speaks or says what it needs: " + JSON.stringify(speak).slice(0, 300));
        await t.page(() => { const b = [...document.querySelectorAll("#panel-ai .ai-act-speak")].find((x) => x.classList.contains("is-on")); b?.click(); return true; });
      }
      for (let i = 0; i < 4 && (await t.page(() => [...document.querySelectorAll(".modal-overlay, .ai-pop, #panel-ai .ai-sheet")].some((m) => m.getBoundingClientRect().height > 0))); i++) { await d.key("Escape"); await t.sleep(300); }
      await d.left('document.querySelector("#panel-ai .ai-agent")');
      t.ok(await until(t, () => /Claude|Codex|Gemini/.test(document.querySelector(".ai-pop")?.innerText || ""), 4000), "the agent button lists other agents: " + (await t.page(() => (document.querySelector(".ai-pop")?.innerText || "").replace(/\s+/g, " ").slice(0, 300))));
      await d.key("Escape");
      await d.left('document.querySelector("#panel-ai .ai-plug")');
      t.ok(await until(t, () => /Ollama[\s\S]*(Install|not installed)/i.test(document.querySelector("#panel-ai .ai-sheet")?.innerText || ""), 6000), "AI connections offers to install Ollama for local models");
      await d.key("Escape");
    },
  },
];
