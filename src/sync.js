(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();

  const FORMAT = "cooper-sync";
  const SKIP_SETTINGS = new Set(["shell"]);
  const LAST = "cooper.sync.last";
  const FILE_LIMIT = 256 * 1024;
  const EXT_LIMIT = 700 * 1024;

  async function extensionFiles(ext) {
    const files = {};
    let total = 0;
    async function walk(dir, prefix) {
      let entries;
      try { entries = await fsx().readDir(dir); } catch (_) { return; }
      for (const e of entries) {
        const rel = prefix ? prefix + "/" + e.name : e.name;
        if (e.isDirectory) {
          if (rel === "bin" && (ext.manifest?.languageServers || []).some((s) => s.download)) continue;
          if (e.name.startsWith(".")) continue;
          await walk(fsx().joinPath(dir, e.name), rel);
          continue;
        }
        let text;
        try { text = await fsx().readText(fsx().joinPath(dir, e.name)); } catch (_) { continue; }
        if (text.length > FILE_LIMIT || text.includes("\u0000")) continue;
        total += text.length;
        files[rel] = text;
      }
    }
    await walk(ext.path, "");
    return { files, total };
  }

  async function collect() {
    const settings = {};
    for (const [k, v] of Object.entries(window.app.config || {})) if (!SKIP_SETTINGS.has(k)) settings[k] = v;
    const state = window.app.aiControl?.current?.() || {};
    const extensions = [];
    const skipped = [];
    let budget = EXT_LIMIT;
    for (const ext of window.app.extensions?.list?.() || []) {
      if (ext.error) continue;
      const { files, total } = await extensionFiles(ext);
      if (total > budget) { skipped.push(ext.id); continue; }
      budget -= total;
      extensions.push({ name: ext.id, files });
    }
    const addons = (await window.app.addons?.catalog?.().catch(() => []) || []).filter((a) => a.installed).map((a) => a.id);
    const mcp = {};
    for (const c of await window.app.mcp?.configs?.().catch(() => []) || []) {
      const def = c.url ? { url: c.url } : { command: c.command, args: c.args || [] };
      if (c.cwd) def.cwd = c.cwd;
      if (c.env?.length) def.env = Object.fromEntries(c.env.map((k) => [k, ""]));
      if (c.headers?.length) def.headers = Object.fromEntries(c.headers.map((k) => [k, ""]));
      if (c.disabled) def.disabled = true;
      mcp[c.name] = def;
    }
    return {
      data: { format: FORMAT, version: 1, at: new Date().toISOString(), settings, keys: state.keys || {}, style: state.css || "", toolbar: state.toolbar || {}, macros: state.macros || [], extensions, addons, mcp },
      skipped,
    };
  }

  function check(data) {
    if (!data || data.format !== FORMAT) throw new Error("This is not a Cooper settings file");
    if (data.version > 1) throw new Error("These settings come from a newer Cooper; update Cooper first");
  }

  async function apply(data, opts = {}) {
    check(data);
    const report = { settings: 0, extensions: [], mcp: [], mcpNeedSecrets: [], addons: [], failed: [] };
    const C = window.app.aiControl;
    const defaults = window.app.configDefaults || {};
    const config = {};
    for (const [k, v] of Object.entries(data.settings || {})) if (k in defaults && !SKIP_SETTINGS.has(k)) config[k] = v;
    C.change("imported settings", () => {
      const now = C.current();
      C.restore({ config: { ...now.config, ...config }, css: data.style ?? now.css, toolbar: data.toolbar ?? now.toolbar, macros: data.macros ?? now.macros, keys: data.keys ?? now.keys });
    });
    report.settings = Object.keys(config).length;
    window.app.syncControls?.();
    for (const ext of data.extensions || []) {
      try { await window.app.extensions.write(ext.name, ext.files); report.extensions.push(ext.name); }
      catch (e) { report.failed.push(ext.name + ": " + errText(e)); }
    }
    const have = new Set((await window.app.mcp?.configs?.().catch(() => []) || []).map((c) => c.name));
    for (const [name, def] of Object.entries(data.mcp || {})) {
      if (have.has(name)) continue;
      const secrets = [...Object.keys(def.env || {}), ...Object.keys(def.headers || {})];
      try {
        await window.app.mcp.put(name, secrets.length ? { ...def, disabled: true } : def);
        (secrets.length ? report.mcpNeedSecrets : report.mcp).push(name);
      } catch (e) { report.failed.push(name + ": " + errText(e)); }
    }
    const catalog = await window.app.addons?.catalog?.().catch(() => []) || [];
    const missing = (data.addons || []).filter((id) => catalog.some((a) => a.id === id && !a.installed && !a.onSystem && a.available && !a.needs));
    if (missing.length && (opts.installAddons ?? await window.ui.confirm("Install the " + missing.length + " add-on" + (missing.length === 1 ? "" : "s") + " these settings use?\n\n" + missing.map((id) => catalog.find((a) => a.id === id)?.name || id).join(", "), "Install"))) {
      for (const id of missing) {
        const o = { quiet: true };
        if (await window.app.addons.installServer(id, o)) report.addons.push(id);
        else report.failed.push(id + ": " + (o.error || "download failed"));
      }
    }
    return report;
  }

  function describe(report) {
    const parts = [report.settings + " settings"];
    if (report.extensions.length) parts.push(report.extensions.length + " extension" + (report.extensions.length === 1 ? "" : "s"));
    if (report.mcp.length + report.mcpNeedSecrets.length) parts.push(report.mcp.length + report.mcpNeedSecrets.length + " MCP server" + (report.mcp.length + report.mcpNeedSecrets.length === 1 ? "" : "s"));
    if (report.addons.length) parts.push(report.addons.length + " add-on" + (report.addons.length === 1 ? "" : "s"));
    return "Applied " + parts.join(", ") + (report.mcpNeedSecrets.length ? " · " + report.mcpNeedSecrets.join(", ") + " need their tokens in mcp.json and are off until then" : "") + (report.failed.length ? " · could not apply: " + report.failed.join("; ") : "") + " · ask the assistant or use the command palette to undo";
  }

  function remember(kind, info) {
    try { localStorage.setItem(LAST, JSON.stringify({ kind, at: Date.now(), url: info?.url || "" })); } catch (_) {}
    paint();
  }

  async function upload() {
    const { data, skipped } = await collect();
    const info = await invoke("github_sync_push", { content: JSON.stringify(data, null, 1) });
    remember("upload", info);
    return { info, skipped };
  }

  async function download(opts) {
    const info = await invoke("github_sync_pull");
    if (!info) throw new Error("There are no Cooper settings on this GitHub account yet; upload them from the other computer first");
    let data;
    try { data = JSON.parse(info.content || ""); } catch (_) { throw new Error("The settings gist is damaged"); }
    const report = await apply(data, opts);
    remember("download", info);
    return { info, report };
  }

  async function exportFile(path) {
    if (!path) {
      try { path = await TA().dialog.save({ title: "Save Cooper settings", defaultPath: "cooper-settings.json", filters: [{ name: "Cooper settings", extensions: ["json"] }] }); } catch (_) { path = null; }
      if (!path) return null;
    }
    const { data, skipped } = await collect();
    await fsx().writeText(path, JSON.stringify(data, null, 1) + "\n");
    remember("export", null);
    return { path, skipped };
  }

  async function importFile(path, opts) {
    if (!path) {
      try { path = await TA().dialog.open({ multiple: false, directory: false, title: "Open Cooper settings", filters: [{ name: "Cooper settings", extensions: ["json"] }] }); } catch (_) { path = null; }
      if (!path) return null;
    }
    let data;
    try { data = JSON.parse(await fsx().readText(path)); } catch (_) { throw new Error("That file is not a Cooper settings file"); }
    const report = await apply(data, opts);
    remember("import", null);
    return { path, report };
  }

  const ui = {
    upload: async () => {
      try { const r = await upload(); toast("Settings uploaded to your private GitHub gist" + (r.skipped.length ? " · left out large extensions: " + r.skipped.join(", ") : ""), "ok", 5000); }
      catch (e) { toast(errText(e), "err", 8000); }
    },
    download: async () => {
      if (!(await window.ui.confirm("Replace this computer's Cooper settings with the ones saved on GitHub?\n\nYou can undo it afterwards.", "Download"))) return;
      try { const r = await download(); toast(describe(r.report), r.report.failed.length ? "warn" : "ok", 9000); }
      catch (e) { toast(errText(e), "err", 8000); }
    },
    exportFile: async () => {
      try { const r = await exportFile(); if (r) toast("Settings saved to " + r.path + (r.skipped.length ? " · left out large extensions: " + r.skipped.join(", ") : ""), "ok", 5000); }
      catch (e) { toast(errText(e), "err", 8000); }
    },
    importFile: async () => {
      try { const r = await importFile(); if (r) toast(describe(r.report), r.report.failed.length ? "warn" : "ok", 9000); }
      catch (e) { toast(errText(e), "err", 8000); }
    },
  };

  function paint() {
    const box = document.getElementById("sync-status");
    if (!box) return;
    let last = null;
    try { last = JSON.parse(localStorage.getItem(LAST) || "null"); } catch (_) {}
    const verb = { upload: "Uploaded to GitHub", download: "Downloaded from GitHub", export: "Saved to a file", import: "Loaded from a file" };
    box.textContent = last ? verb[last.kind] + " · " + new Date(last.at).toLocaleString() : "Not synced yet. Settings, shortcuts, the look, toolbar, your commands, extensions, MCP servers and the list of add-ons move together; keys and tokens never do.";
  }

  window.app.sync = { collect, apply, upload, download, exportFile, importFile, describe, ui, paint };

  const wire = () => {
    paint();
    for (const [id, title, run] of [["sync.upload", "Upload settings to GitHub", ui.upload], ["sync.download", "Download settings from GitHub", ui.download], ["sync.export", "Save settings to a file", ui.exportFile], ["sync.import", "Load settings from a file", ui.importFile]]) {
      window.app.commands?.register?.({ id, cat: "Sync", title, run });
    }
  };
  if (window.editor && window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
