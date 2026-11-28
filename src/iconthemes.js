(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const cfg = () => window.app.config || {};
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);

  const themes = new Map();
  let active = null;
  let version = 0;
  let langCache = null;

  const isLight = () => document.documentElement.getAttribute("data-editor-theme") === "light";

  function languageOf(name) {
    if (!window.monaco) return "";
    if (!langCache) {
      langCache = { names: new Map(), exts: new Map() };
      for (const l of monaco.languages.getLanguages()) {
        for (const f of l.filenames || []) if (!langCache.names.has(f.toLowerCase())) langCache.names.set(f.toLowerCase(), l.id);
        for (const e of l.extensions || []) if (!langCache.exts.has(e.toLowerCase())) langCache.exts.set(e.toLowerCase(), l.id);
      }
    }
    const lower = String(name).toLowerCase();
    if (langCache.names.has(lower)) return langCache.names.get(lower);
    const dot = lower.lastIndexOf(".");
    return dot >= 0 ? langCache.exts.get(lower.slice(dot)) || "" : "";
  }

  function fillSelect() {
    const sel = document.getElementById("cfg-fileicontheme");
    if (!sel) return;
    const want = cfg().fileIconTheme || "";
    sel.replaceChildren();
    const add = (value, text) => { const o = document.createElement("option"); o.value = value; o.textContent = text; sel.append(o); };
    add("", "Cooper");
    for (const t of themes.values()) add(t.key, t.label);
    if (want && !themes.has(want)) add(want, "Not installed (" + want.split(":").pop() + ")");
    sel.value = want;
    sel.disabled = sel.options.length < 2;
    sel.__sync?.();
  }

  function redraw() {
    version++;
    document.dispatchEvent(new CustomEvent("cooper:icons-changed", { detail: { theme: active?.key || "" } }));
  }

  function revoke(t) {
    for (const url of t.urls?.values() || []) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    t.urls = null;
  }

  async function activate() {
    const key = cfg().fileIconTheme || "";
    const t = themes.get(key);
    if (!t) { if (active) { active = null; redraw(); } return null; }
    if (!t.urls) {
      try {
        const defs = JSON.parse(await invoke("extension_file", { id: t.ext, path: t.icons }));
        const urls = new Map();
        for (const [id, d] of Object.entries(defs || {})) {
          if (d?.svg) urls.set(id, URL.createObjectURL(new Blob([d.svg], { type: "image/svg+xml" })));
          else if (d?.png) urls.set(id, "data:image/png;base64," + d.png);
          else if (d?.jpg) urls.set(id, "data:image/jpeg;base64," + d.jpg);
        }
        t.urls = urls;
      } catch (e) {
        toast("The file icons of " + t.label + " could not be read: " + String(e?.message || e), "err", 8000);
        return null;
      }
    }
    if ((cfg().fileIconTheme || "") !== key) return null;
    active = t;
    redraw();
    return t;
  }

  function add(key, label, ext, map, icons) {
    const old = themes.get(key);
    if (old) revoke(old);
    themes.set(key, { key, label, ext, map: map && typeof map === "object" ? map : {}, icons, urls: null });
    fillSelect();
    if ((cfg().fileIconTheme || "") === key) activate();
  }

  function removeExtension(ext) {
    let gone = false;
    for (const [k, t] of [...themes]) if (t.ext === ext) { revoke(t); themes.delete(k); gone = true; if (active === t) active = null; }
    if (gone) { fillSelect(); redraw(); }
  }

  function layers(t) {
    return isLight() && t.map.light ? [t.map.light, t.map] : [t.map];
  }

  function first(t, fn) {
    for (const L of layers(t)) { const v = fn(L); if (v) return v; }
    return null;
  }

  const pick = (L, part, key) => (L[part] && typeof L[part] === "object" ? L[part][key] : undefined);

  function lookup(name, opts = {}) {
    const id = which(name, opts);
    return id ? active.urls.get(id) || null : null;
  }

  function which(name, opts = {}) {
    const t = active;
    if (!t?.urls || !name) return null;
    const lower = String(name).toLowerCase();
    let id = null;
    if (opts.dir) {
      if (opts.root) id = first(t, (L) => pick(L, opts.open ? "rootFolderNamesExpanded" : "rootFolderNames", lower));
      if (!id) id = first(t, (L) => pick(L, opts.open ? "folderNamesExpanded" : "folderNames", lower));
      if (!id && opts.open) id = first(t, (L) => pick(L, "folderNames", lower) && pick(L, "folderNamesExpanded", lower));
      if (!id && opts.root) id = first(t, (L) => (opts.open ? L.rootFolderExpanded : L.rootFolder));
      if (!id) id = first(t, (L) => (opts.open ? L.folderExpanded || L.folder : L.folder));
    } else {
      id = first(t, (L) => pick(L, "fileNames", lower) || pick(L, "fileNames", name));
      if (!id) {
        const parts = lower.split(".");
        for (let i = 1; i < parts.length && !id; i++) { const ext = parts.slice(i).join("."); id = first(t, (L) => pick(L, "fileExtensions", ext)); }
      }
      if (!id) { const lang = opts.language || languageOf(name); if (lang) id = first(t, (L) => pick(L, "languageIds", lang)); }
      if (!id) id = first(t, (L) => L.file);
    }
    return id && t.urls.has(id) ? id : null;
  }

  function image(url, size) {
    const img = document.createElement("img");
    img.className = "themed-icon";
    img.src = url;
    img.width = size;
    img.height = size;
    img.alt = "";
    img.draggable = false;
    return img;
  }

  function html(name, size, opts) {
    const url = lookup(name, opts);
    return url ? '<img class="themed-icon" src="' + url + '" width="' + size + '" height="' + size + '" alt="" draggable="false">' : null;
  }

  function start() {
    const Icons = window.Icons;
    if (Icons && !Icons.file) Icons.file = (name, size) => html(name, size, {}) || Icons.svg(Icons.forFile(name), size);
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "fileIconTheme") { activate(); fillSelect(); } });
    fillSelect();
  }

  window.app.iconThemes = {
    add,
    removeExtension,
    lookup,
    which,
    image,
    html,
    activate,
    list: () => [...themes.values()].map((t) => ({ key: t.key, label: t.label, extension: t.ext, loaded: !!t.urls })),
    active: () => active?.key || "",
    version: () => version,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
