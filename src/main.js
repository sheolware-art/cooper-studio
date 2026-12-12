const appWindow = window.__TAURI__?.window?.getCurrentWindow?.();

window.app = window.app || {};
(() => {
  const append = Node.prototype.appendChild;
  Node.prototype.appendChild = function (node) {
    if (node?.localName === "style" && this.nodeType === 1 && this !== document.head && !node.isConnected && this.closest?.('[class*="monaco"]')) return append.call(document.head, node);
    return append.call(this, node);
  };
})();
(() => {
  const board = navigator.clipboard;
  const real = board?.readText?.bind(board);
  window.app.readClipboard = async () => {
    try { return String(await window.__TAURI__.core.invoke("clipboard_text")); } catch (_) {}
    if (!real) return "";
    return await real();
  };
  if (board && real) {
    try { board.readText = () => window.app.readClipboard(); } catch (_) {}
  }
})();
const editorHooks = [];
window.app.editors = () => {
  const list = window.app.editorGroups?.() || [];
  return list.length ? list : (window.editor ? [window.editor] : []);
};
window.app.onEditor = (fn) => {
  editorHooks.push(fn);
  for (const ed of window.app.editors()) fn(ed);
};
window.app.editorCreated = (ed) => {
  for (const fn of editorHooks) {
    try { fn(ed); } catch (err) { console.error("[Cooper] editor hook:", err); }
  }
};

if (appWindow) document.documentElement.classList.add("tauri-host");
document.addEventListener("DOMContentLoaded", () => {
  if (appWindow) document.body.classList.add("is-tauri");
});

function getWin() {
  return appWindow || window.__TAURI__?.window?.getCurrentWindow?.() || null;
}

document.getElementById("btn-min")?.addEventListener("click", () => appWindow?.minimize());
document.getElementById("btn-max")?.addEventListener("click", () => appWindow?.toggleMaximize());
document.getElementById("btn-close")?.addEventListener("click", () => requestClose());

function unsavedFiles() {
  const ex = window.app?.explorer;
  if (!ex?.openPaths) return [];
  return ex.openPaths().filter((p) => ex.isDirty(p));
}

let closing = false;

async function requestClose() {
  if (closing) return;

  const dirty = unsavedFiles();
  if (dirty.length) {
    const names = dirty
      .map((p) => window.app.explorer?.nameOf?.(p) || String(p).split(/[\\/]/).pop())
      .slice(0, 4)
      .join(", ");
    const more = dirty.length > 4 ? ` and ${dirty.length - 4} more` : "";

    const ok = await window.ui.confirm(
      `Unsaved changes in ${names}${more}.`,
      "Quit without saving",
      { extra: dirty.length > 1 ? "Save all" : "Save" }
    );
    if (!ok) return;
    if (ok === "extra") {
      const ex = window.app.explorer;
      for (const p of dirty) {
        ex.activate?.(p);
        await window.app.saveFile();
        if (ex.isDirty(p)) return;
      }
    }
  }

  const busy = window.app.runningCommands?.() || [];
  if (busy.length) {
    const names = busy.slice(0, 3).join(", ") + (busy.length > 3 ? ` and ${busy.length - 3} more` : "");
    const go = await window.ui.confirm(
      `${busy.length} command(s) running (${names}). Stop them all and quit?`,
      "Stop and quit"
    );
    if (!go) return;
  }

  closing = true;

  try { await window.app.stopAllCommands?.(); }
  catch (err) { console.warn("[Cooper] could not stop processes:", err); }

  try {
    await appWindow?.close?.();
  } catch (err) {
    console.error("[Cooper] could not close:", err);
    try { await appWindow?.destroy?.(); }
    catch (err2) { console.error("[Cooper] destroy:", err2); closing = false; }
  }
}

appWindow?.onCloseRequested?.(async (event) => {
  if (closing) return;
  event.preventDefault();
  requestClose();
});

async function syncMaximizedState() {
  if (!appWindow) return;
  try {
    const isMax = await appWindow.isMaximized();
    document.body.classList.toggle("maximized", isMax);

    const btn = document.getElementById("btn-max");
    if (btn) btn.title = isMax ? "Restore" : "Maximize";
  } catch (_) {  }
}

appWindow?.onResized?.(syncMaximizedState);
document.addEventListener("DOMContentLoaded", syncMaximizedState);

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-rz]").forEach((handle) => {
    handle.addEventListener("mousedown", async (e) => {
      if (e.button !== 0) return;

      const win = getWin();
      if (!win) return;

      e.preventDefault();
      e.stopPropagation();

      try {
        if (await win.isMaximized()) return;
        document.body.classList.add("is-window-resizing");
        await win.startResizeDragging(handle.dataset.rz);
      } catch (err) {
        console.warn("[Cooper] resize failed:", err);
      } finally {
        document.body.classList.remove("is-window-resizing");
      }
    });

    handle.addEventListener("dblclick", async (e) => {
      const dir = handle.dataset.rz;
      if (dir !== "North" && dir !== "South") return;
      e.preventDefault();
      await getWin()?.toggleMaximize();
    });
  });
});

const titlebar = document.querySelector(".titlebar");

titlebar?.addEventListener("mousedown", async (e) => {
  if (e.button !== 0) return;
  if (e.target.closest("button")) return;

  const win = appWindow || window.__TAURI__?.window?.getCurrentWindow?.();
  if (!win) return;

  if (e.detail === 2) {
    await win.toggleMaximize();
    return;
  }
  await win.startDragging();
});

window.ui = window.ui || {};

function roomForBoth() {
  const css = getComputedStyle(document.documentElement);
  const lw = parseFloat(css.getPropertyValue("--left-panel-w")) || 260;
  const rw = parseFloat(css.getPropertyValue("--right-panel-w")) || 280;
  return window.innerWidth - lw - rw >= 520;
}

window.ui.togglePanel = function (which) {
  const left = document.getElementById("left-panel");
  const right = document.getElementById("right-panel");
  const btnExplorer = document.getElementById("btn-explorer");
  const btnSettings = document.getElementById("btn-settings");
  const btnAddons = document.getElementById("btn-addons");

  if (which === "explorer" || which === "git" || which === "tests") {
    const view = left.dataset.view || "explorer";
    const willOpen = !left.classList.contains("open") || view !== which;

    if (!(right.classList.contains("open") && right.dataset.view === "ai" && roomForBoth())) {
      right.classList.remove("open");
      btnSettings?.classList.remove("active");
      btnAddons?.classList.remove("active");
    }

    left.classList.toggle("open", willOpen);
    if (willOpen) window.ui.leftView(which);
    else window.ui.leftView(view);
  } else if (which === "settings" || which === "ai" || which === "addons") {
    const view = right.dataset.view || "settings";
    const willOpen = !right.classList.contains("open") || view !== which;

    if (!(which === "ai" && willOpen && left.classList.contains("open") && roomForBoth())) {
      left.classList.remove("open");
      btnExplorer?.classList.remove("active");
    }

    right.classList.toggle("open", willOpen);
    window.ui.rightView(willOpen ? which : view);
    if (willOpen && which === "ai") setTimeout(() => document.querySelector("#panel-ai .ai-textarea")?.focus(), 80);
  }

  layoutEditor();
};

window.ui.showFilesBeside = function () {
  const left = document.getElementById("left-panel");
  if (!left || left.classList.contains("open") || !roomForBoth()) return false;
  left.classList.add("open");
  window.ui.leftView("explorer");
  layoutEditor();
  return true;
};

const TREE_SETTINGS = new Set(["showHiddenFiles", "excludeHeavyFolders", "treeSort", "compactFolders", "nestFiles"]);
document.addEventListener("cooper:setting", (e) => {
  if (!TREE_SETTINGS.has(e.detail?.key) || !window.app.explorer?.root?.()) return;
  const right = document.getElementById("right-panel");
  if (!right?.classList.contains("open") || (right.dataset.view || "settings") !== "settings") return;
  window.ui.showFilesBeside?.();
});

window.ui.showLeft = function (view) {
  const left = document.getElementById("left-panel");
  if (!left) return;
  if (!left.classList.contains("open") || (left.dataset.view || "explorer") !== view) window.ui.togglePanel(view);
};

window.ui.leftView = function (view) {
  const left = document.getElementById("left-panel");
  if (!left) return;
  left.dataset.view = view;
  const open = left.classList.contains("open");
  document.getElementById("panel-explorer")?.classList.toggle("active", view === "explorer");
  document.getElementById("panel-git")?.classList.toggle("active", view === "git");
  document.getElementById("panel-tests")?.classList.toggle("active", view === "tests");
  const title = document.getElementById("left-panel-title");
  if (title) title.textContent = view === "git" ? "Source control" : view === "tests" ? "Tests" : "Files";
  document.getElementById("btn-explorer")?.classList.toggle("active", open && view === "explorer");
  document.getElementById("btn-git")?.classList.toggle("active", open && view === "git");
  document.getElementById("btn-tests")?.classList.toggle("active", open && view === "tests");
  document.dispatchEvent(new CustomEvent("cooper:left-view", { detail: { view, open } }));
};

window.ui.rightView = function (view) {
  const right = document.getElementById("right-panel");
  if (!right) return;
  right.dataset.view = view;
  const open = right.classList.contains("open");
  const rootStyle = document.documentElement.style;
  const width = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--right-panel-w"), 10) || 280;
  if ((view === "ai" || view === "addons") && width < 380) {
    window.ui._settingsWidth = width;
    rootStyle.setProperty("--right-panel-w", Math.min(420, Math.max(380, Math.round(window.innerWidth * 0.26))) + "px");
  } else if (view === "settings" && window.ui._settingsWidth) {
    rootStyle.setProperty("--right-panel-w", window.ui._settingsWidth + "px");
    window.ui._settingsWidth = 0;
  }
  if (open) layoutEditor();
  document.getElementById("panel-settings")?.classList.toggle("active", view === "settings");
  document.getElementById("panel-ai")?.classList.toggle("active", view === "ai");
  document.getElementById("panel-addons")?.classList.toggle("active", view === "addons");
  const title = document.getElementById("right-panel-title");
  if (title) title.textContent = view === "ai" ? "AI" : view === "addons" ? "Add-ons" : "Settings";
  document.getElementById("btn-settings")?.classList.toggle("active", open && view === "settings");
  document.getElementById("btn-ai")?.classList.toggle("active", open && view === "ai");
  document.getElementById("btn-addons")?.classList.toggle("active", open && view === "addons");
  document.dispatchEvent(new CustomEvent("cooper:right-view", { detail: { view, open } }));
};

window.ui.toggleRightPanel = function () {
  window.ui.togglePanel("settings");
};

window.ui.openSettings = function (id) {
  const right = document.getElementById("right-panel");
  if (!(right?.classList.contains("open") && right.dataset.view === "settings")) window.ui.togglePanel("settings");
  if (!id) return;
  setTimeout(() => {
    const target = document.getElementById(id);
    const section = target?.closest("[data-section], .settings-section, section");
    if (section && section.hidden) section.hidden = false;
    target?.scrollIntoView?.({ block: "center" });
    target?.closest(".setting-item, .ai-local")?.classList.add("is-flash");
    setTimeout(() => target?.closest(".setting-item, .ai-local")?.classList.remove("is-flash"), 1600);
  }, 80);
};

window.ui.bottomView = function (view) {
  const panel = document.getElementById("bottom-panel");
  if (!panel) return;
  view = view === "problems" || view === "debug" || view === "todo" ? view : "terminal";
  if (view === "terminal" && window.app.terminalDock?.docked()) { window.app.terminalDock.show(); return; }
  const changed = panel.dataset.view !== view;
  panel.dataset.view = view;
  panel.querySelectorAll(".panel-view").forEach((b) => b.classList.toggle("is-active", b.dataset.view === view));
  if (!panel.classList.contains("open")) window.ui.toggleBottomPanel(view);
  else if (changed) document.dispatchEvent(new CustomEvent("cooper:bottom-view", { detail: { view } }));
};

window.ui.toggleBottomPanel = function (which) {
  const panel = document.getElementById("bottom-panel");
  if (!panel) return;

  const isOpen = panel.classList.contains("open");
  const want = which === "problems" || which === "debug" || which === "todo" ? which : "terminal";
  if (which && want === "terminal" && window.app.terminalDock?.docked()) { window.app.terminalDock.show(); return; }
  if (which && isOpen && panel.dataset.view !== want) {
    window.ui.bottomView(want);
    return;
  }
  if (!isOpen) {
    panel.dataset.view = want;
    panel.querySelectorAll(".panel-view").forEach((b) => b.classList.toggle("is-active", b.dataset.view === want));
  }

  if (isOpen) {
    panel.classList.remove("open");
    panel.classList.add("collapsed");
    window.ui.toggleBottomMax(false);
  } else {
    panel.classList.remove("collapsed");
    panel.classList.add("open");
  }

  layoutEditor();
  document.dispatchEvent(new CustomEvent("cooper:bottom-view", { detail: { view: panel.dataset.view, open: !isOpen } }));
};

window.ui.toggleBottomMax = function (force) {
  const panel = document.getElementById("bottom-panel");
  const card = panel?.closest(".editor-card");
  if (!panel || !card) return;
  const was = card.classList.contains("term-max");
  const on = typeof force === "boolean" ? force : !was;
  if (on === was) return;
  if (on && !panel.classList.contains("open")) window.ui.toggleBottomPanel();
  card.classList.toggle("term-max", on);
  const btn = document.getElementById("bottom-max");
  if (btn) {
    btn.title = on ? "Restore panel size" : "Maximize panel";
    btn.classList.toggle("is-on", on);
    btn.innerHTML = window.Icons?.svg?.(on ? "chev-down" : "chev-up", 12) || "";
  }
  layoutEditor();
  document.dispatchEvent(new CustomEvent("cooper:bottom-max", { detail: { on } }));
};

document.addEventListener("dblclick", (e) => {
  if (e.target?.matches?.("#bottom-panel > .panel-header")) window.ui.toggleBottomMax();
});

window.ui.toggleGlobalSearch = function () {
  const bar = document.getElementById("global-search-bar");
  if (!bar) return;
  const visible = bar.style.display === "block";
  if (!visible) {
    const below = [".toolbar", "#tab-row"].map((s) => document.querySelector(s)?.getBoundingClientRect()).filter((r) => r?.height);
    if (below.length) bar.style.top = Math.round(Math.max(...below.map((r) => r.bottom)) + 4) + "px";
  }
  bar.style.display = visible ? "none" : "block";
  if (!visible) { const input = document.getElementById("gs-input"); input?.focus(); input?.select(); }
};

