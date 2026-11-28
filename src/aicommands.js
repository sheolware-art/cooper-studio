(function () {
  "use strict";

  window.app = window.app || {};

  const cfg = () => window.app.config || {};
  const ex = () => window.app.explorer;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 12) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const BUILT_IN = [
    { name: "explain", note: "Explain how it works", prompt: "Explain {target} step by step: what it does, how it works and anything surprising. Do not change any files." },
    { name: "fix", note: "Find and fix bugs", prompt: "Find the bugs in {target} and fix them. Say briefly what was wrong." },
    { name: "tests", note: "Write tests", prompt: "Write tests for {target}. Use the test setup this project already has; if there is none, pick the usual one for this language and say how to run it." },
    { name: "comment", note: "Add short comments", prompt: "Add short, useful comments to {target} where the code is not obvious. Do not change what the code does." },
    { name: "refactor", note: "Make it simpler", prompt: "Make {target} simpler and easier to read without changing what it does. Keep the project's style." },
    { name: "review", note: "Review without changing", prompt: "Review {target} for bugs, edge cases, security and readability problems. List what you find, most important first. Do not change any files." },
    { name: "docs", note: "Write documentation", prompt: "Write clear documentation for {target}: what it is for, how to use it, with a short example." },
  ];

  const M = { input: null, menu: null, at: 0, items: [], onPick: null };

  function custom() {
    const list = Array.isArray(cfg().aiCommands) ? cfg().aiCommands : [];
    return list.filter((c) => c && /^[a-z0-9][a-z0-9-]{0,30}$/.test(c.name) && c.prompt).map((c) => ({ ...c, custom: true }));
  }

  function all() {
    const mine = custom();
    const names = new Set(mine.map((c) => c.name));
    const added = (window.app.extensions?.aiCommands?.() || []).filter((c) => !names.has(c.name));
    for (const c of added) names.add(c.name);
    for (const c of BUILT_IN) names.add(c.name);
    const skills = (window.app.aiSkills?.commands?.() || []).filter((c) => !names.has(c.name));
    const agent = (window.app.aiChat?.agentCommands?.() || []).filter((c) => /^[a-z0-9][a-z0-9_-]{0,40}$/i.test(c.name));
    const taken = new Set(agent.map((c) => c.name.toLowerCase()));
    const own = [...mine, ...added, ...BUILT_IN.filter((c) => !mine.some((m) => m.name === c.name) && !added.some((a) => a.name === c.name)), ...skills];
    return [...agent, ...own.filter((c) => !taken.has(c.name))];
  }

  function target() {
    const ed = window.editor;
    const path = ex()?.active?.();
    const model = ed?.getModel?.();
    const sel = ed?.getSelection?.();
    const name = path ? ex().nameOf?.(path) || String(path).split(/[\\/]/).pop() : "";
    if (model && sel && !sel.isEmpty() && name) return "the selected code (lines " + sel.startLineNumber + "–" + sel.endLineNumber + " of " + name + ")";
    if (model && name) return "the open file " + name;
    return "this project";
  }

  function expand(text) {
    const m = String(text || "").match(/^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i);
    if (!m) return null;
    const cmd = all().find((c) => c.name.toLowerCase() === m[1].toLowerCase());
    if (!cmd) return null;
    if (cmd.agent) return { name: cmd.name, prompt: String(text).trim(), agent: true };
    const extra = (m[2] || "").trim();
    const body = cmd.prompt.includes("{target}") ? cmd.prompt.replace(/\{target\}/g, target()) : cmd.prompt;
    return { name: cmd.name, prompt: body + (extra ? "\n\n" + extra : "") };
  }

  function close() {
    M.menu?.remove();
    M.menu = null;
    M.items = [];
  }

  function query() {
    const input = M.input;
    if (!input || input.selectionStart !== input.value.length) return null;
    const m = input.value.match(/^\/([a-z0-9-]*)$/i);
    return m ? m[1].toLowerCase() : null;
  }

  function open() {
    const q = query();
    if (q == null) { close(); return; }
    const items = all().filter((c) => c.name.startsWith(q) || (q.length > 1 && c.name.includes(q)));
    if (!M.menu) {
      M.menu = el("div", "ai-mention ai-commands");
      M.input.closest(".ai-input")?.append(M.menu);
    }
    M.items = items;
    M.at = Math.min(M.at, Math.max(0, items.length - 1));
    M.menu.replaceChildren();
    items.forEach((c, i) => {
      const row = el("div", "ai-mention-row ai-command-row" + (i === M.at ? " is-on" : ""));
      row.append(el("span", "ai-mention-name", "/" + c.name), el("span", "ai-command-note", c.note || c.prompt));
      if (c.custom) {
        const edit = el("button", "ai-act", "");
        edit.type = "button";
        edit.title = "Edit this command";
        edit.innerHTML = icon("rename", 11);
        edit.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); editCommand(c); });
        const del = el("button", "ai-act", "");
        del.type = "button";
        del.title = "Delete this command";
        del.innerHTML = icon("trash", 11);
        del.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); removeCommand(c); });
        row.append(edit, del);
      }
      row.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); });
      M.menu.append(row);
    });
    const add = el("div", "ai-mention-row ai-command-add", "+ New command…");
    add.addEventListener("mousedown", (e) => { e.preventDefault(); editCommand(null); });
    M.menu.append(add);
  }

  function pick(i) {
    const c = M.items[i];
    if (!c) return;
    M.input.value = "/" + c.name + " ";
    M.input.setSelectionRange(M.input.value.length, M.input.value.length);
    M.input.dispatchEvent(new Event("input"));
    close();
    M.input.focus();
  }

  function save(list) {
    window.app.updateConfig("aiCommands", list.map(({ name, note, prompt }) => ({ name, note, prompt })));
  }

  async function editCommand(c) {
    close();
    const name = await window.ui.prompt("Command name (small letters, digits and dashes; you type it after /)", c?.name || "", c ? "Next" : "Next");
    if (name == null) return;
    const clean = name.trim().replace(/^\//, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(clean)) { toast("Use small letters, digits and dashes, like add-types", "warn"); return; }
    const prompt = await window.ui.prompt("What should the assistant do? Write {target} where the selected code or open file should go", c?.prompt || "Look at {target} and ", c ? "Save" : "Add");
    if (prompt == null || !prompt.trim()) return;
    const list = custom().filter((x) => x.name !== c?.name && x.name !== clean);
    list.push({ name: clean, note: prompt.trim().replace(/\{target\}/g, "…").slice(0, 60), prompt: prompt.trim() });
    save(list);
    toast("/" + clean + " is ready", "info", 2000);
    M.input?.focus();
  }

  async function removeCommand(c) {
    close();
    if (!(await window.ui.confirm("Delete the command /" + c.name + "?", "Delete"))) return;
    save(custom().filter((x) => x.name !== c.name));
  }

  function onKey(e) {
    if (!M.menu) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!M.items.length) return true;
      M.at = (M.at + (e.key === "ArrowDown" ? 1 : -1) + M.items.length) % M.items.length;
      open();
      return true;
    }
    if ((e.key === "Enter" || e.key === "Tab") && M.items.length) { e.preventDefault(); pick(M.at); return true; }
    if (e.key === "Escape") { e.preventDefault(); close(); return true; }
    return false;
  }

  function wire(input) {
    M.input = input;
    input.addEventListener("input", () => { M.at = 0; open(); });
    input.addEventListener("blur", () => setTimeout(close, 120));
  }

  window.app.aiCommands = { wire, onKey, expand, all, builtIn: () => BUILT_IN.slice(), menuOpen: () => !!M.menu, edit: editCommand };
})();
