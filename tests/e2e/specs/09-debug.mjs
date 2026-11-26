import { spawnSync } from "node:child_process";

function pythonWithDebugpy(t) {
  for (const py of ["python3", "python"]) {
    const bin = t.has(py);
    if (bin && spawnSync(bin, ["-c", "import debugpy"]).status === 0) return bin;
  }
  return null;
}

async function debugFlow(t, dir, file, firstStop) {
  return t.page(async ({ dir, file, firstStop }) => {
    const D = app.debug;
    const paused = () => D.state().status === "stopped" && D.state().frames.length;
    await __t.openFolder(dir);
    await app.openFile(dir + "/" + file);
    D.removeAll();
    editor.setPosition({ lineNumber: firstStop, column: 1 });
    D.toggleBreakpoint();
    editor.focus();
    __t.key({ key: "F5" });
    const hit = await __t.until(paused, 40000);
    await __t.sleep(300);
    const frames = D.state().frames.map((f) => f.name + ":" + f.line);
    const vars = D.variables();
    const evaluated = (await D.evaluate("a * 100 + b")).result;
    __t.key({ key: "F10" });
    await __t.until(() => paused() && D.state().frames[0]?.line === firstStop + 1, 10000);
    const afterStep = D.state().frames[0]?.line;
    __t.key({ key: "F5" });
    await __t.sleep(300);
    await __t.until(paused, 10000);
    await __t.sleep(300);
    const second = Object.values(D.variables())[0];
    D.removeAll();
    __t.key({ key: "F5" });
    const ended = await __t.until(() => D.state().status === "idle", 20000);
    const printed = await __t.until(() => /toplam 6/.test([...document.querySelectorAll(".term-pane")].map((p) => p.textContent).join("\n")), 8000);
    await __t.closeAll();
    return { hit: !!hit, frames, vars, evaluated, afterStep, second, ended: !!ended, printed: !!printed };
  }, { dir, file, firstStop }, 90000);
}

export default [
  {
    name: "Node: breakpoint, variables, evaluate, step and continue",
    needs: ["node"],
    async run(t) {
      const dir = t.dir("node", {
        "hesap.js": "function topla(a, b) {\n  const sonuc = a + b;\n  return sonuc;\n}\nlet toplam = 0;\nfor (const x of [1, 2, 3]) {\n  toplam = topla(toplam, x);\n}\nconsole.log('toplam', toplam);\n",
      });
      const r = await debugFlow(t, dir, "hesap.js", 2);
      t.eq(r.hit, true);
      t.eq(r.frames[0], "topla:2");
      t.ok(r.vars.Local.includes("a=0") && r.vars.Local.includes("b=1"), JSON.stringify(r.vars));
      t.eq(r.evaluated, "1");
      t.eq(r.afterStep, 3);
      t.ok(r.second.includes("a=1") && r.second.includes("b=2"), JSON.stringify(r.second));
      t.eq(r.ended, true);
      t.eq(r.printed, true);
    },
  },
  {
    name: "TypeScript: breakpoint, variables, evaluate, step and continue",
    needs: ["node"],
    async run(t) {
      const v = spawnSync(t.has("node"), ["--version"], { encoding: "utf8" }).stdout.replace(/^v/, "").split(".").map(Number);
      if (!(v[0] > 22 || (v[0] === 22 && v[1] >= 6))) t.skip("Node.js older than 22.6");
      const dir = t.dir("typescript", {
        "hesap.ts": "function topla(a: number, b: number): number {\n  const sonuc: number = a + b;\n  return sonuc;\n}\nlet toplam: number = 0;\nfor (const x of [1, 2, 3] as number[]) {\n  toplam = topla(toplam, x);\n}\nconsole.log('toplam', toplam);\n",
      });
      const r = await debugFlow(t, dir, "hesap.ts", 2);
      t.eq(r.hit, true);
      t.eq(r.frames[0], "topla:2");
      t.ok(r.vars.Local.includes("a=0") && r.vars.Local.includes("b=1"), JSON.stringify(r.vars));
      t.eq(r.evaluated, "1");
      t.eq(r.afterStep, 3);
      t.ok(r.second.includes("a=1") && r.second.includes("b=2"), JSON.stringify(r.second));
      t.eq(r.ended, true);
      t.eq(r.printed, true);
    },
  },
  {
    name: "Python: breakpoint, variables, evaluate, step and continue",
    async run(t) {
      if (!pythonWithDebugpy(t)) t.skip("no Python with debugpy");
      const dir = t.dir("python", {
        "hesap.py": "def topla(a, b):\n    sonuc = a + b\n    return sonuc\n\ntoplam = 0\nfor x in [1, 2, 3]:\n    toplam = topla(toplam, x)\nprint('toplam', toplam)\n",
      });
      const r = await debugFlow(t, dir, "hesap.py", 2);
      t.eq(r.hit, true);
      t.eq(r.frames[0], "topla:2");
      t.ok(r.vars.Locals.includes("a=0") && r.vars.Locals.includes("b=1"), JSON.stringify(r.vars));
      t.eq(r.evaluated, "1");
      t.eq(r.afterStep, 3);
      t.ok(r.second.includes("a=1") && r.second.includes("b=2"), JSON.stringify(r.second));
      t.eq(r.ended, true);
      t.eq(r.printed, true);
    },
  },
];
