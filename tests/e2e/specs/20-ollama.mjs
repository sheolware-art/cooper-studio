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
    name: "Ollama installs from the Models sheet, starts, pulls and deletes models, stops and is removed",
    needs: ["zstd", "tar"],
    async run(t) {
      pack(t);
      const port = await freePort();
      const gguf = t.dir("gguf", { "Qwen2.5 Coder 7B-Q4_K_M.gguf": "GGUF fake" }) + "/Qwen2.5 Coder 7B-Q4_K_M.gguf";
      const r = await t.page(async ({ port, gguf }) => {
        const card = () => document.querySelector('#panel-ai .ai-card[data-provider="ollama"]');
        const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
        const btn = (label) => [...(card()?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === label);
        const confirm = ui.confirm;
        const asked = [];
        ui.confirm = async (m) => { asked.push(m); return true; };
        const out = {};
        try {
          await app.ai.ollama.remove().catch(() => {});
          app.updateConfig("ollamaUrl", "http://127.0.0.1:" + port);
          app.ai.setModel("ollama", "");
          app.aiChat.open();
          app.aiChat.connections();
          await __t.until(() => /not installed/.test(status()), 10000);
          out.before = status();
          out.buttons = [...card().querySelectorAll(".ai-card-actions button")].map((b) => b.textContent);
          btn("Install").click();
          await __t.until(() => /Ollama is running/.test(status()), 30000);
          out.running = status();
          out.models = [...card().querySelectorAll(".ai-ollama-model .ai-ollama-name")].map((x) => x.textContent);
          const input = card().querySelector(".ai-ollama-input");
          input.value = "tiny";
          btn("Download").click();
          await __t.until(() => card()?.querySelector(".ai-progress"), 5000);
          out.progress = card().querySelector(".ai-progress-text").textContent;
          await __t.until(() => [...card().querySelectorAll(".ai-ollama-model .ai-ollama-name")].some((x) => x.textContent === "tiny"), 10000);
          out.chosen = app.ai.modelOf("ollama");
          const starter = [...card().querySelectorAll(".ai-ollama-model")].find((r) => r.querySelector(".ai-ollama-name").textContent === "starter:1b");
          out.updateButton = !!starter.querySelector(".ai-ollama-update");
          starter.querySelector(".ai-ollama-delete").click();
          await __t.until(() => ![...card().querySelectorAll(".ai-ollama-name")].some((x) => x.textContent === "starter:1b" && x.closest(".ai-ollama-model")), 10000);
          const open = __TAURI__.dialog.open;
          const prompt = ui.prompt;
          let suggested = "";
          __TAURI__.dialog.open = async () => gguf;
          ui.prompt = async (title, initial) => { suggested = initial; return "Qwen-Local"; };
          try {
            [...card().querySelectorAll("button")].find((b) => b.textContent === "Import a .gguf file…").click();
            await __t.until(() => [...card().querySelectorAll(".ai-ollama-model .ai-ollama-name")].some((x) => x.textContent === "qwen-local"), 10000);
          } finally { __TAURI__.dialog.open = open; ui.prompt = prompt; }
          out.suggested = suggested;
          out.imported = __t.toasts().some((x) => /qwen-local is imported/.test(x));
          card().querySelector(".ai-ollama-input").value = "missing";
          btn("Download").click();
          await __t.until(() => __t.toasts().some((x) => /no model called missing/.test(x)), 10000);
          await __t.until(() => btn("Stop"), 5000);
          btn("Stop").click();
          await __t.until(() => /but not running/.test(status()), 10000);
          out.stopped = status();
          out.woke = await app.ai.ollama.wake();
          app.aiChat.connections();
          await __t.until(() => /Ollama is running/.test(status()), 10000);
          await __t.until(() => btn("Remove"), 5000);
          btn("Remove").click();
          await __t.until(() => /not installed/.test(status()), 10000);
          out.after = (await app.ai.ollama.status()).local;
        } catch (e) {
          out.err = String(e?.message || e) + " | status: " + status() + " | toasts: " + __t.toasts().join(" / ");
        } finally {
          ui.confirm = confirm;
          await app.ai.ollama.remove().catch(() => {});
          app.aiConnect.close();
        }
        out.asked = asked;
        return out;
      }, { port, gguf }, 90000);
      t.eq(r.err, undefined, r.err);
      t.eq(r.before, "Ollama is not installed");
      t.eq(r.buttons, ["Check again", "Install with the system…", "Install"]);
      t.ok(/^Ollama is running · 1 model$/.test(r.running), r.running);
      t.eq(r.models, ["starter:1b"]);
      t.ok(/tiny/.test(r.progress), r.progress);
      t.eq(r.chosen, "tiny");
      t.eq(r.updateButton, true);
      t.eq(r.suggested, "qwen2.5-coder-7b-q4_k_m");
      t.eq(r.imported, true);
      t.ok(/installed by Cooper \(0\.99\.1\) but not running/.test(r.stopped), r.stopped);
      t.eq(r.woke, true);
      t.eq(r.after, null);
      t.ok(/Download Ollama from ollama\.com/.test(r.asked[0]), r.asked[0]);
      t.ok(/Delete the model starter:1b/.test(r.asked[1]), r.asked[1]);
      t.ok(/Remove the Ollama that Cooper installed/.test(r.asked[2]), r.asked[2]);
    },
  },
];
