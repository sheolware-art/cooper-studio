import { reply } from "../fakeai.mjs";

const PROJECT = {
  "src/cart.js": "export function addItemToBasket(basket, item) {\n  basket.items.push(item);\n  basket.total += item.price;\n}\n",
  "src/user.js": "export function loginUser(name, password) {\n  return checkPassword(name, password);\n}\n",
  "src/style.css": "body { margin: 0; }\n",
};

export default [
  {
    name: "code search without Ollama: pick OpenAI or Gemini embeddings in the card, index only when asked, find code by meaning, keep the index up to date, and find_code uses it",
    async run(t) {
      const dir = t.dir("cs-cloud", PROJECT);
      const other = t.dir("cs-cloud-other", { "a.js": "const a = 1;\n" });
      const r = await t.page(async ({ dir, other, key }) => {
        const out = {};
        const card = () => document.querySelector('#panel-addons .ai-card[data-provider="codesearch"]');
        const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
        try {
          await __t.openFolder(dir);
          await __t.until(() => (app.explorer.index() || []).length >= 3, 8000);
          await app.ai.setKey("openai", key);
          await app.ai.setKey("gemini", key);
          await app.ai.setKey("claude", key);
          app.ai.setProvider("claude");
          app.updateConfig("codeSearchEngine", "ollama");
          app.addons.show("codesearch");
          out.options = !!(await __t.until(() => card()?.querySelectorAll(".cs-engine-select option").length >= 3, 8000));
          out.labels = [...card().querySelectorAll(".cs-engine-select option")].map((o) => o.textContent);
          const sel = card().querySelector(".cs-engine-select");
          sel.value = "openai";
          sel.dispatchEvent(new Event("change"));
          out.engine = app.config.codeSearchEngine;
          out.waiting = !!(await __t.until(() => /not indexed yet/.test(status()), 5000));
          await __t.sleep(600);
          out.indexedByItself = app.codeSearch.status().files;
          [...card().querySelectorAll("button")].find((b) => b.textContent === "Index this project").click();
          out.ready = !!(await __t.until(() => app.codeSearch.ready() && !app.codeSearch.status().building, 10000));
          out.status = status();
          out.hits = (await app.codeSearch.search("add an item to the basket", 3)).map((h) => h.path.split("/").pop());
          out.login = (await app.codeSearch.search("check the user's password at login", 3)).map((h) => h.path.split("/").pop())[0];
          out.find = (await app.aiTools.execute("find_code", { query: "add item basket" }, { kind: "read" }, {})).text;

          await __t.openFolder(other);
          await __t.sleep(800);
          out.otherFiles = app.codeSearch.status().files;
          await __t.openFolder(dir);
          out.back = !!(await __t.until(() => app.codeSearch.ready() && !app.codeSearch.status().building, 8000));

          app.updateConfig("codeSearchEngine", "gemini");
          app.codeSearch.repaint();
          await app.codeSearch.build();
          out.gemini = { ready: app.codeSearch.ready(), engine: app.codeSearch.status().engine, top: (await app.codeSearch.search("add an item to the basket", 1))[0]?.path.split("/").pop() };
          app.updateConfig("codeSearchEngine", "ollama");
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, { dir, other, key: t.ai.key }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.options, true, JSON.stringify(r.labels));
      t.ok(r.labels.includes("OpenAI embeddings (sends your code to OpenAI)") && r.labels.includes("Gemini embeddings (sends your code to Gemini)"), JSON.stringify(r.labels));
      t.eq(r.engine, "openai");
      t.eq(r.waiting, true);
      t.eq(r.indexedByItself, 0, "nothing is sent before you ask");
      t.eq(r.ready, true);
      t.ok(/Ready · 3 files indexed with text-embedding-3-small/.test(r.status), r.status);
      t.eq(r.hits[0], "cart.js");
      t.eq(r.login, "user.js");
      t.ok(/src\/cart\.js[\s\S]*similar in meaning/.test(r.find), r.find);
      t.eq(r.otherFiles, 0, "a folder you never indexed with OpenAI is not sent");
      t.eq(r.back, true, "a project you indexed is kept up to date when you open it again");
      t.eq(r.gemini, { ready: true, engine: "gemini", top: "cart.js" });
      const emb = t.ai.state.embeddings;
      const openai = emb.filter((e) => e.provider === "openai");
      t.ok(openai.length >= 2 && openai.every((e) => e.model === "text-embedding-3-small"), JSON.stringify(emb));
      const gemini = emb.filter((e) => e.provider === "gemini");
      t.ok(gemini.some((e) => e.tasks.includes("RETRIEVAL_DOCUMENT")) && gemini.some((e) => e.tasks.includes("RETRIEVAL_QUERY")) && gemini.every((e) => e.model === "gemini-embedding-001"), JSON.stringify(gemini));
      const docs = t.ai.state.requests.filter((x) => x.path.endsWith("/embeddings")).flatMap((x) => x.body?.input || []);
      t.ok(docs.some((x) => /^src\/cart\.js\nexport function addItemToBasket/.test(x)), "each part is sent with its path: " + JSON.stringify(docs).slice(0, 300));
    },
  },
];
