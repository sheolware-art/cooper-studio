import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const PDF = `---
name: pdf-tools
description: >-
  Extract text and tables from PDF files and fill PDF forms.
  Use when: the user mentions PDFs.
license: Apache-2.0
metadata:
  author: acme
  version: "1.2"
allowed-tools: Bash(python3:*) Read
---
# PDF tools

1. Run scripts/extract.py with the PDF path.
2. For forms, read references/forms.md first.
`;

const PROJECT = {
  "README.md": "shop\n",
  ".agents/skills/pdf-tools/SKILL.md": PDF,
  ".agents/skills/pdf-tools/scripts/extract.py": "print('text')\n",
  ".agents/skills/pdf-tools/references/forms.md": "Fill each field from the user's data, then save a copy.\n",
  ".agents/skills/wrong-dir/SKILL.md": "---\nname: other-name\ndescription: A skill whose folder has another name.\n---\nDo the other thing.\n",
  ".claude/skills/release-notes/SKILL.md": "---\nname: release-notes\ndescription: Write release notes: group changes by kind.\n---\nGroup the changes under Added, Changed and Fixed.\n",
  ".cooper/skills/broken/SKILL.md": "---\nname: broken\n---\nNo description here.\n",
  ".agents/skills/README.md": "not a skill\n",
};

function userSkills(t) {
  const home = path.join(t.root, "home");
  const write = (rel, text) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  write(".agents/skills/pdf-tools/SKILL.md", "---\nname: pdf-tools\ndescription: The user's own PDF skill.\n---\nUser version.\n");
  write(".claude/skills/user-helper/SKILL.md", "---\nname: user-helper\ndescription: Helps with the user's own chores.\n---\nBe helpful.\n");
  return () => { for (const d of [".agents/skills/pdf-tools", ".claude/skills/user-helper"]) fs.rmSync(path.join(home, d), { recursive: true, force: true }); };
}