const DEV_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5}(?:\/[^\s"']*)?/i;

window.app = window.app || {};
window.app.devServer = null;
let previewTimer = null;

const devChecks = new Set();

async function serverAnswers(url) {
  try { await fetch(url, { mode: "no-cors", cache: "no-store" }); return true; } catch (_) { return false; }
}

function adoptDevServer(url) {
  if (url === window.app.devServer || window.app.suppressPreview) return;
  window.app.devServer = url;
  window.ui.toast?.("Preview ready: " + url, "ok", 4000);
  const frame = document.getElementById("live-preview-frame");
  if (frame && frame.style.display !== "none") window.ui.refreshPreview();
}

window.ui.noteDevServer = function (text) {
  if (window.app.suppressPreview) return;

  const hit = DEV_URL.exec(String(text));
  if (!hit) return;

  const url = hit[0].replace("0.0.0.0", "localhost").replace(/[.,)]+$/, "");
  if (url === window.app.devServer || devChecks.has(url)) return;

  devChecks.add(url);
  (async () => {
    try {
      for (let i = 0; i < 16; i++) {
        if (await serverAnswers(url)) { adoptDevServer(url); return; }
        await new Promise((r) => setTimeout(r, 500));
      }
    } finally {
      devChecks.delete(url);
    }
  })();
};

window.ui.previewSource = function () {
  const path = window.app.explorer?.active?.();
  const model = window.editor?.getModel?.();
  if (path && /\.(md|markdown|mdx)$/i.test(path) && model && window.app.mdPreview) {
    return { kind: "markdown", value: window.app.mdPreview.page(model.getValue(), path.replace(/[\\/][^\\/]*$/, "")) };
  }
  if (window.app.devServer) return { kind: "url", value: window.app.devServer };

  if (path && /\.html?$/i.test(path) && model) return { kind: "html", value: model.getValue() };
  return null;
};

const PREVIEW_SANDBOX = "allow-scripts allow-forms allow-modals allow-popups";

window.ui.refreshPreview = function () {
  const frame = document.getElementById("live-preview-frame");
  if (!frame || frame.style.display === "none") return;

  const src = window.ui.previewSource();
  if (!src) return;

  if (src.kind === "url") {
    const bust = src.value + (src.value.includes("?") ? "&" : "?") + "_r=" + Date.now();
    frame.removeAttribute("srcdoc");
    frame.removeAttribute("sandbox");
    frame.setAttribute("src", frame.getAttribute("src") ? bust : src.value);
  } else {
    frame.setAttribute("sandbox", src.kind === "markdown" ? "allow-same-origin" : PREVIEW_SANDBOX);
    frame.removeAttribute("src");
    frame.srcdoc = src.value;
  }
};

window.ui.checkDevServer = async function () {
  const url = window.app.devServer;
  if (!url) return;
  await new Promise((r) => setTimeout(r, 400));
  const alive = await serverAnswers(url);
  if (alive || window.app.devServer !== url) return;
  window.app.devServer = null;
  const frame = document.getElementById("live-preview-frame");
  if (!frame || frame.style.display === "none" || !String(frame.getAttribute("src") || "").startsWith(url)) return;
  frame.removeAttribute("src");
  frame.setAttribute("sandbox", "");
  frame.srcdoc = "<!doctype html><meta charset=utf-8><body style=\"margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#9a9aa5;background:#1d1d20\"><div style=\"text-align:center\"><div style=\"font-size:15px;color:#d8d8e0;margin-bottom:6px\">The server stopped</div><div>" + url.replace(/[<&]/g, "") + " is no longer running · press Start to run it again</div></div>";
  window.ui.toast?.("The app at " + url + " stopped", "info", 3500);
};

window.ui.toggleLivePreview = function () {
  const frame = document.getElementById("live-preview-frame");
  if (!frame) return;

  const visible = frame.style.display !== "none";
  if (visible) {
    frame.style.display = "none";
    frame.removeAttribute("src");
    frame.removeAttribute("srcdoc");
    layoutEditor();
    return;
  }

  if (!window.ui.previewSource()) {
    window.ui.toast?.("Open an .html or .md file, or start a dev server (npm run dev)", "warn", 5000);
    return;
  }

  frame.style.display = "block";
  window.ui.refreshPreview();
  layoutEditor();
};

window.ui.schedulePreview = function () {
  const frame = document.getElementById("live-preview-frame");
  if (!frame || frame.style.display === "none") return;
  if (window.app.devServer && !/\.(md|markdown|mdx)$/i.test(window.app.explorer?.active?.() || "")) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => window.ui.refreshPreview(), 400);
};

window.ui.scrollTabs = function (dir, from) {
  const strip = from?.closest?.(".tab-strip") || document.querySelector(".tab-strip");
  const tabs = strip?.querySelector(".tabs");
  if (!tabs) return;
  tabs.scrollBy({ left: dir === "left" ? -150 : 150, behavior: "smooth" });
};

let tabArrowFrame = 0;
window.ui.refreshTabArrows = function () {
  if (tabArrowFrame) return;
  tabArrowFrame = requestAnimationFrame(() => { tabArrowFrame = 0; paintTabArrows(); });
};

function paintTabArrows() {
  for (const strip of document.querySelectorAll("#tab-row .tab-strip")) {
    const tabs = strip.querySelector(".tabs");
    if (!tabs) continue;
    const overflows = tabs.scrollWidth > tabs.clientWidth + 1;
    strip.classList.toggle("tabs-overflow", overflows);
    if (!overflows) continue;
    const start = tabs.scrollLeft;
    const end = tabs.scrollWidth - tabs.clientWidth;
    const prev = strip.querySelector(".tab-nav-btn.left");
    const next = strip.querySelector(".tab-nav-btn.right");
    if (prev) prev.disabled = start <= 0;
    if (next) next.disabled = start >= end - 1;
  }
}

window.app.openFromLog = async function (path, line, column) {
  const fsx = window.app.fsx;
  const root = window.app.explorer?.root?.();
  if (!fsx) return;

  let target = path.replace(/^\.\//, "");
  if (!/^([A-Za-z]:[\\/]|[\\/])/.test(target)) {
    if (!root) return;
    target = fsx.joinPath(root, target);
  }

  let ok = false;
  try { ok = await fsx.exists(target); } catch (_) { ok = false; }
  if (!ok) { window.ui.toast?.("File not found: " + path, "warn", 3500); return; }

  await window.app.openFile(target);
  const n = Number(line);
  if (window.editor && n > 0) {
    window.editor.revealLineInCenter(n);
    window.editor.setPosition({ lineNumber: n, column: Number(column) || 1 });
    window.editor.focus();
  }
};

document.addEventListener("click", (e) => {
  const anchor = e.target.closest?.("a[href^='http']");
  if (anchor && window.__TAURI__) {
    e.preventDefault();
    try { window.__TAURI__?.shell?.open?.(anchor.href); }
    catch (err) { console.warn("[Cooper] could not open url:", err); }
    return;
  }

  const url = e.target.closest?.(".log-url");
  if (url) {
    e.preventDefault();
    const target = url.dataset.url;
    if (window.app.pty?.openLink) { window.app.pty.openLink(target); return; }
    try { window.__TAURI__?.shell?.open?.(target); }
    catch (err) { console.warn("[Cooper] could not open url:", err); }
    return;
  }

  const link = e.target.closest?.(".log-link");
  if (!link) return;
  e.preventDefault();
  window.app.openFromLog(link.dataset.path, link.dataset.line, link.dataset.column);
});

window.ui.step = function (id, delta) {
  const field = document.getElementById(id);
  if (!field) return;

  const min = field.min === "" ? -Infinity : Number(field.min);
  const max = field.max === "" ? Infinity : Number(field.max);
  const current = Number(field.value) || min;

  const next = Math.min(max, Math.max(min, current + delta));
  if (next === current) return;

  field.value = next;
  field.dispatchEvent(new Event("change", { bubbles: true }));
};

function dismissToast(wrap) {
  if (!wrap || wrap.classList.contains("out")) return;
  wrap.classList.add("out");
  wrap.addEventListener("transitionend", (e) => {
    if (e.propertyName === "grid-template-rows") wrap.remove();
  }, { once: true });
  setTimeout(() => { if (wrap.isConnected) wrap.remove(); }, 700);
}

window.ui.toast = function (mesaj, tip = "", sure = 2600) {
  const stack = document.getElementById("toast-stack");
  if (!stack) return;
  const side = document.getElementById("right-panel");
  const ai = side?.classList.contains("open") && side.dataset.view === "ai" ? side.getBoundingClientRect() : null;
  const chatBox = ai ? document.querySelector("#panel-ai .ai-input")?.getBoundingClientRect() : null;
  const beside = !!ai && ai.width > 0 && ai.left >= 720;
  stack.style.right = beside ? Math.round(innerWidth - ai.left + 30) + "px" : "";
  stack.style.bottom = !beside && chatBox && chatBox.height ? Math.max(46, Math.round(innerHeight - chatBox.top + 10)) + "px" : "";

  while (stack.childElementCount > 5) stack.firstElementChild?.remove();

  const wrap = document.createElement("div");
  wrap.className = "toast-wrap";

  const box = document.createElement("div");
  box.className = "toast " + tip;
  box.tabIndex = 0;

  const sweep = document.createElement("span");
  sweep.className = "toast-sweep";

  const text = document.createElement("span");
  text.className = "toast-msg";
  text.textContent = mesaj;

  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-x";
  close.title = "Close";
  close.textContent = "×";

  box.append(sweep, text, close);
  wrap.appendChild(box);
  stack.appendChild(wrap);

  let timer = sure > 0 ? setTimeout(() => dismissToast(wrap), sure) : 0;

  close.addEventListener("click", (e) => { e.stopPropagation(); clearTimeout(timer); dismissToast(wrap); });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { clearTimeout(timer); dismissToast(wrap); } });
  box.addEventListener("mouseenter", () => clearTimeout(timer));
  box.addEventListener("mouseleave", () => {
    if (sure > 0) timer = setTimeout(() => dismissToast(wrap), 1200);
  });
};

let layoutHeld = 0;
let layoutQueued = false;

let tabArrowTimer = 0;
function doLayout() {
  for (const ed of window.app.editors?.() || []) if (typeof ed.layout === "function") ed.layout();
  clearTimeout(tabArrowTimer);
  tabArrowTimer = setTimeout(() => window.ui.refreshTabArrows?.(), 150);
}

function scheduleLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => {
    layoutQueued = false;
    if (layoutHeld) return;
    doLayout();
  });
}

function layoutEditor() {
  scheduleLayout();
}

document.addEventListener("DOMContentLoaded", () => {
  const pairs = [["left-panel", "resizer"], ["right-panel", "right-resizer"]];
  const sync = () => {
    for (const [panel, bar] of pairs) {
      const on = !!document.getElementById(panel)?.classList.contains("open");
      const b = document.getElementById(bar);
      if (b && b.classList.contains("is-on") !== on) b.classList.toggle("is-on", on);
    }
  };
  for (const [panel] of pairs) {
    const p = document.getElementById(panel);
    if (p) new MutationObserver(sync).observe(p, { attributes: true, attributeFilter: ["class"] });
  }
  sync();
});

window.app = window.app || {};
window.app.scheduleLayout = scheduleLayout;

document.addEventListener("DOMContentLoaded", () => {
  const tabs = document.getElementById("tabs-container");
  if (!tabs) return;

  const update = () => window.ui.refreshTabArrows();

  tabs.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);

  if (window.ResizeObserver) new ResizeObserver(update).observe(tabs);
  if (window.MutationObserver) {
    new MutationObserver(update).observe(tabs, { childList: true, subtree: true });
  }

  update();
});

document.getElementById("left-close")?.addEventListener("click", () => {
  document.getElementById("left-panel")?.classList.remove("open");
  document.getElementById("btn-explorer")?.classList.remove("active");
  document.getElementById("btn-git")?.classList.remove("active");
  layoutEditor();
});

document.getElementById("right-close")?.addEventListener("click", () => {
  document.getElementById("right-panel")?.classList.remove("open");
  document.getElementById("btn-settings")?.classList.remove("active");
  document.getElementById("btn-ai")?.classList.remove("active");
  layoutEditor();
});

window.app = window.app || {};

window.app.saveFile = async function (opts = {}) {
  const c = window.app.config;
  const ed = window.editor;
  const auto = !!opts?.auto;

  if (ed && window.monaco) {
    const lsp = window.app.lsp;
    const source = async (kind) => {
      const m = ed.getModel();
      if (!m || !lsp?.sourceAction) return;
      await Promise.race([lsp.sourceAction(m, kind).catch(() => false), new Promise((r) => setTimeout(r, 3000))]);
    };
    if (!auto && c.fixAllOnSave) await source("source.fixAll");
    if (!auto && c.organizeImportsOnSave) await source("source.organizeImports");
    if (!auto && c.formatOnSave && window.app.canFormat()) await ed.getAction("editor.action.formatDocument")?.run();
    const markdown = ["markdown", "mdx"].includes(ed.getModel()?.getLanguageId?.());
    if (!auto && c.trimTrailingWhitespace && !markdown) await ed.getAction("editor.action.trimTrailingWhitespace")?.run();

    const model = ed.getModel();
    if (model) {
      if (!auto && c.insertFinalNewline) {
        const son = model.getLineCount();
        if (model.getLineContent(son).length > 0) {
          model.applyEdits([{
            range: new monaco.Range(son, model.getLineMaxColumn(son), son, model.getLineMaxColumn(son)),
            text: model.getEOL(),
          }]);
        }
      }

      if (c.eol !== "auto") {
        model.setEOL(c.eol === "crlf"
          ? monaco.editor.EndOfLineSequence.CRLF
          : monaco.editor.EndOfLineSequence.LF);
      }
    }
  }

};

window.app.openFolder = function () {
  console.log("[Cooper] Open folder");
};

window.app.refreshExplorer = function () {
  console.log("[Cooper] Refresh");
};

window.app.closeFolder = function () {
  console.log("[Cooper] Close folder");
};

window.app.runNpm = function (cmd) {
  console.log("[Cooper] npm " + cmd);
};

window.app.runCode = function () {
  console.log("[Cooper] Run");
};

const FORMATTABLE = ["javascript", "typescript", "json", "css", "scss", "less",
                     "html", "handlebars", "razor"];

window.app.canFormat = function () {
  const model = window.editor?.getModel?.();
  const lang = model?.getLanguageId?.();
  if (window.app.lsp?.canFormat(model)) return true;
  return !!lang && FORMATTABLE.includes(lang);
};

window.app.undo = function () {
  if (window.app.shouldRevertImport?.()) {
    window.app.revertImport?.();
    return;
  }
  window.editor?.focus();
  window.editor?.trigger("cooper", "undo", null);
};

window.app.redo = function () {
  if (window.app.shouldRedoImport?.()) {
    window.app.redoImport?.();
    return;
  }
  window.editor?.focus();
  window.editor?.trigger("cooper", "redo", null);
};

window.ui.spin = function (el) {
  const icon = el?.querySelector?.("svg");
  if (!icon) return;
  icon.classList.remove("spin-once");
  void icon.getBoundingClientRect();
  icon.classList.add("spin-once");
  icon.addEventListener("animationend", () => icon.classList.remove("spin-once"), { once: true });
};

