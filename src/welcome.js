(function () {
  "use strict";

  window.app = window.app || {};

  const HEN = [
    "                                                   ###",
    "                                              #############",
    "                                              ##############",
    "                                                 ############",
    "                                               ########@#####",
    "     #                                       ##################",
    "    ####                                    ################",
    "    ######                                 ############## ###",
    "    #########                             ############## ####",
    " ## ###########                          ###############  ###",
    "##### ############                     ##################",
    " ####################                #####################",
    "  #########################################################",
    "   ########################################################",
    " ############################################# #############",
    "  ############ ################################ ############",
    "   ###########  #       ####################### ############",
    "    ###########  ############################## ############",
    "       ##########   ##########################  ###########",
    "          ########   #######################  ############",
    "           ########   ####################  #############",
    "            ##########     #########     ###############",
    "             ################## ######################",
    "               ####################################",
    "                 ##############################",
    "                    #######################",
    "                           ##############",
    "                            ###########",
    "                                ####",
    "                                 ###",
    "                                  ###",
    "                                  ###",
    "                                  #######",
    "                               ####  #########",
  ];

  const CODE = "fn main(){let cooper=Studio::new();cooper.open(\"src\");while ready{code();debug();ship();}}const egg=hatch(42);if(egg.ok){return build;}import{ai}from'./brain';class Hen extends Bird{peck(x){return x*2}}";

  const TIPS = [
    "Press Ctrl+J and ask the AI to explain the open file.",
    "Press F5 to debug the open file, F9 to set a breakpoint.",
    "Press Ctrl+Shift+P for every command in one place.",
    "Press Ctrl+P to jump to any file by name.",
    "Press Ctrl+` to show or hide the terminal.",
    "Press Ctrl+Shift+F to search the whole project.",
    "Right-click in the editor for format, comment and breakpoint.",
    "Add-ons installs language servers and debuggers without a password.",
  ];

  const TYPE_MS = 1300;
  const mod = /Mac/i.test(navigator.platform) ? "⌘" : "Ctrl+";
  const icon = (name, size) => window.Icons?.svg?.(name, size || 15) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  let box = null;
  let visible = false;
  let tip = -1;

  function shade(x, y) {
    const t = (x / 64) * 0.6 + (y / 34) * 0.4 + 0.18 * Math.sin((x + y * 1.7) / 5);
    return Math.max(0, Math.min(4, Math.floor(t * 5)));
  }

  function drawHen(pre, animate) {
    const frag = document.createDocumentFragment();
    const total = HEN.join("").replace(/ /g, "").length;
    let k = 0;
    let run = null;
    HEN.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const c = row[x];
        if (c === " ") { run = null; frag.appendChild(document.createTextNode(" ")); continue; }
        const eye = c === "@";
        const cls = eye ? "welcome-eye" : "welcome-c s" + shade(x, y);
        const ch = eye ? "@" : CODE[k % CODE.length];
        k++;
        if (!animate && run && run.className === cls) { run.textContent += ch; continue; }
        const span = el("span", cls, ch);
        if (animate) span.style.animationDelay = Math.round(((k - 1) / total) * TYPE_MS) + "ms";
        run = span;
        frag.appendChild(span);
      }
      run = null;
      frag.appendChild(document.createTextNode("\n"));
    });
    pre.replaceChildren(frag);
    pre.classList.toggle("is-typing", !!animate);
    if (animate) setTimeout(() => { if (pre.isConnected && pre.classList.contains("is-typing")) drawHen(pre, false); }, TYPE_MS + 600);
  }

  function afterSplash(pre, run) {
    const splash = document.getElementById("splash");
    if (!splash?.parentNode) { run(); return; }
    pre.replaceChildren();
    const watch = new MutationObserver(() => {
      if (document.getElementById("splash")) return;
      watch.disconnect();
      run();
    });
    watch.observe(splash.parentNode, { childList: true });
  }

  function action(iconName, label, keys, run, keyId) {
    const b = el("button", "welcome-act");
    b.type = "button";
    b.innerHTML = icon(iconName);
    b.append(el("span", "welcome-act-label", label));
    if (keys || keyId) {
      const k = el("kbd", null, keys);
      if (keyId) { k.dataset.key = keyId; k.dataset.fallback = keys; }
      b.append(k);
    }
    b.addEventListener("click", run);
    return b;
  }

  function fillRecent() {
    const list = box.querySelector(".welcome-list");
    const items = (window.app.recentProjects?.() || []).slice(0, 5);
    list.replaceChildren();
    list.hidden = !items.length;
    box.querySelector(".welcome-head.is-recent").hidden = !items.length;
    for (const path of items) {
      const parts = path.split(/[\\/]/).filter(Boolean);
      const b = el("button", "welcome-act welcome-recent");
      b.type = "button";
      b.title = path;
      b.innerHTML = icon("folder");
      b.append(el("span", "welcome-act-label", parts.pop() || path));
      b.append(el("span", "welcome-path", parts.slice(-2).join("/")));
      b.addEventListener("click", () => window.app.openFolder?.(path));
      list.append(b);
    }
  }

  function build() {
    const host = document.getElementById("editor-groups");
    if (!host) return;
    box = el("div", "welcome");
    box.id = "welcome";
    const inner = el("div", "welcome-inner");
    const pre = el("pre", "welcome-hen");
    pre.setAttribute("aria-hidden", "true");
    const side = el("div", "welcome-side");
    side.append(el("div", "welcome-title", "Cooper Studio"), el("div", "welcome-sub", "Write, run and debug code with AI at your side."));
    side.append(el("div", "welcome-head", "Start"));
    side.append(
      action("file-plus", "New file", mod + "N", () => window.app.newFile?.(), "file.new"),
      action("folder-open", "Open folder", mod + "O", () => window.app.openFolder?.(), "file.openFolder"),
      action("github", "Clone a repository", "", () => window.app.github?.clone?.()),
      action("sparkles", "Work with AI", mod + "J", () => window.ui?.togglePanel?.("ai"), "view.ai"),
    );
    side.append(el("div", "welcome-head is-recent", "Recent"), el("div", "welcome-list"));
    const tipRow = el("div", "welcome-tip");
    tipRow.append(el("span", "welcome-tip-tag", "Tip"), el("span", "welcome-tip-text"));
    side.append(tipRow);
    inner.append(pre, side);
    box.append(inner);
    host.append(box);
  }

  function paintKeys() {
    const label = window.app.keys?.label;
    if (!label) return;
    for (const k of box.querySelectorAll("kbd[data-key]")) {
      const now = label(k.dataset.key);
      k.textContent = now == null ? k.dataset.fallback : now;
      k.hidden = !k.textContent;
    }
  }

  function show() {
    if (!box) build();
    if (!box) return;
    fillRecent();
    paintKeys();
    tip = (tip + 1 + Math.floor(Math.random() * (TIPS.length - 1))) % TIPS.length;
    box.querySelector(".welcome-tip-text").textContent = TIPS[tip];
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const pre = box.querySelector(".welcome-hen");
    if (still) drawHen(pre, false);
    else afterSplash(pre, () => drawHen(pre, true));
    box.classList.add("is-on");
    visible = true;
  }

  function hide() {
    if (!box) return;
    box.classList.remove("is-on");
    visible = false;
  }

  function sync() {
    const row = document.getElementById("tab-row");
    const empty = !!row && row.classList.contains("is-empty");
    if (empty && !visible) show();
    else if (!empty && visible) hide();
  }

  function start() {
    const row = document.getElementById("tab-row");
    if (!row) return;
    new MutationObserver(sync).observe(row, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("cooper:folder-changed", () => { if (visible) fillRecent(); });
    document.addEventListener("cooper:keys-changed", () => { if (box) paintKeys(); });
    sync();
  }

  window.app.welcome = {
    shown: () => visible,
    replay: () => { if (visible) show(); },
    text: () => box?.querySelector(".welcome-hen")?.textContent || "",
  };

  if (window.editor) start();
  else document.addEventListener("cooper:editor-ready", start, { once: true });
})();
