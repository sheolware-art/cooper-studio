import { driver, pageHelpers } from "../realmouse.mjs";

function setup() {
  window.__snap = () => {
    const raw = window.editor?.getRawOptions?.() || {};
    const safe = {};
    for (const k of Object.keys(raw)) { try { safe[k] = JSON.stringify(raw[k]); } catch (_) {} }
    return { config: JSON.stringify(window.app.config), raw: safe, body: document.body.className + "|" + (document.documentElement.getAttribute("style") || "") + "|" + (document.documentElement.dataset.scale || "") };
  };
  window.__changed = (a, b) => {
    const ca = JSON.parse(a.config), cb = JSON.parse(b.config);
    return {
      config: [...new Set([...Object.keys(ca), ...Object.keys(cb)])].filter((k) => JSON.stringify(ca[k]) !== JSON.stringify(cb[k])),
      editor: [...new Set([...Object.keys(a.raw), ...Object.keys(b.raw)])].filter((k) => a.raw[k] !== b.raw[k]),
      page: a.body !== b.body,
    };
  };
  window.__reach = (n) => {
    n.scrollIntoView({ block: "center" });
    const r = n.getBoundingClientRect();
    return r;
  };
  window.__switch = (id) => { const i = document.getElementById(id); const t = i.closest("label") || i.parentElement; __reach(t); return t; };
  return true;
}

async function open(t, file) {
  const dir = t.dir("set", { "a.js": "function a() {\n  const b = [1, (2)];\n  return b;\n}\n" });
  await t.page(pageHelpers);
  await t.page(setup);
  await t.page(async (p) => {
    await __t.openFolder(p.dir);
    await __t.closeAll();
    await app.openFile(p.dir + "/a.js");
    const r = document.getElementById("right-panel");
    if (!r.classList.contains("open") || (r.dataset.view || "settings") !== "settings") ui.togglePanel("settings");
    await __t.sleep(300);
    document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click());
    await __t.sleep(300);
    return true;
  }, { dir });
  return dir;
}

async function dismiss(t, d) {
  const shown = await t.page(() => [...document.querySelectorAll(".modal-overlay, [id$=-modal]")].filter((m) => getComputedStyle(m).display !== "none").map((m) => m.id || m.className));
  if (shown.length) await d.key("Escape");
  return shown;
}

const EDITOR_SWITCHES = ["cfg-indentguides", "cfg-overviewruler", "cfg-occurrences", "cfg-matchbrackets", "cfg-minimap", "cfg-linenumbers", "cfg-wordwrap", "cfg-stickyscroll", "cfg-smoothscrolling", "cfg-scrollpastend", "cfg-bracketcolors", "cfg-colordecorators", "cfg-quicksuggest", "cfg-ligatures", "cfg-smoothcaret", "cfg-autoclosebrackets", "cfg-formatonpaste", "cfg-linkedediting"];

