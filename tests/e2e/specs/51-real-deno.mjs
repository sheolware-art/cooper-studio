const MAIN = "function topla(a: number, b: number): number {\n  const sonuc = a + b;\n  return sonuc;\n}\nconst yanlis: number = \"x\";\nconsole.log('toplam', topla(1, 2), yanlis);\n";

export default [
  {
    name: "the real Deno checks types with deno lsp, runs the file and stops at a breakpoint",
    needs: ["deno"],
    async run(t) {
      const dir = t.dir("real-deno", { "deno.json": "{}\n", "main.ts": MAIN });
      const r = await t.page(async ({ dir }) => {
        const out = {};
        const D = app.debug;
        try {
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/main.ts");
          const uri = editor.getModel().uri;
          await __t.until(() => app.lsp.clients().some((c) => c.name === "deno" && c.state === "ready"), 30000);
          await __t.until(() => monaco.editor.getModelMarkers({ resource: uri, owner: "lsp" }).some((m) => /not assignable/.test(m.message)), 60000);
          out.error5 = monaco.editor.getModelMarkers({ resource: uri, owner: "lsp" }).filter((m) => /not assignable/.test(m.message)).map((m) => m.startLineNumber);
          out.server = app.lsp.clients().filter((c) => c.role === "main").map((c) => c.name);
          const s = await app.runCode();
          await __t.until(() => s && !s.running, 60000);
          await __t.sleep(300);
          const cards = s.pane.querySelectorAll(".term-card");
          out.ran = /toplam 3 x/.test(cards[cards.length - 1]?.textContent || "");
          D.removeAll();
          editor.setPosition({ lineNumber: 2, column: 1 });
          D.toggleBreakpoint();
          editor.focus();
          __t.key({ key: "F5" });
          out.hit = !!(await __t.until(() => D.state().status === "stopped" && D.state().frames.length, 60000));
          await __t.until(() => Object.values(D.variables()).some((v) => v.length), 15000);
          out.frame = D.state().frames[0]?.name + ":" + D.state().frames[0]?.line;
          out.vars = JSON.stringify(D.variables());
          out.evaluated = (await D.evaluate("a * 100 + b")).result;
          D.removeAll();
          __t.key({ key: "F5" });
          out.ended = !!(await __t.until(() => D.state().status === "idle", 20000));
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
        }
        return out;
      }, { dir }, 200000);
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.server, ["deno"]);
      t.eq(r.error5, [5]);
      t.eq(r.ran, true);
      t.eq(r.hit, true);
      t.eq(r.frame, "topla:2");
      t.ok(/a=1/.test(r.vars) && /b=2/.test(r.vars), r.vars);
      t.eq(r.evaluated, "102");
      t.eq(r.ended, true);
    },
  },
];
