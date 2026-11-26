import { reply } from "../fakeai.mjs";

export default [
  {
    name: "new and updated pull requests are reviewed by themselves while Cooper is open, you are told what was found, nothing goes to GitHub until Post as review, and an unchanged pull request is not reviewed twice",
    needs: ["git"],
    async run(t) {
      const repo = "cooper-test/bot";
      t.github.addPull(repo, { number: 3, title: "Halve eggs", body: "Splits the eggs.", user: { login: "hen" }, head: { ref: "half", label: "hen:half" }, base: { ref: "main" }, additions: 2, deletions: 1, draft: false, updated_at: "2026-11-20T00:00:00Z" }, [
        { filename: "farm.js", status: "modified", additions: 2, deletions: 1, patch: "@@ -1,2 +1,3 @@\n const hens = 3;\n-let eggs = 0;\n+let eggs = 1;\n+let half = eggs / 2;" },
      ]);
      t.github.addPull(repo, { number: 4, title: "Draft idea", user: { login: "hen" }, head: { ref: "draft" }, base: { ref: "main" }, draft: true, updated_at: "2026-11-20T00:00:00Z" }, []);
      const dir = t.dir("prbot", { "farm.js": "const hens = 3;\nlet eggs = 0;\n" });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["remote", "add", "origin", "https://github.com/" + repo + ".git"], dir);
      await t.page(async ({ dir, key, token }) => {
        await __t.openFolder(dir);
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        await window.__TAURI__.core.invoke("github_sign_in", { token });
        app.updateConfig("aiReviewer", "claude:claude-sonnet-5-5");
        return true;
      }, { dir, key: t.ai.key, token: t.github.token }, 20000);
      t.ai.reset();
      const asked = [];
      t.ai.state.claude.push(...Array.from({ length: 6 }, () => (json) => {
        asked.push(json.messages[0].content);
        return { blocks: [reply.text('{"findings": [{"file": "farm.js", "line": 3, "severity": "bug", "message": "Half of an odd number of eggs is not a whole egg."}]}')] };
      }));
      const r = await t.page(async () => {
        const out = {};
        try {
          out.off = await app.ghBot.tick();
          app.updateConfig("aiPrAutoReview", true);
          out.first = (await app.ghBot.tick()).map((x) => ({ number: x.number, findings: x.findings.map((f) => f.file + ":" + f.line + " " + f.severity) }));
          out.toast = __t.toasts().find((x) => /Reviewed pull request/.test(x)) || "";
          out.again = (await app.ghBot.tick()).length;
          await app.ghBot.show();
          out.rows = [...document.querySelectorAll("#panel-ai .ai-prbot .ai-task")].map((x) => x.querySelector(".ai-task-title").textContent + " · " + x.querySelector(".ai-task-state").textContent);
          const posting = (async () => { document.querySelector("#panel-ai .ai-prbot .ai-prbot-post").click(); })();
          out.question = await __t.answerConfirm(true, 4000);
          await posting;
          await __t.until(() => /Posted/.test(document.querySelector("#panel-ai .ai-prbot .ai-task-state")?.textContent || ""), 5000);
          out.state = document.querySelector("#panel-ai .ai-prbot .ai-task-state")?.textContent;
          app.ghBot.close();
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 40000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.off, null, "nothing happens while it is off");
      t.eq(r.first, [{ number: 3, findings: ["farm.js:3 bug"] }], "drafts are skipped");
      t.ok(/#3 Halve eggs: 1 problem found/.test(r.toast), r.toast);
      t.eq(r.again, 0, "an unchanged pull request is not reviewed again");
      t.eq(r.rows, ["#3 Halve eggs · 1 problem"]);
      t.ok(/Post this review on pull request #3/.test(r.question || ""), r.question);
      t.eq(r.state, "Posted");
      t.eq(asked.length, 1);
      t.ok(/Pull request #3 in cooper-test\/bot: Halve eggs/.test(asked[0]) && /let half = eggs \/ 2/.test(asked[0]), asked[0].slice(0, 600));
      const posted = t.github.state.reviews.filter((x) => x.repo === repo);
      t.eq(posted.length, 1);
      t.eq(posted[0].event, "REQUEST_CHANGES");
      t.eq(posted[0].comments.map((c) => c.path + ":" + c.line), ["farm.js:3"]);
      t.ok(/Automatic review by Cooper Studio/.test(posted[0].body), posted[0].body);

      t.github.state.pulls[repo][0].pull.updated_at = "2026-11-27T09:00:00Z";
      const later = await t.page(async () => {
        const n = (await app.ghBot.tick()).map((x) => x.number);
        app.updateConfig("aiPrAutoReview", false);
        app.updateConfig("aiReviewer", "off");
        return n;
      }, null, 30000);
      t.eq(later, [3], "an updated pull request is reviewed again");
      t.eq(asked.length, 2);
    },
  },
];
