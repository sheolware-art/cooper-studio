import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "Add-ons notice a newer version, mark the toolbar button and Update all brings them up to date",
    needs: ["gzip"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      const stage = t.dir("ra-stage", {});
      const bin = path.join(stage, "rust-analyzer");
      t.write(bin, "#!/bin/sh\necho rust-analyzer\n");
      const out = path.join(t.downloads, "rust-analyzer-test.gz");
      fs.rmSync(out, { force: true });
      t.sh("sh", ["-c", `gzip -c ${JSON.stringify(bin)} > ${JSON.stringify(out)}`]);
      const latest = path.join(t.downloads, "latest.json");
      fs.writeFileSync(latest, JSON.stringify({ "rust-analyzer": "2026-01-01" }));
      try {
        const first = await t.page(async () => {
          const invoke = window.__TAURI__.core.invoke;
          await invoke("tool_remove", { id: "rust-analyzer" }).catch(() => {});
          await invoke("tool_install", { id: "rust-analyzer", channel: new window.__TAURI__.core.Channel() });
          const map = await app.addons.checkUpdates(true);
          return { size: map.size, dot: document.getElementById("btn-addons").classList.contains("has-update") };
        }, null, 30000);
        t.eq(first, { size: 0, dot: false });
        fs.writeFileSync(latest, JSON.stringify({ "rust-analyzer": "2026-02-02" }));
        const r = await t.page(async () => {
          const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-rust-analyzer"]');
          const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
          const out = {};
          try {
            await app.addons.checkUpdates(true);
            out.dot = document.getElementById("btn-addons").classList.contains("has-update");
            out.title = document.getElementById("btn-addons").title;
            app.addons.show("tool-rust-analyzer");
            await __t.until(() => /Update available/.test(status()), 10000);
            out.status = status();
            out.buttons = [...card().querySelectorAll(".ai-card-actions button")].map((b) => b.textContent);
            out.line = document.querySelector("#panel-addons .addons-updates")?.textContent;
            [...document.querySelectorAll("#panel-addons .addons-updates button")].find((b) => b.textContent === "Update all").click();
            await __t.until(() => /^Ready · rust-analyzer 2026-02-02 add-on/.test(status()), 15000);
            out.after = status();
            out.dotAfter = document.getElementById("btn-addons").classList.contains("has-update");
            out.lineAfter = document.querySelector("#panel-addons .addons-updates")?.textContent;
            out.installed = (await window.__TAURI__.core.invoke("tools_latest", { ids: ["rust-analyzer"] }))[0];
          } catch (e) {
            out.error = String(e?.message || e);
            out.status = status();
          } finally {
            await window.__TAURI__.core.invoke("tool_remove", { id: "rust-analyzer" }).catch(() => {});
            await app.addons.checkUpdates(true);
          }
          return out;
        }, null, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.dot, true);
        t.eq(r.title, "Add-ons · 1 update available");
        t.eq(r.status, "Update available · rust-analyzer 2026-01-01 → 2026-02-02");
        t.eq(r.buttons, ["Update", "Remove"]);
        t.eq(r.line, "1 update availableUpdate all");
        t.eq(r.after, "Ready · rust-analyzer 2026-02-02 add-on");
        t.eq(r.dotAfter, false);
        t.eq(r.lineAfter, "");
        t.eq(r.installed, { id: "rust-analyzer", installed: "2026-02-02", latest: "2026-02-02", error: "" });
      } finally {
        fs.rmSync(latest, { force: true });
      }
    },
  },
];
