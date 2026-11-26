import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 8000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

export default [
  {
    name: "add-ons buttons with a real mouse: an extension's Turn off, Turn on and Remove, Open extensions folder, Create with AI, and Select all / Clear on a filtered list",
    async run(t) {
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const ext = t.dir("duck-ext", {
        "cooper-extension.json": JSON.stringify({ name: "duck-snips", displayName: "Duck Snippets", version: "0.1.0", publisher: "tester", description: "Quacks.", snippets: [{ language: "javascript", file: "s.json" }] }),
        "s.json": JSON.stringify({ Quack: { prefix: "quack", body: ["console.log('quack');"] } }),
      });
      await t.page(pageHelpers);
      const added = await t.page(async (p) => {
        await __t.closeAll();
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        const pending = app.extensions.add(p);
        await __t.answerConfirm(true, 4000);
        const a = await pending;
        window.__opened = [];
        if (!window.__systemReal) {
          window.__systemReal = window.fileOps.system;
          window.fileOps.system = (cmd, args) => (cmd === "open_path" ? (window.__opened.push(args?.path || ""), Promise.resolve(null)) : window.__systemReal(cmd, args));
        }
        return a?.id || null;
      }, ext);
      t.ok(added, "the test extension is added");
      try {
        await d.left('document.getElementById("btn-addons")');
        const card = '[...document.querySelectorAll("#panel-addons .ai-card")].find((c) => c.dataset.provider === "ext-' + added + '")';
        t.ok(await until(t, new Function("return !!" + card), 15000), "its card is on the Add-ons page");
        await until(t, () => document.querySelectorAll('#panel-addons .ai-card[data-provider^="ext-official-"]').length + app.extensions.official().filter((o) => o.installed).length === app.extensions.official().length, 15000);
        await t.sleep(800);
        const btn = (label) => '[...(' + card + ').querySelectorAll("button")].find((b) => b.textContent.trim() === ' + JSON.stringify(label) + ')';
        const status = () => t.page(new Function("return (" + card + ")?.textContent || ''"));

        await t.page(new Function(card.replace(/^/, "const c = ") + "; c.scrollIntoView({ block: 'center' }); return true;"));
        await t.sleep(300);
        await d.left(btn("Turn off"));
        t.ok(await until(t, new Function("return /Turned off/.test((" + card + ")?.textContent || '')")), "Turn off: " + (await status()).slice(0, 120));
        await t.page(new Function(card.replace(/^/, "const c = ") + "; c.scrollIntoView({ block: 'center' }); return true;"));
        await t.sleep(600);
        await d.left(btn("Turn on"));
        const onOk = await until(t, new Function("return /Active/.test((" + card + ")?.textContent || '')"));
        if (!onOk) {
          const dbg = await t.page(new Function("const b = " + btn("Turn on") + "; const r = b?.getBoundingClientRect(); const seen = (window.__seen || []).slice(-4); b?.click(); return new Promise((res) => setTimeout(() => res({ seen, rect: r && [r.left, r.top, r.width, r.height], after: (" + card + ")?.textContent.slice(0, 120) }), 1500));"));
          t.ok(false, "Turn on did not turn it on: " + JSON.stringify(dbg));
        }

        await t.page(() => { document.querySelector("#panel-addons .ext-bar")?.scrollIntoView({ block: "center" }); return true; });
        await t.sleep(200);
        await d.left('[...document.querySelectorAll("#panel-addons .ext-bar button")].find((b) => b.textContent.trim() === "Open extensions folder")');
        t.ok(await until(t, () => window.__opened.length === 1 && /extensions/.test(window.__opened[0]), 4000), "Open extensions folder asks to open the folder: " + JSON.stringify(await t.page(() => ({ opened: window.__opened, toasts: __t.toasts().slice(-2) }))));

        await t.page(new Function(card.replace(/^/, "const c = ") + "; c.scrollIntoView({ block: 'center' }); return true;"));
        await t.sleep(600);
        await d.left(btn("Remove"));
        t.ok(await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", 4000), "Remove asks first");
        await d.left('document.getElementById("custom-confirm-ok")');
        t.ok(await until(t, new Function("return !(" + card + ")")), "Remove takes the card away");
        t.ok(await t.page((id) => !app.extensions.list().some((x) => x.id === id), added), "and the extension");

        await t.page(() => { document.querySelector("#panel-addons .addons-filter")?.scrollIntoView({ block: "center" }); return true; });
        await d.left('document.querySelector("#panel-addons .addons-filter")');
        await d.type("rust");
        await t.sleep(500);
        const selectAll = '[...document.querySelectorAll("#panel-addons button")].find((b) => /^Select all \\d+ shown$/.test(b.textContent.trim()))';
        t.ok(await until(t, new Function("return !!" + selectAll), 4000), "a filter offers Select all");
        await d.left(selectAll);
        const install = '[...document.querySelectorAll("#panel-addons button")].find((b) => /^Install selected/.test(b.textContent.trim()))';
        t.ok(await until(t, new Function("return !!" + install), 3000), "Select all ticks them and offers Install selected");
        await d.left('[...document.querySelectorAll("#panel-addons button")].find((b) => b.textContent.trim() === "Clear")');
        t.ok(await until(t, new Function("return !" + install), 3000), "Clear unticks them");
        await d.left('document.querySelector("#panel-addons .addons-filter")');
        await d.key("ctrl+a");
        await d.key("BackSpace");

        await t.page(() => { document.querySelector("#panel-addons .ext-bar")?.scrollIntoView({ block: "center" }); return true; });
        await t.sleep(200);
        await d.left('[...document.querySelectorAll("#panel-addons .ext-bar button")].find((b) => b.textContent.trim() === "Create with AI…")');
        t.ok(await until(t, () => /Make a Cooper extension that/.test(document.querySelector("#panel-ai .ai-textarea")?.value || ""), 5000), "Create with AI starts the request in the AI panel: " + JSON.stringify(await t.page(() => document.querySelector("#panel-ai .ai-textarea")?.value)));
      } finally {
        await t.page(async (id) => {
          if (window.__systemReal) { window.fileOps.system = window.__systemReal; window.__systemReal = null; }
          if (app.extensions.list().some((x) => x.id === id)) { const ok = window.ui.confirm; window.ui.confirm = async () => true; try { await app.extensions.remove(id); } finally { window.ui.confirm = ok; } }
          const ta = document.querySelector("#panel-ai .ai-textarea");
          if (ta) ta.value = "";
          const r = document.getElementById("right-panel");
          if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
          return true;
        }, added);
      }
    },
  },
];
