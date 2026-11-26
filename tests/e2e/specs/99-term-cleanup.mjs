export default [
  {
    name: "the terminal leaves nothing behind: saved output and history are kept only for recent folders, and a tab closed mid-command stops its clock and engine and kills the program",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const dir = t.dir("term-cleanup", {});
      const r = await t.page(async (dir) => {
        const big = "x".repeat(20000);
        for (let i = 0; i < 40; i++) {
          const root = "/tmp/fake-folder-" + i;
          localStorage.setItem("cooper.term.history:" + root, JSON.stringify(["echo " + i]));
          localStorage.setItem("cooper.term.tabs:" + root, JSON.stringify([{ title: "t" + i }]));
          localStorage.setItem("cooper.term.tabs:" + root + ":out", JSON.stringify([[{ command: "c", text: big }]]));
        }
        await __t.openFolder(dir);
        if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
        await __t.sleep(500);
        app.termTouchFolder();
        const keys = Object.keys(localStorage).filter((k) => k.startsWith("cooper.term."));
        const count = (re) => keys.filter((k) => re.test(k)).length;
        const out = {
          outs: count(/^cooper\.term\.tabs:.*:out$/),
          tabs: count(/^cooper\.term\.tabs:(?!.*:out$)/),
          history: count(/^cooper\.term\.history:/),
          bytes: keys.reduce((n, k) => n + (localStorage.getItem(k) || "").length, 0),
        };

        const s = app.newTerminal();
        await app.runCommand("sleep 30", { session: s, remember: false });
        await __t.until(() => s.pt?.cmd && s.pane.querySelector(".term-card.is-running"), 8000);
        await __t.sleep(1200);
        const pid = await window.__TAURI__.core.invoke("pty_mode", { id: s.pt.id }).then(() => s.pt.id).catch(() => 0);
        const card = s.pane.querySelector(".term-card.is-running");
        window.ui.confirm = async () => true;
        app.terminalKeys("close");
        await __t.sleep(300);
        const at = card.querySelector(".term-card-time").textContent;
        await __t.sleep(2300);
        out.clockStopped = card.querySelector(".term-card-time").textContent === at;
        out.ptyGone = await window.__TAURI__.core.invoke("pty_mode", { id: pid }).then(() => false).catch(() => true);
        out.tabs2 = app.terminalSessions().length;
        return out;
      }, dir, 40000);
      t.ok(r.outs <= 6, "saved output is kept for at most 6 folders: " + JSON.stringify(r));
      t.ok(r.tabs <= 24 && r.history <= 24, "tabs and history for at most 24 folders: " + JSON.stringify(r));
      t.ok(r.bytes < 200000, "the terminal's storage stays small: " + r.bytes);
      t.ok(r.clockStopped, "the closed tab's clock stops");
      t.ok(r.ptyGone, "the closed tab's shell is gone");
    },
  },
];
