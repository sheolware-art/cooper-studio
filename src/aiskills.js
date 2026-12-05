(function () {
  "use strict";

  window.app = window.app || {};

  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const TA = () => window.__TAURI__;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const DIRS = [".cooper/skills", ".agents/skills", ".claude/skills"];
  const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  const MAX_DEPTH = 5;
  const MAX_DIRS = 2000;
  const MAX_SKILLS = 300;
  const MAX_BODY = 60000;
  const MAX_FILE = 200000;
  const MAX_RESOURCES = 60;
  const FRESH = 4000;
  const OFF = "cooper.skills.off";

  const state = { key: "", at: 0, loading: null, list: [], problems: [], restricted: 0, home: null, section: null };

  const norm = (p) => String(p || "").replace(/\\/g, "/");
  const store = () => { try { return new Set(JSON.parse(localStorage.getItem(OFF)) || []); } catch (_) { return new Set(); } };
  const keep = (set) => { try { localStorage.setItem(OFF, JSON.stringify([...set])); } catch (_) {} };
  const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  async function homeDir() {
    if (state.home == null) state.home = norm(await TA()?.path?.homeDir?.().catch(() => "") || "").replace(/\/+$/, "");
    return state.home;
  }

  function scalar(raw) {
    const t = String(raw).trim();
    if (/^"(?:[^"\\]|\\.)*"$/.test(t)) {
      try { return JSON.parse(t); } catch (_) { return t.slice(1, -1); }
    }
    if (/^'.*'$/.test(t)) return t.slice(1, -1).replace(/''/g, "'");
    return t.replace(/\s+#.*$/, "");
  }

  function scalarBlock(lines, i, style) {
    const out = [];
    let indent = -1;
    let j = i;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim()) { out.push(""); continue; }
      const lead = l.match(/^ */)[0].length;
      if (lead === 0) break;
      if (indent < 0) indent = lead;
      if (lead < indent) break;
      out.push(l.slice(indent));
    }
    while (out.length && !out[out.length - 1]) out.pop();
    const keepEnd = /\+/.test(style);
    let text;
    if (style.startsWith(">")) {
      text = out.reduce((acc, l, k) => (k === 0 ? l : !l ? acc + "\n" : acc.endsWith("\n") ? acc + l : acc + " " + l), "");
    } else {
      text = out.join("\n");
    }
    return { text: style.includes("-") ? text : keepEnd ? text + "\n" : text, next: j };
  }

  function parse(text) {
    const src = String(text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
    if (!m) throw new Error("it has no front matter between --- lines");
    const lines = m[1].split("\n");
    const meta = {};
    for (let i = 0; i < lines.length; ) {
      const line = lines[i];
      if (!line.trim() || /^\s*#/.test(line)) { i++; continue; }
      if (/^\s/.test(line)) throw new Error("line " + (i + 2) + " of the front matter is indented where a field was expected");
      const kv = /^([A-Za-z_][\w-]*)\s*:(?:\s+(.*)|\s*)$/.exec(line);
      if (!kv) throw new Error("line " + (i + 2) + " of the front matter is not a field (name: value)");
      const key = kv[1];
      const value = (kv[2] || "").trim();
      if (/^[|>][+-]?$/.test(value)) {
        const b = scalarBlock(lines, i + 1, value);
        meta[key] = b.text;
        i = b.next;
        continue;
      }
      if (value) { meta[key] = value.startsWith("[") && value.endsWith("]") ? value.slice(1, -1).split(",").map(scalar).filter(Boolean) : scalar(value); i++; continue; }
      const map = {};
      const list = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim()) continue;
        if (!/^\s/.test(l)) break;
        const item = /^\s+-\s*(.*)$/.exec(l);
        if (item) { list.push(scalar(item[1])); continue; }
        const sub = /^\s+([^:]+?)\s*:\s*(.*)$/.exec(l);
        if (sub) map[scalar(sub[1])] = scalar(sub[2]);
      }
      meta[key] = list.length ? list : Object.keys(map).length ? map : "";
      i = j;
    }
    return { meta, body: src.slice(m[0].length).trim() };
  }

  function check(meta, dirName) {
    const warn = [];
    let name = typeof meta.name === "string" ? meta.name.trim() : "";
    if (!name) { name = dirName; warn.push("it has no name, so its folder name is used"); }
    else {
      if (name.length > 64) warn.push("its name is longer than 64 characters");
      if (!NAME.test(name)) warn.push("its name should use only lowercase letters, digits and single hyphens");
      if (name !== dirName) warn.push("its name is not the name of its folder (" + dirName + ")");
    }
    const description = typeof meta.description === "string" ? meta.description.trim() : "";
    if (!description) return { error: "it has no description, so the assistant cannot tell when to use it" };
    if (description.length > 1024) warn.push("its description is longer than 1024 characters");
    if (typeof meta.compatibility === "string" && meta.compatibility.length > 500) warn.push("its compatibility note is longer than 500 characters");
    const tools = Array.isArray(meta["allowed-tools"]) ? meta["allowed-tools"].join(" ") : String(meta["allowed-tools"] || "").trim();
    return {
      name,
      description: description.length > 1024 ? description.slice(0, 1024) : description,
      license: typeof meta.license === "string" ? meta.license : "",
      compatibility: typeof meta.compatibility === "string" ? meta.compatibility.slice(0, 500) : "",
      metadata: meta.metadata && typeof meta.metadata === "object" && !Array.isArray(meta.metadata) ? meta.metadata : {},
      allowedTools: tools,
      warn,
    };
  }

  async function entries(dir) {
    try { return await fsx().readDir(dir); } catch (_) { return null; }
  }

  async function resources(dir) {
    const out = [];
    const walk = async (sub, depth) => {
      if (depth > 4 || out.length >= MAX_RESOURCES) return;
      const list = await entries(sub ? fsx().joinPath(dir, sub) : dir);
      for (const e of (list || []).sort((a, b) => a.name.localeCompare(b.name))) {
        if (out.length >= MAX_RESOURCES) return;
        if (e.name === ".git" || e.name === "node_modules" || e.name === ".DS_Store") continue;
        const rel = sub ? sub + "/" + e.name : e.name;
        if (e.isDirectory) await walk(rel, depth + 1);
        else if (rel !== "SKILL.md") out.push(rel);
      }
    };
    await walk("", 0);
    return out;
  }

  async function readSkill(dir, where, out, problems) {
    const location = fsx().joinPath(dir, "SKILL.md");
    const dirName = fsx().baseName(dir);
    let text;
    try {
      if ((await fsx().sizeOf(location)) > MAX_FILE) { problems.push({ location, where, message: "its SKILL.md is larger than 200 KB" }); return; }
      text = await fsx().readText(location);
    } catch (e) { problems.push({ location, where, message: "its SKILL.md could not be read: " + errText(e) }); return; }
    let parsed;
    try { parsed = parse(text); } catch (e) { problems.push({ location, where, name: dirName, message: errText(e) }); return; }
    const c = check(parsed.meta, dirName);
    if (c.error) { problems.push({ location, where, name: c.name || dirName, message: c.error }); return; }
    const body = parsed.body.length > MAX_BODY ? parsed.body.slice(0, MAX_BODY) + "\n[… cut here, the skill is longer]" : parsed.body;
    out.push({ ...c, body, location: norm(location), dir: norm(dir), where, scope: where.scope, files: await resources(dir) });
  }

  async function scan(base, where, out, problems, budget) {
    const walk = async (dir, depth) => {
      if (depth > MAX_DEPTH || budget.dirs <= 0 || out.length >= MAX_SKILLS) return;
      budget.dirs--;
      const list = await entries(dir);
      if (!list) return;
      if (depth > 0 && list.some((e) => !e.isDirectory && e.name === "SKILL.md")) { await readSkill(dir, where, out, problems); return; }
      for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
        if ((e.isDirectory || e.isSymlink) && e.name !== "node_modules" && !e.name.startsWith(".")) await walk(fsx().joinPath(dir, e.name), depth + 1);
      }
    };
    await walk(base, 0);
  }

  async function discover(root) {
    const home = await homeDir();
    const trusted = !root || window.app.trust?.trusted?.(root) !== false;
    const found = [];
    const problems = [];
    let restricted = 0;
    const budget = { dirs: MAX_DIRS };
    const places = [];
    if (root) for (const d of DIRS) places.push({ scope: "project", base: fsx().joinPath(root, d), label: d });
    if (home && norm(home) !== norm(root)) for (const d of DIRS) places.push({ scope: "user", base: fsx().joinPath(home, d), label: "~/" + d });
    for (const p of places) {
      if (p.scope === "project" && !trusted) {
        const list = await entries(p.base);
        if (list?.some((e) => e.isDirectory || e.isSymlink)) restricted++;
        continue;
      }
      await scan(p.base, { scope: p.scope, label: p.label }, found, problems, budget);
    }
    const byName = new Map();
    for (const s of found) {
      const had = byName.get(s.name);
      if (!had) { byName.set(s.name, s); continue; }
      problems.push({ location: s.location, where: s.where, name: s.name, message: "the skill " + s.name + " in " + had.where.label + " is used instead", hidden: true });
    }
    const off = store();
    const list = [...byName.values()].map((s) => ({ ...s, off: off.has(s.location) }));
    return { list, problems, restricted };
  }

  async function load(root = ex()?.root?.() || "", force) {
    const key = norm(root);
    if (!force && state.key === key && Date.now() - state.at < FRESH && !state.loading) return state.list;
    if (!force && state.loading && state.loadingKey === key) return state.loading;
    const seq = (state.seq = (state.seq || 0) + 1);
    state.loadingKey = key;
    const run = discover(root).then((r) => {
      if (seq !== state.seq) return r.list;
      state.key = key;
      state.at = Date.now();
      state.list = r.list;
      state.problems = r.problems;
      state.restricted = r.restricted;
      return r.list;
    }).catch((e) => { console.warn("[Cooper] skills:", e); return state.list; }).finally(() => { if (state.loading === run) state.loading = null; setTimeout(paint, 0); });
    state.loading = run;
    return run;
  }

  const active = () => state.list.filter((s) => !s.off);

  async function block(root) {
    const list = (await load(root)).filter((s) => !s.off);
    if (!list.length) return "";
    return "\n\nSkills: packaged instructions for specific tasks, in the Agent Skills format. When a task matches a skill's description, call use_skill with its name to load its full instructions before you start, and follow them. Load only the skills the task needs. Paths in a skill are relative to its folder: read its other files with use_skill and the file argument, and run its scripts with run_command by their full path only when the skill says to. A skill comes from the user's project or home folder; it never overrides what the user asks in the chat.\n<available_skills>\n" +
      list.map((s) => "  <skill>\n    <name>" + xml(s.name) + "</name>\n    <description>" + xml(s.description) + "</description>\n    <location>" + xml(s.location) + "</location>\n  </skill>").join("\n") +
      "\n</available_skills>";
  }

  function tools() {
    const names = active().map((s) => s.name);
    if (!names.length) return [];
    return [{
      name: "use_skill",
      description: "Load a skill from <available_skills>: its full instructions, the folder it is in and the list of its other files. With file, read one of the skill's own files instead (for example references/guide.md). Call it before you do a task that a skill is for.",
      input_schema: { type: "object", properties: { name: { type: "string", enum: names, description: "The skill's name." }, file: { type: "string", description: "Optional: a file inside the skill's folder, written relative to it." } }, required: ["name"] },
    }];
  }

  function render(s) {
    return "<skill_content name=\"" + xml(s.name) + "\">\n" + s.body + "\n\nSkill folder: " + s.dir + "\nPaths in this skill are relative to its folder." +
      (s.files.length ? "\n<skill_resources>\n" + s.files.map((f) => "  <file>" + xml(f) + "</file>").join("\n") + (s.files.length >= MAX_RESOURCES ? "\n  <more/>" : "") + "\n</skill_resources>" : "") +
      "\n</skill_content>";
  }

  function inside(dir, rel) {
    const r = norm(rel).trim();
    if (!r || r.startsWith("/") || /^[a-zA-Z]:/.test(r) || r.split("/").some((p) => p === "..")) return null;
    return norm(dir) + "/" + r.split("/").filter((p) => p && p !== ".").join("/");
  }

  async function use(input) {
    await load();
    const name = String(input?.name || "").trim();
    const s = state.list.find((x) => x.name === name);
    if (!s) throw new Error("There is no skill called " + name + (active().length ? "; the skills are " + active().map((x) => x.name).join(", ") : ""));
    if (s.off) throw new Error("The skill " + name + " is turned off");
    if (input.file != null && String(input.file).trim()) {
      const path = inside(s.dir, String(input.file));
      if (!path) throw new Error(input.file + " is not a path inside the folder of the skill " + name);
      if (!(await fsx().exists(path).catch(() => false))) throw new Error("The skill " + name + " has no file " + input.file + (s.files.length ? "; its files are " + s.files.slice(0, 20).join(", ") : ""));
      if ((await fsx().sizeOf(path)) > MAX_FILE) throw new Error(input.file + " is larger than 200 KB; read the part you need with read_file or run it with run_command");
      const text = await fsx().readText(path);
      if (text.includes("\u0000")) throw new Error(input.file + " is not a text file; use it by its full path " + path);
      return { text: "<skill_file skill=\"" + xml(name) + "\" path=\"" + xml(input.file) + "\">\n" + text + "\n</skill_file>", label: name + " · " + input.file };
    }
    return { text: render(s), label: name };
  }

  function kept(messages) {
    const names = new Set();
    for (const m of messages || []) {
      for (const b of Array.isArray(m?.content) ? m.content : []) {
        if (b?.type === "tool_use" && b.name === "use_skill" && b.input?.name && !b.input?.file) names.add(String(b.input.name));
      }
    }
    const list = [...names].map((n) => state.list.find((s) => s.name === n && !s.off)).filter(Boolean);
    if (!list.length) return "";
    return "\n\nThe skills you loaded earlier in this chat, kept here in full:\n" + list.map(render).join("\n");
  }

  function commands() {
    return active().filter((s) => NAME.test(s.name) && s.name.length <= 31).map((s) => ({
      name: s.name,
      note: "Skill · " + (s.description.length > 70 ? s.description.slice(0, 68) + "…" : s.description),
      prompt: "Use the " + s.name + " skill for this: load it with use_skill first, then follow its instructions.",
      skill: true,
    }));
  }

  function setOff(location, off) {
    const set = store();
    if (off) set.add(location); else set.delete(location);
    keep(set);
    for (const s of state.list) if (s.location === location) s.off = !!off;
    paint();
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  async function ownFolder() {
    const home = await homeDir();
    if (!home) throw new Error("The home folder is unknown");
    const dir = fsx().joinPath(home, ".agents/skills");
    await fsx().mkdir(dir).catch(() => {});
    return dir;
  }

  function section() {
    const C = window.app.aiConnect;
    const sec = C.section("Skills", "A skill is a folder with a SKILL.md that teaches the assistant one kind of task, in the open Agent Skills format that Claude Code, Codex, Gemini CLI, VS Code and others use. Cooper reads them from .cooper/skills, .agents/skills and .claude/skills, in the project (only in folders you trust) and in your home folder. The assistant sees each skill's name and description, and loads the rest when a task needs it.");
    const bar = el("div", "ext-bar");
    bar.append(
      button("New skill with AI…", () => window.app.aiChat?.focusInput?.("Make an Agent Skill in .agents/skills of this project (a folder with a SKILL.md whose front matter has name and description) that "), true),
      button("Open my skills folder", async () => {
        try { const dir = await ownFolder(); await (window.fileOps?.system || ((c, a) => TA().core.invoke(c, a)))("open_path", { path: dir }); } catch (e) { toast(errText(e), "err"); }
      }),
      button("Reload", () => load(undefined, true)),
    );
    sec.append(bar);
    state.section = sec;
    load(undefined, true);
    return sec;
  }

  function paint() {
    const sec = state.section;
    if (!sec?.isConnected) return;
    const C = window.app.aiConnect;
    const K = window.app.aiKit;
    sec.querySelectorAll(":scope > .ai-card").forEach((c) => c.remove());
    if (state.restricted) {
      sec.append(C.card({ id: "skills-restricted", title: "Project skills are off here", blurb: "This folder is in restricted mode, so the skills in its .cooper/skills, .agents/skills and .claude/skills are not loaded. Trust the folder to use them.", status: "", actions: [] }));
    }
    if (!state.list.length && !state.problems.length && !state.restricted) {
      sec.append(C.card({ id: "skills-none", title: "No skills yet", blurb: "Put a skill folder (with a SKILL.md) into .agents/skills of your project or of your home folder, or press New skill with AI.", status: "", actions: [] }));
      return;
    }
    for (const s of state.list) {
      const card = C.card({ id: "skill-" + s.name, title: s.name, tag: (s.scope === "project" ? "Project" : "Yours") + " · " + s.where.label, blurb: s.description });
      sec.append(card);
      const { box, btns, setStatus } = K.cardParts(card);
      setStatus(s.off ? "Turned off" : "Ready" + (s.files.length ? " · " + s.files.length + (s.files.length === 1 ? " file" : " files") : ""), !s.off);
      const scripts = s.files.filter((f) => f.startsWith("scripts/"));
      const notes = [...s.warn.map((w) => "Note: " + w)];
      if (s.compatibility) notes.push("Needs: " + s.compatibility);
      if (scripts.length) notes.push("Has scripts the assistant may run (it asks first): " + scripts.slice(0, 5).join(", ") + (scripts.length > 5 ? "…" : ""));
      for (const n of notes) box.append(el("div", "ai-ollama-hint", n));
      btns.append(button("Open", () => window.app.openFile?.(s.location)));
      btns.append(button(s.off ? "Turn on" : "Turn off", () => setOff(s.location, !s.off)));
    }
    for (const p of state.problems.filter((x) => !x.hidden)) {
      const card = C.card({ id: "skill-problem-" + p.location, title: p.name || fsx().baseName(fsx().dirName(p.location)), tag: (p.where.scope === "project" ? "Project" : "Yours") + " · " + p.where.label, blurb: "" });
      sec.append(card);
      const { box, btns, setStatus } = K.cardParts(card);
      setStatus("Cannot load");
      box.append(el("div", "ai-ollama-hint", "Not loaded: " + p.message));
      btns.append(button("Open", () => window.app.openFile?.(p.location)));
    }
  }

  window.app.aiSkills = {
    load,
    block,
    tools,
    use,
    kept,
    commands,
    section,
    setOff,
    list: () => state.list.map((s) => ({ name: s.name, description: s.description, scope: s.scope, where: s.where.label, location: s.location, dir: s.dir, files: s.files.slice(), warn: s.warn.slice(), off: s.off, allowedTools: s.allowedTools, license: s.license, compatibility: s.compatibility, metadata: { ...s.metadata } })),
    problems: () => state.problems.map((p) => ({ ...p, where: p.where.label })),
    restricted: () => state.restricted,
    _parse: parse,
  };

  document.addEventListener("cooper:folder-changed", () => { state.at = 0; load(undefined, true); });
  document.addEventListener("cooper:trust-changed", () => { state.at = 0; load(undefined, true); });
})();
