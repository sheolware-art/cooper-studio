import path from "node:path";
import { reply } from "../fakeai.mjs";

async function fresh(t, dir, mode = "ask") {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.aiChat.open();
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

const toolResult = (t, i) => t.ai.claudeRequests()[i].body.messages.at(-1).content[0];

export default [
  {
    name: "the assistant reads the terminal: tabs, commands, output and exit codes",
    async run(t) {
      const dir = t.dir("readterm", {});
      await fresh(t, dir, "full");
      t.ai.state.claude.push({ blocks: [reply.tool("read_terminal", {})] }, { blocks: [reply.text("It exited with 4.")] });
      await t.page(async (dir) => {
        await app.runCommand("echo cooper-term-out; exit 4", { cwd: dir });
        await __t.until(() => [...document.querySelectorAll(".term-card.is-fail .term-card-cmd")].some((c) => /cooper-term-out/.test(c.textContent)) && !(app.terminalSessions() || []).some((x) => x.running), 15000);
        await app.aiChat.send("what did the terminal print?");
        app.aiChat.setMode("ask");
        return true;
      }, dir, 40000);
      const r = toolResult(t, 1);
      t.ok(!r.is_error, JSON.stringify(r));
      t.ok(/^Tabs: \d+ ".*← shown below/.test(r.content), r.content);
      t.ok(/\$ echo cooper-term-out; exit 4 {3}\[[^\]]*4[^\]]*\]\ncooper-term-out/.test(r.content), r.content);
    },
  },
  {
    name: "the assistant reads and changes settings, but not its own permissions",
    async run(t) {
      const dir = t.dir("settings", {});
      await fresh(t, dir, "full");
      t.ai.state.claude.push(
        { blocks: [reply.tool("get_settings", { filter: "fontsize" })] },
        { blocks: [reply.tool("set_setting", { key: "fontSize", value: 17 }), reply.tool("set_setting", { key: "aiMode", value: "full" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async () => {
        const before = app.config.fontSize;
        await app.aiChat.send("make the font 17");
        const now = app.config.fontSize;
        app.updateConfig("fontSize", before);
        app.aiChat.setMode("ask");
        return { now };
      }, null, 30000);
      t.eq(r.now, 17);
      t.ok(/"fontSize": \d+/.test(toolResult(t, 1).content), toolResult(t, 1).content);
      const results = t.ai.claudeRequests()[2].body.messages.at(-1).content;
      t.eq(results[0].content, "fontSize is now 17");
      t.eq(results[1].is_error, true);
      t.ok(/can only be changed by the user/.test(results[1].content), results[1].content);
    },
  },
  {
    name: "an approval can be answered by voice",
    async run(t) {
      const dir = t.dir("voiceok", {});
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "echo approved-by-voice" })] }, { blocks: [reply.text("ran it")] },
        { blocks: [reply.tool("run_command", { command: "echo nope" })] }, { blocks: [reply.text("skipped")] },
        { blocks: [reply.tool("run_command", { command: "echo all-one" })] }, { blocks: [reply.tool("run_command", { command: "echo all-two" })] }, { blocks: [reply.text("both")] },
        { blocks: [reply.tool("run_command", { command: "echo nope-two" })] }, { blocks: [reply.text("skipped again")] },
      );
      const r = await t.page(async () => {
        const V = app.aiVoice;
        const keep = { recording: V.recording, stop: V.stop };
        const say = async (words) => {
          V.recording = () => true;
          V.stop = async () => words;
          try { document.querySelector("#panel-ai .ai-mic").click(); await __t.sleep(300); }
          finally { V.recording = keep.recording; V.stop = keep.stop; }
        };
        const first = app.aiChat.send("run it");
        await __t.until(() => app.aiChat.state().pending === 1, 15000);
        await say("Evet.");
        await first;
        const second = app.aiChat.send("run another");
        await __t.until(() => app.aiChat.state().pending === 1, 15000);
        await say("Hayır!");
        await second;
        const third = app.aiChat.send("run two");
        await __t.until(() => app.aiChat.state().pending === 1, 15000);
        await say("Hepsine evet.");
        await __t.until(() => !app.aiChat.state().busy || app.aiChat.state().pending, 8000);
        if (app.aiChat.state().pending) return { stuck: "third", toasts: __t.toasts(), input: document.querySelector("#panel-ai .ai-textarea").value, st: app.aiChat.state(), log: document.querySelector("#panel-ai .ai-log")?.textContent?.slice(-300) };
        await third;
        const fourth = app.aiChat.send("run one more");
        await __t.until(() => app.aiChat.state().pending === 1, 15000);
        await say("İptal.");
        await fourth;
        return { input: document.querySelector("#panel-ai .ai-textarea").value, outs: [...document.querySelectorAll("#panel-ai .ai-out")].map((x) => x.textContent.trim()) };
      }, null, 40000);
      t.ok(!r.stuck, JSON.stringify(r));
      t.eq(r.outs, ["approved-by-voice", "all-one", "all-two"]);
      t.eq(r.input, "");
      t.ok(/declined/.test(t.ai.claudeRequests()[3].body.messages.at(-1).content[0].content), "declined");
    },
  },
  {
    name: "when the project is Cooper itself the assistant is told how its own code works",
    async run(t) {
      const dir = t.dir("self", { "src-tauri/tauri.conf.json": '{\n  "productName": "Cooper Studio"\n}\n', "src/main.js": "" });
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.text("ok")] });
      await t.page(async () => { await app.aiChat.send("hi"); return true; }, null, 20000);
      const system = t.ai.claudeRequests()[0].body.system[0].text;
      t.ok(/This project is Cooper Studio itself/.test(system) && /never stop or kill the running app/.test(system), system.slice(-600));
    },
  },
];
