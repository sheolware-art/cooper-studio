import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const LINES = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n";

async function fresh(t, dir) {
  await t.page(async ({ dir, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode("full");
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.updateConfig("aiFollowEdits", true);
    app.updateConfig("aiReviewChanges", true);
    app.aiReview.acceptAll();
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

const zones = () => [...document.querySelectorAll(".monaco-editor .ai-review-zone")].map((z) => ({
  title: z.querySelector(".ai-review-zone-title")?.textContent,
  old: z.querySelector(".ai-review-old")?.textContent ?? null,
}));

const float = () => {
  const bar = [...document.querySelectorAll(".ai-review-float")].find((b) => b.style.display !== "none" && b.offsetParent);
  return bar ? bar.querySelector(".ai-review-float-label").textContent : null;
};

export default [
  {
    name: "the assistant's changes wait in the editor block by block: Reject puts one block's old lines back on disk, Alt+Y accepts the other, and the assistant is told what was rejected",
    async run(t) {
      const dir = t.dir("review-blocks", { "list.txt": LINES });
      const file = path.join(dir, "list.txt");
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("edit_file", { path: "list.txt", old_str: "two\n", new_str: "TWO\n" })] },
        { blocks: [reply.tool("edit_file", { path: "list.txt", old_str: "seven\n", new_str: "seven\nseven and a half\n" })] },
        { blocks: [reply.text("Changed two lines.")] },
        { blocks: [reply.text("Understood.")] },
      );
      const r = await t.page(async ({ file, zonesSrc, floatSrc }) => {
        const zones = eval("(" + zonesSrc + ")");
        const float = eval("(" + floatSrc + ")");
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("change the list");
          out.ready = !!(await __t.until(() => zones().length === 2 && float(), 8000));
          out.zones = zones();
          out.float = float();
          out.active = app.explorer.active();
          out.hunks = app.aiReview.hunks(file).map((h) => [h.a, h.al, h.b, h.bl]);
          out.added = document.querySelectorAll(".monaco-editor .ai-review-added").length > 0;
          out.chatBadge = document.querySelector("#panel-ai .ai-changes .ai-changes-pending")?.dataset.n ?? null;
          const first = [...document.querySelectorAll(".monaco-editor .ai-review-zone")].find((z) => /1 of 2/.test(z.textContent));
          first.querySelector(".ai-review-btn.is-reject").click();
          out.afterReject = !!(await __t.until(() => zones().length === 1 && app.aiReview.hunks(file).length === 1, 5000));
          out.text1 = editor.getModel().getValue();
          out.dirty = app.explorer.isDirty(file);
          editor.focus();
          editor.setPosition({ lineNumber: 8, column: 1 });
          out.altY = __t.key({ key: "y", altKey: true }, document.activeElement);
          out.afterAccept = !!(await __t.until(() => zones().length === 0 && !float() && app.aiReview.pending().length === 0, 5000));
          out.text2 = editor.getModel().getValue();
          out.chatBadgeAfter = !!(await __t.until(() => !document.querySelector("#panel-ai .ai-changes .ai-changes-pending"), 3000));
          await app.aiChat.send("thanks");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { file, zonesSrc: zones.toString(), floatSrc: float.toString() }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(r.ready, JSON.stringify(r));
      t.eq(r.active, file);
      t.eq(r.hunks, [[1, 1, 1, 1], [7, 0, 7, 1]]);
      t.eq(r.zones, [
        { title: "Changed by AI · +1 −1 · 1 of 2", old: "two" },
        { title: "Added by AI · +1 · 2 of 2", old: null },
      ]);
      t.ok(/^AI changes · \d of 2$/.test(r.float), r.float);
      t.eq(r.added, true);
      t.eq(r.chatBadge, "2");
      t.eq(r.afterReject, true);
      t.eq(r.text1, "one\ntwo\nthree\nfour\nfive\nsix\nseven\nseven and a half\neight\n");
      t.eq(fs.readFileSync(file, "utf8"), "one\ntwo\nthree\nfour\nfive\nsix\nseven\nseven and a half\neight\n");
      t.eq(r.dirty, false);
      t.eq(r.altY, true);
      t.eq(r.afterAccept, true);
      t.eq(r.text2, r.text1);
      t.eq(r.chatBadgeAfter, true);
      const last = t.ai.claudeRequests().at(-1).body.messages.at(-1).content;
      t.ok(last[0].text.startsWith("<cooper_note>") && /rejected/.test(last[0].text) && /list\.txt \(1 block\)/.test(last[0].text), JSON.stringify(last[0]));
    },
  },
  {
    name: "edits you make yourself outside the assistant's blocks are not offered for review, Reject all keeps them, and Ctrl+Z brings the rejected block back for review",
    async run(t) {
      const dir = t.dir("review-mine", { "list.txt": LINES });
      const file = path.join(dir, "list.txt");
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("edit_file", { path: "list.txt", old_str: "two\nthree\n", new_str: "2\n3\n" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async ({ file }) => {
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("use digits");
          out.ready = !!(await __t.until(() => app.aiReview.hunks(file).length === 1, 8000));
          const model = editor.getModel();
          editor.executeEdits("keyboard", [{ range: new monaco.Range(5, 1, 5, 1), text: "my " }]);
          editor.executeEdits("keyboard", [{ range: new monaco.Range(1, 4, 1, 4), text: "\nzero" }]);
          editor.executeEdits("keyboard", [{ range: new monaco.Range(9, 6, 9, 6), text: "!" }]);
          await __t.sleep(400);
          out.hunks = app.aiReview.hunks(file).map((h) => [h.a, h.al, h.b, h.bl, h.old.join("|")]);
          out.zones = document.querySelectorAll(".monaco-editor .ai-review-zone").length;
          await app.commands.exec("ai.review.rejectFile");
          out.afterReject = !!(await __t.until(() => app.aiReview.hunks(file).length === 0 && !document.querySelector(".monaco-editor .ai-review-zone"), 5000));
          out.text = model.getValue();
          editor.focus();
          editor.trigger("test", "undo", null);
          out.back = !!(await __t.until(() => app.aiReview.hunks(file).length === 1 && document.querySelectorAll(".monaco-editor .ai-review-zone").length === 1, 5000));
          out.undone = model.getValue();
          app.aiReview.acceptFile(file);
          out.cleared = !!(await __t.until(() => !document.querySelector(".monaco-editor .ai-review-zone"), 3000));
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { file }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.ready, true);
      t.eq(r.hunks, [[2, 2, 2, 2, "two|three"]]);
      t.eq(r.zones, 1);
      t.eq(r.afterReject, true);
      t.eq(r.text, "one\nzero\ntwo\nthree\nfour\nmy five\nsix\nseven\neight!\n");
      t.eq(fs.readFileSync(file, "utf8"), r.text);
      t.eq(r.back, true);
      t.eq(r.undone, "one\nzero\n2\n3\nfour\nmy five\nsix\nseven\neight!\n");
      t.eq(r.cleared, true);
    },
  },
  {
    name: "rejecting a file the assistant created moves it to the trash, and with the setting off nothing waits for review",
    async run(t) {
      const dir = t.dir("review-new", { "README.md": "hi\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "notes.txt", content: "a\nb\n" })] },
        { blocks: [reply.text("Wrote it.")] },
        { blocks: [reply.tool("write_file", { path: "other.txt", content: "c\n" })] },
        { blocks: [reply.text("Wrote another.")] },
      );
      const notes = path.join(dir, "notes.txt");
      const other = path.join(dir, "other.txt");
      const r = await t.page(async ({ notes, other }) => {
        const out = {};
        try {
          app.aiChat.open();
          await app.aiChat.send("write notes");
          out.ready = !!(await __t.until(() => app.aiReview.hunks(notes).length === 1 && document.querySelector(".monaco-editor .ai-review-zone"), 8000));
          out.title = document.querySelector(".monaco-editor .ai-review-zone-title")?.textContent;
          document.querySelector(".ai-review-float .ai-review-btn.is-reject").click();
          out.gone = !!(await __t.until(async () => !(await app.fsx.exists(notes)) && !app.explorer.openPaths().includes(notes), 5000));
          out.pending = app.aiReview.pending();
          app.updateConfig("aiReviewChanges", false);
          await app.aiChat.send("write another");
          await __t.until(() => app.explorer.active() === other, 8000);
          await __t.sleep(300);
          out.off = { hunks: app.aiReview.hunks(other).length, zones: document.querySelectorAll(".monaco-editor .ai-review-zone").length, pending: app.aiReview.pending() };
          app.updateConfig("aiReviewChanges", true);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { notes, other }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.ready, true);
      t.eq(r.title, "Added by AI · +2");
      t.eq(r.gone, true);
      t.eq(fs.existsSync(notes), false);
      t.eq(r.pending, []);
      t.eq(r.off, { hunks: 0, zones: 0, pending: [] });
      t.eq(fs.readFileSync(other, "utf8"), "c\n");
    },
  },
];
