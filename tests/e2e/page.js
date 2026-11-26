window.__t = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function until(fn, ms = 15000, step = 80) {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      try {
        last = await fn();
        if (last) return last;
      } catch (_) {}
      await sleep(step);
    }
    return false;
  }

  const KEYCODES = { Enter: 13, Escape: 27, Tab: 9, Delete: 46, Backspace: 8, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Space: 32 };

  function key(init, target) {
    const k = init.key;
    let code = init.code;
    let keyCode = init.keyCode;
    if (!code) {
      if (/^[a-z]$/i.test(k)) code = "Key" + k.toUpperCase();
      else if (/^\d$/.test(k)) code = "Digit" + k;
      else code = k;
    }
    if (keyCode == null) {
      if (/^[a-z]$/i.test(k)) keyCode = k.toUpperCase().charCodeAt(0);
      else if (/^\d$/.test(k)) keyCode = 48 + Number(k);
      else if (/^F\d+$/.test(k)) keyCode = 111 + Number(k.slice(1));
      else keyCode = KEYCODES[k] || 0;
    }
    const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init, code, keyCode, which: keyCode });
    (target || document.activeElement || document.body).dispatchEvent(e);
    return e.defaultPrevented;
  }

  const shown = (id) => document.getElementById(id)?.style.display === "flex";

  async function answerConfirm(ok, ms = 4000) {
    if (!(await until(() => shown("custom-confirm-modal"), ms))) return null;
    const message = document.getElementById("custom-confirm-message").textContent;
    document.getElementById(ok ? "custom-confirm-ok" : "custom-confirm-cancel").click();
    await sleep(80);
    return message;
  }

  async function answerPrompt(value, ms = 4000) {
    if (!(await until(() => shown("custom-prompt-modal"), ms))) return null;
    const input = document.querySelector("#custom-prompt-modal input");
    input.value = value;
    input.dispatchEvent(new Event("input"));
    document.getElementById(value == null ? "custom-prompt-cancel" : "custom-prompt-ok").click();
    await sleep(80);
    return true;
  }

  function dismissDialogs() {
    const gs = document.getElementById("global-search-bar");
    if (gs && gs.style.display === "block") window.ui.toggleGlobalSearch();
    const trust = document.getElementById("trust-modal");
    if (trust) [...trust.querySelectorAll(".modal-btn")].find((b) => b.textContent === "Trust")?.click();
    if (shown("custom-confirm-modal")) document.getElementById("custom-confirm-cancel").click();
    if (shown("custom-prompt-modal")) document.getElementById("custom-prompt-cancel")?.click();
  }

  async function openFolder(path) {
    dismissDialogs();
    window.app.trust?.set?.(path, "trust");
    if (window.app.explorer.root() !== path) {
      for (const x of window.app.explorer.openPaths()) if (window.app.explorer.isDirty(x)) await window.app.explorer.close(x, { force: true });
    }
    const p = window.app.openFolder(path);
    await until(async () => { dismissDialogs(); return window.app.explorer.root() === path; }, 10000);
    await p;
    if (window.app.explorer.root() !== path) {
      const dirty = window.app.explorer.openPaths().filter((x) => window.app.explorer.isDirty(x));
      throw new Error("the folder did not open, still in " + window.app.explorer.root() + (dirty.length ? " with unsaved " + dirty.join(", ") : ""));
    }
    dismissDialogs();
    await sleep(300);
    return window.app.explorer.root();
  }

  async function closeAll() {
    for (const p of window.app.explorer.openPaths()) await window.app.explorer.close(p, { force: true });
    await sleep(100);
  }

  const toasts = () => [...document.querySelectorAll(".toast")].map((t) => t.textContent.replace(/×$/, ""));
  const lastToast = () => toasts().slice(-1)[0] || "";

  return { sleep, until, key, answerConfirm, answerPrompt, dismissDialogs, openFolder, closeAll, toasts, lastToast };
})();
true;