window.app.syncUndoButtons = function () {
  const model = window.editor?.getModel?.();
  const revert = !!window.app.shouldRevertImport?.();
  const set = (id, can) => {
    const b = document.getElementById(id);
    if (b) b.disabled = !can;
  };
  const again = !!window.app.shouldRedoImport?.();
  set("btn-undo", revert || !!model?.canUndo?.());
  set("btn-redo", again || !!model?.canRedo?.());

  const tip = (id, text) => {
    const b = document.getElementById(id);
    if (b && b.dataset.tip !== text) {
      b.dataset.tip = text;
      b.removeAttribute("title");
    }
  };
  tip("btn-undo", revert ? (window.app.revertImportLabel?.() || "Undo import") : "Undo (Ctrl+Z)");
  tip("btn-redo", again ? (window.app.redoImportLabel?.() || "Redo import") : "Redo (Ctrl+Y)");
};

window.app.formatCode = function () {
  if (!window.editor?.getAction) return;
  if (!window.app.canFormat()) {
    const lang = window.editor.getModel()?.getLanguageId() || "this file";
    window.ui.toast?.(`No formatter for ${lang}`, "warn");
    return;
  }
  window.editor.getAction("editor.action.formatDocument")?.run();
};

const CONFIG_KEY = "cooper.settings.v1";

const DEFAULTS = {
  theme: "cyan",
  editorTheme: "sheolware-purple",
  fileIconTheme: "",
  uiScale: "compact",
  fontFamily: "'Fira Code', Consolas, monospace",
  fontSize: 12,
  lineSpacing: 1.6,
  editorPadding: "normal",
  cursorStyle: "line",
  cursorAnim: "expand",
  smoothCaret: true,
  fontLigatures: true,

  tabSize: 4,
  insertSpaces: true,
  detectIndentation: true,

  renderWhitespace: "selection",
  lineHighlight: "line",
  ruler: 0,
  indentGuides: true,
  foldingControls: "mouseover",
  glyphMargin: false,
  overviewRuler: true,
  occurrenceHighlight: true,
  matchBrackets: true,
  sounds: true,
  aiProvider: "claude",
  aiModel: "claude-opus-5-5",
  aiEffort: "high",
  aiMode: "ask",
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "",
  aiModels: {},
  aiInlineSuggest: false,
  aiSuggestMode: "edits",
  aiWebSearch: false,
  aiDailyLimit: 0,
  aiCommands: [],
  aiThinking: "balanced",
  aiVoiceLang: "auto",
  aiVoiceEngine: "auto",
  aiReadAloud: "button",
  aiNotify: true,
  aiFollowEdits: true,
  aiReviewChanges: true,
  aiTaskWorktree: true,
  codeSearchEngine: "auto",
  codeSearchAutoDownload: true,
  aiBrowserVisible: false,
  aiVerify: true,
  aiAgent: "",
  editorInlineErrors: "errors",
  acpShareMcp: "safe",
  aiReviewer: "auto",
  aiLocalMode: false,
  aiLocalPrev: null,
  aiLocalChat: "",
  aiLocalTabModel: "",
  aiLocalTab: "",
  aiOfflineFallback: true,
  aiAutoModel: false,
  aiDocs: [],
  aiPrAutoReview: false,
  aiTurnBudget: 0,
  aiBrowserPath: "",
  codeSearchModel: "",
  followOutside: false,
  termNotify: true,
  termProgramNotify: true,
  termCopyOnSelect: false,
  termClipboardWrite: true,
  termImages: true,
  formatPrefer: "addon",
  lintRuff: true,
  lintShellcheck: true,
  lintTypos: true,
  lintEslint: true,
  pythonTypeCheck: "standard",
  termScrollback: 5000,
  termRestore: true,
  aiWelcomeDone: false,
  aiTtsEngine: "auto",
  aiTtsRate: 1,
  aiTtsVoice: "",
  aiWhisperModel: "small",
  aiVoiceSend: false,
  aiProtected: ".env, .env.*, *.pem, *.key, *.p12, *.pfx, *.keystore, id_rsa*, id_ed25519*, id_ecdsa*, id_dsa*, .npmrc, .pypirc, .netrc, credentials.json, *.kdbx",
  soundVolume: "normal",
  minimap: true,
  breadcrumbs: true,
  gitBlame: true,
  semanticHighlighting: true,
  linkedEditing: true,
  emmet: true,
  zenFullScreen: true,
  minimapZoom: true,
  minimapChars: false,
  lineNumbers: true,
  wordWrap: true,
  stickyScroll: true,
  previewTabs: false,
  smoothScrolling: true,
  scrollBeyondLastLine: true,
  bracketPairColorization: true,
  colorDecorators: true,
  quickSuggestions: true,

  formatOnSave: false,
  organizeImportsOnSave: false,
  fixAllOnSave: false,
  diffInline: false,
  formatOnPaste: true,
  formatOnType: false,
  autoClosingBrackets: true,

  autoSave: false,
  autoSaveDelay: 1000,
  eol: "auto",
  trimTrailingWhitespace: true,
  insertFinalNewline: true,

  watchDownloads: true,
  showHiddenFiles: false,
  excludeHeavyFolders: true,
  treeSort: "default",
  compactFolders: true,
  nestFiles: true,
  treeFilter: false,
  restoreLastFolder: true,
  trustAsk: true,

  shell: "auto",
  terminalFont: "'JetBrains Mono', Consolas, monospace",
  terminalFontSize: 12,
};
window.app.configDefaults = DEFAULTS;

window.app.HEAVY_FOLDERS = ["node_modules", ".git", "dist", "build", "target", ".next", "__pycache__"];

window.app.config = { ...DEFAULTS };

function readConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULTS };

    const stored = JSON.parse(raw);
    const clean = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) {
      if (k in stored) clean[k] = stored[k];
    }
    if (!/Windows/i.test(navigator.userAgent)) {
      for (const k of ["fontFamily", "terminalFont"]) {
        if (/^\s*['"]?Consolas/i.test(String(clean[k] || ""))) clean[k] = DEFAULTS[k];
      }
    }
    return clean;
  } catch (_) {
    return { ...DEFAULTS };
  }
}

function writeConfig() {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(window.app.config));
    return true;
  } catch (_) {
    return false;
  }
}

const NUMERIC_LIMITS = {
  fontSize: [8, 40], lineSpacing: [0, 3], tabSize: [2, 8],
  ruler: [0, 400], autoSaveDelay: [100, 60000], terminalFontSize: [8, 32],
};

function coerce(key, value) {
  const lim = NUMERIC_LIMITS[key];
  if (!lim) return value;
  const n = Number(value);
  if (value === "" || !Number.isFinite(n)) return window.app.config[key] ?? DEFAULTS[key];
  return Math.min(lim[1], Math.max(lim[0], n));
}

const THEME_ALIAS = { silver: "violet", gunmetal: "cyan", "centaurs-dark": "amber", "cooper-dark": "green", teal: "cyan" };
const THEME_LABELS = {
  cyan: "Cyan", violet: "Violet", blue: "Blue", red: "Red",
  green: "Green", gold: "Gold", amber: "Amber", pink: "Pink",
};

window.app.themeName = (value) => THEME_ALIAS[value] || value || "cyan";
window.app.themeLabels = () => ({ ...THEME_LABELS });
window.app.editorThemeLabels = () => Object.fromEntries(Object.entries(EDITOR_THEMES).map(([id, t]) => [id, t.label || id]));

window.app.applyTheme = function (value) {
  const name = window.app.themeName(value);
  document.documentElement.setAttribute("data-theme", name);

  const field = document.getElementById("settings-status-theme");
  if (field) field.textContent = THEME_LABELS[name] || "Cyan";
};

