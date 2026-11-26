import { pageHelpers, realMouse } from "../realmouse.mjs";

export default [
  {
    name: "dragging the terminal keeps the newest output line in view on every frame, growing and shrinking, and the preview says when a dev server stops",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const dir = t.dir("feel", { "a.js": "1\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); await app.openFile(p + "/a.js"); if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal(); return true; }, dir);
      await t.sleep(600);
      await t.page(() => { window.app.runCommand("for i in $(seq 1 300); do echo \"line $i of the build output\"; done; echo LAST-LINE-HERE"); return true; });
      for (let i = 0; i < 40; i++) { await t.sleep(400); if (i > 2 && !(await t.page(() => !!document.querySelector("#term-tabs .term-tab.busy")))) break; }
      await t.sleep(800);
      await t.page(() => {
        window.__seen = [];
        const out = document.getElementById("output-content");
        const tick = () => {
          const last = [...out.querySelectorAll(".log-line")].reverse().find((x) => x.textContent.includes("LAST-LINE-HERE"));
          if (last && document.body.classList.contains("is-resizing")) {
            const a = out.getBoundingClientRect(); const b = last.getBoundingClientRect();
            window.__seen.push(b.bottom <= a.bottom + 2 && b.top >= a.top - 2 ? 1 : 0);
          }
          window.__raf = requestAnimationFrame(tick);
        };
        window.__raf = requestAnimationFrame(tick);
        return true;
      });
      const box = await t.page(() => { const r = document.getElementById("terminal-resizer").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2, dpr: devicePixelRatio }; });
      const m = realMouse(t);
      const px = (v) => Math.round(v * box.dpr);
      m.x("mousemove", px(box.x), px(box.y));
      await t.sleep(150);
      m.x("mousedown", 1);
      await t.sleep(80);
      for (let i = 1; i <= 50; i++) { m.x("mousemove", px(box.x), px(box.y + i * 4)); await t.sleep(16); }
      for (let i = 1; i <= 80; i++) { m.x("mousemove", px(box.x), px(box.y + 200 - i * 5)); await t.sleep(16); }
      await t.sleep(150);
      m.x("mouseup", 1);
      await t.sleep(500);
      const r = await t.page(() => { cancelAnimationFrame(window.__raf); const s = window.__seen; return { frames: s.length, visible: s.filter(Boolean).length }; });
      t.ok(r.frames > 20, "the drag ran over many frames: " + r.frames);
      t.eq(r.visible, r.frames, "the last line was visible in " + r.visible + " of " + r.frames + " frames");
      const h = await t.page(() => ({ inline: document.getElementById("bottom-panel").style.height, saved: getComputedStyle(document.documentElement).getPropertyValue("--term-h").trim() }));
      t.eq(h.inline, "", "after the drag the panel goes back to the saved size rule");
      t.ok(/px$/.test(h.saved), "and the new height is kept: " + h.saved);

      await t.page(() => { window.app.devServer = "http://127.0.0.1:9"; const f = document.getElementById("live-preview-frame"); f.style.display = "block"; f.removeAttribute("sandbox"); f.setAttribute("src", "http://127.0.0.1:9"); return true; });
      await t.page(() => window.ui.checkDevServer().then(() => true), null, 20000);
      t.eq(await t.page(() => ({ dev: window.app.devServer, stopped: (document.getElementById("live-preview-frame").srcdoc || "").includes("The server stopped") })), { dev: null, stopped: true }, "a dead dev server is noticed and the preview says it stopped");
      await t.page(() => { window.ui.toggleLivePreview(); return true; });
    },
  },
];
