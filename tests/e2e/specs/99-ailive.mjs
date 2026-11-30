import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(80);
  }
  return false;
}

async function shot(t, name) {
  const dir = process.env.COOPER_SHOT;
  if (!dir) return;
  const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" }).catch(() => null);
  if (r?.dataURL) fs.writeFileSync(path.join(dir, name + ".png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
}

async function fresh(t, dir, mode) {
  await t.page(async ({ dir, key, mode }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", true);
    app.aiChat.open();
    return true;
  }, { dir, key: t.ai.key, mode });
  t.ai.reset();
}

const APP = Array.from({ length: 12 }, (_, i) => "const line" + (i + 1) + " = " + (i + 1) + ";").join("\n") + "\n";
const HEN = Array.from({ length: 30 }, (_, i) => "export function hen" + (i + 1) + "() {\n  return \"cluck " + (i + 1) + "\";\n}\n").join("\n");

export default [
  {
    name: "watching the assistant work: a file streams into a live view as it is written, then opens with a 'new' mark in the tree, and an edit lights up exactly the changed lines and scrolls to them",
    async run(t) {
      const dir = t.dir("live", { "src/app.js": APP });
      await fresh(t, dir, "full");
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "src/hen.js", content: HEN })], delay: 12 },
        { blocks: [reply.tool("edit_file", { path: "src/app.js", old_str: "const line5 = 5;", new_str: "const line5 = \"five\";\nconst extra = 55;" })], delay: 150 },
        { blocks: [reply.text("Done.")] },
      );
      await t.page(() => { window.__sent = app.aiChat.send("write the hen module and fix line 5"); return true; });

      t.ok(await until(t, () => !!app.aiLive.shown() && app.aiLive.shown().text.length > 40), "a live view opens while the file is still being written");
      const mid = await t.page(() => ({ ...app.aiLive.shown(), label: document.querySelector(".ai-live-label")?.textContent, count: document.querySelector(".ai-live-count")?.textContent, covers: (() => { const a = document.querySelector(".ai-live").getBoundingClientRect(); const g = document.getElementById("editor-groups").getBoundingClientRect(); return Math.abs(a.width - g.width) < 2 && Math.abs(a.height - g.height) < 2; })(), lang: monaco.editor.getModels().find((m) => m.getValue() === app.aiLive.shown().text)?.getLanguageId() }));
      t.ok(mid.path.endsWith("/src/hen.js"), mid.path);
      t.ok(mid.text.length < HEN.length && HEN.startsWith(mid.text), "it shows the part written so far: " + mid.text.length + " of " + HEN.length);
      t.eq(mid.label, "AI is writing hen.js");
      t.ok(/^\d+ lines?$/.test(mid.count), mid.count);
      t.eq(mid.covers, true, "it covers the editor");
      t.eq(mid.lang, "javascript", "with the file's colors");
      t.eq(await t.page((p) => app.fsx.exists(p), dir + "/src/hen.js"), false, "the real file is not touched while it streams");
      await shot(t, "ailive-writing");
      t.ok(await until(t, () => (app.aiLive.shown()?.text.length || 0) > 600), "the text keeps growing");

      t.ok(await until(t, (p) => app.explorer.active() === p, dir + "/src/hen.js", 15000), "when it is written the file opens");
      t.ok(await t.page(() => !app.aiLive.shown()?.path.endsWith("/hen.js")), "and its live view goes away");
      t.eq(await t.page((p) => editor.getModel().getValue() === p, HEN), true);
      t.eq(await t.page((p) => app.aiLive.marks().get(p), dir + "/src/hen.js"), "new", "the tree marks it as new");
      t.ok(await until(t, (p) => { const row = document.querySelector('#panel-explorer [data-path="' + CSS.escape(p) + '"] .file-label'); return !!row && getComputedStyle(row, "::after").content.includes("new"); }, dir + "/src/hen.js"), "with a 'new' chip on the row");

      t.ok(await until(t, () => { const l = app.aiLive.shown(); return !!l && l.path.endsWith("/app.js") && l.text.startsWith("const line1 = 1;") && l.text.includes("const line12 = 12;"); }), "an edit streams into the whole file, not just the new lines: " + JSON.stringify(await t.page(() => app.aiLive.shown())));
      await shot(t, "ailive-editing");
      t.ok(await until(t, (p) => app.explorer.active() === p, dir + "/src/app.js", 15000), "the edited file opens");
      t.ok(await until(t, () => document.querySelectorAll(".editor-group.is-focused .ai-changed-line").length > 0), "the changed lines light up");
      const lit = await t.page(() => editor.getModel().getAllDecorations().filter((d) => d.options.className === "ai-changed-line").map((d) => [d.range.startLineNumber, d.range.endLineNumber]));
      t.eq(lit, [[5, 6]], "exactly lines 5 and 6");
      t.eq(await t.page((p) => app.aiLive.marks().get(p), dir + "/src/app.js"), "edited");
      await shot(t, "ailive-edited");
      await t.page(() => window.__sent.then(() => true));
      t.ok(await until(t, () => editor.getModel().getAllDecorations().every((d) => d.options.className !== "ai-changed-line"), null, 9000), "the light fades after a few seconds");
      t.ok(await until(t, () => app.aiLive.marks().size === 0, null, 9000), "and so do the tree marks");
    },
  },
  {
    name: "in Ask mode the live view waits with the approval, and declining closes it and leaves the file alone; with Show the files it writes off nothing opens",
    async run(t) {
      const dir = t.dir("live-ask", { "a.txt": "keep me\n" });
      await fresh(t, dir, "ask");
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "a.txt", content: "changed by the assistant\n".repeat(20) })], delay: 4 },
        { blocks: [reply.text("Ok, I left it.")] },
      );
      await t.page(() => { window.__sent = app.aiChat.send("change a.txt"); return true; });
      t.ok(await until(t, () => !!document.querySelector("#panel-ai .ai-approve, #panel-ai [class*=approve] button")), "the assistant asks first: " + await t.page(() => document.getElementById("panel-ai").textContent.slice(-300)));
      t.ok(await t.page(() => !!app.aiLive.shown() && app.aiLive.shown().done), "the live view stays, showing the finished text");
      t.eq(await t.page(() => document.querySelector(".ai-live-label").textContent), "AI wrote a.txt");
      const decline = await t.page(() => { const b = [...document.querySelectorAll("#panel-ai button")].find((x) => /^(Decline|Deny|No|Reject)/.test(x.textContent.trim())); if (!b) return [...document.querySelectorAll("#panel-ai button")].map((x) => x.textContent.trim()).join("|"); b.click(); return "clicked"; });
      t.eq(decline, "clicked");
      t.ok(await until(t, () => !app.aiLive.shown()), "declining closes the live view");
      await t.page(() => window.__sent.then(() => true));
      t.eq(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "keep me\n", "the file is untouched");

      await fresh(t, dir, "full");
      await t.page(() => { app.updateConfig("aiFollowEdits", false); return true; });
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "b.txt", content: "quiet\n".repeat(30) })], delay: 4 },
        { blocks: [reply.text("Done.")] },
      );
      await t.page(() => { window.__sent = app.aiChat.send("write b.txt"); window.__seen = false; const tick = setInterval(() => { if (app.aiLive.shown()) window.__seen = true; }, 20); window.__sent.finally(() => clearInterval(tick)); return true; });
      await t.page(() => window.__sent.then(() => true));
      t.eq(await t.page(() => window.__seen), false, "no live view when it is turned off");
      t.eq(await t.page(() => app.explorer.active()), null);
      await t.page(() => { app.updateConfig("aiFollowEdits", true); return true; });
    },
  },
  {
    name: "the changed-line finder marks added and replaced lines, not moved neighbours",
    async run(t) {
      const r = await t.page(() => ({
        one: app.aiLive.changedLines("a\nb\nc", "a\nX\nc\nd"),
        none: app.aiLive.changedLines("a\nb", "a\nb"),
        removed: app.aiLive.changedLines("a\nb\nc", "a\nc"),
        top: app.aiLive.changedLines("b\nc", "a\nb\nc"),
        field: [app.aiLive.field('{"path":"x.js","content":"a\\nb\\u00e7\\"q', "content"), app.aiLive.field('{"path":"x.js","con', "content"), app.aiLive.field('{"path":"x.js"', "path")],
      }));
      t.eq(r.one, [[2, 2], [4, 4]]);
      t.eq(r.none, []);
      t.eq(r.removed, []);
      t.eq(r.top, [[1, 1]]);
      t.eq(r.field, [{ text: "a\nbç\"q", done: false }, null, { text: "x.js", done: true }]);
    },
  },
];
