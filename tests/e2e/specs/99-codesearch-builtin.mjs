const PROJECT = {
  "src/cart.js": "export function addItemToBasket(basket, item) {\n  basket.items.push(item);\n  basket.total += item.price;\n}\n",
  "src/user.js": "export function loginUser(name, password) {\n  return checkPassword(name, password);\n}\n",
  "src/style.css": "body { margin: 0; }\n",
};

export default [
  {
    name: "code search with no setup: with no Ollama and no AI service, opening a folder gets the small built-in model once, indexes the project, finds code by meaning for find_code, and works offline afterwards",
    async run(t) {
      const dir = t.dir("cs-builtin", PROJECT);
      const other = t.dir("cs-builtin-other", { "a.js": "export const a = 1;\n" });
      t.ai.state.staticDownloads.length = 0;
      const r = await t.page(async ({ dir, other }) => {
        const out = {};
        const card = () => document.querySelector('#panel-addons .ai-card[data-provider="codesearch"]');
        const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
        try {
          await __t.openFolder(other);
          await app.staticEmbed.remove().catch(() => {});
          app.updateConfig("codeSearchEngine", "auto");
          app.updateConfig("codeSearchAutoDownload", true);
          await __t.openFolder(dir);
          out.ready = !!(await __t.until(() => app.codeSearch.ready() && !app.codeSearch.status().building, 20000));
          out.status = app.codeSearch.status();
          out.words = await app.staticEmbed.load().then(() => app.staticEmbed._words("addItemToBasket(basket)"));
          out.cart = (await app.codeSearch.search("add an item to the basket", 3))[0]?.path.split("/").pop();
          out.login = (await app.codeSearch.search("check the user password at login", 3))[0]?.path.split("/").pop();
          out.find = (await app.aiTools.execute("find_code", { query: "add item basket" }, { kind: "read" }, {})).text;
          app.addons.show("codesearch");
          out.card = !!(await __t.until(() => /files indexed with the built-in model/.test(status()), 5000)) && status();
          out.select = card().querySelector(".cs-engine-select")?.value;
          await __t.openFolder(other);
          out.otherReady = !!(await __t.until(() => app.codeSearch.ready(), 10000));
        } catch (e) { out.error = String(e?.stack || e); }
        app.updateConfig("codeSearchAutoDownload", false);
        return out;
      }, { dir, other }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.ready, true, JSON.stringify(r.status));
      t.eq(r.status.engine, "builtin");
      t.eq(r.status.files, 3);
      t.eq(r.words, ["add", "item", "to", "basket", "(", "basket", ")"]);
      t.eq(r.cart, "cart.js");
      t.eq(r.login, "user.js");
      t.ok(/src\/cart\.js[\s\S]*similar in meaning/.test(r.find), r.find);
      t.ok(/Ready · 3 files indexed with the built-in model/.test(r.card), r.card);
      t.eq(r.select, "auto");
      t.eq(r.otherReady, true, "another folder is indexed too, with no new download");
      t.eq(t.ai.state.staticDownloads.sort(), ["config.json", "model.safetensors", "tokenizer.json"], "each file is downloaded once");
    },
  },
];
