import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { reply } from "../fakeai.mjs";

function repo(t, name, files) {
  const dir = t.dir(name, files);
  t.sh("git", ["init", "-q", "-b", "main"], dir);
  t.sh("git", ["add", "-A"], dir);
  t.sh("git", ["commit", "-q", "-m", "first"], dir);
  return dir;
}

const worktrees = (dir) => execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: dir, encoding: "utf8" }).split("\n").filter((l) => l.startsWith("worktree ")).length;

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
    app.updateConfig("aiTaskWorktree", true);
    app.aiReview.acceptAll();
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

const toolResults = (t) => t.ai.claudeRequests().map((r) => {
  const last = r.body.messages.at(-1).content;
  const res = Array.isArray(last) ? last.find((b) => b.type === "tool_result") : null;
  return res ? String(typeof res.content === "string" ? res.content : JSON.stringify(res.content)) : "";
});

export default [
  {
    name: "a background task works in its own git worktree that starts from your uncommitted work, your folder stays untouched until you Review and Apply, and then each block waits for review",
    needs: ["git"],
    async run(t) {
      const dir = repo(t, "parallel-one", { "a.txt": "one\n" });
      fs.writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n");
      fs.writeFileSync(path.join(dir, "notes.txt"), "draft\n");
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("read_file", { path: "a.txt" })] },
        { blocks: [reply.tool("write_file", { path: "b.txt", content: "from the task\n" })] },
        { blocks: [reply.tool("edit_file", { path: path.join(dir, "a.txt"), old_str: "two", new_str: "TWO" })] },
        { blocks: [reply.tool("run_command", { command: "pwd && ls" })] },
        { blocks: [reply.tool("git", { args: ["status", "--short"] })] },
        { blocks: [reply.tool("open_file", { path: "a.txt" })] },
        { blocks: [reply.text("Done in the copy.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          const task = app.aiTasks.start("make b and shout two", { worktree: true, quiet: true });
          out.done = !!(await __t.until(() => !["running", "waiting"].includes(task.status) && task.diff, 30000));
          out.status = task.status;
          out.error = task.error || undefined;
          out.files = task.diff?.files.map((f) => f.path + ":" + f.status + ":+" + f.added + "-" + f.removed).sort();
          out.copy = task.wt?.path || null;
          out.copyExists = out.copy ? await app.fsx.exists(out.copy) : false;
          app.aiTasks.show();
          await __t.sleep(100);
          const row = document.querySelector("#panel-ai .ai-task");
          out.meta = row?.querySelector(".ai-task-meta")?.textContent;
          out.buttons = [...row.querySelectorAll(".ai-task-foot button")].map((b) => b.textContent);
          row.querySelector(".ai-task-review").click();
          await __t.sleep(50);
          out.diff = document.querySelector("#panel-ai .ai-task .ai-task-diff")?.textContent || "";
          document.querySelector("#panel-ai .ai-task .ai-task-apply").click();
          out.applied = !!(await __t.until(() => task.outcome === "applied", 10000));
          out.note = document.querySelector("#panel-ai .ai-task .ai-task-note")?.textContent;
          out.copyAfter = out.copy ? await app.fsx.exists(out.copy) : null;
          out.pending = app.aiReview.pending().map((p) => p.split("/").pop()).sort();
          app.aiTasks.close();
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.done, true);
      t.eq(r.status, "done");
      t.eq(r.files, ["a.txt:M:+1-1", "b.txt:A:+1-0"]);
      t.ok(r.copy && !r.copy.startsWith(dir), r.copy);
      t.eq(r.copyExists, true);
      t.ok(/own copy/.test(r.meta) && /2 files changed/.test(r.meta), r.meta);
      t.eq(r.buttons.slice(0, 3), ["Review", "Apply", "Discard"]);
      t.ok(r.diff.includes("+from the task") && r.diff.includes("-two") && r.diff.includes("+TWO"), r.diff);
      const results = toolResults(t);
      t.ok(/two/.test(results[1]), "the copy has your uncommitted change: " + results[1]);
      t.ok(/^exit code 0/.test(results[4]) && /notes\.txt/.test(results[4]) && /b\.txt/.test(results[4]), "commands run in the copy, which has your new files: " + results[4]);
      t.ok(!results.some((x) => x.includes(dir + "/")), "no tool touched or showed your folder");
      t.ok(!results.some((x) => x.includes(r.copy)), "paths in the copy are shown relative: " + JSON.stringify(results));
      t.ok(/M a\.txt|A  b\.txt|\?\? b\.txt/.test(results[5]), "git runs in the copy: " + results[5]);
      t.ok(/not available while this task works in its own copy/.test(results[6]), results[6]);
      t.eq(r.applied, true);
      t.ok(/Applied to your project/.test(r.note), r.note);
      t.eq(r.copyAfter, false);
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\nTWO\n");
      t.eq(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "from the task\n");
      t.eq(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "draft\n");
      t.eq(r.pending, ["a.txt", "b.txt"]);
      t.eq(worktrees(dir), 1);
      t.eq(execFileSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf8" }).trim().split("\n").length, 1, "no commit lands on your branch");
    },
  },
  {
    name: "the same task with two models runs side by side, each in its own copy, and applying one result discards the other",
    needs: ["git"],
    async run(t) {
      const dir = repo(t, "parallel-two", { "x.txt": "start\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(...Array.from({ length: 10 }, () => (json) => (json.messages.length === 1
        ? { blocks: [reply.tool("write_file", { path: "x.txt", content: "by " + json.model + "\n" })], delay: 30 }
        : { blocks: [reply.text("Wrote x.txt with " + json.model)] })));
      const r = await t.page(async () => {
        const out = {};
        try {
          app.aiTasks.show();
          out.form = !!document.querySelector("#panel-ai .ai-task-new .ai-task-input");
          out.formModels = !!(await __t.until(() => document.querySelectorAll("#panel-ai .ai-task-model").length >= 2, 5000));
          out.labels = [...document.querySelectorAll("#panel-ai .ai-task-model")].map((l) => l.textContent.trim());
          const input = document.querySelector("#panel-ai .ai-task-input");
          input.value = "rewrite x";
          for (const box of document.querySelectorAll("#panel-ai .ai-task-model input")) box.checked = ["claude-opus-5-5", "claude-haiku-5-5"].includes(box.dataset.model);
          document.querySelector("#panel-ai .ai-task-start").click();
          await __t.sleep(50);
          const tasks = app.aiTasks.list().slice(0, 2);
          out.started = tasks.map((x) => x.model).sort();
          out.group = tasks[0]?.group && tasks[0].group === tasks[1]?.group;
          out.done = !!(await __t.until(() => tasks.every((x) => x.status === "done" && x.diff), 30000));
          out.titles = tasks.map((x) => x.title).sort();
          const haiku = tasks.find((x) => x.model === "claude-haiku-5-5");
          const opus = tasks.find((x) => x.model === "claude-opus-5-5");
          out.mainBefore = await app.fsx.readText(app.explorer.root() + "/x.txt");
          const applying = app.aiTasks.apply(haiku);
          out.question = await __t.answerConfirm(true, 4000);
          out.applied = await applying;
          out.outcomes = { haiku: haiku.outcome, opus: opus.outcome };
          out.copies = [await app.fsx.exists(haiku.wt.path), await app.fsx.exists(opus.wt.path)];
          app.aiTasks.close();
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.form, true);
      t.eq(r.formModels, true, JSON.stringify(r.labels));
      t.eq(r.started, ["claude-haiku-5-5", "claude-opus-5-5"]);
      t.eq(r.group, true);
      t.eq(r.done, true);
      t.ok(r.titles.every((x) => x.startsWith("rewrite x · ")), JSON.stringify(r.titles));
      t.eq(r.mainBefore, "start\n");
      t.ok(/discard the other result/.test(r.question || ""), r.question);
      t.eq(r.applied, true);
      t.eq(r.outcomes, { haiku: "applied", opus: "discarded" });
      t.eq(r.copies, [false, false]);
      t.eq(fs.readFileSync(path.join(dir, "x.txt"), "utf8"), "by claude-haiku-5-5\n");
      t.eq(worktrees(dir), 1);
    },
  },
  {
    name: "asking for its own copy outside a git repository says why, and a plain background task still works in the folder",
    async run(t) {
      const dir = t.dir("parallel-nogit", { "a.txt": "a\n" });
      await fresh(t, dir);
      t.ai.state.claude.push({ blocks: [reply.tool("write_file", { path: "c.txt", content: "c\n" })] }, { blocks: [reply.text("Made c.")] });
      const r = await t.page(async () => {
        const out = {};
        try {
          const strict = app.aiTasks.start("in a copy", { worktree: true, quiet: true });
          await __t.until(() => strict.status !== "running", 10000);
          out.strict = { status: strict.status, error: strict.error };
          const auto = app.aiTasks.start("make c", { quiet: true });
          await __t.until(() => auto.status === "done", 15000);
          out.auto = { status: auto.status, copy: !!auto.wt, note: auto.copyNote || "" };
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 40000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.strict.status, "failed");
      t.ok(/not a git repository/.test(r.strict.error), r.strict.error);
      t.eq(r.auto.status, "done");
      t.eq(r.auto.copy, false);
      t.ok(/not a git repository/.test(r.auto.note), r.auto.note);
      t.eq(fs.readFileSync(path.join(dir, "c.txt"), "utf8"), "c\n");
    },
  },
];
