import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const serveScript = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fakeollama-serve.mjs");

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

export default [
  {
    name: "Code search model installs in Ollama, indexes the project and find_code ranks by meaning",
    async run(t) {
      const port = await freePort();
      const server = spawn(process.execPath, [serveScript], { env: { ...process.env, OLLAMA_HOST: "127.0.0.1:" + port }, stdio: "ignore" });
      try {
        await new Promise((r) => setTimeout(r, 400));
        const dir = t.dir("cs", {
          "auth.py": "def check_credentials(user, secret):\n    return verify(user, secret)\n",
          "colors.py": "PALETTE = ['red', 'green', 'blue']\n",
          "notes.md": "Shopping list: bread, milk.\n",
          ".env": "TOKEN=password-validated\n",
        });
        const r = await t.page(async ({ dir, port }) => {
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="codesearch"]');
          const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
          const out = {};
          const url = app.config.ollamaUrl;
          try {
            app.updateConfig("ollamaUrl", "http://127.0.0.1:" + port);
            await __t.openFolder(dir);
            app.addons.show("codesearch");
            await __t.until(() => /Not installed/.test(status()), 10000);
            out.before = status();
            [...card().querySelectorAll("button")].find((b) => b.textContent === "Install").click();
            await __t.until(() => /files indexed/.test(status()), 20000);
            out.ready = status();
            const hits = await app.codeSearch.search("where is the password validated", 3);
            out.first = hits[0].path.split("/").pop();
            out.indexed = app.codeSearch.status().files;
            const tool = await app.aiTools.execute("find_code", { query: "where is the password validated" }, {}, {});
            out.tool = tool.text;
          } catch (e) {
            out.error = String(e?.message || e);
            out.status = status();
          } finally {
            app.updateConfig("ollamaUrl", url);
          }
          return out;
        }, { dir, port }, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.ok(/Not installed/.test(r.before), r.before);
        t.eq(r.ready, "Ready · 3 files indexed");
        t.eq(r.first, "auth.py");
        t.ok(/^1\. auth\.py.*similar in meaning/m.test(r.tool), r.tool);
        t.ok(/closest parts: lines 1-2 \(def check_credentials/.test(r.tool), r.tool);
        t.ok(/ranked by words and by meaning/.test(r.tool), r.tool);
        t.ok(!/\.env/.test(r.tool), r.tool);
      } finally {
        server.kill();
      }
    },
  },
];
