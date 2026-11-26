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
    name: "restricted mode with a real mouse: a new folder asks first, restricted mode keeps project code from running and the AI asks, the status bar trusts it later, a trusted parent covers its projects, and the choice is remembered",
    async run(t) {
      const d = driver(t);
      const parent = path.dirname(t.dir("trust-a", { "package.json": JSON.stringify({ name: "a", scripts: { dev: "echo ran > ran.txt" } }), "a.js": "const x = 1;\n" }));
      const a = path.join(parent, "trust-trust-a");
      const b = t.dir("trust-b", { "b.txt": "b\n" });
      await t.page(pageHelpers);
      await t.page((p) => { const s = JSON.parse(localStorage.getItem("cooper.trust") || "{}"); s.folders = (s.folders || []).filter((x) => !x.includes("trust-trust")); s.parents = []; s.restricted = []; localStorage.setItem("cooper.trust", JSON.stringify(s)); app.updateConfig("trustAsk", true); app.updateConfig("aiMode", "full"); window.__open = app.openFolder(p); return true; }, a);
      t.ok(await until(t, () => !!document.getElementById("trust-modal")), "opening a new folder asks first");
      const buttons = await t.page(() => [...document.querySelectorAll("#trust-modal .modal-btn")].map((x) => x.textContent));
      t.eq(buttons.length, 3, "three choices: " + JSON.stringify(buttons));
      t.ok(await until(t, () => document.activeElement?.textContent === "Trust"), "Trust has the focus");
      await d.left('[...document.querySelectorAll("#trust-modal .modal-btn")].find((x) => x.textContent === "Restricted mode")');
      t.ok(await until(t, () => app.explorer.root()?.endsWith("trust-trust-a") && !document.getElementById("trust-modal")), "the folder opens in restricted mode");
      t.eq(await t.page(() => app.trust.ok()), false);
      t.ok(await until(t, () => getComputedStyle(document.getElementById("status-trust")).display !== "none"), "the status bar says Restricted");
      t.eq(await t.page(() => app.aiChat.permMode()), "ask", "the AI asks before every change, even in Full control");
      t.eq(await t.page(() => app.config.aiMode), "full", "the AI mode setting itself is kept");
      await t.page((p) => app.openFile(p), path.join(a, "a.js"));
      await t.sleep(800);
      t.eq(await t.page(() => app.lsp.clients().length), 0, "no language server starts");
      await d.left('document.getElementById("btn-start-project")');
      t.ok(await until(t, () => /Restricted mode/.test(document.querySelector("#trust-modal .modal-header")?.textContent || "")), "Start asks to trust first");
      await d.left('[...document.querySelectorAll("#trust-modal .modal-btn")].find((x) => x.textContent === "Cancel")');
      await t.sleep(1500);
      t.ok(!fs.existsSync(path.join(a, "ran.txt")), "Cancel runs nothing");
      await d.left('document.getElementById("status-trust")');
      t.ok(await until(t, () => !!document.getElementById("trust-modal")), "the status bar item asks");
      await d.left('[...document.querySelectorAll("#trust-modal .modal-btn")].find((x) => x.textContent === "Trust")');
      t.ok(await until(t, () => app.trust.ok() && getComputedStyle(document.getElementById("status-trust")).display === "none"), "trusting clears restricted mode");
      t.eq(await t.page(() => app.aiChat.permMode()), "full", "and the AI is back to its own mode");
      await d.left('document.getElementById("btn-start-project")');
      const end = Date.now() + 15000;
      while (Date.now() < end && !fs.existsSync(path.join(a, "ran.txt"))) await t.sleep(200);
      t.ok(fs.existsSync(path.join(a, "ran.txt")), "now Start runs the project");

      await t.page((p) => { window.__open = app.openFolder(p); return true; }, b);
      t.ok(await until(t, () => !!document.getElementById("trust-modal")), "another new folder asks again");
      await d.left('[...document.querySelectorAll("#trust-modal .modal-btn")].find((x) => x.textContent.startsWith("Trust everything in"))');
      t.ok(await until(t, () => app.explorer.root()?.endsWith("trust-b") && app.trust.ok()), "trusting the parent opens it trusted");
      t.eq(await t.page((p) => app.trust.trusted(p + "/someday-new-project"), path.dirname(b)), true, "and covers new projects next to it");
      await t.page((p) => { window.__open = app.openFolder(p); return true; }, a);
      await t.sleep(600);
      t.eq(await t.page(() => !!document.getElementById("trust-modal")), false, "a folder chosen before is not asked again");

      await t.page(() => { app.updateConfig("trustAsk", false); return true; });
      t.eq(await t.page(() => app.trust.trusted("/somewhere/never/seen")), true, "turning the setting off trusts every folder");
      await t.page(() => { app.updateConfig("trustAsk", false); app.updateConfig("aiMode", "ask"); return true; });
      await t.page(() => __t.closeAll());
    },
  },
];
