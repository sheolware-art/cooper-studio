(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const cfg = () => window.app.config || {};

  function done() {
    if (!cfg().aiWelcomeDone) window.app.updateConfig("aiWelcomeDone", true);
  }

  function show() {
    const wrap = document.querySelector("#panel-ai .ai");
    if (!wrap || !window.app.aiConnect) return false;
    window.app.aiGuide?.close?.();
    window.app.aiConnect.show(wrap);
    done();
    return true;
  }

  function close() {
    window.app.aiConnect?.close?.();
  }

  async function maybe() {
    if (cfg().aiWelcomeDone || window.app.aiConnect?.isOpen?.()) return false;
    const list = await AI().providers(true).catch(() => []);
    if (list.some((p) => p.needs_key && p.has_key)) { done(); return false; }
    const ready = await AI().readiness().catch(() => ({ ok: false }));
    if (ready.ok) { done(); return false; }
    return show();
  }

  window.app.aiWelcome = { show, close, maybe, isOpen: () => !!window.app.aiConnect?.isOpen?.() };
})();
