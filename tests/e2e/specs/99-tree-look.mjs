import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "file tree rows: the open file keeps its pressed-button look, while hover, selected rows and files the AI touched only change their text colour",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("tree-look", { "alpha.js": "1\n", "beta.js": "2\n", "gamma.js": "3\n", "delta.js": "4\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer"); await app.openFile(p + "/beta.js"); return true; }, dir);
      await t.sleep(400);
      const row = (name) => '[...document.querySelectorAll("#file-tree .file-item")].find((x) => x.dataset.path.endsWith("/' + name + '"))';
      await t.page((sel) => { eval(sel).classList.add("selected"); return true; }, row("delta.js"));
      await t.page((p) => { app.aiLive.done(p + "/gamma.js", { kind: "edited", keepLive: true, markOnly: true }); return true; }, dir);
      await d.hover(row("alpha.js"));
      await t.sleep(400);
      const look = await t.page(() => [...document.querySelectorAll("#file-tree .file-item")].map((x) => {
        const c = getComputedStyle(x);
        const l = getComputedStyle(x.querySelector(".file-label"));
        return { name: x.dataset.path.split("/").pop(), state: [x.matches(":hover") && "hover", x.classList.contains("active") && "active", x.classList.contains("selected") && "selected"].filter(Boolean).join(","), bg: c.backgroundColor, img: c.backgroundImage, shadow: c.boxShadow, color: l.color };
      }));
      for (const r of look) {
        if (r.state.includes("active")) { t.ok(r.shadow !== "none", "the open file keeps its pressed-button look: " + JSON.stringify(r)); continue; }
        t.ok(/rgba\(0, 0, 0, 0\)|transparent/.test(r.bg) && r.img === "none" && r.shadow === "none", r.name + " (" + (r.state || "plain") + ") has no background or shadow: " + JSON.stringify(r));
      }
      const by = Object.fromEntries(look.map((r) => [r.name, r]));
      t.ok(by["alpha.js"].state.includes("hover"), "alpha.js is hovered: " + by["alpha.js"].state);
      t.ok(new Set([by["alpha.js"].color, by["beta.js"].color, by["gamma.js"].color]).size === 3, "hover, open file and AI-touched rows differ by text colour: " + JSON.stringify([by["alpha.js"].color, by["beta.js"].color, by["gamma.js"].color]));
      t.ok(by["beta.js"].state.includes("active"), "beta.js is the open file: " + JSON.stringify({ look, active: await t.page(() => app.explorer.active()) }));
      if (process.env.COOPER_SHOT) {
        const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 520, height: 520, coordinateSystem: "Viewport" });
        fs.writeFileSync(path.join(process.env.COOPER_SHOT, "tree-look.png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
      }
      await t.page(() => __t.closeAll());
    },
  },
];
