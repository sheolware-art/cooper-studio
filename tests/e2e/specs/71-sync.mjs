import fs from "node:fs";
import path from "node:path";

const EXT = {
  "cooper-extension.json": JSON.stringify({ name: "barn-sync", version: "1.0.0", languages: [{ id: "barnsync", extensions: [".barnsync"], grammar: "g.json" }] }),
  "g.json": JSON.stringify({ line: "#", keywords: ["moo"] }),
};

const setUp = async ({ ext }) => {
  const C = app.aiControl;
  const confirm = ui.confirm;
  ui.confirm = async () => true;
  try {
    app.updateConfig("fontSize", 17);
    app.updateConfig("editorTheme", "dracula");
    C.setStyle(".toolbar { gap: 7px; }", "replace");
    C.toolbarChange({ hide: ["btn-redo"] });
    C.createCommand({ id: "farm", title: "Farm", steps: [{ message: "farm" }] });
    C.setShortcut({ command: "my.farm", keys: ["Ctrl+Alt+F"] });
    await app.extensions.add(ext);
    await app.mcp.put("hensync", { command: "cooper-no-such-mcp", args: ["--x"], env: { HEN_TOKEN: "s3cret-value" } });
  } finally { ui.confirm = confirm; }
};

const wipe = async () => {
  const C = app.aiControl;
  app.updateConfig("fontSize", 12);
  app.updateConfig("editorTheme", "sheolware-purple");
  C.setStyle("", "reset");
  C.toolbarChange({ show: ["btn-redo"] });
  try { C.deleteCommand("my.farm"); } catch (_) {}
  app.keys.reset("my.farm");
  for (const x of app.extensions.list()) await app.extensions.drop(x.id);
  for (const c of await app.mcp.configs()) await app.mcp.drop(c.name);
  localStorage.removeItem("cooper.ai.undo");
};

const look = async () => ({
  font: app.config.fontSize, theme: app.config.editorTheme, gap: getComputedStyle(document.querySelector(".toolbar")).gap,
  redo: getComputedStyle(document.getElementById("btn-redo")).display, cmd: app.commands.all().some((c) => c.id === "my.farm"), keys: app.keys.combos("my.farm"),
  ext: app.extensions.list().map((x) => x.id), lang: monaco.languages.getLanguages().some((l) => l.id === "barnsync"),
  mcp: (await app.mcp.configs()).map((c) => c.name + ":" + (c.disabled ? "off" : "on") + ":" + (c.env || []).join(",")),
});

export default [
  {
    name: "settings, shortcuts, look, toolbar, commands, extensions and MCP servers go into a settings file without secrets, come back from it, and the import can be undone",
    async run(t) {
      const ext = t.dir("sync-ext", EXT);
      const file = path.join(t.dir("sync-out", {}), "cooper-settings.json");
      const r = await t.page(async ({ ext, file, setUpSrc, wipeSrc, lookSrc }) => {
        const setUp = eval("(" + setUpSrc + ")"), wipe = eval("(" + wipeSrc + ")"), look = eval("(" + lookSrc + ")");
        const out = {};
        try {
          await wipe();
          await setUp({ ext });
          out.before = await look();
          const exp = await app.sync.exportFile(file);
          out.skipped = exp.skipped;
          await wipe();
          out.wiped = await look();
          const imp = await app.sync.importFile(file, { installAddons: false });
          out.report = imp.report;
          out.message = app.sync.describe(imp.report);
          out.after = await look();
          app.aiControl.undo(false);
          out.undone = { font: app.config.fontSize, gap: getComputedStyle(document.querySelector(".toolbar")).gap };
          out.status = document.getElementById("sync-status")?.textContent || "";
        } catch (e) { out.error = String(e?.message || e); }
        finally { await wipe(); app.updateConfig("fontSize", 14); }
        return out;
      }, { ext, file, setUpSrc: setUp.toString(), wipeSrc: wipe.toString(), lookSrc: look.toString() }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.before, { font: 17, theme: "dracula", gap: "7px", redo: "none", cmd: true, keys: ["Ctrl+Alt+F"], ext: ["barn-sync"], lang: true, mcp: ["hensync:on:HEN_TOKEN"] });
      t.eq(r.wiped.ext, []);
      const saved = fs.readFileSync(file, "utf8");
      t.ok(!saved.includes("s3cret-value"), "no secret in the file");
      const data = JSON.parse(saved);
      t.eq(data.format, "cooper-sync");
      t.eq(data.settings.fontSize, 17);
      t.eq("shell" in data.settings, false);
      t.eq(data.mcp.hensync, { command: "cooper-no-such-mcp", args: ["--x"], env: { HEN_TOKEN: "" } });
      t.eq(Object.keys(data.extensions[0].files).sort(), ["cooper-extension.json", "g.json"]);
      t.eq(r.after, { font: 17, theme: "dracula", gap: "7px", redo: "none", cmd: true, keys: ["Ctrl+Alt+F"], ext: ["barn-sync"], lang: true, mcp: ["hensync:off:HEN_TOKEN"] });
      t.eq(r.report.mcpNeedSecrets, ["hensync"]);
      t.ok(/need their tokens/.test(r.message), r.message);
      t.eq(r.undone, { font: 12, gap: "3px" });
      t.ok(/Loaded from a file/.test(r.status), r.status);
    },
  },
  {
    name: "settings upload to a private GitHub gist and download on another computer",
    async run(t) {
      const ext = t.dir("sync-gh-ext", EXT);
      const r = await t.page(async ({ ext, token, setUpSrc, wipeSrc, lookSrc }) => {
        const setUp = eval("(" + setUpSrc + ")"), wipe = eval("(" + wipeSrc + ")"), look = eval("(" + lookSrc + ")");
        const out = {};
        try {
          await window.__TAURI__.core.invoke("github_sign_in", { token });
          await wipe();
          await setUp({ ext });
          const up = await app.sync.upload();
          out.url = up.info.url;
          const again = await app.sync.upload();
          out.sameGist = again.info.id === up.info.id;
          await wipe();
          const down = await app.sync.download({ installAddons: false });
          out.after = await look();
          out.failed = down.report.failed;
        } catch (e) { out.error = String(e?.message || e); }
        finally { await wipe(); app.updateConfig("fontSize", 14); await window.__TAURI__.core.invoke("github_sign_out").catch(() => {}); }
        return out;
      }, { ext, token: t.github.token, setUpSrc: setUp.toString(), wipeSrc: wipe.toString(), lookSrc: look.toString() }, 60000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(t.github.state.gists.length, 1);
      t.eq(t.github.state.gists[0].public, false);
      t.eq(t.github.state.gists[0].description, "Cooper Studio settings");
      t.ok(!JSON.stringify(t.github.state.gists).includes("s3cret-value"), "no secret in the gist");
      t.eq(r.sameGist, true);
      t.eq(r.after, { font: 17, theme: "dracula", gap: "7px", redo: "none", cmd: true, keys: ["Ctrl+Alt+F"], ext: ["barn-sync"], lang: true, mcp: ["hensync:off:HEN_TOKEN"] });
      t.eq(r.failed, []);
    },
  },
];
