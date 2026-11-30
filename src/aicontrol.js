(function () {
  "use strict";

  window.app = window.app || {};

  const STYLE = "cooper.ui.css";
  const TOOLBAR = "cooper.ui.toolbar";
  const MACROS = "cooper.macros";
  const UNDO = "cooper.ai.undo";
  const KEYS = "cooper.keys";
  const LOCKED = new Set(["aiMode", "aiProtected", "aiDailyLimit", "shell", "aiCommands"]);
  const MAX_CSS = 60000;
  const MAX_UNDO = 30;
  const KEEP = new Set(["btn-ai", "btn-settings"]);

  const read = (k, fallback) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fallback; } catch (_) { return fallback; } };
  const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);

  const REGIONS = [
    ["#title-bar, .titlebar", "Window title bar with the window buttons"],
    [".toolbar", "Toolbar row; its buttons are .tool-btn with ids such as #btn-explorer"],
    ["#btn-ai", "The AI assistant button"],
    ["#left-panel", "Left side panel (files or source control)"],
    ["#panel-explorer", "File tree inside the left panel"],
    ["#right-panel", "Right side panel (AI chat, settings or add-ons)"],
    ["#panel-ai", "AI chat panel"],
    ["#editor-groups", "Editor area with its tabs"],
    [".tab-bar, .tabs", "Editor tab bar"],
    ["#bottom-panel", "Bottom panel (terminal, problems, debug console)"],
    ["#status-bar, .status-bar", "Status bar at the bottom of the window"],
    [".side-panel", "Both side panels"],
  ];

  function styleEl() {
    let el = document.getElementById("cooper-user-style");
    if (!el) {
      el = document.createElement("style");
      el.id = "cooper-user-style";
      document.head.append(el);
    }
    return el;
  }

  function applyStyle() {
    const css = read(STYLE, "");
    styleEl().textContent = typeof css === "string" ? css : "";
  }

  function checkCss(css) {
    if (css.length > MAX_CSS) throw new Error("The style is longer than " + MAX_CSS + " characters");
    if (/@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(css)) throw new Error("@import, expression() and script URLs are not allowed in Cooper's style");
    if (/url\(\s*['"]?\s*(?!data:|#)/i.test(css)) throw new Error("Only data: images can be used in url(); Cooper does not load styles from the internet");
    const open = (css.match(/\{/g) || []).length;
    const close = (css.match(/\}/g) || []).length;
    if (open !== close) throw new Error("The style has " + open + " { but " + close + " }");
  }

  function cssVariables() {
    const names = new Set();
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch (_) { continue; }
      for (const r of rules || []) {
        if (!r.style || !/^:root\b/.test(r.selectorText || "")) continue;
        for (const p of r.style) if (p.startsWith("--")) names.add(p);
      }
    }
    const cs = getComputedStyle(document.documentElement);
    return [...names].sort().slice(0, 160).map((n) => n + ": " + cs.getPropertyValue(n).trim());
  }

  function toolbarButtons() {
    const t = read(TOOLBAR, {});
    return [...document.querySelectorAll(".toolbar .tool-btn, #btn-ai")].filter((b) => b.id).map((b) => ({
      id: b.id, title: (b.title || b.textContent || "").trim(), hidden: (t.hidden || []).includes(b.id), custom: b.classList.contains("is-custom"),
    }));
  }

  function describe() {
    const visible = (sel) => [...document.querySelectorAll(sel)].some((n) => n.offsetParent !== null || n === document.body);
    return {
      regions: REGIONS.map(([sel, what]) => ({ selector: sel, what, visible: visible(sel) })),
      toolbar: toolbarButtons(),
      css_variables: cssVariables(),
      theme: { interface: window.app.config?.theme, editor: window.app.config?.editorTheme, editor_look: document.documentElement.getAttribute("data-editor-theme") },
      custom_style: read(STYLE, ""),
      icons: Object.keys(window.Icons?.list || {}).sort(),
      hint: "Change colours and sizes with CSS through set_ui_style. Prefer overriding the CSS variables on :root, for example --accent. Check the result with look_at_screen.",
    };
  }

  function stateNow() {
    const config = {};
    for (const [k, v] of Object.entries(window.app.config || {})) if (!LOCKED.has(k)) config[k] = v;
    return { config, css: read(STYLE, ""), toolbar: read(TOOLBAR, {}), macros: read(MACROS, []), keys: read(KEYS, {}) };
  }

  function snapshot(label) {
    const list = read(UNDO, []);
    list.push({ at: Date.now(), label: String(label || "change"), state: stateNow() });
    write(UNDO, list.slice(-MAX_UNDO));
  }

  function change(label, fn) {
    const before = read(UNDO, []);
    snapshot(label);
    try { return fn(); }
    catch (e) { write(UNDO, before); throw e; }
  }

  function restoreState(s) {
    for (const [k, v] of Object.entries(s.config || {})) {
      if (LOCKED.has(k)) continue;
      if (JSON.stringify(window.app.config?.[k]) !== JSON.stringify(v)) window.app.updateConfig?.(k, v);
    }
    write(STYLE, s.css || "");
    write(TOOLBAR, s.toolbar || {});
    write(MACROS, s.macros || []);
    write(KEYS, s.keys || {});
    const keys = window.app.keys;
    if (keys) {
      keys.resetAll();
      for (const [id, combos] of Object.entries(s.keys || {})) keys.set(id, combos);
    }
    applyStyle();
    applyToolbar();
    registerMacros();
    window.app.syncControls?.();
  }

  function undo(all) {
    const list = read(UNDO, []);
    if (!list.length) throw new Error("There are no assistant changes to Cooper to undo");
    const target = all ? list[0] : list[list.length - 1];
    restoreState(target.state);
    const undone = all ? list : [target];
    write(UNDO, all ? [] : list.slice(0, -1));
    return undone.map((u) => u.label);
  }

  function history() {
    return read(UNDO, []).map((u) => ({ when: new Date(u.at).toLocaleString(), change: u.label }));
  }

  function applyToolbar() {
    const t = read(TOOLBAR, {});
    const bar = document.querySelector(".toolbar");
    if (!bar) return;
    bar.querySelectorAll(".tool-btn.is-custom").forEach((b) => b.remove());
    for (const c of t.custom || []) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tool-btn is-custom";
      b.id = c.id;
      b.title = c.label;
      b.innerHTML = window.Icons?.list?.[c.icon] ? window.Icons.svg(c.icon, 15) : "";
      if (!b.innerHTML) { b.textContent = c.label.slice(0, 2); b.classList.add("is-text"); }
      b.addEventListener("click", () => runCommand(c.command));
      bar.append(b);
    }
    const all = [...document.querySelectorAll(".toolbar .tool-btn, #btn-ai")];
    for (const b of all) {
      b.style.display = (t.hidden || []).includes(b.id) ? "none" : "";
      const at = (t.order || []).indexOf(b.id);
      b.style.order = at >= 0 ? String(at - 1000) : "";
    }
    window.ui?.fitToolbar?.();
  }

  async function runCommand(id) {
    if (!id) return false;
    const ok = await window.app.commands?.exec?.(id);
    if (!ok) toast("There is no command " + id + " any more", "warn", 5000);
    return ok;
  }

  function toolbarChange(input) {
    const t = read(TOOLBAR, {});
    const known = new Set([...document.querySelectorAll(".toolbar .tool-btn, #btn-ai")].map((b) => b.id).filter(Boolean));
    const custom = t.custom || [];
    const add = input.add ? (Array.isArray(input.add) ? input.add : [input.add]) : [];
    for (const a of add) {
      const id = "btn-my-" + String(a.id || a.label || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (id === "btn-my-") throw new Error("A new button needs a label");
      if (!a.command || !commandExists(a.command)) throw new Error("A new button needs a command id from list_app_commands or create_command");
      const at = custom.findIndex((c) => c.id === id);
      const entry = { id, label: String(a.label || a.id).slice(0, 40), icon: String(a.icon || ""), command: String(a.command) };
      if (at >= 0) custom[at] = entry; else custom.push(entry);
      known.add(id);
    }
    const ids = (v) => (Array.isArray(v) ? v.map(String) : []);
    for (const id of [...ids(input.hide), ...ids(input.show), ...ids(input.order)]) if (!known.has(id)) throw new Error("There is no toolbar button " + id + "; see describe_ui");
    let hidden = new Set(t.hidden || []);
    for (const id of ids(input.hide)) {
      if (KEEP.has(id)) throw new Error(id + " stays visible so the user can always reach the assistant and the settings");
      hidden.add(id);
    }
    for (const id of ids(input.show)) hidden.delete(id);
    const remove = new Set(ids(input.remove));
    const next = {
      hidden: [...hidden].filter((id) => !remove.has(id)),
      order: input.order ? ids(input.order) : (t.order || []),
      custom: custom.filter((c) => !remove.has(c.id)),
    };
    for (const id of remove) if (!next.custom.some((c) => c.id === id) && !custom.some((c) => c.id === id)) throw new Error(id + " is not a button you added; built-in buttons can only be hidden");
    write(TOOLBAR, next);
    applyToolbar();
    return toolbarButtons();
  }

  function commandExists(id) {
    return (window.app.commands?.all?.() || []).some((c) => c.id === id);
  }

  const STEP_KINDS = ["command", "terminal", "setting", "open", "wait", "message"];

  function checkSteps(steps) {
    if (!Array.isArray(steps) || !steps.length) throw new Error("steps must be a non-empty list");
    if (steps.length > 40) throw new Error("A command can have at most 40 steps");
    return steps.map((s, i) => {
      const kind = STEP_KINDS.find((k) => s && s[k] !== undefined);
      if (!kind) throw new Error("Step " + (i + 1) + " needs one of " + STEP_KINDS.join(", "));
      if (kind === "command" && !commandExists(String(s.command))) throw new Error("Step " + (i + 1) + ": there is no command " + s.command);
      if (kind === "setting") {
        const key = String(s.setting?.key || "");
        if (!(key in (window.app.configDefaults || {}))) throw new Error("Step " + (i + 1) + ": there is no setting " + key);
        if (LOCKED.has(key)) throw new Error("Step " + (i + 1) + ": " + key + " can only be changed by the user");
        return { setting: { key, value: s.setting.value } };
      }
      if (kind === "wait") return { wait: Math.min(30000, Math.max(0, Number(s.wait) || 0)) };
      return { [kind]: String(s[kind]) };
    });
  }

  async function runSteps(steps) {
    for (const s of steps) {
      if (s.command) await window.app.commands.exec(s.command);
      else if (s.terminal) await window.app.runCommand?.(s.terminal);
      else if (s.setting) window.app.updateConfig(s.setting.key, s.setting.value);
      else if (s.open) {
        const path = window.app.aiTools?.resolve ? window.app.aiTools.resolve(s.open) : s.open;
        await window.app.openFile(path);
      } else if (s.wait) await new Promise((r) => setTimeout(r, s.wait));
      else if (s.message) toast(s.message, "info", 5000);
    }
  }

  function registerMacros() {
    const list = read(MACROS, []);
    for (const id of registered) if (!list.some((m) => m.id === id)) window.app.commands?.unregister?.(id);
    registered.clear();
    for (const m of list) {
      window.app.commands?.register?.({ id: m.id, cat: "My commands", title: m.title, run: () => runSteps(m.steps) });
      registered.add(m.id);
    }
  }
  const registered = new Set();

  function createCommand(input) {
    const id = "my." + String(input.id || input.title || "").toLowerCase().replace(/^my\./, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (id === "my.") throw new Error("The command needs an id or title");
    const title = String(input.title || id).slice(0, 80);
    const steps = checkSteps(input.steps);
    const list = read(MACROS, []).filter((m) => m.id !== id);
    list.push({ id, title, steps });
    write(MACROS, list);
    registerMacros();
    return { id, title, steps };
  }

  function deleteCommand(id) {
    const list = read(MACROS, []);
    if (!list.some((m) => m.id === id)) throw new Error("There is no command " + id + " made with create_command");
    write(MACROS, list.filter((m) => m.id !== id));
    const t = read(TOOLBAR, {});
    if ((t.custom || []).some((c) => c.command === id)) { t.custom = t.custom.filter((c) => c.command !== id); write(TOOLBAR, t); applyToolbar(); }
    registerMacros();
  }

  function setShortcut(input) {
    const keys = window.app.keys;
    if (!keys) throw new Error("Shortcuts are not available");
    const id = String(input.command || "");
    if (!commandExists(id) && !id.startsWith("monaco:")) throw new Error("There is no command " + id + "; see list_app_commands");
    if (input.reset) { keys.reset(id); return { command: id, keys: keys.combos(id), conflicts: [] }; }
    const combos = (Array.isArray(input.keys) ? input.keys : [input.keys]).filter(Boolean).map((k) => String(k).trim());
    for (const c of combos) if (!/^((Ctrl|Alt|Shift|Meta)\+)*([A-Z0-9]|F\d{1,2}|[`\-=\[\]\\;',./+_]|Tab|Enter|Escape|Space|Backspace|Delete|Home|End|PageUp|PageDown|Insert|Up|Down|Left|Right)$/.test(c)) throw new Error("\"" + c + "\" is not a key like Ctrl+Shift+K or F7");
    const conflicts = combos.flatMap((c) => (keys.usersOf?.(c) || []).filter((u) => u !== id).map((u) => c + " was also used by " + u));
    keys.set(id, combos);
    return { command: id, keys: keys.combos(id), conflicts };
  }

  function layout(input) {
    const left = document.getElementById("left-panel");
    const right = document.getElementById("right-panel");
    const isOpen = (p) => p?.classList.contains("open");
    if (input.left) {
      const want = String(input.left);
      if (want === "closed") { if (isOpen(left)) window.ui.togglePanel(left.dataset.view || "explorer"); }
      else if (["explorer", "git"].includes(want)) { if (!isOpen(left) || left.dataset.view !== want) window.ui.togglePanel(want); }
      else throw new Error("left must be explorer, git or closed");
    }
    if (input.right) {
      const want = String(input.right);
      if (want === "closed") { if (isOpen(right)) window.ui.togglePanel(right.dataset.view || "ai"); }
      else if (["ai", "settings", "addons"].includes(want)) { if (!isOpen(right) || right.dataset.view !== want) window.ui.togglePanel(want); }
      else throw new Error("right must be ai, settings, addons or closed");
    }
    if (input.bottom) {
      const want = String(input.bottom);
      const open = document.getElementById("bottom-panel")?.classList.contains("open");
      if (want === "closed") { if (open) window.ui.toggleBottomPanel?.(); }
      else if (["terminal", "problems", "debug"].includes(want)) { if (!open) window.ui.toggleBottomPanel?.(want); else window.ui.bottomView?.(want); }
      else throw new Error("bottom must be terminal, problems, debug or closed");
    }
    if (input.split !== undefined) {
      const ex = window.app.explorer;
      if (input.split && !ex.isSplit()) ex.split(); else if (!input.split && ex.isSplit()) ex.joinGroups();
    }
    for (const [key, v] of [["left_width", "--left-panel-w"], ["right_width", "--right-panel-w"]]) {
      if (input[key] === undefined) continue;
      const px = Math.round(Number(input[key]));
      if (!(px >= 160 && px <= 900)) throw new Error(key + " must be between 160 and 900 pixels");
      document.documentElement.style.setProperty(v, px + "px");
    }
    window.dispatchEvent(new Event("resize"));
    return {
      left: isOpen(left) ? left.dataset.view : "closed",
      right: isOpen(right) ? right.dataset.view : "closed",
      bottom: document.getElementById("bottom-panel")?.classList.contains("open") ? "open" : "closed",
      split: !!window.app.explorer?.isSplit?.(),
    };
  }

  function setStyle(css, mode) {
    const now = read(STYLE, "");
    const next = mode === "reset" ? "" : mode === "append" ? (now ? now + "\n" : "") + css : css;
    checkCss(next);
    write(STYLE, next);
    applyStyle();
    return next;
  }

  window.app.aiControl = {
    describe, snapshot, change, undo, history, setStyle, checkCss, runSteps, KEEP, LOCKED, toolbarChange, toolbarState: () => read(TOOLBAR, {}), createCommand, deleteCommand, setShortcut, layout, checkSteps,
    macros: () => read(MACROS, []),
    current: stateNow,
    restore: restoreState,
  };

  function registerUndo() {
    window.app.commands?.register?.({ id: "cooper.undoAssistant", cat: "AI", title: "Undo the assistant's changes to Cooper", run: () => {
      try {
        const undone = undo(true);
        toast("Undid " + undone.length + " change" + (undone.length === 1 ? "" : "s") + " the assistant made to Cooper", "info", 5000);
      } catch (e) { toast(String(e?.message || e), "info", 4000); }
    } });
  }

  const start = () => { applyStyle(); applyToolbar(); registerMacros(); registerUndo(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  document.addEventListener("cooper:editor-ready", () => { applyToolbar(); registerMacros(); registerUndo(); }, { once: true });
})();
