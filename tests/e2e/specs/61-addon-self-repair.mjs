import fs from "node:fs";
import path from "node:path";

const GOOD = (name) => "#!/bin/sh\necho " + name + " 1.0\n";
const BROKEN = "#!/bin/sh\necho 'cannot open: error while loading shared libraries: libmissing.so.9' >&2\nexit 127\n";

function stage(t, label, files) {
  const dir = t.dir(label, {});
  for (const [rel, body] of Object.entries(files)) {
    t.write(path.join(dir, rel), body);
    fs.chmodSync(path.join(dir, rel), 0o755);
  }
  return dir;
}

function tgz(t, file, dir, entries) {
  const out = path.join(t.downloads, file);
  fs.rmSync(out, { force: true });
  t.sh("tar", ["-czf", out, "-C", dir, ...entries]);
}

function zip(t, file, dir, entries) {
  const out = path.join(t.downloads, file);
  fs.rmSync(out, { force: true });
  t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor e in sys.argv[3:]:\n    p = os.path.join(sys.argv[2], e)\n    z.writestr(zipfile.ZipInfo.from_file(p, e), open(p, 'rb').read())\nz.close()", out, dir, ...entries]);
}

function releases(t, repo, list) {
  const asset = (name) => ({ name, browser_download_url: t.downloadsUrl + "/" + name });
  fs.writeFileSync(path.join(t.downloads, "releases-" + repo.replace("/", "_") + ".json"), JSON.stringify(list.map((r) => ({ tag_name: r.tag, prerelease: !!r.pre, draft: false, assets: r.assets.map(asset) }))));
}

const install = async ({ ids }) => {
  const invoke = window.__TAURI__.core.invoke;
  const out = {};
  for (const id of ids) {
    await invoke("tool_remove", { id }).catch(() => {});
    try { await invoke("tool_install", { id, channel: new window.__TAURI__.core.Channel() }); } catch (e) { out[id + ":error"] = String(e?.message || e); }
  }
  const st = await invoke("tools_status");
  for (const id of ids) {
    const s = st.servers.find((x) => x.id === id);
    const l = st.launch[s.cmd];
    out[id] = l ? { version: l.version, file: l.command.split("/").slice(-3).join("/"), source: s.source } : null;
  }
  for (const id of ids) await invoke("tool_remove", { id }).catch(() => {});
  return out;
};

