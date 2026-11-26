import http from "node:http";
import { reply } from "../fakeai.mjs";

const PAGE = `<!doctype html><html><head><title>Greeter</title></head><body>
<h1>Greeter</h1>
<label>Your name <input id="name" placeholder="name"></label>
<button id="go">Greet</button>
<button id="boom">Break</button>
<a href="/about">About</a>
<p id="out"></p>
<script>
  document.getElementById("go").onclick = () => { const n = document.getElementById("name").value; document.getElementById("out").textContent = "Hello, " + n + "!"; console.log("greeted " + n); };
  document.getElementById("boom").onclick = () => { fetch("/missing"); setTimeout(() => { throw new Error("boom"); }); };
  document.getElementById("name").addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("go").click(); });
</script></body></html>`;

function serve() {
  const server = http.createServer((req, res) => {
    if (req.url === "/") { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); return; }
    if (req.url === "/about") { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>About</title><p>About this app</p>"); return; }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

export default [
  {
    name: "the AI's browser opens a local web app, reads it as numbered elements, types, clicks, sees console logs, JS errors and 404s, takes screenshots, follows links and closes; outside sites need approval",
    async run(t) {
      const server = await serve();
      const url = "http://127.0.0.1:" + server.address().port + "/";
      try {
        const r = await t.page(async (url) => {
          const out = {};
          const T = app.aiTools;
          const run = async (name, input) => T.execute(name, input, await T.plan(name, input), {});
          try {
            out.kinds = { local: (await T.plan("browser_open", { url })).kind, outside: (await T.plan("browser_open", { url: "https://example.com" })).kind };
            try { out.open = (await run("browser_open", { url })).text; }
            catch (e) { if (/No Chrome/.test(String(e?.message))) return { skip: true }; throw e; }
            out.typed = (await run("browser_type", { ref: 1, text: "Mustafa", submit: true })).text;
            out.console1 = (await run("browser_console", {})).text;
            out.clickKind = (await T.plan("browser_click", { ref: 3 })).kind;
            out.broke = (await run("browser_click", { ref: 3 })).text;
            await __t.sleep(300);
            out.console2 = (await run("browser_console", {})).text;
            const shot = await run("browser_screenshot", {});
            out.shot = { media: shot.image?.media, size: shot.image?.data?.length || 0 };
            out.eval = (await run("browser_evaluate", { expression: "document.querySelectorAll('button').length" })).text;
            out.about = (await run("browser_click", { ref: 4 })).text;
            out.stale = await run("browser_click", { ref: 99 }).then(() => "no error", (e) => String(e.message));
            out.running = app.aiBrowser.running();
            await run("browser_close", {});
            out.closed = { js: app.aiBrowser.running(), rust: await __TAURI__.core.invoke("browser_running") };
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, url, 60000);
        if (r.skip) t.skip("no Chrome, Chromium, Edge or Brave on this computer");
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.kinds, { local: "read", outside: "command" });
        t.ok(r.open.startsWith("Page: Greeter · " + url), r.open.slice(0, 200));
        t.ok(r.open.includes('[1] input[text] "Your name" placeholder="name"') && r.open.includes('[2] button "Greet"') && r.open.includes('[3] button "Break"') && r.open.includes('[4] a "About" -> /about'), r.open);
        t.ok(r.typed.includes("Hello, Mustafa!") && r.typed.includes('value="Mustafa"'), r.typed);
        t.ok(/log: greeted Mustafa/.test(r.console1), r.console1);
        t.eq(r.clickKind, "read");
        t.ok(/New errors in the browser/.test(r.broke) || /boom|404/.test(r.console2), r.broke);
        t.ok(/error: .*boom/.test(r.console2) && /network: 404 .*\/missing/.test(r.console2), r.console2);
        t.eq(r.shot.media, "image/jpeg");
        t.ok(r.shot.size > 2000, "screenshot size " + r.shot.size);
        t.eq(r.eval, "2");
        t.ok(r.about.startsWith("Page: About · " + url + "about") && r.about.includes("About this app"), r.about.slice(0, 200));
        t.ok(/no element \[99\]/.test(r.stale), r.stale);
        t.eq(r.running, true);
        t.eq(r.closed, { js: false, rust: false });
      } finally {
        server.close();
      }
    },
  },
  {
    name: "in the chat the assistant opens the page and its browser screenshot goes to the model as an image and shows in the chat",
    async run(t) {
      const server = await serve();
      const url = "http://127.0.0.1:" + server.address().port + "/";
      const dir = t.dir("browser-chat", { "index.html": "<p>hi</p>\n" });
      try {
        await t.page(async ({ dir, key }) => {
          await __t.openFolder(dir);
          if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
          app.ai.setProvider("claude");
          app.aiChat.setMode("ask");
          app.aiChat.newChat(true);
          app.aiConnect.close();
          return true;
        }, { dir, key: t.ai.key });
        t.ai.reset();
        t.ai.state.claude.push(
          { blocks: [reply.tool("browser_open", { url })] },
          { blocks: [reply.tool("browser_screenshot", {})] },
          { blocks: [reply.tool("browser_close", {})] },
          { blocks: [reply.text("The page shows a greeter.")] },
        );
        const r = await t.page(async () => {
          const out = {};
          try {
            app.aiChat.open();
            await app.aiChat.send("look at my app");
            out.cards = [...document.querySelectorAll("#panel-ai .ai-tool .ai-tool-name")].map((n) => n.textContent);
            out.img = !!document.querySelector("#panel-ai .ai-tool img.ai-shot");
            out.asked = !!document.querySelector("#panel-ai .ai-tool.is-wait");
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, null, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.cards, ["Open in browser", "Browser screenshot", "Close browser"]);
        t.eq(r.img, true);
        t.eq(r.asked, false, "a local page needs no approval even in Ask first mode");
        const reqs = t.ai.claudeRequests();
        t.ok(reqs[0].body.tools.some((x) => x.name === "browser_open"), "the browser tools are offered");
        t.ok(/browser_open on its local address/.test(JSON.stringify(reqs[0].body.system)), "the system prompt explains the browser");
        const shot = reqs[2].body.messages.at(-1).content.find((b) => b.type === "tool_result");
        t.ok(Array.isArray(shot.content) && shot.content.some((b) => b.type === "image" && b.source.media_type === "image/jpeg"), JSON.stringify(shot).slice(0, 300));
      } finally {
        server.close();
      }
    },
  },
];