const EDITOR_THEMES = {
  "sheolware-purple": {
    label: "Sheolware",

    chrome: { titleBar: '#100d19', titleBarForeground: '#e0ddf3', tabBar: '#100d19', tabActive: '#15121e', tabActiveForeground: '#d8d4e8', tabInactive: '#908caa', border: '#2f2945' },
    def: {
        base: 'vs-dark',
        inherit: false,
        rules: [
            { token: '',                       foreground: 'e0ddf3' },
            { token: 'comment',                foreground: '6e6a88', fontStyle: 'italic' },
            { token: 'keyword',                foreground: 'ff4499' },
            { token: 'storage',                foreground: 'ff4499' },
            { token: 'storage.type',           foreground: 'ff4499' },
            { token: 'constant.language',      foreground: 'ebbcba' },
            { token: 'tag',                    foreground: 'ff4499' },
            { token: 'metatag',                foreground: 'ff4499' },
            { token: 'delimiter',              foreground: '908caa' },
            { token: 'delimiter.html',         foreground: '827e92' },
            { token: 'delimiter.bracket',      foreground: '908caa' },
            { token: 'attribute.name',         foreground: 'c4a7e7', fontStyle: 'italic' },
            { token: 'attribute.value',        foreground: 'f5c17a' },
            { token: 'identifier',             foreground: 'e0ddf3' },
            { token: 'variable',               foreground: 'e0ddf3' },
            { token: 'variable.parameter',     foreground: 'c4a7e7' },
            { token: 'variable.language',      foreground: 'ff4499' },
            { token: 'variable.predefined',    foreground: 'eb6f92', fontStyle: 'italic' },
            { token: 'function',               foreground: 'ebbcba' },
            { token: 'method',                 foreground: 'ebbcba' },
            { token: 'type',                   foreground: 'ff4499' },
            { token: 'type.identifier',        foreground: 'ff4499' },
            { token: 'class',                  foreground: 'ff4499' },
            { token: 'interface',              foreground: 'ff4499' },
            { token: 'enum',                   foreground: 'ff4499' },
            { token: 'typeParameter',          foreground: 'ff4499' },
            { token: 'enumMember',             foreground: 'ebbcba' },
            { token: 'namespace',              foreground: 'ff4499' },
            { token: 'decorator',              foreground: 'c4a7e7', fontStyle: 'italic' },
            { token: 'macro',                  foreground: 'eb6f92' },
            { token: 'parameter',              foreground: 'c4a7e7' },
            { token: 'property',               foreground: 'e0ddf3' },
            { token: 'string',                 foreground: 'f5c17a' },
            { token: 'string.quoted',          foreground: 'f5c17a' },
            { token: 'string.template',        foreground: 'f5c17a' },
            { token: 'string.escape',          foreground: 'ff4499' },
            { token: 'number',                 foreground: 'ebbcba' },
            { token: 'constant',               foreground: 'ebbcba' },
            { token: 'constant.numeric',       foreground: 'ebbcba' },
            { token: 'operator',               foreground: '908caa' },
            { token: 'regexp',                 foreground: 'f5c17a' },
            { token: 'key',                    foreground: 'ff4499' },
            { token: 'string.key.json',        foreground: 'ff4499' },
            { token: 'invalid',                foreground: 'eb6f92' },
            { token: 'number.hex',             foreground: '62b89c' },
            { token: 'attribute.value.number',  foreground: 'b3cfa6' },
            { token: 'attribute.value.unit',   foreground: 'b3cfa6' },
            { token: 'number.css',             foreground: 'b3cfa6' },
            { token: 'string.value.json',      foreground: 'd4977c' },
            { token: 'keyword.json',           foreground: 'd4977c' },
            { token: 'attribute.value.hex',    foreground: 'd6d3e0' },
        ],
        colors: {
            'editor.lineHighlightBorder':                 '#00000000',
            'scrollbar.shadow':                           '#00000000',
            'editor.background':                          '#15121e',
            'editorCursor.background':                    '#15121e',
            'editor.foreground':                          '#e0ddf3',
            'editorWidget.foreground':                    '#e0ddf3',
            'editorSuggestWidget.foreground':             '#e0ddf3',
            'editorHoverWidget.foreground':               '#e0ddf3',
            'input.foreground':                           '#e0ddf3',
            'editor.lineHighlightBackground':             '#1f1b2e',
            'editor.findRangeHighlightBackground':        '#1f1b2e',
            'editor.selectionBackground':                 '#3a2f52',
            'editor.wordHighlightStrongBackground':       '#3a2f52',
            'editor.inactiveSelectionBackground':         '#3a2f5299',
            'editor.selectionHighlightBackground':        '#3a2f5299',
            'editor.wordHighlightBackground':             '#3a2f5299',
            'editorCursor.foreground':                    '#ff4499',
            'editorSuggestWidget.highlightForeground':    '#ff4499',
            'list.highlightForeground':                   '#ff4499',
            'editorOverviewRuler.findMatchForeground':    '#ff4499',
            'minimap.findMatchHighlight':                 '#ff4499',
            'inputOption.activeBorder':                   '#ff4499',
            'editor.findMatchBackground':                 '#ff449955',
            'editor.findMatchHighlightBackground':        '#ff449926',
            'focusBorder':                                '#ff449999',
            'editorLineNumber.foreground':                '#6e6a88',
            'editorLineNumber.activeForeground':          '#ff4499',
            'editorGutter.background':                    '#15121e',
            'editorIndentGuide.background':               '#2a2440',
            'editorIndentGuide.background1':              '#2a2440',
            'editorIndentGuide.activeBackground':         '#3a2f52',
            'editorIndentGuide.activeBackground1':        '#3a2f52',
            'editorWhitespace.foreground':                '#2a2440',
            'editorRuler.foreground':                     '#2f2945',
            'editorWidget.background':                    '#1a1626',
            'input.background':                           '#1a1626',
            'editorWidget.border':                        '#2f2945',
            'editorSuggestWidget.border':                 '#2f2945',
            'editorHoverWidget.border':                   '#2f2945',
            'input.border':                               '#2f2945',
            'editorSuggestWidget.background':             '#1a1626',
            'editorSuggestWidget.selectedBackground':     '#2a2440',
            'list.hoverBackground':                       '#2a2440',
            'editorHoverWidget.background':               '#1a1626',
            'editorBracketMatch.background':              '#2a2440',
            'editorBracketMatch.border':                  '#ff4499',
            'editorOverviewRuler.border':                 '#2f2945',
            'scrollbarSlider.background':                 '#3a2f5280',
            'scrollbarSlider.hoverBackground':            '#3a2f52',
            'scrollbarSlider.activeBackground':           '#ff449980',
            'minimap.background':                         '#15121e',
            'menu.background':                            '#15121e',
            'dropdown.background':                        '#15121e',
            'menu.foreground':                            '#e0ddf3',
            'dropdown.foreground':                        '#e0ddf3',
            'menu.selectionBackground':                   '#ff4499',
            'list.activeSelectionBackground':             '#ff4499',
            'menu.selectionForeground':                   '#000000',
            'list.activeSelectionForeground':             '#000000',
            'editorBracketHighlight.foreground1':         '#eb6f92',
            'editorBracketHighlight.foreground2':         '#ff4499',
            'editorBracketHighlight.foreground3':         '#f5c17a',
            'editorBracketHighlight.foreground4':         '#ff4499',
            'editorBracketHighlight.foreground5':         '#ebbcba',
            'editorBracketHighlight.foreground6':         '#c4a7e7',
            'editorBracketHighlight.unexpectedBracket.foreground':'#eb6f92',
            'editorBracketPairGuide.background1':         '#eb6f9233',
            'editorBracketPairGuide.background2':         '#ff449933',
            'editorBracketPairGuide.background3':         '#f5c17a33',
            'editorBracketPairGuide.background4':         '#ff449933',
            'editorBracketPairGuide.background5':         '#ebbcba33',
            'editorBracketPairGuide.background6':         '#c4a7e733',
            'editorBracketPairGuide.activeBackground1':   '#eb6f9288',
            'editorBracketPairGuide.activeBackground2':   '#ff449988',
            'editorBracketPairGuide.activeBackground3':   '#f5c17a88',
            'editorBracketPairGuide.activeBackground4':   '#ff449988',
            'editorBracketPairGuide.activeBackground5':   '#ebbcba88',
            'editorBracketPairGuide.activeBackground6':   '#c4a7e788',
        }
    },
  },
  "sheolware-balance": {
    label: "Sheolware Sun",

    chrome: { titleBar: '#22252f', titleBarForeground: '#e0ddf3', tabBar: '#22252f', tabActive: '#2b2e3d', tabActiveForeground: '#ffffff', tabInactive: '#908caa', border: '#3a3d4d' },
    def: {
        base: 'vs-dark',
        inherit: false,
        rules: [
            { token: '',                       foreground: 'e0ddf3' },
            { token: 'comment',                foreground: '7a7596', fontStyle: 'italic' },
            { token: 'keyword',                foreground: 'ff4fa4' },
            { token: 'storage',                foreground: 'ff4fa4' },
            { token: 'storage.type',           foreground: 'ff4fa4' },
            { token: 'constant.language',      foreground: 'ebbcba' },
            { token: 'tag',                    foreground: 'ff4fa4' },
            { token: 'metatag',                foreground: 'ff4fa4' },
            { token: 'delimiter',              foreground: '908caa' },
            { token: 'delimiter.html',         foreground: '827e92' },
            { token: 'delimiter.bracket',      foreground: '908caa' },
            { token: 'attribute.name',         foreground: 'c4a7e7', fontStyle: 'italic' },
            { token: 'attribute.value',        foreground: 'f5c17a' },
            { token: 'identifier',             foreground: 'e0ddf3' },
            { token: 'variable',               foreground: 'e0ddf3' },
            { token: 'variable.parameter',     foreground: 'c4a7e7' },
            { token: 'variable.language',      foreground: 'ff4fa4' },
            { token: 'variable.predefined',    foreground: 'eb6f92', fontStyle: 'italic' },
            { token: 'function',               foreground: 'ebbcba' },
            { token: 'method',                 foreground: 'ebbcba' },
            { token: 'type',                   foreground: 'ff4fa4' },
            { token: 'type.identifier',        foreground: 'ff4fa4' },
            { token: 'class',                  foreground: 'ff4fa4' },
            { token: 'interface',              foreground: 'ff4fa4' },
            { token: 'enum',                   foreground: 'ff4fa4' },
            { token: 'typeParameter',          foreground: 'ff4fa4' },
            { token: 'enumMember',             foreground: 'ebbcba' },
            { token: 'namespace',              foreground: 'ff4fa4' },
            { token: 'decorator',              foreground: 'c4a7e7', fontStyle: 'italic' },
            { token: 'macro',                  foreground: 'eb6f92' },
            { token: 'parameter',              foreground: 'c4a7e7' },
            { token: 'property',               foreground: 'e0ddf3' },
            { token: 'string',                 foreground: 'f5c17a' },
            { token: 'string.quoted',          foreground: 'f5c17a' },
            { token: 'string.template',        foreground: 'f5c17a' },
            { token: 'string.escape',          foreground: 'ff4fa4' },
            { token: 'number',                 foreground: 'ebbcba' },
            { token: 'constant',               foreground: 'ebbcba' },
            { token: 'constant.numeric',       foreground: 'ebbcba' },
            { token: 'operator',               foreground: '908caa' },
            { token: 'regexp',                 foreground: 'f5c17a' },
            { token: 'key',                    foreground: 'ff4fa4' },
            { token: 'string.key.json',        foreground: 'ff4fa4' },
            { token: 'invalid',                foreground: 'eb6f92' },
            { token: 'number.hex',             foreground: '62b89c' },
            { token: 'attribute.value.number',  foreground: 'b3cfa6' },
            { token: 'attribute.value.unit',   foreground: 'b3cfa6' },
            { token: 'number.css',             foreground: 'b3cfa6' },
            { token: 'string.value.json',      foreground: 'd4977c' },
            { token: 'keyword.json',           foreground: 'd4977c' },
            { token: 'attribute.value.hex',    foreground: 'd6d3e0' },
        ],
        colors: {
            'editor.lineHighlightBorder':                 '#00000000',
            'scrollbar.shadow':                           '#00000000',
            'editor.background':                          '#2b2e3d',
            'editorCursor.background':                    '#2b2e3d',
            'editor.foreground':                          '#e0ddf3',
            'editorWidget.foreground':                    '#e0ddf3',
            'editorSuggestWidget.foreground':             '#e0ddf3',
            'editorHoverWidget.foreground':               '#e0ddf3',
            'input.foreground':                           '#e0ddf3',
            'editor.lineHighlightBackground':             '#343748',
            'editor.findRangeHighlightBackground':        '#343748',
            'editor.selectionBackground':                 '#42465a',
            'editor.wordHighlightStrongBackground':       '#42465a',
            'editor.inactiveSelectionBackground':         '#42465a99',
            'editor.selectionHighlightBackground':        '#42465a99',
            'editor.wordHighlightBackground':             '#42465a99',
            'editorCursor.foreground':                    '#ff4fa4',
            'editorSuggestWidget.highlightForeground':    '#ff4fa4',
            'list.highlightForeground':                   '#ff4fa4',
            'editorOverviewRuler.findMatchForeground':    '#ff4fa4',
            'minimap.findMatchHighlight':                 '#ff4fa4',
            'inputOption.activeBorder':                   '#ff4fa4',
            'editor.findMatchBackground':                 '#ff4fa455',
            'editor.findMatchHighlightBackground':        '#ff4fa426',
            'focusBorder':                                '#ff4fa499',
            'editorLineNumber.foreground':                '#7a7596',
            'editorLineNumber.activeForeground':          '#ff4fa4',
            'editorGutter.background':                    '#2b2e3d',
            'editorIndentGuide.background':               '#35384a',
            'editorIndentGuide.background1':              '#35384a',
            'editorIndentGuide.activeBackground':         '#42465a',
            'editorIndentGuide.activeBackground1':        '#42465a',
            'editorWhitespace.foreground':                '#35384a',
            'editorRuler.foreground':                     '#3a3d4d',
            'editorWidget.background':                    '#252837',
            'input.background':                           '#252837',
            'editorWidget.border':                        '#3a3d4d',
            'editorSuggestWidget.border':                 '#3a3d4d',
            'editorHoverWidget.border':                   '#3a3d4d',
            'input.border':                               '#3a3d4d',
            'editorSuggestWidget.background':             '#252837',
            'editorSuggestWidget.selectedBackground':     '#343748',
            'list.hoverBackground':                       '#343748',
            'editorHoverWidget.background':               '#252837',
            'editorBracketMatch.background':              '#42465a',
            'editorBracketMatch.border':                  '#ff4fa4',
            'editorOverviewRuler.border':                 '#3a3d4d',
            'scrollbarSlider.background':                 '#42465a80',
            'scrollbarSlider.hoverBackground':            '#42465a',
            'scrollbarSlider.activeBackground':           '#ff4fa480',
            'minimap.background':                         '#2b2e3d',
            'menu.background':                            '#2b2e3d',
            'dropdown.background':                        '#2b2e3d',
            'menu.foreground':                            '#e0ddf3',
            'dropdown.foreground':                        '#e0ddf3',
            'menu.selectionBackground':                   '#ff4fa4',
            'list.activeSelectionBackground':             '#ff4fa4',
            'menu.selectionForeground':                   '#000000',
            'list.activeSelectionForeground':             '#000000',
            'editorBracketHighlight.foreground1':         '#eb6f92',
            'editorBracketHighlight.foreground2':         '#ff4fa4',
            'editorBracketHighlight.foreground3':         '#f5c17a',
            'editorBracketHighlight.foreground4':         '#ff4fa4',
            'editorBracketHighlight.foreground5':         '#ebbcba',
            'editorBracketHighlight.foreground6':         '#c4a7e7',
            'editorBracketHighlight.unexpectedBracket.foreground':'#eb6f92',
            'editorBracketPairGuide.background1':         '#eb6f9233',
            'editorBracketPairGuide.background2':         '#ff4fa433',
            'editorBracketPairGuide.background3':         '#f5c17a33',
            'editorBracketPairGuide.background4':         '#ff4fa433',
            'editorBracketPairGuide.background5':         '#ebbcba33',
            'editorBracketPairGuide.background6':         '#c4a7e733',
            'editorBracketPairGuide.activeBackground1':   '#eb6f9288',
            'editorBracketPairGuide.activeBackground2':   '#ff4fa488',
            'editorBracketPairGuide.activeBackground3':   '#f5c17a88',
            'editorBracketPairGuide.activeBackground4':   '#ff4fa488',
            'editorBracketPairGuide.activeBackground5':   '#ebbcba88',
            'editorBracketPairGuide.activeBackground6':   '#c4a7e788',
        }
    },
  },
};

const EDITOR_THEME_FALLBACK = "sheolware-purple";

const TM_MAP = [
  ["comment", ["comment"]],
  ["string", ["string"]],
  ["string.escape", ["constant.character.escape"]],
  ["regexp", ["string.regexp"]],
  ["number", ["constant.numeric"]],
  ["constant", ["constant.language", "constant"]],
  ["keyword", ["keyword.control", "keyword", "storage.type"]],
  ["operator", ["keyword.operator"]],
  ["delimiter", ["punctuation.separator", "punctuation"]],
  ["type", ["entity.name.type", "support.type", "storage.type"]],
  ["type.identifier", ["entity.name.type", "entity.name.class", "support.class"]],
  ["variable", ["variable.other", "variable"]],
  ["variable.predefined", ["variable.language"]],
  ["predefined", ["support.function", "entity.name.function"]],
  ["function", ["entity.name.function"]],
  ["annotation", ["meta.decorator", "entity.name.function.decorator", "punctuation.decorator", "storage.type.annotation"]],
  ["tag", ["entity.name.tag"]],
  ["metatag", ["punctuation.definition.tag", "meta.tag"]],
  ["attribute.name", ["entity.other.attribute-name"]],
  ["attribute.value", ["string"]],
  ["namespace", ["entity.name.namespace", "entity.name.module"]],
  ["string.key", ["support.type.property-name"]],
  ["key", ["support.type.property-name"]],
  ["invalid", ["invalid.illegal", "invalid"]],
  ["variable.parameter", ["variable.parameter"]],
  ["variable.property", ["variable.other.property", "variable.other.object.property"]],
];

const SEM_FROM = {
  namespace: ["namespace", "type"], type: ["type.identifier", "type"], class: ["type.identifier", "type"], enum: ["type.identifier", "type"],
  interface: ["type.identifier", "type"], struct: ["type.identifier", "type"], typeParameter: ["type.identifier", "type"],
  function: ["function", "predefined"], method: ["function", "predefined"], macro: ["function", "predefined"], decorator: ["annotation"],
  enumMember: ["constant"], parameter: ["variable.parameter"], property: ["variable.property"],
};

function withSemantic(def) {
  if (!def || !Array.isArray(def.rules) || def.rules.some((r) => /^sem[a-zA-Z]/.test(r.token || ""))) return def;
  const by = new Map(def.rules.map((r) => [r.token, r]));
  const fg = String(by.get("")?.foreground || "").toLowerCase();
  const extra = [];
  for (const [type, sources] of Object.entries(SEM_FROM)) {
    const src = sources.map((t) => by.get(t)).find((r) => r?.foreground && String(r.foreground).toLowerCase() !== fg);
    if (src) extra.push({ token: "sem" + type, foreground: src.foreground, ...(src.fontStyle ? { fontStyle: src.fontStyle } : {}) });
  }
  const dark = def.base !== "vs" && def.base !== "hc-light";
  if (!by.has("inserted")) extra.push({ token: "inserted", foreground: dark ? "3fb950" : "116329" });
  if (!by.has("deleted")) extra.push({ token: "deleted", foreground: dark ? "f85149" : "cf222e" });
  const colors = { ...(def.colors || {}) };
  const bg = colors["editor.background"];
  if (bg) {
    const panel = colors["editorWidget.background"] || colors["editorSuggestWidget.background"] || bg;
    const line = colors["editor.lineHighlightBackground"] || panel;
    const peek = { "peekViewEditor.background": bg, "peekViewEditorGutter.background": bg, "peekViewResult.background": panel, "peekViewTitle.background": panel, "peekViewResult.selectionBackground": line, "peekViewEditorStickyScroll.background": bg };
    for (const [k, v] of Object.entries(peek)) if (!colors[k]) colors[k] = v;
  }
  return { ...def, rules: extra.length ? [...def.rules, ...extra] : def.rules, colors };
}

window.app.semanticTypes = () => {
  const t = EDITOR_THEMES[(window.app.config || {}).editorTheme];
  return new Set((t?.def?.rules || []).map((r) => r.token || "").filter((x) => /^sem[a-zA-Z]/.test(x)).map((x) => x.slice(3)));
};

function hexOf(value) {
  const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(value || "").trim());
  if (!m) return null;
  const h = m[1].length <= 4 ? m[1].slice(0, 3).split("").map((c) => c + c).join("") : m[1].slice(0, 6);
  return h.toLowerCase();
}

function vscodeTheme(t) {
  const entries = [];
  for (const tc of Array.isArray(t.tokenColors) ? t.tokenColors : []) {
    if (!tc?.settings) continue;
    const list = Array.isArray(tc.scope) ? tc.scope : String(tc.scope ?? "").split(",");
    entries.push({ selectors: list.map((x) => String(x).trim()), settings: tc.settings });
  }
  const lookup = (scope) => {
    let best = null, score = -1;
    for (const e of entries) {
      for (const raw of e.selectors) {
        if (!raw) continue;
        const parts = raw.split(/\s+/);
        const last = parts[parts.length - 1];
        if (scope !== last && !scope.startsWith(last + ".")) continue;
        const sc = last.length * 2 + (parts.length === 1 ? 1 : 0);
        if (sc >= score && e.settings.foreground) { best = e.settings; score = sc; }
      }
    }
    return best;
  };
  const colors = {};
  for (const [k, v] of Object.entries(t.colors || {})) if (typeof v === "string" && /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.trim())) colors[k] = v.trim();
  const plain = entries.find((e) => e.selectors.every((x) => !x) && e.settings.foreground);
  const fg = hexOf(colors["editor.foreground"]) || hexOf(plain?.settings.foreground);
  const rules = fg ? [{ token: "", foreground: fg }] : [];
  for (const [token, scopes] of TM_MAP) {
    for (const scope of scopes) {
      const hit = lookup(scope);
      const color = hexOf(hit?.foreground);
      if (!color) continue;
      const rule = { token, foreground: color };
      const style = String(hit.fontStyle || "").split(/\s+/).filter((x) => ["italic", "bold", "underline"].includes(x)).join(" ");
      if (style) rule.fontStyle = style;
      rules.push(rule);
      break;
    }
  }
  const bg = colors["editor.background"];
  const light = /light/i.test(t.type || "") || (!t.type && bg && lumaOf(bg) > 0.5);
  return { base: /hc|high/i.test(t.type || "") ? "hc-black" : light ? "vs" : "vs-dark", inherit: true, rules, colors };
}

