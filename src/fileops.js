

(function () {
  "use strict";

  window.ui = window.ui || {};

  const fsx = () => window.app.fsx;
  const ex  = () => window.app.explorer;
  const el  = (id) => document.getElementById(id);
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);
  const lspMove = (pairs, run) => (window.app.lsp?.renameFiles ? window.app.lsp.renameFiles(pairs, run) : run());

  let target = null;

  function menu() { return el("context-menu"); }

  function closeMenu() {
    const m = menu();
    if (m) m.style.display = "none";
    m?.querySelectorAll(".is-hot").forEach((n) => n.classList.remove("is-hot"));
    document.querySelectorAll("#file-tree .file-item.context").forEach((n) => n.classList.remove("context"));
  }

  const menuOpen = () => menu()?.style.display === "block";
  const menuRows = () => [...menu().querySelectorAll("[data-op]")].filter((n) => n.style.display !== "none" && !n.classList.contains("is-disabled"));

  function openMenu(x, y) {
    const m = menu();
    if (!m) return;

    const isDir = target?.kind === "dir";
    const sel = ex().selection?.() || [];
    const many = sel.length > 1;
    const kinds = sel.map((p) => ex().kindOf?.(p) === "dir");
    const two = sel.length === 2 && (kinds.every(Boolean) || kinds.every((k) => !k));
    const compareLabel = m.querySelector('[data-op="compareSelected"] span');
    if (compareLabel) compareLabel.textContent = two && kinds[0] ? "Compare selected folders" : "Compare selected files";
    const onRoot = !target || target.path === ex().root();
    m.querySelectorAll("[data-op], .menu-separator").forEach((item) => {
      const only = item.dataset.only;
      const hide = (only === "file" && isDir) || (only === "dir" && !isDir)
        || (many && item.dataset.single !== undefined)
        || (item.dataset.two !== undefined && !two)
        || (onRoot && item.dataset.notRoot !== undefined)
        || (item.dataset.op === "fileHistory" && !window.app.gitExtra)
        || (item.dataset.op === "askAI" && !window.app.aiChat);
      item.style.display = hide ? "none" : "";
    });
    let prev = null;
    for (const n of m.children) {
      if (n.style.display === "none") continue;
      if (n.classList.contains("menu-separator")) {
        if (!prev || prev.classList.contains("menu-separator")) n.style.display = "none";
        else prev = n;
      } else prev = n;
    }
    if (prev?.classList.contains("menu-separator")) prev.style.display = "none";
    for (const k of m.querySelectorAll(".menu-key[data-key]")) k.textContent = window.app.keys?.label?.(k.dataset.key) || "";
    const undoRow = m.querySelector('[data-op="undo"]');
    const redoRow = m.querySelector('[data-op="redo"]');
    const lastUndo = undoStack[undoStack.length - 1];
    const lastRedo = redoStack[redoStack.length - 1];
    if (undoRow) { undoRow.style.display = lastUndo ? "" : "none"; undoRow.querySelector("span").textContent = lastUndo ? "Undo " + lastUndo.label : "Undo"; }
    if (redoRow) { redoRow.style.display = lastRedo ? "" : "none"; redoRow.querySelector("span").textContent = lastRedo ? "Redo " + lastRedo.label : "Redo"; }
    const sepAfter = redoRow?.nextElementSibling;
    if (sepAfter?.classList.contains("menu-separator") && !lastUndo && !lastRedo) sepAfter.style.display = "none";
    const pasteRow = m.querySelector('[data-op="paste"]');
    pasteRow?.classList.toggle("is-disabled", !clip?.paths.length);
    if (pasteRow && !clip?.paths.length) systemFiles().then((r) => { if (r.paths.length) pasteRow.classList.remove("is-disabled"); });
    const del = m.querySelector('[data-op="delete"] span');
    if (del) del.textContent = many ? "Delete " + (ex().selection().length) + " items" : "Delete";
    const cp = m.querySelector('[data-op="copyPath"] span');
    if (cp) cp.textContent = many ? "Copy paths" : "Copy path";

    m.style.display = "block";
    m.style.visibility = "hidden";

    m.style.maxHeight = "";
    if (m.offsetHeight > window.innerHeight - 16) { m.style.maxHeight = (window.innerHeight - 16) + "px"; m.style.overflowY = "auto"; }
    const r = { width: m.offsetWidth, height: m.offsetHeight };
    const left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
    const top = y + r.height > window.innerHeight - 8
      ? Math.max(8, Math.min(y - r.height, window.innerHeight - r.height - 8))
      : y;

    m.style.left = Math.round(left) + "px";
    m.style.top = Math.round(top) + "px";
    m.style.visibility = "";
  }

  function containerDir() {
    if (!target) return ex().root();
    return target.kind === "dir" ? target.path : fsx().dirName(target.path);
  }

  function invalidName(name) {
    if (!name) return "Name cannot be empty";
    if (/[\\/:*?"<>|]/.test(name)) return 'A name cannot contain \\ / : * ? " < > |';
    if (name === "." || name === "..") return "That name is not allowed";
    return null;
  }

  function nestedParts(raw) {
    const parts = String(raw || "").trim().split(/[\\/]+/).filter(Boolean);
    if (!parts.length) return { error: "Name cannot be empty" };
    for (const p of parts) {
      const bad = invalidName(p);
      if (bad) return { error: bad };
    }
    return { parts };
  }

  function joinParts(dir, parts) {
    return parts.reduce((acc, p) => fsx().joinPath(acc, p), dir);
  }

  function expandChain(dir, parts) {
    let cur = dir;
    ex().expand(cur);
    for (const p of parts) {
      cur = fsx().joinPath(cur, p);
      ex().expand(cur);
    }
  }

  async function guardExists(path) {
    try {
      if (await fsx().exists(path)) {
        toast(fsx().baseName(path) + " already exists", "warn");
        return true;
      }
    } catch (_) {}
    return false;
  }

  function uniqueCopy(path) {
    const dir = fsx().dirName(path);
    const name = fsx().baseName(path);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    return (n) => fsx().joinPath(dir, stem + (n === 1 ? " copy" : ` copy ${n}`) + ext);
  }

  function inlineName(path, kind, old) {
    const row = document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(path)}"]`);
    const label = row?.querySelector(".file-label");
    if (!row || !label) return window.ui.prompt("Rename", old, "Rename", { stem: kind !== "dir" });
    closeMenu();
    ex().holdRender?.(true);
    const input = document.createElement("input");
    input.className = "tree-rename";
    input.value = old;
    input.spellcheck = false;
    input.setAttribute("autocomplete", "off");
    input.setAttribute("aria-label", "New name for " + old);
    label.style.display = "none";
    label.after(input);
    row.draggable = false;
    row.classList.add("is-renaming");
    input.focus();
    const dot = old.lastIndexOf(".");
    input.setSelectionRange(0, kind !== "dir" && dot > 0 ? dot : old.length);
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        input.remove();
        label.style.display = "";
        row.draggable = true;
        row.classList.remove("is-renaming");
        ex().holdRender?.(false);
        document.getElementById("file-tree")?.focus({ preventScroll: true });
        resolve(value);
      };
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); finish(null); return; }
        if (e.key !== "Enter") return;
        e.preventDefault();
        const value = input.value.trim();
        const bad = value && value !== old ? invalidName(value) : "";
        if (bad) { input.classList.add("is-bad"); input.title = bad; toast(bad, "warn"); return; }
        finish(value || null);
      });
      input.addEventListener("input", () => { input.classList.remove("is-bad"); input.title = ""; });
      input.addEventListener("blur", () => setTimeout(() => {
        if (done) return;
        const value = input.value.trim();
        finish(value && !invalidName(value) ? value : null);
      }, 0));
      for (const type of ["mousedown", "click", "dblclick", "contextmenu"]) input.addEventListener(type, (e) => e.stopPropagation());
    });
  }

  const undoStack = [];
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

  const redoStack = [];

  document.addEventListener("cooper:folder-changed", () => { undoStack.length = 0; redoStack.length = 0; });

  function remember(label, undo, redo) {
    undoStack.push({ label, undo, redo });
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
  }

  const restorePaths = (paths) => invoke("restore_from_trash", { paths });
  const swap = (pairs) => pairs.map(({ from, to }) => ({ from: to, to: from }));

  async function trashPaths(paths) {
    const live = [];
    for (const p of paths) if (await fsx().exists(p).catch(() => false)) live.push(p);
    if (!live.length) return;
    for (const p of live) await ex().closeUnder(p);
    await invoke("move_to_trash", { paths: live });
  }

  async function moveBack(pairs) {
    for (const { from, to } of [...pairs].reverse()) {
      if (await fsx().exists(from).catch(() => false)) throw new Error(fsx().baseName(from) + " exists again");
      if (!(await fsx().exists(to).catch(() => false))) throw new Error(fsx().baseName(to) + " is gone");
      await lspMove([{ from: to, to: from }], () => fsx().rename(to, from));
      await ex().relocate(to, from);
    }
  }

  function rememberMoves(pairs) {
    if (!pairs.length) return;
    const label = pairs.length === 1 ? "move of " + fsx().baseName(pairs[0].from) : "move of " + pairs.length + " items";
    remember(label, () => moveBack(pairs), () => moveBack(swap(pairs).reverse()));
  }

  async function undoLast() {
    const fromTree = !!document.activeElement?.closest?.("#file-tree");
    const step = undoStack.pop();
    if (!step) { toast("Nothing to undo in the file tree", "info", 2500); return false; }
    try {
      await step.undo();
      if (step.redo) redoStack.push(step);
      window.app.searchCache?.clear();
      await ex().refresh();
      toast("Undone: " + step.label + (step.redo ? " · Ctrl+Shift+Z redoes it" : ""), "ok", 3000);
      if (fromTree) document.getElementById("file-tree")?.focus({ preventScroll: true });
      return true;
    } catch (err) {
      console.warn("[Cooper] undo:", err);
      toast("Could not undo the " + step.label + ": " + String(err?.message || err).slice(0, 120), "err", 6000);
      return false;
    }
  }

  async function redoLast() {
    const fromTree = !!document.activeElement?.closest?.("#file-tree");
    const step = redoStack.pop();
    if (!step) { toast("Nothing to redo in the file tree", "info", 2500); return false; }
    try {
      await step.redo();
      undoStack.push(step);
      window.app.searchCache?.clear();
      await ex().refresh();
      toast("Redone: " + step.label, "ok", 3000);
      if (fromTree) document.getElementById("file-tree")?.focus({ preventScroll: true });
      return true;
    } catch (err) {
      console.warn("[Cooper] redo:", err);
      toast("Could not redo the " + step.label + ": " + String(err?.message || err).slice(0, 120), "err", 6000);
      return false;
    }
  }

  async function inlineCreate(dir, kind) {
    const label = kind === "dir" ? "New folder (use / for subfolders)" : "New file (use / for subfolders)";
    const fallback = () => window.ui.prompt(label, kind === "dir" ? "new-folder" : "untitled.txt", "Create");
    const tree = document.getElementById("file-tree");
    if (!tree || !ex().root()) return fallback();
    closeMenu();
    const root = ex().root().replace(/[\\/]+$/, "");
    const at = String(dir).replace(/[\\/]+$/, "");
    if (at !== root) { ex().expand(at); await ex().rerender?.(); }
    const box = at === root ? tree : tree.querySelector(`.file-children[data-box="${CSS.escape("box|" + at + "|file-children")}"]`);
    if (!box) return fallback();
    ex().holdRender?.(true);
    const row = document.createElement("div");
    row.className = "file-item is-creating" + (kind === "dir" ? " folder" : "");
    const chev = document.createElement("i");
    chev.className = "chevron";
    const icon = document.createElement("i");
    icon.className = "ic file-icon";
    const paint = (name) => { icon.innerHTML = window.Icons?.svg?.(kind === "dir" ? "folder" : window.Icons.forFile?.(name || "x.txt"), 15) || ""; };
    paint("");
    const input = document.createElement("input");
    input.className = "tree-rename";
    input.spellcheck = false;
    input.setAttribute("autocomplete", "off");
    input.setAttribute("aria-label", label);
    input.placeholder = kind === "dir" ? "folder name" : "file name";
    row.append(chev, icon, input);
    const firstFile = kind === "dir" ? box.querySelector(":scope > .file-item") : [...box.children].find((n) => n.classList?.contains("file-item") && n.dataset.kind === "file") || null;
    box.insertBefore(row, firstFile);
    row.scrollIntoView({ block: "nearest" });
    input.focus();
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        row.remove();
        ex().holdRender?.(false);
        tree.focus({ preventScroll: true });
        resolve(value);
      };
      input.addEventListener("input", () => { input.classList.remove("is-bad"); input.title = ""; if (kind !== "dir") paint(input.value.split(/[\\/]/).pop()); });
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); finish(null); return; }
        if (e.key !== "Enter") return;
        e.preventDefault();
        const value = input.value.trim();
        if (!value) { finish(null); return; }
        const { error } = nestedParts(value);
        if (error) { input.classList.add("is-bad"); input.title = error; toast(error, "warn"); return; }
        finish(value);
      });
      input.addEventListener("blur", () => setTimeout(() => {
        if (done) return;
        const value = input.value.trim();
        finish(value && !nestedParts(value).error ? value : null);
      }, 0));
      for (const type of ["mousedown", "click", "dblclick", "contextmenu"]) input.addEventListener(type, (e) => e.stopPropagation());
    });
  }

  const ops = {
    async createFile() {
      const dir = containerDir();
      if (!dir) { toast("Open a folder first", "warn"); return; }

      const name = await inlineCreate(dir, "file");
      if (!name) return;

      const { parts, error } = nestedParts(name);
      if (error) { toast(error, "warn"); return; }

      const path = joinParts(dir, parts);
      if (await guardExists(path)) return;

      try {
        const firstNew = parts.length > 1 ? await firstMissing(dir, parts.slice(0, -1)) : null;
        if (parts.length > 1) await fsx().mkdir(joinParts(dir, parts.slice(0, -1)));
        await fsx().writeText(path, "");
        remember("new file " + fsx().baseName(path), () => trashPaths([firstNew || path]), () => restorePaths([firstNew || path]));
        expandChain(dir, parts.slice(0, -1));
        await ex().refresh();
        await ex().open(path);
      } catch (err) {
        console.error("[Cooper] createFile:", err);
        toast("Could not create " + name, "err");
      }
    },

    async createFolder() {
      const dir = containerDir();
      if (!dir) { toast("Open a folder first", "warn"); return; }

      const name = await inlineCreate(dir, "dir");
      if (!name) return;

      const { parts, error } = nestedParts(name);
      if (error) { toast(error, "warn"); return; }

      const path = joinParts(dir, parts);
      if (await guardExists(path)) return;

      try {
        const firstNew = await firstMissing(dir, parts);
        await fsx().mkdir(path);
        remember("new folder " + fsx().baseName(path), () => trashPaths([firstNew || path]), () => restorePaths([firstNew || path]));
        expandChain(dir, parts);
        await ex().refresh();
      } catch (err) {
        console.error("[Cooper] mkdir:", err);
        toast("Could not create " + name, "err");
      }
    },

    async duplicateFile() {
      if (!target) { toast("Select a file or folder to duplicate", "warn"); return; }

      const next = uniqueCopy(target.path);
      let path = null;

      for (let n = 1; n < 100; n++) {
        const candidate = next(n);
        try {
          if (!(await fsx().exists(candidate))) { path = candidate; break; }
        } catch (_) { path = candidate; break; }
      }
      if (!path) { toast("Too many copies already", "warn"); return; }

      try {
        await copyTree(target.path, path);
        remember("copy " + fsx().baseName(path), () => trashPaths([path]), () => restorePaths([path]));
        await ex().refresh();
        toast(fsx().baseName(path) + " created", "ok");
      } catch (err) {
        console.error("[Cooper] copyFile:", err);
        toast("Could not duplicate", "err");
      }
    },

    cleanBuild() {
      if (!target) return;
      const dir = target.kind === "dir" ? target.path : fsx().dirName(target.path);
      window.app.cleanBuildFiles?.(dir);
    },

    searchInFolder() {
      if (!target) return;
      const dir = target.kind === "dir" ? target.path : fsx().dirName(target.path);
      window.ui.searchInFolder?.(dir);
    },

    async open() {
      if (target?.kind === "dir" || !target) return;
      await window.app.openFile(target.path);
    },

    undo() { return undoLast(); },
    redo() { return redoLast(); },

    async openSide() {
      if (target?.kind === "dir" || !target) return;
      await window.app.openFile(target.path);
      ex().split?.();
    },

    async openInTerminal() {
      const dir = containerDir();
      if (!dir) return;
      const name = fsx().baseName(dir) || dir;
      const s = window.app.newTerminal?.(name);
      if (!s) { toast("The terminal is not available", "err"); return; }
      s.named = true;
      if (!document.getElementById("bottom-panel")?.classList.contains("open")) window.ui.toggleBottomPanel?.("terminal");
      else window.ui.bottomView?.("terminal");
      await window.app.runCommand('cd "' + dir.replace(/"/g, '\\"') + '"', { session: s, remember: false });
    },

    collapseAll() {
      return ex().collapseAll?.();
    },

    async reveal() {
      const invoke = (cmd, args) => window.fileOps.system(cmd, args);
      const path = target?.path || ex().root();
      const dir = target?.kind === "dir" ? path : fsx().dirName(path);
      if (target?.kind !== "dir") {
        const win = /windows/i.test(navigator.userAgent);
        const r = await invoke("proc_run", win
          ? { program: "explorer", args: ["/select," + path], cwd: "", timeout: 10 }
          : { program: "gdbus", args: ["call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1", "--method", "org.freedesktop.FileManager1.ShowItems", "['" + monaco.Uri.file(path).toString().replace(/'/g, "%27") + "']", ""], cwd: "", timeout: 10 }).catch(() => null);
        if (r && (win || r.code === 0)) return;
      }
      try { await invoke("open_path", { path: dir }); }
      catch (e) { toast("Could not open the file manager: " + (e?.message || e), "err"); }
    },

    async compareSelected() {
      const [a, b] = ex().selection?.() || [];
      if (!a || !b) return;
      if (ex().kindOf?.(a) === "dir" && ex().kindOf?.(b) === "dir") { window.app.folderCompare?.open(a, b); return; }
      let other;
      try { other = await fsx().readText(b); } catch (e) { toast("Could not read " + fsx().baseName(b), "err"); return; }
      await window.app.openFile(a);
      window.ui.diffAgainst?.(other, fsx().baseName(b) + "  ⟷  " + fsx().baseName(a));
    },

    async fileHistory() {
      if (!target || target.kind === "dir") return;
      await window.app.gitExtra?.showHistory(target.path);
    },

    async askAI() {
      const path = target?.path || ex().root();
      const root = ex().root();
      const rel = root && path.startsWith(root) ? path.slice(root.length + 1) || "." : path;
      window.app.aiChat?.open?.();
      window.app.aiChat?.focusInput?.((target?.kind === "dir" ? "About the folder " : "About ") + rel + ": ");
    },

    async copyRelativePath() {
      const root = ex().root();
      const list = selection().map((p) => (root && p.startsWith(root) ? p.slice(root.length + 1) : p));
      if (!list.length) return;
      try { await navigator.clipboard.writeText(list.join("\n")); toast(list.length > 1 ? "Relative paths copied" : "Relative path copied", "ok"); }
      catch (_) { toast("Could not copy the path", "err"); }
    },

    async copyPath() {
      const list = selection();
      if (!list.length) return;
      const text = list.join("\n");
      try {
        await navigator.clipboard.writeText(text);
        toast("Path copied", "ok");
      } catch (_) {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); toast("Path copied", "ok"); }
        catch (_) { toast("Could not copy path", "err"); }
        ta.remove();
      }
    },

    async rename() {
      if (!target) return;

      const old = fsx().baseName(target.path);
      const name = await inlineName(target.path, target.kind, old);
      if (!name || name === old) return;

      const bad = invalidName(name);
      if (bad) { toast(bad, "warn"); return; }

      const from = target.path;
      const dir = fsx().dirName(from);
      const path = fsx().joinPath(dir, name);
      const caseOnly = name.toLowerCase() === old.toLowerCase();
      if (!caseOnly && await guardExists(path)) return;
      if (caseOnly) {
        const siblings = await fsx().readDir(dir).catch(() => []);
        if (siblings.some((e) => e.name === name)) { toast(name + " already exists", "warn"); return; }
      }

      try {
        if (caseOnly) {
          const temp = fsx().joinPath(dir, name + ".cooper-tmp-" + Date.now());
          await fsx().rename(from, temp);
          await fsx().rename(temp, path);
        } else {
          await lspMove([{ from, to: path, dir: target.kind === "dir" }], () => fsx().rename(from, path));
        }
        if (caseOnly) {
          const flip = async (a, b) => {
            const temp = fsx().joinPath(dir, fsx().baseName(a) + ".cooper-tmp-" + Date.now());
            await fsx().rename(a, temp);
            await fsx().rename(temp, b);
            await ex().relocate(a, b);
          };
          remember("rename to " + name, () => flip(path, from), () => flip(from, path));
        } else {
          remember("rename to " + name, () => moveBack([{ from, to: path }]), () => moveBack([{ from: path, to: from }]));
        }
        window.app.searchCache?.clear();
        await ex().relocate(from, path);
        await ex().refresh();
        toast("Renamed to " + name, "ok");
      } catch (err) {
        console.error("[Cooper] rename:", err);
        toast("Could not rename " + old, "err");
      }
    },

    async delete() {
      const list = selection();
      if (!list.length) return;
      const fromTree = !!document.activeElement?.closest?.("#file-tree") || !!document.querySelector("#file-tree .file-item.context");
      const kinds = await Promise.all(list.map(kindOf));
      const name = fsx().baseName(list[0]);

      const ok = await window.ui.confirm(
        list.length > 1
          ? `Move ${list.length} items (${list.slice(0, 3).map((p) => fsx().baseName(p)).join(", ")}${list.length > 3 ? "…" : ""}) to the trash?`
          : kinds[0] === "dir"
            ? `Move the folder “${name}” and everything inside it to the trash?`
            : `Move “${name}” to the trash?`,
        "Move to trash"
      );
      if (!ok) return;

      const label = list.length > 1 ? list.length + " items" : name;
      try {
        for (const p of list) await ex().closeUnder(p);
        try {
          await window.__TAURI__.core.invoke("move_to_trash", { paths: list });
          const gone = list.slice();
          remember("delete of " + label, async () => {
            for (const p of gone) if (await fsx().exists(p).catch(() => false)) throw new Error(fsx().baseName(p) + " exists again");
            await invoke("restore_from_trash", { paths: gone });
          }, () => trashPaths(gone));
          toast(label + " moved to the trash · Ctrl+Z in the tree brings it back", "ok", 4000);
        } catch (err) {
          console.warn("[Cooper] trash:", err);
          const gone = await window.ui.confirm(
            `${label} could not be moved to the trash (${String(err?.message || err).slice(0, 80)}). Delete permanently?`,
            "Delete permanently"
          );
          if (!gone) return;
          for (let i = 0; i < list.length; i++) {
            if (await fsx().exists(list[i]).catch(() => false)) await fsx().remove(list[i], kinds[i] === "dir");
          }
          toast(label + " deleted", "ok");
        }
        if (clip) {
          clip.paths = clip.paths.filter((p) => !list.some((d) => ex().isUnder(p, d)));
          if (!clip.paths.length) clearClipboard();
        }
        ex().select([]);
        window.app.searchCache?.clear();
        await ex().refresh();
        const tree = document.getElementById("file-tree");
        if (fromTree || !document.activeElement || document.activeElement === document.body) tree?.focus({ preventScroll: true });
      } catch (err) {
        console.error("[Cooper] remove:", err);
        toast("Could not delete " + label, "err");
      }
    },

    copy() { toClipboard("copy"); },
    cut() { toClipboard("cut"); },

    async paste() {
      if (clip?.ready) await clip.ready;
      const outside = await systemFiles();
      const fromSystem = outside.paths.length && (!clip?.paths.length || outside.key !== clip.systemKey);
      if (!fromSystem && !clip?.paths.length) { toast("Nothing to paste · copy files here or in your file manager first", "info"); return; }
      const into = pasteDir();
      if (!into) return;
      const { mode, paths } = fromSystem ? { mode: outside.cut ? "cut" : "copy", paths: outside.paths } : clip;
      const project = ex().root();
      let done = 0, renamed = 0, skipped = 0, failed = 0;
      const made = [];
      const moved = [];

      const busy = setTimeout(() => toast((mode === "cut" ? "Moving" : "Copying") + " " + paths.length + " items…", "info", 2500), 600);
      for (const src of paths) {
        try {
          if (!(await fsx().exists(src))) { skipped++; continue; }
          if (ex().isUnder(into, src)) { toast("A folder cannot be pasted into itself", "warn"); skipped++; continue; }
          const sameDir = fsx().dirName(src).replace(/[\\/]+$/, "") === into.replace(/[\\/]+$/, "");
          if (mode === "cut" && sameDir) { skipped++; continue; }

          let dest = fsx().joinPath(into, fsx().baseName(src));
          if (await fsx().exists(dest)) { dest = await freeName(dest); renamed++; }
          if (!dest) { failed++; continue; }

          if (mode === "cut") { await moveTo(src, dest); moved.push({ from: src, to: dest }); }
          else await copyTree(src, dest);
          made.push(dest);
          done++;
        } catch (err) {
          console.error("[Cooper] paste:", src, err);
          failed++;
        }
      }
      clearTimeout(busy);

      if (mode === "cut") rememberMoves(moved);
      else if (made.length) { const copies = made.slice(); remember(copies.length === 1 ? "paste of " + fsx().baseName(copies[0]) : "paste of " + copies.length + " items", () => trashPaths(copies), () => restorePaths(copies)); }
      if (mode === "cut" && !fromSystem) clearClipboard();
      window.app.searchCache?.clear();
      if (ex().root() === project) {
        ex().expand(into);
        await ex().refresh();
        if (ex().root() === project) {
          ex().select(made, made[made.length - 1]);
          if (made.length) ex().focusRow?.(made[made.length - 1]);
        }
      }

      const verb = mode === "cut" ? "moved" : "copied";
      const parts = [done + (done === 1 ? " item " : " items ") + verb];
      if (renamed) parts.push(renamed + " renamed so nothing was overwritten");
      if (skipped) parts.push(skipped + " skipped");
      if (failed) parts.push(failed + " failed");
      toast(parts.join(" · "), failed ? "warn" : "ok", failed || renamed ? 6000 : 3000);
    },
  };

  let clip = null;

  function selection() {
    const list = ex().selection?.() || [];
    if (target && !list.includes(target.path)) return [target.path];
    return list.length ? list : target ? [target.path] : [];
  }

  async function kindOf(path) {
    const known = ex().kindOf?.(path);
    if (known) return known;
    const st = await fsx().stat(path);
    return st?.isDirectory ? "dir" : "file";
  }

  async function systemFiles() {
    try {
      const r = await invoke("clipboard_files");
      const paths = (r?.paths || []).filter(Boolean);
      return { cut: !!r?.cut, paths, key: (r?.cut ? "cut\n" : "copy\n") + paths.join("\n") };
    } catch (_) {
      return { cut: false, paths: [], key: "" };
    }
  }

  function toClipboard(mode) {
    const list = selection().filter((p) => p !== ex().root());
    if (!list.length) return;
    clip = { mode, paths: list, systemKey: null };
    const mine = clip;
    mine.ready = systemFiles().then((r) => { mine.systemKey = r.key; });
    ex().setCut?.(mode === "cut" ? list : []);
    toast((list.length === 1 ? fsx().baseName(list[0]) : list.length + " items") +
      (mode === "cut" ? " cut · paste with Ctrl+V" : " copied · paste with Ctrl+V"), "info", 2000);
  }

  function clearClipboard() {
    clip = null;
    ex().setCut?.([]);
  }

  function pasteDir() {
    const kb = document.querySelector("#file-tree .file-item.kb:not(.is-empty)");
    let t = target || (kb ? { path: kb.dataset.path, kind: kb.dataset.kind } : null);
    if (!t) {
      const last = (ex().selection?.() || []).slice(-1)[0];
      if (last) t = { path: last, kind: ex().kindOf?.(last) || "file" };
    }
    if (!t) return ex().root();
    return t.kind === "dir" ? t.path : fsx().dirName(t.path);
  }

  async function freeName(path) {
    const next = uniqueCopy(path);
    for (let n = 1; n < 1000; n++) {
      const candidate = next(n);
      if (!(await fsx().exists(candidate).catch(() => false))) return candidate;
    }
    return null;
  }

  async function copyTree(src, dest) {
    const st = await fsx().stat(src);
    if (!st?.isDirectory) { await fsx().copyFile(src, dest); return; }
    await fsx().mkdir(dest);
    for (const e of await fsx().readDir(src)) {
      await copyTree(fsx().joinPath(src, e.name), fsx().joinPath(dest, e.name));
    }
  }

  async function moveTo(src, dest) {
    await lspMove([{ from: src, to: dest }], async () => {
      try {
        await fsx().rename(src, dest);
      } catch (err) {
        await copyTree(src, dest);
        const st = await fsx().stat(src);
        await fsx().remove(src, !!st?.isDirectory);
      }
    });
    await ex().relocate(src, dest);
  }

  async function firstMissing(dir, parts) {
    let at = dir;
    for (const part of parts) {
      at = fsx().joinPath(at, part);
      if (!(await fsx().exists(at).catch(() => false))) return at;
    }
    return null;
  }

  window.fileOps = Object.assign(window.fileOps || {}, { clearClipboard, clipboard: () => clip && { ...clip, paths: [...clip.paths] }, rememberMoves, undo: undoLast, redo: redoLast, undoCount: () => undoStack.length, redoCount: () => redoStack.length });

  window.fileOps = Object.assign(window.fileOps || {}, ops, {
    system: (cmd, args) => window.__TAURI__.core.invoke(cmd, args),
    newHere(kind) {
      const last = (ex().selection?.() || []).slice(-1)[0];
      target = last ? { path: last, kind: ex().kindOf?.(last) || "file" } : null;
      return kind === "dir" ? ops.createFolder() : ops.createFile();
    },
  });

  function wire() {
    const tree = el("file-tree");
    const m = menu();
    if (!tree || !m) return;

    tree.addEventListener("contextmenu", (e) => {
      if (!ex().root()) return;
      e.preventDefault();

      const row = e.target.closest(".file-item:not(.is-empty)");
      target = row
        ? { path: row.dataset.path, kind: row.dataset.kind }
        : { path: ex().root(), kind: "dir" };
      if (row && !row.classList.contains("selected")) ex().select([row.dataset.path], row.dataset.path);
      if (!row) { ex().clearFocus?.(); ex().select([]); }

      tree.querySelectorAll(".file-item.context").forEach((n) => n.classList.remove("context"));
      row?.classList.add("context");

      openMenu(e.clientX, e.clientY);
    });

    m.addEventListener("click", async (e) => {
      const item = e.target.closest("[data-op]");
      closeMenu();
      if (!item || item.classList.contains("is-disabled")) return;
      await ops[item.dataset.op]?.();
    });

    document.addEventListener("mousedown", (e) => {
      if (m.style.display === "none") return;
      if (e.target.closest("#context-menu")) return;
      closeMenu();
      tree.querySelectorAll(".file-item.context").forEach((n) => n.classList.remove("context"));
    });

    document.addEventListener("keydown", (e) => {
      if (!menuOpen()) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); tree.focus(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const list = menuRows();
        const at = list.findIndex((n) => n.classList.contains("is-hot"));
        list[at]?.classList.remove("is-hot");
        const next = e.key === "ArrowDown" ? (at + 1) % list.length : (at <= 0 ? list.length - 1 : at - 1);
        list[next]?.classList.add("is-hot");
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        menuRows().find((n) => n.classList.contains("is-hot"))?.click();
      }
    }, true);

    m.addEventListener("mousemove", () => m.querySelectorAll(".is-hot").forEach((n) => n.classList.remove("is-hot")));

    window.addEventListener("resize", closeMenu);
    document.addEventListener("scroll", closeMenu, true);

    tree.addEventListener("keydown", (e) => {
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
        if (!ex().root()) return;
        e.preventDefault();
        e.stopPropagation();
        const row = tree.querySelector(".file-item.kb:not(.is-empty)");
        target = row ? { path: row.dataset.path, kind: row.dataset.kind } : { path: ex().root(), kind: "dir" };
        row?.classList.add("context");
        const r = (row || tree).getBoundingClientRect();
        openMenu(r.left + 24, row ? r.bottom : r.top + 8);
        menuRows()[0]?.classList.add("is-hot");
        return;
      }
      const keys = window.app.keys;
      if (!keys) return;
      const clipOp = keys.is(e, "tree.copy") ? "copy" : keys.is(e, "tree.cut") ? "cut" : keys.is(e, "tree.paste") ? "paste" : null;
      if (clipOp) {
        e.preventDefault();
        e.stopPropagation();
        target = null;
        ops[clipOp]();
        return;
      }

      if (keys.is(e, "tree.undo")) { e.preventDefault(); e.stopPropagation(); undoLast(); return; }
      if (keys.is(e, "tree.redo")) { e.preventDefault(); e.stopPropagation(); redoLast(); return; }
      if (keys.is(e, "tree.openSide")) {
        const kb = tree.querySelector(".file-item.kb");
        if (kb && kb.dataset.kind === "file") { e.preventDefault(); e.stopPropagation(); target = { path: kb.dataset.path, kind: "file" }; ops.openSide(); }
        return;
      }

      const del = keys.is(e, "tree.delete");
      if (del && (ex().selection?.() || []).length > 1) {
        e.preventDefault();
        target = null;
        ops.delete();
        return;
      }

      const row = tree.querySelector(".file-item.kb");
      if (!row) return;

      if (del) {
        e.preventDefault();
        target = { path: row.dataset.path, kind: row.dataset.kind };
        ops.delete();
      } else if (keys.is(e, "tree.rename")) {
        e.preventDefault();
        target = { path: row.dataset.path, kind: row.dataset.kind };
        ops.rename();
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
