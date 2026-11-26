(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const LAST = "cooper.update.checked";
  const EVERY = 24 * 3600 * 1000;
  const S = { version: "", found: null, busy: false, error: "" };

  const el = (id) => document.getElementById(id);

  // "Beta 0.9.0-beta.1", "Alpha 0.8.0-alpha.2", "RC 1.0.0-rc.1", or just the number for a release.
  function stageLabel(version) {
    const pre = (/-([a-z]+)/i.exec(String(version)) || [])[1] || "";
    const stage = /^alpha$/i.test(pre) ? "Alpha" : /^beta$/i.test(pre) ? "Beta" : /^rc$/i.test(pre) ? "RC" : pre ? pre[0].toUpperCase() + pre.slice(1) : "";
    return (stage ? stage + " " : "") + version;
  }

  async function showVersion() {
    try { S.version = await TA().app.getVersion(); } catch (_) { return; }
    const badge = el("version-badge");
    if (badge) badge.textContent = stageLabel(S.version) + " by Sheolware";
    const line = el("version-line");
    if (line) line.textContent = "Cooper Studio " + stageLabel(S.version);
  }

  function paint() {
    const f = S.found;
    const status = el("update-status");
    const button = el("update-install");
    const chip = el("status-update");
    if (status) status.textContent = S.busy ? S.busy : S.error ? S.error : f ? "Cooper " + f.version + " is available" + (f.can_install ? "" : " · download it from the releases page") : S.checkedAt ? "Cooper is up to date" : "";
    if (button) {
      button.style.display = f ? "" : "none";
      button.textContent = f?.can_install ? "Update and restart" : "Open the releases page";
      button.disabled = !!S.busy;
    }
    if (chip) {
      chip.style.display = f ? "" : "none";
      chip.textContent = f ? "Update to " + f.version : "";
      chip.title = f ? (f.notes ? f.notes.slice(0, 300) : "A new version of Cooper is ready") : "";
    }
  }

  async function check(manual) {
    if (S.busy) return S.found;
    S.busy = manual ? "Checking…" : "";
    S.error = "";
    paint();
    try {
      S.found = await invoke("app_update_check", { auto: !manual });
      S.checkedAt = Date.now();
      try { localStorage.setItem(LAST, String(S.checkedAt)); } catch (_) {}
      if (S.found && !manual) toast("Cooper " + S.found.version + " is available · click Update in the status bar", "info", 8000);
    } catch (e) {
      S.error = manual ? errText(e) : "";
    } finally {
      S.busy = "";
      paint();
    }
    return S.found;
  }

  async function install() {
    const f = S.found || await check(true);
    if (!f) { toast("Cooper is up to date", "info", 3000); return false; }
    if (!f.can_install) {
      await invoke("github_open", { url: f.page }).catch(() => {});
      return false;
    }
    const unsaved = (window.app.explorer?.openPaths?.() || []).filter((p) => window.app.explorer?.isDirty?.(p));
    if (unsaved.length) {
      toast("Save your changes first (" + unsaved.map((p) => p.split(/[\\/]/).pop()).slice(0, 4).join(", ") + ") · Cooper restarts after the update", "warn", 7000);
      return false;
    }
    S.busy = "Downloading Cooper " + f.version + "…";
    paint();
    const channel = new (TA().core.Channel)();
    channel.onmessage = (m) => {
      let e = {};
      try { e = JSON.parse(m); } catch (_) {}
      if (e.phase === "download") S.busy = "Downloading Cooper " + f.version + (e.total ? " · " + Math.round((e.done / e.total) * 100) + "%" : "…");
      if (e.phase === "verify") S.busy = "Checking that Cooper " + f.version + " is signed with Cooper's key…";
      if (e.phase === "install") S.busy = /linux/i.test(navigator.userAgent) && !/android/i.test(navigator.userAgent) ? "Installing · your computer may ask for your password · Cooper restarts after it" : "Installing, Cooper restarts in a moment…";
      paint();
    };
    try {
      await invoke("app_update_install", { channel });
      return true;
    } catch (e) {
      S.busy = "";
      S.error = errText(e);
      paint();
      toast(S.error, "err", 8000);
      return false;
    }
  }

  window.app.update = { check, install, state: () => ({ version: S.version, found: S.found, error: S.error }) };

  const wire = () => {
    showVersion();
    el("status-update")?.addEventListener("click", () => install());
    window.app.commands?.register?.({ id: "app.checkUpdate", cat: "Cooper", title: "Check for updates", run: () => check(true).then((f) => toast(f ? "Cooper " + f.version + " is available" : "Cooper is up to date", "info", 4000)) });
    let last = 0;
    try { last = Number(localStorage.getItem(LAST)) || 0; } catch (_) {}
    if (Date.now() - last > EVERY) setTimeout(() => check(false), 30000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
