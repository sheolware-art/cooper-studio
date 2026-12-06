(function () {
  "use strict";

  window.app = window.app || {};

  const KEY = "cooper.trust";
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        return { folders: Array.isArray(s.folders) ? s.folders : [], parents: Array.isArray(s.parents) ? s.parents : [], restricted: Array.isArray(s.restricted) ? s.restricted : [] };
      }
    } catch (_) {}
    const known = [...(window.app.recentProjects?.() || [])];
    try { const last = localStorage.getItem("cooper.lastFolder"); if (last) known.push(last); } catch (_) {}
    const first = { folders: [...new Set(known.map(norm).filter(Boolean))], parents: [], restricted: [] };
    save(first);
    return first;
  }

  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {}
  }

  const asking = () => window.app.config?.trustAsk !== false;
  const root = () => norm(window.app.explorer?.root?.());

  function trusted(path) {
    if (!asking()) return true;
    const p = norm(path);
    if (!p) return true;
    const s = load();
    return s.folders.includes(p) || s.parents.some((parent) => p === parent || p.startsWith(parent + "/"));
  }

  const ok = () => trusted(root());

  function setTrust(path, how) {
    const p = norm(path);
    if (!p) return;
    const s = load();
    s.restricted = s.restricted.filter((x) => x !== p);
    if (how === "parent") {
      const parent = p.slice(0, p.lastIndexOf("/")) || p;
      if (!s.parents.includes(parent)) s.parents.push(parent);
    } else if (how === "trust") {
      if (!s.folders.includes(p)) s.folders.push(p);
    } else {
      s.folders = s.folders.filter((x) => x !== p);
      if (!s.restricted.includes(p)) s.restricted.push(p);
    }
    save(s);
    paint();
    document.dispatchEvent(new CustomEvent("cooper:trust-changed", { detail: { root: p, trusted: trusted(p) } }));
  }

  function dialog(path, reason) {
    return new Promise((resolve) => {
      document.getElementById("trust-modal")?.remove();
      const p = norm(path);
      const name = p.split("/").pop() || p;
      const parent = p.slice(0, p.lastIndexOf("/")) || p;
      const wrap = el("div", "modal-overlay center");
      wrap.id = "trust-modal";
      const box = el("div", "modal-box trust-box");
      const head = el("div", "modal-header");
      head.append(el("span", null, reason ? "Restricted mode" : "Do you trust this folder?"));
      const body = el("div", "modal-body");
      body.append(
        el("p", "trust-lead", reason
          ? reason + " runs code from " + name + ". This folder is in restricted mode."
          : "Do you trust the authors of the files in " + name + "?"),
        el("p", "trust-text", "Language servers, tasks, package scripts, tests, the debugger, formatters and Run code can run programs that come with the project. Only trust folders whose code you would run yourself."),
        el("p", "trust-text", "In restricted mode you can still read, edit, search and use git, and the AI asks before every change."),
      );
      const foot = el("div", "modal-footer trust-foot");
      const done = (how) => {
        wrap.remove();
        document.removeEventListener("keydown", onKey, true);
        if (how) setTrust(p, how);
        resolve(how);
      };
      const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(reason ? null : "restricted"); } };
      const btn = (label, how, cls) => {
        const b = el("button", "modal-btn" + (cls ? " " + cls : ""), label);
        b.type = "button";
        b.addEventListener("click", () => done(how));
        foot.append(b);
        return b;
      };
      btn(reason ? "Cancel" : "Restricted mode", reason ? null : "restricted");
      const parentBtn = btn("Trust everything in " + (parent.split("/").pop() || parent), "parent");
      parentBtn.title = parent;
      const yes = btn("Trust", "trust", "primary");
      box.append(head, body, foot);
      wrap.append(box);
      document.body.append(wrap);
      window.app.hideSplash?.();
      wrap.style.display = "flex";
      document.addEventListener("keydown", onKey, true);
      setTimeout(() => yes.focus(), 30);
    });
  }

  async function check(path) {
    const p = norm(path);
    if (!p || trusted(p)) return true;
    const s = load();
    if (s.restricted.includes(p)) return false;
    const how = await dialog(p);
    return how === "trust" || how === "parent";
  }

  async function need(what) {
    if (ok()) return true;
    const how = await dialog(root(), what);
    return how === "trust" || how === "parent";
  }

  function paint() {
    const item = document.getElementById("status-trust");
    if (!item) return;
    const restricted = !!root() && !ok();
    item.style.display = restricted ? "" : "none";
  }

  function guard(owner, name, what) {
    const target = owner();
    const fn = target?.[name];
    if (typeof fn !== "function" || fn.__trust) return;
    const wrapped = async function (...args) {
      if (!(await need(what))) return undefined;
      return fn.apply(this, args);
    };
    wrapped.__trust = true;
    target[name] = wrapped;
  }

  function guardAll() {
    guard(() => window.app, "startProject", "Start");
    guard(() => window.app, "installDeps", "Install");
    guard(() => window.app, "debugProject", "Debug");
    guard(() => window.app, "runCode", "Run code");
    guard(() => window.app.workspace, "runTask", "Running a task");
    guard(() => window.app.tests, "run", "Running tests");
    guard(() => window.app.debug, "start", "The debugger");
  }

  function wire() {
    const left = document.querySelector(".status-bar .status-left");
    if (left && !document.getElementById("status-trust")) {
      const item = el("span", "status-pick status-trust", "Restricted");
      item.id = "status-trust";
      item.title = "This folder is in restricted mode · click to trust it";
      item.style.display = "none";
      item.addEventListener("click", () => dialog(root(), null));
      left.prepend(item);
    }
    guardAll();
    setTimeout(guardAll, 1500);
    document.addEventListener("cooper:folder-changed", () => setTimeout(paint, 0));
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "trustAsk") { paint(); document.dispatchEvent(new CustomEvent("cooper:trust-changed", { detail: { root: root(), trusted: ok() } })); } });
    paint();
  }

  window.app.trust = { ok, trusted, check, need, set: setTrust, dialog, paint };

  load();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
