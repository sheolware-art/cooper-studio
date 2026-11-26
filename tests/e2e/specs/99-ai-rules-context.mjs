import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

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
    await __t.until(() => (app.explorer.index() || []).length > 0, 8000);
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

const systemOf = (req) => (typeof req.body.system === "string" ? req.body.system : (req.body.system || []).map((b) => b.text).join("\n"));
const lastToolResult = (req) => {
  const last = req.body.messages.at(-1).content;
  const r = Array.isArray(last) ? last.find((b) => b.type === "tool_result") : null;
  return r ? (typeof r.content === "string" ? r.content : JSON.stringify(r.content)) : "";
};
const lastUserText = (req) => {
  const last = req.body.messages.at(-1).content;
  return Array.isArray(last) ? last.filter((b) => b.type === "text").map((b) => b.text).join("\n---\n") : String(last);
};

// Types into the AI box like a user: the text so far, then the caret at the end, then an input event.
const typeInto = async (text) => {
  const input = document.querySelector("#panel-ai .ai-textarea");
  input.focus();
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  input.dispatchEvent(new Event("input"));
  await __t.sleep(60);
};
const rows = () => [...document.querySelectorAll("#panel-ai .ai-mention-row")].map((r) => r.textContent);
const choose = (match) => {
  const row = [...document.querySelectorAll("#panel-ai .ai-mention-row")].find((r) => r.textContent.includes(match));
  if (!row) return false;
  row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  return true;
};
const pills = () => [...document.querySelectorAll("#panel-ai .ai-att")].map((p) => p.textContent.trim());