export default [
  {
    name: "settings with a real mouse: every switch changes its setting and goes back, and the editor switches change the editor",
    async run(t) {
      const d = driver(t);
      await open(t);
      const ids = await t.page(() => [...document.querySelectorAll("#panel-settings input[type=checkbox]")].filter((n) => n.id && (n.offsetParent || n.closest("label")?.offsetParent)).map((n) => n.id));
      t.ok(ids.length > 30, "found the switches: " + ids.length);
      const dead = [], noEffect = [], wrongPlace = [], locked = [];
      for (const id of ids) {
        if (await t.page((id) => document.getElementById(id).disabled, id)) { locked.push(id); continue; }
        const a = await t.page(() => __snap());
        const was = await t.page((id) => document.getElementById(id).checked, id);
        const box = await t.page((id) => { const n = __switch(id); const r = n.getBoundingClientRect(); const c = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2, dpr: devicePixelRatio, hit: !!c && (n.contains(c) || c.contains(n)), what: c?.id || c?.className || "" }; }, id);
        if (!box.hit) wrongPlace.push(id + ":" + box.what);
        d.m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr), "click", 1);
        await t.sleep(120);
        const now = await t.page((id) => document.getElementById(id).checked, id);
        const ch = await t.page((a) => __changed(a, __snap()), a);
        if (now === was || !ch.config.length) dead.push(id + (now === was ? " stayed" : " no config"));
        if (EDITOR_SWITCHES.includes(id) && !ch.editor.length && !ch.page) noEffect.push(id);
        await dismiss(t, d);
        d.m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr), "click", 1);
        await t.sleep(120);
        const back = await t.page((id) => document.getElementById(id).checked, id);
        if (back !== was) dead.push(id + " did not go back");
        await dismiss(t, d);
      }
      t.eq(locked.sort(), ["cfg-insertspaces"], "only the switch that follows Detect indentation is locked");
      t.eq(wrongPlace, [], "every switch can be reached");
      t.eq(dead, [], "every switch works");
      t.eq(noEffect, [], "every editor switch reaches the editor");
    },
  },
  {
    name: "settings with a real mouse: every dropdown opens, offers choices, changes its setting and closes",
    async run(t) {
      const d = driver(t);
      await open(t);
      const count = await t.page(() => { const all = [...document.querySelectorAll("#panel-settings .xselect-btn")].filter((n) => n.offsetParent); all.forEach((n, i) => n.setAttribute("data-xs", String(i))); return all.length; });
      t.ok(count > 15, "found the dropdowns: " + count);
      const dead = [], locked = [];
      // Every dropdown gets another value here; put them all back afterwards so later tests start from the same settings.
      const saved = await t.page(() => JSON.stringify(app.config));
      try {
      for (let i = 0; i < count; i++) {
        const q = 'document.querySelector("[data-xs=\\"' + i + '\\"]")';
        await t.page((q) => { const n = document.querySelector(q); n.scrollIntoView({ block: "center" }); return true; }, '[data-xs="' + i + '"]');
        const label = await t.page((q) => document.querySelector(q).textContent.trim(), '[data-xs="' + i + '"]');
        if (await t.page((q) => { const n = document.querySelector(q); return n.disabled || !!n.closest(".is-locked, .is-disabled, [aria-disabled=true]") || !!n.closest(".xselect")?.querySelector("select")?.disabled; }, '[data-xs="' + i + '"]')) { locked.push(label); continue; }
        const a = await t.page(() => __snap());
        await d.left(q);
        await t.sleep(100);
        const opts = await t.page(() => { const m = document.querySelector(".xselect-menu"); if (!m) return null; const items = [...m.querySelectorAll(".xselect-opt")]; items.forEach((n, k) => n.setAttribute("data-xo", String(k))); return items.map((n) => n.textContent.trim()); });
        if (!opts || opts.length < 2) { dead.push(label + ": no choices " + JSON.stringify(opts)); await d.key("Escape"); continue; }
        const pick = opts.findIndex((o) => o && o !== label && !/🔊/.test(o));
        const onScreen = await t.page((k) => { const n = document.querySelector('[data-xo="' + k + '"]'); n.scrollIntoView({ block: "nearest" }); const r = n.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; }, pick);
        if (!onScreen) dead.push(label + ": choice off screen");
        await d.left('document.querySelector("[data-xo=\\"' + pick + '\\"]")');
        await t.sleep(150);
        const ch = await t.page((a) => __changed(a, __snap()), a);
        const stillOpen = await t.page(() => !!document.querySelector(".xselect-menu"));
        if (!ch.config.length) dead.push(label + " → " + opts[pick] + ": no config change");
        if (stillOpen) { dead.push(label + ": stays open"); await d.key("Escape"); }
        await dismiss(t, d);
        await t.page(() => { document.querySelectorAll("[data-xo]").forEach((n) => n.removeAttribute("data-xo")); return true; });
      }
      } finally {
        await t.page((saved) => { const c = JSON.parse(saved); for (const [k, v] of Object.entries(c)) if (JSON.stringify(app.config[k]) !== JSON.stringify(v)) app.updateConfig(k, v); return true; }, saved).catch(() => {});
      }
      t.eq(dead, [], "every dropdown works");
      t.eq(locked, ["1 second"], "only the auto save delay waits for Auto save");
    },
  },
  {
    name: "settings with a real mouse: a long dropdown like Font family scrolls with the wheel and its scrollbar, stays open while scrolling, and still closes when the page scrolls",
    async run(t) {
      const d = driver(t);
      await open(t);
      const btn = 'document.getElementById("cfg-fontfamily")?.closest(".xselect")?.querySelector(".xselect-btn") || [...document.querySelectorAll("#panel-settings .xselect-btn")].find((b) => /Fira|JetBrains|Mono|Code/.test(b.textContent))';
      await t.page(new Function("const b = " + btn + "; b.scrollIntoView({ block: 'center' }); return true;"));
      await d.left(btn);
      t.ok(await t.page(() => !!document.querySelector(".xselect-menu")), "the menu opens");
      const info = await t.page(() => { const m = document.querySelector(".xselect-menu"); return { scrolls: m.scrollHeight > m.clientHeight, top: m.scrollTop }; });
      t.ok(info.scrolls, "the font list is longer than the menu");
      const box = await t.page(() => { const r = document.querySelector(".xselect-menu").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, right: r.right - 4, top: r.top + 20, bottom: r.bottom - 20, dpr: devicePixelRatio }; });
      d.m.x("mousemove", Math.round(box.x * box.dpr), Math.round(box.y * box.dpr));
      await t.sleep(150);
      d.m.x("click", "--repeat", 5, "--delay", 40, 5);
      await t.sleep(400);
      const after = await t.page(() => ({ open: !!document.querySelector(".xselect-menu"), top: document.querySelector(".xselect-menu")?.scrollTop || 0 }));
      t.eq(after.open, true, "the wheel does not close it");
      t.ok(after.top > info.top, "the wheel scrolls the list: " + after.top);
      d.m.x("mousemove", Math.round(box.right * box.dpr), Math.round(box.top * box.dpr), "mousedown", 1);
      await t.sleep(100);
      d.m.x("mousemove", Math.round(box.right * box.dpr), Math.round(box.bottom * box.dpr));
      await t.sleep(100);
      d.m.x("mouseup", 1);
      await t.sleep(300);
      t.eq(await t.page(() => !!document.querySelector(".xselect-menu")), true, "dragging its scrollbar keeps it open");
      const last = await t.page(() => { const items = [...document.querySelectorAll(".xselect-menu .xselect-opt")]; const n = items[items.length - 1]; n.scrollIntoView({ block: "nearest" }); n.setAttribute("data-last", "1"); return n.textContent.trim(); });
      await d.left('document.querySelector("[data-last]")');
      t.eq(await t.page(() => !document.querySelector(".xselect-menu")), true, "picking a font closes it");
      t.ok(await t.page((last) => [...document.querySelectorAll("#panel-settings .xselect-btn")].some((b) => b.textContent.includes(last)), last), "the last font in the list can be chosen: " + last);
      await d.left(btn);
      t.ok(await t.page(() => !!document.querySelector(".xselect-menu")), "opens again");
      await t.page(() => { document.querySelector("#panel-settings .settings-content, #panel-settings")?.scrollBy?.(0, 40); document.getElementById("panel-settings").dispatchEvent(new Event("scroll")); return true; });
      await t.sleep(200);
      t.eq(await t.page(() => !document.querySelector(".xselect-menu")), true, "scrolling the settings page still closes it");
      await t.page(() => { app.updateConfig("fontFamily", app.defaults?.fontFamily || "Fira Code"); return true; }).catch(() => {});
    },
  },
  {
    name: "settings with a real mouse: steppers, typed numbers and text, search, group collapse, reset, and choices survive a restart",
    async run(t) {
      const d = driver(t);
      await open(t);
      const fs0 = await t.page(() => app.config.fontSize);
      await t.page(() => { __reach(document.getElementById("cfg-fontsize")); return true; });
      await d.left('document.getElementById("cfg-fontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
      t.eq(await t.page(() => app.config.fontSize), fs0 + 1, "the + stepper");
      t.eq(await t.page(() => editor.getOption(monaco.editor.EditorOption.fontSize)), fs0 + 1, "the editor follows");
      await d.left('document.getElementById("cfg-fontsize").parentElement.querySelectorAll(".stepper-btn")[0]');
      t.eq(await t.page(() => app.config.fontSize), fs0, "the - stepper");
      await d.left('document.getElementById("cfg-fontsize")');
      await d.key("ctrl+a");
      await d.type("17");
      await d.key("Tab");
      await t.sleep(150);
      t.eq(await t.page(() => app.config.fontSize), 17, "a typed number");
      await d.left('document.getElementById("cfg-fontsize")');
      await d.key("ctrl+a");
      await d.type("999");
      await d.key("Tab");
      await t.sleep(150);
      const big = await t.page(() => ({ c: app.config.fontSize, v: document.getElementById("cfg-fontsize").value, max: document.getElementById("cfg-fontsize").max }));
      t.ok(big.c < 100 && String(big.c) === big.v, "a number out of range is held back and the box shows it: " + JSON.stringify(big));
      await d.left('document.getElementById("cfg-fontsize")');
      await d.key("ctrl+a");
      await d.key("BackSpace");
      await d.key("Tab");
      await t.sleep(150);
      const none = await t.page(() => ({ c: app.config.fontSize, v: document.getElementById("cfg-fontsize").value }));
      t.ok(Number(none.c) > 5 && String(none.c) === none.v, "an empty box falls back to a real value: " + JSON.stringify(none));

      await t.page(() => { __reach(document.getElementById("cfg-ollamaurl")); return true; });
      await d.left('document.getElementById("cfg-ollamaurl")');
      await d.key("ctrl+a");
      await d.type("http://127.0.0.1:11999");
      await d.key("Tab");
      await t.sleep(200);
      t.eq(await t.page(() => app.config.ollamaUrl), "http://127.0.0.1:11999", "a text setting");

      await t.page(() => { document.getElementById("settings-search").scrollIntoView(); return true; });
      await d.left('document.getElementById("settings-search")');
      await d.type("minimap");
      await t.sleep(300);
      const found = await t.page(() => ({ mini: !!document.getElementById("cfg-minimap").closest(".setting-item, .setting-row, label")?.offsetParent, other: !!document.getElementById("cfg-sounds").closest(".setting-item, .setting-row, label")?.offsetParent }));
      t.eq(found, { mini: true, other: false }, "search leaves only what matches");
      await d.key("ctrl+a");
      await d.key("BackSpace");
      await t.sleep(250);
      t.eq(await t.page(() => !!document.getElementById("cfg-sounds").closest(".setting-item, .setting-row, label")?.offsetParent), true, "clearing the search brings all back");

      await d.left('document.querySelector("#panel-settings .setting-group[data-group=appearance] .setting-group-head")');
      await t.sleep(250);
      t.eq(await t.page(() => document.querySelector("#panel-settings .setting-group[data-group=appearance]").classList.contains("collapsed")), true, "a group folds");
      await d.left('document.querySelector("#panel-settings .setting-group[data-group=appearance] .setting-group-head")');
      await t.sleep(250);

      await t.page(() => { __reach(document.getElementById("cfg-minimap")); return true; });
      const mm = await t.page(() => app.config.minimap);
      await d.left('__switch("cfg-minimap")');
      await t.sleep(200);
      await t.app.stop();
      await t.app.start();
      await t.sleep(800);
      t.eq(await t.page(() => app.config.minimap), !mm, "a choice survives a restart");
      t.eq(await t.page(() => app.config.ollamaUrl), "http://127.0.0.1:11999", "so does a text setting");
      const d2 = driver(t);
      await t.page(pageHelpers);
      await t.page(setup);
      await t.page(async () => { const r = document.getElementById("right-panel"); if (!r.classList.contains("open") || (r.dataset.view || "settings") !== "settings") ui.togglePanel("settings"); await __t.sleep(300); document.querySelector("#panel-settings .reset-btn").scrollIntoView({ block: "center" }); return true; });
      await d2.left('document.querySelector("#panel-settings .reset-btn")');
      await t.sleep(300);
      t.eq(await t.page(() => document.getElementById("custom-confirm-modal").style.display), "flex", "Reset asks first");
      await d2.left('document.getElementById("custom-confirm-ok")');
      await t.sleep(500);
      t.eq(await t.page(() => app.config.minimap), mm, "Reset puts the setting back");
      t.ok(await t.page(() => app.config.ollamaUrl !== "http://127.0.0.1:11999"), "and the text one");
    },
  },
];
