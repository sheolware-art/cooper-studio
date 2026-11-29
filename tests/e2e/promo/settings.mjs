import fs from "node:fs";
import path from "node:path";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";
import { makeProject } from "./project.mjs";

const OUT = process.env.COOPER_PROMO_OUT;

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(100);
  }
  return null;
}

export default [
  {
    name: "settings promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const base = path.dirname(t.dir("promo-base", {}));
      const dir = makeProject(base, { rich: true });
      const dl = path.join(base, "downloads");
      fs.rmSync(dl, { recursive: true, force: true });
      fs.mkdirSync(dl, { recursive: true });
      fs.writeFileSync(path.join(dir, "data.json"), "{\"eggs\":120,\"hens\":[\"Ada\",\"Bea\",\"Cleo\"],\"open\":true}\n");
      fs.writeFileSync(path.join(dir, ".env.example"), "SHOP_NAME=Hen Shop\n");
      fs.writeFileSync(path.join(dir, ".editorconfig"), "root = true\n");
      fs.writeFileSync(path.join(dir, "public/menu.html"), "<ul class=\"menu\">\n  <li>Eggs</li>\n  <li>Honey</li>\n</ul>\n");
      const P = (rel) => dir + "/" + rel;
      const el = (id) => 'document.getElementById("' + id + '")';
      const sw = (id) => '(() => { const i = document.getElementById("' + id + '"); return i.closest("label.switch") || i.parentElement; })()';
      const xbtn = (id) => 'document.getElementById("' + id + '").closest(".xselect").querySelector(".xselect-btn")';
      const opt = (label) => '[...document.querySelectorAll(".xselect-menu .xselect-opt")].find((o) => o.textContent.trim().startsWith(' + JSON.stringify(label) + "))";
      const card = (id) => 'document.querySelector(\'.theme-card[data-theme="' + id + '"]\')';
      const open = async (rel, line) => { await t.page(async ({ p, line }) => { await app.openFile(p); if (line) { editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineNearTop(line); } return true; }, { p: P(rel), line }); await t.sleep(500); };
      const reveal = async (expr, ms = 520) => {
        await t.page(new Function("const n = " + expr + "; const box = n.closest('.settings-container') || document.querySelector('#panel-settings .settings-container'); const r = n.getBoundingClientRect(); const b = box.getBoundingClientRect(); box.scrollTo({ top: box.scrollTop + (r.top - b.top) - b.height * 0.38, behavior: 'smooth' }); return true;"));
        await t.sleep(ms);
      };

      await t.page(pageHelpers);
      await t.page(async ({ dir, dl }) => {
        localStorage.setItem("cooper.inbox.dir", dl);
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        app.updateConfig("formatOnSave", false);
        app.updateConfig("showHiddenFiles", false);
        app.updateConfig("watchDownloads", true);
        app.explorer.expand?.(dir + "/src");
        await window.app.refreshExplorer();
        await app.openFile(dir + "/src/prices.js");
        await app.openFile(dir + "/src/cart.js");
        await __t.sleep(800);
        return true;
      }, { dir, dl });
      await t.page(() => {
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        const r = document.getElementById("right-panel");
        if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings");
        if (!document.getElementById("left-panel").classList.contains("open")) ui.togglePanel("explorer");
        return true;
      });
      const s = await stage(t);
      await t.sleep(800);

      const rec = s.record(path.join(OUT, "settings-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1500, 600, 10);

      await s.scene({ title: "Settings that apply as you go.", sub: "No Apply button, no restart: search, and fold what you do not need." }, async () => {
        await s.click(el("btn-settings"));
        await until(t, () => document.getElementById("right-panel").classList.contains("open"), null, 3000);
        await t.page(() => { document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click()); document.querySelector("#panel-settings .settings-container").scrollTop = 0; return true; });
        await t.sleep(600);
        await s.click(el("settings-search"));
        await s.type("minimap", 90);
        await t.sleep(1100);
        await s.key("ctrl+a");
        await s.key("BackSpace");
        await t.sleep(500);
        await s.click('document.querySelector("#panel-settings .setting-group[data-group=appearance] .setting-group-head")');
        await t.sleep(600);
        await s.click('document.querySelector("#panel-settings .setting-group[data-group=appearance] .setting-group-head")');
        await t.sleep(500);
      });

      await s.scene({ title: "Your colours.", sub: "8 interface colours and 12 editor themes, one click each." }, async () => {
        await s.click(xbtn("cfg-theme"));
        await t.sleep(400);
        await s.click(opt("Green"));
        await t.sleep(700);
        await s.click(xbtn("cfg-theme"));
        await t.sleep(300);
        await s.click(opt("Gold"));
        await t.sleep(700);
        await reveal(card("dracula"));
        for (const id of ["dracula", "tokyo-night", "github-light", "catppuccin-mocha", "nord"]) { await s.click(card(id)); await t.sleep(750); }
        await s.click(card("sheolware-purple"));
        await t.sleep(400);
        await s.click(xbtn("cfg-theme"));
        await t.sleep(300);
        await s.click(opt("Violet"));
        await t.sleep(500);
      });

      await s.scene({ title: "28 code fonts, built in.", sub: "Each one shown in its own letters." }, async () => {
        await reveal(xbtn("cfg-fontfamily"));
        await s.click(xbtn("cfg-fontfamily"));
        await until(t, () => !!document.querySelector(".xselect-menu"), null, 2000);
        await t.sleep(500);
        await t.page(() => { const m = document.querySelector(".xselect-menu"); m.scrollTo({ top: m.scrollHeight, behavior: "smooth" }); return true; });
        await t.sleep(1100);
        await t.page(() => { const m = document.querySelector(".xselect-menu"); m.scrollTo({ top: 0, behavior: "smooth" }); return true; });
        await t.sleep(900);
        await s.click(opt("Fira Code"));
        await t.sleep(900);
        await s.click(xbtn("cfg-fontfamily"));
        await t.sleep(400);
        await s.click(opt("Victor Mono"));
        await t.sleep(900);
        await s.click(xbtn("cfg-fontfamily"));
        await t.sleep(300);
        await s.click(opt("JetBrains Mono"));
        await t.sleep(500);
      });

      await s.scene({ title: "Size, spacing and the cursor.", sub: "Interface scale, font size, line spacing, cursor style and animation." }, async () => {
        await reveal(el("cfg-fontsize"));
        await s.click('document.getElementById("cfg-fontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
        await t.sleep(250);
        await s.click('document.getElementById("cfg-fontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
        await t.sleep(500);
        await s.click(xbtn("cfg-linespacing"));
        await t.sleep(300);
        await s.click(opt("Relaxed"));
        await t.sleep(700);
        await s.click(xbtn("cfg-cursorstyle"));
        await t.sleep(300);
        await s.click(opt("Block"));
        await t.sleep(500);
        await t.page(() => { editor.focus(); editor.setPosition({ lineNumber: 2, column: 10 }); return true; });
        await t.sleep(800);
        await s.click(xbtn("cfg-cursorstyle"));
        await t.sleep(300);
        await s.click(opt("Line"));
        await t.sleep(300);
        await s.click(xbtn("cfg-linespacing"));
        await t.sleep(300);
        await s.click(opt("Normal"));
        await t.sleep(300);
        await s.click('document.getElementById("cfg-fontsize").parentElement.querySelectorAll(".stepper-btn")[0]');
        await s.click('document.getElementById("cfg-fontsize").parentElement.querySelectorAll(".stepper-btn")[0]');
        await t.sleep(400);
      });

      await s.scene({ title: "Show only what you want.", sub: "Minimap, line numbers, word wrap, a ruler and whitespace." }, async () => {
        await reveal(sw("cfg-minimap"));
        await s.click(sw("cfg-minimap"));
        await t.sleep(600);
        await s.click(sw("cfg-linenumbers"));
        await t.sleep(600);
        await s.click(sw("cfg-linenumbers"));
        await t.sleep(400);
        await s.click(sw("cfg-minimap"));
        await t.sleep(500);
        await reveal(xbtn("cfg-ruler"));
        await s.click(xbtn("cfg-ruler"));
        await t.sleep(300);
        await s.click(opt("80 columns"));
        await t.sleep(600);
        await s.click(xbtn("cfg-whitespace"));
        await t.sleep(300);
        await s.click(opt("Always"));
        await t.sleep(900);
        await s.click(xbtn("cfg-whitespace"));
        await t.sleep(300);
        await s.click(opt("On selection"));
        await t.sleep(300);
        await s.click(xbtn("cfg-ruler"));
        await t.sleep(300);
        await s.click(opt("Off"));
        await t.sleep(400);
      });

      await open("public/menu.html", 1);
      await s.scene({ title: "Matching HTML tags rename together.", sub: "Built in, no add-on needed." }, async () => {
        await reveal(sw("cfg-linkedediting"));
        await s.point(sw("cfg-linkedediting"), { ms: 260 });
        await t.sleep(400);
        await t.page(() => { editor.focus(); editor.setSelection({ startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 4 }); return true; });
        await t.sleep(1100);
        await s.type("ol", 160);
        await t.sleep(1300);
        await s.key("ctrl+z");
        await t.sleep(300);
      });
      await t.page(async () => { await app.saveFile(); return true; });

      await open("data.json", 1);
      await s.scene({ title: "Format on save.", sub: "Plus organize imports, fix problems, format on paste and on type.", keys: [["Ctrl", "S"]] }, async () => {
        await reveal(sw("cfg-formatonsave"));
        await s.click(sw("cfg-formatonsave"));
        await t.sleep(500);
        await t.page(() => { editor.focus(); return true; });
        await s.key("ctrl+s");
        await t.sleep(1500);
      });

      await s.scene({ title: "Your file tree, your way.", sub: "Hidden files, heavy folders, five ways to sort, and nested files." }, async () => {
        await reveal(sw("cfg-showhidden"));
        await s.click(sw("cfg-showhidden"));
        await until(t, () => document.getElementById("left-panel").classList.contains("open"), null, 3000);
        await t.sleep(1300);
        await s.click(xbtn("cfg-treesort"));
        await t.sleep(400);
        await s.click(opt("By file type"));
        await t.sleep(1400);
        await s.click(xbtn("cfg-treesort"));
        await t.sleep(300);
        await s.click(opt("Folders first"));
        await t.sleep(500);
        await s.click(sw("cfg-showhidden"));
        await t.sleep(500);
      });

      await s.scene({ title: "Downloads go straight into your project.", sub: "Download a file, from an AI chat for example, and Move puts it in place." }, async () => {
        await reveal(sw("cfg-watchdownloads"));
        await s.point(sw("cfg-watchdownloads"), { ms: 260 });
        await t.sleep(500);
        fs.writeFileSync(path.join(dl, "cart.js"), fs.readFileSync(P("src/cart.js"), "utf8").replace("export function total(items) {", "export function total(items) {\n  if (!items.length) return 0;"));
        await until(t, () => !!document.querySelector(".inbox-modal"), null, 15000);
        await t.sleep(1400);
        await s.click('[...document.querySelectorAll(".inbox-modal .modal-btn")].find((b) => /^(Move|Open)$/.test(b.textContent.trim()))');
        await until(t, () => /cart\.js$/.test(app.explorer.active() || ""), null, 5000);
        await t.sleep(1300);
        await s.click(el("btn-undo"));
        await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", null, 3000);
        await t.sleep(900);
        await s.click(el("custom-confirm-ok"));
        await t.sleep(1000);
      });

      await t.page(() => { document.getElementById("left-panel").classList.remove("open"); window.app.scheduleLayout?.(); return true; });
      await t.sleep(400);
      await s.scene({ title: "Every shortcut, yours to change.", sub: "Search, press the new keys, and a taken one asks first." }, async () => {
        await reveal(el("open-shortcuts"));
        await s.click(el("open-shortcuts"));
        await until(t, () => document.activeElement?.classList.contains("keys-search"), null, 3000);
        await t.sleep(700);
        await s.type("toggle terminal", 70);
        await t.sleep(600);
        await s.click('[...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal").querySelector(\'.keys-act[title^="Change"], .keys-act[data-tip^="Change"]\')');
        await t.sleep(700);
        await s.key("ctrl+alt+t");
        await t.sleep(1000);
        await s.click('[...document.querySelectorAll(".keys-modal .modal-btn")].find((b) => b.textContent === "Close")');
        await t.sleep(400);
        await t.page(() => { editor.focus(); return true; });
        await s.key("ctrl+alt+t");
        await t.sleep(1200);
        await s.key("ctrl+alt+t");
        await t.sleep(400);
      });
      await t.page(() => { app.keys?.resetAll?.(); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });

      await s.scene({ title: "Profiles and sync.", sub: "Profiles keep their own setup; sync with a private GitHub gist or a file." }, async () => {
        await reveal(el("profile-pick"));
        await s.click(el("profile-pick"));
        await t.sleep(1300);
        await s.key("Escape");
        await t.sleep(300);
        await s.point(el("sync-upload"), { ms: 300 });
        await t.sleep(500);
        await s.point(el("sync-download"), { ms: 300 });
        await t.sleep(600);
      });

      await s.scene({ title: "The terminal, too.", sub: "Shell, font, size and how much each tab keeps." }, async () => {
        await t.page(() => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
        await t.sleep(700);
        await t.page(async () => { await app.runCommand("echo 'Good morning, hens!'"); return true; });
        await until(t, () => /Good morning, hens!/.test(document.getElementById("term-section")?.innerText || ""), null, 8000);
        await reveal(xbtn("cfg-termfont"));
        await s.click(xbtn("cfg-termfont"));
        await t.sleep(400);
        await s.click(opt("Fira Code"));
        await t.sleep(700);
        await s.click('document.getElementById("cfg-termfontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
        await s.click('document.getElementById("cfg-termfontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
        await t.sleep(900);
        await s.click('document.getElementById("cfg-termfontsize").parentElement.querySelectorAll(".stepper-btn")[0]');
        await s.click('document.getElementById("cfg-termfontsize").parentElement.querySelectorAll(".stepper-btn")[0]');
        await t.sleep(300);
      });
      await t.page(() => { const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });

      await t.page(() => { window.__realCheck = app.update.check; app.update.check = async () => {}; return true; });
      await s.scene({ title: "Updates, bug reports and the log.", sub: "Reports hide your keys and home folder, and nothing is sent without you." }, async () => {
        await reveal(el("report-bug"));
        await s.click(el("report-bug"));
        await until(t, () => !!document.querySelector("#report-modal .report-text"), null, 3000);
        await t.sleep(1600);
        await s.key("Escape");
        await t.sleep(400);
        await s.click(el("show-log"));
        await until(t, () => !!document.querySelector("#report-modal .report-log"), null, 3000);
        await t.sleep(1300);
        await s.click('[...document.querySelectorAll("#report-modal .modal-btn")].find((b) => b.textContent === "Close")');
        await t.sleep(400);
      });
      await t.page(() => { app.update.check = window.__realCheck; return true; });

      await s.scene({ title: "Start over any time.", sub: "Reset asks first." }, async () => {
        await reveal('document.querySelector("#panel-settings .reset-btn")');
        await s.click('document.querySelector("#panel-settings .reset-btn")');
        await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", null, 3000);
        await t.sleep(1100);
        await s.click(el("custom-confirm-cancel"));
        await t.sleep(500);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "settings-shots.json"), { title: { head: "Settings", sub: "Make Cooper yours." } });
      await t.page(() => { localStorage.removeItem("cooper.inbox.dir"); return true; });
      console.log("PROMO shots saved");
    },
  },
];
