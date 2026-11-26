(function () {
  "use strict";

  // The AI assistant's browser: a Chrome (or Chromium, Edge, Brave) that the Rust side starts with its own
  // profile, driven here over the DevTools protocol. The assistant opens pages (your dev server, docs),
  // reads them as a list of numbered elements plus their text, clicks, types, presses keys, takes
  // screenshots and reads console errors and failed requests. Settings → AI → Show the AI's browser window
  // makes the window visible; otherwise it runs hidden and screenshots show in the chat.

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const cfg = () => window.app.config || {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const MAX_LOG = 200;
  const B = { ws: null, id: 0, waiting: new Map(), session: null, url: "about:blank", title: "", browser: "", starting: null, log: [], seen: 0, requests: new Map(), waiters: new Set(), headless: true };

  function reset() {
    for (const w of B.waiting.values()) w.reject(new Error("The browser was closed"));
    B.waiting.clear();
    try { B.ws?.close(); } catch (_) {}
    B.ws = null;
    B.session = null;
    B.url = "about:blank";
    B.title = "";
  }

  function send(method, params = {}, session = B.session, timeout = 30000) {
    return new Promise((resolve, reject) => {
      if (!B.ws || B.ws.readyState !== 1) { reject(new Error("The browser is not running")); return; }
      const id = ++B.id;
      const timer = setTimeout(() => { B.waiting.delete(id); reject(new Error(method + " took too long")); }, timeout);
      B.waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      B.ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
    });
  }

  function note(type, text) {
    B.log.push({ type, text: String(text).slice(0, 2000), at: Date.now() });
    if (B.log.length > MAX_LOG) {
      const cut = B.log.length - MAX_LOG;
      B.log.splice(0, cut);
      B.seen = Math.max(0, B.seen - cut);
    }
  }

  const valueOf = (a) => (a.value !== undefined ? (typeof a.value === "string" ? a.value : JSON.stringify(a.value)) : a.description || a.unserializableValue || a.type);

  function onEvent(msg) {
    const p = msg.params || {};
    switch (msg.method) {
      case "Runtime.consoleAPICalled":
        note(p.type === "warning" ? "warn" : p.type, (p.args || []).map(valueOf).join(" "));
        break;
      case "Runtime.exceptionThrown":
        note("error", p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "Uncaught error");
        break;
      case "Log.entryAdded":
        if (p.entry && p.entry.source !== "console-api") note(p.entry.level === "warning" ? "warn" : p.entry.level, p.entry.text + (p.entry.url ? " (" + p.entry.url + ")" : ""));
        break;
      case "Network.requestWillBeSent":
        B.requests.set(p.requestId, p.request?.url || "");
        if (B.requests.size > 500) B.requests.delete(B.requests.keys().next().value);
        break;
      case "Network.responseReceived":
        if (p.response?.status >= 400) note("network", p.response.status + " " + (p.response.statusText || "") + " " + p.response.url);
        break;
      case "Network.loadingFailed":
        if (!p.canceled) note("network", "failed: " + (B.requests.get(p.requestId) || "a request") + " · " + p.errorText);
        break;
      case "Page.frameNavigated":
        if (!p.frame?.parentId) B.url = p.frame.url;
        break;
      case "Inspector.detached":
      case "Target.detachedFromTarget":
        if (!msg.sessionId || p.sessionId === B.session) B.session = null;
        break;
    }
    for (const w of [...B.waiters]) if (w.method === msg.method) { B.waiters.delete(w); w.resolve(p); }
  }

  function waitFor(method, timeout) {
    return new Promise((resolve, reject) => {
      const w = { method, resolve };
      B.waiters.add(w);
      setTimeout(() => { if (B.waiters.delete(w)) reject(new Error("timeout")); }, timeout);
    });
  }

  async function connect() {
    if (B.ws && B.ws.readyState === 1 && B.session) return;
    if (B.starting) return B.starting;
    B.starting = (async () => {
      reset();
      B.headless = !cfg().aiBrowserVisible;
      const s = await invoke("browser_start", { origin: location.origin, headless: B.headless, path: cfg().aiBrowserPath || null });
      B.browser = s.browser;
      const ws = new WebSocket("ws://127.0.0.1:" + s.port + s.path);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("The browser did not answer")), 10000);
        ws.onopen = () => { clearTimeout(timer); resolve(); };
        ws.onerror = () => { clearTimeout(timer); reject(new Error("Could not connect to the browser")); };
      });
      ws.onmessage = (m) => {
        let msg;
        try { msg = JSON.parse(m.data); } catch (_) { return; }
        if (msg.id && B.waiting.has(msg.id)) {
          const w = B.waiting.get(msg.id);
          B.waiting.delete(msg.id);
          if (msg.error) w.reject(new Error(msg.error.message || "DevTools error")); else w.resolve(msg.result || {});
        } else if (msg.method) onEvent(msg);
      };
      ws.onclose = () => { if (B.ws === ws) reset(); };
      B.ws = ws;
      const { targetInfos } = await send("Target.getTargets", {}, null);
      const page = (targetInfos || []).find((x) => x.type === "page");
      const targetId = page ? page.targetId : (await send("Target.createTarget", { url: "about:blank" }, null)).targetId;
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }, null);
      B.session = sessionId;
      await Promise.all(["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"].map((m) => send(m, {}, sessionId)));
      if (B.headless) await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false }, sessionId).catch(() => {});
      document.dispatchEvent(new CustomEvent("cooper:ai-browser", { detail: { running: true } }));
    })().finally(() => { B.starting = null; });
    return B.starting;
  }

  async function evaluate(expression) {
    await connect();
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true, timeout: 15000 });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "The script failed");
    return r.result?.value;
  }

  const SNAPSHOT = `(() => {
    const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    for (const e of document.querySelectorAll("[data-cooper-ref]")) e.removeAttribute("data-cooper-ref");
    const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [contenteditable=""], [contenteditable=true], [onclick], [tabindex]:not([tabindex="-1"])';
    const items = [];
    let n = 0;
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el)) continue;
      const ref = ++n;
      el.setAttribute("data-cooper-ref", String(ref));
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || "";
      const type = tag === "input" ? "[" + (el.type || "text") + "]" : "";
      const label = (el.getAttribute("aria-label") || (tag === "input" || tag === "textarea" || tag === "select" ? (el.labels && el.labels[0] ? el.labels[0].innerText : "") : el.innerText) || el.getAttribute("placeholder") || el.getAttribute("name") || el.title || el.getAttribute("alt") || "").replace(/\\s+/g, " ").trim().slice(0, 80);
      let extra = "";
      if (tag === "a") extra = " -> " + el.getAttribute("href");
      else if (tag === "input" && (el.type === "checkbox" || el.type === "radio")) extra = el.checked ? " (checked)" : "";
      else if (tag === "input" || tag === "textarea") extra = (el.value ? ' value="' + String(el.value).slice(0, 60) + '"' : "") + (el.placeholder && el.placeholder !== label ? ' placeholder="' + el.placeholder + '"' : "");
      else if (tag === "select") extra = ' value="' + ((el.options[el.selectedIndex] || {}).text || "") + '"';
      items.push("[" + ref + "] " + (role || tag) + type + (label ? ' "' + label + '"' : "") + extra + (el.disabled ? " (disabled)" : ""));
      if (items.length >= 300) break;
    }
    const text = ((document.body && document.body.innerText) || "").replace(/\\n{3,}/g, "\\n\\n").trim();
    return { url: location.href, title: document.title, items, text: text.slice(0, 8000), more: text.length > 8000 };
  })()`;

  async function snapshot() {
    const s = await evaluate(SNAPSHOT);
    B.url = s.url;
    B.title = s.title;
    return "Page: " + (s.title || "(no title)") + " · " + s.url +
      "\n\nInteractive elements (pass the number in [ ] as ref):\n" + (s.items.length ? s.items.join("\n") : "(none)") +
      "\n\nText on the page:\n" + (s.text || "(no text)") + (s.more ? "\n[… the page has more text]" : "") + pending();
  }

  // New console messages, errors and failed requests since the assistant last looked.
  function pending() {
    const fresh = B.log.slice(B.seen);
    if (!fresh.length) return "";
    const errors = fresh.filter((x) => x.type === "error" || x.type === "network");
    return errors.length ? "\n\nNew errors in the browser (see browser_console for all messages):\n" + errors.slice(-10).map((x) => x.type + ": " + x.text).join("\n") : "";
  }

  async function settle(ms) {
    await sleep(ms);
    try { await evaluate("document.readyState"); } catch (_) {}
  }

  async function open(url) {
    await connect();
    const loaded = waitFor("Page.loadEventFired", 20000).catch(() => null);
    const r = await send("Page.navigate", { url });
    if (r.errorText) throw new Error("Could not open " + url + ": " + r.errorText);
    await loaded;
    await settle(250);
    return snapshot();
  }

  async function point(ref) {
    const p = await evaluate(`(() => { const el = document.querySelector('[data-cooper-ref="${Number(ref)}"]'); if (!el) return null; el.scrollIntoView({ block: "center", inline: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!p) throw new Error("There is no element [" + ref + "] on the page now. Call browser_snapshot to get fresh numbers.");
    return p;
  }

  async function click(ref) {
    await connect();
    const p = await point(ref);
    const before = B.url;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
    await settle(400);
    if (B.url !== before) await waitFor("Page.loadEventFired", 8000).catch(() => {});
    return snapshot();
  }

  const KEYS = {
    Enter: { code: "Enter", key: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
    Tab: { code: "Tab", key: "Tab", windowsVirtualKeyCode: 9 },
    Escape: { code: "Escape", key: "Escape", windowsVirtualKeyCode: 27 },
    Backspace: { code: "Backspace", key: "Backspace", windowsVirtualKeyCode: 8 },
    Delete: { code: "Delete", key: "Delete", windowsVirtualKeyCode: 46 },
    Space: { code: "Space", key: " ", windowsVirtualKeyCode: 32, text: " " },
    ArrowUp: { code: "ArrowUp", key: "ArrowUp", windowsVirtualKeyCode: 38 },
    ArrowDown: { code: "ArrowDown", key: "ArrowDown", windowsVirtualKeyCode: 40 },
    ArrowLeft: { code: "ArrowLeft", key: "ArrowLeft", windowsVirtualKeyCode: 37 },
    ArrowRight: { code: "ArrowRight", key: "ArrowRight", windowsVirtualKeyCode: 39 },
    PageUp: { code: "PageUp", key: "PageUp", windowsVirtualKeyCode: 33 },
    PageDown: { code: "PageDown", key: "PageDown", windowsVirtualKeyCode: 34 },
    Home: { code: "Home", key: "Home", windowsVirtualKeyCode: 36 },
    End: { code: "End", key: "End", windowsVirtualKeyCode: 35 },
  };

  async function press(name) {
    await connect();
    const k = KEYS[name] || KEYS[Object.keys(KEYS).find((x) => x.toLowerCase() === String(name).toLowerCase())];
    if (!k) throw new Error("Unknown key " + name + ". Use one of: " + Object.keys(KEYS).join(", "));
    const before = B.url;
    await send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...k });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...k, text: undefined });
    await settle(400);
    if (B.url !== before) await waitFor("Page.loadEventFired", 8000).catch(() => {});
    return snapshot();
  }

  async function type(ref, text, submit) {
    await connect();
    await point(ref);
    await evaluate(`(() => { const el = document.querySelector('[data-cooper-ref="${Number(ref)}"]'); el.focus(); if (el.select) el.select(); else if (el.isContentEditable) document.execCommand("selectAll"); return true; })()`);
    await send("Input.insertText", { text: String(text ?? "") });
    if (submit) return press("Enter");
    await settle(150);
    return snapshot();
  }

  async function screenshot() {
    await connect();
    const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
    return { media: "image/jpeg", data: r.data };
  }

  function consoleText() {
    const fresh = B.log.slice(B.seen);
    B.seen = B.log.length;
    if (!fresh.length) return "No new console messages, errors or failed requests since the last check.";
    return fresh.map((x) => x.type + ": " + x.text).join("\n");
  }

  async function close() {
    reset();
    B.log = [];
    B.seen = 0;
    await invoke("browser_stop").catch(() => {});
    document.dispatchEvent(new CustomEvent("cooper:ai-browser", { detail: { running: false } }));
  }

  const isLocal = (url) => {
    try {
      const u = new URL(url);
      if (u.protocol === "file:" || url === "about:blank") return true;
      const h = u.hostname.replace(/^\[|\]$/g, "");
      return h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0";
    } catch (_) { return false; }
  };

  window.app.aiBrowser = {
    open,
    snapshot: async () => { await connect(); return snapshot(); },
    click,
    type,
    press,
    screenshot,
    console: consoleText,
    evaluate,
    close,
    url: () => B.url,
    running: () => !!(B.ws && B.ws.readyState === 1 && B.session),
    isLocal,
    KEYS: Object.keys(KEYS),
  };
})();
