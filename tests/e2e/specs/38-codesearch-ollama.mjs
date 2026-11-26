import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serveScript = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fakeollama-serve.mjs");

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

function pack(t) {
  const stage = t.dir("ollama-stage", {});
  t.write(path.join(stage, "bin", "ollama"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "ollama version is 0.99.1"; exit 0; fi\nif [ "$1" = "serve" ]; then exec ${JSON.stringify(process.execPath)} ${JSON.stringify(serveScript)}; fi\nif [ "$1" = "create" ]; then from=$(sed -n 's/^FROM //p' "$4"); [ -s "$from" ] || { echo "Error: no such file $from" >&2; exit 1; }; printf 'copying file sha256:ab 50%%\\rcopying file sha256:ab 100%%\\n'; exec ${JSON.stringify(process.execPath)} -e "fetch('http://'+process.env.OLLAMA_HOST+'/api/create',{method:'POST',body:JSON.stringify({model:process.argv[1]})}).then(r=>r.text()).then(()=>console.log('success'))" "$2"; fi\nexit 1\n`);
  fs.chmodSync(path.join(stage, "bin", "ollama"), 0o755);
  t.write(path.join(stage, "lib", "ollama", "libfake.so"), "x".repeat(200000));
  for (const name of ["ollama-linux-amd64", "ollama-linux-arm64", "ollama-linux-amd64-rocm", "ollama-linux-arm64-rocm"]) {
    t.sh("tar", ["-I", "zstd", "-cf", path.join(t.downloads, name + ".tar.zst"), "-C", stage, "bin", "lib"]);
  }
}

export default [
  {
    name: "Code search installs Ollama and its model with one button when Ollama is missing",
    needs: ["zstd", "tar"],
    async run(t) {
      pack(t);
      const port = await freePort();
      const dir = t.dir("cs2", { "auth.py": "def check_credentials(user, secret):\n    return True\n" });
      const r = await t.page(async ({ port, dir }) => {
        const card = () => document.querySelector('#panel-addons .ai-card[data-provider="codesearch"]');
        const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
        const confirm = ui.confirm;
        ui.confirm = async () => true;
        const url = app.config.ollamaUrl;
        const out = {};
        try {
          await app.ai.ollama.remove().catch(() => {});
          app.updateConfig("ollamaUrl", "http://127.0.0.1:" + port);
          await __t.openFolder(dir);
          app.addons.show("codesearch");
          await __t.until(() => /Needs Ollama/.test(status()), 10000);
          out.before = status();
          [...card().querySelectorAll("button")].find((b) => b.textContent === "Install both").click();
          await __t.until(() => /files indexed/.test(status()), 40000);
          out.after = status();
        } catch (e) {
          out.error = String(e?.message || e);
          out.status = status();
        } finally {
          ui.confirm = confirm;
          await app.ai.ollama.stop().catch(() => {});
          await app.ai.ollama.remove().catch(() => {});
          app.updateConfig("ollamaUrl", url);
        }
        return out;
      }, { port, dir }, 80000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.before, "Needs Ollama");
      t.eq(r.after, "Ready · 1 files indexed");
    },
  },
];
