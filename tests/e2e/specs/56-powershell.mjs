import fs from "node:fs";
import path from "node:path";
import { FAKE } from "./33-more-servers.mjs";

async function withPath(t, bin, fn) {
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  await t.app.stop();
  await t.app.start();
  try {
    return await fn();
  } finally {
    process.env.PATH = old;
    await t.app.stop();
    await t.app.start();
  }
}

export default [
  {
    name: "PowerShell Editor Services installs on top of pwsh, starts Start-EditorServices.ps1 over stdio and serves .ps1 files",
    needs: ["python3"],
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test package");
      if (t.has("pwsh")) t.skip("pwsh is already on this computer");
      const bin = t.dir("pses-bin", { "fake-lsp.js": FAKE });
      t.write(path.join(bin, "pwsh"), `#!/bin/sh\nFAKE_NAME=pwsh exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "fake-lsp.js"))}\n`);
      fs.chmodSync(path.join(bin, "pwsh"), 0o755);
      const stage = t.dir("pses-stage", { "PowerShellEditorServices/Start-EditorServices.ps1": "# start\n", "PowerShellEditorServices/PowerShellEditorServices.psd1": "@{}\n" });
      const zip = path.join(t.downloads, "pses-test.zip");
      fs.rmSync(zip, { force: true });
      t.sh("python3", ["-I", "-c", "import sys, zipfile, os\nz = zipfile.ZipFile(sys.argv[1], 'w')\nfor d, _, fs in os.walk(sys.argv[2]):\n    for f in fs:\n        p = os.path.join(d, f)\n        z.write(p, os.path.relpath(p, sys.argv[2]))\nz.close()", zip, stage]);
      const dir = t.dir("pses-proj", { "deploy.ps1": "function Hi { Write-Output 1 }\n" });
      const r = await withPath(t, bin, () => t.page(async ({ dir }) => {
        const invoke = window.__TAURI__.core.invoke;
        const out = {};
        try {
          await invoke("tool_remove", { id: "pses" }).catch(() => {});
          await invoke("tool_install", { id: "pses", channel: new window.__TAURI__.core.Channel() });
          out.launch = (await invoke("tools_status")).launch?.["powershell-editor-services"] || null;
          await app.lsp.refresh();
          await __t.openFolder(dir);
          await app.openFile(dir + "/deploy.ps1");
          const uri = editor.getModel().uri;
          await __t.until(() => monaco.editor.getModelMarkers({ resource: uri }).some((m) => m.message === "from pwsh lang=powershell"), 20000);
          out.marker = monaco.editor.getModelMarkers({ resource: uri }).map((m) => m.message).join("|");
        } catch (e) {
          out.error = String(e?.message || e);
        } finally {
          for (const c of app.lsp.clients()) c.stop();
          await __t.sleep(300);
          await __t.closeAll();
          await invoke("tool_remove", { id: "pses" }).catch(() => {});
        }
        return out;
      }, { dir }, 90000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.ok(/[\\/]pwsh$/.test(r.launch?.command || ""), JSON.stringify(r.launch));
      const script = (r.launch?.args || []).join(" ");
      t.ok(/Start-EditorServices\.ps1' .*-Stdio$/.test(script) && /-BundledModulesPath '[^']+[\\/]pses'/.test(script), script);
      t.eq(r.marker, "from pwsh lang=powershell");
    },
  },
];
