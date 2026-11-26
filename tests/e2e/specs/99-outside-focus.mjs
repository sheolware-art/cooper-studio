import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
export default [{
  name: "while you type in the terminal, files that change outside Cooper open beside it without the terminal losing the keyboard even for a moment",
  async run(t) {
    const dir = t.dir("focusprobe", { "app.js": "const a = 1;\n", ".gitignore": "" });
    const g = (...a) => execFileSync("git", ["-c", "user.email=a@b", "-c", "user.name=t", ...a], { cwd: dir });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "start");
    await t.page(async (p) => {
      await __t.openFolder(p); await __t.closeAll(); app.updateConfig("followOutside", true); await app.openFile(p + "/app.js");
      if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
      window.__lost = [];
      document.addEventListener("focusout", (e) => { if (e.target?.id === "term-input") window.__lost.push({ to: e.relatedTarget ? (e.relatedTarget.id || e.relatedTarget.className || e.relatedTarget.tagName) : "none", stack: new Error().stack.split("\n").slice(1, 12).map((l) => l.replace(/tauri:\/\/localhost\//, "")).join(" <- ") }); }, true);
      return true;
    }, dir);
    await t.sleep(1000);
    const bad = [];
    for (let i = 0; i < 5; i++) {
      await t.page(() => { document.getElementById("term-input").focus(); window.__lost = []; return true; });
      fs.writeFileSync(path.join(dir, "f" + i + ".js"), "const x" + i + " = " + i + ";\n");
      const end = Date.now() + 4000;
      while (Date.now() < end && !(await t.page((p) => app.explorer.active() === p, dir + "/f" + i + ".js"))) await t.sleep(50);
      await t.sleep(600);
      const st = await t.page(() => ({ active: document.activeElement?.id || document.activeElement?.tagName, lost: window.__lost }));
      if (st.active !== "term-input" || st.lost.length) bad.push({ i, ...st });
    }
    t.eq(bad, [], "the terminal never loses the keyboard");
    await t.page(() => { app.updateConfig("followOutside", false); return true; });
  },
}];
