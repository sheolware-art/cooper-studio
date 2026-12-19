import fs from "node:fs";
import http from "node:http";
import path from "node:path";

function fakeReleases(version) {
  const state = { version, hits: [] };
  const server = http.createServer((req, res) => {
    state.hits.push(req.url);
    const base = "http://127.0.0.1:" + server.address().port;
    if (req.url === "/latest.json") {
      const file = { signature: "dW50cnVzdGVkIGNvbW1lbnQ6IG5vdCBzaWduZWQ=", url: base + "/Cooper.AppImage" };
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ version: state.version, notes: "Hens lay faster.", pub_date: "2026-11-01T10:00:00Z", platforms: { "linux-x86_64": file, "linux-aarch64": file, "windows-x86_64": file, "darwin-x86_64": file, "darwin-aarch64": file } }));
    }
    if (req.url === "/Cooper.AppImage") { res.writeHead(200, { "content-type": "application/octet-stream" }); return res.end(Buffer.alloc(4096, 7)); }
    res.writeHead(404);
    res.end();
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, state, url: "http://127.0.0.1:" + server.address().port + "/latest.json" })));
}

async function withEnv(t, env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  await t.app.stop();
  await t.app.start();
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    await t.app.stop();
    await t.app.start();
  }
}

export default [
  {
    name: "the window shows the app's own version, Cooper finds a newer release, says how to get it when it was installed from a package, and is up to date when there is none",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const fake = await fakeReleases("9.9.9");
      try {
        const r = await withEnv(t, { COOPER_UPDATE_URL: fake.url }, () => t.page(async () => {
          const out = {};
          try {
            out.badge = document.getElementById("version-badge").textContent;
            out.version = await window.__TAURI__.app.getVersion();
            const f = await app.update.check(true);
            out.found = { version: f.version, current: f.current, notes: f.notes, can: f.can_install, page: f.page };
            out.chip = document.getElementById("status-update").textContent;
            out.button = document.getElementById("update-install").textContent;
            try { await window.__TAURI__.core.invoke("app_update_install", { channel: new window.__TAURI__.core.Channel() }); out.install = "installed"; } catch (e) { out.install = String(e?.message || e); }
          } catch (e) { out.error = String(e?.message || e); }
          return out;
        }, null, 30000));
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.version, JSON.parse(fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version);
        t.eq(r.badge, (/-beta/.test(r.version) ? "Beta " : /-alpha/.test(r.version) ? "Alpha " : "") + r.version + " by Sheolware");
        t.eq(r.found, { version: "9.9.9", current: r.version, notes: "Hens lay faster.", can: false, page: "https://github.com/sheolware-art/cooper-studio/releases/latest" });
        t.eq(r.chip, "Update to 9.9.9");
        t.eq(r.button, "Open the releases page");
        t.ok(/installed with a package/.test(r.install), r.install);
        fake.state.version = r.version;
        const same = await withEnv(t, { COOPER_UPDATE_URL: fake.url }, () => t.page(async () => {
          const f = await app.update.check(true);
          return { found: f, status: document.getElementById("update-status").textContent, chip: getComputedStyle(document.getElementById("status-update")).display };
        }, null, 30000));
        t.eq(same, { found: null, status: "Cooper is up to date", chip: "none" });
      } finally {
        fake.server.close();
      }
    },
  },
  {
    name: "an update that is not signed with Cooper's key is downloaded but refused, and nothing is replaced",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const fake = await fakeReleases("9.9.9");
      const appimage = path.join(t.dir("upd", {}), "Cooper.AppImage");
      fs.writeFileSync(appimage, "original");
      try {
        const r = await withEnv(t, { COOPER_UPDATE_URL: fake.url, APPIMAGE: appimage }, () => t.page(async () => {
          const out = {};
          const f = await app.update.check(true);
          out.can = f?.can_install;
          out.ok = await app.update.install();
          out.error = app.update.state().error;
          return out;
        }, null, 60000));
        t.eq(r.can, true);
        t.eq(r.ok, false);
        t.ok(/could not be installed/.test(r.error) && /signature|Signature|minisign|key/i.test(r.error), r.error);
        t.ok(fake.state.hits.includes("/Cooper.AppImage"), JSON.stringify(fake.state.hits));
        t.eq(fs.readFileSync(appimage, "utf8"), "original");
      } finally {
        fake.server.close();
      }
    },
  },
];
