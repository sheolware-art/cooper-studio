(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const base = (p) => String(p).replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  const join = (dir, rel) => String(dir).replace(/[\\/]+$/, "") + (String(dir).includes("\\") ? "\\" : "/") + rel.split("/").join(String(dir).includes("\\") ? "\\" : "/");
  let view = null;

  function close() {
    if (!view) return;
    view.diff?.dispose();
    view.models.forEach((m) => m.dispose());
    view.node.remove();
    document.removeEventListener("keydown", view.onKey, true);
    view = null;
  }

  async function show(entry, row) {
    view.node.querySelectorAll(".fc-row.is-on").forEach((n) => n.classList.remove("is-on"));
    row.classList.add("is-on");
    const read = async (dir, side) => (entry[side] == null ? "" : await window.app.fsx.readText(join(dir, entry.rel)).catch(() => "(this file cannot be shown as text)"));
    const [a, b] = await Promise.all([read(view.left, "left"), read(view.right, "right")]);
    const lang = monaco.languages.getLanguages().find((l) => (l.extensions || []).some((e) => entry.rel.toLowerCase().endsWith(e)))?.id || "plaintext";
    view.models.forEach((m) => m.dispose());
    view.models = [monaco.editor.createModel(a, lang), monaco.editor.createModel(b, lang)];
    if (!view.diff) view.diff = monaco.editor.createDiffEditor(view.node.querySelector(".fc-diff"), { readOnly: true, automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false });
    view.diff.setModel({ original: view.models[0], modified: view.models[1] });
  }

  async function open(left, right) {
    if (!left || !right) return;
    let c;
    try { c = await invoke("compare_folders", { left, right }); } catch (e) { toast(String(e?.message || e), "err", 6000); return; }
    close();
    const host = document.getElementById("editor-groups")?.parentElement || document.body;
    const node = el("div", "fc-view");
    const head = el("div", "fc-head");
    head.append(el("span", "fc-title", base(left) + "  ⟷  " + base(right)));
    const sum = el("span", "fc-sum", c.changed.length + " different · " + c.only_left.length + " only left · " + c.only_right.length + " only right · " + c.same + " same" + (c.skipped.length ? " · skipped " + c.skipped.join(", ") : "") + (c.truncated ? " · stopped at 20000 files" : ""));
    const shut = el("button", "gh-btn", "Close");
    shut.type = "button";
    shut.addEventListener("click", close);
    head.append(sum, shut);
    const body = el("div", "fc-body");
    const list = el("div", "fc-list");
    const diff = el("div", "fc-diff");
    body.append(list, diff);
    node.append(head, body);
    const group = (title, items, kind) => {
      if (!items.length) return;
      list.append(el("div", "fc-group", title + " (" + items.length + ")"));
      for (const e of items) {
        const row = el("div", "fc-row fc-" + kind, e.rel);
        row.title = e.rel;
        row.addEventListener("click", () => show(e, row));
        list.append(row);
      }
    };
    group("Different", c.changed, "changed");
    group("Only in " + base(left), c.only_left, "left");
    group("Only in " + base(right), c.only_right, "right");
    if (!c.changed.length && !c.only_left.length && !c.only_right.length) list.append(el("div", "fc-empty", "The folders are the same"));
    host.append(node);
    const onKey = (e) => { if (e.key === "Escape" && !e.target.closest(".monaco-editor")) { e.preventDefault(); close(); } };
    document.addEventListener("keydown", onKey, true);
    view = { node, left, right, models: [], diff: null, onKey, result: c };
    const first = list.querySelector(".fc-row");
    if (first) first.click();
    return c;
  }

  async function pick() {
    const ask = (title) => TA().dialog.open({ directory: true, multiple: false, title }).catch(() => null);
    const a = await ask("Pick the first folder");
    if (!a) return;
    const b = await ask("Pick the folder to compare it with");
    if (b) open(a, b);
  }

  window.app.commands?.register?.({ id: "file.compareFolders", cat: "File", title: "Compare two folders…", run: pick });
  window.app.folderCompare = { open, close, isOpen: () => !!view, result: () => view?.result || null };
})();
