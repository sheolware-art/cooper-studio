(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const TA = () => window.__TAURI__;
  const FAMILY = /Windows/i.test(navigator.userAgent) ? "windows" : "unix";

  const TARGETS = [
    "node_modules", "target", "dist", "build", "out", ".next", ".nuxt",
    "__pycache__", ".pytest_cache", ".cache", ".parcel-cache", ".turbo",
    "vendor/bundle", ".gradle", "bin/Debug", "obj",
  ];

  const MAX_DEPTH = 4;

  function human(bytes) {
    if (!bytes && bytes !== 0) return "—";
    const units = ["B", "KB", "MB", "GB"];
    let v = bytes, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)) + " " + units[i];
  }

  async function sizeOfDir(path) {
    if (!TA()?.shell?.Command) return null;
    try {
      const [program, args] = FAMILY === "windows"
        ? ["powershell", ["-NoProfile", "-NonInteractive", "-Command",
            "(Get-ChildItem -LiteralPath $env:COOPER_PATH -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum"]]
        : ["bash", ["-c", 'du -sk -- "$COOPER_PATH" 2>/dev/null | cut -f1']];
      const res = await TA().shell.Command.create(program, args, { env: { COOPER_PATH: path } }).execute();
      const n = parseInt(String(res.stdout).trim(), 10);
      if (!Number.isFinite(n)) return null;
      return FAMILY === "windows" ? n : n * 1024;
    } catch (_) { return null; }
  }

  async function scan(root, depth = 0, found = [], base = root) {
    let items;
    try { items = await fsx().readDir(root); } catch (_) { return found; }
    const parent = fsx().baseName(root);
    const top = String(ex().root() || base).replace(/[\\/]+$/, "");

    for (const entry of items) {
      if (!entry.isDirectory) continue;
      const path = fsx().joinPath(root, entry.name);

      if (TARGETS.includes(entry.name) || TARGETS.includes(parent + "/" + entry.name)) {
        const rel = path.startsWith(top) ? path.slice(top.length + 1) : path;
        found.push({ path, name: entry.name, rel: rel || entry.name });
        continue;
      }
      if (entry.name.startsWith(".") && entry.name !== ".next" && entry.name !== ".nuxt") continue;
      if (depth < MAX_DEPTH) await scan(path, depth + 1, found, base);
    }
    return found;
  }

  function buildModal(list, total) {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay center";
    overlay.id = "clean-modal";

    const box = document.createElement("div");
    box.className = "modal-box";

    const head = document.createElement("div");
    head.className = "modal-header";
    head.innerHTML = "<span>Clean build files</span>";
    box.appendChild(head);

    const body = document.createElement("div");
    body.className = "modal-body clean-body";

    for (const item of list) {
      const row = document.createElement("label");
      row.className = "clean-row";

      const box2 = document.createElement("input");
      box2.type = "checkbox";
      box2.checked = item.name === "node_modules" || item.name === "target" || item.name === "__pycache__";
      box2.dataset.path = item.path;

      const name = document.createElement("span");
      name.className = "clean-path";
      name.textContent = item.rel;

      const size = document.createElement("span");
      size.className = "clean-size";
      size.textContent = human(item.bytes);

      row.append(box2, name, size);
      body.appendChild(row);
    }
    box.appendChild(body);

    const foot = document.createElement("div");
    foot.className = "modal-footer";

    const note = document.createElement("span");
    note.className = "clean-total";
    note.textContent = list.length + " folders · " + human(total);

    const cancel = document.createElement("button");
    cancel.className = "modal-btn";
    cancel.textContent = "Cancel";

    const go = document.createElement("button");
    go.className = "modal-btn danger";
    go.textContent = "Delete permanently";

    foot.append(note, cancel, go);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    return new Promise((resolve) => {
      const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(null); } };
      const close = (value) => { document.removeEventListener("keydown", onKey, true); overlay.remove(); resolve(value); };
      document.addEventListener("keydown", onKey, true);
      cancel.addEventListener("click", () => close(null));
      overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(null); });
      go.addEventListener("click", () => {
        const picked = [...body.querySelectorAll("input:checked")].map((i) => i.dataset.path);
        close(picked);
      });
    });
  }

  window.app.cleanBuildFiles = async function (target) {
    const root = target || ex()?.root?.();
    if (!root) { window.ui.toast?.("Open a folder first (Ctrl+O)", "warn"); return; }

    const bar = document.createElement("div");
    bar.className = "scan-progress busy";
    bar.style.width = "4%";
    document.querySelector(".app-shell")?.appendChild(bar);
    const step = (done, total) => {
      bar.style.width = Math.max(4, Math.round((done / Math.max(1, total)) * 100)) + "%";
    };

    const list = await scan(root);
    if (!list.length) {
      bar.remove();
      window.ui.toast?.("Nothing to clean here", "ok", 3000);
      return;
    }

    let total = 0;
    let done = 0;
    for (const item of list) {
      item.bytes = await sizeOfDir(item.path);
      total += item.bytes || 0;
      step(++done, list.length);
    }
    bar.remove();
    list.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));

    const picked = await buildModal(list, total);
    if (!picked || !picked.length) return;

    let removed = 0, freed = 0, failed = 0;
    for (const path of picked) {
      try {
        await ex()?.closeUnder?.(path);
        await fsx().remove(path, true);
        removed++;
        freed += list.find((i) => i.path === path)?.bytes || 0;
      } catch (err) {
        failed++;
        console.error("[Cooper] could not delete:", path, err);
      }
    }

    window.app.searchCache?.clear();
    await ex()?.refresh?.();
    window.ui.toast?.(
      removed + " folders removed · " + human(freed) + " freed" + (failed ? " · " + failed + " failed" : ""),
      failed ? "warn" : "ok",
      6000
    );
  };

  window.app.cleanBuild = "clean-v1";
})();
