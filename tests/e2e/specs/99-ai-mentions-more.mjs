import http from "node:http";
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
    app.updateConfig("aiDocs", []);
    await __t.until(() => (app.explorer.index() || []).length > 0, 8000);
    return true;
  }, { dir, key: t.ai.key });
  t.ai.reset();
}

const typeInto = async (text) => {
  const input = document.querySelector("#panel-ai .ai-textarea");
  input.focus();
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  input.dispatchEvent(new Event("input"));
  await __t.sleep(60);
};
const rows = () => [...document.querySelectorAll("#panel-ai .ai-mention-row")].map((r) => r.textContent.trim());
const choose = (match) => {
  const row = [...document.querySelectorAll("#panel-ai .ai-mention-row")].find((r) => r.textContent.includes(match));
  if (!row) return false;
  row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  return true;
};
const helpers = { typeSrc: typeInto.toString(), rowsSrc: rows.toString(), chooseSrc: choose.toString() };
const lastUserText = (req) => {
  const last = req.body.messages.at(-1).content;
  return Array.isArray(last) ? last.filter((b) => b.type === "text").map((b) => b.text).join("\n---\n") : String(last);
};

export default [
  {
    name: "@symbol: finds a function by name (without a language server too) and attaches its code with its comment; @docs: reads a documentation page, attaches it and keeps it in the list for next time",
    async run(t) {
      const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>Hen API</title><h1>Hen API</h1><p>cluck(times) makes the hen cluck that many times.</p>"); });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const url = "http://127.0.0.1:" + server.address().port + "/hen";
      const dir = t.dir("mentions-more", {
        "src/math.js": "// Adds two numbers.\nexport function addNumbers(a, b) {\n  return a + b;\n}\n\nexport function other() {\n  return 1;\n}\n",
      });
      try {
        await fresh(t, dir);
        t.ai.state.claude.push({ blocks: [reply.text("Got it.")] });
        const r = await t.page(async ({ h, url }) => {
          const typeInto = eval("(" + h.typeSrc + ")");
          const rows = eval("(" + h.rowsSrc + ")");
          const choose = eval("(" + h.chooseSrc + ")");
          const out = {};
          try {
            app.aiChat.open();
            await typeInto("explain @symbol:");
            out.emptyRow = rows()[0] || "";
            await typeInto("explain @symbol:addN");
            out.found = !!(await __t.until(() => rows().some((x) => x.trim().startsWith("addNumbers")), 8000));
            out.symbolRows = rows();
            choose("addNumbers");
            await typeInto(document.querySelector("#panel-ai .ai-textarea").value + "@docs:" + url);
            out.docRow = rows()[0] || "";
            choose("Read " + url);
            out.pills = [...document.querySelectorAll("#panel-ai .ai-att")].map((p) => p.textContent.trim());
            await app.aiChat.send(document.querySelector("#panel-ai .ai-textarea").value.trim() + " please");
            await typeInto("@docs:");
            out.saved = !!(await __t.until(() => rows().some((x) => x.includes("Hen API")), 5000));
            await typeInto("");
          } catch (e) { out.error = String(e?.stack || e); }
          return out;
        }, { h: helpers, url }, 40000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.ok(/Type a name to find a symbol/.test(r.emptyRow), r.emptyRow);
        t.eq(r.found, true, JSON.stringify(r.symbolRows));
        t.ok(r.symbolRows.some((x) => x.includes("src/math.js:2")), JSON.stringify(r.symbolRows));
        t.ok(r.docRow.startsWith("Read " + url), r.docRow);
        t.eq(r.pills, ["@symbol addNumbers", "@docs " + url]);
        const sent = lastUserText(t.ai.claudeRequests()[0]);
        t.ok(sent.includes('<attached_symbol name="addNumbers" path="src/math.js" lines="1-4">\n// Adds two numbers.\nexport function addNumbers(a, b) {\n  return a + b;\n}\n</attached_symbol>'), sent);
        t.ok(sent.includes('<attached_docs url="' + url + '">') && sent.includes("# Hen API") && sent.includes("cluck(times) makes the hen cluck"), sent);
        t.eq(r.saved, true);
      } finally {
        server.close();
      }
    },
  },
  {
    name: "@pr: lists the open pull requests of the GitHub project and attaches one with its changes",
    needs: ["git"],
    async run(t) {
      const repo = "cooper-test/coop";
      t.github.addPull(repo, { number: 7, title: "Count eggs", body: "Adds an egg counter.", user: { login: "hen" }, head: { ref: "eggs", label: "hen:eggs" }, base: { ref: "main" }, additions: 3, deletions: 1, draft: false, updated_at: "2026-01-01T00:00:00Z" }, [
        { filename: "farm.js", status: "modified", additions: 3, deletions: 1, patch: "@@ -1,3 +1,5 @@\n const hens = 3;\n-let eggs = 0;\n+let eggs = 0;\n+function count() {\n+  return eggs * hens\n }" },
      ]);
      const dir = t.dir("mentions-pr", { "farm.js": "const hens = 3;\nlet eggs = 0;\n" });
      t.sh("git", ["init", "-q", "-b", "main"], dir);
      t.sh("git", ["remote", "add", "origin", "https://github.com/" + repo + ".git"], dir);
      await fresh(t, dir);
      await t.page(async (token) => { await window.__TAURI__.core.invoke("github_sign_in", { token }); return true; }, t.github.token, 20000);
      t.ai.state.claude.push({ blocks: [reply.text("Looks fine.")] });
      const r = await t.page(async (h) => {
        const typeInto = eval("(" + h.typeSrc + ")");
        const rows = eval("(" + h.rowsSrc + ")");
        const choose = eval("(" + h.chooseSrc + ")");
        const out = {};
        try {
          app.aiChat.open();
          await typeInto("review @pr:");
          out.listed = !!(await __t.until(() => rows().some((x) => x.includes("Count eggs")), 10000));
          out.row = rows().find((x) => x.includes("Count eggs"));
          choose("Count eggs");
          out.pills = [...document.querySelectorAll("#panel-ai .ai-att")].map((p) => p.textContent.trim());
          await app.aiChat.send("review this");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, helpers, 40000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.listed, true);
      t.ok(/#7 · hen · eggs → main/.test(r.row), r.row);
      t.eq(r.pills, ["@pr #7"]);
      const sent = lastUserText(t.ai.claudeRequests()[0]);
      t.ok(sent.includes('<attached_pull_request number="7">') && sent.includes("Count eggs") && sent.includes("function count()"), sent.slice(0, 1500));
    },
  },
];
