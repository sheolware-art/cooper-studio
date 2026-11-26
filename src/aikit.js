(function () {
  "use strict";

  window.app = window.app || {};

  const cfg = () => window.app.config || {};
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function size(bytes) {
    if (!bytes) return "0 MB";
    if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + " GB";
    return Math.max(1, Math.round(bytes / 1e6)) + " MB";
  }

  function progress(onCancel) {
    const box = el("div", "ai-progress");
    const line = el("div", "ai-progress-line");
    const text = el("span", "ai-progress-text", "Starting…");
    line.append(text);
    if (onCancel) {
      const cancel = el("button", "ai-code-btn", "Cancel");
      cancel.type = "button";
      cancel.addEventListener("click", onCancel);
      line.append(cancel);
    }
    const track = el("div", "ai-progress-bar");
    const fill = el("i");
    track.append(fill);
    box.append(line, track);
    const set = (pct, label) => {
      if (label != null) text.textContent = label;
      box.classList.toggle("is-busy", pct == null);
      fill.style.width = pct == null ? "" : Math.max(0, Math.min(100, pct)) + "%";
    };
    const follow = (what, finding) => (p) => {
      if (p.phase === "find") set(null, finding || "Looking for the latest build…");
      else if (p.phase === "download") {
        const of = p.parts > 1 ? " (part " + p.part + " of " + p.parts + ")" : "";
        set(p.total ? (p.done / p.total) * 100 : null, "Downloading " + what + " · " + size(p.done) + (p.total ? " of " + size(p.total) : "") + of);
      } else if (p.phase === "extract") set(null, "Unpacking…");
      else if (p.phase === "verify") set(null, "Checking the download…");
      else if (p.phase === "node") set(null, "Getting Node.js first…");
      else if (p.phase === "runtime") set(null, "Getting Java 21 first…");
      else if (p.phase === "install") set(null, "Installing " + what + "…");
    };
    return { el: box, set, follow };
  }

  function cardParts(card) {
    const status = card.querySelector(".ai-card-status");
    const btns = card.querySelector(".ai-card-actions");
    let box = card.querySelector(".ai-ollama");
    if (!box) {
      box = el("div", "ai-ollama");
      card.insertBefore(box, card.querySelector(".ai-card-foot"));
    }
    const setStatus = (text, good) => {
      status.replaceChildren(el("i", "ai-dot"), document.createTextNode(text));
      status.classList.toggle("is-good", !!good);
      card.classList.toggle("is-good", !!good);
    };
    const clear = () => { box.replaceChildren(); btns.replaceChildren(); };
    return { box, btns, setStatus, clear };
  }

  function base64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function bytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function wav(pcm, rate) {
    const data = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    const buf = new ArrayBuffer(44 + data.length);
    const v = new DataView(buf);
    const text = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    text(0, "RIFF");
    v.setUint32(4, 36 + data.length, true);
    text(8, "WAVE");
    text(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    text(36, "data");
    v.setUint32(40, data.length, true);
    new Uint8Array(buf, 44).set(data);
    return buf;
  }

  function textOf(content) {
    if (typeof content === "string") return content;
    return (content || []).filter((b) => b.type === "text" && !/^<(editor_context|cooper_note|voice_note|attached_[a-z]+)[ >]/.test(b.text)).map((b) => b.text).join("\n\n");
  }

  function hasVoice(content) {
    return Array.isArray(content) && content.some((b) => b.type === "audio");
  }

  function recordChange(list, name, p) {
    if (name === "rename_file") { list.push({ type: "rename", from: p.path, to: p.to }); return; }
    const deleted = name === "delete_file";
    const existing = list.find((c) => c.type === "file" && c.path === p.path);
    if (existing) {
      existing.after = deleted ? undefined : p.after;
      existing.deleted = deleted;
      return;
    }
    const before = deleted ? (p.folder ? undefined : p.before) : (p.before ?? null);
    list.push({ type: "file", path: p.path, before, after: deleted ? undefined : p.after, deleted, folder: !!p.folder });
  }

  function away() {
    return document.hidden || !document.hasFocus();
  }

  function notify(title, body, sound, setting) {
    if (cfg()[setting || "aiNotify"] === false || !away()) return false;
    window.app.sound?.play?.(sound || "ok");
    window.__TAURI__.core.invoke("notify_desktop", { title, body: String(body || "").replace(/\s+/g, " ").slice(0, 200) }).catch(() => {});
    return true;
  }

  window.app.aiKit = { size, progress, cardParts, base64, bytes, wav, textOf, hasVoice, recordChange, away, notify };
})();