export default [
  {
    name: "when the expected file name is gone, Cooper guesses the right build, skips one that cannot run here, ignores pre-releases and falls back to an older release",
    needs: ["tar", "python3"],
    async run(t) {
      if (process.platform !== "linux" || process.arch !== "x64") t.skip("Linux x64 test package");
      const good = stage(t, "guess-good", { "just-lsp": GOOD("just-lsp") });
      const bad = stage(t, "guess-bad", { "just-lsp": BROKEN });
      tgz(t, "just-lsp-3.0-linux-amd64-gnu.tar.gz", bad, ["just-lsp"]);
      tgz(t, "just-lsp-3.0-linux-amd64-musl.tar.gz", good, ["just-lsp"]);
      tgz(t, "just-lsp-3.0-darwin-arm64.tar.gz", good, ["just-lsp"]);
      tgz(t, "just-lsp-9.0-linux-amd64-gnu.tar.gz", good, ["just-lsp"]);
      releases(t, "terror/just-lsp", [
        { tag: "9.0-rc1", pre: true, assets: ["just-lsp-9.0-linux-amd64-gnu.tar.gz"] },
        { tag: "3.0", assets: ["just-lsp-3.0-darwin-arm64.tar.gz", "just-lsp-3.0-linux-amd64-gnu.tar.gz", "just-lsp-3.0-linux-amd64-musl.tar.gz", "just-lsp-3.0-linux-amd64-musl.tar.gz.sha256"] },
      ]);
      const star = stage(t, "older", { starpls: GOOD("starpls") });
      tgz(t, "starpls-linux-amd64.tar.gz", star, ["starpls"]);
      tgz(t, "starpls-darwin-arm64.tar.gz", star, ["starpls"]);
      releases(t, "withered-magic/starpls", [
        { tag: "v0.2.0", assets: ["starpls-darwin-arm64.tar.gz"] },
        { tag: "v0.1.9", assets: ["starpls-linux-amd64.tar.gz"] },
      ]);
      try {
        const r = await t.page(install, { ids: ["just-lsp", "starpls"] }, 60000);
        t.eq(r["just-lsp:error"], undefined, JSON.stringify(r));
        t.eq(r["just-lsp"]?.version, "3.0");
        t.eq(r.starpls, { version: "v0.1.9", file: "tools/starpls/starpls", source: "" });
      } finally {
        for (const f of ["releases-terror_just-lsp.json", "releases-withered-magic_starpls.json"]) fs.rmSync(path.join(t.downloads, f), { force: true });
      }
    },
  },
  {
    name: "when no GitHub build runs here, Cooper takes the server from its Open VSX package and says so on the card; with nothing usable anywhere it reports both",
    needs: ["tar", "python3"],
    async run(t) {
      if (process.platform !== "linux" || process.arch !== "x64") t.skip("Linux x64 test package");
      const bad = stage(t, "vsx-bad", { shellcheck: BROKEN, "ruff-x86_64-unknown-linux-gnu/ruff": BROKEN });
      tgz(t, "ruff-x86_64-unknown-linux-gnu.tar.gz", bad, ["ruff-x86_64-unknown-linux-gnu"]);
      releases(t, "astral-sh/ruff", [{ tag: "0.99.0", assets: ["ruff-x86_64-unknown-linux-gnu.tar.gz"] }]);
      const pack = stage(t, "vsx-pack", { "extension/bundled/libs/bin/ruff": GOOD("ruff"), "extension/package.json": "{}" });
      zip(t, "ruff-vsx.vsix", pack, ["extension/bundled/libs/bin/ruff", "extension/package.json"]);
      releases(t, "koalaman/shellcheck", [{ tag: "v0.99.0", assets: ["shellcheck-v0.99.0.linux.x86_64.tar.gz"] }]);
      tgz(t, "shellcheck-v0.99.0.linux.x86_64.tar.gz", bad, ["shellcheck"]);
      fs.rmSync(path.join(t.downloads, "shellcheck-vsx.vsix"), { force: true });
      try {
        const r = await t.page(async () => {
          const invoke = window.__TAURI__.core.invoke;
          const out = {};
          try {
            await invoke("tool_remove", { id: "ruff" }).catch(() => {});
            await app.addons.installServer("ruff");
            const st = await invoke("tools_status");
            out.ruff = st.servers.find((x) => x.id === "ruff");
            out.file = st.launch.ruff?.command.split("/").slice(-4).join("/");
            app.addons.show("tool-ruff");
            const card = () => document.querySelector('#panel-addons .ai-card[data-provider="tool-ruff"]');
            await __t.until(() => /Open VSX/.test(card()?.textContent || ""), 10000);
            out.hint = [...card().querySelectorAll(".ai-ollama-hint")].map((x) => x.textContent).join("|");
            await invoke("tool_remove", { id: "shellcheck" }).catch(() => {});
            try { await invoke("tool_install", { id: "shellcheck", channel: new window.__TAURI__.core.Channel() }); out.shellcheck = "installed"; } catch (e) { out.shellcheck = String(e?.message || e); }
          } catch (e) {
            out.error = String(e?.message || e);
          } finally {
            for (const id of ["ruff", "shellcheck"]) await invoke("tool_remove", { id }).catch(() => {});
          }
          return out;
        }, null, 60000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.ruff.installed, true);
        t.eq(r.ruff.source, "open-vsx");
        t.eq(r.file, "bundled/libs/bin/ruff");
        t.ok(/Installed from Open VSX/.test(r.hint), r.hint);
        t.ok(/does not run on this computer.*error while loading shared libraries/.test(r.shellcheck) && /Open VSX/.test(r.shellcheck), r.shellcheck);
      } finally {
        for (const f of ["releases-astral-sh_ruff.json", "releases-koalaman_shellcheck.json"]) fs.rmSync(path.join(t.downloads, f), { force: true });
      }
    },
  },
  {
    name: "the background check repairs an add-on whose files were deleted, and warns once a week about a download site that keeps failing",
    needs: ["tar"],
    async run(t) {
      if (process.platform !== "linux") t.skip("Linux test package");
      const good = stage(t, "health", { "asm-lsp": GOOD("asm-lsp"), "just-lsp": GOOD("just-lsp") });
      tgz(t, "asm-lsp-test.tar.gz", good, ["asm-lsp"]);
      tgz(t, "just-lsp-test.tar.gz", good, ["just-lsp"]);
      const latest = path.join(t.downloads, "latest.json");
      fs.writeFileSync(latest, JSON.stringify({ "asm-lsp": "1.0" }));
      try {
        const r = await t.page(async () => {
          const invoke = window.__TAURI__.core.invoke;
          const out = {};
          const toasts = () => [...document.querySelectorAll(".toast")].map((x) => x.textContent);
          try {
            for (const id of ["asm-lsp", "just-lsp"]) { await invoke("tool_remove", { id }).catch(() => {}); await invoke("tool_install", { id, channel: new window.__TAURI__.core.Channel() }); }
            const cmd = (await invoke("tools_status")).launch["asm-lsp"].command;
            await invoke("proc_run", { program: "rm", args: ["-f", cmd], cwd: "", timeout: 10 });
            const before = (await invoke("tools_status")).servers.find((x) => x.id === "asm-lsp");
            out.brokenBefore = before.broken;
            app.addons.show("tool-asm-lsp");
            const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"]');
            await __t.until(() => /Files missing/.test(card("asm-lsp")?.textContent || ""), 10000);
            out.card = card("asm-lsp").querySelector(".ai-card-status").textContent + "|" + [...card("asm-lsp").querySelectorAll(".ai-card-actions button")].map((b) => b.textContent).join(",");
            localStorage.removeItem("cooper.addons.health");
            await app.addons.checkUpdates(true);
            await __t.until(() => toasts().some((x) => /set up asm-lsp again/.test(x)), 20000);
            out.repaired = (await invoke("tools_status")).servers.find((x) => x.id === "asm-lsp").installed;
            out.firstWarn = toasts().some((x) => /could not find its download site/.test(x));
            await __t.until(() => /just-lsp/.test(localStorage.getItem("cooper.addons.health") || ""), 15000);
            out.healthBefore = localStorage.getItem("cooper.addons.health");
            await app.addons.checkUpdates(true);
            await __t.until(() => toasts().some((x) => /just-lsp could not find its download site/.test(x)), 10000);
            out.warned = toasts().find((x) => /could not find its download site/.test(x));
            out.healthAfter = localStorage.getItem("cooper.addons.health");
            out.toastsAtWarn = toasts();
            await __t.until(() => /could not be reached/.test(card("just-lsp")?.textContent || ""), 10000);
            for (const x of document.querySelectorAll(".toast")) x.remove();
            await app.addons.checkUpdates(true);
            await __t.sleep(800);
            out.again = toasts().some((x) => /could not find its download site/.test(x));
          } catch (e) {
            out.error = String(e?.message || e);
          } finally {
            for (const id of ["asm-lsp", "just-lsp"]) await invoke("tool_remove", { id }).catch(() => {});
            localStorage.removeItem("cooper.addons.health");
          }
          return out;
        }, null, 90000);
        t.eq(r.error, undefined, JSON.stringify(r));
        t.eq(r.brokenBefore, true);
        t.eq(r.card, "Files missing|Repair,Remove");
        t.eq(r.repaired, true);
        t.eq(r.firstWarn, false);
        t.ok(/the installed versions keep working/.test(r.warned), "warned: " + r.warned + " " + JSON.stringify({ before: r.healthBefore, after: r.healthAfter, toasts: r.toastsAtWarn }));
        t.eq(r.again, false);
      } finally {
        fs.rmSync(latest, { force: true });
      }
    },
  },
  {
    name: "on the Add-ons page the user filters, ticks several add-ons and installs them together in one queue",
    needs: ["tar"],
    async run(t) {
      if (process.platform !== "linux") t.skip("Linux test package");
      const good = stage(t, "pick", { "just-lsp": GOOD("just-lsp"), "asm-lsp": GOOD("asm-lsp"), starpls: GOOD("starpls") });
      tgz(t, "just-lsp-test.tar.gz", good, ["just-lsp"]);
      tgz(t, "asm-lsp-test.tar.gz", good, ["asm-lsp"]);
      tgz(t, "starpls-test.tar.gz", good, ["starpls"]);
      const r = await t.page(async () => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        const ids = ["just-lsp", "asm-lsp", "starpls"];
        const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"]');
        const bar = () => document.querySelector("#panel-addons .addons-pick");
        const barButton = (re) => [...bar().querySelectorAll("button")].find((b) => re.test(b.textContent));
        try {
          for (const id of ids) await invoke("tool_remove", { id }).catch(() => {});
          app.addons.show();
          await __t.until(() => card("just-lsp")?.querySelector(".addon-pick input"), 10000);
          const filter = document.querySelector("#panel-addons .addons-filter");
          filter.value = "starlark";
          filter.dispatchEvent(new Event("input"));
          out.shown = [...document.querySelectorAll("#panel-addons .ai-card[data-provider^='tool-']")].filter((c) => !c.hidden).map((c) => c.dataset.provider);
          out.hiddenSections = [...document.querySelectorAll("#panel-addons .ai-section")].filter((s) => s.hidden).length > 0;
          barButton(/^Select all 1 shown$/).click();
          await __t.until(() => /^1 selected/.test(bar().textContent), 5000);
          filter.value = "";
          filter.dispatchEvent(new Event("input"));
          for (const id of ["just-lsp", "asm-lsp"]) {
            const box = card(id).querySelector(".addon-pick input");
            box.checked = true;
            box.dispatchEvent(new Event("change"));
          }
          out.selected = bar().querySelector(".addons-pick-text").textContent;
          barButton(/^Install selected$/).click();
          await __t.until(() => /^Installing \d of 3/.test(bar().textContent), 10000);
          out.running = bar().querySelector(".addons-pick-text").textContent;
          await __t.until(() => [...document.querySelectorAll(".toast")].some((x) => /All 3 add-ons are ready/.test(x.textContent)), 30000);
          const st = await invoke("tools_status");
          out.installed = ids.map((id) => st.servers.find((x) => x.id === id).installed);
          out.after = app.addons.picked();
          await __t.until(() => /^Ready/.test(card("starpls").querySelector(".ai-card-status").textContent), 10000);
          out.pickGone = !card("starpls").querySelector(".addon-pick");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const id of ids) await invoke("tool_remove", { id }).catch(() => {});
        }
        return out;
      }, null, 90000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.shown, ["tool-starpls"]);
      t.eq(r.hiddenSections, true);
      t.eq(r.selected, "3 selected");
      t.ok(/^Installing \d of 3/.test(r.running), r.running);
      t.eq(r.installed, [true, true, true]);
      t.eq(r.after, []);
      t.eq(r.pickGone, true);
    },
  },
];
