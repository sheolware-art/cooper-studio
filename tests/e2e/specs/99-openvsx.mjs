import { reply } from "../fakeai.mjs";
import { zip, henPackage, henVsix } from "./99-vsix.mjs";

const RUNNER = { name: "runner", publisher: "acme", displayName: "Runner", version: "1.0.0", main: "./out/main.js", contributes: { commands: [{ command: "run.it", title: "Run" }] } };
const BARN = { name: "barn-theme", publisher: "farm", displayName: "Barn Theme", version: "0.4.0", contributes: { themes: [{ label: "Barn Day", uiTheme: "vs", path: "./themes/day.json" }] } };

function hen(version) {
  return { namespace: "acme", name: "hen-lang", version, displayName: "Hen Language", publisher: "Acme", description: "Colours, comments and snippets for .hen files.", verified: true, downloads: 1250000, rating: 4.6, categories: ["Programming Languages", "Snippets"], packageJson: henPackage(version), vsix: henVsix(version) };
}

function registry(t) {
  t.openvsx.reset();
  t.openvsx.add(hen("2.1.0"));
  t.openvsx.add({ namespace: "acme", name: "runner", version: "1.0.0", displayName: "Runner", description: "Runs scripts.", downloads: 900, categories: ["Other"], packageJson: RUNNER, vsix: zip({ "extension/package.json": JSON.stringify(RUNNER), "extension/out/main.js": "" }) });
  t.openvsx.add({ namespace: "farm", name: "barn-theme", version: "0.4.0", displayName: "Barn Theme", description: "A light farm theme.", downloads: 3100, categories: ["Themes"], packageJson: BARN, vsix: zip({ "extension/package.json": JSON.stringify(BARN), "extension/themes/day.json": JSON.stringify({ type: "light", colors: { "editor.background": "#fdf6e3" }, tokenColors: [] }) }) });
}

const visits = (t, re) => t.openvsx.state.requests.filter((r) => re.test(r.path)).length;

