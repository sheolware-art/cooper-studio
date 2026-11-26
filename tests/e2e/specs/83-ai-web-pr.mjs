import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { reply } from "../fakeai.mjs";

const DOC = `<!doctype html><html><head><title>Hen API · Docs</title><meta name="description" content="How to lay eggs with the Hen API."><script>window.secret = "SCRIPT-SHOULD-NOT-SHOW";</script><style>.x{color:red}</style></head>
<body><nav>NAV-SHOULD-NOT-SHOW <a href="/home">Home</a></nav>
<main><h1>Laying eggs</h1><p>Call <code>lay()</code> to lay one egg. See the <a href="/guide/nest">nest guide</a>.</p>
<h2>Example</h2><pre><code class="language-js">const egg = hen.lay({ color: "brown" });
console.log(egg);</code></pre>
<ul><li>brown</li><li>white</li></ul>
<table><tr><th>Option</th><th>Default</th></tr><tr><td>color</td><td>white</td></tr></table></main>
<footer>FOOTER-SHOULD-NOT-SHOW</footer></body></html>`;

function server() {
  const long = "<html><head><title>Long</title></head><body><main>" + Array.from({ length: 2500 }, (_, i) => "<p>Line " + i + " of the long hen story.</p>").join("") + "</main></body></html>";
  const srv = http.createServer((req, res) => {
    if (req.url === "/docs") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(DOC); }
    if (req.url === "/long") { res.writeHead(200, { "content-type": "text/html" }); return res.end(long); }
    if (req.url === "/data.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"hens":3,"eggs":[1,2]}'); }
    if (req.url === "/old") { res.writeHead(301, { location: "/docs" }); return res.end(); }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no such page");
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r({ srv, base: "http://127.0.0.1:" + srv.address().port })));
}

async function fresh(t, dir, mode) {
  await t.page(async ({ dir, mode, key }) => {
    await __t.openFolder(dir);
    await __t.closeAll();
    if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
    app.ai.setProvider("claude");
    app.aiChat.setMode(mode);
    app.aiChat.newChat(true);
    app.aiConnect.close();
    app.aiChat.open();
    try { localStorage.removeItem("cooper.ai.allow:" + dir); } catch (_) {}
    return true;
  }, { dir, mode, key: t.ai.key });
  t.ai.reset();
}

const lastResult = (req) => req.body.messages[req.body.messages.length - 1].content[0];

