import fs from "node:fs";
import path from "node:path";

export default [
  {
    name: "provider logos snapshot",
    async run(t) {
      const dir = process.env.COOPER_SHOT;
      if (!dir) t.skip("only for screenshots");
      if (process.env.COOPER_SHOT_BOTTOM) await t.page(() => { window.__shotBottom = true; return true; });
      const rect = await t.page(async () => {
        app.aiChat.open();
        [...document.querySelectorAll("#panel-ai button")].find((b) => /Models/.test(b.textContent))?.click();
        await __t.sleep(1200);
        if (window.__shotBottom) { const groq = document.querySelector('.ai-card[data-provider="groq"]'); groq?.scrollIntoView({ block: "start" }); await __t.sleep(300); }
        return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
      });
      const r = await t.app.insp.call("Page.snapshotRect", { ...rect, coordinateSystem: "Viewport" });
      fs.writeFileSync(path.join(dir, "logos.png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
    },
  },
];
