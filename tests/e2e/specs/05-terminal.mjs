import path from "node:path";

export default [
  {
    name: "a command runs in the terminal with its output and exit status",
    async run(t) {
      const dir = t.dir("terminal", { "alt/klasor.txt": "x" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        const run = async (line) => {
          const s = await app.runCommand(line, { cwd: dir, remember: false });
          await __t.until(() => s && !s.running, 20000);
          await __t.sleep(200);
          const cards = s.pane.querySelectorAll(".term-card");
          const card = cards[cards.length - 1];
          return { ok: card?.classList.contains("is-ok"), fail: card?.classList.contains("is-fail"), text: card?.textContent || "" };
        };
        const echo = await run("echo cooper-$((40+2))");
        const fail = await run("ls olmayan-dosya-xyz");
        const cd = await run("cd alt && pwd");
        ui.toggleBottomPanel();
        return { echo, fail, cd };
      }, dir, 60000);
      t.ok(r.echo.ok && r.echo.text.includes("cooper-42"), JSON.stringify(r.echo));
      t.ok(r.fail.fail, JSON.stringify(r.fail));
      t.ok(r.cd.text.includes(path.join(dir, "alt")), r.cd.text);
    },
  },
];
