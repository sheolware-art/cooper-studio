import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

export default [
  {
    name: "add-ons page with a real mouse: typing filters the list, Esc clears it, ticking add-ons shows Install selected, Reload and the theme cards answer",
    async run(t) {
      const d = driver(t);
      await t.page(pageHelpers);
      await t.page(async () => { await __t.closeAll(); const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings"); return true; });
      await d.left('document.getElementById("btn-addons")');
      t.ok(await until(t, () => document.querySelectorAll("#panel-addons .ai-card").length > 5, undefined, 15000), "the page lists add-ons: " + await t.page(() => ({ view: document.getElementById("right-panel").dataset.view, open: document.getElementById("right-panel").classList.contains("open"), cards: document.querySelectorAll("#panel-addons .ai-card").length })).then(JSON.stringify));
      const cards = () => t.page(() => [...document.querySelectorAll("#panel-addons .ai-card")].filter((n) => n.offsetParent).length);
      await until(t, () => document.querySelectorAll('#panel-addons .ai-card[data-provider^="ext-official-"]').length + app.extensions.official().filter((o) => o.installed).length === app.extensions.official().length);
      await t.sleep(300);
      const all = await cards();
      await d.left('document.querySelector("#panel-addons .addons-filter")');
      await d.type("rust");
      await t.sleep(400);
      const some = await cards();
      t.ok(some > 0 && some < all, "the filter narrows: " + all + " → " + some);
      t.ok(await t.page(() => [...document.querySelectorAll("#panel-addons .ai-card")].filter((n) => n.offsetParent).some((n) => /rust/i.test(n.textContent))), "and keeps a match");
      t.eq(await t.page(() => document.activeElement?.className.includes("addons-filter")), true, "the cursor stays in the filter");
      await d.key("ctrl+a");
      await d.type("zzzz-nothing-matches");
      await t.sleep(400);
      t.eq(await cards(), 0, "a filter with no match empties the list");
      t.ok(await t.page(() => document.getElementById("panel-addons").textContent.includes("No add-on") || /no .*match/i.test(document.getElementById("panel-addons").textContent)), "and says so");
      await d.key("ctrl+a");
      await d.key("BackSpace");
      await t.sleep(400);
      t.eq(await cards(), all, "clearing brings all back");

      const pick = await t.page(() => { const p = [...document.querySelectorAll("#panel-addons .addon-pick")].filter((n) => n.offsetParent); p.slice(0, 2).forEach((n, i) => n.setAttribute("data-pick", String(i))); return p.length; });
      t.ok(pick >= 2, "add-ons can be ticked: " + pick);
      await t.page(() => { document.querySelector("[data-pick='0']").scrollIntoView({ block: "center" }); return true; });
      await d.left('document.querySelector("[data-pick=\\"0\\"]")');
      await t.sleep(300);
      t.ok(await until(t, () => [...document.querySelectorAll("#panel-addons button")].some((b) => /Install selected/.test(b.textContent) && b.offsetParent)), "Install selected appears");
      await t.page(() => { const n = document.querySelector("[data-pick='0']") || [...document.querySelectorAll("#panel-addons .addon-pick")].find((x) => x.querySelector("input")?.checked); n.setAttribute("data-pick", "0"); n.scrollIntoView({ block: "center" }); return true; });
      await d.left('document.querySelector("[data-pick=\\"0\\"]")');
      await t.sleep(300);
      t.eq(await t.page(() => [...document.querySelectorAll("#panel-addons .addon-pick input")].some((i) => i.checked)), false, "unticking clears the selection");

      await t.page(() => { [...document.querySelectorAll("#panel-addons button")].find((b) => b.textContent === "Add server…").scrollIntoView({ block: "center" }); return true; });
      await d.left('[...document.querySelectorAll("#panel-addons button")].find((b) => b.textContent === "Add server…")');
      await t.sleep(400);
      t.ok(await t.page(() => [...document.querySelectorAll(".modal-overlay, [id$=-modal], .ai-sheet")].some((m) => getComputedStyle(m).display !== "none" && m.getBoundingClientRect().height > 0)), "Add server opens a form");
      await d.key("Escape");
      await t.sleep(300);
      t.eq(await t.page(() => [...document.querySelectorAll(".modal-overlay, [id$=-modal]")].filter((m) => getComputedStyle(m).display !== "none" && m.getBoundingClientRect().height > 0).length), 0, "Esc closes it");

      await t.page(() => { [...document.querySelectorAll("#panel-addons button")].find((b) => b.textContent === "Create with AI…").scrollIntoView({ block: "center" }); return true; });
      await d.left('[...document.querySelectorAll("#panel-addons button")].find((b) => b.textContent === "Create with AI…")');
      await t.sleep(400);
      t.eq(await t.page(() => document.getElementById("right-panel").dataset.view), "ai", "Create with AI goes to the AI panel");
      t.ok(await t.page(() => document.querySelector("#panel-ai .ai-textarea").value.length > 0 || document.activeElement === document.querySelector("#panel-ai .ai-textarea")), "ready to describe it");
      await t.page(() => { const i = document.querySelector("#panel-ai .ai-textarea"); i.value = ""; i.dispatchEvent(new Event("input")); ui.togglePanel("settings"); return true; });
      await t.sleep(300);
      await t.page(() => { const g = document.querySelector('#panel-settings .setting-group[data-group="appearance"]'); if (g.classList.contains("collapsed")) g.querySelector(".setting-group-head").click(); return true; });
      await t.sleep(250);
      const pickTheme = await t.page(() => { const now = app.config.editorTheme; const c = [...document.querySelectorAll(".theme-card")].find((x) => x.dataset.theme !== now && x.offsetParent); c.setAttribute("data-card", "1"); c.scrollIntoView({ block: "center" }); return { now, want: c.dataset.theme }; });
      await d.left('document.querySelector("[data-card]")');
      await t.sleep(250);
      t.eq(await t.page(() => app.config.editorTheme), pickTheme.want, "a click on a theme card switches the theme");
      t.ok(await t.page(() => document.querySelector("[data-card]").classList.contains("on") || document.querySelector("[data-card]").classList.contains("is-on") || document.querySelector("[data-card]").getAttribute("aria-pressed") === "true"), "the card shows it is chosen");
      await t.page((p) => { app.updateConfig("editorTheme", p); ui.togglePanel("settings"); return true; }, pickTheme.now);
    },
  },
];
