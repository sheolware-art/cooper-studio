import { driver, pageHelpers } from "../realmouse.mjs";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGElEQVR4nGP4b2BAEmIY1TAaSgbDNmkAAGmWXxDtlntaAAAAAElFTkSuQmCC";

async function until(t, fn, ms = 10000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

async function runAndWait(t, line, mark) {
  await t.page((line) => { window.app.runCommand(line); return true; }, line);
  return until(t, (mark) => {
    const busy = !!document.querySelector("#term-tabs .term-tab.busy");
    const text = document.getElementById("output-content").textContent;
    return !busy && text.includes(mark) ? text : null;
  }, 15000, mark);
}

function spyClipboard() {
  window.__clip = [];
  window.__clipIn = "";
  const cb = navigator.clipboard;
  if (!window.__clipReal) {
    window.__clipReal = { write: cb.writeText, read: cb.readText, open: window.__TAURI__.shell.open };
    cb.writeText = async (text) => { window.__clip.push(String(text)); };
    cb.readText = async () => window.__clipIn;
  }
  return true;
}

function restoreSpies() {
  const real = window.__clipReal;
  if (real) {
    navigator.clipboard.writeText = real.write;
    navigator.clipboard.readText = real.read;
    window.__TAURI__.shell.open = real.open;
    window.__clipReal = null;
    window.__openSpy = false;
  }
  app.updateConfig("termCopyOnSelect", false);
  app.updateConfig("termClipboardWrite", true);
  app.splitTerminal(false);
  return true;
}

export default [
  {
    name: "terminal extras: OSC 8 links open web pages and files, programs can copy to the clipboard and send notifications, and pictures stay in the card",
    async run(t) {
      try { await this.body(t); } finally { await t.page(restoreSpies); }
    },
    async body(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("term-extras", { "a.js": "const one = 1;\nconst two = 2;\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        app.splitTerminal(false);
        app.updateConfig("termClipboardWrite", true);
        app.updateConfig("termProgramNotify", true);
        app.updateConfig("termImages", true);
        if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
        return true;
      }, dir);
      await t.page(spyClipboard);
      await t.sleep(2500);

      const opened = [];
      await t.page(() => { window.__opened = []; const sh = window.__TAURI__.shell; if (!window.__openSpy) { window.__openSpy = true; sh.open = async (u) => { window.__opened.push(u); }; } return true; });
      await runAndWait(t, "printf '\\033]8;;https://example.com/docs\\033\\\\Example Docs\\033]8;;\\033\\\\ and \\033]8;;file://" + dir + "/a.js#L2\\033\\\\the source\\033]8;;\\033\\\\ OSC8-DONE\\n'", "OSC8-DONE");
      const links = await t.page(() => [...document.querySelectorAll("#output-content .log-url")].map((x) => [x.textContent, x.dataset.url]));
      t.ok(links.some(([a, b]) => a === "Example Docs" && b === "https://example.com/docs"), "a web link: " + JSON.stringify(links));
      t.ok(links.some(([a, b]) => a === "the source" && b.startsWith("file://") && b.endsWith("/a.js#L2")), "a file link: " + JSON.stringify(links));
      await d.left('[...document.querySelectorAll("#output-content .log-url")].find((x) => x.textContent === "Example Docs")');
      opened.push(...(await t.page(() => window.__opened.slice())));
      t.eq(opened, ["https://example.com/docs"], "the web link opens in the browser");
      await d.left('[...document.querySelectorAll("#output-content .log-url")].find((x) => x.textContent === "the source")');
      t.ok(await until(t, (p) => app.explorer.openPaths().includes(p), 5000, dir + "/a.js"), "the file link opens the file in the editor");
      await t.page(() => { window.__opened = []; return true; });
      await t.page((dir) => { app.explorer.closeAll?.(); return true; }, dir);

      await runAndWait(t, "printf '\\033]52;c;%s\\a' \"$(printf 'copied from vim' | base64)\"; printf '\\033]52;c;?\\a'; echo CLIP-DONE", "CLIP-DONE");
      t.eq(await t.page(() => window.__clip.slice()), ["copied from vim"], "OSC 52 puts the text on the clipboard and a ? query gets nothing");
      await t.page(() => { app.updateConfig("termClipboardWrite", false); window.__clip = []; return true; });
      await runAndWait(t, "printf '\\033]52;c;%s\\a' \"$(printf 'not allowed' | base64)\"; echo CLIP-OFF", "CLIP-OFF");
      t.eq(await t.page(() => window.__clip.slice()), [], "with the setting off nothing is copied");
      await t.page(() => { app.updateConfig("termClipboardWrite", true); return true; });

      await runAndWait(t, "printf '\\033]777;notify;Build;All tests passed\\a'; printf '\\033]9;4;1;50\\a'; echo NOTE-DONE", "NOTE-DONE");
      const toasts = await t.page(() => __t.toasts());
      t.ok(toasts.some((x) => /Build · All tests passed/.test(x)), "OSC 777 shows the message: " + JSON.stringify(toasts));
      t.ok(!toasts.some((x) => /^4;1;50/.test(x) || /· 4;1;50/.test(x)), "an OSC 9;4 progress report is not a notification");
      await runAndWait(t, "printf '\\033]9;Download finished\\a'; echo NOTE9-DONE", "NOTE9-DONE");
      t.ok((await t.page(() => __t.toasts())).some((x) => /Download finished/.test(x)), "OSC 9 shows the message");

      await runAndWait(t, "printf 'before-pic\\n\\033]1337;File=name=cmVkLnBuZw==;inline=1;size=81;width=16px;height=16px:" + PNG + "\\a\\nafter-pic IIP-DONE\\n'", "IIP-DONE");
      const iip = await until(t, () => {
        const cards = [...document.querySelectorAll("#output-content .term-card")];
        const card = cards[cards.length - 1];
        const img = card?.querySelector(".log-image img");
        if (!img || !img.complete) return null;
        const text = card.querySelector(".term-card-body").innerText;
        return { w: img.naturalWidth, h: img.naturalHeight, before: text.indexOf("before-pic"), after: text.indexOf("after-pic"), order: [...card.querySelectorAll(".log-line")].map((l) => l.classList.contains("log-image") ? "IMG" : l.textContent.trim()).filter(Boolean) };
      }, 10000);
      t.ok(iip && iip.w === 16 && iip.h === 16, "an iTerm2 inline image stays in the card: " + JSON.stringify(iip));
      t.ok(iip.order.indexOf("IMG") > iip.order.indexOf("before-pic") && iip.order.indexOf("IMG") < iip.order.findIndex((x) => x.includes("after-pic")), "in its place between the lines: " + JSON.stringify(iip.order));

      await runAndWait(t, "printf '\\033Pq\"1;1;12;12#0;2;0;80;0#0!12~-!12~\\033\\\\\\nSIXEL-DONE\\n'", "SIXEL-DONE");
      const six = await until(t, () => {
        const cards = [...document.querySelectorAll("#output-content .term-card")];
        const img = cards[cards.length - 1]?.querySelector(".log-image img");
        return img && img.complete && img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null;
      }, 10000);
      t.ok(six && six.w >= 12 && six.h >= 6, "a Sixel picture stays in the card: " + JSON.stringify(six));
    },
  },
  {
    name: "terminal extras: copy on select and middle-click paste, and typing in every split terminal at once",
    async run(t) {
      try { await this.body(t); } finally { await t.page(restoreSpies); }
    },
    async body(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const dir = t.dir("term-cast", { "a.txt": "x\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        app.splitTerminal(false);
        if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
        return true;
      }, dir);
      await t.page(spyClipboard);
      await t.sleep(2000);
      await t.page(() => { window.ui.clearOutput(); return true; });
      await t.sleep(300);
      await runAndWait(t, "echo SELECTMEPLEASE", "SELECTMEPLEASE");
      await t.sleep(800);

      await t.page(() => { app.updateConfig("termCopyOnSelect", false); window.__clip = []; return true; });
      await d.double('[...document.querySelectorAll("#output-content .log-line")].find((x) => x.textContent.trim() === "SELECTMEPLEASE")');
      t.eq(await t.page(() => window.__clip.slice()), [], "with the setting off a selection is not copied");
      await t.page(() => { app.updateConfig("termCopyOnSelect", true); window.__clip = []; window.getSelection().removeAllRanges(); return true; });
      await d.double('[...document.querySelectorAll("#output-content .log-line")].find((x) => x.textContent.trim() === "SELECTMEPLEASE")');
      const copied = await until(t, () => window.__clip.length ? window.__clip.slice() : null, 3000);
      t.ok(copied && copied.some((x) => x.includes("SELECTMEPLEASE")), "a double-click selection goes to the clipboard: " + JSON.stringify(copied));
      await t.page(() => { window.__clipIn = "echo pasted-by-middle"; const i = document.getElementById("term-input"); i.value = ""; return true; });
      await d.middle('document.getElementById("term-input")');
      t.ok(await until(t, () => document.getElementById("term-input").value === "echo pasted-by-middle", 3000), "the middle button pastes into the command line: " + JSON.stringify(await t.page(() => document.getElementById("term-input").value)));
      await t.page(() => { document.getElementById("term-input").value = ""; app.updateConfig("termCopyOnSelect", false); return true; });

      await d.left('document.querySelector("#term-tabs .term-tab-split")');
      await t.sleep(1500);
      const shown = () => t.page(() => [...document.querySelectorAll("#output-content > .term-view")].filter((v) => v.style.display !== "none").map((v) => v.textContent));
      t.eq((await shown()).length, 2, "two terminals side by side");
      t.ok(await t.page(() => !!document.querySelector("#term-tabs .term-tab-cast")), "the split shows the broadcast button");
      await d.left('document.querySelector("#term-tabs .term-tab-cast")');
      await t.sleep(300);
      t.ok(await t.page(() => document.querySelector("#term-tabs .term-tab-cast").classList.contains("is-on") && document.getElementById("output-content").classList.contains("is-cast")), "broadcast is on and the panes show it");
      await d.left('document.getElementById("term-input")');
      await d.type("echo cast-to-$((40+2))");
      await d.key("Return");
      const both = await until(t, () => {
        const v = [...document.querySelectorAll("#output-content > .term-view")].filter((x) => x.style.display !== "none").map((x) => x.textContent);
        return v.length === 2 && v.every((x) => x.includes("cast-to-42")) ? v.length : null;
      }, 12000);
      t.eq(both, 2, "the command ran in both terminals");
      await d.left('document.querySelector("#term-tabs .term-tab-cast")');
      await t.sleep(300);
      await d.left('document.getElementById("term-input")');
      await d.type("echo only-one-$((1+1))");
      await d.key("Return");
      await t.sleep(2500);
      const after = await shown();
      t.eq(after.filter((x) => x.includes("only-one-2")).length, 1, "with broadcast off only the active terminal gets it");
      await d.left('document.querySelector("#term-tabs .term-tab-join")');
      await t.sleep(300);
      t.ok(await t.page(() => !document.getElementById("output-content").classList.contains("is-cast")), "joining ends broadcast");
    },
  },
];