export default [
  {
    name: "the assistant reads web pages as clean Markdown, asks once per site with Always allow, follows redirects, pages through long pages, reads JSON and reports errors",
    async run(t) {
      const { srv, base } = await server();
      try {
        const dir = t.dir("web-read", { "README.md": "x\n" });
        await fresh(t, dir, "ask");
        t.ai.state.claude.push(
          { blocks: [reply.tool("read_web_page", { url: base + "/old" })] },
          { blocks: [reply.tool("read_web_page", { url: base + "/long" })] },
          { blocks: [reply.tool("read_web_page", { url: base + "/long", start: 30000 })] },
          { blocks: [reply.tool("read_web_page", { url: base + "/data.json" })] },
          { blocks: [reply.tool("read_web_page", { url: base + "/missing" })] },
          { blocks: [reply.tool("read_web_page", { url: "file:///etc/passwd" })] },
          { blocks: [reply.text("Read them.")] },
        );
        const r = await t.page(async () => {
          const out = {};
          const done = app.aiChat.send("read the docs");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.ask = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
          const always = document.querySelector("#panel-ai .ai-approve .ai-always");
          out.hasAlways = !!always;
          (always || document.querySelector("#panel-ai .ai-approve .modal-btn.primary")).click();
          await done;
          out.pendingAtEnd = app.aiChat.state().pending;
          return out;
        }, null, 60000);
        const reqs = t.ai.claudeRequests();
        t.ok(reqs[0].body.tools.some((x) => x.name === "read_web_page"), "tool offered");
        t.ok(/Read web page/.test(r.ask) && r.ask.includes(base + "/old"), r.ask);
        t.eq(r.hasAlways, true);
        t.eq(r.pendingAtEnd, 0);
        const doc = lastResult(reqs[1]).content;
        t.ok(doc.startsWith("# Hen API · Docs\nAddress: " + base + "/docs"), doc.slice(0, 200));
        t.ok(/# Laying eggs/.test(doc) && /## Example/.test(doc), doc);
        t.ok(/```js\nconst egg = hen\.lay\(\{ color: "brown" \}\);\nconsole\.log\(egg\);\n```/.test(doc), doc);
        t.ok(doc.includes("[nest guide](" + base + "/guide/nest)") && doc.includes("`lay()`"), doc);
        t.ok(/- brown/.test(doc) && /\| Option \| Default \|/.test(doc) && /\| color \| white \|/.test(doc), doc);
        t.ok(/How to lay eggs with the Hen API\./.test(doc), doc);
        t.ok(!/SHOULD-NOT-SHOW/.test(doc), doc);
        const part1 = lastResult(reqs[2]).content;
        t.ok(/\[The page continues: call read_web_page with start 30000/.test(part1) && /Line 0 of/.test(part1) && !/Line 2499 of/.test(part1), part1.slice(-300));
        const part2 = lastResult(reqs[3]).content;
        t.ok(/Part from character 30000 of \d+/.test(part2) && /Line 1000 of/.test(part2) && !/Line 0 of/.test(part2) && /start 60000/.test(part2), part2.slice(0, 300));
        t.ok(/"hens": 3/.test(lastResult(reqs[4]).content), lastResult(reqs[4]).content);
        t.ok(lastResult(reqs[5]).is_error && /answered 404/.test(lastResult(reqs[5]).content), lastResult(reqs[5]).content);
        t.ok(lastResult(reqs[6]).is_error && /http:\/\/ or https:\/\//.test(lastResult(reqs[6]).content), lastResult(reqs[6]).content);
      } finally {
        srv.close();
      }
    },
  },
  {
    name: "the assistant lists and reads a GitHub pull request with numbered diff lines, comments outside the diff are refused, and the review is posted only after the user approves it, even in Full control",
    needs: ["git"],
    async run(t) {
      const repo = "cooper-test/farm";
      t.github.addPull(repo, { number: 7, title: "Count eggs", body: "Adds an egg counter.", user: { login: "hen" }, head: { ref: "eggs", label: "hen:eggs" }, base: { ref: "main" }, additions: 3, deletions: 1, draft: false, updated_at: "2026-11-01T10:00:00Z" }, [
        { filename: "farm.js", status: "modified", additions: 3, deletions: 1, patch: "@@ -1,3 +1,5 @@\n const hens = 3;\n-let eggs = 0;\n+let eggs = 0;\n+function count() {\n+  return eggs * hens\n }" },
      ]);
      const dir = t.dir("pr-review", { "farm.js": "const hens = 3;\nlet eggs = 0;\n" });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["remote", "add", "origin", "https://github.com/" + repo + ".git"], dir);
      await fresh(t, dir, "full");
      await t.page(async (token) => { await window.__TAURI__.core.invoke("github_sign_in", { token }); return true; }, t.github.token, 20000);
      t.ai.state.claude.push(
        { blocks: [reply.tool("list_pull_requests", {})] },
        { blocks: [reply.tool("read_pull_request", { number: 7 })] },
        { blocks: [reply.tool("review_pull_request", { number: 7, summary: "Nice idea.", comments: [{ path: "farm.js", line: 40, body: "Wrong line" }] })] },
        { blocks: [reply.tool("review_pull_request", { number: 7, summary: "Nice idea, one bug.", verdict: "request_changes", comments: [{ path: "farm.js", line: 4, body: "Missing semicolon." }] })] },
        { blocks: [reply.text("Posted.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        const done = app.aiChat.send("review PR 7");
        await __t.until(() => app.aiChat.state().pending === 1, 20000);
        out.ask = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
        out.always = !!document.querySelector("#panel-ai .ai-approve .ai-always");
        document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
        await done;
        out.palette = app.commands.all().some((c) => c.id === "github.reviewPr");
        out.remote = app.ghReview.parseRemote("git@github.com:owner/name.git") + " " + app.ghReview.parseRemote("https://github.com/owner/name");
        return out;
      }, null, 60000);
      const reqs = t.ai.claudeRequests();
      t.ok(/#7 Count eggs · hen · eggs → main/.test(lastResult(reqs[1]).content), lastResult(reqs[1]).content);
      const pr = lastResult(reqs[2]).content;
      t.ok(/# Pull request #7: Count eggs/.test(pr) && /Repository: cooper-test\/farm/.test(pr) && /Adds an egg counter\./.test(pr), pr);
      t.ok(/\n\s+2 \+let eggs = 0;\n\s+3 \+function count\(\) \{\n\s+4 \+  return eggs \* hens\n/.test(pr) && /\n\s+-let eggs = 0;/.test(pr), pr);
      t.ok(lastResult(reqs[3]).is_error && /farm\.js:40 is not a line of the diff/.test(lastResult(reqs[3]).content), lastResult(reqs[3]).content);
      t.ok(/Review pull request/.test(r.ask) && /#7 · Request changes · Nice idea, one bug\./.test(r.ask) && /farm\.js:4 Missing semicolon\./.test(r.ask), r.ask);
      t.eq(r.always, false);
      t.eq(t.github.state.reviews, [{ repo, number: 7, body: "Nice idea, one bug.", event: "REQUEST_CHANGES", comments: [{ path: "farm.js", line: 4, side: "RIGHT", body: "Missing semicolon." }] }]);
      t.ok(/Posted the review on #7 · https:\/\/github\.com\/cooper-test\/farm\/pull\/7#pullrequestreview-1/.test(lastResult(reqs[4]).content), lastResult(reqs[4]).content);
      t.eq(r.palette, true);
      t.eq(r.remote, "owner/name owner/name");
    },
  },
  {
    name: "Whisper lists every model on Hugging Face, any of them can be downloaded and used, and the list shows notes for unknown models",
    async run(t) {
      fs.writeFileSync(path.join(t.downloads, "tree.json"), JSON.stringify([
        { type: "file", path: "ggml-tiny.en-q5_1.bin", lfs: { size: 32000000 } },
        { type: "file", path: "ggml-medium-q5_0.bin", lfs: { size: 539000000 } },
        { type: "file", path: "ggml-small.bin", lfs: { size: 487000000 } },
        { type: "file", path: "ggml-large-v3-encoder.mlmodelc.zip", lfs: { size: 1 } },
        { type: "file", path: "README.md", size: 10 },
      ]));
      fs.writeFileSync(path.join(t.downloads, "ggml-tiny.en-q5_1.bin"), Buffer.alloc(2048, 1));
      const r = await t.page(async () => {
        const W = app.aiVoice.whisper;
        const catalog = (await W.catalog()).map((m) => m.name + ":" + m.mb);
        const ch = new window.__TAURI__.core.Channel();
        await window.__TAURI__.core.invoke("whisper_get_model", { name: "tiny.en-q5_1", channel: ch });
        const st = await W.status();
        let bad = "";
        try { await window.__TAURI__.core.invoke("whisper_get_model", { name: "../evil", channel: ch }); } catch (e) { bad = String(e); }
        await W.deleteModel("tiny.en-q5_1");
        const after = (await W.status()).models.map((m) => m.name);
        const N = app.aiOllama.newer;
        const versions = [N("0.40.13", "ollama version is 0.40.9"), N("0.40.9", "0.40.13"), N("1.0.0", "0.99.99"), N("0.40.13", "0.40.13"), N("", "0.1.0")];
        return { catalog, extra: st.models.find((m) => m.name === "tiny.en-q5_1"), bad, after, versions };
      }, null, 30000);
      t.eq(r.catalog, ["tiny.en-q5_1:32", "small:487", "medium-q5_0:539"]);
      t.eq(r.extra?.installed, true);
      t.ok(/Unknown Whisper model/.test(r.bad), r.bad);
      t.ok(!r.after.includes("tiny.en-q5_1"), JSON.stringify(r.after));
      t.eq(r.versions, [true, false, true, false, false]);
    },
  },
];
