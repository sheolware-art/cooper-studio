import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

export default [
  {
    name: "Scripts menu: a command you added shows with its remove button at the right edge, the button removes only that command, and the project's scripts stay",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("scripts-menu", { "package.json": JSON.stringify({ name: "s", scripts: { start: "node a.js", build: "echo build", test: "echo test", lint: "echo lint" } }), "a.js": "1\n" });
      await t.page(pageHelpers);
      await t.page(async (p) => { await __t.openFolder(p); await __t.closeAll(); if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer"); return true; }, dir);
      await t.sleep(500);
      await d.left('document.getElementById("btn-start-pick")');
      t.ok(await t.page(() => !!document.querySelector("#start-menu")), "the Scripts menu opens");
      await d.left('[...document.querySelectorAll("#start-menu .menu-item")].find((x) => /Add a command/.test(x.textContent))');
      t.ok(await t.page(() => document.getElementById("custom-prompt-modal")?.style.display === "flex"), "Add a command asks for it");
      await d.type("echo my-own-command");
      await d.key("Return");
      await t.sleep(400);
      if (!(await t.page(() => !!document.querySelector("#start-menu")))) await d.left('document.getElementById("btn-start-pick")');
      const r = await t.page(() => {
        const row = [...document.querySelectorAll("#start-menu .menu-item")].find((x) => x.textContent.includes("echo my-own-command"));
        const del = row?.querySelector(".start-del");
        if (!row || !del) return null;
        const a = row.getBoundingClientRect(); const b = del.getBoundingClientRect();
        return { rowRight: Math.round(a.right), delRight: Math.round(b.right), delLeft: Math.round(b.left), rowLeft: Math.round(a.left), items: [...document.querySelectorAll("#start-menu .menu-item")].map((x) => x.textContent.trim()) };
      });
      if (process.env.COOPER_SHOT) {
        const s = await t.app.insp.call("Page.snapshotRect", { x: 0, y: 0, width: 700, height: 900, coordinateSystem: "Viewport" });
        fs.writeFileSync(path.join(process.env.COOPER_SHOT, "scripts-menu.png"), Buffer.from(String(s.dataURL).replace(/^data:image\/png;base64,/, ""), "base64"));
      }
      t.ok(r, "the added command is listed with a remove button");
      t.ok(r.rowRight - r.delRight <= 14, "the remove button sits at the right edge: " + JSON.stringify(r));
      t.ok(["build", "test", "lint"].every((s) => r.items.some((i) => i.includes(s))), "the project's scripts are listed: " + JSON.stringify(r.items));
      await d.left('[...document.querySelectorAll("#start-menu .menu-item")].find((x) => x.textContent.includes("echo my-own-command")).querySelector(".start-del")');
      await t.sleep(300);
      const after = await t.page(() => [...document.querySelectorAll("#start-menu .menu-item")].map((x) => x.textContent.trim()));
      t.ok(!after.some((i) => i.includes("echo my-own-command")) && ["build", "test", "lint"].every((s) => after.some((i) => i.includes(s))), "remove takes out only that command: " + JSON.stringify(after));
      await d.key("Escape");
    },
  },
];
