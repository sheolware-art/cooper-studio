import fs from "node:fs";
import path from "node:path";

function pack(t) {
  const stage = t.dir("whisper-stage", {});
  for (const name of ["whisper-bin-ubuntu-x64", "whisper-bin-ubuntu-arm64"]) {
    const cli = path.join(stage, name, "whisper-cli");
    t.write(cli, `#!/bin/sh\nargs="$*"\nwhile [ $# -gt 0 ]; do case "$1" in -m) m="$2"; shift;; -l) l="$2"; shift;; -f) f="$2"; shift;; esac; shift; done\n[ -s "$f" ] || { echo "no audio" >&2; exit 2; }\necho " merhaba from whisper"\necho "lang=$l model=$(basename "$m") flags=$(echo "$args" | grep -o -- '-nt -np')"\n`);
    fs.chmodSync(cli, 0o755);
    t.write(path.join(stage, name, "libwhisper.so"), "x");
    t.sh("tar", ["-czf", path.join(t.downloads, name + ".tar.gz"), "-C", stage, name]);
  }
  for (const m of ["base", "small", "large-v3-turbo-q5_0"]) t.write(path.join(t.downloads, "ggml-" + m + ".bin"), "model-" + m + "-".repeat(300000));
}

export default [
  {
    name: "Whisper installs from the Models sheet with a model and turns speech into text offline",
    needs: ["tar"],
    async run(t) {
      pack(t);
      t.ai.reset();
      const r = await t.page(async () => {
        const card = () => document.querySelector('#panel-ai .ai-card[data-provider="whisper"]');
        const status = () => card()?.querySelector(".ai-card-status")?.textContent || "";
        const row = (name) => [...(card()?.querySelectorAll(".ai-ollama-model") || [])].find((r) => r.querySelector(".ai-ollama-name").textContent === name);
        const confirm = ui.confirm;
        const asked = [];
        ui.confirm = async (m) => { asked.push(m); return true; };
        const out = {};
        try {
          await app.aiVoice.whisper.remove().catch(() => {});
          app.updateConfig("aiVoiceEngine", "auto");
          app.updateConfig("aiVoiceLang", "tr");
          app.aiChat.open();
          app.aiChat.connections();
          await __t.until(() => /Not installed/.test(status()), 10000);
          out.before = status();
          [...card().querySelectorAll("button")].find((b) => b.textContent === "Install").click();
          await __t.until(() => /^Ready · small/.test(status()), 20000);
          out.ready = status();
          out.engine = await app.aiVoice.engine();
          const tone = new Float32Array(16000).map((_, i) => Math.sin(i / 8) * 0.3);
          out.text = await app.aiVoice.transcribe(app.aiVoice._wav(tone, 16000));
          row("base").querySelector(".ai-code-btn").click();
          await __t.until(() => row("base")?.querySelector(".ai-act"), 10000);
          await __t.until(() => /^Ready · base/.test(status()), 5000);
          out.model = app.config.aiWhisperModel;
          row("small").querySelector(".ai-act").click();
          await __t.until(() => !row("small")?.querySelector(".ai-act"), 5000);
          app.updateConfig("aiVoiceEngine", "gemini");
          out.gemini = (await app.aiVoice.engine()).kind;
          app.updateConfig("aiVoiceEngine", "auto");
          app.aiChat.connections();
          await __t.until(() => [...(card()?.querySelectorAll("button") || [])].some((b) => b.textContent === "Remove"), 5000);
          [...card().querySelectorAll("button")].find((b) => b.textContent === "Remove").click();
          await __t.until(() => /Not installed/.test(status()), 10000);
          app.updateConfig("aiVoiceEngine", "whisper");
          try { await app.aiVoice.engine(); out.missing = "no error"; } catch (e) { out.missing = e.message; }
        } catch (e) {
          out.err = String(e?.message || e) + " | " + status() + " | " + __t.toasts().join(" / ");
        } finally {
          ui.confirm = confirm;
          app.updateConfig("aiVoiceEngine", "auto");
          app.updateConfig("aiVoiceLang", "auto");
          await app.aiVoice.whisper.remove().catch(() => {});
          app.aiConnect.close();
        }
        out.asked = asked;
        return out;
      }, null, 60000);
      t.eq(r.err, undefined, r.err);
      t.eq(r.before, "Not installed · voice input uses Gemini");
      t.ok(/^Ready · small is used for voice input$/.test(r.ready), r.ready);
      t.eq(r.engine, { kind: "whisper", model: "small" });
      t.eq(r.text, "merhaba from whisper lang=tr model=ggml-small.bin flags=-nt -np");
      t.eq(r.model, "base");
      t.eq(r.gemini, "gemini");
      t.ok(/not ready yet/.test(r.missing), r.missing);
      t.ok(/whisper\.cpp program/.test(r.asked[0]), r.asked[0]);
      t.eq(t.ai.geminiRequests().length, 0);
    },
  },
];