window.app.vscodeTheme = vscodeTheme;

for (const [id, t] of Object.entries(window.COOPER_THEMES || {})) {
  EDITOR_THEMES[id] = { label: t.label, def: vscodeTheme(t) };
}

const VSCODE_RULES = (c) => [
  { token: "comment", foreground: c.comment },
  { token: "keyword", foreground: c.keyword },
  { token: "storage", foreground: c.keyword },
  { token: "string", foreground: c.string },
  { token: "number", foreground: c.number },
  { token: "function", foreground: c.func },
  { token: "method", foreground: c.func },
  { token: "type", foreground: c.type },
  { token: "class", foreground: c.type },
  { token: "variable", foreground: c.variable },
  { token: "parameter", foreground: c.variable },
  { token: "property", foreground: c.variable },
];
EDITOR_THEMES["vscode-dark"] = {
  label: "VS Code Dark",
  def: { base: "vs-dark", inherit: true, rules: VSCODE_RULES({ comment: "6a9955", keyword: "569cd6", string: "ce9178", number: "b5cea8", func: "dcdcaa", type: "4ec9b0", variable: "9cdcfe" }), colors: { "editor.background": "#1e1e1e", "editor.foreground": "#d4d4d4" } },
};
EDITOR_THEMES["vscode-light"] = {
  label: "VS Code Light",
  def: { base: "vs", inherit: true, rules: VSCODE_RULES({ comment: "008000", keyword: "0000ff", string: "a31515", number: "098658", func: "795e26", type: "267f99", variable: "001080" }), colors: { "editor.background": "#ffffff", "editor.foreground": "#000000" } },
};

const REMOVED_THEMES = { "centaurs-purple": "sheolware-purple", "centaurs-balance": "sheolware-balance", "centaurs-soft": "sheolware-balance", "rose-pine": "sheolware-purple", "rose-pine-dawn": "vscode-light", "tokyo-night-light": "vscode-light", "gruvbox-dark": "vscode-dark" };

function lumaOf(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex || ""));
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function registerEditorThemes() {
  if (!window.monaco) return;
  for (const [id, t] of Object.entries(EDITOR_THEMES)) {
    t.def = withSemantic(t.def);
    try { monaco.editor.defineTheme(id, t.def); }
    catch (err) { console.warn("[Cooper] theme definition failed:", id, err); }
  }
}

window.app.addEditorTheme = function (id, label, def, extension) {
  if (!window.monaco) return false;
  def = withSemantic(def);
  try { monaco.editor.defineTheme(id, def); }
  catch (err) { console.warn("[Cooper] extension theme failed:", id, err); return false; }
  EDITOR_THEMES[id] = { label, def, extension };
  const select = document.getElementById("cfg-editortheme");
  if (select && ![...select.options].some((o) => o.value === id)) {
    const group = select;
    const o = document.createElement("option");
    o.value = id;
    o.textContent = label;
    group.append(o);
  }
  if (window.app.config?.editorTheme === id) {
    window.app.applyEditorTheme(id);
    if (select) select.value = id;
  }
  return true;
};

window.app.editorThemeSwatch = function (id) {
  const def = EDITOR_THEMES[id]?.def;
  if (!def) return null;
  const by = new Map((def.rules || []).map((r) => [r.token, r.foreground]));
  const hex = (v) => (v ? "#" + String(v).replace(/^#/, "").slice(0, 6) : "");
  const light = def.base === "vs";
  const bg = def.colors?.["editor.background"] || (light ? "#ffffff" : "#1e1e1e");
  const fg = hex(by.get("")) || def.colors?.["editor.foreground"] || (light ? "#333333" : "#d4d4d4");
  const pick = (...names) => hex(names.map((n) => by.get(n)).find(Boolean));
  return { bg, fg, keyword: pick("keyword", "storage") || fg, string: pick("string") || fg, func: pick("function", "predefined", "type") || fg, light };
};

window.app.removeEditorThemes = function (extension) {
  for (const [id, t] of Object.entries(EDITOR_THEMES)) {
    if (t.extension !== extension) continue;
    delete EDITOR_THEMES[id];
    document.querySelector('#cfg-editortheme option[value="' + CSS.escape(id) + '"]')?.remove();
    const group = document.querySelector('#cfg-editortheme optgroup[label="Extensions"]');
    if (group && !group.children.length) group.remove();
    if (window.app.config?.editorTheme === id) window.app.applyEditorTheme(EDITOR_THEME_FALLBACK);
  }
};

window.app.applyEditorTheme = function (value) {
  if (REMOVED_THEMES[value]) {
    const old = value;
    value = REMOVED_THEMES[old];
    if (window.app.config?.editorTheme === old) window.app.updateConfig?.("editorTheme", value);
  }
  if (value === "centaurs-paper" && EDITOR_THEMES["github-light"]) {
    value = "github-light";
    if (window.app.config?.editorTheme === "centaurs-paper") window.app.updateConfig?.("editorTheme", value);
  }
  const id = EDITOR_THEMES[value] ? value : EDITOR_THEME_FALLBACK;
  const theme = EDITOR_THEMES[id];

  const bg = theme.def.colors?.["editor.background"]
    || (theme.def.base === "vs" ? "#fffffe" : "#1e1e1e");
  const isLight = theme.def.base === "vs" ? lumaOf(bg) > 0.35 : lumaOf(bg) > 0.5;

  document.documentElement.style.setProperty("--editor-bg", bg);
  document.documentElement.setAttribute("data-editor-theme", isLight ? "light" : "dark");
  document.documentElement.setAttribute("data-theme-id", id);
  try { localStorage.setItem("cooper.editor.look", JSON.stringify({ bg, light: isLight })); } catch (_) {}

  const field = document.getElementById("settings-status-editortheme");
  if (field) field.textContent = theme.label;

  if (window.monaco) monaco.editor.setTheme(id);
};

window.app.hideSplash = function () {
  if (document.documentElement.classList.contains("ready")) return;
  performance.mark("cooper:splash-hidden");
  document.documentElement.classList.add("ready");
  setTimeout(() => document.getElementById("splash")?.remove(), 300);
};

setTimeout(() => window.app.hideSplash(), 5000);

const SHORTCUTS = [
  ["Terminal", [
    ["Enter", "Run · sends to the process while running"],
    ["Ctrl + C", "Stop the running command"],
    ["Ctrl + D", "End of input for the running program"],
    ["Ctrl + Z", "Suspend the running program (fg brings it back)"],
    ["Ctrl + L", "Clear screen"],
    ["Tab", "Complete path"],
    ["↑ ↓", "Command history"],
    ["Ctrl + Shift + C / V", "Copy / paste in full-screen programs"],
  ]],
];

window.app.fixedShortcuts = () => SHORTCUTS;

window.ui.showShortcuts = function () {
  document.querySelector(".shortcut-modal")?.remove();

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay center shortcut-modal";

  const box = document.createElement("div");
  box.className = "modal-box";

  const head = document.createElement("div");
  head.className = "modal-header";
  head.innerHTML = "<span>Keyboard shortcuts</span>";
  box.appendChild(head);

  const body = document.createElement("div");
  body.className = "modal-body shortcut-body";

  for (const [group, items] of SHORTCUTS) {
    const title = document.createElement("div");
    title.className = "shortcut-group";
    title.textContent = group;
    body.appendChild(title);

    for (const [combo, label] of items) {
      const row = document.createElement("div");
      row.className = "shortcut-row";

      const keys = document.createElement("span");
      keys.className = "shortcut-keys";
      keys.textContent = combo;

      const text = document.createElement("span");
      text.className = "shortcut-label";
      text.textContent = label;

      row.append(keys, text);
      body.appendChild(row);
    }
  }
  box.appendChild(body);

  const foot = document.createElement("div");
  foot.className = "modal-footer";
  const close = document.createElement("button");
  close.className = "modal-btn";
  close.textContent = "Close";
  foot.appendChild(close);
  box.appendChild(foot);

  overlay.appendChild(box);
  document.querySelector(".app-shell")?.appendChild(overlay);

  const hide = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); hide(); } };

  close.addEventListener("click", hide);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) hide(); });
  document.addEventListener("keydown", onKey);
};

let appliedScale = null;

window.app.uiZoom = () => appliedScale || 1;

window.app.applyUiScale = function (value) {
  const factor = { compact: 0.9, normal: 1, comfortable: 1.1 }[value] || 1;
  if (factor === appliedScale) return;
  const wv = window.__TAURI__?.webview?.getCurrentWebview?.();

  if (!wv || typeof wv.setZoom !== "function") {
    if (factor !== 1 && !window.app._zoomWarned) {
      window.app._zoomWarned = true;
      console.warn("[Cooper] webview.setZoom is missing — is core:webview:allow-set-webview-zoom in capabilities?");
      window.ui.toast?.("Interface scale only works inside the app", "warn", 4000);
    }
    return;
  }

  appliedScale = factor;
  Promise.resolve(wv.setZoom(factor)).catch((err) => {
    appliedScale = null;
    console.error("[Cooper] setZoom:", err);
    if (window.app._zoomWarned) return;
    window.app._zoomWarned = true;
    window.ui.toast?.("Interface scale needs the webview zoom permission", "err", 6000);
  });
};

function toMonacoOptions(c) {
  return {
    fontFamily: c.fontFamily,
    fontSize: c.fontSize,
    lineHeight: c.lineSpacing,
    fontLigatures: c.fontLigatures,
    cursorStyle: c.cursorStyle,

    cursorBlinking: c.cursorAnim,

    cursorSmoothCaretAnimation: c.smoothCaret ? "on" : "off",
    "semanticHighlighting.enabled": c.semanticHighlighting !== false,
    linkedEditing: c.linkedEditing !== false,

    tabSize: c.tabSize,
    insertSpaces: c.insertSpaces,
    detectIndentation: c.detectIndentation,

    renderWhitespace: c.renderWhitespace,
    renderLineHighlight: c.lineHighlight,
    rulers: c.ruler > 0 ? [c.ruler] : [],
    guides: { indentation: c.indentGuides, bracketPairs: c.bracketPairColorization ? "active" : false },

    minimap: {
      enabled: c.minimap,
      renderCharacters: c.minimapChars,
      maxColumn: 230,

      showSlider: "always",

      size: "fit",
    },

    contextmenu: false,
    folding: true,
    showFoldingControls: c.foldingControls,

    glyphMargin: !!c.glyphMargin || !!window.app.debug?.wantsGlyphs?.(),
    lineNumbersMinChars: c.glyphMargin || window.app.debug?.wantsGlyphs?.() ? 3 : 5,

    overviewRulerLanes: c.overviewRuler ? 3 : 0,
    overviewRulerBorder: c.overviewRuler,
    hideCursorInOverviewRuler: !c.overviewRuler,

    occurrencesHighlight: c.occurrenceHighlight ? "singleFile" : "off",
    selectionHighlight: c.occurrenceHighlight,
    matchBrackets: c.matchBrackets ? "always" : "never",

    padding: { none: { top: 0, bottom: 0 },
               normal: { top: 12, bottom: 24 },
               roomy: { top: 28, bottom: 64 } }[c.editorPadding] || { top: 12, bottom: 24 },
    lineNumbers: c.lineNumbers ? "on" : "off",
    wordWrap: c.wordWrap ? "on" : "off",
    scrollbar: {
      vertical: "visible",

      horizontal: c.wordWrap ? "hidden" : "auto",
      verticalScrollbarSize: 14,
      horizontalScrollbarSize: 12,
      verticalSliderSize: 14,
      horizontalSliderSize: 12,
      useShadows: false,
    },
    stickyScroll: { enabled: c.stickyScroll },
    smoothScrolling: c.smoothScrolling,
    scrollBeyondLastLine: c.scrollBeyondLastLine,
    bracketPairColorization: { enabled: c.bracketPairColorization },
    colorDecorators: c.colorDecorators,
    quickSuggestions: c.quickSuggestions,
    suggestOnTriggerCharacters: c.quickSuggestions,

    mouseWheelZoom: false,

    formatOnPaste: c.formatOnPaste,
    formatOnType: !!c.formatOnType,
    autoClosingBrackets: c.autoClosingBrackets ? "languageDefined" : "never",
  };
}

window.app.editorOptions = () => toMonacoOptions(window.app.config);

window.app.withSymbols = function (family) {
  const list = String(family || "monospace").split(",").map((f) => f.trim()).filter(Boolean);
  if (list.some((f) => /Symbols Nerd Font/i.test(f))) return list.join(", ");
  list.splice(1, 0, "'Symbols Nerd Font Mono'");
  return list.join(", ");
};

