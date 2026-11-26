(function () {
  "use strict";

  window.app = window.app || {};

  const W = () => window.app.aiVoice.whisper;
  const K = () => window.app.aiKit;
  const cfg = () => window.app.config || {};
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const NOTES = {
    base: "fast, fine for clear speech",
    small: "recommended, good for Turkish",
    "large-v3-turbo-q5_0": "best quality, slower without a graphics card",
  };
  const LABELS = { "large-v3-turbo-q5_0": "large-v3-turbo" };

  function noteOf(name) {
    if (NOTES[name]) return NOTES[name];
    const parts = [];
    const size = /^(tiny|base|small|medium|large)/.exec(name)?.[1];
    parts.push({ tiny: "fastest, least accurate", base: "fast", small: "good balance", medium: "accurate, slower", large: "most accurate, slowest" }[size] || "speech model");
    if (/\.en\b|\.en-/.test(name)) parts.push("English only");
    if (/turbo/.test(name)) parts.push("turbo");
    if (/-q\d/.test(name)) parts.push("compressed");
    return parts.join(" · ");
  }

  async function moreModels(have) {
    let list;
    try { list = await W().catalog(); } catch (e) { toast(errText(e), "err", 6000); return; }
    const items = list.filter((m) => !have.includes(m.name)).map((m) => ({ label: m.name, detail: mb(m.mb) + " · " + noteOf(m.name), m }));
    if (!items.length) { toast("You have every Whisper model already", "info", 3000); return; }
    const hit = await window.ui.pick("Download a Whisper model (" + items.length + " available on Hugging Face)", items);
    if (hit?.m) await getModel(hit.m.name);
  }

  async function update(latest) {
    const ok = await window.ui.confirm("Update Whisper to " + latest + "? Cooper downloads the new whisper.cpp program from GitHub. Your speech models stay.", "Update");
    if (!ok) return;
    const bar = K().progress(() => W().cancel());
    job = bar;
    repaint();
    try {
      await W().install(bar.follow("Whisper", "Looking for the latest Whisper build…"));
      toast("Whisper is updated to " + latest, "info", 4000);
    } catch (e) {
      toast(/cancel/i.test(errText(e)) ? "Update cancelled" : errText(e), /cancel/i.test(errText(e)) ? "info" : "err", 7000);
    }
    job = null;
    repaint();
  }

  let latestSeen = null;

  let job = null;
  const mounted = new Set();

  const mb = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + " GB" : n + " MB");

  function repaint() {
    for (const c of mounted) c.isConnected ? paint(c) : mounted.delete(c);
  }

  async function getModel(name) {
    if (job) return false;
    const bar = K().progress(() => W().cancel());
    job = bar;
    repaint();
    try {
      await W().getModel(name, bar.follow("the " + (LABELS[name] || name) + " model"));
      job = null;
      window.app.updateConfig("aiWhisperModel", name);
      toast("Whisper " + (LABELS[name] || name) + " is ready · press the microphone and speak", "info", 4000);
      window.app.sound?.play?.("ok");
      return true;
    } catch (e) {
      job = null;
      if (/cancel/i.test(errText(e))) toast("Download cancelled · starting it again continues where it stopped", "info", 4000);
      else toast(errText(e), "err", 8000);
      return false;
    } finally {
      repaint();
    }
  }

  async function install() {
    const ok = await window.ui.confirm("Download Whisper (the official whisper.cpp program, about 10 MB) from GitHub and the small speech model (about 490 MB) from Hugging Face? Voice input then works offline, and nothing you say leaves this computer.", "Install");
    if (!ok) return;
    const bar = K().progress(() => W().cancel());
    job = bar;
    repaint();
    try {
      await W().install(bar.follow("Whisper", "Looking for the latest Whisper build…"));
      job = null;
    } catch (e) {
      job = null;
      if (/cancel/i.test(errText(e))) toast("Installation cancelled", "info");
      else toast(errText(e), "err", 8000);
      repaint();
      return;
    }
    await getModel("small");
  }

  async function remove() {
    if (!(await window.ui.confirm("Remove Whisper and its downloaded models from this computer?", "Remove"))) return;
    try { await W().remove(); toast("Whisper was removed", "info"); }
    catch (e) { toast(errText(e), "err"); }
    repaint();
  }

  async function deleteModel(name) {
    if (!(await window.ui.confirm("Delete the Whisper model " + (LABELS[name] || name) + "?", "Delete"))) return;
    try { await W().deleteModel(name); }
    catch (e) { toast(errText(e), "err"); }
    repaint();
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  async function paint(card) {
    const st = await W().status().catch(() => null);
    if (!card.isConnected) return;
    const { box, btns, setStatus, clear } = K().cardParts(card);
    clear();
    if (!st) { setStatus("Could not check for Whisper"); return; }
    if (!st.supported) {
      setStatus("Not available on this system");
      box.append(el("div", "ai-ollama-hint", "Cooper can install Whisper on 64-bit Linux and Windows. Voice input still works with Gemini."));
      return;
    }
    if (job) {
      setStatus("Downloading…");
      box.append(job.el);
      return;
    }
    if (!st.installed) {
      setStatus("Not installed · voice input uses Gemini");
      box.append(el("div", "ai-ollama-hint", "Cooper downloads the official whisper.cpp program (about 10 MB) and one speech model (150 MB to 570 MB). No password is needed, and Remove takes it all away again."));
      btns.append(button("Install", install, true));
      return;
    }
    const have = st.models.filter((m) => m.installed).map((m) => m.name);
    const using = have.includes(cfg().aiWhisperModel) ? cfg().aiWhisperModel : have[have.length - 1];
    const engine = cfg().aiVoiceEngine || "auto";
    if (using) setStatus("Ready · " + (LABELS[using] || using) + (engine === "gemini" ? " (Speech to text is set to Gemini)" : " is used for voice input"), engine !== "gemini");
    else setStatus("Installed" + (st.version ? " (" + st.version + ")" : "") + " · download a model");
    const list = el("div", "ai-ollama-models");
    for (const m of st.models) {
      const row = el("div", "ai-ollama-model" + (m.name === using ? " is-on" : ""));
      row.append(el("span", "ai-ollama-name", LABELS[m.name] || m.name), el("span", "ai-ollama-size", mb(m.mb) + " · " + noteOf(m.name)));
      if (!m.installed) {
        const get = el("button", "ai-code-btn", "Download");
        get.type = "button";
        get.addEventListener("click", () => getModel(m.name));
        row.append(get);
      } else {
        if (m.name === using) row.append(el("span", "ai-ollama-on", "In use"));
        else {
          const use = el("button", "ai-code-btn", "Use");
          use.type = "button";
          use.addEventListener("click", () => { window.app.updateConfig("aiWhisperModel", m.name); repaint(); });
          row.append(use);
        }
        const del = el("button", "ai-act");
        del.type = "button";
        del.title = "Delete this model";
        del.innerHTML = icon("trash", 12);
        del.addEventListener("click", () => deleteModel(m.name));
        row.append(del);
      }
      list.append(row);
    }
    box.append(list);
    const more = el("button", "gh-link ai-whisper-more", "More models…");
    more.type = "button";
    more.title = "Every Whisper model on Hugging Face, including new ones";
    more.addEventListener("click", () => moreModels(have));
    box.append(more);
    if (latestSeen === null) {
      latestSeen = "";
      W().latest().then((v) => { latestSeen = v || ""; if (v) repaint(); }).catch(() => {});
    }
    const current = String(st.version || "");
    if (latestSeen && current && latestSeen !== current && latestSeen !== "test") {
      box.append(el("div", "ai-ollama-hint", "Whisper " + latestSeen + " is out (you have " + current + ")."));
      btns.append(button("Update to " + latestSeen, () => update(latestSeen), true));
    }
    btns.append(button("Remove", remove));
  }

  function mount(card) {
    mounted.add(card);
    paint(card);
  }

  window.app.aiWhisper = { mount, repaint, busy: () => !!job };
})();
