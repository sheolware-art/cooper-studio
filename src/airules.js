(function () {
  "use strict";

  // Project rules beyond AGENTS.md / CLAUDE.md / COOPER.md in the project folder (those stay in ai.js):
  // - .cursorrules, .windsurfrules and .github/copilot-instructions.md: always followed
  // - .cursor/rules/**/*.mdc and .cooper/rules/**/*.md(c) with front matter (description, globs, alwaysApply),
  //   also inside subfolders (pkg/.cursor/rules/…), where globs count from that subfolder
  // - AGENTS.md / CLAUDE.md / COOPER.md inside subfolders: followed for the files in that subfolder
  // Always rules go into the system prompt. Rules with globs are added to a tool result the first time
  // the assistant reads or changes a matching file. Rules with only a description are listed so the
  // assistant can read them when the task touches their subject.

  window.app = window.app || {};

  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;

  const LEGACY = [".cursorrules", ".windsurfrules", ".github/copilot-instructions.md"];
  const RULE_DIRS = [".cursor/rules", ".cooper/rules"];
  const NESTED = new Set(["AGENTS.md", "CLAUDE.md", "COOPER.md"]);
  const MAX_TEXT = 30000;
  const MAX_RULES = 200;

  const cache = new Map();

  const norm = (p) => String(p || "").replace(/\\/g, "/");
  const relOf = (root, path) => {
    const r = norm(root).replace(/\/+$/, "") + "/";
    const p = norm(path);
    return p.startsWith(r) ? p.slice(r.length) : null;
  };
  const cut = (text) => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n[… cut here, the rule is longer]" : text);

  function unquote(s) {
    const t = String(s).trim();
    return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t;
  }

  function parse(text) {
    const src = String(text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
    const meta = { description: "", globs: [], alwaysApply: false };
    if (!m) return { meta, body: src.trim() };
    const lines = m[1].split("\n");
    for (let i = 0; i < lines.length; i++) {
      const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(lines[i]);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      let value = kv[2].trim();
      if (key === "globs" || key === "applyto" || key === "paths") {
        const list = [];
        if (!value) {
          while (i + 1 < lines.length && /^\s*-\s*/.test(lines[i + 1])) list.push(unquote(lines[++i].replace(/^\s*-\s*/, "")));
        } else if (value.startsWith("[")) {
          list.push(...value.replace(/^\[|\]$/g, "").split(",").map(unquote));
        } else {
          list.push(...unquote(value).split(",").map((g) => g.trim()));
        }
        meta.globs.push(...list.map((g) => g.trim()).filter(Boolean));
      } else if (key === "description") {
        meta.description = unquote(value);
      } else if (key === "alwaysapply") {
        meta.alwaysApply = /^(true|yes|1)$/i.test(unquote(value));
      }
    }
    return { meta, body: src.slice(m[0].length).trim() };
  }

  const escRe = (s) => s.replace(/[.+^${}()|[\]\\]/g, "\\$&");

  function piece(g) {
    let re = "";
    for (let i = 0; i < g.length; i++) {
      const c = g[i];
      if (c === "*") {
        if (g[i + 1] === "*") {
          i++;
          if (g[i + 1] === "/") { i++; re += "(?:.*/)?"; } else re += ".*";
        } else re += "[^/]*";
      } else if (c === "?") re += "[^/]";
      else if (c === "{") {
        const end = g.indexOf("}", i);
        if (end > i) { re += "(?:" + g.slice(i + 1, end).split(",").map(piece).join("|") + ")"; i = end; }
        else re += "\\{";
      } else re += escRe(c);
    }
    return re;
  }

  function globRe(glob) {
    let g = norm(glob).trim().replace(/^\.\//, "").replace(/^\/+/, "");
    if (!g) return null;
    if (g.endsWith("/")) g += "**";
    const anywhere = !g.includes("/");
    const plain = !/[*?{]/.test(g);
    return new RegExp((anywhere ? "(?:^|/)" : "^") + piece(g) + (plain ? "(?:/.*)?" : "") + "$");
  }

  function matches(rule, rel) {
    if (rel == null) return false;
    if (rule.base && !rel.startsWith(rule.base)) return false;
    const inside = rel.slice(rule.base.length);
    return rule.res.some((re) => re.test(inside));
  }

  async function walkRules(dir, out, depth = 0) {
    if (depth > 4 || out.length >= MAX_RULES) return;
    let entries;
    try { entries = await fsx().readDir(dir); } catch (_) { return; }
    for (const e of entries) {
      const path = fsx().joinPath(dir, e.name);
      if (e.isDirectory) await walkRules(path, out, depth + 1);
      else if (/\.(mdc|md)$/i.test(e.name)) out.push(path);
    }
  }

  async function read(path) {
    try {
      const text = await fsx().readText(path);
      return text.trim() ? text : null;
    } catch (_) { return null; }
  }

  async function load(root) {
    if (!root || !fsx()) return [];
    const rules = [];
    const seen = new Set();
    const add = (rule) => {
      if (seen.has(rule.path) || rules.length >= MAX_RULES) return;
      seen.add(rule.path);
      rule.res = rule.globs.map(globRe).filter(Boolean);
      rules.push(rule);
    };

    for (const name of LEGACY) {
      const path = fsx().joinPath(root, name);
      const text = await read(path);
      if (text) add({ path, rel: name, base: "", type: "always", globs: [], description: "", body: cut(text.trim()) });
    }

    const ruleFiles = [];
    for (const dir of RULE_DIRS) await walkRules(fsx().joinPath(root, dir), ruleFiles);
    const index = ex()?.root?.() === root ? ex()?.index?.() || [] : [];
    for (const f of index) {
      const rel = norm(f.rel);
      if (/(^|\/)\.(cursor|cooper)\/rules\/.+\.(mdc|md)$/i.test(rel) && !RULE_DIRS.some((d) => rel.startsWith(d + "/"))) ruleFiles.push(f.path);
    }
    for (const path of ruleFiles) {
      const rel = relOf(root, path);
      const text = await read(path);
      if (!rel || !text) continue;
      const { meta, body } = parse(text);
      if (!body) continue;
      const at = rel.search(/(^|\/)\.(cursor|cooper)\/rules\//);
      const base = at > 0 ? rel.slice(0, at + 1) : "";
      const type = meta.alwaysApply ? "always" : meta.globs.length ? "auto" : meta.description ? "agent" : "manual";
      add({ path, rel, base, type, globs: meta.globs, description: meta.description, body: cut(body) });
    }

    for (const f of index) {
      const rel = norm(f.rel);
      if (!NESTED.has(f.name) || !rel.includes("/")) continue;
      const text = await read(f.path);
      if (!text) continue;
      const base = rel.slice(0, rel.length - f.name.length);
      add({ path: f.path, rel, base, type: "auto", globs: ["**"], description: "", body: cut(text.trim()) });
    }

    cache.set(root, rules);
    if (cache.size > 20) cache.delete(cache.keys().next().value);
    return rules;
  }

  function scope(rule) {
    const globs = rule.globs.join(", ");
    return rule.base ? (rule.globs.length === 1 && rule.globs[0] === "**" ? rule.base + "**" : rule.base + " → " + globs) : globs;
  }

  async function block(root) {
    const rules = await load(root).catch(() => []);
    if (!rules.length) return "";
    const out = [];
    const always = rules.filter((r) => r.type === "always");
    if (always.length) {
      out.push("\n\nMore project rules written by the user. Follow them unless the user says otherwise in the chat:\n" +
        always.map((r) => "<rule file=\"" + r.rel + "\">\n" + r.body + "\n</rule>").join("\n"));
    }
    const auto = rules.filter((r) => r.type === "auto");
    const agent = rules.filter((r) => r.type === "agent");
    if (auto.length || agent.length) {
      const lines = ["\n\nProject rules that apply only to some work:"];
      for (const r of auto) lines.push("- " + r.rel + " (for " + scope(r) + "): Cooper adds it to the tool result the first time you read or change a matching file. Follow it for those files.");
      for (const r of agent) lines.push("- " + r.rel + ": " + r.description + " Read it with read_file when your task touches this.");
      out.push(lines.join("\n"));
    }
    return out.join("");
  }

  // Rules that match these files and were not given to the assistant yet in this chat.
  function attach(paths, sent, root = ex()?.root?.()) {
    const rules = root ? cache.get(root) || [] : [];
    if (!rules.length) return "";
    const rels = (paths || []).filter(Boolean).map((p) => relOf(root, p)).filter((r) => r != null);
    if (!rels.length) return "";
    const hits = rules.filter((r) => r.type === "auto" && !sent?.has(r.path) && rels.some((rel) => matches(r, rel)));
    if (!hits.length) return "";
    for (const r of hits) sent?.add(r.path);
    return "\n\n" + hits.map((r) => "<project_rule file=\"" + r.rel + "\" applies_to=\"" + scope(r) + "\">\n" + r.body + "\n</project_rule>").join("\n") +
      "\nThe project rule" + (hits.length === 1 ? " above applies" : "s above apply") + " to this file. Follow " + (hits.length === 1 ? "it" : "them") + " for files " + (hits.length === 1 ? "it covers" : "they cover") + ".";
  }

  window.app.aiRules = {
    load,
    block,
    attach,
    list: async (root) => (await load(root).catch(() => [])).map((r) => ({ path: r.path, rel: r.rel, type: r.type, globs: [...r.globs], description: r.description })),
    _parse: parse,
    _globRe: globRe,
  };
})();
