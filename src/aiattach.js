(function () {
  "use strict";

  window.app = window.app || {};

  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const MAX_IMAGES = 4;
  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
  const MAX_FILE_CHARS = 120000;
  const MAX_FOLDER_CHARS = 80000;
  const MAX_FOLDER_LIST = 400;
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

  const A = { input: null, box: null, menu: null, images: [], files: [], folders: [], extras: [], at: 0, matches: [], onChange: null, items: new Map() };

  const SPECIAL = [
    { kind: "terminal", icon: "terminal", note: "latest commands and output in the terminal" },
    { kind: "git", icon: "git", note: "uncommitted changes (git status and diff)" },
    { kind: "problems", icon: "warning", note: "errors and warnings from the Problems panel" },
    { kind: "commit", icon: "git", note: "a commit: its message and changes", pick: true },
    { kind: "branch", icon: "git", note: "what this branch changed compared with another branch", pick: true },
    { kind: "chat", icon: "history", note: "an earlier chat in this project", pick: true },
    { kind: "rule", icon: "file", note: "a project rule from .cursor/rules or .cooper/rules", pick: true },
    { kind: "symbol", icon: "list", note: "a function, class or other symbol, with its code", pick: true },
    { kind: "pr", icon: "github", note: "a pull request on GitHub, with its changes", pick: true },
    { kind: "docs", icon: "link", note: "a documentation page: pick a saved one or paste its address", pick: true },
  ];
  const DOCS_MAX = 30;
  const looksLikeUrl = (q) => /^https?:\/\/\S+$/i.test(q) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(q);
  const specialOf = (kind) => SPECIAL.find((s) => s.kind === kind);
  const BLIND = { deepseek: "DeepSeek" };
  const extraLabel = (x) => "@" + x.kind + (x.label ? " " + x.label : "");
  const sameExtra = (a, b) => a.kind === b.kind && (a.arg || "") === (b.arg || "");

  function changed() {
    render();
    A.onChange?.();
  }

  function render() {
    if (!A.box) return;
    A.box.replaceChildren();
    for (const f of A.files) {
      const pill = el("span", "ai-att ai-att-file");
      pill.innerHTML = icon("file", 11);
      pill.append(el("span", null, f.rel));
      pill.title = f.path;
      pill.append(removeButton(() => { A.files = A.files.filter((x) => x !== f); changed(); }));
      A.box.append(pill);
    }
    for (const d of A.folders) {
      const pill = el("span", "ai-att ai-att-file ai-att-folder");
      pill.innerHTML = icon("folder", 11);
      pill.append(el("span", null, d.rel + "/"));
      pill.title = d.path;
      pill.append(removeButton(() => { A.folders = A.folders.filter((x) => x !== d); changed(); }));
      A.box.append(pill);
    }
    for (const x of A.extras) {
      const pill = el("span", "ai-att ai-att-file ai-att-special");
      pill.innerHTML = icon(specialOf(x.kind)?.icon || "file", 11);
      pill.append(el("span", null, extraLabel(x)));
      if (x.title) pill.title = x.title;
      pill.append(removeButton(() => { A.extras = A.extras.filter((y) => y !== x); changed(); }));
      A.box.append(pill);
    }
    for (const img of A.images) {
      const pill = el("span", "ai-att ai-att-image");
      const thumb = el("img");
      thumb.src = "data:" + img.media + ";base64," + img.data;
      thumb.alt = img.name;
      pill.append(thumb, el("span", null, img.name));
      pill.append(removeButton(() => { A.images = A.images.filter((x) => x !== img); changed(); }));
      A.box.append(pill);
    }
    const blind = A.images.length && BLIND[window.app.ai?.settings?.()?.provider];
    if (blind) A.box.append(el("span", "ai-att-note", blind + " cannot see pictures; it only gets your words. Pick a model such as Claude, Gemini or GPT to ask about a picture."));
    A.box.style.display = A.files.length || A.folders.length || A.images.length || A.extras.length ? "" : "none";
  }

  function removeButton(run) {
    const b = el("button", "ai-att-x");
    b.type = "button";
    b.title = "Remove";
    b.innerHTML = icon("x", 10);
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", run);
    return b;
  }

  function readImage(file) {
    return new Promise((resolve, reject) => {
      if (!IMAGE_TYPES.includes(file.type)) { reject(new Error("Only PNG, JPEG, GIF and WebP images can be attached")); return; }
      if (file.size > MAX_IMAGE_BYTES) { reject(new Error("Images over 5 MB are too large to attach")); return; }
      const r = new FileReader();
      r.onload = () => resolve({ media: file.type, data: String(r.result).split(",")[1] || "", name: file.name || "image." + file.type.split("/")[1] });
      r.onerror = () => reject(new Error("Could not read the image"));
      r.readAsDataURL(file);
    });
  }

  async function addImages(list) {
    for (const file of list) {
      if (A.images.length >= MAX_IMAGES) { toast("Up to " + MAX_IMAGES + " images per message", "info"); break; }
      try { A.images.push(await readImage(file)); }
      catch (err) { toast(err.message, "warn"); }
    }
    changed();
  }

  function addFile(path) {
    if (!path || A.files.some((f) => f.path === path)) return;
    if (window.app.aiTools?.isProtected?.(path)) { toast("That file is protected and is never sent", "warn"); return; }
    A.files.push({ path, rel: window.app.aiTools?.rel?.(path) || path });
    changed();
  }

  const IMAGE_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
  const TA = () => window.__TAURI__;

  async function addPaths(paths) {
    const fsx = window.app.fsx;
    let skipped = 0;
    for (const path of paths || []) {
      const name = fsx.baseName(path);
      const info = await fsx.stat(path);
      if (!info || info.isDirectory) { skipped++; continue; }
      const media = IMAGE_EXT[fsx.extOf(name)];
      if (media) {
        if (A.images.length >= MAX_IMAGES) { toast("Up to " + MAX_IMAGES + " images per message", "info"); continue; }
        if (info.size > MAX_IMAGE_BYTES) { toast("Images over 5 MB are too large to attach", "warn"); continue; }
        try { A.images.push({ media, data: window.app.aiKit.base64(new Uint8Array(await TA().fs.readFile(path))), name }); }
        catch (_) { toast("Could not read " + name, "warn"); }
        continue;
      }
      let head;
      try { head = new Uint8Array(await TA().fs.readFile(path)).subarray(0, 8000); }
      catch (_) { toast("Could not read " + name, "warn"); continue; }
      if (head.includes(0)) { toast(name + " is not a text file; only text files and images can be attached", "warn", 5000); continue; }
      addFile(path);
    }
    if (skipped) toast("Folders cannot be attached; attach the files inside", "info");
    changed();
  }

  async function choose() {
    let picked;
    try { picked = await TA().dialog.open({ multiple: true, directory: false, title: "Attach to the chat" }); }
    catch (err) { toast("Could not open the file dialog: " + (err?.message || err), "err"); return; }
    if (!picked) return;
    await addPaths(Array.isArray(picked) ? picked : [picked]);
    A.input?.focus();
  }

  function dropAt(x, y, over) {
    const field = A.input?.closest(".ai-input");
    const panel = document.getElementById("panel-ai");
    const box = panel && field && field.offsetParent ? panel.getBoundingClientRect() : null;
    const inside = !!(box && box.width && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom);
    field?.classList.toggle("is-drop", !!over && inside);
    return inside;
  }

  function mentionQuery() {
    const input = A.input;
    const pos = input.selectionStart;
    if (pos !== input.selectionEnd) return null;
    const before = input.value.slice(0, pos);
    const m = before.match(/(^|\s)@([^\s@]*)$/);
    return m ? { query: m[2], start: pos - m[2].length - 1, end: pos } : null;
  }

  function closeMenu() {
    A.menu?.remove();
    A.menu = null;
    A.matches = [];
  }

  let folderCache = { index: null, list: [] };
  function folders() {
    const index = ex()?.index?.() || [];
    if (folderCache.index === index) return folderCache.list;
    const root = ex()?.root?.() || "";
    const seen = new Map();
    for (const f of index) {
      const parts = f.rel.split(/[\\/]/);
      for (let i = 1; i < parts.length; i++) {
        const rel = parts.slice(0, i).join("/");
        if (!seen.has(rel)) seen.set(rel, { folder: true, rel, name: parts[i - 1], path: window.app.fsx.joinPath(root, rel) });
      }
    }
    folderCache = { index, list: [...seen.values()] };
    return folderCache.list;
  }

  function search(query) {
    const index = ex()?.index?.() || [];
    const fuzzy = window.app.fuzzy;
    if (!query) return index.slice(0, 8).map((f) => ({ f, score: 0 }));
    const out = [];
    const lower = query.toLowerCase();
    for (const f of index) {
      const hit = fuzzy ? fuzzy(query, f.rel) : (f.rel.toLowerCase().includes(lower) ? { score: 1 } : null);
      if (hit) out.push({ f, score: hit.score + (f.name.toLowerCase().startsWith(lower) ? 50 : 0) });
    }
    for (const d of folders()) {
      const hit = fuzzy ? fuzzy(query, d.rel) : (d.rel.toLowerCase().includes(lower) ? { score: 1 } : null);
      if (hit) out.push({ f: d, score: hit.score + (d.name.toLowerCase().startsWith(lower) ? 50 : 0) + (d.name.toLowerCase() === lower ? 40 : 0) });
    }
    out.sort((a, b) => b.score - a.score || a.f.rel.length - b.f.rel.length);
    return out.slice(0, 8);
  }

  const git = (args) => window.__TAURI__.core.invoke("git_run", { cwd: ex()?.root?.(), args, input: null, timeout: 60 });

  async function loadItems(kind) {
    const root = ex()?.root?.();
    if (!root) return [];
    if (kind === "commit") {
      const r = await git(["log", "-n", "60", "--pretty=format:%h%x09%s%x09%ar"]);
      if (r.code !== 0) return [];
      return String(r.stdout || "").split("\n").filter(Boolean).map((line) => {
        const [hash, subject, ago] = line.split("\t");
        return { arg: hash, label: hash, name: subject || hash, note: ago || "", title: hash + " " + (subject || "") };
      });
    }
    if (kind === "branch") {
      const cur = String((await git(["rev-parse", "--abbrev-ref", "HEAD"])).stdout || "").trim();
      const r = await git(["branch", "-a", "--format=%(refname:short)"]);
      if (r.code !== 0) return [];
      return String(r.stdout || "").split("\n").map((b) => b.trim()).filter((b) => b && b !== cur && !/\/HEAD$/.test(b) && b !== "origin")
        .map((b) => ({ arg: b, label: b, name: b, note: "changes since " + b, title: "What " + (cur || "this branch") + " changed compared with " + b }));
    }
    if (kind === "pr") {
      const r = await window.app.ghReview.list();
      return (r.pulls || []).map((x) => ({ arg: String(x.number), label: "#" + x.number, name: x.title, note: "#" + x.number + " · " + x.author + " · " + x.head + " → " + x.base + (x.draft ? " · draft" : ""), title: r.repo + " #" + x.number + " " + x.title }));
    }
    if (kind === "docs") {
      return (window.app.config?.aiDocs || []).map((d) => ({ arg: d.url, label: d.title || d.url, name: d.title || d.url, note: d.url, title: d.url }));
    }
    if (kind === "rule") {
      const kinds = { always: "always followed", auto: "for matching files", agent: "when relevant", manual: "only when attached" };
      return ((await window.app.aiRules?.list(root)) || []).filter((r) => /(^|\/)\.(cursor|cooper)\/rules\//.test(r.rel))
        .map((r) => ({ arg: r.path, label: r.rel, name: r.rel, note: kinds[r.type] || "", title: r.description || r.rel }));
    }
    if (kind === "chat") {
      const list = await window.__TAURI__.core.invoke("ai_chat_list", { root }).catch(() => []);
      const now = window.app.aiChat?.chatId?.();
      return (list || []).filter((c) => c.id !== now).map((c) => ({ arg: c.id, label: "“" + String(c.title || "Chat").slice(0, 40) + "”", name: c.title || "Chat", note: c.updated ? new Date(c.updated).toLocaleDateString() : "", title: c.title || "" }));
    }
    return [];
  }

  async function symbols(query) {
    const root = ex()?.root?.();
    const q = String(query || "").trim();
    if (!root || !q) return [];
    let list = [];
    try { list = await window.app.lsp?.workspaceSymbols?.(q) || []; } catch (_) {}
    const seen = new Set();
    const out = [];
    const kindName = (k) => window.app.symbols?.kindName?.(k) || "symbol";
    for (const x of list) {
      if (!x.path || !x.path.startsWith(root)) continue;
      const key = x.path + ":" + x.line;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ arg: key, path: x.path, line: x.line, label: x.name, name: x.name, note: kindName(x.kind).toLowerCase() + " · " + x.path.slice(root.length + 1) + ":" + x.line, title: x.name });
      if (out.length >= 10) break;
    }
    if (out.length) return out;
    const word = q.replace(/[^\w$]/g, "");
    if (!word) return [];
    const pattern = "(function\\*?|class|def|fn|func|interface|type|struct|enum|trait|impl|module|const|let|var|val|async function|export (default )?(async )?function)\\s+" + word + "[\\w$]*";
    let r;
    try { r = await window.__TAURI__.core.invoke("proc_run", { program: "rg", args: ["--line-number", "--no-heading", "--color", "never", "--max-count", "5", "-i", "-e", pattern, "--", root], cwd: root, timeout: 20 }); } catch (_) { return []; }
    for (const line of String(r.stdout || "").split("\n")) {
      const m = /^(.*?):(\d+):(.*)$/.exec(line);
      if (!m || window.app.aiTools?.isProtected?.(m[1])) continue;
      const name = (new RegExp("(" + word + "[\\w$]*)", "i").exec(m[3]) || [])[1] || word;
      out.push({ arg: m[1] + ":" + m[2], path: m[1], line: Number(m[2]), label: name, name, note: m[1].slice(root.length + 1) + ":" + m[2] + " · " + m[3].trim().slice(0, 60), title: m[3].trim() });
      if (out.length >= 10) break;
    }
    return out;
  }

  function items(kind, query) {
    if (kind === "symbol") {
      const key = "symbol:" + query;
      let hit = A.items.get(key);
      if (!hit) {
        hit = { at: Date.now(), list: null };
        A.items.set(key, hit);
        symbols(query).catch(() => []).then((list) => { hit.list = list; if (A.menu || mentionQuery()) openMenu(); });
      }
      if (!String(query || "").trim()) return [];
      return hit.list;
    }
    if (kind === "docs" && looksLikeUrl(String(query || "").trim())) {
      const raw = String(query).trim();
      const url = /^https?:/i.test(raw) ? raw : "https://" + raw;
      const saved = items("docs-saved", raw) || [];
      return [{ arg: url, label: url, name: "Read " + url, note: "fetch this page and attach it", title: url }, ...saved.filter((x) => x.arg !== url)].slice(0, 10);
    }
    if (kind === "docs-saved") kind = "docs";
    let entry = A.items.get(kind);
    if (!entry || Date.now() - entry.at > 30000) {
      entry = { at: Date.now(), list: null, job: null };
      A.items.set(kind, entry);
      entry.job = loadItems(kind).catch(() => []).then((list) => { entry.list = list; if (A.menu || mentionQuery()) openMenu(); });
    }
    if (!entry.list) return null;
    const q = query.toLowerCase();
    return entry.list.filter((x) => !q || x.name.toLowerCase().includes(q) || String(x.arg).toLowerCase().startsWith(q)).slice(0, 10);
  }

  function openMenu() {
    const q = mentionQuery();
    if (!q) { closeMenu(); return; }
    const lower = q.query.toLowerCase();
    const sub = /^([a-z]+):(.*)$/.exec(q.query);
    let results;
    if (sub && specialOf(sub[1])?.pick) {
      const list = items(sub[1], sub[2]);
      if (list === null) results = [{ loading: sub[1] }];
      else results = list.map((x) => ({ item: { ...x, kind: sub[1] } }));
      if (!results.length) results = [{ empty: sub[1] }];
    } else {
      const specials = SPECIAL.filter((s) => s.kind.startsWith(lower) && (s.pick || !A.extras.some((x) => x.kind === s.kind))).map((s) => ({ special: s }));
      results = [...specials, ...search(q.query).map((r) => ({ f: r.f }))].slice(0, 10);
    }
    if (!results.length) { closeMenu(); return; }
    if (!A.menu) {
      A.menu = el("div", "ai-mention");
      A.input.closest(".ai-input")?.append(A.menu);
    }
    A.matches = results.map((r) => r.f || r.special || r.item || r);
    A.at = Math.min(A.at, A.matches.length - 1);
    A.menu.replaceChildren();
    A.matches.forEach((f, i) => {
      const row = el("div", "ai-mention-row" + (i === A.at ? " is-on" : ""));
      if (f.loading || f.empty) {
        row.classList.add("is-special");
        row.append(el("span", "ai-command-note", f.loading ? "Loading…" : ({ chat: "No earlier chats in this project", commit: "No commits found", branch: "No other branches found", rule: "No rules in .cursor/rules or .cooper/rules", symbol: "Type a name to find a symbol", pr: "No open pull requests (or this is not a GitHub project)", docs: "Paste a documentation address, like https://docs.example.com/guide" })[f.empty]));
        A.menu.append(row);
        return;
      }
      if (f.arg != null) {
        row.classList.add("is-special");
        row.innerHTML = icon(specialOf(f.kind)?.icon || "file", 12);
        row.append(el("span", "ai-mention-name", f.kind === "commit" ? f.arg : f.name), el("span", "ai-command-note", f.kind === "commit" ? f.name + (f.note ? " · " + f.note : "") : f.note));
        row.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); });
        A.menu.append(row);
        return;
      }
      if (f.folder) {
        row.innerHTML = icon("folder", 12);
        row.append(el("span", "ai-mention-name", f.name + "/"), el("span", "ai-mention-dir", f.rel.slice(0, Math.max(0, f.rel.length - f.name.length)).replace(/[\\/]$/, "")));
        row.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); });
        A.menu.append(row);
        return;
      }
      if (f.kind) {
        row.classList.add("is-special");
        row.innerHTML = icon(f.icon, 12);
        row.append(el("span", "ai-mention-name", "@" + f.kind + (f.pick ? ":" : "")), el("span", "ai-command-note", f.note));
        row.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); });
        A.menu.append(row);
        return;
      }
      row.innerHTML = window.Icons?.svg?.(window.Icons.forFile?.(f.name) || "file", 12) || "";
      row.append(el("span", "ai-mention-name", f.name), el("span", "ai-mention-dir", f.rel.slice(0, Math.max(0, f.rel.length - f.name.length)).replace(/[\\/]$/, "")));
      row.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); });
      A.menu.append(row);
    });
  }

  function pick(i) {
    const f = A.matches[i];
    const q = mentionQuery();
    if (!f || !q || f.loading || f.empty) { if (!f || !q) closeMenu(); return; }
    const input = A.input;
    if (f.pick && f.arg == null) {
      const head = input.value.slice(0, q.start);
      const tail = input.value.slice(q.end);
      input.value = head + "@" + f.kind + ":" + tail;
      const caret = head.length + f.kind.length + 2;
      input.setSelectionRange(caret, caret);
      A.at = 0;
      openMenu();
      return;
    }
    const head = input.value.slice(0, q.start);
    const tail = input.value.slice(q.end).replace(/^\s+/, "");
    const glue = head && !/\s$/.test(head) ? " " : "";
    input.value = head + glue + tail;
    const caret = head.length + glue.length;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input"));
    closeMenu();
    if (f.folder) { addFolder(f.path); return; }
    if (f.kind === "rule" && f.arg != null) { addFile(f.arg); return; }
    if (f.kind) {
      const x = f.arg != null ? { kind: f.kind, arg: f.arg, label: f.label, title: f.title, path: f.path, line: f.line } : { kind: f.kind };
      if (!A.extras.some((y) => sameExtra(x, y))) { A.extras.push(x); changed(); }
      return;
    }
    addFile(f.path);
  }

  function addFolder(path) {
    if (!path || A.folders.some((d) => d.path === path)) return;
    A.folders.push({ path, rel: window.app.aiTools?.rel?.(path) || path });
    changed();
  }

  function onKey(e) {
    if (!A.menu) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      A.at = (A.at + (e.key === "ArrowDown" ? 1 : -1) + A.matches.length) % A.matches.length;
      openMenu();
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(A.at); return true; }
    if (e.key === "Escape") { e.preventDefault(); closeMenu(); return true; }
    return false;
  }

  function wire(input, box, onChange) {
    A.input = input;
    A.box = box;
    A.onChange = onChange;
    render();
    input.addEventListener("input", () => { A.at = 0; openMenu(); });
    input.addEventListener("click", openMenu);
    input.addEventListener("blur", () => setTimeout(closeMenu, 120));
    input.addEventListener("paste", (e) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      addImages(files);
    });
    const field = input.closest(".ai-input") || input;
    field.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.items || [])].some((i) => i.type.startsWith("image/"))) { e.preventDefault(); field.classList.add("is-drop"); } });
    field.addEventListener("dragleave", () => field.classList.remove("is-drop"));
    field.addEventListener("drop", (e) => {
      field.classList.remove("is-drop");
      const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      addImages(files);
    });
  }

  const capText = (text, max, more) => (text.length > max ? text.slice(0, max) + "\n[… " + more + "]" : text);

  async function folderText(d) {
    const index = ex()?.index?.() || [];
    const prefix = d.rel.replace(/[\\/]+$/, "") + "/";
    const files = index.filter((f) => f.rel.replace(/\\/g, "/").startsWith(prefix));
    const T = window.app.aiTools;
    const lines = files.slice(0, MAX_FOLDER_LIST).map((f) => f.rel);
    let out = "Files in " + d.rel + "/ (" + files.length + "):\n" + lines.join("\n") + (files.length > lines.length ? "\n[… " + (files.length - lines.length) + " more files]" : "");
    let budget = MAX_FOLDER_CHARS;
    let skipped = 0;
    for (const f of files) {
      if (budget <= 0) { skipped++; continue; }
      if (T?.isProtected?.(f.path) || ex()?.isBinary?.(f.name)) continue;
      let text = ex()?.textOf?.(f.path);
      if (text == null) {
        const size = await window.app.fsx.sizeOf(f.path).catch(() => 0);
        if (size > 40000) { skipped++; continue; }
        try { text = await window.app.fsx.readText(f.path); } catch (_) { continue; }
      }
      if (text.length > 40000 || text.includes("\u0000")) { skipped++; continue; }
      out += "\n\n<file path=\"" + f.rel + "\">\n" + text + "\n</file>";
      budget -= text.length;
    }
    if (skipped) out += "\n\n[" + skipped + " files are not included here (too large or over the size limit); read them with read_file]";
    return out;
  }

  async function chatText(id) {
    const root = ex()?.root?.();
    const chat = JSON.parse(await window.__TAURI__.core.invoke("ai_chat_load", { root, id }));
    const K = window.app.aiKit;
    const parts = [];
    if (chat.compact?.summary) parts.push("[Summary of the start of that chat]\n" + chat.compact.summary);
    for (const m of chat.messages || []) {
      const text = K?.textOf ? K.textOf(m.content) : (typeof m.content === "string" ? m.content : "");
      const tools = Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_use").map((b) => b.name + (b.input?.path ? " " + b.input.path : "")) : [];
      if (!text.trim() && !tools.length) continue;
      parts.push((m.role === "user" ? "User: " : "Assistant: ") + text.trim() + (tools.length ? (text.trim() ? "\n" : "") + "[used " + tools.join(", ") + "]" : ""));
    }
    let body = parts.join("\n\n");
    if (body.length > 40000) body = "[… the start of the chat is cut]\n" + body.slice(-40000);
    return "Title: " + (chat.title || "Chat") + "\n\n" + body;
  }

  function symbolCode(text, line) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    let start = Math.max(0, line - 1);
    while (start > 0 && /^\s*(\/\/|#|\*|\/\*\*?|@\w)/.test(lines[start - 1]) && line - start < 12) start--;
    const indent = (l) => (/^\s*/.exec(l) || [""])[0].length;
    const base = indent(lines[line - 1] || "");
    let end = line - 1;
    for (let i = line; i < lines.length && i < line - 1 + 200; i++) {
      const l = lines[i];
      if (!l.trim()) { end = i; continue; }
      if (indent(l) > base) { end = i; continue; }
      if (indent(l) === base && /^\s*[}\])]/.test(l)) end = i;
      break;
    }
    while (end > line - 1 && !lines[end].trim()) end--;
    return { from: start + 1, to: end + 1, code: lines.slice(start, end + 1).join("\n") };
  }

  async function docsText(url) {
    const page = await window.app.aiWeb.read(url, 0);
    if (page.status >= 400) throw new Error("The page answered " + page.status);
    const title = page.title || url;
    const list = (window.app.config?.aiDocs || []).filter((d) => d.url !== url);
    window.app.updateConfig?.("aiDocs", [{ url, title }, ...list].slice(0, DOCS_MAX));
    A.items.delete("docs");
    return { title, text: "# " + title + "\nAddress: " + page.url + "\n\n" + (page.text || "(the page has no readable text)") + (page.next != null ? "\n\n[The page continues; read the rest with read_web_page " + page.url + " start " + page.next + "]" : "") };
  }

  async function special(x) {
    const kind = x.kind;
    if (kind === "symbol") {
      const text = window.app.explorer?.textOf?.(x.path) ?? await window.app.fsx.readText(x.path);
      const s = symbolCode(text, x.line);
      x.rel = window.app.aiTools?.rel?.(x.path) || x.path;
      x.range = s.from + "-" + s.to;
      return s.code;
    }
    if (kind === "pr") {
      const r = await window.app.ghReview.read(Number(x.arg));
      return capText(String(r.text || ""), 60000, "the pull request is longer; read the rest with read_pull_request");
    }
    if (kind === "docs") {
      const d = await docsText(x.arg);
      x.title = d.title;
      return capText(d.text, 40000, "the page is longer; read the rest with read_web_page");
    }
    if (kind === "commit") {
      const r = await git(["show", "--stat", "--patch", "--no-color", x.arg]);
      if (r.code !== 0) return "Could not read commit " + x.arg + ": " + (r.stderr || "").trim();
      return capText(String(r.stdout || "").trim(), 60000, "the commit is longer; ask with the git tool for the rest");
    }
    if (kind === "branch") {
      const log = await git(["log", "--oneline", "--no-color", x.arg + "..HEAD"]);
      const diff = await git(["diff", "--stat", "--patch", "--no-color", x.arg + "...HEAD"]);
      if (diff.code !== 0) return "Could not compare with " + x.arg + ": " + (diff.stderr || "").trim();
      return "Commits on this branch since " + x.arg + ":\n" + (String(log.stdout || "").trim() || "(none)") + "\n\nChanges since this branch split from " + x.arg + ":\n" +
        capText(String(diff.stdout || "").trim() || "(no changes)", 60000, "the diff is longer; ask with the git tool for the rest");
    }
    if (kind === "chat") return chatText(x.arg);
    const T = window.app.aiTools;
    if (kind === "terminal") return T?.terminalText?.({ commands: 3, max_chars: 6000 }) || "The terminal is not available.";
    if (kind === "problems") return (await T.execute("get_problems", {}, { kind: "read" }, {})).text;
    const root = ex()?.root?.();
    if (!root) return "No folder is open.";
    const run = (args) => window.__TAURI__.core.invoke("git_run", { cwd: root, args, input: null, timeout: 60 });
    const status = await run(["status", "--short", "--branch"]);
    if (status.code !== 0) return "This folder is not a git repository.";
    const diff = await run(["diff", "HEAD", "--stat", "--patch", "--no-color"]).catch(() => ({ stdout: "" }));
    let text = (diff.stdout || "").trim();
    if (text.length > 60000) text = text.slice(0, 60000) + "\n[… the diff is longer; ask with the git tool for the rest]";
    return "git status:\n" + (status.stdout || "").trim() + "\n\n" + (text ? "git diff HEAD:\n" + text : "No changes to tracked files.");
  }

  async function take() {
    const blocks = [];
    const names = [];
    const paths = [];
    for (const f of A.files) {
      let text;
      try {
        text = window.app.explorer?.textOf?.(f.path);
        if (text == null) text = await window.app.fsx.readText(f.path);
      } catch (_) { toast("Could not read " + f.rel, "warn"); continue; }
      if (text.length > MAX_FILE_CHARS) text = text.slice(0, MAX_FILE_CHARS) + "\n[… cut here, the file is longer; use read_file for the rest]";
      blocks.push({ type: "text", text: "<attached_file path=\"" + f.rel + "\">\n" + text + "\n</attached_file>" });
      names.push(f.rel);
      paths.push(f.path);
    }
    for (const d of A.folders) {
      let text = "";
      try { text = await folderText(d); } catch (err) { text = "Could not read it: " + (err?.message || err); }
      blocks.push({ type: "text", text: "<attached_folder path=\"" + d.rel + "\">\n" + text + "\n</attached_folder>" });
      names.push(d.rel + "/");
      paths.push(d.path + "/");
    }
    for (const x of A.extras) {
      let text = "";
      try { text = await special(x); } catch (err) { text = "Could not read it: " + (err?.message || err); }
      const tag = x.kind === "branch" ? "attached_branch_changes" : x.kind === "pr" ? "attached_pull_request" : "attached_" + x.kind;
      const attr = x.kind === "commit" ? " hash=\"" + x.arg + "\"" : x.kind === "branch" ? " compared_with=\"" + x.arg + "\"" : x.kind === "chat" ? " id=\"" + x.arg + "\""
        : x.kind === "symbol" ? " name=\"" + x.label + "\" path=\"" + (x.rel || "") + "\" lines=\"" + (x.range || "") + "\"" : x.kind === "pr" ? " number=\"" + x.arg + "\"" : x.kind === "docs" ? " url=\"" + x.arg + "\"" : "";
      if (x.kind === "symbol" && x.path) paths.push(x.path);
      blocks.push({ type: "text", text: "<" + tag + attr + ">\n" + text + "\n</" + tag + ">" });
      names.push(x.arg != null ? extraLabel(x).slice(1) : x.kind);
    }
    for (const img of A.images) {
      blocks.push({ type: "image", source: { type: "base64", media_type: img.media, data: img.data } });
      names.push(img.name);
    }
    A.files = [];
    A.folders = [];
    A.images = [];
    A.extras = [];
    closeMenu();
    render();
    return { blocks, names, paths };
  }

  window.app.aiAttach = {
    wire,
    take,
    onKey,
    addFile,
    addPaths,
    choose,
    dropAt,
    addImageData: (media, data, name) => { A.images.push({ media, data, name: name || "image" }); changed(); },
    addFolder,
    count: () => A.files.length + A.folders.length + A.images.length + A.extras.length,
    clear: () => { A.files = []; A.folders = []; A.images = []; A.extras = []; closeMenu(); render(); },
    addSpecial: (kind, arg, label) => {
      const s = specialOf(kind);
      if (!s || (s.pick && arg == null)) return;
      const x = arg != null ? { kind, arg: String(arg), label: label || String(arg) } : { kind };
      if (!A.extras.some((y) => sameExtra(x, y))) { A.extras.push(x); changed(); }
    },
    menuOpen: () => !!A.menu,
  };
})();
