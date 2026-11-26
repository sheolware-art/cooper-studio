(function () {
  "use strict";

  window.app = window.app || {};

  const P = () => window.app.aiSpeak;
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

  let job = null;
  const mounted = new Set();

  function firstVoice() {
    const lang = (cfg().aiVoiceLang && cfg().aiVoiceLang !== "auto" ? cfg().aiVoiceLang : navigator.language || "en").slice(0, 2).toLowerCase();
    return { tr: "tr_TR-dfki-medium", de: "de_DE-thorsten-medium", fr: "fr_FR-siwis-medium", es: "es_ES-davefx-medium", it: "it_IT-riccardo-x_low", ru: "ru_RU-irina-medium", nl: "nl_NL-mls-medium" }[lang] || "en_US-lessac-medium";
  }

  function repaint() {
    for (const c of mounted) c.isConnected ? paint(c) : mounted.delete(c);
  }

  async function getVoice(id, label) {
    if (job) return false;
    const bar = K().progress(() => P().cancel());
    job = bar;
    repaint();
    try {
      await P().getVoice(id, bar.follow("the " + label + " voice"));
      job = null;
      window.app.updateConfig("aiTtsVoice", id);
      toast("The " + label + " voice is ready · press 🔊 under an answer", "info", 4000);
      window.app.sound?.play?.("ok");
      return true;
    } catch (e) {
      job = null;
      if (/cancel/i.test(errText(e))) toast("Download cancelled", "info");
      else toast(errText(e), "err", 8000);
      return false;
    } finally {
      repaint();
    }
  }

  async function install() {
    const st = await P().status().catch(() => null);
    const first = st?.voices.find((v) => v.id === firstVoice()) || st?.voices[0];
    const ok = await window.ui.confirm("Download Piper, an offline voice (about 26 MB from GitHub), and the " + (first?.label || "English") + " voice (about " + (first?.mb || 63) + " MB from Hugging Face)? Answers are then read aloud on this computer; nothing is sent anywhere.", "Install");
    if (!ok) return;
    const bar = K().progress(() => P().cancel());
    job = bar;
    repaint();
    try {
      await P().install(bar.follow("Piper"));
      job = null;
    } catch (e) {
      job = null;
      if (/cancel/i.test(errText(e))) toast("Installation cancelled", "info");
      else toast(errText(e), "err", 8000);
      repaint();
      return;
    }
    if (first) await getVoice(first.id, first.label);
    else repaint();
  }

  async function remove() {
    if (!(await window.ui.confirm("Remove Piper and its voices from this computer?", "Remove"))) return;
    try { await P().remove(); toast("Piper was removed", "info"); }
    catch (e) { toast(errText(e), "err"); }
    repaint();
  }

  async function deleteVoice(v) {
    if (!(await window.ui.confirm("Delete the " + v.label + " voice?", "Delete"))) return;
    try { await P().deleteVoice(v.id); }
    catch (e) { toast(errText(e), "err"); }
    repaint();
  }

  function small(label, run) {
    const b = el("button", "ai-code-btn", label);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  }

  async function paint(card) {
    const st = await P().status().catch(() => null);
    if (!card.isConnected) return;
    const { box, btns, setStatus, clear } = K().cardParts(card);
    clear();
    if (!st) { setStatus("Could not check for Piper"); return; }
    if (!st.supported) {
      setStatus("Not available on this system");
      box.append(el("div", "ai-ollama-hint", "Cooper can install Piper on 64-bit Linux and Windows. Answers can still be read aloud with Gemini."));
      return;
    }
    if (job) {
      setStatus("Downloading…");
      box.append(job.el);
      return;
    }
    if (!st.installed) {
      setStatus("Not installed" + (st.system ? " · the system voice is used" : ""));
      box.append(el("div", "ai-ollama-hint", "Piper reads answers aloud with natural voices, offline. Cooper downloads the program (about 26 MB) and one voice (about 63 MB); Remove takes it away again."));
      const ib = el("button", "gh-btn is-primary", "Install");
      ib.type = "button";
      ib.addEventListener("click", install);
      btns.append(ib);
      return;
    }
    const have = st.voices.filter((v) => v.installed);
    const using = have.find((v) => v.id === cfg().aiTtsVoice) || have[0];
    const engine = cfg().aiTtsEngine || "auto";
    if (using) setStatus("Ready · " + using.label + " voice" + (engine === "gemini" || engine === "system" ? " (Reading voice is set to " + (engine === "gemini" ? "Gemini" : "System") + ")" : ""), engine === "auto" || engine === "piper");
    else setStatus("Installed · download a voice");
    const list = el("div", "ai-ollama-models");
    for (const v of st.voices) {
      const row = el("div", "ai-ollama-model" + (v.id === using?.id ? " is-on" : ""));
      row.append(el("span", "ai-ollama-name", v.label), el("span", "ai-ollama-size", v.mb + " MB"));
      if (!v.installed) row.append(small("Download", () => getVoice(v.id, v.label)));
      else {
        if (v.id === using?.id) row.append(el("span", "ai-ollama-on", "In use"));
        else row.append(small("Use", () => { window.app.updateConfig("aiTtsVoice", v.id); repaint(); }));
        row.append(small("Try", () => window.app.aiSpeak.speak(v.lang === "tr" ? "Merhaba, cevapları bu sesle okuyacağım." : "Hello, I will read the answers with this voice.", "try-" + v.id, { voice: v.id })));
        const del = el("button", "ai-act");
        del.type = "button";
        del.title = "Delete this voice";
        del.innerHTML = icon("trash", 12);
        del.addEventListener("click", () => deleteVoice(v));
        row.append(del);
      }
      list.append(row);
    }
    box.append(list);
    box.append(el("div", "ai-ollama-hint", "The voice that matches the answer's language is picked by itself when it is downloaded."));
    const rb = el("button", "gh-btn", "Remove");
    rb.type = "button";
    rb.addEventListener("click", remove);
    btns.append(rb);
  }

  function mount(card) {
    mounted.add(card);
    paint(card);
  }

  window.app.aiPiper = { mount, repaint, busy: () => !!job };
})();
