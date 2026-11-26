import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const HOOKS = {
  version: 1,
  hooks: {
    beforeSubmitPrompt: [{ command: "sh hooks/prompt.sh" }],
    beforeShellExecution: [{ command: "sh hooks/shell.sh" }],
    beforeReadFile: [{ command: "sh hooks/read.sh" }],
    afterFileEdit: [{ command: "sh hooks/format.sh", matcher: "\\.txt$" }],
    stop: [{ command: "sh hooks/stop.sh" }],
  },
};

const FILES = {
  ".cursor/hooks.json": JSON.stringify(HOOKS, null, 2),
  "hooks/prompt.sh": 'input=$(cat)\ncase "$input" in\n  *password*) echo \'{"continue": false, "userMessage": "Do not paste passwords into the chat"}\' ;;\n  *) echo \'{"continue": true}\' ;;\nesac\n',
  "hooks/shell.sh": 'input=$(cat)\nprintf \'%s\\n\' "$input" >> shell.log\ncase "$input" in\n  *"rm -rf"*) echo \'{"permission": "deny", "userMessage": "No rm -rf in this project", "agentMessage": "rm -rf is not allowed here; delete files one at a time."}\' ;;\n  *"git push"*) echo \'{"permission": "ask", "userMessage": "Pushing shares the code"}\' ;;\n  *) echo \'{"permission": "allow"}\' ;;\nesac\n',
  "hooks/read.sh": 'input=$(cat)\ncase "$input" in\n  *private.txt*) echo "private.txt is off limits" >&2; exit 2 ;;\nesac\n',
  "hooks/format.sh": 'input=$(cat)\nfile=$(printf \'%s\' "$input" | sed -n \'s/.*"file_path":"\\([^"]*\\)".*/\\1/p\')\ntr a-z A-Z < "$file" > "$file.tmp" && mv "$file.tmp" "$file"\n',
  "hooks/stop.sh": 'input=$(cat)\nprintf \'%s\\n\' "$input" >> stop.log\nif [ ! -f followed ]; then touch followed; echo \'{"followup_message": "Now say done"}\'; fi\n',
  "private.txt": "the code is 1234\n",
  "notes.txt": "old\n",
};

async function fresh(t, dir) {
  await t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode("full");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", false);
    app.aiHooks.forget();
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

const results = (t) => t.ai.claudeRequests().map((r) => {
  const last = r.body.messages.at(-1).content;
  const res = Array.isArray(last) ? last.find((b) => b.type === "tool_result") : null;
  return res ? String(typeof res.content === "string" ? res.content : JSON.stringify(res.content)) : "";
});

export default [
  {
    name: "hooks from .cursor/hooks.json: a prompt hook stops a message, a shell hook denies rm -rf and asks before git push, a read hook (exit 2) keeps a file out, a formatter runs after edits, and a stop hook sends a follow-up",
    async run(t) {
      const dir = t.dir("hooks", FILES);
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("run_command", { command: "rm -rf build" })] },
        { blocks: [reply.tool("read_file", { path: "private.txt" })] },
        { blocks: [reply.tool("write_file", { path: "notes.txt", content: "new words\n" })] },
        { blocks: [reply.tool("run_command", { command: "echo hi" })] },
        { blocks: [reply.tool("run_command", { command: "git push origin main" })] },
        { blocks: [reply.text("All done.")] },
        { blocks: [reply.text("done")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          app.aiChat.open();
          app.aiChat.newChat(true);
          out.summary = !!(await __t.until(() => /5 hooks/.test(document.querySelector("#panel-ai .ai-empty-rules")?.textContent || ""), 5000));
          out.blocked = await app.aiChat.send("my password is hunter2");
          out.blockedToast = __t.toasts().some((x) => /Do not paste passwords/.test(x));
          out.messagesAfterBlock = app.aiChat.state().messages;
          const sending = app.aiChat.send("tidy up the project");
          out.asked = !!(await __t.until(() => document.querySelector("#panel-ai .ai-tool.is-wait"), 15000));
          out.askNote = [...document.querySelectorAll("#panel-ai .ai-tool .ai-note")].map((n) => n.textContent).find((x) => /hook/.test(x)) || "";
          [...document.querySelectorAll("#panel-ai .ai-tool.is-wait button")].find((b) => /Decline|No/i.test(b.textContent))?.click();
          await sending;
          out.blockedCard = [...document.querySelectorAll("#panel-ai .ai-tool")].map((c) => c.querySelector(".ai-tool-err")?.textContent || "").find((x) => /hook/.test(x)) || "";
          out.followed = !!(await __t.until(() => app.aiChat.state().messages >= 14 && !app.aiChat.state().busy, 10000));
          out.notes = await app.fsx.readText(app.explorer.root() + "/notes.txt");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.summary, true);
      t.eq(r.blocked, false);
      t.eq(r.messagesAfterBlock, 0);
      t.eq(r.blockedToast, true);
      const res = results(t);
      t.ok(/rm -rf is not allowed here/.test(res[1]), "shell hook denied: " + res[1]);
      t.ok(/private\.txt is off limits/.test(res[2]) && !/1234/.test(res[2]), "read hook kept the file out: " + res[2]);
      t.ok(/A project hook changed the file after your edit/.test(res[3]), res[3]);
      t.ok(/^exit code 0/.test(res[4]) && /hi/.test(res[4]), res[4]);
      t.eq(r.asked, true);
      t.ok(/Pushing shares the code/.test(r.askNote), r.askNote);
      t.ok(/declined/.test(res[5]), res[5]);
      t.ok(/Blocked by a project hook: No rm -rf in this project/.test(r.blockedCard), r.blockedCard);
      t.eq(r.notes, "NEW WORDS\n");
      t.eq(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "NEW WORDS\n");
      t.eq(r.followed, true);
      const last = t.ai.claudeRequests().at(-1).body.messages.at(-1).content;
      t.ok(JSON.stringify(last).includes("Now say done"), JSON.stringify(last));
      const shellLog = fs.readFileSync(path.join(dir, "shell.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      t.eq(shellLog.map((x) => x.command), ["rm -rf build", "echo hi", "git push origin main"]);
      t.eq(shellLog[0].hook_event_name, "beforeShellExecution");
      t.eq(shellLog[0].workspace_roots, [dir]);
      const stopLog = fs.readFileSync(path.join(dir, "stop.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      t.eq(stopLog.map((x) => x.status), ["completed", "completed"]);
    },
  },
];
