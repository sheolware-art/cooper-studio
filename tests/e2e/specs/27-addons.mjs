import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function wheel(t, marker) {
  const stage = t.dir("debugpy-stage", {
    "debugpy/__init__.py": "__version__ = 'test'\n",
    "debugpy/adapter/__init__.py": "",
    "debugpy/adapter/__main__.py": `import sys, debugpy\nopen(${JSON.stringify(marker)}, "w").write("adapter " + debugpy.__file__)\n`,
  });
  const out = path.join(t.downloads, "debugpy-test-py2.py3-none-any.whl");
  fs.rmSync(out, { force: true });
  const py = t.has("python3") || t.has("python");
  spawnSync(py, ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor d, _, fs in os.walk(sys.argv[2]):\n    for f in fs:\n        p = os.path.join(d, f)\n        z.write(p, os.path.relpath(p, sys.argv[2]))\nz.close()", out, stage]);
}

function systemDebugpy(t) {
  for (const py of ["python3", "python"]) {
    const bin = t.has(py);
    if (bin && spawnSync(bin, ["-c", "import debugpy"]).status === 0) return true;
  }
  return false;
}

export default [
  {
    name: "Add-ons page lists AI and debugging add-ons and installs and removes the Python debugger",
    async run(t) {
      if (!t.has("python3") && !t.has("python")) t.skip("no Python");
      if (systemDebugpy(t)) t.skip("debugpy is already installed in the system Python");
      wheel(t, path.join(t.downloads, "adapter.txt"));
      const r = await t.page(async () => {
        const card = (id) => document.querySelector('#panel-addons .ai-card[data-provider="' + id + '"]');
        const status = (id) => card(id)?.querySelector(".ai-card-status")?.textContent || "";
        const btn = (id, label) => [...(card(id)?.querySelectorAll("button") || [])].find((b) => b.textContent === label);
        const confirm = ui.confirm;
        ui.confirm = async () => true;
        const out = {};
        try {
          await window.__TAURI__.core.invoke("debugpy_remove").catch(() => {});
          document.getElementById("btn-addons").click();
          await __t.until(() => card("debugpy"), 5000);
          out.title = document.getElementById("right-panel-title").textContent;
          out.active = document.getElementById("btn-addons").classList.contains("active");
          out.sections = [...document.querySelectorAll("#panel-addons .ai-section-title")].map((s) => s.textContent);
          out.cards = [...document.querySelectorAll("#panel-addons .ai-card")].map((c) => c.dataset.provider);
          await __t.until(() => /Not installed/.test(status("debugpy")), 10000);
          out.before = status("debugpy");
          await __t.until(() => /Whisper|installed|available/i.test(status("whisper")) && !/Looking/.test(status("whisper")), 10000);
          out.whisper = status("whisper");
          btn("debugpy", "Install").click();
          await __t.until(() => /^Ready · debugpy test add-on/.test(status("debugpy")), 15000);
          out.ready = status("debugpy");
          await __t.until(() => /Add-ons use/.test(document.querySelector("#panel-addons .addons-usage").textContent), 5000);
          out.usage = document.querySelector("#panel-addons .addons-usage").textContent;
          out.lib = await app.addons.debugpyLib();
          btn("debugpy", "Remove").click();
          await __t.until(() => /Not installed/.test(status("debugpy")), 10000);
          out.after = status("debugpy");
          out.libAfter = await app.addons.debugpyLib();
          document.getElementById("btn-addons").click();
          out.closed = !document.getElementById("right-panel").classList.contains("open");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          ui.confirm = confirm;
        }
        return out;
      });
      t.eq(r.error, undefined);
      t.eq(r.title, "Add-ons");
      t.eq(r.active, true);
      t.eq(r.sections, ["Extensions", "Skills", "AI", "Agents", "AI tools (MCP)", "Version control", "Debugging", "Formatting and checks", "Language servers", "More"]);
      t.eq(r.cards.slice(0, 3), ["ollama", "whisper", "piper"]);
      t.ok(r.cards.includes("debugpy"), JSON.stringify(r.cards));
      t.ok(r.cards.includes("tool-git") && r.cards.includes("tool-clangd") && r.cards.includes("tool-basedpyright"), JSON.stringify(r.cards));
      t.ok(/Not installed/.test(r.before), r.before);
      t.ok(!/Looking/.test(r.whisper), r.whisper);
      t.ok(/^Ready · debugpy test add-on/.test(r.ready), r.ready);
      t.ok(/^Add-ons use \d/.test(r.usage), r.usage);
      t.ok(/[\\/]debugpy[\\/]lib$/.test(r.lib || ""), r.lib);
      t.eq(r.libAfter, null);
      t.ok(/Not installed/.test(r.after), r.after);
      t.eq(r.closed, true);
    },
  },
  {
    name: "Debugging a Python file without debugpy offers the add-on and then runs its adapter",
    async run(t) {
      if (!t.has("python3") && !t.has("python")) t.skip("no Python");
      if (systemDebugpy(t)) t.skip("debugpy is already installed in the system Python");
      const marker = path.join(t.downloads, "adapter-run.txt");
      fs.rmSync(marker, { force: true });
      wheel(t, marker);
      const dir = t.dir("addon-py", { "app.py": "print('hi')\n" });
      const r = await t.page(async ({ dir }) => {
        const confirm = ui.confirm;
        const asked = [];
        ui.confirm = async (m) => { asked.push(m); return true; };
        const out = {};
        try {
          await window.__TAURI__.core.invoke("debugpy_remove").catch(() => {});
          await __t.openFolder(dir);
          await app.openFile(dir + "/app.py");
          editor.focus();
          __t.key({ key: "F5" });
          await __t.until(() => asked.length, 10000);
          out.asked = asked[0];
          await __t.until(() => document.querySelector('#panel-addons .ai-card[data-provider="debugpy"]'), 5000);
          out.panel = document.getElementById("right-panel").dataset.view;
          await __t.until(async () => !!(await app.addons.debugpyLib()), 15000);
          await __t.sleep(3000);
          app.debug.stop?.();
          await window.__TAURI__.core.invoke("debugpy_remove").catch(() => {});
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          ui.confirm = confirm;
        }
        return out;
      }, { dir });
      t.eq(r.error, undefined);
      t.ok(/debugpy/.test(r.asked) && /add-on/.test(r.asked) && !/sudo/.test(r.asked), r.asked);
      t.eq(r.panel, "addons");
      const ran = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : "";
      t.ok(/^adapter .*[\\/]debugpy[\\/]lib[\\/]debugpy[\\/]__init__\.py$/.test(ran), ran || "adapter did not run");
    },
  },
];
