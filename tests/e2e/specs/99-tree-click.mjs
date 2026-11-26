import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function shot(t, name) {
  const dir = process.env.COOPER_SHOT;
  if (!dir) return;
  const r = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 620, height: 420, coordinateSystem: "Viewport" }).catch(() => null);
  if (r?.dataURL) fs.writeFileSync(path.join(dir, name + (process.env.COOPER_SHOT_TAG || "") + ".png"), Buffer.from(String(r.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
}

const looks = () => [...document.querySelectorAll("#file-tree .file-item")].map((x) => {
  const c = getComputedStyle(x);
  return { name: x.dataset.path.split("/").pop(), cls: x.className.replace("file-item", "").trim(), shadow: c.boxShadow };
});

export default [
  {
    name: "clicking a file in the tree with a real mouse leaves it looking pressed, and clicking another file moves the pressed look",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("tree-click", { "alpha.js": "1\n", "beta.js": "2\n", "gamma.js": "3\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer"); return true; }, dir);
      await t.sleep(500);
      const row = (name) => '[...document.querySelectorAll("#file-tree .file-item")].find((x) => x.dataset.path.endsWith("/' + name + '"))';
      const pressed = (r) => !!r && r.shadow !== "none" && /inset/.test(r.shadow) && !/rgba\(\d+, \d+, \d+, 0\.55\) 2px 0px 0px 0px inset/.test(r.shadow);

      await d.left(row("beta.js"));
      await t.sleep(400);
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await t.sleep(400);
      await shot(t, "click-beta");
      let all = await t.page("(" + looks.toString() + ")()");
      console.log("    AFTER CLICK " + JSON.stringify(all));
      const beta = all.find((r) => r.name === "beta.js");
      t.ok(/active/.test(beta.cls), "beta.js is the open file: " + JSON.stringify(beta));
      t.ok(pressed(beta), "beta.js looks pressed after a real click: " + JSON.stringify(beta));
      t.ok(all.filter((r) => r.name !== "beta.js").every((r) => r.shadow === "none"), "the other rows are flat");

      await d.left(row("gamma.js"));
      await t.sleep(400);
      await d.hover('document.querySelector(".editor-group.is-focused .view-lines")');
      await t.sleep(300);
      await shot(t, "click-gamma");
      all = await t.page("(" + looks.toString() + ")()");
      console.log("    AFTER SECOND CLICK " + JSON.stringify(all));
      t.ok(pressed(all.find((r) => r.name === "gamma.js")), "gamma.js is pressed now");
      t.eq(all.find((r) => r.name === "beta.js").shadow, "none", "and beta.js is flat again");
      await t.page(() => __t.closeAll());
    },
  },
];
