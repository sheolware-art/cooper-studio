import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 6000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

const act = (label) => '[...document.querySelectorAll("#welcome .welcome-act")].find((b) => b.offsetParent && b.querySelector(".welcome-act-label")?.textContent.trim() === ' + JSON.stringify(label) + ')';

export default [
  {
    name: "welcome screen with a real mouse: Open folder, Clone a repository, Work with AI and a recent project each do their job, and the shortcut hints match the real keys",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const d = driver(t);
      if (!d) t.skip("needs the real mouse (run with --headless)");
      const first = t.dir("welcome-first", { "one.txt": "1\n" });
      const second = t.dir("welcome-second", { "two.txt": "2\n" });
      await t.page(pageHelpers);
      await t.page(async ({ first, second }) => {
        await __t.openFolder(first);
        await __t.openFolder(second);
        await __t.closeAll();
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        window.__calls = [];
        window.__realOpen = window.app.openFolder;
        window.app.openFolder = (p) => { window.__calls.push("open:" + (p || "")); return p ? window.__realOpen(p) : Promise.resolve(null); };
        return true;
      }, { first, second });
      try {
        t.ok(await until(t, () => !!document.getElementById("welcome")?.offsetParent), "the welcome screen shows with nothing open");
        const keys = await t.page(() => [...document.querySelectorAll("#welcome .welcome-act")].filter((b) => b.offsetParent && !b.classList.contains("welcome-recent")).map((b) => [b.querySelector(".welcome-act-label").textContent.trim(), (b.querySelector(".welcome-act-key, kbd")?.textContent || "").trim()]));
        t.eq(keys, [["New file", "Ctrl+N"], ["Open folder", "Ctrl+O"], ["Clone a repository", ""], ["Work with AI", "Ctrl+J"]], "four start actions with their keys");
        const rebound = await t.page(() => {
          app.keys.set("file.new", ["Ctrl+Alt+N"]);
          const now = [...document.querySelectorAll("#welcome kbd")].map((k) => k.textContent.trim());
          app.keys.reset("file.new");
          const back = [...document.querySelectorAll("#welcome kbd")].map((k) => k.textContent.trim());
          return { now, back };
        });
        t.ok(rebound.now.includes("Ctrl+Alt+N") && rebound.back.includes("Ctrl+N"), "a changed shortcut shows on the welcome screen at once: " + JSON.stringify(rebound));

        await d.left(act("Open folder"));
        t.ok(await until(t, () => window.__calls.includes("open:"), 3000), "Open folder asks for a folder: " + JSON.stringify(await t.page(() => window.__calls)));

        await d.left(act("Work with AI"));
        t.ok(await until(t, () => document.getElementById("right-panel").classList.contains("open") && document.getElementById("right-panel").dataset.view === "ai", 3000), "Work with AI opens the AI panel");
        await t.page(() => { const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel("ai"); return true; });
        await t.sleep(300);

        await d.left(act("Clone a repository"));
        t.ok(await until(t, () => !!document.querySelector(".gh-modal")?.offsetParent || /GitHub|sign in|token/i.test(__t.toasts().slice(-1)[0] || ""), 4000), "Clone a repository opens the GitHub clone dialog or says what it needs: " + JSON.stringify(await t.page(() => ({ modal: !!document.querySelector(".gh-modal"), toast: __t.toasts().slice(-1) }))));
        await d.key("Escape");
        await t.page(() => { document.querySelectorAll(".gh-modal").forEach((m) => m.closest(".modal-overlay")?.remove?.()); return true; });
        await t.sleep(300);

        const recent = await t.page(() => [...document.querySelectorAll("#welcome .welcome-recent")].filter((b) => b.offsetParent).map((b) => b.title));
        t.ok(recent.includes(first), "the first project is in Recent: " + JSON.stringify(recent));
        await d.left('[...document.querySelectorAll("#welcome .welcome-recent")].find((b) => b.offsetParent && b.title === ' + JSON.stringify(first) + ')');
        t.ok(await until(t, (p) => app.explorer.root() === p, 6000, first), "a recent project opens when clicked: " + (await t.page(() => app.explorer.root())));
      } finally {
        await t.page(() => { if (window.__realOpen) { window.app.openFolder = window.__realOpen; window.__realOpen = null; } return true; });
      }
    },
  },
];
