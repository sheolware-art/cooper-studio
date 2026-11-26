import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const PROJECT = {
  "package.json": JSON.stringify({ name: "answer", scripts: { lint: "node lint.js", test: "node test.js" } }, null, 2) + "\n",
  "lint.js": "console.log('lint ok');\n",
  "test.js": "const v = require('fs').readFileSync('value.txt', 'utf8').trim();\nif (v !== '42') { console.error('expected 42, got ' + v); process.exit(1); }\nconsole.log('all good');\n",
  "value.txt": "0\n",
};

async function fresh(t, dir, verify = true) {
  await t.page(async ({ dir, key, verify }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode("full");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", false);
    app.updateConfig("aiVerify", verify);
    app.aiReview.acceptAll();
    return true;
  }, { dir, key: t.ai.key, verify });
  t.ai.reset();
}

const steps = () => [
  { blocks: [reply.tool("write_file", { path: "value.txt", content: "41\n" })] },
  { blocks: [reply.text("Done.")] },
  { blocks: [reply.tool("write_file", { path: "value.txt", content: "42\n" })] },
  { blocks: [reply.text("Fixed.")] },
];

const lastText = (req) => {
  const c = req.body.messages.at(-1).content;
  return typeof c === "string" ? c : c.map((b) => b.text || "").join("\n");
};

export default [
  {
    name: "after it changes files the assistant's work is checked with the project's lint and tests, a failure goes back to it, it fixes it, the checks pass, and the reports come back with the saved chat",
    async run(t) {
      const dir = t.dir("verify-chat", PROJECT);
      await fresh(t, dir);
      t.ai.state.claude.push(...steps());
      const r = await t.page(async () => {
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("set the answer");
          const cards = () => [...document.querySelectorAll("#panel-ai .ai-verify")];
          out.cards = cards().map((c) => ({ ok: c.classList.contains("is-ok"), fail: c.classList.contains("is-fail"), title: c.querySelector(".ai-verify-title").textContent, rows: [...c.querySelectorAll(".ai-verify-row")].map((x) => x.querySelector(".ai-verify-mark").textContent + " " + x.querySelector(".ai-verify-name").textContent + " · " + x.querySelector(".ai-verify-cmd").textContent) }));
          const failRow = cards()[0]?.querySelector(".ai-verify-row.is-fail");
          failRow?.click();
          out.output = cards()[0]?.querySelector(".ai-verify-out")?.textContent || "";
          const id = app.aiChat.chatId();
          await app.aiChat.saved();
          app.aiChat.newChat(true);
          await app.aiChat.loadChat(id);
          out.replayed = [...document.querySelectorAll("#panel-ai .ai-verify")].map((c) => (c.classList.contains("is-ok") ? "ok" : c.classList.contains("is-fail") ? "fail" : "?"));
          out.bubbles = [...document.querySelectorAll("#panel-ai .ai-user")].length;
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.cards.length, 2, JSON.stringify(r.cards));
      t.eq(r.cards[0].fail, true);
      t.eq(r.cards[0].title, "1 of 2 checks fail · it is fixing it");
      t.eq(r.cards[0].rows, ["✓ Lint · npm run lint", "✗ Tests · CI=1 npm test"]);
      t.ok(/expected 42, got 41/.test(r.output), r.output);
      t.eq(r.cards[1].ok, true);
      t.eq(r.cards[1].title, "Checks pass after 2 rounds · Lint, Tests");
      t.eq(fs.readFileSync(path.join(dir, "value.txt"), "utf8"), "42\n");
      const reqs = t.ai.claudeRequests();
      t.eq(reqs.length, 4);
      const note = lastText(reqs[2]);
      t.ok(note.startsWith("<cooper_note>") && /PASSED Lint \(npm run lint\)/.test(note) && /FAILED Tests \(CI=1 npm test\): exit code 1/.test(note) && /expected 42, got 41/.test(note), note);
      t.eq(r.replayed, ["fail", "ok"]);
      t.eq(r.bubbles, 1, "the report to the assistant is not shown as your message");
    },
  },
  {
    name: "a background task checks its work in its own copy and the Tasks list shows that its result passes",
    needs: ["git"],
    async run(t) {
      const dir = t.dir("verify-task", PROJECT);
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-q", "-m", "start"], dir);
      await fresh(t, dir);
      t.ai.state.claude.push(...steps());
      const r = await t.page(async () => {
        const out = {};
        try {
          const task = app.aiTasks.start("set the answer", { worktree: true, quiet: true });
          out.done = !!(await __t.until(() => task.status === "done" && task.diff, 60000));
          out.checks = task.checks?.results.map((x) => x.name + ":" + x.ok);
          out.round = task.checks?.round;
          app.aiTasks.show();
          await __t.sleep(100);
          out.line = document.querySelector("#panel-ai .ai-task .ai-task-checks")?.textContent;
          out.main = await app.fsx.readText(app.explorer.root() + "/value.txt");
          await app.aiTasks.discard(task, true);
          app.aiTasks.close();
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.done, true);
      t.eq(r.checks, ["Lint:true", "Tests:true"]);
      t.eq(r.round, 2);
      t.eq(r.line, "✓ Checks pass after 2 rounds: Lint, Tests");
      t.eq(r.main, "0\n", "your folder is untouched until you apply");
    },
  },
  {
    name: "with Check its work off nothing runs after the assistant's changes",
    async run(t) {
      const dir = t.dir("verify-off", PROJECT);
      await fresh(t, dir, false);
      t.ai.state.claude.push(...steps());
      const r = await t.page(async () => {
        app.aiChat.open();
        await app.aiChat.send("set the answer");
        const out = { cards: document.querySelectorAll("#panel-ai .ai-verify").length };
        app.updateConfig("aiVerify", true);
        return out;
      }, null, 60000);
      t.eq(r.cards, 0);
      t.eq(t.ai.claudeRequests().length, 2);
      t.eq(fs.readFileSync(path.join(dir, "value.txt"), "utf8"), "41\n");
    },
  },
];