export default [
  {
    name: "Agent Skills from the project and the home folder: project skills only in trusted folders and before the user's own, lenient checks with problems listed, the catalog in the prompt, the use_skill tool, turning one off, slash commands and the Add-ons list",
    async run(t) {
      const dir = t.dir("skills-find", PROJECT);
      const clean = userSkills(t);
      try {
        const r = await t.page(async (dir) => {
          const out = {};
          const names = () => app.aiSkills.list().map((s) => s.name + ":" + s.scope);
          try {
            await __t.openFolder(dir);
            app.updateConfig("trustAsk", true);
            app.trust.set(dir, "restricted");
            await app.aiSkills.load(dir, true);
            out.restricted = { names: names(), count: app.aiSkills.restricted() };
            app.trust.set(dir, "trust");
            await app.aiSkills.load(dir, true);
            out.names = names();
            out.restrictedAfter = app.aiSkills.restricted();
            app.updateConfig("trustAsk", false);
            const pdf = app.aiSkills.list().find((s) => s.name === "pdf-tools");
            out.pdf = { description: pdf.description, license: pdf.license, metadata: pdf.metadata, allowedTools: pdf.allowedTools, files: pdf.files, where: pdf.where, location: pdf.location };
            out.release = app.aiSkills.list().find((s) => s.name === "release-notes").description;
            out.warn = app.aiSkills.list().find((s) => s.name === "other-name").warn;
            out.problems = app.aiSkills.problems().map((p) => (p.hidden ? "hidden " : "") + p.name + ": " + p.message);
            const system = await app.ai.buildSystem(dir);
            out.catalog = /<available_skills>[\s\S]*<\/available_skills>/.exec(system)?.[0] || "";
            const tool = app.aiTools.TOOLS.find((x) => x.name === "use_skill");
            out.enum = tool?.input_schema.properties.name.enum;
            out.readOnly = app.aiTools.readOnly("use_skill");
            out.commands = app.aiCommands.all().filter((c) => c.skill).map((c) => c.name);
            out.expand = app.aiCommands.expand("/pdf-tools page 2")?.prompt;
            const rel = app.aiSkills.list().find((s) => s.name === "release-notes");
            app.aiSkills.setOff(rel.location, true);
            out.offCatalog = (await app.ai.buildSystem(dir)).includes("<name>release-notes</name>");
            out.offEnum = app.aiTools.TOOLS.find((x) => x.name === "use_skill").input_schema.properties.name.enum;
            out.offCommand = app.aiCommands.all().some((c) => c.name === "release-notes");
            app.addons.show("skill-pdf-tools");
            const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="' + id + '"]');
            await __t.until(() => card("skill-pdf-tools") && card("skill-release-notes"), 10000);
            out.card = card("skill-pdf-tools").textContent;
            out.offCard = card("skill-release-notes").querySelector(".ai-card-status").textContent;
            out.brokenCard = [...document.querySelectorAll('#panel-addons .ai-card[data-provider^="skill-problem-"]')].map((c) => c.textContent);
            [...card("skill-release-notes").querySelectorAll("button")].find((b) => b.textContent === "Turn on").click();
            out.onAgain = app.aiSkills.list().find((s) => s.name === "release-notes").off;
          } catch (e) { out.error = String(e?.stack || e); }
          app.updateConfig("trustAsk", false);
          return out;
        }, dir, 40000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.restricted, { names: ["pdf-tools:user", "user-helper:user"], count: 3 }, "in restricted mode only your own skills load");
        t.eq(r.names, ["pdf-tools:project", "other-name:project", "release-notes:project", "user-helper:user"]);
        t.eq(r.restrictedAfter, 0);
        t.eq(r.pdf.description, "Extract text and tables from PDF files and fill PDF forms. Use when: the user mentions PDFs.");
        t.eq(r.pdf.license, "Apache-2.0");
        t.eq(r.pdf.metadata, { author: "acme", version: "1.2" });
        t.eq(r.pdf.allowedTools, "Bash(python3:*) Read");
        t.eq(r.pdf.files, ["references/forms.md", "scripts/extract.py"]);
        t.eq(r.pdf.where, ".agents/skills");
        t.eq(r.release, "Write release notes: group changes by kind.");
        t.eq(r.warn, ["its name is not the name of its folder (wrong-dir)"]);
        t.ok(r.problems.includes("broken: it has no description, so the assistant cannot tell when to use it"), JSON.stringify(r.problems));
        t.ok(r.problems.some((p) => p.startsWith("hidden pdf-tools: the skill pdf-tools in .agents/skills is used instead")), JSON.stringify(r.problems));
        t.ok(r.catalog.includes("<name>pdf-tools</name>") && r.catalog.includes("<description>Extract text and tables from PDF files and fill PDF forms. Use when: the user mentions PDFs.</description>") && r.catalog.includes("<location>" + r.pdf.location + "</location>") && !r.catalog.includes("broken"), r.catalog);
        t.ok(r.pdf.location.endsWith("skills-find/.agents/skills/pdf-tools/SKILL.md"), r.pdf.location);
        t.eq(r.enum, ["pdf-tools", "other-name", "release-notes", "user-helper"]);
        t.eq(r.readOnly, true);
        t.eq(r.commands, ["pdf-tools", "other-name", "release-notes", "user-helper"]);
        t.eq(r.expand, "Use the pdf-tools skill for this: load it with use_skill first, then follow its instructions.\n\npage 2");
        t.eq(r.offCatalog, false);
        t.eq(r.offEnum, ["pdf-tools", "other-name", "user-helper"]);
        t.eq(r.offCommand, false);
        t.ok(/pdf-toolsProject · \.agents\/skills/.test(r.card) && /Has scripts the assistant may run \(it asks first\): scripts\/extract\.py/.test(r.card), r.card);
        t.eq(r.offCard, "Turned off");
        t.ok(r.brokenCard.some((c) => /broken/.test(c) && /Cannot load/.test(c) && /Not loaded: it has no description/.test(c)), JSON.stringify(r.brokenCard));
        t.eq(r.onAgain, false);
      } finally {
        clean();
      }
    },
  },
  {
    name: "the assistant loads a skill with use_skill, reads one of its files, cannot leave the skill's folder, and the skill stays in full when the chat is summarized",
    async run(t) {
      const dir = t.dir("skills-chat", PROJECT);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        await app.aiSkills.load(dir, true);
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("use_skill", { name: "pdf-tools" })] },
        { blocks: [reply.tool("use_skill", { name: "pdf-tools", file: "references/forms.md" })] },
        { blocks: [reply.tool("use_skill", { name: "pdf-tools", file: "../../../README.md" })] },
        { blocks: [reply.text("Done with the form.")] },
        { blocks: [reply.text("SUMMARY: the user asked to fill a PDF form with the pdf-tools skill.")] },
        { blocks: [reply.text("Next step done.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          await app.aiChat.send("fill the PDF form in forms/order.pdf");
          out.pending = app.aiChat.state().pending;
          out.cards = [...document.querySelectorAll("#panel-ai .ai-tool .ai-tool-name")].map((x) => x.textContent);
          out.compacted = await app.aiChat.compact();
          await app.aiChat.send("and now the next one");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.pending, 0, "loading a skill is reading, so even Ask first mode does not ask");
      t.eq(r.compacted, true);
      const reqs = t.ai.claudeRequests();
      t.eq(reqs.length, 6);
      t.ok(JSON.stringify(reqs[0].body.system).includes("<available_skills>"), "the catalog is in the prompt");
      t.ok(reqs[0].body.tools.some((x) => x.name === "use_skill"), "use_skill is offered");
      const result = (i) => reqs[i].body.messages.at(-1).content.find((b) => b.type === "tool_result");
      const loaded = result(1);
      t.ok(!loaded.is_error && loaded.content.startsWith("<skill_content name=\"pdf-tools\">\n# PDF tools") && loaded.content.includes("Skill folder: " + dir + "/.agents/skills/pdf-tools") && loaded.content.includes("<file>scripts/extract.py</file>") && !loaded.content.includes("allowed-tools"), loaded.content);
      const file = result(2);
      t.ok(!file.is_error && file.content.startsWith("<skill_file skill=\"pdf-tools\" path=\"references/forms.md\">\nFill each field"), file.content);
      const outside = result(3);
      t.eq(outside.is_error, true);
      t.ok(/is not a path inside the folder of the skill pdf-tools/.test(outside.content), outside.content);
      const first = reqs[5].body.messages[0].content;
      const text = typeof first === "string" ? first : first.map((b) => b.text || "").join("");
      t.ok(text.startsWith("<conversation_summary>\nSUMMARY:") && text.includes("<skill_content name=\"pdf-tools\">\n# PDF tools"), text.slice(0, 600));
    },
  },
];
