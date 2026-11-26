(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const C = () => window.app.aiControl;
  const DEFAULT = "Default";
  const NAME = "profiles.json";

  let file = "";
  let data = null;

  async function where() {
    if (file) return file;
    const base = String(await TA().path.appDataDir()).replace(/[\\/]+$/, "");
    file = base + (base.includes("\\") ? "\\" : "/") + NAME;
    return file;
  }

  async function load() {
    if (data) return data;
    let d = null;
    try {
      const path = await where();
      if (await fsx().exists(path)) d = JSON.parse(await fsx().readText(path));
    } catch (_) {}
    if (!d || typeof d !== "object" || typeof d.profiles !== "object") d = { active: DEFAULT, profiles: {} };
    if (!d.profiles[DEFAULT]) d.profiles[DEFAULT] = null;
    if (!(d.active in d.profiles)) d.active = DEFAULT;
    data = d;
    return data;
  }

  async function save() {
    await fsx().writeText(await where(), JSON.stringify(data, null, 1) + "\n");
  }

  function empty() {
    const config = {};
    for (const [k, v] of Object.entries(window.app.configDefaults || {})) if (!C().LOCKED.has(k)) config[k] = v;
    return { config, css: "", toolbar: {}, macros: [], keys: {} };
  }

  const clean = (name) => String(name || "").trim().replace(/\s+/g, " ").slice(0, 40);

  async function list() {
    const d = await load();
    return { active: d.active, names: Object.keys(d.profiles) };
  }

  async function switchTo(name) {
    const d = await load();
    name = clean(name);
    if (!(name in d.profiles)) throw new Error("There is no profile called " + name);
    if (name === d.active) return false;
    d.profiles[d.active] = C().current();
    const target = d.profiles[name] || empty();
    C().restore(target);
    d.active = name;
    await save();
    paint();
    document.dispatchEvent(new CustomEvent("cooper:profile", { detail: { name } }));
    return true;
  }

  async function create(name, opts = {}) {
    const d = await load();
    name = clean(name);
    if (!name) throw new Error("Give the profile a name");
    if (Object.keys(d.profiles).some((n) => n.toLowerCase() === name.toLowerCase())) throw new Error("A profile called " + name + " already exists");
    d.profiles[d.active] = C().current();
    d.profiles[name] = opts.empty ? empty() : C().current();
    await save();
    await switchTo(name);
    return name;
  }

  async function remove(name) {
    const d = await load();
    name = clean(name);
    if (name === DEFAULT) throw new Error("The Default profile cannot be deleted");
    if (!(name in d.profiles)) throw new Error("There is no profile called " + name);
    if (d.active === name) await switchTo(DEFAULT);
    delete d.profiles[name];
    await save();
    paint();
    return true;
  }

  async function rename(from, to) {
    const d = await load();
    from = clean(from);
    to = clean(to);
    if (from === DEFAULT) throw new Error("The Default profile keeps its name");
    if (!(from in d.profiles)) throw new Error("There is no profile called " + from);
    if (!to) throw new Error("Give the profile a name");
    if (Object.keys(d.profiles).some((n) => n !== from && n.toLowerCase() === to.toLowerCase())) throw new Error("A profile called " + to + " already exists");
    const entries = Object.entries(d.profiles).map(([n, s]) => [n === from ? to : n, s]);
    d.profiles = Object.fromEntries(entries);
    if (d.active === from) d.active = to;
    await save();
    paint();
    return to;
  }

  const ui = {
    async menu() {
      const { active, names } = await list();
      const items = [
        ...names.map((n) => ({ label: n + (n === active ? "  ✓" : ""), value: { go: n }, on: n === active })),
        { label: "New profile from these settings…", value: { act: "new" } },
        { label: "New empty profile…", value: { act: "empty" } },
      ];
      if (active !== DEFAULT) items.push({ label: "Rename " + active + "…", value: { act: "rename" } }, { label: "Delete " + active + "…", value: { act: "delete" } });
      const pick = await window.ui.pick("Profile: settings, shortcuts, look, toolbar and commands", items);
      if (!pick) return;
      const v = pick.value;
      if (v.go) return ui.switchTo(v.go);
      if (v.act === "new") return ui.create(false);
      if (v.act === "empty") return ui.create(true);
      if (v.act === "rename") return ui.rename(active);
      if (v.act === "delete") return ui.remove(active);
    },
    async switchTo(name) {
      try { if (await switchTo(name)) toast("Profile: " + name, "ok", 2500); }
      catch (e) { toast(errText(e), "err", 6000); }
    },
    async create(isEmpty) {
      const name = await window.ui.prompt(isEmpty ? "Name for a new profile that starts with Cooper's default settings:" : "Name for a new profile that starts as a copy of these settings:", "", "Create");
      if (!name) return;
      try { await create(name, { empty: isEmpty }); toast("Profile " + clean(name) + " is on · change anything, it stays in this profile", "ok", 4000); }
      catch (e) { toast(errText(e), "err", 6000); }
    },
    async rename(from) {
      const to = await window.ui.prompt("New name for " + from + ":", from, "Rename");
      if (!to) return;
      try { await rename(from, to); } catch (e) { toast(errText(e), "err", 6000); }
    },
    async remove(name) {
      if (!(await window.ui.confirm("Delete the " + name + " profile? Cooper goes back to the Default profile.", "Delete"))) return;
      try { await remove(name); toast("Deleted the " + name + " profile", "info", 3000); }
      catch (e) { toast(errText(e), "err", 6000); }
    },
  };

  function paint() {
    const active = data?.active || DEFAULT;
    const item = document.getElementById("status-profile");
    if (item) {
      item.textContent = active;
      item.style.display = active === DEFAULT ? "none" : "";
    }
    const btn = document.getElementById("profile-pick");
    if (btn) btn.textContent = active;
  }

  function wire() {
    const left = document.querySelector(".status-bar .status-left");
    if (left && !document.getElementById("status-profile")) {
      const item = document.createElement("span");
      item.className = "status-pick status-profile";
      item.id = "status-profile";
      item.title = "Profile · click to switch";
      item.style.display = "none";
      item.addEventListener("click", () => ui.menu());
      left.append(item);
    }
    for (const [id, title, run] of [
      ["profiles.switch", "Switch profile…", () => ui.menu()],
      ["profiles.new", "New profile from these settings…", () => ui.create(false)],
      ["profiles.newEmpty", "New empty profile…", () => ui.create(true)],
    ]) window.app.commands?.register?.({ id, cat: "Profiles", title, run });
    load().then(paint).catch(() => {});
  }

  window.app.profiles = { list, switchTo, create, remove, rename, ui, path: where, reload: () => { data = null; return load().then((d) => { paint(); return d; }); } };

  if (window.editor && window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
