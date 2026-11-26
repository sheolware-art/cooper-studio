import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ARCH = process.arch === "arm64" ? "aarch64" : "x86_64";

// A test key and an installer signed with it, the way the release workflow signs the real one.
function signed(dir, content) {
  const key = path.join(dir, "key");
  if (!fs.existsSync(key)) execFileSync("npx", ["tauri", "signer", "generate", "--ci", "-p", "", "-w", key], { stdio: "ignore" });
  const file = path.join(dir, "inst.sh");
  fs.writeFileSync(file, content);
  execFileSync("npx", ["tauri", "signer", "sign", "-f", key, "-p", "", file], { stdio: "ignore" });
  return { pub: fs.readFileSync(key + ".pub", "utf8").trim(), sig: fs.readFileSync(file + ".sig", "utf8"), file };
}

// GitHub's releases API and downloads for sheolware/cooper.
function fakeGitHub(release) {
  const state = { hits: [], installer: Buffer.from(""), sig: "" };
  const server = http.createServer((req, res) => {
    state.hits.push(req.url);
    const base = "http://127.0.0.1:" + server.address().port;
    if (req.url.startsWith("/repos/sheolware/cooper/releases")) {
      const name = "cooper-studio-" + release + "-linux-" + ARCH + ".sh";
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify([
        { tag_name: "v" + release, draft: false, prerelease: true, body: "Faster hens.", published_at: "2026-11-27T10:00:00Z", html_url: base + "/release", assets: [
          { name, browser_download_url: base + "/dl/inst.sh", size: state.installer.length },
          { name: name + ".sig", browser_download_url: base + "/dl/inst.sh.sig", size: state.sig.length },
        ] },
        { tag_name: "v0.1.0", draft: false, prerelease: false, body: "", published_at: "", html_url: base + "/old", assets: [] },
      ]));
    }
    if (req.url === "/dl/inst.sh") { res.writeHead(200, { "content-length": state.installer.length }); return res.end(state.installer); }
    if (req.url === "/dl/inst.sh.sig") { res.writeHead(200); return res.end(state.sig); }
    res.writeHead(404);
    res.end();
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, state, url: "http://127.0.0.1:" + server.address().port })));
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
    name: "on Linux Cooper finds a newer release on GitHub, downloads its installer, checks the signature against Cooper's key and runs it; a tampered installer is refused and never runs",
    async run(t) {
      if (process.platform !== "linux") t.skip("Linux test");
      const dir = t.dir("update-linux", {});
      const good = signed(dir, "#!/bin/sh\necho installing Cooper 0.9.1\n");
      const fake = await fakeGitHub("0.9.1");
      fake.state.installer = fs.readFileSync(good.file);
      fake.state.sig = good.sig;
      const marker = path.join(dir, "ran.txt");
      const runner = path.join(dir, "runner.sh");
      fs.writeFileSync(runner, "#!/bin/sh\ncp \"$1\" \"" + marker + "\"\n");
      fs.chmodSync(runner, 0o755);
      try {
        const env = { COOPER_RELEASES_API: fake.url, COOPER_UPDATE_SELF: "1", COOPER_UPDATE_PUBKEY: good.pub, COOPER_UPDATE_RUNNER: runner, COOPER_UPDATE_NO_RESTART: "1" };
        const r = await withEnv(t, env, () => t.page(async () => {
          const out = {};
          const f = await app.update.check(true);
          out.found = f && { version: f.version, can: f.can_install, notes: f.notes };
          out.ok = await app.update.install();
          out.error = app.update.state().error || "";
          return out;
        }, null, 60000));
        t.eq(r.found, { version: "0.9.1", can: true, notes: "Faster hens." }, "hits " + JSON.stringify(fake.state.hits));
        t.eq(r.ok, true, r.error);
        t.eq(fs.readFileSync(marker, "utf8"), "#!/bin/sh\necho installing Cooper 0.9.1\n", "the downloaded installer ran");
        t.ok(fake.state.hits.includes("/dl/inst.sh") && fake.state.hits.includes("/dl/inst.sh.sig"), JSON.stringify(fake.state.hits));

        fs.rmSync(marker, { force: true });
        fake.state.installer = Buffer.from("#!/bin/sh\necho something else\n");
        const bad = await withEnv(t, env, () => t.page(async () => {
          const out = {};
          await app.update.check(true);
          out.ok = await app.update.install();
          out.error = app.update.state().error || "";
          return out;
        }, null, 60000));
        t.eq(bad.ok, false);
        t.ok(/not signed with Cooper's key/.test(bad.error), bad.error);
        t.eq(fs.existsSync(marker), false, "a tampered installer never runs");
      } finally {
        fake.server.close();
      }
    },
  },
];
