import fs from "node:fs";
import path from "node:path";
import { reply } from "../fakeai.mjs";

export default [
  {
    name: "open_folder creates a folder after approval, opens it as the project, and the chat keeps going in it",
    async run(t) {
      const start = t.dir("of-start", { "a.txt": "x\n" });
      const parent = t.dir("of-desk", {});
      const target = path.join(parent, "muzik-calar");
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("edits");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        app.aiChat.open();
        return true;
      }, { dir: start, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("open_folder", { path: target }), reply.tool("write_file", { path: "package.json", content: "{\"name\":\"muzik-calar\"}\n" })] },
        { blocks: [reply.text("Ready")] },
        { blocks: [reply.text("Still here")] },
      );
      const r = await t.page(async ({ target }) => {
        const done = app.aiChat.send("make me a music player on the desktop");
        await __t.until(() => document.querySelector("#panel-ai .ai-approve"), 15000);
        const card = document.querySelector("#panel-ai .ai-approve").closest(".ai-tool")?.textContent || document.querySelector("#panel-ai").textContent;
        document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
        await done;
        const root = app.explorer.root();
        const asked = document.querySelectorAll("#panel-ai .ai-approve").length;
        await app.aiChat.send("add a playlist");
        const tilde = await app.aiTools.plan("open_folder", { path: "~/projeler/x" });
        const home = await window.__TAURI__.path.homeDir();
        const desk = await window.__TAURI__.path.desktopDir().catch(() => "");
        let relErr = "";
        try { await app.aiTools.plan("open_folder", { path: "projeler/x" }); } catch (e) { relErr = e.message; }
        let sameErr = "";
        try { await app.aiTools.plan("open_folder", { path: target }); } catch (e) { sameErr = e.message; }
        return { card, root, asked, tilde: tilde.path, home, desk, relErr, sameErr, title: tilde.title };
      }, { target }, 60000);
      t.ok(/Create and open folder|muzik-calar/.test(r.card), r.card.slice(0, 300));
      t.eq(r.root, target);
      t.eq(r.asked, 0);
      t.eq(fs.readFileSync(path.join(target, "package.json"), "utf8"), "{\"name\":\"muzik-calar\"}\n");
      t.ok(!fs.existsSync(path.join(start, "package.json")), "package.json landed in the old project");
      t.eq(r.tilde, r.home.replace(/[\\/]+$/, "") + "/projeler/x");
      t.eq(r.title, "Create and open folder");
      t.ok(/full folder path/.test(r.relErr), r.relErr);
      t.ok(/already the open folder/.test(r.sameErr), r.sameErr);
      const reqs = t.ai.claudeRequests();
      t.eq(reqs.length, 3);
      const last = reqs[2].body;
      t.ok(last.messages.length >= 4, "the chat started over: " + last.messages.length + " messages");
      const system = typeof last.system === "string" ? last.system : (last.system || []).map((b) => b.text).join("\n");
      t.ok(system.includes("Project folder: " + target), system.slice(0, 400));
      t.ok(system.includes("Home folder: " + r.home), system.slice(0, 600));
      t.eq(system.includes("Desktop folder: "), !!r.desk);
      t.ok(reqs[0].body.tools.some((x) => x.name === "open_folder"), "open_folder is not offered");
    },
  },
];
