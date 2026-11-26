(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const isWin = /windows/i.test(navigator.userAgent);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function ago(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    for (const [name, size] of [["day", 86400], ["hour", 3600], ["minute", 60]]) if (s >= size) { const n = Math.floor(s / size); return n + " " + name + (n === 1 ? "" : "s") + " ago"; }
    return "just now";
  }

  const sizeText = (n) => (n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB");

  function settingsSearch() {
    const panel = document.getElementById("panel-settings");
    const box = panel?.querySelector(".settings-container");
    if (!box || box.querySelector(".settings-search")) return;
    const wrap = el("div", "settings-search");
    const input = el("input", "themed-input");
    input.type = "search";
    input.id = "settings-search";
    input.placeholder = "Search settings";
    input.spellcheck = false;
    const count = el("span", "settings-search-count");
    wrap.append(input, count);
    box.prepend(wrap);
    const textOf = (item) => {
      const key = /updateConfig\('([^']+)'/.exec(item.innerHTML)?.[1] || "";
      return [item.querySelector("label")?.textContent, item.querySelector(".setting-hint")?.textContent, key].filter(Boolean).join(" ").toLowerCase();
    };
    const run = () => {
      const q = input.value.trim().toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      panel.classList.toggle("is-searching", !!words.length);
      let hits = 0;
      for (const group of panel.querySelectorAll(".setting-group")) {
        const title = (group.querySelector(".setting-title")?.textContent || "").toLowerCase();
        let groupHits = 0;
        for (const item of group.querySelectorAll(".setting-item")) {
          const text = title + " " + textOf(item);
          const ok = !words.length || words.every((w) => text.includes(w));
          item.classList.toggle("search-miss", !ok);
          if (ok) groupHits++;
        }
        group.classList.toggle("search-hit", !!words.length && groupHits > 0);
        group.classList.toggle("search-empty", !!words.length && groupHits === 0);
        hits += groupHits;
      }
      count.textContent = words.length ? (hits ? hits + " found" : "Nothing found") : "";
    };
    input.addEventListener("input", run);
    input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") { input.value = ""; run(); } });
    window.app.settingsSearch = (q) => { input.value = q || ""; run(); return [...panel.querySelectorAll(".setting-item:not(.search-miss) > label:first-child")].map((l) => l.textContent.trim()); };
  }

  async function historyOf(path) {
    return invoke("history_list", { path });
  }

  async function pickVersion(path, verb) {
    const list = await historyOf(path).catch(() => []);
    if (!list.length) { toast("No saved versions of " + fsx().baseName(path) + " yet · Cooper keeps one each time you save", "info", 5000); return null; }
    const hit = await window.ui.pick(verb + " · " + fsx().baseName(path), list.map((v, i) => ({ label: (i === 0 ? "Last save · " : "") + ago(v.time), detail: new Date(v.time).toLocaleString() + " · " + sizeText(v.size), v })));
    if (!hit?.v) return null;
    return { ...hit.v, text: await invoke("history_read", { path, id: hit.v.id }) };
  }

  const activeFile = () => {
    const p = ex()?.active?.();
    return p && !ex().isUntitled?.(p) && !ex().viewerOf?.(p) ? p : null;
  };

  async function compareVersion(path) {
    path = path || activeFile();
    if (!path) { toast("Open a file first", "info", 3000); return null; }
    const v = await pickVersion(path, "Compare with a saved version");
    if (!v) return null;
    await window.app.openFile(path);
    window.ui.diffAgainst?.(v.text, "Saved " + ago(v.time) + "  ⟷  Editor");
    return v;
  }

  async function restoreVersion(path) {
    path = path || activeFile();
    if (!path) { toast("Open a file first", "info", 3000); return null; }
    const v = await pickVersion(path, "Restore a saved version");
    if (!v) return null;
    await window.app.openFile(path);
    const model = window.editor?.getModel();
    if (!model) return null;
    model.pushStackElement();
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: v.text }], () => null);
    model.pushStackElement();
    toast("Restored the version from " + ago(v.time) + " · save to keep it, or undo", "info", 5000);
    return v;
  }

  function jsonc(text) {
    let out = "";
    for (let i = 0; i < text.length; i++) {
      const c = text[i], n = text[i + 1];
      if (c === '"') {
        let j = i + 1;
        while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
        out += text.slice(i, j + 1);
        i = j;
      } else if (c === "/" && n === "/") {
        while (i < text.length && text[i] !== "\n") i++;
        out += "\n";
      } else if (c === "/" && n === "*") {
        i += 2;
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
        i++;
      } else if (c === ",") {
        let j = i + 1;
        while (j < text.length && /\s/.test(text[j])) j++;
        if (text[j] !== "}" && text[j] !== "]") out += c;
      } else out += c;
    }
    return JSON.parse(out);
  }

  function context() {
    const root = ex()?.root?.() || "";
    const file = activeFile() || "";
    const ed = window.editor;
    const sel = ed?.getModel() && ed.getSelection() ? ed.getModel().getValueInRange(ed.getSelection()) : "";
    const base = file ? fsx().baseName(file) : "";
    return {
      workspaceFolder: root, workspaceRoot: root, workspaceFolderBasename: root ? fsx().baseName(root) : "", cwd: root,
      file, fileDirname: file ? fsx().dirName(file) : "", fileBasename: base, fileBasenameNoExtension: base.replace(/\.[^.]+$/, ""),
      fileExtname: (/\.[^.]+$/.exec(base) || [""])[0], relativeFile: file && root && file.startsWith(root) ? file.slice(root.length + 1) : file,
      lineNumber: String(ed?.getPosition()?.lineNumber || ""), selectedText: sel, pathSeparator: isWin ? "\\" : "/", userHome: window.app.places?.home || "",
    };
  }

  function fill(v, ctx) {
    if (typeof v === "string") return v.replace(/\$\{(env:)?([\w.]+)\}/g, (m, env, name) => (env ? "" : ctx[name] ?? m));
    if (Array.isArray(v)) return v.map((x) => fill(x, ctx));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, ctx)]));
    return v;
  }

  const OS = isWin ? "windows" : /mac/i.test(navigator.platform) ? "osx" : "linux";
  const forOs = (t) => (t && t[OS] ? { ...t, ...t[OS] } : t);

  const quote = (a) => {
    const s = String(a);
    if (/^[\w@%+=:,./-]+$/.test(s)) return s;
    return isWin ? '"' + s.replace(/"/g, '\\"') + '"' : "'" + s.replace(/'/g, "'\\''") + "'";
  };

  const V = { tasks: [], configs: [], registered: [], error: "" };

  function taskLine(t, seen = new Set()) {
    t = forOs(t);
    if (seen.has(t.label)) throw new Error("Task " + t.label + " depends on itself");
    seen.add(t.label);
    const before = (Array.isArray(t.dependsOn) ? t.dependsOn : t.dependsOn ? [t.dependsOn] : []).map((name) => {
      const dep = V.tasks.find((x) => x.label === name);
      if (!dep) throw new Error("Task " + t.label + " needs a task called " + name + " that is not in tasks.json");
      return taskLine(dep, seen);
    });
    let own = "";
    if (t.type === "npm") own = "npm run " + quote(t.script || "");
    else if (t.command) {
      const cmd = typeof t.command === "string" ? t.command : t.command?.value || "";
      const args = (t.args || []).map((a) => (typeof a === "string" ? a : a?.value || ""));
      own = t.type === "process" ? [cmd, ...args].map(quote).join(" ") : [cmd, ...args.map(quote)].join(" ");
    }
    const env = t.options?.env && typeof t.options.env === "object" ? Object.entries(t.options.env).filter(([k]) => /^[A-Za-z_]\w*$/.test(k)) : [];
    if (own && env.length) {
      if (isWin) own = env.map(([k, v]) => "$env:" + k + "=" + quote(v) + "; ").join("") + own;
      else own = "env " + env.map(([k, v]) => k + "=" + quote(v)).join(" ") + " " + (t.type === "process" ? own : "sh -c " + quote(own));
    }
    if (own && t.options?.cwd && before.length) own = "cd " + quote(t.options.cwd) + " && " + own;
    return [...before, own].filter(Boolean).join(" && ");
  }

  async function runTask(t) {
    if (typeof t === "string") t = V.tasks.find((x) => x.label === t) || null;
    if (!t) throw new Error("There is no such task in .vscode/tasks.json");
    const filled = fill(t, context());
    const line = taskLine(filled);
    if (!line) throw new Error("Task " + t.label + " has no command");
    const cwd = filled.options?.cwd || ex()?.root?.() || undefined;
    return window.app.runCommand(line, cwd ? { cwd } : {});
  }

  async function waitFor(session, ms = 600000) {
    const end = Date.now() + ms;
    await new Promise((r) => setTimeout(r, 300));
    while (session?.running && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
    return session?.lastExit ?? session?.exitCode ?? 0;
  }

  async function startConfig(cfg) {
    if (typeof cfg === "string") cfg = V.configs.find((x) => x.name === cfg) || null;
    if (!cfg) throw new Error("There is no such configuration in .vscode/launch.json");
    const filled = fill(forOs(cfg), context());
    if (filled.preLaunchTask) {
      const s = await runTask(filled.preLaunchTask);
      await waitFor(s);
    }
    const program = typeof filled.program === "string" ? filled.program : "";
    if (program && await fsx().exists(program).catch(() => false)) await window.app.openFile(program);
    await window.app.debug.startWith(filled);
    return filled;
  }

  async function loadVscode() {
    const root = ex()?.root?.();
    for (const id of V.registered) window.app.commands?.unregister?.(id);
    V.registered = [];
    V.tasks = [];
    V.configs = [];
    V.error = "";
    if (!root) return;
    const read = async (name) => {
      const p = fsx().joinPath(fsx().joinPath(root, ".vscode"), name);
      if (!(await fsx().exists(p).catch(() => false))) return null;
      try { return jsonc(await fsx().readText(p)); } catch (e) { V.error = ".vscode/" + name + ": " + errText(e); return null; }
    };
    const tasks = await read("tasks.json");
    const launch = await read("launch.json");
    V.tasks = (Array.isArray(tasks?.tasks) ? tasks.tasks : []).filter((t) => t && (t.label || t.taskName)).map((t) => ({ ...t, label: String(t.label || t.taskName) }));
    V.configs = (Array.isArray(launch?.configurations) ? launch.configurations : []).filter((c) => c && c.name);
    V.tasks.forEach((t, i) => {
      const id = "vscode.task." + i;
      window.app.commands?.register?.({ id, cat: "Task", title: t.label, run: () => runTask(t).catch((e) => toast(errText(e), "err", 6000)) });
      V.registered.push(id);
    });
    V.configs.forEach((c, i) => {
      const id = "vscode.launch." + i;
      window.app.commands?.register?.({ id, cat: "Debug", title: "Start " + c.name, run: () => startConfig(c).catch((e) => toast(errText(e), "err", 6000)) });
      V.registered.push(id);
    });
    if (V.error) toast(V.error, "warn", 7000);
  }

  function allTasks() {
    const own = (window.app.extensions?.tasks?.() || []).map((t) => ({ label: t.label, detail: "extension task", run: () => window.app.commands.exec(t.id) }));
    const vs = V.tasks.map((t) => ({ label: t.label, detail: "tasks.json" + (t.group ? " · " + (typeof t.group === "string" ? t.group : t.group.kind) : ""), run: () => runTask(t) }));
    return [...vs, ...own];
  }

  async function pickTask() {
    const list = allTasks();
    if (!list.length) { toast("No tasks · add them in .vscode/tasks.json or with an extension", "info", 5000); return null; }
    const hit = await window.ui.pick("Run a task", list);
    if (hit) await hit.run();
    return hit;
  }

  async function buildTask() {
    const isBuild = (t) => t.group === "build" || t.group?.kind === "build";
    const t = V.tasks.find((x) => isBuild(x) && x.group?.isDefault) || V.tasks.find(isBuild);
    if (!t) return pickTask();
    return runTask(t);
  }

  async function pickConfig() {
    if (!V.configs.length) { toast("There is no .vscode/launch.json in this folder", "info", 4000); return null; }
    const hit = await window.ui.pick("Start debugging with", V.configs.map((c) => ({ label: c.name, detail: [c.type, c.request, c.program].filter(Boolean).join(" · "), c })));
    if (hit?.c) await startConfig(hit.c).catch((e) => toast(errText(e), "err", 6000));
    return hit?.c || null;
  }

  async function newWindow(folder) {
    try { await invoke("new_window", { folder: folder || null }); return true; }
    catch (e) { toast(errText(e), "err", 6000); return false; }
  }

  async function folderInNewWindow() {
    let path = null;
    try { path = await TA().dialog.open({ directory: true, multiple: false, title: "Open a folder in a new window" }); } catch (_) {}
    if (path) return newWindow(path);
    return false;
  }

  function wire() {
    settingsSearch();
    const C = window.app.commands;
    const hasFile = () => !!activeFile();
    C?.register?.({ id: "file.localHistory", cat: "File", title: "Compare with a saved version…", when: hasFile, run: () => compareVersion() });
    C?.register?.({ id: "file.restoreVersion", cat: "File", title: "Restore a saved version…", when: hasFile, run: () => restoreVersion() });
    C?.register?.({ id: "task.run", cat: "Tasks", title: "Run a task…", run: pickTask });
    C?.register?.({ id: "task.build", cat: "Tasks", title: "Run the build task", run: () => buildTask().catch((e) => toast(errText(e), "err", 6000)) });
    C?.register?.({ id: "debug.launchConfig", cat: "Debug", title: "Start a launch.json configuration…", run: pickConfig });
    C?.register?.({ id: "window.new", cat: "Window", title: "New window", run: () => newWindow() });
    C?.register?.({ id: "window.openFolder", cat: "Window", title: "Open a folder in a new window…", run: folderInNewWindow });
    C?.register?.({ id: "view.searchSettings", cat: "View", title: "Search settings", run: () => {
      const right = document.getElementById("right-panel");
      if (!right?.classList.contains("open") || right.dataset.view !== "settings") window.ui.togglePanel("settings");
      setTimeout(() => document.getElementById("settings-search")?.focus(), 50);
    } });
    document.addEventListener("cooper:saved", (e) => {
      const d = e.detail || {};
      if (!d.path || ex()?.isUntitled?.(d.path)) return;
      invoke("history_save", { path: d.path, text: d.text, before: d.before ?? null }).catch(() => {});
    });
    document.addEventListener("cooper:folder-changed", () => loadVscode().catch(() => {}));
    document.addEventListener("cooper:saved", (e) => { if (/[\\/]\.vscode[\\/](tasks|launch)\.json$/.test(e.detail?.path || "")) loadVscode().catch(() => {}); });
    document.addEventListener("cooper:disk-changed", (e) => { if ((e.detail?.paths || []).some((p) => /[\\/]\.vscode[\\/](tasks|launch)\.json$/.test(p))) loadVscode().catch(() => {}); });
    if (ex()?.root?.()) loadVscode().catch(() => {});
  }

  window.app.workspace = {
    jsonc, fill, context, taskLine, runTask, startConfig, loadVscode, pickTask, buildTask, pickConfig, newWindow,
    tasks: () => V.tasks.map((t) => ({ label: t.label, group: t.group || "", line: (() => { try { return taskLine(fill(t, context())); } catch (e) { return "error: " + errText(e); } })() })),
    configs: () => V.configs.map((c) => ({ name: c.name, type: c.type, request: c.request })),
    history: historyOf, compareVersion, restoreVersion,
  };

  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
