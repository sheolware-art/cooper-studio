import { reply } from "../fakeai.mjs";

const FILE = "export function div(a, b) {\n  return a / b;\n}\n";

// Requests from the second reviewer go to review(); everything else takes the next of steps.
function router(steps, review) {
  return Array.from({ length: 30 }, () => (json) => {
    const system = JSON.stringify(json.system || "");
    if (system.includes("You review code changes")) return { blocks: [reply.text(review(json))] };
    return steps.shift() || { blocks: [reply.text("Nothing more.")] };
  });
}

const userText = (json) => {
  const c = json.messages.at(-1).content;
  return typeof c === "string" ? c : c.map((b) => b.text || "").join("\n");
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
    app.updateConfig("aiVerify", false);
    app.updateConfig("aiReviewer", "claude:claude-sonnet-5-5");
    app.aiReview.acceptAll();
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

export default [
  {
    name: "a second model reviews each change: its finding shows under the changed files and on the block in the editor, Ask to fix sends it back, the fixed version comes out clean, and the review is kept with the chat",
    async run(t) {
      const dir = t.dir("reviewer", { "calc.js": FILE });
      await fresh(t, dir);
      const reviews = [];
      t.ai.state.claude.push(...router([
        { blocks: [reply.tool("edit_file", { path: "calc.js", old_str: "  return a / b;", new_str: "  return Math.round(a / b);" })] },
        { blocks: [reply.text("Done.")] },
        { blocks: [reply.tool("edit_file", { path: "calc.js", old_str: "  return Math.round(a / b);", new_str: "  if (b === 0) throw new Error(\"b is 0\");\n  return Math.round(a / b);" })] },
        { blocks: [reply.text("Fixed.")] },
      ], (json) => {
        reviews.push({ model: json.model, text: userText(json) });
        return /b === 0/.test(userText(json)) ? '{"findings": []}' : '```json\n{"findings": [{"file": "calc.js", "line": 2, "severity": "bug", "message": "Dividing by zero is not handled."}]}\n```';
      }));
      const r = await t.page(async (dir) => {
        const out = {};
        const path = dir + "/calc.js";
        try {
          app.aiChat.open();
          await app.aiChat.send("round the result");
          out.found = !!(await __t.until(() => document.querySelector("#panel-ai .ai-reviewer.has-findings"), 10000));
          const box = document.querySelector("#panel-ai .ai-reviewer");
          out.title = box?.querySelector(".ai-reviewer-title")?.textContent;
          out.rows = [...(box?.querySelectorAll(".ai-reviewer-row") || [])].map((x) => x.textContent);
          out.notes = app.aiReview.notes(path);
          await app.openFile(path);
          out.chip = !!(await __t.until(() => document.querySelector(".monaco-editor .ai-review-note"), 3000)) && document.querySelector(".monaco-editor .ai-review-note").textContent;
          box.querySelector(".ai-reviewer-fix").click();
          out.clean = !!(await __t.until(() => document.querySelectorAll("#panel-ai .ai-reviewer.is-clean").length === 1 && !app.aiChat.state().busy, 15000));
          out.cleanTitle = document.querySelector("#panel-ai .ai-reviewer.is-clean .ai-reviewer-title")?.textContent;
          const id = app.aiChat.chatId();
          await app.aiChat.saved();
          app.aiChat.newChat(true);
          await app.aiChat.loadChat(id);
          out.replayed = [...document.querySelectorAll("#panel-ai .ai-reviewer")].map((x) => x.className.replace("ai-reviewer ", ""));
        } catch (e) { out.error = String(e?.stack || e); }
        app.updateConfig("aiReviewer", "off");
        return out;
      }, dir, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.found, true);
      t.eq(r.title, "Second reviewer (Claude · Sonnet 5.5) found 1 problem");
      t.eq(r.rows, ["bugcalc.js:2Dividing by zero is not handled."]);
      t.eq(r.notes, [{ line: 2, severity: "bug", message: "Dividing by zero is not handled." }]);
      t.eq(r.chip, "⚠ Dividing by zero is not handled.");
      t.eq(r.clean, true);
      t.eq(r.cleanTitle, "Second reviewer (Claude · Sonnet 5.5) found no problems");
      t.eq(r.replayed, ["has-findings", "is-clean"]);
      t.eq(reviews.length, 2);
      t.eq(reviews[0].model, "claude-sonnet-5-5");
      t.ok(reviews[0].text.includes("What the user asked for:\nround the result") && reviews[0].text.includes("=== calc.js ===") && reviews[0].text.includes("    2 +   return Math.round(a / b);") && reviews[0].text.includes("      -   return a / b;"), reviews[0].text);
      const fixAsk = t.ai.claudeRequests().map((x) => x.body).find((b) => /A second reviewer \(Claude · Sonnet 5\.5\) looked at your changes/.test(userText(b)));
      t.ok(fixAsk && /calc\.js:2 \[bug\] Dividing by zero is not handled\./.test(userText(fixAsk)), "Ask to fix sends the findings");
    },
  },
  {
    name: "a background task's result is reviewed too, the Tasks list shows the finding, and applying it puts the finding on the block in the editor",
    needs: ["git"],
    async run(t) {
      const dir = t.dir("reviewer-task", { "calc.js": FILE });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-q", "-m", "start"], dir);
      await fresh(t, dir);
      t.ai.state.claude.push(...router([
        { blocks: [reply.tool("edit_file", { path: "calc.js", old_str: "  return a / b;", new_str: "  return Math.round(a / b);" })] },
        { blocks: [reply.text("Done.")] },
      ], () => '{"findings": [{"file": "calc.js", "line": 2, "severity": "risk", "message": "Rounding may hide fractions callers need."}]}'));
      const r = await t.page(async (dir) => {
        const out = {};
        try {
          const task = app.aiTasks.start("round the result", { worktree: true, quiet: true });
          out.done = !!(await __t.until(() => task.status === "done" && task.diff && task.review, 30000));
          app.aiTasks.show();
          await __t.sleep(100);
          out.line = [...document.querySelectorAll("#panel-ai .ai-task .ai-task-checks")].map((x) => x.textContent).find((x) => /reviewer/.test(x));
          await app.aiTasks.apply(task);
          out.notes = app.aiReview.notes(dir + "/calc.js");
          app.aiTasks.close();
        } catch (e) { out.error = String(e?.stack || e); }
        app.updateConfig("aiReviewer", "off");
        return out;
      }, dir, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.done, true);
      t.eq(r.line, "⚠ Second reviewer (Claude · Sonnet 5.5) found 1 problem: calc.js:2 Rounding may hide fractions callers need.");
      t.eq(r.notes, [{ line: 2, severity: "risk", message: "Rounding may hide fractions callers need." }]);
    },
  },
];
