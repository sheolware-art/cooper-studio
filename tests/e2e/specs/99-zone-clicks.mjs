import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";
import { reply } from "../fakeai.mjs";

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

const hits = (sel) => `(() => { const b = ${sel}; if (!b) return "missing"; const r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2); return b === h || b.contains(h) ? "ok" : (h?.className || h?.nodeName); })()`;

export default [
  {
    name: "buttons inside the editor with a real mouse: the AI review block's Reject and Accept, the git change peek's buttons and the REST answer's Headers all take real clicks",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("zone-clicks", { "list.txt": "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n" });
      const file = path.join(dir, "list.txt");
      await t.page(pageHelpers);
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
      t.ai.state.claude.push(
        { blocks: [reply.tool("edit_file", { path: "list.txt", old_str: "two\n", new_str: "TWO\n" })] },
        { blocks: [reply.tool("edit_file", { path: "list.txt", old_str: "seven\n", new_str: "SEVEN\n" })] },
        { blocks: [reply.text("Changed two lines.")] },
        { blocks: [reply.text("Understood.")] },
      );
      try {
        await t.page(async () => { app.aiChat.open(); await app.aiChat.send("change the list"); return true; });
        t.ok(await until(t, () => document.querySelectorAll(".monaco-editor .ai-review-zone").length === 2, 10000), "two changes wait for review");
        const reject = '[...document.querySelectorAll(".monaco-editor .ai-review-zone")].find((z) => /1 of 2/.test(z.textContent)).querySelector(".ai-review-btn.is-reject")';
        t.eq(await t.page(new Function("return " + hits(reject))), "ok", "the block's Reject button is under the mouse, not hidden behind the text");
        await d.left(reject);
        t.ok(await until(t, (f) => app.aiReview.hunks(f).length === 1, 5000, file), "a real click on Reject takes that block back");
        const accept = 'document.querySelector(".monaco-editor .ai-review-zone .ai-review-btn.is-accept")';
        await d.left(accept);
        t.ok(await until(t, () => app.aiReview.pending().length === 0, 5000), "a real click on Accept keeps the other");
        await t.page(async () => { await app.saveFile(); return true; });
        t.eq(fs.readFileSync(file, "utf8"), "one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\neight\n", "the file has only the accepted change");
      } finally {
        await t.page(() => { app.updateConfig("aiReviewChanges", false); app.aiChat.setMode("ask"); const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "ai"); return true; });
      }

      const git = (...a) => t.sh("git", a, dir);
      git("init", "-q", "-b", "main");
      git("config", "user.email", "hen@example.com");
      git("config", "user.name", "Hen");
      git("add", ".");
      git("commit", "-qm", "start");
      fs.writeFileSync(file, "one\ntwo\nthree changed\nfour\nfive\nsix\nSEVEN\neight\n");
      await t.page(async (f) => { await app.openFile(f); await app.refreshExplorer?.(); return true; }, file);
      await t.sleep(1500);
      await t.page(() => { editor.focus(); editor.setPosition({ lineNumber: 3, column: 1 }); return true; });
      await until(t, () => !!window.app.gitGutter, 4000);
      const opened = await t.page(async () => { const p = window.app.gitGutter?.peek?.(editor, 3) ?? window.app.gitGutter?.showAt?.(3); await __t.sleep(400); return !!document.querySelector(".cooper-peek") || p; });
      if (!(await t.page(() => !!document.querySelector(".cooper-peek")))) {
        await d.right('[...document.querySelectorAll(".editor-group.is-focused .view-line")][2]');
        await d.left('[...document.querySelectorAll(".context-menu .menu-item")].find((n) => n.offsetParent && /Show what changed here/.test(n.textContent))');
      }
      t.ok(await until(t, () => !!document.querySelector(".cooper-peek"), 4000), "the change peek opens: " + opened);
      const close = '[...document.querySelectorAll(".cooper-peek .cooper-peek-btn")].find((b) => /Close/.test(b.title || b.dataset.tip || b.dataset.promoTitle || ""))';
      t.eq(await t.page(new Function("return " + hits(close))), "ok", "the peek's buttons are under the mouse");
      await d.left(close);
      t.ok(await until(t, () => !document.querySelector(".cooper-peek"), 3000), "a real click on Close closes it");

      const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json", "x-hen": "cluck" }); res.end(JSON.stringify({ eggs: 12 })); });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      try {
        fs.writeFileSync(path.join(dir, "api.http"), "GET http://127.0.0.1:" + server.address().port + "/eggs\n");
        await t.page(async (p) => { await app.openFile(p); const one = await app.rest.send(editor.getModel(), 0); return one.status; }, path.join(dir, "api.http"));
        t.ok(await until(t, () => !!document.querySelector(".rest-response .rest-body"), 6000), "the REST answer shows under the request");
        const headers = '[...document.querySelectorAll(".rest-response .rest-btn")].find((b) => /^Headers/.test(b.textContent))';
        t.eq(await t.page(new Function("return (async () => { let v; for (let i = 0; i < 20; i++) { v = " + hits(headers) + "; if (v === \"ok\") return v; await new Promise((r) => setTimeout(r, 100)); } return v; })()")), "ok", "its buttons are under the mouse");
        await d.left(headers);
        t.ok(await until(t, () => /x-hen: cluck/.test(document.querySelector(".rest-response .rest-headers")?.textContent || ""), 3000), "a real click on Headers shows the headers");
      } finally {
        server.close();
      }
    },
  },
];
