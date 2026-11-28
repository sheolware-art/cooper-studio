import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FAKE_ACP } from "../fakeacp.mjs";
import { FAKE_MCP } from "./63-mcp.mjs";

const CART = "function total(items) {\n  let sum = 0;\n  for (let i = 1; i < items.length; i++) sum += items[i].price;\n  return sum;\n}\n";

const readLog = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

async function project(t, label) {
  const dir = t.dir(label, { "cart.js": CART, "README.md": "shop\n" });
  await t.page(async (dir) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    app.aiChat.setMode("ask");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.aiReview.acceptAll();
    return true;
  }, dir);
  return dir;
}

async function clean(t) {
  await t.page(async () => {
    app.updateConfig("aiAgent", "");
    app.aiChat.setMode("ask");
    for (const a of app.acp.agents()) await app.acp.remove(a.id, false);
    return true;
  });
}

export default [
  {
    name: "an ACP agent answers in the chat: it reads and changes project files through Cooper, asks with its own options, its thoughts, steps, diff, plan and usage show, the change waits for review, its slash commands and modes come through, and Full control lets it run a terminal",
    async run(t) {
      const dir = await project(t, "acp-chat");
      const bin = t.dir("acp-bin", { "fake-acp.js": FAKE_ACP });
      const log = path.join(bin, "log.jsonl");
      try {
        const r = await t.page(async ({ node, script, log, dir }) => {
          const out = {};
          const q = (s) => [...document.querySelectorAll(s)];
          try {
            const rec = await app.acp.addCustom(JSON.stringify(node) + " " + JSON.stringify(script) + " --log=" + log, "Fake Agent");
            out.rec = { id: rec.id, kind: rec.kind, name: rec.name };
            app.updateConfig("aiAgent", rec.id);
            app.aiChat.open();
            app.aiChat.refreshHead();
            out.pill = document.querySelector("#panel-ai .ai-agent .ai-pill-text")?.textContent;
            out.muted = document.querySelector("#panel-ai .ai-model")?.classList.contains("is-muted");
            const done = app.aiChat.send("fix the cart");
            await __t.until(() => app.aiChat.state().pending === 1, 20000);
            const row = document.querySelector("#panel-ai .ai-acp-tool .ai-approve");
            out.buttons = [...row.querySelectorAll("button")].map((b) => b.textContent + (b.classList.contains("primary") ? "*" : ""));
            out.waiting = row.closest(".ai-tool")?.querySelector(".ai-tool-state")?.textContent;
            [...row.querySelectorAll("button")].find((b) => b.textContent === "Allow").click();
            await done;
            const box = q("#panel-ai .ai-assistant").pop();
            out.text = [...box.querySelectorAll(":scope > .ai-text")].map((x) => x.textContent.trim());
            out.words = app.acp._words("a\\ b 'c\\ d' \"e f\" g\\\"h");
            out.think = box.querySelector(".ai-think .ai-think-text")?.textContent;
            out.tools = [...box.querySelectorAll(".ai-acp-tool")].map((c) => c.querySelector(".ai-tool-name").textContent + " · " + c.querySelector(".ai-tool-what").textContent + " · " + c.querySelector(".ai-tool-state").textContent);
            out.diff = !!box.querySelector(".ai-acp-diff .ai-diff-line.is-add");
            out.plan = [...box.querySelectorAll(".ai-acp-plan-row")].map((x) => x.textContent);
            out.usage = box.querySelector(".ai-usage")?.textContent;
            out.file = await app.fsx.readText(dir + "/cart.js");
            out.pending = app.aiReview.pending().map((p) => p.split("/").pop());
            out.changes = !!document.querySelector("#panel-ai .ai-changes");
            out.commands = app.aiCommands.all().filter((c) => c.agent).map((c) => c.name);
            out.expand = app.aiCommands.expand("/review the last change");
            const s = app.aiChat.acp();
            out.modes = s.modes.availableModes.map((m) => m.id);
            await app.acp.setMode(s, "plan");
            await __t.until(() => s.modes.currentModeId === "plan", 3000);
            out.mode = s.modes.currentModeId;
            app.aiChat.setMode("full");
            await app.aiChat.send("run the tests");
            const box2 = q("#panel-ai .ai-assistant").pop();
            await __t.until(() => /exit 0/.test(box2.querySelector(".ai-acp-term")?.textContent || ""), 3000);
            out.term = box2.querySelector(".ai-acp-term")?.textContent;
            out.text2 = box2.querySelector(":scope > .ai-text")?.textContent.trim();
            const risky = app.aiChat.send("do the risky cleanup");
            await __t.until(() => app.aiChat.state().pending === 1, 20000);
            const rrow = document.querySelector("#panel-ai .ai-approve");
            out.riskNote = rrow.querySelector(".ai-approve-note")?.textContent;
            [...rrow.querySelectorAll("button")].find((b) => b.textContent === "Reject").click();
            await risky;
            out.text3 = q("#panel-ai .ai-assistant").pop().querySelector(":scope > .ai-text")?.textContent.trim();
            await app.aiChat.send("read something outside");
            out.text4 = q("#panel-ai .ai-assistant").pop().querySelector(":scope > .ai-text")?.textContent.trim();
            const slow = app.aiChat.send("a slow job");
            await __t.until(() => /Working slowly/.test(q("#panel-ai .ai-assistant").pop()?.textContent || ""), 10000);
            app.aiChat.stop();
            await slow;
            out.stopped = [...q("#panel-ai .ai-assistant").pop().querySelectorAll(".ai-note")].map((n) => n.textContent);
            out.history = app.aiChat.history().map((m) => m.role + ":" + (typeof m.content === "string" ? m.content : m.content.map((b) => b.text).join(""))).slice(0, 2);
          } catch (e) { out.error = String(e?.stack || e); }
          app.aiChat.setMode("ask");
          return out;
        }, { node: process.execPath, script: path.join(bin, "fake-acp.js"), log, dir }, 120000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.rec, { id: "fake-agent", kind: "custom", name: "Fake Agent" });
        t.eq(r.pill, "Fake Agent");
        t.eq(r.muted, true);
        t.eq(r.buttons, ["Reject", "Always allow", "Allow*"]);
        t.eq(r.waiting, "Waiting for you");
        t.eq(r.text, ["Fixed the loop."]);
        t.eq(r.words, ["a b", "c\\ d", "e f", "g\"h"]);
        t.eq(r.think, "Let me look at the cart.");
        t.eq(r.tools, ["Read · Read cart.js · Done", "Edit · Fix the loop in cart.js · Done"]);
        t.eq(r.diff, true);
        t.eq(r.plan, ["✓ Read cart.js", "✓ Fix the loop"]);
        t.eq(r.usage, "Fake Agent · 12k of 200k context");
        t.ok(r.file.includes("let i = 0"), r.file);
        t.eq(r.pending, ["cart.js"]);
        t.eq(r.changes, true);
        t.eq(r.commands, ["review"]);
        t.eq(r.expand, { name: "review", prompt: "/review the last change", agent: true });
        t.eq(r.modes, ["default", "plan"]);
        t.eq(r.mode, "plan");
        t.eq(r.term, "tests pass\n\n[exit 0]");
        t.eq(r.text2, "Tests said: tests pass");
        t.eq(r.riskNote, "Check it first: it deletes files");
        t.eq(r.text3, "You rejected deleting the build folder.");
        t.ok(/^outside refused: Cooper lets agents use only files inside the project folder/.test(r.text4), r.text4);
        t.ok(r.stopped.includes("Stopped"), JSON.stringify(r.stopped));
        t.eq(r.history, ["user:fix the cart", "assistant:Fixed the loop."]);
        const seen = readLog(log);
        const init = seen.find((x) => x.method === "initialize").params;
        t.eq(init.protocolVersion, 1);
        t.eq(init.clientCapabilities, { fs: { readTextFile: true, writeTextFile: true }, terminal: true });
        t.eq(init.clientInfo.name, "cooper-studio");
        const created = seen.find((x) => x.method === "session/new").params;
        t.eq(created, { cwd: dir, mcpServers: [] });
        t.eq(seen.filter((x) => x.method === "session/new").length, 1, "one session for the whole chat");
        t.ok(seen.some((x) => x.prompt === "fix the cart" || (x.prompt || "").endsWith("fix the cart")), JSON.stringify(seen.filter((x) => x.prompt)));
        t.eq(seen.find((x) => x.part)?.part, "  let sum = 0;");
        t.eq(seen.find((x) => x.permission).permission, { outcome: { outcome: "selected", optionId: "allow" } });
        t.eq(seen.find((x) => x.output).output.output, "tests pass\n");
        t.eq(seen.find((x) => x.risky).risky, { outcome: { outcome: "selected", optionId: "no" } });
        t.ok(seen.some((x) => x.method === "session/cancel") && seen.some((x) => x.cancelledTurn), "Stop sends session/cancel");
        t.ok(seen.some((x) => x.method === "session/set_mode" && x.params.modeId === "plan"));
      } finally {
        await clean(t);
      }
    },
  },
  {
    name: "an ACP agent that needs a sign-in shows its sign-in choices in the chat, and after authenticate the session starts and it answers",
    async run(t) {
      await project(t, "acp-auth");
      const bin = t.dir("acp-auth-bin", { "fake-acp.js": FAKE_ACP });
      const log = path.join(bin, "log.jsonl");
      try {
        const r = await t.page(async ({ node, script, log }) => {
          const out = {};
          try {
            const rec = await app.acp.addCustom(JSON.stringify(node) + " " + JSON.stringify(script) + " --auth --hello=Signed\\ in\\ and\\ ready --log=" + log, "Locked Agent");
            app.updateConfig("aiAgent", rec.id);
            app.aiChat.open();
            const done = app.aiChat.send("hello");
            await __t.until(() => document.querySelector("#panel-ai .ai-acp-auth"), 20000);
            const auth = document.querySelector("#panel-ai .ai-acp-auth");
            out.head = auth.querySelector(".ai-acp-auth-head").textContent;
            out.buttons = [...auth.querySelectorAll("button")].map((b) => b.textContent);
            [...auth.querySelectorAll("button")].find((b) => b.textContent === "Log in to Fake").click();
            await done;
            out.text = [...document.querySelectorAll("#panel-ai .ai-assistant")].pop().querySelector(".ai-text")?.textContent;
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, { node: process.execPath, script: path.join(bin, "fake-acp.js"), log }, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.head, "Locked Agent needs you to sign in");
        t.eq(r.buttons, ["Log in to Fake", "Not now"]);
        t.eq(r.text, "Signed in and ready");
        const methods = readLog(log).filter((x) => x.method).map((x) => x.method + (x.method === "authenticate" ? ":" + x.params.methodId : ""));
        t.eq(methods, ["initialize", "session/new", "authenticate:login", "session/new", "session/prompt"]);
      } finally {
        await clean(t);
      }
    },
  },
  {
    name: "an agent gets the MCP servers you set up in Cooper: by default only those without keys, all of them when you allow it, none when it is off, remote ones only when the agent can use them, and never one that is turned off",
    async run(t) {
      await project(t, "acp-mcp");
      const bin = t.dir("acp-mcp-bin", { "fake-acp.js": FAKE_ACP, "fake-mcp.js": FAKE_MCP });
      const log = path.join(bin, "log.jsonl");
      const log2 = path.join(bin, "log2.jsonl");
      const mcp = path.join(bin, "fake-mcp.js");
      try {
        const r = await t.page(async ({ node, script, mcp, log, log2 }) => {
          const out = {};
          try {
            await app.mcp.put("hens", { command: node, args: [mcp] });
            await app.mcp.put("bare-hens", { command: "node", args: [mcp] });
            await app.mcp.put("secret-hens", { command: node, args: [mcp], env: { HEN_TOKEN: "abc123" } });
            await app.mcp.put("remote", { url: "http://127.0.0.1:9/mcp" });
            await app.mcp.put("remote-key", { url: "http://127.0.0.1:9/mcp", headers: { Authorization: "Bearer xyz" } });
            await app.mcp.put("off-hens", { command: node, args: [mcp], disabled: true });
            const a = await app.acp.addCustom(JSON.stringify(node) + " " + JSON.stringify(script) + " --http-mcp --hello=ok --log=" + log, "Http Agent");
            const b = await app.acp.addCustom(JSON.stringify(node) + " " + JSON.stringify(script) + " --hello=ok --log=" + log2, "Local Agent");
            const ask = async (id, level) => { app.updateConfig("acpShareMcp", level); app.updateConfig("aiAgent", id); app.aiChat.newChat(true); await app.aiChat.send("hello"); };
            await ask(a.id, "safe");
            await ask(a.id, "all");
            await ask(a.id, "off");
            await ask(b.id, "all");
            app.updateConfig("acpShareMcp", "all");
            app.addons.show("acp-none");
            await __t.until(() => document.querySelector("#panel-addons .acp-share-select"), 10000);
            out.select = document.querySelector("#panel-addons .acp-share-select").value;
            out.options = [...document.querySelectorAll("#panel-addons .acp-share-select option")].map((o) => o.value);
          } catch (e) { out.error = String(e?.stack || e); }
          app.updateConfig("acpShareMcp", "safe");
          for (const n of ["hens", "bare-hens", "secret-hens", "remote", "remote-key", "off-hens"]) await app.mcp.drop(n).catch(() => {});
          return out;
        }, { node: process.execPath, script: path.join(bin, "fake-acp.js"), mcp, log, log2 }, 90000);
        t.eq(r.error, undefined, JSON.stringify(r));
        const news = readLog(log).filter((x) => x.method === "session/new").map((x) => x.params.mcpServers);
        t.eq(news.length, 3, JSON.stringify(news));
        t.eq(news[0].map((x) => x.name), ["hens", "bare-hens", "remote"], "safe: only servers without keys or tokens");
        t.eq(news[0][0], { name: "hens", command: process.execPath, args: [mcp], env: [] });
        t.ok(/^\/.*\/node$/.test(news[0][1].command), "a bare command is given with its full path: " + news[0][1].command);
        t.eq(news[0][2], { type: "http", name: "remote", url: "http://127.0.0.1:9/mcp", headers: [] });
        t.eq(news[1].map((x) => x.name), ["hens", "bare-hens", "secret-hens", "remote", "remote-key"], "all: every server that is on");
        t.eq(news[1].find((x) => x.name === "secret-hens").env, [{ name: "HEN_TOKEN", value: "abc123" }]);
        t.eq(news[1].find((x) => x.name === "remote-key").headers, [{ name: "Authorization", value: "Bearer xyz" }]);
        t.eq(news[2], [], "off: none");
        t.eq(readLog(log2).filter((x) => x.method === "session/new").map((x) => x.params.mcpServers.map((s) => s.name)), [["hens", "bare-hens", "secret-hens"]], "an agent without remote MCP support gets only the local ones");
        t.eq(r.select, "all");
        t.eq(r.options, ["safe", "all", "off"]);
      } finally {
        await clean(t);
      }
    },
  },
  {
    name: "a saved agent chat goes on in the agent's own session after the agent restarts: it is loaded quietly or resumed, the next answer continues there, and an agent that can do neither starts fresh and says so",
    async run(t) {
      await project(t, "acp-resume");
      const bin = t.dir("acp-resume-bin", { "fake-acp.js": FAKE_ACP });
      const logs = { load: path.join(bin, "load.jsonl"), resume: path.join(bin, "resume.jsonl"), none: path.join(bin, "none.jsonl") };
      try {
        const r = await t.page(async ({ node, script, logs }) => {
          const out = {};
          try {
            for (const [kind, flag] of [["load", "--load"], ["resume", "--resume"], ["none", ""]]) {
              const a = await app.acp.addCustom(JSON.stringify(node) + " " + JSON.stringify(script) + " " + flag + " --hello=Answer\\ from\\ " + kind + " --log=" + logs[kind], "Agent " + kind);
              app.updateConfig("aiAgent", a.id);
              app.aiChat.newChat(true);
              await app.aiChat.send("first question");
              const id = app.aiChat.chatId();
              await app.aiChat.saved();
              app.aiChat.newChat(true);
              app.acp.stop(a.id);
              app.updateConfig("aiAgent", "");
              await app.aiChat.loadChat(id);
              const pill = app.config.aiAgent;
              await app.aiChat.send("second question");
              const boxes = [...document.querySelectorAll("#panel-ai .ai-assistant")];
              out[kind] = { pill: pill === a.id, boxes: boxes.length, last: boxes.at(-1)?.querySelector(":scope > .ai-text")?.textContent, notes: [...boxes.at(-1).querySelectorAll(".ai-note")].map((n) => n.textContent), replayed: document.querySelector("#panel-ai").textContent.includes("Replayed answer") };
            }
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, { node: process.execPath, script: path.join(bin, "fake-acp.js"), logs }, 120000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.load, { pill: true, boxes: 2, last: "Answer from load", notes: [], replayed: false });
        t.eq(r.resume, { pill: true, boxes: 2, last: "Answer from resume", notes: [], replayed: false });
        t.eq(r.none.boxes, 2);
        t.eq(r.none.last, "Answer from none");
        t.ok(r.none.notes.some((n) => /cannot go back to its earlier session of this chat, so it starts fresh/.test(n)), JSON.stringify(r.none.notes));
        const methods = (kind) => readLog(logs[kind]).filter((x) => x.method).map((x) => x.method + (x.method === "session/load" || x.method === "session/resume" ? ":" + x.params.sessionId : ""));
        t.eq(methods("load"), ["initialize", "session/new", "session/prompt", "initialize", "session/load:s1", "session/prompt"]);
        t.eq(methods("resume"), ["initialize", "session/new", "session/prompt", "initialize", "session/resume:s1", "session/prompt"]);
        t.eq(methods("none"), ["initialize", "session/new", "session/prompt", "initialize", "session/new", "session/prompt"]);
      } finally {
        await clean(t);
      }
    },
  },
  {
    name: "Add-ons → Agents lists the ACP registry, installs a binary agent after checking its SHA-256, refuses a damaged download, marks agents with no build for this computer, and the installed agent answers in the chat",
    needs: ["tar"],
    async run(t) {
      if (process.platform !== "linux" || process.arch !== "x64") t.skip("Linux x64 test archive");
      await project(t, "acp-reg");
      const stage = t.dir("acp-stage", { "fake-agent/fake-acp.js": FAKE_ACP, "fake-agent/run.sh": "#!/bin/sh\nexec " + JSON.stringify(process.execPath) + " \"$(dirname \"$0\")/fake-acp.js\" \"$@\"\n" });
      fs.chmodSync(path.join(stage, "fake-agent/run.sh"), 0o755);
      const archive = path.join(t.downloads, "fake-agent-2.0.0-linux-x64.tar.gz");
      t.sh("tar", ["-czf", archive, "-C", stage, "fake-agent"], stage);
      const sha = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
      const entry = (id, name, extra) => ({ id, name, version: "2.0.0", description: name + " for tests", authors: ["Tests"], license: "MIT", ...extra });
      fs.writeFileSync(path.join(t.downloads, "acp-registry.json"), JSON.stringify({ version: "1.0.0", agents: [
        entry("fake-bin", "Fake Binary Agent", { distribution: { binary: { "linux-x86_64": { archive: t.downloadsUrl + "/fake-agent-2.0.0-linux-x64.tar.gz", cmd: "./fake-agent/run.sh", args: ["--hello=Hello from the binary agent"], sha256: sha } } } }),
        entry("fake-bad", "Damaged Agent", { distribution: { binary: { "linux-x86_64": { archive: t.downloadsUrl + "/fake-agent-2.0.0-linux-x64.tar.gz", cmd: "./fake-agent/run.sh", sha256: "0".repeat(64) } } } }),
        entry("mac-only", "Mac Only Agent", { distribution: { binary: { "darwin-aarch64": { archive: "https://example.com/a.tar.gz", cmd: "./a" } } } }),
        entry("npx-agent", "Npx Agent", { distribution: { npx: { package: "@tests/npx-agent@2.0.0", args: ["--acp"] } } }),
      ], extensions: [] }));
      try {
        const r = await t.page(async () => {
          const out = {};
          const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="' + id + '"]');
          try {
            app.addons.show("acp-none");
            await __t.until(() => [...document.querySelectorAll("#panel-addons .ext-bar button")].some((b) => b.textContent === "Browse agents"), 10000);
            [...document.querySelectorAll("#panel-addons .ext-bar button")].find((b) => b.textContent === "Browse agents").click();
            await __t.until(() => card("acp-reg-fake-bin"), 10000);
            const show = (id) => card(id).querySelector(".ai-card-status").textContent + " | " + [...card(id).querySelectorAll("button")].map((b) => b.textContent + (b.disabled ? " (off)" : "")).join(",");
            out.list = ["fake-bin", "fake-bad", "mac-only", "npx-agent"].map((id) => id + ": " + show("acp-reg-" + id));
            [...card("acp-reg-fake-bin").querySelectorAll("button")].find((b) => b.textContent === "Install").click();
            await __t.until(() => app.acp.agents().some((a) => a.id === "fake-bin"), 20000);
            await __t.until(() => /Installed/.test(card("acp-reg-fake-bin")?.textContent || ""), 5000);
            out.after = show("acp-reg-fake-bin");
            const rec = app.acp.agents().find((a) => a.id === "fake-bin");
            out.rec = { kind: rec.kind, version: rec.version, command: rec.command.endsWith("/fake-bin/2.0.0/fake-agent/run.sh") };
            out.bad = await app.acp.install("fake-bad", { quiet: true }).then(() => "installed", (e) => String(e?.message || e));
            out.installed = app.acp.agents().map((a) => a.id);
            app.updateConfig("aiAgent", "fake-bin");
            app.aiChat.open();
            app.aiChat.newChat(true);
            await app.aiChat.send("hello");
            out.text = [...document.querySelectorAll("#panel-ai .ai-assistant")].pop().querySelector(".ai-text")?.textContent;
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, null, 90000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.list, [
          "fake-bin: Runs with binary | Install",
          "fake-bad: Runs with binary | Install",
          "mac-only: No build for this computer | Not available (off)",
          "npx-agent: Runs with npx | Install",
        ]);
        t.eq(r.after, "Runs with binary | Installed (off)");
        t.eq(r.rec, { kind: "binary", version: "2.0.0", command: true });
        t.eq(r.bad, "The download was damaged: its SHA-256 does not match the registry. Try again");
        t.eq(r.installed, ["fake-bin"]);
        t.eq(r.text, "Hello from the binary agent");
      } finally {
        await clean(t);
      }
    },
  },
];