export default [
  {
    name: "Open VSX search in Add-ons finds extensions, says what one adds before downloading it, installs it after you agree with its SHA-256 checked, offers the update when a newer version is out, and refuses ones with nothing Cooper can use",
    async run(t) {
      registry(t);
      const r = await t.page(async () => {
        const out = { asked: [] };
        const confirm = ui.confirm;
        let answer = false;
        const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="vsx-' + id + '"]');
        const buttons = (id) => [...(card(id)?.querySelectorAll("button") || [])].map((b) => b.textContent + (b.disabled ? " (off)" : ""));
        const press = (id, label) => [...card(id).querySelectorAll("button")].find((b) => b.textContent === label).click();
        const search = (q, cat) => {
          const input = document.querySelector("#panel-addons .ext-vsx-input");
          if (cat != null) { const s = document.querySelector("#panel-addons .ext-vsx-cat"); s.value = cat; }
          input.value = q;
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        };
        try {
          for (const x of app.extensions.list()) await app.extensions.drop(x.id);
          ui.confirm = async (m) => { out.asked.push(m); return answer; };
          app.addons.show();
          await __t.until(() => document.querySelector("#panel-addons .ext-vsx-input"), 10000);
          out.before = app.extensions.vsx().items.length;
          search("hen");
          await __t.until(() => card("acme.hen-lang"), 10000);
          out.results = [...document.querySelectorAll("#panel-addons .ext-vsx-results .ai-card")].map((c) => c.dataset.provider);
          out.status = card("acme.hen-lang").querySelector(".ai-card-status").textContent;
          out.buttons = buttons("acme.hen-lang");
          press("acme.hen-lang", "Install");
          await __t.until(() => out.asked.length === 1, 10000);
          await __t.sleep(300);
          out.declined = app.extensions.list().length;
          answer = true;
          press("acme.hen-lang", "Install");
          await __t.until(() => app.extensions.list().some((x) => x.id === "acme.hen-lang"), 20000);
          await __t.until(() => buttons("acme.hen-lang")[0] === "Installed (off)", 5000);
          out.afterInstall = buttons("acme.hen-lang");
          out.list = app.extensions.list().map((x) => x.id + "@" + x.manifest.version);
          out.registry = app.extensions.list()[0].manifest.vscode.registry;
          out.ready = await app.textmate.ready("hen");
          app.addons.show("ext-acme.hen-lang");
          out.hint = (await __t.until(() => document.querySelector('#panel-addons .ai-card[data-provider="ext-acme.hen-lang"] .ext-vscode'), 5000))?.textContent;
        } catch (e) { out.error = String(e?.stack || e); }
        ui.confirm = confirm;
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.before, 0, "nothing is searched until you ask");
      t.eq(r.results, ["vsx-acme.hen-lang"]);
      t.eq(r.status, "Verified publisher · 1.3M downloads · ★ 4.6");
      t.eq(r.buttons, ["Install"]);
      const ask = r.asked[0] || "";
      t.ok(ask.startsWith("Add Hen Language 2.1.0 by Acme (verified publisher) from Open VSX?"), ask);
      t.ok(/It adds 1 language, 2 embedded grammars, 1 theme, 1 snippet file\./.test(ask) && /Not added: its code \(out\/extension\.js\), which only runs in VS Code/.test(ask), ask);
      t.ok(/Cooper downloads \d+ KB from 127\.0\.0\.1:\d+ and checks it against the SHA-256 that Open VSX lists\./.test(ask), ask);
      t.eq(r.declined, 0);
      t.eq(r.afterInstall, ["Installed (off)"]);
      t.eq(r.list, ["acme.hen-lang@2.1.0"]);
      t.ok(/^127\.0\.0\.1:\d+$/.test(r.registry), r.registry);
      t.eq(r.ready, true);
      t.ok(/^From the VS Code extension Acme\.hen-lang on 127\.0\.0\.1:\d+ · not added: its code/.test(r.hint), r.hint);
      const search = t.openvsx.state.requests.find((x) => x.path === "/api/-/search");
      t.eq([search.query.query, search.query.sortBy, search.query.category], ["hen", "relevance", undefined]);
      t.eq(visits(t, /\.vsix$/), 1, "declining downloads nothing; agreeing downloads it once");
      t.eq(visits(t, /\.sha256$/), 1);

      t.openvsx.add(hen("2.2.0"));
      const u = await t.page(async () => {
        const out = { asked: [] };
        const confirm = ui.confirm;
        const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="vsx-' + id + '"]');
        const buttons = (id) => [...(card(id)?.querySelectorAll("button") || [])].map((b) => b.textContent);
        const press = (id, label) => [...card(id).querySelectorAll("button")].find((b) => b.textContent === label).click();
        const search = (q, cat) => {
          const input = document.querySelector("#panel-addons .ext-vsx-input");
          if (cat != null) { const s = document.querySelector("#panel-addons .ext-vsx-cat"); s.value = cat; }
          input.value = q;
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        };
        const toasts = () => [...document.querySelectorAll(".toast")].map((x) => x.textContent).join(" | ");
        try {
          ui.confirm = async (m) => { out.asked.push(m); return true; };
          app.addons.show();
          search("hen");
          await __t.until(() => buttons("acme.hen-lang")[0] === "Update to v2.2.0", 10000);
          press("acme.hen-lang", "Update to v2.2.0");
          await __t.until(() => app.extensions.list().some((x) => x.manifest.version === "2.2.0"), 20000);
          await __t.until(() => buttons("acme.hen-lang")[0] === "Installed", 5000);
          out.versions = app.extensions.list().map((x) => x.id + "@" + x.manifest.version);
          search("runner");
          await __t.until(() => card("acme.runner"), 10000);
          press("acme.runner", "Install");
          out.hint = (await __t.until(() => card("acme.runner")?.querySelector(".ai-ollama-hint"), 10000))?.textContent;
          out.toast = toasts();
          search("", "Themes");
          await __t.until(() => card("farm.barn-theme"), 10000);
          out.themes = [...document.querySelectorAll("#panel-addons .ext-vsx-results .ai-card")].map((c) => c.dataset.provider);
          out.askedCount = out.asked.length;
        } catch (e) { out.error = String(e?.stack || e); }
        ui.confirm = confirm;
        return out;
      }, null, 60000);
      t.eq(u.error, undefined, JSON.stringify(u));
      t.ok(/^Update Hen Language 2\.2\.0 by Acme/.test(u.asked[0]) && /This replaces the Hen Language 2\.1\.0 you have now\./.test(u.asked[0]), u.asked[0]);
      t.eq(u.versions, ["acme.hen-lang@2.2.0"]);
      t.eq(u.hint, "Nothing to add from Runner: Cooper takes languages, colouring, colour themes, file icon themes and snippets from a VS Code extension, and this one has none. What it has instead is not supported: its code (out/main.js), which only runs in VS Code, 1 command");
      t.ok(u.toast.includes("Nothing to add from Runner"), u.toast);
      t.eq(u.askedCount, 1, "nothing to add, so nothing to ask");
      t.eq(visits(t, /runner.*\.vsix$/), 0, "an extension with nothing to add is not downloaded");
      t.eq(u.themes, ["vsx-farm.barn-theme"]);
      const themed = t.openvsx.state.requests.filter((x) => x.path === "/api/-/search").at(-1).query;
      t.eq([themed.query, themed.category, themed.sortBy], ["", "Themes", "downloadCount"]);
      await t.page(async () => { for (const x of app.extensions.list()) await app.extensions.drop(x.id); return true; });
    },
  },
  {
    name: "a download whose SHA-256 does not match what Open VSX lists is thrown away and nothing is added",
    async run(t) {
      registry(t);
      t.openvsx.state.badSha.add("farm.barn-theme");
      const r = await t.page(async () => {
        for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        const err = await app.extensions.installVsx("farm.barn-theme", { ask: false, quiet: true, throw: true }).then(() => "added", (e) => String(e?.message || e));
        return { err, list: app.extensions.list().length, busy: app.extensions.vsx().job };
      }, null, 30000);
      t.eq(r.err, "The download was damaged: its SHA-256 does not match the one Open VSX lists. Try again");
      t.eq(r.list, 0);
      t.eq(r.busy, null);
      t.openvsx.state.badSha.clear();
      const again = await t.page(async () => {
        const x = await app.extensions.installVsx("farm.barn-theme", { ask: false, quiet: true, details: true, throw: true });
        const out = { id: x.ext.id, themes: x.ext.manifest.themes.map((th) => th.label) };
        await app.extensions.drop(x.ext.id);
        return out;
      }, null, 30000);
      t.eq(again, { id: "farm.barn-theme", themes: ["Barn Day"] }, "the next try works");
    },
  },
  {
    name: "the assistant searches Open VSX, adds the extension you asked for after you approve it, and is told when one has nothing Cooper can use",
    async run(t) {
      registry(t);
      const dir = t.dir("openvsx-ai", { "README.md": "hen\n" });
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiChat.setMode("ask");
        app.aiChat.newChat(true);
        app.aiConnect.close();
        for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        return true;
      }, { dir, key: t.ai.key });
      t.ai.reset();
      t.ai.state.claude.push(
        { blocks: [reply.tool("search_open_vsx", { query: "hen" })] },
        { blocks: [reply.tool("install_open_vsx", { id: "acme.runner" })] },
        { blocks: [reply.tool("install_open_vsx", { id: "acme.hen-lang" })] },
        { blocks: [reply.text("Hen Language is added.")] },
      );
      const r = await t.page(async () => {
        const out = {};
        try {
          const done = app.aiChat.send("add a VS Code extension for .hen files");
          await __t.until(() => app.aiChat.state().pending === 1, 20000);
          out.ask = document.querySelector("#panel-ai .ai-approve")?.parentElement?.textContent || "";
          document.querySelector("#panel-ai .ai-approve .modal-btn.primary").click();
          await done;
          out.list = app.extensions.list().map((x) => x.id + "@" + x.manifest.version);
          for (const x of app.extensions.list()) await app.extensions.drop(x.id);
        } catch (e) { out.error = String(e?.stack || e); }
        return out;
      }, null, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/Add from Open VSX/.test(r.ask) && /Hen Language 2\.1\.0 by Acme \(verified\) · adds 1 language, 2 embedded grammars, 1 theme, 1 snippet file · not added: its code/.test(r.ask) && /downloads \d+ KB from 127\.0\.0\.1:\d+/.test(r.ask), r.ask);
      t.eq(r.list, ["acme.hen-lang@2.1.0"]);
      const reqs = t.ai.claudeRequests();
      t.ok(["search_open_vsx", "install_open_vsx"].every((n) => reqs[0].body.tools.some((x) => x.name === n)), "the tools are offered");
      const result = (i) => reqs[i].body.messages.at(-1).content[0];
      t.ok(/^Open VSX \(127\.0\.0\.1:\d+\) has 1 for "hen":\n- acme\.hen-lang v2\.1\.0 · Hen Language: Colours, comments and snippets for \.hen files\. · 1250000 downloads · verified publisher\nAdd one with install_open_vsx\.$/.test(result(1).content), result(1).content);
      t.eq(result(2).is_error, true);
      t.ok(/Nothing to add from Runner/.test(result(2).content), result(2).content);
      t.ok(!result(3).is_error && /^Added Hen Language 2\.1\.0 from Open VSX as the Cooper extension acme\.hen-lang · it adds 1 language/.test(result(3).content) && /Not added \(tell the user\): its code/.test(result(3).content), result(3).content);
    },
  },
];
