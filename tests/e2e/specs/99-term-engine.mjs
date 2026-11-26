export default [
  {
    name: "command cards are drawn by a real terminal engine: partial overwrite, cursor moves, multi-line progress, columns, clear, colors, wide text and big output come out like a real terminal",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const dir = t.dir("term-engine", {});
      await t.page(async (p) => { await __t.openFolder(p); app.splitTerminal(false); if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal(); return true; }, dir);
      await t.sleep(2000);
      const run = (line, ms = 15000) => t.page(async ({ line, ms, dir }) => {
        const s = await app.runCommand(line, { cwd: dir, remember: false });
        const t0 = Date.now();
        await __t.until(() => s && !s.running, ms);
        await __t.sleep(250);
        const c = [...s.pane.querySelectorAll(".term-card")].pop();
        const lines = [...(c?.querySelectorAll(".term-card-body .log-line") || [])];
        return { ok: c?.classList.contains("is-ok"), ms: Date.now() - t0, lines: lines.map((l) => l.textContent), html: lines.slice(0, 3).map((l) => l.innerHTML) };
      }, { line, ms, dir }, ms + 5000);

      let r = await run("printf 'abcdef\\rXY\\n'");
      t.eq(r.lines, ["XYcdef"], "\\r then shorter text keeps the rest of the line");

      r = await run("printf 'x\\033[5Cy\\n'");
      t.eq(r.lines, ["x     y"], "cursor forward leaves a gap");

      r = await run("printf 'abc\\033[10Gz\\n'");
      t.eq(r.lines, ["abc      z"], "a column jump lands in the right column");

      r = await run("printf 'a: 0%%\\nb: 0%%\\n'; sleep 0.3; printf '\\033[2A\\ra: 100%%\\033[K\\n\\rb: 100%%\\033[K\\n'");
      t.eq(r.lines, ["a: 100%", "b: 100%"], "multi-line progress (like docker pull) redraws its own lines");

      r = await run("for i in 1 2 3; do printf '\\r[%-3s] %s' \"$(printf '#%.0s' $(seq 1 $i))\" $i; sleep 0.1; done; echo");
      t.eq(r.lines, ["[###] 3"], "a \\r progress bar ends on its last state");

      r = await run("echo before-x; clear; echo after-x");
      t.eq(r.lines, ["after-x"], "clear inside a command starts its output over");

      r = await run("printf '\\033[31mred\\033[0m plain \\033[1;38;2;10;200;30mrgb\\033[0m\\n'");
      t.ok(r.lines[0] === "red plain rgb" && /color: rgb\(255, 107, 107\)/.test(r.html[0]) && /rgb\(10, 200, 30\)/.test(r.html[0]) && /font-weight: 700/.test(r.html[0]), "colors and bold survive: " + JSON.stringify(r.html));

      r = await run("echo '日本語 ok 🎉 şğü'");
      t.eq(r.lines, ["日本語 ok 🎉 şğü"], "wide and Turkish text comes out as typed");

      r = await run("printf 'one\\n\\nthree\\n'");
      t.eq(r.lines, ["one", "", "three"], "blank lines in the middle are kept");

      r = await run("printf 'name: '; sleep 0.2; echo done-q");
      t.eq(r.lines, ["name: done-q"], "text without a newline joins the next write");

      r = await run("seq 1 30000", 30000);
      t.ok(r.ok && r.ms < 8000, "30000 lines finish quickly: " + r.ms + " ms");
      t.eq(r.lines[r.lines.length - 1], "30000", "and the last line is there");
      t.ok(r.lines.length >= 4000 && r.lines.length <= 30000, "kept lines: " + r.lines.length);
      await run("seq 1 20000", 30000);
      const kept = await t.page(() => app.terminalSessions()[0].pane.querySelectorAll(".log-line").length);
      t.ok(kept <= 5000, "the tab keeps at most the set number of lines: " + kept);

      const secret = await t.page(async (dir) => {
        const s = await app.runCommand("stty -echo; read pw; stty echo; echo len-${#pw}", { cwd: dir, remember: false });
        const hidden = await __t.until(() => document.getElementById("term-input").type === "password", 3000);
        const input = document.getElementById("term-input");
        input.value = "abcdef";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await __t.until(() => !s.running, 5000);
        await __t.sleep(200);
        const c = [...s.pane.querySelectorAll(".term-card")].pop();
        return { hidden: !!hidden, back: input.type, text: c.textContent };
      }, dir, 15000);
      t.ok(secret.hidden && secret.back === "text" && /len-6/.test(secret.text), "a hidden prompt hides the input and shows it again after: " + JSON.stringify(secret));

      const look = await t.page(async (dir) => {
        const s = await app.runCommand("seq 1 300 | less", { cwd: dir, remember: false });
        await __t.until(() => s.pt?.live, 5000);
        await __t.sleep(800);
        app.termFind(true);
        const input = document.getElementById("term-find-input");
        input.value = "12";
        input.dispatchEvent(new Event("input"));
        await __t.sleep(400);
        const first = document.getElementById("term-find-count").textContent;
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await __t.sleep(200);
        const back = !!document.activeElement?.closest?.(".term-live-pane");
        app.pty.write(s, "q");
        await __t.until(() => !s.running, 5000);
        return { first, back, webgl: !!s.pt?.live?.gl || null };
      }, dir, 20000);
      t.ok(/^1\/1$/.test(look.first) && look.back, "find works inside less and Esc gives the keyboard back to it: " + JSON.stringify(look));

      r = await run("seq 1 3 | sed 's/^/l-/'; ls nope-xyz-file");
      t.ok(!r.ok && r.lines.includes("l-1") && r.lines.some((l) => /nope-xyz-file/.test(l)), "a failing command still shows its output: " + JSON.stringify(r.lines));
    },
  },
];
