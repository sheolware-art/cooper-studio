import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "the Work with AI button shows the AI sparkles and the empty chat shows a line drawing of the Cooper hen",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("ai-hen", { "a.js": "1\n" });
      await t.page(pageHelpers);
      await t.page(async ({ dir, key }) => {
        await __t.openFolder(dir);
        if (!(await app.ai.keyStatus("claude")).set) await app.ai.setKey("claude", key);
        app.ai.setProvider("claude");
        app.aiConnect.close();
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        return true;
      }, { dir, key: t.ai.key });
      const btn = await t.page(() => { const m = document.querySelector('#btn-ai [data-icon="sparkles"] svg'); const r = m?.getBoundingClientRect(); const p = m?.querySelector("path"); return m ? { w: Math.round(r.width), h: Math.round(r.height), stroke: getComputedStyle(p).stroke, fill: getComputedStyle(p).fill, atom: !!document.querySelector('#btn-ai [data-icon="atom"]') } : null; });
      t.ok(btn && btn.w >= 12 && btn.h >= 12 && btn.fill === "none" && !btn.atom, "Work with AI shows the sparkles: " + JSON.stringify(btn));
      await d.left('document.getElementById("btn-ai")');
      await t.page(() => { app.aiChat.newChat(true); return true; });
      await t.sleep(600);
      const empty = await t.page(() => { const m = document.querySelector("#panel-ai .ai-empty .ai-empty-hen svg"); return m ? { w: Math.round(m.getBoundingClientRect().width), fill: getComputedStyle(m.querySelector("path")).fill } : null; });
      t.ok(empty && empty.w >= 28 && empty.fill === "none", "the empty chat shows the line hen: " + JSON.stringify(empty));
      if (process.env.COOPER_SHOT) {
        const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 1866, height: 1111, coordinateSystem: "Viewport" });
        fs.writeFileSync(path.join(process.env.COOPER_SHOT, "ai-hen.png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
      }
      await t.page(() => { ui.togglePanel("ai"); return true; });
    },
  },
];
