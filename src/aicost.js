(function () {
  "use strict";

  // Cost autopilot for Claude:
  // - Auto model: each request gets the model its difficulty needs, picked from the request itself at no
  //   extra cost: Haiku for a short, simple question; Sonnet for ordinary work; your chosen model (Opus or
  //   stronger) for planning, debugging, refactoring and work across many files.
  // - A budget per answer: when one answer passes it, the assistant stops and asks before it goes on.
  // - A meter under the message box shows what this chat and today have cost.

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const cfg = () => window.app.config || {};

  const HARD = /\b(refactor|re-?architect|architecture|design|migrat\w*|rewrite|debug|root cause|investigat\w*|why (does|is|do|are)|performance|optimi[sz]\w*|security|vulnerab\w*|race condition|deadlock|memory leak|concurren\w*|algorithm|across (the )?(project|codebase|files)|whole (project|codebase)|all (the )?files|end[- ]to[- ]end|from scratch|implement)\b|\b(neden|niye|hata ayıkla|yeniden yaz|refaktör|mimari|tasarla|performans|optimize|güvenlik|kök neden|tüm proje|bütün proje|tüm dosya|bütün dosya|sıfırdan|uygula)/i;
  const SMALL = /^\s*(what|which|where|when|who|how do i|how to|show|list|explain (this|that|the) (line|word|error)|rename|add (a )?comment|fix (the |a )?typo|translate|format|sort|nedir|ne işe yarar|ne demek|nerede|hangi|göster|listele|açıkla|yeniden adlandır|yorum ekle|yazım hatası|çevir)\b/i;

  const auto = () => cfg().aiAutoModel === true;

  function family(list) {
    const find = (re) => list.find((m) => re.test(m.id))?.id;
    return { small: find(/haiku/), normal: find(/sonnet/), strong: find(/opus/) };
  }

  // Which model a request needs. ctx: { plan, attachments, files, failedChecks }.
  function pick(text, ctx = {}) {
    const s = AI().settings();
    if (!auto() || s.provider !== "claude") return null;
    const list = AI().claudeList?.() || AI().claudeModels?.() || [];
    const f = family(list);
    const chosen = s.model;
    const strong = /opus|fable|mythos/i.test(chosen) ? chosen : f.strong || chosen;
    const t = String(text || "");
    let tier = "normal";
    let why = "ordinary work";
    if (ctx.plan) { tier = "hard"; why = "planning"; }
    else if (ctx.failedChecks) { tier = "hard"; why = "its last change failed the checks"; }
    else if (HARD.test(t)) { tier = "hard"; why = "a hard task"; }
    else if (t.length > 700 || (ctx.attachments || 0) >= 3) { tier = "hard"; why = "a long request"; }
    else if (t.length < 160 && SMALL.test(t) && !(ctx.attachments || 0)) { tier = "small"; why = "a simple question"; }
    const model = tier === "hard" ? strong : tier === "small" ? f.small || chosen : f.normal || chosen;
    return model ? { model, tier, why } : null;
  }

  const budget = () => Number(cfg().aiTurnBudget) || 0;

  function label(model) {
    return AI().shortModel?.("claude", model) || model;
  }

  window.app.aiCost = { pick, auto, budget, label };
})();
