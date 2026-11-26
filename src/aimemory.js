(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const MAX_LINES = 120;
  let sheet = null;

  const rootOf = (root) => (root === undefined ? ex()?.root?.() || "" : root || "");

  async function get(root) {
    try { return await invoke("ai_memory_get", { root: rootOf(root) }); }
    catch (_) { return { global: "", project: "", summary: "" }; }
  }

  async function set(scope, text, root) {
    await invoke("ai_memory_set", { root: rootOf(root), scope, text: String(text || "") });
  }

  function lines(text) {
    return String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  }

  async function remember(note, scope = "project", root) {
    note = String(note || "").replace(/\s+/g, " ").trim();
    if (!note) throw new Error("note is empty");
    if (note.length > 400) throw new Error("Keep a memory note under 400 characters");
    if (scope === "project" && !rootOf(root)) scope = "global";
    const mem = await get(root);
    const list = lines(mem[scope]);
    const item = "- " + note.replace(/^[-*]\s+/, "");
    if (list.some((l) => l.toLowerCase() === item.toLowerCase())) return { scope, added: false, count: list.length };
    list.push(item);
    await set(scope, list.slice(-MAX_LINES).join("\n"), root);
    refresh();
    return { scope, added: true, count: Math.min(list.length, MAX_LINES) };
  }

  async function forget(text, root) {
    const needle = String(text || "").trim().toLowerCase();
    if (!needle) throw new Error("text is empty");
    const mem = await get(root);
    let removed = 0;
    for (const scope of ["global", "project"]) {
      if (scope === "project" && !rootOf(root)) continue;
      const list = lines(mem[scope]);
      const keep = list.filter((l) => !l.toLowerCase().includes(needle));
      if (keep.length !== list.length) {
        removed += list.length - keep.length;
        await set(scope, keep.join("\n"), root);
      }
    }
    refresh();
    return removed;
  }

  async function block(root) {
    const mem = await get(root);
    const parts = [];
    if (mem.global.trim()) parts.push("About the user (applies everywhere):\n" + mem.global.trim());
    if (mem.project.trim()) parts.push("About this project:\n" + mem.project.trim());
    if ((mem.summary || "").trim()) parts.push("Project overview (written by an earlier scan; check details in the files when they matter):\n" + mem.summary.trim());
    if (!parts.length) return "";
    return "\n\n<memory>\nNotes saved in earlier chats with the remember tool. Follow them unless the user now says otherwise.\n\n" + parts.join("\n\n") + "\n</memory>";
  }

  const SUMMARY_TOOL = {
    name: "save_project_summary",
    description: "Save the project overview. Call it once, at the end, with the whole overview.",
    input_schema: { type: "object", properties: { summary: { type: "string", description: "The overview in Markdown, at most about 600 words." } }, required: ["summary"] },
  };

  const SCAN_PROMPT = "Scan this project and write an overview that helps you, or another assistant, find your way in later chats without exploring from scratch. Use list_files, find_code, search and read_file; read the README, the build and package files and the main entry points, but do not read everything. Then call save_project_summary once with a Markdown overview of at most about 600 words: what the project is, the languages and frameworks, how to install, run, build and test it, the main folders and what lives in each, the key entry points and how data flows between the main parts, and conventions worth knowing. Use real paths and names. After saving, reply with one short sentence.";

  function scanning(root) {
    const r = rootOf(root);
    return (window.app.aiTasks?.list() || []).find((t) => t.kind === "scan" && t.root === r && (t.status === "running" || t.status === "waiting"));
  }

  function scan(root) {
    const r = rootOf(root);
    if (!r) { toast("Open a folder first", "info"); return null; }
    if (!window.app.aiTasks) return null;
    if (scanning(r)) { window.app.aiTasks.show(); return null; }
    let saved = false;
    const files = (ex()?.index?.() || []).length;
    const t = window.app.aiTasks.start(SCAN_PROMPT, {
      kind: "scan",
      root: r,
      readOnly: true,
      quiet: true,
      title: "Scan " + r.split(/[\\/]/).pop(),
      tools: [{
        def: SUMMARY_TOOL,
        label: "Saving the overview",
        run: async (input) => {
          const text = String(input.summary || "").trim();
          if (text.length < 40) throw new Error("The overview is too short");
          const day = new Date().toISOString().slice(0, 10);
          await set("summary", "_Scanned " + day + (files ? " · " + files + " files" : "") + "_\n\n" + text, r);
          saved = true;
          refresh();
          return "Saved.";
        },
      }],
      onDone: (task) => {
        refresh();
        if (saved) toast("Project overview saved · later chats start with it", "info", 4000);
        else if (task.status === "done") toast("The scan ended without saving an overview", "warn", 5000);
      },
    });
    if (t) toast("Scanning the project in the background · see Tasks", "info", 3500);
    refresh();
    return t;
  }

  function close() {
    if (!sheet) return;
    sheet.parentElement?.classList.remove("has-sheet");
    sheet.remove();
    sheet = null;
  }

  async function refresh() {
    if (!sheet) return;
    const mem = await get();
    for (const scope of ["global", "project", "summary"]) {
      const area = sheet.querySelector('textarea[data-scope="' + scope + '"]');
      if (area && document.activeElement !== area) area.value = mem[scope] || "";
    }
    const btn = sheet.querySelector(".ai-memory-scan");
    if (btn) {
      const busy = !!scanning();
      btn.disabled = busy || !rootOf();
      btn.textContent = busy ? "Scanning…" : (mem.summary || "").trim() ? "Scan again" : "Scan project";
    }
  }

  async function show() {
    window.app.aiChat?.open?.();
    const wrap = document.querySelector("#panel-ai .ai");
    if (!wrap) return;
    window.app.aiConnect?.close?.();
    window.app.aiGuide?.close?.();
    window.app.aiChat?.closeHistory?.();
    close();
    sheet = el("div", "ai-sheet ai-memory");
    const head = el("div", "ai-sheet-head");
    const back = el("button", "icon-btn");
    back.type = "button";
    back.title = "Back to the chat";
    back.innerHTML = icon("chev-left", 14);
    back.addEventListener("click", close);
    head.append(back, el("span", "ai-sheet-title", "Assistant memory"));
    const body = el("div", "ai-sheet-body");
    body.append(el("div", "ai-sheet-lead", "What the assistant remembers between chats"));
    body.append(el("div", "ai-section-note", "Say “remember that …” in a chat and the assistant adds a line here. You can also write or delete lines yourself. Everything stays on this computer and is sent along with each message."));
    const root = ex()?.root?.() || "";
    const mem = await get(root);
    for (const [scope, title, hint] of [
      ["global", "About you, in every project", "For example: answer in Turkish · never add code comments"],
      ["project", "This project" + (root ? " (" + root.split(/[\\/]/).pop() + ")" : ""), root ? "For example: tests run with npm test · the API lives in server/" : "Open a folder to keep notes for a project"],
      ["summary", "Project overview", root ? "Not scanned yet. Scan project lets the assistant read the project once and write an overview, so later chats find their way faster." : "Open a folder to scan a project"],
    ]) {
      const sec = el("div", "ai-memory-sec");
      sec.append(el("div", "ai-section-title", title));
      const area = el("textarea", "setting-text ai-memory-text");
      area.dataset.scope = scope;
      area.spellcheck = false;
      area.placeholder = hint;
      area.value = mem[scope] || "";
      area.disabled = scope === "project" && !root;
      const row = el("div", "ai-memory-foot");
      const saved = el("span", "ai-memory-saved", "");
      const save = el("button", "gh-btn is-primary", "Save");
      save.type = "button";
      save.disabled = area.disabled;
      save.addEventListener("click", async () => {
        try {
          await set(scope, area.value, root);
          saved.textContent = "Saved";
          setTimeout(() => (saved.textContent = ""), 1500);
        } catch (err) { toast(String(err?.message || err), "err"); }
      });
      if (scope === "summary") {
        area.classList.add("is-summary");
        const go = el("button", "gh-btn ai-memory-scan", (mem.summary || "").trim() ? "Scan again" : "Scan project");
        go.type = "button";
        go.title = "Read the project once in the background and write an overview";
        go.disabled = !root || !!scanning(root);
        if (scanning(root)) go.textContent = "Scanning…";
        go.addEventListener("click", () => scan(root));
        row.prepend(go);
      }
      row.append(saved, save);
      sec.append(area, row);
      body.append(sec);
    }
    sheet.append(head, body);
    wrap.append(sheet);
    wrap.classList.add("has-sheet");
  }

  window.app.aiMemory = { get, set, remember, forget, block, show, close, scan, scanning: (root) => !!scanning(root), isOpen: () => !!sheet };
})();
