(function () {
  "use strict";

  // A second model reviews the assistant's changes: after a turn that changed files, another model (by
  // default one from a different AI service you connected, otherwise another Claude model) reads the diff
  // and reports real problems only: bugs, crashes, security holes, broken callers, missed cases. The findings
  // show under the changed files in the chat, with a button to have the assistant fix them, and on the
  // matching blocks in the editor's block-by-block review. Settings → AI → Second reviewer.

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const cfg = () => window.app.config || {};
  const rel = (p) => window.app.aiTools?.rel?.(p) || p;

  const MAX_DIFF = 60000;
  const ORDER = ["claude", "openai", "gemini", "xai", "deepseek", "mistral", "openrouter", "groq"];

  const SYSTEM = [
    "You review code changes that another AI assistant just made in the user's project, as a careful senior engineer.",
    "Report only real problems the change introduces or leaves: bugs, crashes, wrong logic, security holes, data loss, broken callers or imports, missed edge cases, tests that no longer match. Do not report style, naming, formatting or taste.",
    "Reply with JSON only, no Markdown: {\"findings\": [{\"file\": \"path as shown\", \"line\": 12, \"severity\": \"bug\" or \"risk\", \"message\": \"one or two sentences: what is wrong and why\"}]}.",
    "line is the line number in the new version of the file (the number shown before the changed line). Use \"bug\" when it is wrong for sure and \"risk\" when it may be. If you find nothing worth fixing, reply {\"findings\": []}.",
  ].join("\n");

  const enabled = () => (cfg().aiReviewer || "auto") !== "off";

  async function pick() {
    const choice = String(cfg().aiReviewer || "auto");
    if (choice === "off") return null;
    if (choice !== "auto" && choice.includes(":")) {
      const at = choice.indexOf(":");
      return { provider: choice.slice(0, at), model: choice.slice(at + 1) };
    }
    const s = AI().settings();
    const current = s.provider === "ollama" ? s.ollamaModel || s.model : s.model;
    const list = await AI().providers().catch(() => []);
    const has = (id) => list.some((p) => p.id === id && (p.has_key || p.needs_key === false)) && !!AI().modelOf(id);
    for (const id of ORDER) if (id !== s.provider && has(id)) return { provider: id, model: AI().modelOf(id) };
    if (s.provider === "claude") {
      const models = (AI().claudeModels?.() || []).map((m) => m.id);
      const other = models.find((m) => m !== current && /sonnet/.test(m)) || models.find((m) => m !== current && /opus/.test(m)) || models.find((m) => m !== current);
      if (other) return { provider: "claude", model: other };
    }
    return current ? { provider: s.provider, model: current } : null;
  }

  function label(r) {
    return (AI().providerName?.(r.provider) || r.provider) + " · " + (AI().shortModel?.(r.provider, r.model) || r.model);
  }

  // The changes as a diff with the new file's line numbers, which the findings point back to.
  function diffText(changes) {
    const diff = window.app.gitGutter?.diff;
    const split = (t) => { const a = String(t ?? "").replace(/\r\n?/g, "\n").split("\n"); if (a.length > 1 && a[a.length - 1] === "") a.pop(); return a; };
    const parts = [];
    for (const c of changes) {
      if (c.type !== "file" || typeof c.after !== "string") continue;
      const a = c.before == null ? [] : split(c.before);
      const b = split(c.after);
      const out = ["=== " + rel(c.path) + (c.before == null ? " (new file)" : "") + " ==="];
      const hunks = diff ? diff(a, b) : [{ a: 0, al: a.length, b: 0, bl: b.length }];
      let last = -1;
      for (const h of hunks) {
        const from = Math.max(0, h.b - 3, last + 1);
        if (last >= 0 && from > last + 1) out.push("     ⋯");
        for (let i = from; i < h.b; i++) out.push(String(i + 1).padStart(5) + "   " + b[i]);
        for (let i = 0; i < h.al; i++) out.push("      - " + a[h.a + i]);
        for (let i = 0; i < h.bl; i++) out.push(String(h.b + i + 1).padStart(5) + " + " + b[h.b + i]);
        const end = Math.min(b.length, h.b + h.bl + 3);
        for (let i = h.b + h.bl; i < end; i++) out.push(String(i + 1).padStart(5) + "   " + b[i]);
        last = end - 1;
      }
      parts.push(out.join("\n"));
    }
    let text = parts.join("\n\n");
    if (text.length > MAX_DIFF) text = text.slice(0, MAX_DIFF) + "\n[… the rest of the changes is cut]";
    return text;
  }

  function parse(reply) {
    const t = String(reply || "").replace(/^\s*```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    const m = t.match(/\{[\s\S]*\}/);
    if (!m) return [];
    let j;
    try { j = JSON.parse(m[0]); } catch (_) { return []; }
    return (Array.isArray(j.findings) ? j.findings : [])
      .filter((f) => f && f.message)
      .slice(0, 20)
      .map((f) => ({ file: String(f.file || ""), line: Math.max(0, Number(f.line) || 0), severity: f.severity === "risk" ? "risk" : "bug", message: String(f.message).trim().slice(0, 600) }));
  }

  async function review(changes, opts = {}) {
    const who = opts.reviewer || (await pick());
    if (!who) return null;
    const diff = opts.diff || diffText(changes);
    if (!diff.trim()) return null;
    const ask = (opts.request ? "What the user asked for:\n" + String(opts.request).slice(0, 4000) + "\n\n" : "") + "The changes:\n\n" + diff;
    const reply = await AI().complete(ask, { system: SYSTEM, handle: opts.handle, override: { provider: who.provider, model: who.model, ...(who.provider === "ollama" ? { ollamaModel: who.model } : {}), maxTokens: 2000 } });
    const findings = parse(reply);
    const root = window.app.explorer?.root?.() || "";
    for (const f of findings) {
      const match = changes.find((c) => c.path && (rel(c.path) === f.file || String(c.path).endsWith("/" + f.file)));
      f.path = match ? match.path : root && f.file ? window.app.fsx.joinPath(root, f.file) : f.file;
      if (match && f.line) window.app.aiReview?.note?.(f.path, f.line, f.severity, f.message);
    }
    return { reviewer: label(who), provider: who.provider, model: who.model, findings, at: Date.now() };
  }

  function fixPrompt(result) {
    return "A second reviewer (" + result.reviewer + ") looked at your changes and found these problems. Check each one; fix the real ones and say briefly which you did not fix and why:\n" +
      result.findings.map((f) => "- " + f.file + (f.line ? ":" + f.line : "") + " [" + f.severity + "] " + f.message).join("\n");
  }

  window.app.aiReviewer = { enabled, pick, label, review, diffText, parse, fixPrompt, SYSTEM };
})();
