const MAIN = "function topla(a: number, b: number): number {\n  const sonuc = a + b;\n  return sonuc;\n}\nlet toplam = 0;\nfor (const x of [1, 2, 3]) toplam = topla(toplam, x);\nconsole.log('toplam', toplam);\n";

export default [
  {
    name: "the real Bun runs a Bun project and debugs it over the WebKit inspector: breakpoint, variables, evaluate, step and continue",
    needs: ["bun"],
    async run(t) {
      const dir = t.dir("real-bun", { "package.json": "{\"name\":\"tavuk\"}\n", "bun.lock": "{}\n", "index.ts": MAIN });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        const D = app.debug;
        const paused = () => D.state().status === "stopped" && D.state().frames.length;
        try {
          await __t.openFolder(dir);
          await app.openFile(dir + "/index.ts");
          const s = await app.runCode();
          await __t.until(() => s && !s.running, 60000);
          await __t.sleep(300);
          const cards = s.pane.querySelectorAll(".term-card");
          out.ran = /toplam 6/.test(cards[cards.length - 1]?.textContent || "");
          out.cmd = cards[cards.length - 1]?.querySelector(".term-card-cmd")?.textContent?.trim() || "";
          D.removeAll();
          editor.setPosition({ lineNumber: 2, column: 1 });
          D.toggleBreakpoint();
          editor.focus();
          __t.key({ key: "F5" });
          out.hit = !!(await __t.until(paused, 40000));
          await __t.until(() => Object.values(D.variables()).some((v) => v.length), 15000);
          out.frame = D.state().frames[0]?.name + ":" + D.state().frames[0]?.line;
          out.vars = JSON.stringify(D.variables());
          out.evaluated = (await D.evaluate("a * 100 + b")).result;
          __t.key({ key: "F10" });
          await __t.until(() => paused() && D.state().frames[0]?.line === 3, 10000);
          out.afterStep = D.state().frames[0]?.line;
          __t.key({ key: "F5" });
          await __t.sleep(300);
          await __t.until(paused, 10000);
          await __t.until(() => /a=1/.test(JSON.stringify(D.variables())), 10000);
          out.second = JSON.stringify(D.variables());
          D.removeAll();
          __t.key({ key: "F5" });
          out.printed = !!(await __t.until(() => /toplam 6/.test([...document.querySelectorAll(".term-pane")].map((p) => p.textContent).join("\n").split("toplam 6").length > 2 ? "toplam 6" : ""), 15000));
          out.note = /press Stop/.test(document.getElementById("debug-console-out")?.textContent || "");
          await D.stop();
          out.ended = !!(await __t.until(() => D.state().status === "idle", 20000));
          out.console = (document.getElementById("debug-console-out")?.textContent || "").slice(0, 300);
        } catch (e) {
          out.error = String(e?.message || e);
          out.console = (document.getElementById("debug-console-out")?.textContent || "").slice(0, 600);
        } finally {
          await __t.closeAll();
        }
        return out;
      }, { dir }, 200000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.ran, true, r.cmd);
      t.ok(/bun/.test(r.cmd), r.cmd);
      t.eq(r.hit, true, r.console);
      t.eq(r.frame, "topla:2");
      t.ok(/a=0/.test(r.vars) && /b=1/.test(r.vars), r.vars);
      t.eq(r.evaluated, "1");
      t.eq(r.afterStep, 3);
      t.ok(/a=1/.test(r.second) && /b=2/.test(r.second), r.second);
      t.eq(r.printed, true);
      t.eq(r.note, true);
      t.eq(r.ended, true);
    },
  },
];