function ensureFonts(c) {
  const first = (s) => String(s || "").split(",")[0].trim().replace(/^['"]|['"]$/g, "");
  const want = [
    [first(c.fontFamily), c.fontSize || 14],
    [first(c.terminalFont), c.terminalFontSize || 12],
  ].filter(([f]) => f);

  const remeasure = () => window.monaco?.editor?.remeasureFonts?.();
  if (!document.fonts?.load) { remeasure(); return; }

  Promise.all(want.flatMap(([f, size]) => [
    document.fonts.load(`${size}px "${f}"`),
    document.fonts.load(`italic ${size}px "${f}"`),
    document.fonts.load(`700 ${size}px "${f}"`),
  ])).catch(() => {}).then(remeasure);
}

window.app.applyConfig = function () {
  const c = window.app.config;

  window.app.applyTheme(c.theme);
  window.app.applyEditorTheme(c.editorTheme);
  window.app.applyUiScale(c.uiScale);

  ensureFonts(c);

  if (window.editor) {
    for (const ed of window.app.editors()) ed.updateOptions(toMonacoOptions(c));
    window.app.debug?.syncGlyphs?.();

    for (const model of window.monaco?.editor?.getModels?.() || []) {
      if (model.isDisposed?.()) continue;
      if (c.detectIndentation) model.detectIndentation(c.insertSpaces, c.tabSize);
      else model.updateOptions({ tabSize: c.tabSize, insertSpaces: c.insertSpaces });
    }
  }

  document.documentElement.style.setProperty("--term-font", c.terminalFontSize + "px");
  document.documentElement.style.setProperty("--term-font-family", window.app.withSymbols(c.terminalFont));

  const lock = (rowId, fieldId, disabled) => {
    const row = document.getElementById(rowId);
    const field = document.getElementById(fieldId);
    if (field) field.disabled = disabled;
    if (row) {
      row.classList.toggle("is-disabled", disabled);
      row.querySelectorAll(".stepper-btn").forEach((b) => { b.disabled = disabled; });
    }
  };

  lock("row-autosavedelay", "cfg-autosavedelay", !c.autoSave);
  lock("row-minimapchars", "cfg-minimapchars", !c.minimap);
  lock("row-minimapzoom", "cfg-minimapzoom", !c.minimap);
  lock("row-tabsize", "cfg-tabsize", c.detectIndentation);
  lock("row-insertspaces", "cfg-insertspaces", c.detectIndentation);

  setupAutoSave();
};

window.app.syncControls = function () {
  const c = window.app.config;
  window.app.aiChat?.allowedHint?.();
  const spentHint = document.getElementById("ai-spent-hint");
  if (spentHint && window.app.ai?.spentToday) spentHint.textContent = "When Claude's estimated cost for today passes the limit, Cooper warns you and asks before each new message. Spent today: " + (window.app.ai.spentToday() ? "about " + window.app.ai.money(window.app.ai.spentToday()) : "nothing yet") + ".";
  const map = {
    "cfg-theme": "theme",
    "cfg-editortheme": "editorTheme",
    "cfg-fileicontheme": "fileIconTheme",
    "cfg-uiscale": "uiScale",
    "cfg-fontfamily": "fontFamily",
    "cfg-fontsize": "fontSize",
    "cfg-linespacing": "lineSpacing",
    "cfg-editorpadding": "editorPadding",
    "cfg-cursorstyle": "cursorStyle",
    "cfg-cursoranim": "cursorAnim",
    "cfg-smoothcaret": "smoothCaret",
    "cfg-ligatures": "fontLigatures",
    "cfg-sounds": "sounds",
    "cfg-soundvolume": "soundVolume",
    "cfg-aieffort": "aiEffort",
    "cfg-aimode": "aiMode",
    "cfg-aiinline": "aiInlineSuggest",
    "cfg-aisuggestmode": "aiSuggestMode",
    "cfg-inlineerrors": "editorInlineErrors",
    "cfg-aiweb": "aiWebSearch",
    "cfg-ailimit": "aiDailyLimit",
    "cfg-aithinking": "aiThinking",
    "cfg-aivoicelang": "aiVoiceLang",
    "cfg-aivoiceengine": "aiVoiceEngine",
    "cfg-aireadaloud": "aiReadAloud",
    "cfg-ainotify": "aiNotify",
    "cfg-aifollow": "aiFollowEdits",
    "cfg-aireview": "aiReviewChanges",
    "cfg-aibrowservisible": "aiBrowserVisible",
    "cfg-aiverify": "aiVerify",
    "cfg-aireviewer": "aiReviewer",
    "cfg-aiofflinefallback": "aiOfflineFallback",
    "cfg-aiautomodel": "aiAutoModel",
    "cfg-aiturnbudget": "aiTurnBudget",
    "cfg-aiprautoreview": "aiPrAutoReview",
    "cfg-followoutside": "followOutside",
    "cfg-aittsengine": "aiTtsEngine",
    "cfg-aittsrate": "aiTtsRate",
    "cfg-aivoicesend": "aiVoiceSend",
    "cfg-ollamaurl": "ollamaUrl",
    "cfg-aiprotected": "aiProtected",

    "cfg-tabsize": "tabSize",
    "cfg-insertspaces": "insertSpaces",
    "cfg-detectindent": "detectIndentation",

    "cfg-whitespace": "renderWhitespace",
    "cfg-linehighlight": "lineHighlight",
    "cfg-ruler": "ruler",
    "cfg-indentguides": "indentGuides",
    "cfg-foldingcontrols": "foldingControls",
    "cfg-glyphmargin": "glyphMargin",
    "cfg-overviewruler": "overviewRuler",
    "cfg-occurrences": "occurrenceHighlight",
    "cfg-matchbrackets": "matchBrackets",
    "cfg-minimapzoom": "minimapZoom",
    "cfg-minimapchars": "minimapChars",
    "cfg-minimap": "minimap",
    "cfg-breadcrumbs": "breadcrumbs",
    "cfg-gitblame": "gitBlame",
    "cfg-semantic": "semanticHighlighting",
    "cfg-linkedediting": "linkedEditing",
    "cfg-emmet": "emmet",
    "cfg-zenfull": "zenFullScreen",
    "cfg-linenumbers": "lineNumbers",
    "cfg-wordwrap": "wordWrap",
    "cfg-stickyscroll": "stickyScroll",
    "cfg-previewtabs": "previewTabs",
    "cfg-smoothscrolling": "smoothScrolling",
    "cfg-scrollpastend": "scrollBeyondLastLine",
    "cfg-bracketcolors": "bracketPairColorization",
    "cfg-colordecorators": "colorDecorators",
    "cfg-quicksuggest": "quickSuggestions",

    "cfg-formatonsave": "formatOnSave",
    "cfg-organizeimports": "organizeImportsOnSave",
    "cfg-fixall": "fixAllOnSave",
    "cfg-formatonpaste": "formatOnPaste",
    "cfg-formatontype": "formatOnType",
    "cfg-autoclosebrackets": "autoClosingBrackets",

    "cfg-autosave": "autoSave",
    "cfg-autosavedelay": "autoSaveDelay",
    "cfg-eol": "eol",
    "cfg-trimtrailing": "trimTrailingWhitespace",
    "cfg-insertfinalnewline": "insertFinalNewline",

    "cfg-watchdownloads": "watchDownloads",
    "cfg-showhidden": "showHiddenFiles",
    "cfg-excludeheavy": "excludeHeavyFolders",
    "cfg-treesort": "treeSort",
    "cfg-compactfolders": "compactFolders",
    "cfg-nestfiles": "nestFiles",
    "cfg-restorefolder": "restoreLastFolder",
    "cfg-trustask": "trustAsk",

    "cfg-shell": "shell",
    "cfg-termfont": "terminalFont",
    "cfg-termfontsize": "terminalFontSize",
    "cfg-formatprefer": "formatPrefer",
    "cfg-lintruff": "lintRuff",
    "cfg-lintshellcheck": "lintShellcheck",
    "cfg-linttypos": "lintTypos",
    "cfg-linteslint": "lintEslint",
    "cfg-pythontypecheck": "pythonTypeCheck",
    "cfg-termscrollback": "termScrollback",
    "cfg-termrestore": "termRestore",
    "cfg-termnotify": "termNotify",
    "cfg-termprognotify": "termProgramNotify",
    "cfg-termcopysel": "termCopyOnSelect",
    "cfg-termclipwrite": "termClipboardWrite",
    "cfg-termimages": "termImages",
  };

  for (const [id, key] of Object.entries(map)) {
    const field = document.getElementById(id);
    if (!field) continue;
    if (field.type === "checkbox") field.checked = !!c[key];
    else {
      if (field.tagName === "SELECT" && c[key] !== "" && c[key] != null && ![...field.options].some((o) => o.value === String(c[key]))) {
        field.append(Object.assign(document.createElement("option"), { value: String(c[key]), textContent: String(c[key]) }));
      }
      field.value = c[key];
    }
    if (field.tagName === "SELECT") field.dispatchEvent(new Event("cooper:sync"));
  }
};

window.app.updateConfig = function (key, value) {
  if (!(key in DEFAULTS)) {
    console.warn("[Cooper] unknown setting:", key);
    return;
  }
  window.app.config[key] = coerce(key, value);
  window.app.applyConfig();
  writeConfig();
  document.dispatchEvent(new CustomEvent("cooper:setting", { detail: { key, value: window.app.config[key] } }));
  for (const control of document.querySelectorAll(`#panel-settings [onchange*="updateConfig('${key}'"]`)) {
    const v = window.app.config[key];
    if (control.type === "checkbox") { if (control.checked !== !!v) control.checked = !!v; }
    else if (control !== document.activeElement && typeof v !== "object" && control.value !== String(v)) {
      if (control.tagName === "SELECT" && v !== "" && v != null && ![...control.options].some((o) => o.value === String(v))) {
        control.append(Object.assign(document.createElement("option"), { value: String(v), textContent: String(v) }));
      }
      control.value = String(v);
      control.closest(".xselect")?.__sync?.();
    }
  }
  if (NUMERIC_LIMITS[key]) {
    const field = document.querySelector(`input[type="number"][onchange*="'${key}'"]`);
    if (field) field.value = window.app.config[key];
  }
};

window.app.resetSettings = async function () {
  const ok = await window.ui.confirm?.("Reset all settings to their defaults?", "Reset");
  if (ok === false) return;

  const before = { ...window.app.config };
  window.app.config = { ...DEFAULTS };
  try { localStorage.removeItem(CONFIG_KEY); } catch (_) {}
  window.app.syncControls();
  window.app.applyConfig();
  for (const key of Object.keys(DEFAULTS)) {
    if (before[key] !== DEFAULTS[key]) window.app.updateConfig(key, DEFAULTS[key]);
  }
  window.ui.toast("Settings restored to defaults", "ok");
};

let autoSaveTimer = null;
let autoSaveListeners = [];

function setupAutoSave() {
  const c = window.app.config;
  if (!window.editor) return;

  for (const l of autoSaveListeners) l.dispose();
  autoSaveListeners = [];
  clearTimeout(autoSaveTimer);

  if (!c.autoSave) return;

  for (const ed of window.app.editors()) {
    autoSaveListeners.push(ed.onDidChangeModelContent(() => {
      clearTimeout(autoSaveTimer);
      const path = window.app.explorer?.active?.();
      if (!path) return;
      autoSaveTimer = setTimeout(() => {
        if (window.app.explorer?.active?.() !== path || !window.app.explorer.isDirty(path)) return;
        window.app.saveFile({ auto: true });
      }, c.autoSaveDelay);
    }));
  }
}

window.fileOps = window.fileOps || {
  createFile:     () => console.log("[Cooper] New file"),
  createFolder:   () => console.log("[Cooper] New folder"),
  duplicateFile:  () => console.log("[Cooper] Duplicate"),
  copyPath:       () => console.log("[Cooper] Copy path"),
  showHistory:    () => console.log("[Cooper] History"),
  rename:         () => console.log("[Cooper] Rename"),
  delete:         () => console.log("[Cooper] Delete"),
};

document.addEventListener("DOMContentLoaded", () => {
  window.app.config = readConfig();

  const movedTheme = window.app.themeName(window.app.config.theme);
  if (movedTheme !== window.app.config.theme) {
    window.app.config.theme = movedTheme;
    writeConfig();
  }

  try {
    if (!localStorage.getItem("cooper.eol.v2")) {
      if (window.app.config.eol === "lf") window.app.config.eol = "auto";
      writeConfig();
      localStorage.setItem("cooper.eol.v2", "1");
    }
    if (!localStorage.getItem("cooper.wrap.v1")) {
      window.app.config.wordWrap = true;
      writeConfig();
      localStorage.setItem("cooper.wrap.v1", "1");
    }
  } catch (_) {}
  window.app.syncControls();
  window.app.applyConfig();

  document.getElementById("left-panel")?.classList.add("open");
  document.getElementById("btn-explorer")?.classList.add("active");
});

const LAYOUT_KEY = "cooper.layout.v1";

const LAYOUT_LIMITS = {
  left:  { min: 180, max: 520, def: 260 },
  right: { min: 220, max: 560, def: 280 },
  term:  { min: 140, max: 0.8, def: 0.45 },
};

function readLayout() {
  try { return JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {}; }
  catch (_) { return {}; }
}

function writeLayout(patch) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...readLayout(), ...patch }));
  } catch (_) {}
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function applyLayout() {
  const l = readLayout();
  const root = document.documentElement.style;

  if (l.left)  root.setProperty("--left-panel-w",  l.left + "px");
  if (l.right) root.setProperty("--right-panel-w", l.right + "px");
  if (l.term)  root.setProperty("--term-h",        l.term + "px");
}

function startDrag(opts) {
  const { axis, onMove, onEnd, bar } = opts;

  document.body.classList.add("is-resizing");
  if (axis === "y") document.body.classList.add("row");
  bar?.classList.add("dragging");

  let pending = null;
  let frame = 0;
  const move = (ev) => {
    pending = ev;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pending) onMove(pending);
      pending = null;
    });
  };

  const up = () => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (pending) { onMove(pending); pending = null; }
    document.body.classList.remove("is-resizing", "row");
    bar?.classList.remove("dragging");
    onEnd?.();
    layoutEditor();
    requestAnimationFrame(() => window.app.pty?.resizeAll?.());
  };

  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

function setupPanelResizers() {
  const leftPanel  = document.getElementById("left-panel");
  const rightPanel = document.getElementById("right-panel");
  const leftBar    = document.getElementById("resizer");
  const rightBar   = document.getElementById("right-resizer");
  const bottom     = document.getElementById("bottom-panel");
  const termBar    = document.getElementById("terminal-resizer");
  const root       = document.documentElement.style;

  leftBar?.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !leftPanel?.classList.contains("open")) return;
    e.preventDefault();

    const startX = e.clientX;
    const startW = leftPanel.getBoundingClientRect().width;
    const lim = LAYOUT_LIMITS.left;
    let final = startW;

    startDrag({
      axis: "x",
      bar: leftBar,
      onMove: (ev) => {
        final = clamp(startW + (ev.clientX - startX), lim.min, lim.max);
        leftPanel.style.setProperty("--left-panel-w", final + "px");
      },
      onEnd: () => {
        root.setProperty("--left-panel-w", final + "px");
        leftPanel.style.removeProperty("--left-panel-w");
        writeLayout({ left: Math.round(final) });
      },
    });
  });

  rightBar?.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !rightPanel?.classList.contains("open")) return;
    e.preventDefault();

    const startX = e.clientX;
    const startW = rightPanel.getBoundingClientRect().width;
    const lim = LAYOUT_LIMITS.right;
    let final = startW;

    startDrag({
      axis: "x",
      bar: rightBar,
      onMove: (ev) => {
        final = clamp(startW - (ev.clientX - startX), lim.min, lim.max);
        rightPanel.style.setProperty("--right-panel-w", final + "px");
      },
      onEnd: () => {
        root.setProperty("--right-panel-w", final + "px");
        rightPanel.style.removeProperty("--right-panel-w");
        writeLayout({ right: Math.round(final) });
      },
    });
  });

  termBar?.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !bottom?.classList.contains("open")) return;
    e.preventDefault();

    const startY = e.clientY;
    const startH = bottom.getBoundingClientRect().height;
    const lim = LAYOUT_LIMITS.term;
    let final = startH;

    startDrag({
      axis: "y",
      bar: termBar,
      onMove: (ev) => {
        const maxH = Math.min(window.innerHeight * lim.max, (bottom.parentElement?.clientHeight || window.innerHeight) - 150);
        final = clamp(startH - (ev.clientY - startY), lim.min, maxH);
        bottom.style.height = final + "px";
        bottom.style.maxHeight = final + "px";
      },
      onEnd: () => {
        root.setProperty("--term-h", final + "px");
        bottom.style.removeProperty("height");
        bottom.style.removeProperty("max-height");
        writeLayout({ term: Math.round(final) });
      },
    });
  });

  leftBar?.addEventListener("dblclick", () => {
    root.setProperty("--left-panel-w", LAYOUT_LIMITS.left.def + "px");
    writeLayout({ left: LAYOUT_LIMITS.left.def });
    layoutEditor();
  });

  rightBar?.addEventListener("dblclick", () => {
    root.setProperty("--right-panel-w", LAYOUT_LIMITS.right.def + "px");
    writeLayout({ right: LAYOUT_LIMITS.right.def });
    layoutEditor();
  });

  termBar?.addEventListener("dblclick", () => {
    root.removeProperty("--term-h");
    writeLayout({ term: 0 });
    layoutEditor();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  applyLayout();
  setupPanelResizers();
});

