import fs from "node:fs";
import path from "node:path";

const CACHY = "/usr/share/cachyos-zsh-config/cachyos-config.zsh";

export default [
  {
    name: "a zsh set up with Powerlevel10k but never configured (as on CachyOS) does not show its setup wizard in Cooper's terminal, and npm-style commands run",
    needs: ["zsh"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const home = path.join(path.dirname(t.downloads), "home");
      const rc = path.join(home, ".zshrc");
      const p10k = "/usr/share/zsh-theme-powerlevel10k/powerlevel10k.zsh-theme";
      if (!fs.existsSync(CACHY) && !fs.existsSync(p10k)) t.skip("Powerlevel10k is not installed here");
      const saved = fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : null;
      fs.writeFileSync(rc, fs.existsSync(CACHY) ? "source " + CACHY + "\n" : "source " + p10k + "\n");
      try { fs.rmSync(path.join(home, ".p10k.zsh"), { force: true }); } catch (_) {}
      const dir = t.dir("zsh-wizard", { "package.json": JSON.stringify({ name: "w", scripts: { start: "echo started-ok" } }) });
      try {
        const r = await t.page(async (dir) => {
          const out = {};
          const before = app.config.shell;
          app.updateConfig("shell", "zsh");
          try {
            await __t.openFolder(dir);
            if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
            await __t.sleep(300);
            window.app.terminalKeys("new");
            await __t.sleep(2500);
            out.screen = document.getElementById("output-content").innerText.slice(-800);
            window.app.runCommand("echo SHELL-IS-$ZSH_NAME; echo first-command-ok && npm --version >/dev/null && echo npm-ok");
            await __t.until(() => !document.querySelector("#term-tabs .term-tab.busy") && /^first-command-ok$/m.test(document.getElementById("output-content").innerText), 30000).catch(() => {});
            out.text = document.getElementById("output-content").innerText.slice(-1500);
            window.app.runCommand("npm start");
            await __t.until(() => /^started-ok$/m.test(document.getElementById("output-content").innerText), 30000).catch(() => {});
            out.text2 = document.getElementById("output-content").innerText.slice(-600);
          } finally {
            app.updateConfig("shell", before || "");
          }
          return out;
        }, dir, 90000);
        console.log("    SCREEN " + JSON.stringify(r.screen.slice(-400)));
        console.log("    TEXT " + JSON.stringify(r.text.slice(-400)));
        t.ok(/^SHELL-IS-zsh$/m.test(r.text), "the tab runs zsh");
        t.ok(!/configuration wizard|Does this look like a diamond/i.test(r.screen + r.text + r.text2), "no Powerlevel10k wizard: " + r.text.slice(-500));
        t.ok(/^first-command-ok$/m.test(r.text) && /^npm-ok$/m.test(r.text), "the first command runs: " + r.text.slice(-500));
        t.ok(/^started-ok$/m.test(r.text2), "npm start runs: " + r.text2.slice(-300));
      } finally {
        if (saved == null) fs.rmSync(rc, { force: true }); else fs.writeFileSync(rc, saved);
      }
    },
  },
];
