(function () {
  "use strict";

  window.app = window.app || {};

  const REPO = "__REPO__";
  const published = () => /^[\w.-]+\/[\w.-]+$/.test(REPO);
  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const recent = [];
  let sent = 0;
  let sentAt = 0;

  function remember(kind, text) {
    const line = new Date().toISOString().slice(11, 19) + " " + kind + ": " + String(text).slice(0, 800);
    recent.push(line);
    if (recent.length > 80) recent.shift();
    const now = Date.now();
    if (now - sentAt > 60000) { sentAt = now; sent = 0; }
    if (sent++ < 30) invoke("app_log_write", { level: kind === "warning" ? "warn" : "error", message: String(text).slice(0, 4000) }).catch(() => {});
  }

  window.addEventListener("error", (e) => {
    if (/ResizeObserver loop/i.test(e.message || "")) return;
    remember("error", (e.message || "error") + (e.filename ? " at " + e.filename.split("/").pop() + ":" + e.lineno : ""));
  });
  window.addEventListener("unhandledrejection", (e) => remember("error", "unhandled: " + (e.reason?.stack || e.reason?.message || e.reason)));
  const original = console.error.bind(console);
  console.error = (...args) => {
    try { remember("error", args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : JSON.stringify(a))).join(" ")); } catch (_) {}
    original(...args);
  };

  const SECRET = [
    /\b(sk-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{16,})\b/g,
    /\b(Bearer|token|api[_-]?key|x-api-key|x-goog-api-key)(["':=\s]+)[A-Za-z0-9._~+/-]{12,}/gi,
  ];

  function clean(text, home) {
    let out = String(text || "");
    out = out.replace(SECRET[0], "[hidden key]").replace(SECRET[1], (_, k, sep) => k + sep + "[hidden]");
    if (home && home.length > 2) out = out.split(home).join("~");
    return out;
  }

  async function homeDir() {
    try { return String(await TA().path.homeDir()).replace(/[\\/]+$/, ""); } catch (_) { return ""; }
  }

  async function logTail(lines) {
    try { return await invoke("app_log_tail", { lines }); } catch (e) { return { path: "", text: "" }; }
  }

  async function details() {
    const [version, sys, log, home] = await Promise.all([
      TA().app.getVersion().catch(() => "?"),
      invoke("app_details").catch(() => ({})),
      logTail(60),
      homeDir(),
    ]);
    const c = window.app.config || {};
    const ai = window.app.ai?.settings?.() || {};
    const exts = (window.app.extensions?.list?.() || []).map((x) => x.id + (window.app.extensions.enabled?.(x.id) ? "" : " (off)"));
    const webkit = (/AppleWebKit\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || "?";
    const lines = [
      "Cooper Studio " + version,
      "System: " + [sys.os, sys.arch, sys.kernel && "kernel " + sys.kernel, sys.desktop, sys.session].filter(Boolean).join(" · "),
      "WebKit: " + webkit + " · window " + innerWidth + "x" + innerHeight + " · scale " + Math.round(devicePixelRatio * 100) / 100,
      "Theme: " + (c.editorTheme || "?") + " · interface " + (c.uiScale || "?"),
      "AI: " + (ai.provider ? ai.provider + " (" + ai.kind + ")" : "none"),
      "Extensions: " + (exts.join(", ") || "none"),
      "",
      "Recent errors in the window:",
      recent.length ? recent.slice(-25).join("\n") : "(none)",
      "",
      "Last lines of the log:",
      log.text ? log.text.split("\n").slice(-40).join("\n") : "(empty)",
    ];
    return clean(lines.join("\n"), home);
  }

  function modal(title, build) {
    document.getElementById("report-modal")?.remove();
    const wrap = el("div", "modal-overlay center");
    wrap.id = "report-modal";
    const box = el("div", "modal-box report-box");
    const head = el("div", "modal-header");
    head.append(el("span", null, title));
    const body = el("div", "modal-body report-body");
    const foot = el("div", "modal-footer");
    box.append(head, body, foot);
    wrap.append(box);
    const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey, true); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
    document.addEventListener("keydown", onKey, true);
    wrap.addEventListener("mousedown", (e) => { if (e.target === wrap) close(); });
    const button = (label, run, primary) => {
      const b = el("button", "modal-btn" + (primary ? " primary" : ""), label);
      b.type = "button";
      b.addEventListener("click", run);
      foot.append(b);
      return b;
    };
    build({ body, button, close });
    document.body.append(wrap);
    wrap.style.display = "flex";
    return wrap;
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied · paste it into your report", "info", 3500); return true; }
    catch (_) { toast("Could not reach the clipboard", "err"); return false; }
  }

  function issueUrl(title, body) {
    const max = 6000;
    const text = body.length > max ? body.slice(0, max) + "\n\n(cut short · the full details are on your clipboard, paste them below)" : body;
    return "https://github.com/" + REPO + "/issues/new?title=" + encodeURIComponent(title) + "&body=" + encodeURIComponent(text);
  }

  async function reportBug() {
    const text = await details();
    modal("Report a bug", ({ body, button, close }) => {
      body.append(el("div", "report-note", "This is what goes into the report. Nothing is sent by itself: you review it, remove anything you do not want to share, then copy it or open it on GitHub."));
      const what = el("input", "themed-input report-title");
      what.placeholder = "What went wrong? (one line)";
      const area = el("textarea", "themed-input report-text");
      area.value = "What I did:\n\nWhat I expected:\n\nWhat happened instead:\n\n---\n" + text;
      area.spellcheck = false;
      body.append(what, area);
      setTimeout(() => what.focus(), 30);
      button("Close", close);
      button("Copy", () => copy((what.value ? what.value + "\n\n" : "") + area.value));
      const gh = button("Open on GitHub", async () => {
        if (!published()) { toast("This build does not know where Cooper Studio is published yet · use Copy and send it to the author", "info", 7000); return; }
        const full = area.value;
        if (full.length > 6000) await copy(full);
        try { await TA().shell.open(issueUrl(what.value.trim() || "Bug report", full)); }
        catch (e) { toast("Could not open the browser: " + (e?.message || e), "err", 6000); }
      }, true);
      if (!published()) gh.title = "Available once Cooper Studio is published on GitHub";
    });
  }

  async function showLog() {
    const [log, home] = await Promise.all([logTail(400), homeDir()]);
    const text = clean([log.text || "(the log is empty)", "", "Recent errors in the window:", recent.join("\n") || "(none)"].join("\n"), home);
    modal("Cooper log", ({ body, button, close }) => {
      body.append(el("div", "report-note", clean(log.path, home) || "No log file yet"));
      const pre = el("pre", "report-log", text);
      body.append(pre);
      setTimeout(() => { pre.scrollTop = pre.scrollHeight; }, 30);
      button("Close", close);
      button("Open folder", async () => {
        try { await invoke("open_path", { path: await invoke("app_log_folder") }); } catch (e) { toast(String(e?.message || e), "err"); }
      });
      button("Copy", () => copy(text), true);
    });
  }

  function wire() {
    const C = window.app.commands;
    C?.register?.({ id: "help.reportBug", cat: "Help", title: "Report a bug", run: reportBug });
    C?.register?.({ id: "help.showLog", cat: "Help", title: "Show log", run: showLog });
    C?.register?.({ id: "help.copyDetails", cat: "Help", title: "Copy details for a bug report", run: async () => copy(await details()) });
  }

  window.app.report = { reportBug, showLog, details, clean, published, recent: () => recent.slice() };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(wire, 0), { once: true });
  else setTimeout(wire, 0);
})();
