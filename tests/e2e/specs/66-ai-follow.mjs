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
    app.updateConfig("aiFollowEdits", true);
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

const view = () => ({
  left: document.getElementById("left-panel").classList.contains("open") ? document.getElementById("left-panel").dataset.view : "closed",
  right: document.getElementById("right-panel").classList.contains("open") ? document.getElementById("right-panel").dataset.view : "closed",
  active: app.explorer.active(),
  tabs: app.explorer.openPaths().length,
});

export default [
  {
    name: "while the assistant writes files, the file tree opens beside the chat and each new or changed file opens in the editor, and the chat keeps the keyboard",
    async run(t) {
      const dir = t.dir("follow", { "README.md": "hi\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "src/app.js", content: "console.log('hen');\n" })] },
        { blocks: [reply.tool("write_file", { path: "src/style.css", content: "body { color: red; }\n" })] },
        { blocks: [reply.tool("edit_file", { path: "src/app.js", old_str: "hen", new_str: "rooster" })] },
        { blocks: [reply.text("Made the project.")] },
      );
      const r = await t.page(async ({ dir, viewSrc }) => {
        const view = eval("(" + viewSrc + ")");
        const out = {};
        try {
          if (window.innerWidth < 1100) await window.__TAURI__.window.getCurrentWindow().setSize(new window.__TAURI__.window.LogicalSize(1400, 900)).catch(() => {});
          await __t.sleep(300);
          out.width = window.innerWidth;
          const left = document.getElementById("left-panel");
          if (left.classList.contains("open")) window.ui.togglePanel(left.dataset.view || "explorer");
          app.aiChat.open();
          out.before = view();
          document.querySelector("#panel-ai .ai-textarea").focus();
          await app.aiChat.send("make a small web project");
          await __t.sleep(400);
          out.after = view();
          out.tree = [...document.querySelectorAll("#panel-explorer .tree-row, #panel-explorer [data-path]")].map((e) => e.dataset.path || "").filter((p) => p.startsWith(dir + "/src/")).sort();
          out.content = editor.getModel().getValue();
          out.focus = document.activeElement?.classList.contains("ai-textarea");
          window.ui.togglePanel("explorer");
          out.closedLeft = view();
          window.ui.togglePanel("explorer");
          out.reopenedLeft = view();
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, { dir, viewSrc: view.toString() }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(r.width >= 1100, "window wide enough: " + r.width);
      t.eq(r.before, { left: "closed", right: "ai", active: null, tabs: 0 });
      t.eq(r.after, { left: "explorer", right: "ai", active: dir + "/src/app.js", tabs: 2 });
      t.eq(r.content, "console.log('rooster');\n");
      t.eq(r.focus, true);
      t.eq(r.closedLeft.right, "ai");
      t.eq(r.closedLeft.left, "closed");
      t.eq(r.reopenedLeft, { ...r.after, left: "explorer" });
    },
  },
  {
    name: "with Show the files it writes turned off, the assistant's writes leave the editor and panels alone",
    async run(t) {
      const dir = t.dir("follow-off", { "README.md": "hi\n" });
      await fresh(t, dir);
      t.ai.state.claude.push(
        { blocks: [reply.tool("write_file", { path: "quiet.txt", content: "shh\n" })] },
        { blocks: [reply.text("Done.")] },
      );
      const r = await t.page(async ({ viewSrc }) => {
        const view = eval("(" + viewSrc + ")");
        const out = {};
        try {
          const left = document.getElementById("left-panel");
          if (left.classList.contains("open")) window.ui.togglePanel(left.dataset.view || "explorer");
          app.updateConfig("aiFollowEdits", false);
          app.aiChat.open();
          await app.aiChat.send("write quietly");
          await __t.sleep(300);
          out.after = view();
        } catch (e) { out.error = String(e?.message || e); }
        finally { app.updateConfig("aiFollowEdits", true); }
        return out;
      }, { viewSrc: view.toString() }, 40000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.after, { left: "closed", right: "ai", active: null, tabs: 0 });
    },
  },
];
