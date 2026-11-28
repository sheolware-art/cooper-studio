import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

// Each test sets the key itself, so it also passes when it runs on its own.
async function fresh(t, dir) {
  await t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    if (app.explorer.isSplit()) app.explorer.joinGroups();
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.updateConfig("aiProvider", "claude");
    app.updateConfig("aiModel", "claude-opus-5-5");
    app.updateConfig("aiMode", "ask");
    app.aiChat.newChat(true);
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

export default [
  {
    name: "the Claude API key is checked before it is saved",
    async run(t) {
      const r = await t.page(async (good) => {
        app.aiChat.keyDialog();
        await __t.until(() => document.querySelector(".gh-modal .gh-token"), 3000);
        const field = document.querySelector(".gh-modal .gh-token");
        const ok = document.querySelector(".gh-modal .modal-btn.primary");
        field.value = "sk-ant-wrong-key";
        ok.click();
        await __t.until(() => document.querySelector(".gh-modal .gh-error")?.textContent, 15000);
        const wrong = document.querySelector(".gh-modal .gh-error").textContent;
        const before = (await app.ai.keyStatus()).set;
        field.value = good;
        ok.click();
        await __t.until(() => !document.querySelector(".gh-modal"), 15000);
        const after = await app.ai.keyStatus();
        return { wrong, before, after, type: field.type };
      }, t.ai.key, 40000);
      t.ok(/did not accept/.test(r.wrong), r.wrong);
      t.eq(r.before, false);
      t.eq(r.after, { set: true, store: "file" });
      t.eq(r.type, "password");
    },
  },
  {
    name: "a chat message streams back and the request follows the Claude API defaults",
    async run(t) {
      const dir = t.dir("chat", { "a.js": "const a = 1;\n" });
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.think("short plan"), reply.text("Hello **there**, here is `code`:\n\n```js\nlet x = 2;\n```\n")] });
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/a.js");
        await app.aiChat.send("hi there");
        const log = document.querySelector("#panel-ai .ai-log");
        return {
          user: log.querySelector(".ai-user .ai-bubble")?.textContent,
          strong: log.querySelector(".ai-text strong")?.textContent,
          code: log.querySelector(".ai-code pre")?.textContent,
          think: log.querySelector(".ai-think-text")?.textContent,
          usage: log.querySelector(".ai-usage")?.textContent,
          open: document.getElementById("right-panel").dataset.view,
          history: app.aiChat.history(),
        };
      }, dir, 40000);
      t.eq(r.user, "hi there");
      t.eq(r.strong, "there");
      t.eq(r.code, "let x = 2;");
      t.eq(r.think, "short plan");
      t.ok(/claude-opus-5-5 · /.test(r.usage), r.usage);
      t.eq(r.open, "ai");
      const req = t.ai.claudeRequests()[0];
      t.eq(req.body.model, "claude-opus-5-5");
      t.eq(req.body.stream, true);
      t.eq(req.body.fallbacks, "default");
      t.eq(req.headers["anthropic-beta"], "server-side-fallback-2026-07-01");
      t.eq(req.headers["anthropic-version"], "2023-06-01");
      t.eq(req.body.thinking, { type: "adaptive", display: "summarized" });
      t.eq(req.body.cache_control, { type: "ephemeral" });
      t.ok(req.body.tools.length >= 10 && req.body.tools.every((x) => x.eager_input_streaming === true), "tools");
      t.ok(req.body.messages[0].content[0].text.includes("Active file: a.js"), JSON.stringify(req.body.messages[0]));
      t.eq(r.history[1].content[0], { type: "thinking", thinking: "short plan", signature: r.history[1].content[0].signature });
    },
  },
  {
    name: "in Ask first mode an edit waits for approval, then changes the file and the history stays valid",
    async run(t) {
      const dir = t.dir("edit", { "calc.py": "def add(a, b):\n    return a - b\n" });
      await fresh(t, dir);
      const read = reply.tool("read_file", { path: "calc.py" });
      const edit = reply.tool("edit_file", { path: "calc.py", old_str: "return a - b", new_str: "return a + b" });
      t.ai.state.claude.push(
        { blocks: [reply.think("look first", "sig-one"), reply.text("Let me look."), read] },
        { blocks: [edit] },
        { blocks: [reply.text("Fixed the sign.")] },
      );
      const r = await t.page(async (dir) => {
        const done = app.aiChat.send("fix add");
        await __t.until(() => app.aiChat.state().pending === 1, 20000);
        const diff = [...document.querySelectorAll("#panel-ai .ai-diff-line")].map((l) => l.className.includes("is-add") ? "+" + l.lastChild.textContent : l.className.includes("is-del") ? "-" + l.lastChild.textContent : null).filter(Boolean);
        const before = await app.fsx.readText(dir + "/calc.py");
        document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
        await done;
        return { diff, before, after: await app.fsx.readText(dir + "/calc.py"), last: [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent, changes: document.querySelector("#panel-ai .ai-changes-title")?.textContent };
      }, dir, 40000);
      t.eq(r.before, "def add(a, b):\n    return a - b\n");
      t.eq(r.after, "def add(a, b):\n    return a + b\n");
      t.eq(r.diff, ["-    return a - b", "+    return a + b"]);
      t.eq(r.last, "Fixed the sign.");
      t.eq(r.changes, "Changed 1 file");
      const reqs = t.ai.claudeRequests();
      t.eq(reqs.length, 3);
      const second = reqs[1].body.messages;
      t.eq(second[1].content[0], { type: "thinking", thinking: "look first", signature: "sig-one" });
      t.eq(second[2].content[0].type, "tool_result");
      t.ok(second[2].content[0].content.includes("2\t    return a - b"), second[2].content[0].content);
      const third = reqs[2].body.messages;
      t.eq(third[4].content[0].tool_use_id, edit.id);
      t.ok(!third[4].content[0].is_error, JSON.stringify(third[4]));
    },
  },
  {
    name: "a declined command is reported to Claude, and Full control runs commands on its own",
    async run(t) {
      const dir = t.dir("cmd", { "x.txt": "x\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "echo nope" })] },
        { blocks: [reply.text("Okay, I will not run it.")] },
      );
      await t.page(async () => {
        const done = app.aiChat.send("run something");
        await __t.until(() => app.aiChat.state().pending === 1, 20000);
        document.querySelector("#panel-ai .ai-approve .modal-btn:not(.primary)").click();
        await done;
        return true;
      }, null, 40000);
      const declined = t.ai.claudeRequests()[1].body.messages[2].content[0];
      t.eq(declined.is_error, true);
      t.ok(/declined/.test(declined.content), declined.content);

      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "echo cooper-$((40+2)); pwd" })] },
        { blocks: [reply.text("It printed cooper-42.")] },
      );
      const r = await t.page(async () => {
        app.aiChat.setMode("full");
        app.aiChat.newChat(true);
        await app.aiChat.send("run it");
        const out = document.querySelector("#panel-ai .ai-out")?.textContent;
        app.aiChat.setMode("ask");
        return { out, pending: app.aiChat.state().pending };
      }, null, 40000);
      const result = t.ai.claudeRequests()[1].body.messages[2].content[0];
      t.ok(result.content.startsWith("exit code 0"), result.content);
      t.ok(result.content.includes("cooper-42") && result.content.includes(dir), result.content);
      t.ok(r.out.includes("cooper-42"), r.out);
    },
  },
  {
    name: "secret files are protected and a broken edit is sent back as an error",
    async run(t) {
      const dir = t.dir("secret", { ".env": "TOKEN=abc\n", "a.txt": "one\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("read_file", { path: ".env" }), reply.tool("edit_file", { path: "a.txt", old_str: "missing", new_str: "x" })] },
        { blocks: [reply.text("ok")] },
      );
      await t.page(async () => { await app.aiChat.send("read the env"); return true; }, null, 40000);
      const results = t.ai.claudeRequests()[1].body.messages[2].content;
      t.eq(results.length, 2);
      t.eq(results[0].is_error, true);
      t.ok(/protected/.test(results[0].content) && !results[0].content.includes("abc"), results[0].content);
      t.eq(results[1].is_error, true);
      t.ok(/not found/.test(results[1].content), results[1].content);
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\n");
    },
  },
  {
    name: "Stop ends a running answer and the next message still works",
    async run(t) {
      const dir = t.dir("stop", {});
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("x".repeat(4000))], delay: 30 }, { blocks: [reply.text("second answer")] });
      const r = await t.page(async () => {
        const done = app.aiChat.send("long one");
        await __t.until(() => document.querySelector("#panel-ai .ai-assistant .ai-text")?.textContent.length > 20, 15000);
        app.aiChat.stop();
        await done;
        const stopped = { busy: app.aiChat.state().busy, note: [...document.querySelectorAll("#panel-ai .ai-note")].map((n) => n.textContent) };
        await app.aiChat.send("again");
        return { stopped, last: [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent, history: app.aiChat.history().map((m) => m.role) };
      }, null, 40000);
      t.eq(r.stopped.busy, false);
      t.ok(r.stopped.note.includes("Stopped"), JSON.stringify(r.stopped.note));
      t.eq(r.last, "second answer");
      t.eq(r.history, ["user", "user", "assistant"]);
    },
  },
  {
    name: "Ollama works as a local provider with tool calls",
    async run(t) {
      const dir = t.dir("ollama", {});
      await fresh(t, dir);
      t.ai.state.ollama.push(
        { content: "Creating it.", tool_calls: [{ function: { name: "write_file", arguments: { path: "notes/hello.md", content: "# Hello\n" } } }] },
        { content: "Done, hello.md is there." },
      );
      const r = await t.page(async (url) => {
        app.updateConfig("aiProvider", "ollama");
        app.updateConfig("ollamaUrl", url);
        app.updateConfig("ollamaModel", "qwen-test:latest");
        app.aiChat.setMode("edits");
        app.aiChat.newChat(true);
        await app.aiChat.send("make a hello note");
        const out = { label: document.querySelector("#panel-ai .ai-model .ai-pill-text").textContent, last: [...document.querySelectorAll("#panel-ai .ai-assistant .ai-text")].pop()?.textContent };
        const models = await app.ai.ollamaModels(url);
        app.updateConfig("aiProvider", "claude");
        app.aiChat.setMode("ask");
        return { ...out, models };
      }, t.ai.url, 40000);
      t.eq(fs.readFileSync(path.join(dir, "notes", "hello.md"), "utf8"), "# Hello\n");
      t.eq(r.last, "Done, hello.md is there.");
      t.eq(r.label, "Ollama · qwen-test");
      t.eq(r.models.map((m) => m.name), ["qwen-test:latest"]);
      const second = t.ai.ollamaRequests()[1].body;
      t.eq(second.messages[0].role, "system");
      t.eq(second.messages.at(-1).role, "tool");
      t.ok(second.messages.at(-1).content.startsWith("Created notes/hello.md"), second.messages.at(-1).content);
      t.eq(second.tools[0].type, "function");
    },
  },
  {
    name: "the git panel writes a commit message from the staged diff",
    async run(t) {
      const dir = t.dir("commit", { "a.txt": "a\n" });
      t.sh("git", ["init", "-q"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-qm", "first"], dir);
      fs.writeFileSync(path.join(dir, "a.txt"), "a\nb\n");
      t.sh("git", ["add", "a.txt"], dir);
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("Add a second line to a.txt")] });
      const r = await t.page(async () => {
        const left = document.getElementById("left-panel");
        if (!(left.classList.contains("open") && left.dataset.view === "git")) ui.togglePanel("git");
        await __t.until(() => document.querySelector("#panel-git .scm-ai"), 8000);
        document.querySelector("#panel-git .scm-ai").click();
        await __t.until(() => document.getElementById("scm-message")?.value === "Add a second line to a.txt", 15000);
        return document.getElementById("scm-message").value;
      }, null, 40000);
      t.eq(r, "Add a second line to a.txt");
      const req = t.ai.claudeRequests()[0].body;
      t.eq(req.tools, undefined);
      t.ok(req.messages[0].content.includes("+b"), req.messages[0].content);
    },
  },
  {
    name: "Shift+Enter adds a line, Enter sends, and the button shows Send / Stop / Waiting at one fixed width, and Stop cuts the answer short",
    async run(t) {
      const dir = t.dir("input", { "n.txt": "one\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.text("x".repeat(600))], delay: 25 },
        { blocks: [reply.tool("write_file", { path: "n.txt", content: "two\n" })] },
        { blocks: [reply.text("done")] },
      );
      const r = await t.page(async () => {
        const input = document.querySelector("#panel-ai .ai-textarea");
        const btn = document.querySelector("#panel-ai .ai-send");
        const key = (init) => input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
        const label = () => btn.textContent;
        const out = { empty: { label: label(), disabled: btn.disabled } };
        input.focus();
        out.fits = input.scrollHeight <= input.clientHeight + 1 && input.scrollTop === 0;
        input.value = "first line";
        input.dispatchEvent(new Event("input"));
        out.typed = { label: label(), disabled: btn.disabled };
        const enter = key({ key: "Enter", shiftKey: true });
        out.enterSent = app.aiChat.state().messages;
        out.enterDefault = enter;
        key({ key: "Enter" });
        await __t.until(() => label() === "Stop", 5000);
        out.busy = { label: label(), blink: btn.classList.contains("is-busy"), icon: !!btn.querySelector("svg"), title: btn.title, cleared: input.value };
        await __t.until(() => /xxxxxxx/.test(document.querySelector("#panel-ai .ai-log")?.textContent || ""), 5000);
        const started = Date.now();
        btn.click();
        await __t.until(() => !app.aiChat.state().busy, 5000);
        out.stopped = { quick: Date.now() - started < 2500, cut: (document.querySelector("#panel-ai .ai-log")?.textContent.match(/x/g) || []).length < 600 };
        out.after = label();
        const done = app.aiChat.send("rewrite n.txt");
        await __t.until(() => app.aiChat.state().pending === 1, 15000);
        out.wait = label();
        app.aiChat.approveAll();
        await done;
        out.end = label();
        return out;
      }, null, 40000);
      t.eq(r.empty, { label: "Send", disabled: true });
      t.eq(r.fits, true);
      t.eq(r.typed, { label: "Send", disabled: false });
      t.eq(r.enterSent, 0);
      t.eq(r.enterDefault, true);
      t.eq(r.busy, { label: "Stop", blink: true, icon: true, title: "Stop the answer (Esc)", cleared: "" });
      t.eq(r.stopped, { quick: true, cut: true });
      t.eq(r.after, "Send");
      t.eq(r.wait, "Waiting");
      t.eq(r.end, "Send");
    },
  },
  {
    name: "the editor menu and problems panel offer the assistant",
    async run(t) {
      const dir = t.dir("menu", { "m.js": "let a = 1;\n" });
      await fresh(t, dir);
      const r = await t.page(async (dir) => {
        await app.openFile(dir + "/m.js");
        return app.editorMenu.items().filter(Boolean);
      }, dir);
      for (const l of ["Ask AI…", "Explain with AI", "Fix with AI"]) t.ok(r.includes(l), l);
    },
  },
];