export default [
  {
    name: "Cursor-style rules: always rules and .cursorrules go into the system prompt, glob rules and folder AGENTS.md are added once when a matching file is read, and description rules are only listed",
    async run(t) {
      const dir = t.dir("rules", {
        "AGENTS.md": "Root rule.\n",
        ".cursorrules": "Use tabs.\n",
        ".cursor/rules/react.mdc": "---\ndescription: React rules\nglobs: src/**/*.tsx\nalwaysApply: false\n---\nUse function components.\n",
        ".cursor/rules/style.mdc": "---\nalwaysApply: true\n---\nAlways write semicolons.\n",
        ".cursor/rules/db.mdc": "---\ndescription: How to write database migrations\n---\nMigrations go in db/migrations.\n",
        ".cooper/rules/manual.md": "Only when asked.\n",
        "src/App.tsx": "export const App = () => null;\n",
        "src/util.ts": "export const x = 1;\n",
        "server/AGENTS.md": "Server code uses async/await.\n",
        "server/main.js": "console.log(1);\n",
      });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("read_file", { path: "src/util.ts" })] },
        { blocks: [reply.tool("read_file", { path: "src/App.tsx" })] },
        { blocks: [reply.tool("read_file", { path: "src/App.tsx" })] },
        { blocks: [reply.tool("read_file", { path: "server/main.js" })] },
        { blocks: [reply.text("Read them.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          app.aiChat.open();
          app.aiChat.newChat(true);
          out.empty = !!(await __t.until(() => /Following AGENTS\.md \+ \d+ rules/.test(document.querySelector("#panel-ai .ai-empty")?.textContent || ""), 8000));
          out.emptyText = document.querySelector("#panel-ai .ai-empty-rules .gh-link")?.textContent;
          out.list = (await app.aiRules.list(app.explorer.root())).map((x) => x.rel + ":" + x.type).sort();
          const g = (glob, path) => app.aiRules._globRe(glob).test(path);
          out.globs = [g("*.ts", "a/b/c.ts"), g("src/**/*.tsx", "src/App.tsx"), g("src/**/*.tsx", "src/a/b/App.tsx"), g("src/**/*.tsx", "lib/App.tsx"), g("**/*.{js,ts}", "x/y.ts"), g("docs", "docs/a.md"), g("*.ts", "a.tsx")];
          out.parsed = app.aiRules._parse("---\nglobs:\n  - \"*.ts\"\n  - '*.tsx'\ndescription: \"x\"\n---\nbody").meta;
          await app.aiChat.send("look around");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.empty, true, r.emptyText);
      t.eq(r.emptyText, "Following AGENTS.md + 6 rules");
      t.eq(r.list, [".cooper/rules/manual.md:manual", ".cursor/rules/db.mdc:agent", ".cursor/rules/react.mdc:auto", ".cursor/rules/style.mdc:always", ".cursorrules:always", "server/AGENTS.md:auto"]);
      t.eq(r.globs, [true, true, true, false, true, true, false]);
      t.eq(r.parsed, { description: "x", globs: ["*.ts", "*.tsx"], alwaysApply: false });
      const reqs = t.ai.claudeRequests();
      t.eq(reqs.length, 5);
      const system = systemOf(reqs[0]);
      for (const want of ["Root rule.", "Use tabs.", "Always write semicolons.", ".cursor/rules/react.mdc (for src/**/*.tsx)", ".cursor/rules/db.mdc: How to write database migrations", "server/AGENTS.md (for server/**)"]) {
        t.ok(system.includes(want), "system prompt is missing " + want + "\n" + system.slice(-1500));
      }
      for (const never of ["Use function components.", "Only when asked.", "Migrations go in", "Server code uses"]) {
        t.ok(!system.includes(never), "system prompt should not have " + never);
      }
      t.ok(!lastToolResult(reqs[1]).includes("<project_rule"), lastToolResult(reqs[1]));
      const tsx = lastToolResult(reqs[2]);
      t.ok(tsx.includes('<project_rule file=".cursor/rules/react.mdc"') && tsx.includes("Use function components."), tsx);
      t.ok(!lastToolResult(reqs[3]).includes("<project_rule"), "the same rule is not added twice: " + lastToolResult(reqs[3]));
      const server = lastToolResult(reqs[4]);
      t.ok(server.includes('<project_rule file="server/AGENTS.md"') && server.includes("Server code uses async/await."), server);
    },
  },
  {
    name: "@ attaches a folder with its files, a commit, what a branch changed, an earlier chat, and a manual rule",
    needs: ["git"],
    async run(t) {
      const dir = t.dir("mentions", {
        "src/a.js": "export const a = 1;\n",
        "src/b.js": "export const b = 2;\n",
        "README.md": "hi\n",
        ".cooper/rules/manual.md": "Only when asked.\n",
      });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-q", "-m", "First commit"], dir);
      t.sh("git", ["checkout", "-q", "-b", "feature"], dir);
      fs.writeFileSync(path.join(dir, "src", "c.js"), "export const c = 3;\n");
      t.sh("git", ["add", "-A"], dir);
      t.sh("git", ["commit", "-q", "-m", "Add feature c"], dir);
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.text("I will remember banana.")] },
        { blocks: [reply.text("Here is what I see.")] },
      );
      const r = await t.page(async ({ typeSrc, rowsSrc, chooseSrc, pillsSrc }) => {
        const typeInto = eval("(" + typeSrc + ")");
        const rows = eval("(" + rowsSrc + ")");
        const choose = eval("(" + chooseSrc + ")");
        const pills = eval("(" + pillsSrc + ")");
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("remember the word banana");
          app.aiChat.newChat(true);
          await __t.sleep(200);

          await typeInto("look at @co");
          out.commitSpecial = rows().find((x) => x.startsWith("@commit:")) || null;
          choose("@commit:");
          out.afterSpecial = document.querySelector("#panel-ai .ai-textarea").value;
          out.commits = !!(await __t.until(() => rows().some((x) => x.includes("Add feature c")), 5000));
          out.commitRows = rows();
          choose("Add feature c");

          await typeInto(document.querySelector("#panel-ai .ai-textarea").value + "@branch:ma");
          out.branches = !!(await __t.until(() => rows().some((x) => x.startsWith("main")), 5000));
          choose("main");

          await typeInto(document.querySelector("#panel-ai .ai-textarea").value + "@src");
          out.folderRow = rows().find((x) => x.startsWith("src/")) || null;
          choose("src/");

          await typeInto(document.querySelector("#panel-ai .ai-textarea").value + "@chat:");
          out.chats = !!(await __t.until(() => rows().some((x) => x.includes("remember the word banana")), 5000));
          choose("remember the word banana");

          await typeInto(document.querySelector("#panel-ai .ai-textarea").value + "@rule:");
          out.rules = !!(await __t.until(() => rows().some((x) => x.includes(".cooper/rules/manual.md")), 5000));
          choose(".cooper/rules/manual.md");

          out.pills = pills();
          out.text = document.querySelector("#panel-ai .ai-textarea").value;
          await app.aiChat.send(out.text.trim() + " explain");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { typeSrc: typeInto.toString(), rowsSrc: rows.toString(), chooseSrc: choose.toString(), pillsSrc: pills.toString() }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(r.commitSpecial && r.commitSpecial.includes("a commit"), JSON.stringify(r.commitSpecial));
      t.eq(r.afterSpecial, "look at @commit:");
      t.eq(r.commits, true, JSON.stringify(r.commitRows));
      t.eq(r.branches, true);
      t.ok(r.folderRow, JSON.stringify(r));
      t.eq(r.chats, true);
      t.eq(r.rules, true);
      t.eq(r.pills.length, 5, JSON.stringify(r.pills));
      t.ok(r.pills.some((p) => p === "src/"), JSON.stringify(r.pills));
      t.ok(r.pills.some((p) => /^@commit [0-9a-f]{7,}$/.test(p)), JSON.stringify(r.pills));
      t.ok(r.pills.includes("@branch main"), JSON.stringify(r.pills));
      t.ok(r.pills.some((p) => p.startsWith("@chat “remember the word banana")), JSON.stringify(r.pills));
      t.ok(r.pills.includes(".cooper/rules/manual.md"), JSON.stringify(r.pills));
      t.eq(r.text.trim(), "look at");
      const sent = lastUserText(t.ai.claudeRequests().at(-1));
      t.ok(/<attached_commit hash="[0-9a-f]+">[\s\S]*Add feature c[\s\S]*export const c = 3;/.test(sent), sent.slice(0, 2000));
      t.ok(/<attached_branch_changes compared_with="main">[\s\S]*Add feature c[\s\S]*\+export const c = 3;/.test(sent), sent);
      t.ok(/<attached_folder path="src">[\s\S]*src\/a\.js[\s\S]*<file path="src\/b\.js">\nexport const b = 2;/.test(sent), sent);
      t.ok(/<attached_chat id="c-[^"]+">[\s\S]*User: remember the word banana[\s\S]*Assistant: I will remember banana\./.test(sent), sent);
      t.ok(sent.includes('<attached_file path=".cooper/rules/manual.md">\nOnly when asked.'), sent);
    },
  },
];
