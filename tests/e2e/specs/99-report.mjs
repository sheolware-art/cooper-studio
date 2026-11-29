import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

export default [
  {
    name: "bug reports: errors go to a log file, Show log and Report a bug open from Settings, keys and the home folder are hidden, nothing is sent, and Open on GitHub waits until Cooper is published",
    async run(t) {
      const d = driver(t);
      await t.page(pageHelpers);
      await t.page(() => {
        setTimeout(() => { throw new Error("cooper-test-boom"); }, 0);
        console.error("failed with key sk-ant-abcdefghijklmnop0123 and AIzaSyA1234567890abcdefghijklmnopq");
        return true;
      });
      await t.sleep(800);
      const tail = await t.page(() => window.__TAURI__.core.invoke("app_log_tail", { lines: 50 }));
      t.ok(/cooper-test-boom/.test(tail.text), "a window error reaches the log file: " + tail.path);
      t.ok(fs.existsSync(tail.path), "the log file is on disk");
      const det = await t.page(() => app.report.details());
      t.ok(/^Cooper Studio \d/.test(det), "details start with the version");
      t.ok(/System: .*x86_64|System: .*aarch64/.test(det), "and name the system: " + det.split("\n")[1]);
      t.ok(/cooper-test-boom/.test(det), "recent errors are included");
      t.ok(!/sk-ant-abcdef|AIzaSyA123/.test(det) && /\[hidden key\]/.test(det), "API keys are hidden");
      t.ok(!det.includes(process.env.HOME + "/") || /~\//.test(det), "the home folder is shortened");
      t.eq(await t.page(() => app.report.published()), false, "a local build does not know the GitHub address yet");

      await t.page(async () => { const r = document.getElementById("right-panel"); if (!r.classList.contains("open") || r.dataset.view !== "settings") ui.togglePanel("settings"); await __t.sleep(300); document.getElementById("report-bug").scrollIntoView({ block: "center" }); return true; });
      await t.page(() => { document.getElementById("toast-stack")?.replaceChildren(); return true; });
      await d.left('document.getElementById("report-bug")');
      t.ok(await until(t, () => !!document.querySelector("#report-modal .report-text")), "Report a bug opens a form");
      t.eq(await t.page(() => document.activeElement?.classList.contains("report-title")), true, "the cursor is in the title");
      const form = await t.page(() => document.querySelector("#report-modal .report-text").value);
      t.ok(/What I did:/.test(form) && /Cooper Studio \d/.test(form), "it has a template and the details");
      await d.type("Crash when saving");
      await t.page(() => { window.__copied = []; window.__reportWrite = window.__reportWrite || navigator.clipboard.writeText; navigator.clipboard.writeText = async (x) => { window.__copied.push(x); }; return true; });
      await d.left('[...document.querySelectorAll("#report-modal .modal-btn")].find((b) => b.textContent === "Copy")');
      const copied = await t.page(() => { navigator.clipboard.writeText = window.__reportWrite; window.__reportWrite = null; return window.__copied[0] || ""; });
      t.ok(copied.startsWith("Crash when saving") && /What I did:/.test(copied), "Copy copies the title and the text");
      await d.left('[...document.querySelectorAll("#report-modal .modal-btn")].find((b) => b.textContent === "Open on GitHub")');
      t.ok(await until(t, () => /does not know where Cooper Studio is published/.test([...document.querySelectorAll(".toast")].map((x) => x.textContent).join(" "))), "Open on GitHub explains it is not published yet");
      await d.key("Escape");
      t.ok(await until(t, () => !document.getElementById("report-modal")), "Esc closes it");

      const seen = await until(t, () => { const b = document.getElementById("show-log"); const r = b.getBoundingClientRect(); const still = window.__showLogTop === r.top; window.__showLogTop = r.top; document.getElementById("toast-stack")?.replaceChildren(); if (r.top >= 0 && r.bottom <= innerHeight) return still && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); b.scrollIntoView({ block: "center", behavior: "instant" }); return false; }, null, 6000);
      t.ok(seen, "Show log is in view");
      await d.left('document.getElementById("show-log")');
      t.ok(await until(t, () => /cooper-test-boom/.test(document.querySelector("#report-modal .report-log")?.textContent || "")), "Show log shows the log: " + JSON.stringify(await t.page(() => ({ modal: !!document.getElementById("report-modal"), log: (document.querySelector("#report-modal .report-log")?.textContent || "").slice(-300), btn: document.getElementById("show-log")?.getBoundingClientRect().top, panel: document.getElementById("right-panel").dataset.view }))));
      await d.left('[...document.querySelectorAll("#report-modal .modal-btn")].find((b) => b.textContent === "Close")');
      t.ok(await until(t, () => !document.getElementById("report-modal")), "Close closes it");
      t.ok(await t.page(() => ["help.reportBug", "help.showLog", "help.copyDetails"].every((id) => app.commands.all().some((c) => c.id === id))), "the palette has the three commands");
      await t.page(() => { ui.togglePanel("settings"); return true; });
    },
  },
];