window.addEventListener("resize", () => {
  const l = readLayout();
  if (!l.term) return;
  const maxH = window.innerHeight * LAYOUT_LIMITS.term.max;
  if (l.term > maxH) {
    document.documentElement.style.setProperty("--term-h", Math.round(maxH) + "px");
  }
});

window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason;
  if (r && r.name === "Canceled" && r.message === "Canceled") { e.preventDefault(); return; }
  const text = r?.message || String(r || "");
  if (!text) return;
  console.error("[Cooper] unhandled rejection:", r, r?.stack || "");
  window.ui.toast?.("Error: " + text.slice(0, 160), "err", 9000);
});

window.addEventListener("error", (e) => {
  const text = e?.error?.message || e?.message || "";
  if (!text || /ResizeObserver loop/i.test(text)) return;
  console.error("[Cooper] error:", e.error || text, e.filename, e.lineno);
  const where = e.filename ? " (" + String(e.filename).split("/").pop() + ":" + e.lineno + ")" : "";
  window.ui.toast?.("Error: " + text.slice(0, 140) + where, "err", 9000);
});

const MONACO_BASE = new URL("vendor/monaco/", window.location.href).href;

if (typeof require === "undefined" || typeof require.config !== "function") {
  const note = "Monaco failed to load: src/vendor/monaco is missing";
  console.error("[Cooper] " + note);
  document.addEventListener("DOMContentLoaded", () => window.ui.toast?.(note, "err", 0));
  window.app.monacoMissing = true;
}

if (!window.app.monacoMissing) require.config({ paths: { vs: MONACO_BASE + "vs" } });

window.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !e.target?.closest?.(".monaco-editor")) return;
  const ed = window.monaco?.editor?.getEditors?.().find((x) => x.hasTextFocus());
  const keys = ed?._contextKeyService;
  if (!ed || !keys?.getContextKeyValue?.("inSnippetMode") || !keys.getContextKeyValue("suggestWidgetVisible") || !keys.getContextKeyValue("hasNextTabstop")) return;
  const pos = ed.getPosition();
  const word = pos && ed.getModel()?.getWordUntilPosition(pos)?.word;
  const rows = [...ed.getDomNode().querySelectorAll(".suggest-widget.visible .monaco-list-row .label-name")].map((n) => n.textContent.trim());
  if (!word || !rows.length || rows.some((r) => r !== word)) return;
  e.preventDefault();
  e.stopPropagation();
  ed.trigger("keyboard", "hideSuggestWidget", null);
  ed.trigger("keyboard", "jumpToNextSnippetPlaceholder", null);
}, true);

function healSharedEditorServices() {
  const host = document.createElement("div");
  try { monaco.editor.create(host, { value: "", automaticLayout: false, minimap: { enabled: false } }).dispose(); } catch (_) {}
}

function guardDiffEditors() {
  const make = monaco.editor.createDiffEditor;
  monaco.editor.createDiffEditor = function (...args) {
    const diff = make.apply(this, args);
    const dispose = diff.dispose.bind(diff);
    diff.dispose = () => { dispose(); healSharedEditorServices(); };
    return diff;
  };
}

(window.app.monacoMissing ? () => {} : require)(["vs/editor/editor.main"], () => {
  guardDiffEditors();
  registerEditorThemes();

  const container = document.getElementById("monaco-container");
  if (!container) {
    console.error("[Cooper] #monaco-container not found");
    return;
  }

  window.editor = monaco.editor.create(container, {
    ...toMonacoOptions(window.app.config),
    value: "",
    language: "plaintext",
    theme: EDITOR_THEMES[window.app.config.editorTheme] ? window.app.config.editorTheme : window.app.config.editorTheme === "centaurs-paper" && EDITOR_THEMES["github-light"] ? "github-light" : REMOVED_THEMES[window.app.config.editorTheme] || EDITOR_THEME_FALLBACK,
    automaticLayout: false,
  });

  container.addEventListener("mousedown", (e) => e.stopPropagation());

  let wheelAt = 0;
  (document.getElementById("editor-groups") || container).addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const now = Date.now();
    if (now - wheelAt < 60 || !e.deltaY) return;
    wheelAt = now;
    const size = Number(window.app.config.fontSize || DEFAULTS.fontSize) + (e.deltaY < 0 ? 1 : -1);
    window.app.updateConfig("fontSize", size);
  }, { passive: false, capture: true });

  window.app.applyConfig();

  let statusTimer = 0;
  function refreshStatusBar() {
    clearTimeout(statusTimer);
    statusTimer = setTimeout(paintStatusBar, 120);
  }

  function paintStatusBar() {
    const model = window.editor.getModel();
    const path = window.app.explorer?.active?.();
    const lang = document.getElementById("status-lang");
    const lines = document.getElementById("status-lines");
    const size = document.getElementById("status-size");
    if (!path || !model) {
      if (lang) lang.textContent = "";
      if (lines) lines.textContent = "";
      if (size) size.textContent = "";
      document.getElementById("status-encoding")?.style.setProperty("display", "none");
      document.getElementById("status-eol")?.style.setProperty("display", "none");
      return;
    }

    const lineCount = model.getLineCount();
    const bytes = new TextEncoder().encode(model.getValue()).length;
    const unit = bytes < 1024 ? bytes + " B" : (bytes / 1024).toFixed(1) + " KB";

    if (lang) lang.textContent = (model.getLanguageId() || "text").toUpperCase();

    const view = window.app.explorer.viewerOf?.(path);
    if (view) {
      const n = view.size || 0;
      if (lang) lang.textContent = view.kind === "hex" ? "BINARY" : view.kind === "large" ? "LARGE FILE" : view.kind.toUpperCase();
      if (lines) lines.textContent = view.kind === "terminal" ? "" : "preview";
      if (size) size.textContent = view.kind === "terminal" ? "" : window.app.formatBytes ? window.app.formatBytes(n) : n + " B";
      document.getElementById("status-encoding")?.style.setProperty("display", "none");
      document.getElementById("status-eol")?.style.setProperty("display", "none");
      return;
    }
    const enc = path ? window.app.explorer.encodingOf(path) : null;
    const encEl = document.getElementById("status-encoding");
    const eolEl = document.getElementById("status-eol");
    if (encEl) {
      encEl.style.display = enc ? "" : "none";
      encEl.textContent = enc ? window.app.fsx.encodingName(enc) : "";
    }
    if (eolEl) {
      eolEl.style.display = enc ? "" : "none";
      eolEl.textContent = model.getEOL() === "\r\n" ? "CRLF" : "LF";
    }
    if (lines) lines.textContent = lineCount + (lineCount === 1 ? " line" : " lines");
    if (size) size.textContent = unit;
  }

  window.app.refreshStatusBar = refreshStatusBar;
  const cursorBox = document.getElementById("status-cursor");
  cursorBox?.addEventListener("click", () => { window.editor?.focus(); window.editor?.getAction("editor.action.gotoLine")?.run(); });
  const paintCursor = () => {
    if (!cursorBox) return;
    const ed = window.editor;
    const path = window.app.explorer?.active?.();
    const pos = ed?.getPosition?.();
    if (!pos || !ed.getModel() || !path || window.app.explorer?.viewerOf?.(path)) { cursorBox.style.display = "none"; return; }
    const model = ed.getModel();
    const picked = (ed.getSelections() || []).reduce((n, s) => n + (s.isEmpty() ? 0 : model.getValueInRange(s).length), 0);
    const many = (ed.getSelections() || []).length;
    cursorBox.textContent = "Ln " + pos.lineNumber + ", Col " + pos.column + (many > 1 ? " · " + many + " cursors" : "") + (picked ? " · " + picked + " selected" : "");
    cursorBox.style.display = "";
  };
  window.app.onEditor((ed) => {
    const box = ed.getContainerDomNode?.();
    box?.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.shiftKey || !e.target.closest?.(".margin")) return;
      const model = ed.getModel();
      if (!model) return;
      const last = model.getLineCount();
      const bottom = ed.getTopForLineNumber(last) + ed.getOption(monaco.editor.EditorOption.lineHeight) - ed.getScrollTop();
      if (e.clientY - box.getBoundingClientRect().top <= bottom) return;
      requestAnimationFrame(() => {
        ed.focus();
        ed.setPosition({ lineNumber: last, column: model.getLineMaxColumn(last) });
      });
    }, true);
    ed.onDidChangeCursorSelection(() => { if (ed === window.editor) paintCursor(); });
    ed.onDidChangeModel(() => { if (ed === window.editor) paintCursor(); });
    ed.onDidChangeModelContent(() => {
      if (ed !== window.editor) return;
      refreshStatusBar();
      window.app.syncUndoButtons();
      window.ui.schedulePreview();
    });
    ed.onDidChangeModel(() => {
      if (ed !== window.editor) return;
      refreshStatusBar();
      window.app.syncUndoButtons();
      window.ui.refreshPreview();
    });
    if (ed !== window.editor && window.app.config?.autoSave) setupAutoSave();
  });
  document.addEventListener("cooper:editor-focus", () => {
    refreshStatusBar();
    paintCursor();
    window.app.syncUndoButtons();
    window.ui.refreshPreview();
  });
  paintStatusBar();
  window.app.syncUndoButtons();

  if (window.ResizeObserver) {
    new ResizeObserver(scheduleLayout).observe(container);
  } else {
    window.addEventListener("resize", scheduleLayout);
  }

  console.log("[Cooper] Monaco ready ✨");
  performance.mark("cooper:editor-ready");
  document.dispatchEvent(new CustomEvent("cooper:editor-ready"));
  Promise.race([Promise.resolve(window.app.folderOpening).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]).then(() => window.app.hideSplash?.());
});

(function () {
  "use strict";

  let open = null;

  function closeMenu() {
    if (!open) return;
    open.menu.remove();
    open.root.classList.remove("open");
    open.btn.setAttribute("aria-expanded", "false");
    open = null;
  }

  function sync(ctx) {
    const sel = ctx.select;

    if (sel.selectedIndex < 0 && sel.options.length) {
      sel.selectedIndex = 0;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }

    const opt = sel.options[sel.selectedIndex];
    ctx.value.textContent = opt ? opt.textContent : "";
    ctx.btn.disabled = sel.disabled;
    ctx.root.classList.toggle("is-disabled", sel.disabled);
  }

  function place(menu, btn) {
    const r = btn.getBoundingClientRect();
    menu.style.minWidth = r.width + "px";
    menu.style.left = r.left + "px";
    menu.style.top = r.bottom + 5 + "px";

    const mh = menu.offsetHeight;
    const mw = menu.offsetWidth;

    if (r.bottom + 5 + mh > window.innerHeight - 8) {
      menu.style.top = Math.max(8, r.top - 5 - mh) + "px";
    }
    if (r.left + mw > window.innerWidth - 8) {
      menu.style.left = Math.max(8, window.innerWidth - 8 - mw) + "px";
    }
  }

  function pick(ctx, index) {
    if (index < 0 || index >= ctx.select.options.length) return;
    if (ctx.select.selectedIndex !== index) {
      ctx.select.selectedIndex = index;
      ctx.select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    sync(ctx);
    closeMenu();
    ctx.btn.focus();
  }

  function openMenu(ctx) {
    if (ctx.select.disabled) return;
    const wasOpen = open && open.root === ctx.root;
    closeMenu();
    if (wasOpen) return;

    const menu = document.createElement("div");
    menu.className = "xselect-menu";
    menu.setAttribute("role", "listbox");

    Array.from(ctx.select.options).forEach((opt, i) => {
      const row = document.createElement("div");
      row.className = "xselect-opt";
      row.setAttribute("role", "option");
      row.textContent = opt.textContent;
      row.dataset.index = String(i);
      if (ctx.select.hasAttribute("data-font-preview")) row.style.fontFamily = opt.value;

      if (i === ctx.select.selectedIndex) {
        row.classList.add("is-selected", "is-active");
        row.setAttribute("aria-selected", "true");
      }

      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        pick(ctx, i);
      });
      row.addEventListener("mouseenter", () => {
        menu.querySelectorAll(".is-active").forEach((n) => n.classList.remove("is-active"));
        row.classList.add("is-active");
      });

      menu.appendChild(row);
    });

    document.body.appendChild(menu);
    place(menu, ctx.btn);

    ctx.root.classList.add("open");
    ctx.btn.setAttribute("aria-expanded", "true");
    open = { ...ctx, menu };

    menu.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }

  function move(delta) {
    if (!open) return;
    const rows = Array.from(open.menu.children);
    const cur = rows.findIndex((r) => r.classList.contains("is-active"));
    const next = Math.min(rows.length - 1, Math.max(0, (cur < 0 ? 0 : cur) + delta));
    rows.forEach((r) => r.classList.remove("is-active"));
    rows[next]?.classList.add("is-active");
    rows[next]?.scrollIntoView({ block: "nearest" });
  }

  function enhance(select) {
    if (select.dataset.xselect) return;
    select.dataset.xselect = "1";

    const root = document.createElement("div");
    root.className = "xselect";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xselect-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");

    const value = document.createElement("span");
    value.className = "xselect-value";

    const arrow = document.createElement("i");
    arrow.className = "ic xselect-arrow";
    arrow.setAttribute("data-icon", "chev-down");
    arrow.setAttribute("data-size", "13");

    btn.append(value, arrow);
    select.parentNode.insertBefore(root, select);
    root.append(btn, select);
    select.classList.add("xselect-native");

    const ctx = { root, btn, value, select };
    root.__sync = () => sync(ctx);

    btn.addEventListener("click", (e) => { e.stopPropagation(); openMenu(ctx); });

    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu(ctx);
      }
    });

    select.addEventListener("change", () => sync(ctx));
    select.addEventListener("cooper:sync", () => sync(ctx));
    if (window.MutationObserver) {
      new MutationObserver(() => sync(ctx))
        .observe(select, { attributes: true, attributeFilter: ["disabled"] });
    }

    sync(ctx);
  }

  window.ui.enhanceSelect = enhance;

  function enhanceAll() {
    const os = /Windows/i.test(navigator.userAgent) ? "windows" : "linux";
    document.querySelectorAll("#cfg-fontfamily option[data-os], #cfg-termfont option[data-os]").forEach((o) => {
      if (o.dataset.os !== os) o.remove();
    });
    document.querySelectorAll("#panel-settings .setting-item select").forEach(enhance);
  }

  document.addEventListener("keydown", (e) => {
    if (!open) return;
    if (e.key === "Escape")      { e.preventDefault(); const b = open.btn; closeMenu(); b.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp")   { e.preventDefault(); move(-1); }
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const active = open.menu.querySelector(".is-active");
      if (active) pick(open, Number(active.dataset.index));
    }
  });

  document.addEventListener("mousedown", (e) => {
    if (open && !e.target.closest(".xselect-menu") && !e.target.closest(".xselect")) closeMenu();
  });
  document.addEventListener("scroll", (e) => {
    if (open?.menu && (e.target === open.menu || open.menu.contains(e.target))) return;
    closeMenu();
  }, true);
  window.addEventListener("resize", closeMenu);
  window.addEventListener("blur", closeMenu);

  document.addEventListener("DOMContentLoaded", () => {
    enhanceAll();

    const original = window.app.syncControls;
    if (typeof original === "function" && !original.__wrapped) {
      const wrapped = function () {
        const out = original.apply(this, arguments);
        document.querySelectorAll(".xselect").forEach((el) => el.__sync?.());
        return out;
      };
      wrapped.__wrapped = true;
      window.app.syncControls = wrapped;
    }
  });
})();

const GROUPS_OPEN_BY_DEFAULT = ["appearance"];

function setupSettingGroups() {
  const stored = readLayout().groups;
  const all = Array.from(document.querySelectorAll("#panel-settings .setting-group[data-group]"));

  const collapsed = Array.isArray(stored)
    ? stored
    : all.map((g) => g.dataset.group).filter((k) => !GROUPS_OPEN_BY_DEFAULT.includes(k));

  all.forEach((group) => {
    const head = group.querySelector(".setting-group-head");
    if (!head) return;

    const body = group.querySelector(".setting-group-body");
    let settle = 0;
    const setState = (isCollapsed, animate) => {
      head.setAttribute("aria-expanded", String(!isCollapsed));
      clearTimeout(settle);
      if (!animate || !body) {
        group.classList.toggle("collapsed", isCollapsed);
        if (body) body.style.height = "";
        return;
      }
      const from = body.getBoundingClientRect().height;
      group.classList.toggle("collapsed", isCollapsed);
      const to = isCollapsed ? 0 : body.scrollHeight;
      body.style.height = from + "px";
      void body.offsetHeight;
      body.style.height = to + "px";
      settle = setTimeout(() => { body.style.height = ""; }, 260);
    };

    setState(collapsed.includes(group.dataset.group), false);

    head.addEventListener("click", () => {
      setState(!group.classList.contains("collapsed"), true);
      writeLayout({
        groups: all.filter((g) => g.classList.contains("collapsed")).map((g) => g.dataset.group),
      });
      layoutEditor();
    });
  });
}

const LAST_FOLDER_KEY = "cooper.lastFolder";

const RECENT_KEY = "cooper.recentProjects";
const RECENT_MAX = 8;

window.app.recentProjects = function () {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter(Boolean).slice(0, RECENT_MAX) : [];
  } catch (_) { return []; }
};

window.app.forgetRecent = function (path) {
  try {
    const list = window.app.recentProjects().filter((p) => p !== path);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch (_) {}
};

window.app.rememberFolder = function (path) {
  try { localStorage.setItem(LAST_FOLDER_KEY, path || ""); } catch (_) {}
  if (!path) return;

  try {
    const list = window.app.recentProjects().filter((p) => p !== path);
    list.unshift(path);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch (_) {}
};

window.app.recentMenu = function (anchor) {
  const list = window.app.recentProjects();
  document.querySelector(".context-menu.recent-menu")?.remove();

  const menu = document.createElement("div");
  menu.className = "context-menu recent-menu";

  const head = document.createElement("div");
  head.className = "menu-head";
  head.textContent = "Recent projects";
  menu.appendChild(head);

  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "menu-item is-empty";
    empty.innerHTML = "<span>No projects yet</span>";
    menu.appendChild(empty);
  }

  for (const path of list) {
    const row = document.createElement("div");
    row.className = "menu-item";

    const name = document.createElement("span");
    name.textContent = path.split(/[\\/]/).filter(Boolean).pop() || path;
    name.title = path;

    const drop = document.createElement("button");
    drop.className = "start-del";
    drop.textContent = "×";
    drop.title = "Remove from list";
    drop.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.app.forgetRecent(path);
      menu.remove();
      window.app.recentMenu(anchor);
    });

    row.append(name, drop);
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      menu.remove();
      window.app.openFolder(path);
    });
    menu.appendChild(row);
  }

  const open = document.createElement("div");
  open.className = "menu-item";
  open.innerHTML = "<span>Choose folder…</span>";
  open.addEventListener("mousedown", (e) => {
    e.preventDefault();
    menu.remove();
    window.app.openFolder();
  });
  menu.appendChild(open);

  document.body.appendChild(menu);
  const rect = anchor?.getBoundingClientRect?.() || { left: 40, bottom: 60 };
  const size = menu.getBoundingClientRect();
  menu.style.left = Math.min(rect.left, window.innerWidth - size.width - 8) + "px";
  menu.style.top = Math.min(rect.bottom + 4, window.innerHeight - size.height - 8) + "px";

  const close = () => { menu.remove(); document.removeEventListener("mousedown", close); };
  setTimeout(() => document.addEventListener("mousedown", close), 0);
};

window.app.statusMenu = (anchor, title, items, place) => statusMenu(anchor, title, items, place);
function statusMenu(anchor, title, items, place) {
  document.querySelector(".context-menu.status-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "context-menu status-menu";
  const head = document.createElement("div");
  head.className = "menu-head";
  head.textContent = title;
  menu.appendChild(head);
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "menu-item" + (item.on ? " is-active" : "");
    const label = document.createElement("span");
    label.textContent = item.label;
    if (item.mark) row.appendChild(item.mark);
    row.appendChild(label);
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      menu.remove();
      item.run();
    });
    menu.appendChild(row);
  }
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  if (menu.offsetHeight > window.innerHeight - 16) { menu.style.maxHeight = (window.innerHeight - 16) + "px"; menu.style.overflowY = "auto"; }
  const size = { width: menu.offsetWidth, height: menu.offsetHeight };
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - size.width - 8)) + "px";
  menu.style.top = (place === "below"
    ? Math.min(r.bottom + 4, window.innerHeight - size.height - 8)
    : Math.max(8, r.top - size.height - 6)) + "px";
  const done = () => {
    menu.remove();
    document.removeEventListener("mousedown", close, true);
    document.removeEventListener("keydown", onKey, true);
  };
  const close = (e) => {
    if (!menu.isConnected) { done(); return; }
    if (!menu.contains(e.target)) done();
  };
  const onKey = (e) => {
    if (!menu.isConnected) { done(); return; }
    const rows = [...menu.querySelectorAll(".menu-item")];
    const hot = rows.findIndex((r) => r.classList.contains("is-hot"));
    if (e.key === "Escape") done();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = hot < 0 ? (step > 0 ? 0 : rows.length - 1) : (hot + step + rows.length) % rows.length;
      rows.forEach((r, i) => r.classList.toggle("is-hot", i === next));
    } else if (e.key === "Enter" && hot >= 0) {
      rows[hot].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      done();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener("keydown", onKey, true);
  setTimeout(() => document.addEventListener("mousedown", close, true), 0);
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("status-lang")?.addEventListener("click", () => {
    if (window.editor?.getModel?.()) window.app.commands?.exec?.("edit.language");
  });
  document.getElementById("status-encoding")?.addEventListener("click", (e) => {
    const path = window.app.explorer?.active?.();
    if (!path) return;
    const now = window.app.explorer.encodingOf(path);
    const fsx = window.app.fsx;
    statusMenu(e.currentTarget, "Save with encoding", Object.keys(fsx.encodings).map((enc) => ({
      label: fsx.encodingName(enc),
      on: enc === now,
      run: () => {
        if (enc === now) return;
        window.app.explorer.setEncoding(path, enc);
        window.app.refreshStatusBar?.();
        window.ui.toast?.("Saving will write " + fsx.encodingName(enc), "info", 3000);
      },
    })));
  });
  document.getElementById("status-eol")?.addEventListener("click", (e) => {
    const model = window.editor?.getModel?.();
    if (!model || !window.app.explorer?.active?.()) return;
    const crlf = model.getEOL() === "\r\n";
    const set = (toCrlf) => {
      if (toCrlf === crlf) return;
      model.pushEOL(toCrlf ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
      window.app.refreshStatusBar?.();
    };
    statusMenu(e.currentTarget, "Line endings", [
      { label: "LF (Linux, macOS)", on: !crlf, run: () => set(false) },
      { label: "CRLF (Windows)", on: crlf, run: () => set(true) },
    ]);
  });
});

window.app.getLastFolder = function () {
  try { return localStorage.getItem(LAST_FOLDER_KEY) || ""; } catch (_) { return ""; }
};

let folderDecided;
window.app.folderOpening = new Promise((resolve) => { folderDecided = resolve; });

document.addEventListener("DOMContentLoaded", async () => {
  setupSettingGroups();

  let given = "";
  try { given = (await window.__TAURI__.core.invoke("launch_folder")) || ""; } catch (_) {}
  const last = !given && window.app.config.restoreLastFolder ? window.app.getLastFolder() : "";
  const folder = given || last;
  if (!folder) { folderDecided(null); return; }
  folderDecided(new Promise((shown) => {
    document.addEventListener("cooper:folder-shown", shown, { once: true });
    window.app.openFolder(folder).catch(() => {}).finally(shown);
  }));
});

(function () {
  "use strict";

  const DELAY = 620;
  const GAP = 8;
  const EDGE = 8;

  let tip = null;
  let timer = null;
  let anchor = null;
  let shown = false;

  function surface() {
    if (tip) return tip;
    tip = document.createElement("div");
    tip.className = "tip";
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);
    return tip;
  }

  function textFor(el) {
    const native = el.getAttribute("title");
    if (native) {
      el.dataset.tip = native;
      el.removeAttribute("title");
    }
    return el.dataset.tip || "";
  }

  function place(el) {
    const box = surface();
    const a = el.getBoundingClientRect();
    const t = box.getBoundingClientRect();

    let side = "bottom";
    let top = a.bottom + GAP;

    if (top + t.height > window.innerHeight - EDGE) {
      const above = a.top - GAP - t.height;
      if (above >= EDGE) { top = above; side = "top"; }
    }

    let left = a.left + a.width / 2 - t.width / 2;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - EDGE - t.width));

    box.style.top = Math.round(top) + "px";
    box.style.left = Math.round(left) + "px";
    box.dataset.side = side;

    const arrow = Math.max(12, Math.min(a.left + a.width / 2 - left, t.width - 12));
    box.style.setProperty("--tip-arrow", Math.round(arrow) + "px");
  }

  function show() {
    if (!anchor || !anchor.isConnected) { cancel(); return; }

    const text = anchor.dataset.tip || "";
    if (!text) { cancel(); return; }

    const box = surface();
    box.textContent = text;
    box.classList.toggle("path", /[\\/]/.test(text) && text.length > 24);
    place(anchor);
    box.classList.add("show");
    shown = true;
  }

  function cancel() {
    clearTimeout(timer);
    timer = null;
    if (anchor) anchor.removeEventListener("mouseleave", onLeave);
    anchor = null;
    shown = false;
    tip?.classList.remove("show");
  }

  function onLeave(e) {
    if (anchor === e.currentTarget) cancel();
  }

  function arm(el) {
    if (anchor === el) {
      if (el.getAttribute("title")) {
        textFor(el);
        if (shown) show();
      }
      return;
    }

    cancel();
    if (!textFor(el)) return;

    anchor = el;
    el.addEventListener("mouseleave", onLeave);
    timer = setTimeout(() => { timer = null; show(); }, DELAY);
  }

  document.addEventListener("mouseover", (e) => {
    if (anchor && !anchor.isConnected) cancel();

    const el = e.target?.closest?.("[title], [data-tip]");
    if (!el) { if (anchor) cancel(); return; }
    arm(el);
  });

  document.addEventListener("mousedown", cancel, true);
  document.addEventListener("keydown", cancel, true);
  document.addEventListener("scroll", cancel, true);
  document.addEventListener("wheel", cancel, { capture: true, passive: true });
  window.addEventListener("blur", cancel);
})();

(function () {
  "use strict";

  function syncToolbar() {
    const on = (id, cond) =>
      document.getElementById(id)?.classList.toggle("active", !!cond);

    const left = document.getElementById("left-panel");
    const leftOpen = left?.classList.contains("open");
    const view = left?.dataset.view || "explorer";
    on("btn-explorer", leftOpen && view === "explorer");
    on("btn-git", leftOpen && view === "git");
    on("btn-tests", leftOpen && view === "tests");
    const right = document.getElementById("right-panel");
    const rightOpen = right?.classList.contains("open");
    on("btn-settings", rightOpen && (right.dataset.view || "settings") === "settings");
    on("btn-ai", rightOpen && right.dataset.view === "ai");
    on("btn-addons", rightOpen && right.dataset.view === "addons");
    on("btn-term",     document.getElementById("bottom-panel")?.classList.contains("open"));
    on("btn-search",   document.getElementById("global-search-bar")?.style.display === "block");
    on("btn-preview",  document.getElementById("live-preview-frame")?.style.display === "block");
  }

  ["togglePanel", "toggleRightPanel", "toggleBottomPanel",
   "toggleGlobalSearch", "toggleLivePreview"].forEach((name) => {
    const original = window.ui[name];
    if (typeof original !== "function") return;
    window.ui[name] = function () {
      const out = original.apply(this, arguments);
      syncToolbar();
      return out;
    };
  });

  window.ui.syncToolbar = syncToolbar;
  document.addEventListener("DOMContentLoaded", syncToolbar);
})();

document.addEventListener("DOMContentLoaded", () => {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) return;
  let ready = false;
  const beat = () => invoke("watchdog_beat", { ready }).catch(() => {});
  const settle = () => setTimeout(() => { ready = true; beat(); }, 3000);
  if (window.editor && window.monaco) settle();
  else document.addEventListener("cooper:editor-ready", settle, { once: true });
  setTimeout(() => { ready = true; }, 60000);
  beat();
  setInterval(beat, 2000);
  invoke("watchdog_recovered").then((was) => {
    if (was) window.ui.toast?.("Cooper Studio stopped responding and was reloaded · unsaved changes can be restored", "warn", 10000);
  }).catch(() => {});
});
