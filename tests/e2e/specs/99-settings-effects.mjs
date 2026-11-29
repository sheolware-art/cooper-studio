import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, ms = 4000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(120);
  }
  return null;
}

async function setup(t, dir, file) {
  await t.page(pageHelpers);
  await t.page(async ({ dir, file }) => {
    if (app.explorer.isSplit()) app.explorer.joinGroups();
    const b = document.getElementById("bottom-panel");
    if (b.classList.contains("open")) ui.toggleBottomPanel();
    await __t.openFolder(dir);
    await __t.closeAll();
    if (file) await app.openFile(dir + "/" + file);
    const r = document.getElementById("right-panel");
    if (!r.classList.contains("open") || (r.dataset.view || "settings") !== "settings") ui.togglePanel("settings");
    await __t.sleep(300);
    document.querySelectorAll("#panel-settings .setting-group.collapsed .setting-group-head").forEach((h) => h.click());
    await __t.sleep(300);
    return true;
  }, { dir, file });
  await t.sleep(400);
}

const closeSettings = (t) => t.page(() => { const r = document.getElementById("right-panel"); if (r.classList.contains("open")) ui.togglePanel(r.dataset.view || "settings"); return true; });

async function pick(t, d, id, label) {
  await t.page((id) => { document.getElementById(id).closest(".xselect").scrollIntoView({ block: "center" }); return true; }, id);
  await t.sleep(150);
  await d.left('document.getElementById("' + id + '").closest(".xselect").querySelector(".xselect-btn")');
  const open = await until(t, () => !!document.querySelector(".xselect-menu"), 2000);
  if (!open) return "the list did not open";
  const found = await t.page((label) => {
    const n = [...document.querySelectorAll(".xselect-menu .xselect-opt")].find((o) => o.textContent.trim().startsWith(label));
    if (!n) return false;
    n.scrollIntoView({ block: "nearest" });
    n.setAttribute("data-pick", "1");
    return true;
  }, label);
  if (!found) return "no choice " + label;
  await d.left('document.querySelector("[data-pick]")');
  await t.page(() => { document.querySelectorAll("[data-pick]").forEach((n) => n.removeAttribute("data-pick")); return true; });
  await t.sleep(250);
  return "";
}

async function flip(t, d, id) {
  await t.page((id) => { const i = document.getElementById(id); (i.closest("label") || i.parentElement).scrollIntoView({ block: "center" }); return true; }, id);
  await t.sleep(150);
  const before = await t.page((id) => document.getElementById(id).checked, id);
  await d.left('(() => { const i = document.getElementById("' + id + '"); return i.closest("label.switch") || i.parentElement; })()');
  await until(t, (a) => document.getElementById(a.id).checked !== a.before, 2000, { id, before });
  return t.page((id) => document.getElementById(id).checked, id);
}

const area = 'document.querySelector(".editor-group.is-focused .monaco-editor .overflow-guard")';

const PROBES = [
  ["cfg-cursorstyle", "Block", "Line", "String(editor.getOption(monaco.editor.EditorOption.cursorStyle)) + '|' + (document.querySelector('.editor-group.is-focused .cursor')?.getBoundingClientRect().width || 0).toFixed(0)"],
  ["cfg-cursoranim", "Phase", "Blink", "editor.getOption(monaco.editor.EditorOption.cursorBlinking) + '|' + (document.querySelector('.editor-group.is-focused .cursors-layer')?.className || '')"],
  ["cfg-linespacing", "Relaxed", "Normal", "editor.getOption(monaco.editor.EditorOption.lineHeight) + '|' + (document.querySelector('.editor-group.is-focused .view-line')?.getBoundingClientRect().height || 0).toFixed(1)"],
  ["cfg-editorpadding", "Roomy", "Normal", "JSON.stringify(editor.getOption(monaco.editor.EditorOption.padding)) + '|' + (document.querySelector('.editor-group.is-focused .view-line')?.getBoundingClientRect().top || 0).toFixed(0)"],
  ["cfg-whitespace", "Always", "On selection", "editor.getOption(monaco.editor.EditorOption.renderWhitespace)"],
  ["cfg-linehighlight", "Off", "Full line", "editor.getOption(monaco.editor.EditorOption.renderLineHighlight) + '|' + !!document.querySelector('.editor-group.is-focused .current-line')"],
  ["cfg-ruler", "100 columns", "Off", "JSON.stringify(editor.getOption(monaco.editor.EditorOption.rulers)) + '|' + document.querySelectorAll('.editor-group.is-focused .view-ruler').length"],
  ["cfg-foldingcontrols", "Always", "On hover", "editor.getOption(monaco.editor.EditorOption.showFoldingControls)"],
  ["cfg-fontfamily", "Fira Code", "JetBrains Mono", "getComputedStyle(document.querySelector('.editor-group.is-focused .view-line')).fontFamily"],
  ["cfg-theme", "Green", "Violet", "getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"],
  ["cfg-uiscale", "Comfortable", "Normal", "String(innerWidth)"],
];

export default [
  {
    name: "settings dropdowns with a real mouse: each choice really changes the editor or the window, and picking the old one puts it back",
    async run(t) {
      const d = driver(t);
      const body = Array.from({ length: 40 }, (_, i) => "function f" + i + "() {\n  return  " + i + ";\n}").join("\n") + "\n";
      const dir = t.dir("set-effects", { "a.js": body });
      await setup(t, dir, "a.js");
      const saved = await t.page(() => JSON.stringify(app.config));
      const bad = [];
      try {
        for (const [id, to, back, probe] of PROBES) {
          const read = () => t.page(new Function("try { return " + probe + "; } catch (e) { return 'error ' + e.message; }"));
          const startLabel = await t.page((id) => document.getElementById(id).closest(".xselect").querySelector(".xselect-value").textContent.trim(), id);
          const home = startLabel;
          const goTo = startLabel.startsWith(to) ? back : to;
          await d.left(area);
          await t.sleep(150);
          const a = await read();
          let err = await pick(t, d, id, goTo);
          if (err) { bad.push(id + ": " + err); await d.key("Escape"); continue; }
          await d.left(area);
          const b = await until(t, (x) => { try { return new Function("return " + x.probe)() !== x.a ? new Function("return " + x.probe)() : null; } catch (_) { return null; } }, 3000, { probe, a });
          if (!b) bad.push(id + " → " + goTo + ": nothing changed (" + a + ")");
          err = await pick(t, d, id, home);
          if (err) { bad.push(id + " back: " + err); await d.key("Escape"); continue; }
          await d.left(area);
          const c = await until(t, (x) => { try { return new Function("return " + x.probe)() === x.a; } catch (_) { return false; } }, 3000, { probe, a });
          if (!c) bad.push(id + " → " + home + ": did not go back (" + a + " now " + (await read()) + ")");
        }
      } finally {
        await t.page((saved) => { const c = JSON.parse(saved); for (const [k, v] of Object.entries(c)) if (JSON.stringify(app.config[k]) !== JSON.stringify(v)) app.updateConfig(k, v); return true; }, saved);
      }
      t.eq(bad, [], "every dropdown changes what it says");

      const bg = () => t.page(() => getComputedStyle(document.querySelector(".editor-group.is-focused .monaco-editor-background")).backgroundColor);
      const was = await t.page(() => app.config.editorTheme);
      const other = was === "github-light" ? "dracula" : "github-light";
      const bg0 = await bg();
      await t.page((id) => { document.querySelector('.theme-card[data-theme="' + id + '"]').scrollIntoView({ block: "center" }); return true; }, other);
      await d.left('document.querySelector(\'.theme-card[data-theme="' + other + '"]\')');
      t.ok(await until(t, (b) => getComputedStyle(document.querySelector(".editor-group.is-focused .monaco-editor-background")).backgroundColor !== b, 3000, bg0), "a theme card repaints the editor: " + bg0 + " -> " + (await bg()));
      t.eq(await t.page(() => app.config.editorTheme), other, "and is saved");
      await t.page((id) => { document.querySelector('.theme-card[data-theme="' + id + '"]').scrollIntoView({ block: "center" }); return true; }, was);
      await d.left('document.querySelector(\'.theme-card[data-theme="' + was + '"]\')');
      t.ok(await until(t, (b) => getComputedStyle(document.querySelector(".editor-group.is-focused .monaco-editor-background")).backgroundColor === b, 3000, bg0), "the old card brings the old colours back");
      await closeSettings(t);
    },
  },
  {
    name: "settings switches with a real keyboard: Auto close brackets, Suggestions while typing and Rename matching HTML tags change what typing does",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("set-typing", { "a.js": "const hens = 3;\n\n", "page.html": "<div>eggs</div>\n" });
      await setup(t, dir, "a.js");
      await t.page(() => { app.updateConfig("autoClosingBrackets", true); app.updateConfig("quickSuggestions", true); app.updateConfig("linkedEditing", true); return true; });
      const line = (n) => t.page((n) => editor.getModel().getLineContent(n), n);
      const suggest = () => t.page(() => { const w = document.querySelector(".editor-group.is-focused .suggest-widget"); return !!w && w.classList.contains("visible") && getComputedStyle(w).display !== "none"; });

      await d.left(area);
      await t.page(() => { editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
      await d.type("log(");
      t.ok(await until(t, () => editor.getModel().getLineContent(2) === "log()", 2000), "with Auto close brackets on, ( gets its ): " + (await line(2)));
      await d.key("Escape");
      t.eq(await flip(t, d, "cfg-autoclosebrackets"), false, "the switch turns off");
      await d.left(area);
      await t.page(() => { editor.setValue("const hens = 3;\n\n"); editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
      await d.type("log(");
      await t.sleep(400);
      t.eq(await line(2), "log(", "with it off, ( stays alone");
      await d.key("Escape");

      await t.page(() => { editor.setValue("const hens = 3;\n\n"); editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
      await d.type("hen");
      t.ok(await until(t, () => { const w = document.querySelector(".editor-group.is-focused .suggest-widget"); return !!w && w.classList.contains("visible"); }, 3000), "with Suggestions while typing on, the list shows up");
      await d.key("Escape");
      t.eq(await flip(t, d, "cfg-quicksuggest"), false, "the suggestions switch turns off");
      await d.left(area);
      await t.page(() => { editor.setValue("const hens = 3;\n\n"); editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
      await d.type("hen");
      await t.sleep(1200);
      t.eq(await suggest(), false, "with it off, typing shows no list");
      await d.key("ctrl+space");
      t.ok(await until(t, () => { const w = document.querySelector(".editor-group.is-focused .suggest-widget"); return !!w && w.classList.contains("visible"); }, 3000), "Ctrl+Space still asks for it");
      await d.key("Escape");

      await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/page.html");
      await t.sleep(600);
      await d.left(area);
      await t.page(() => { editor.setPosition({ lineNumber: 1, column: 5 }); return true; });
      await t.sleep(1200);
      await d.type("x");
      t.ok(await until(t, () => editor.getModel().getLineContent(1) === "<divx>eggs</divx>", 3000), "with Rename matching HTML tags on, the closing tag follows: " + (await line(1)));
      await t.page(() => { editor.setValue("<ul>\n  <li><ul><li>egg</li></ul></li>\n</ul>\n"); editor.setPosition({ lineNumber: 1, column: 4 }); return true; });
      await t.sleep(1200);
      await d.type("x");
      t.ok(await until(t, () => editor.getModel().getValue() === "<ulx>\n  <li><ul><li>egg</li></ul></li>\n</ulx>\n", 3000), "with nested tags of the same name it finds the right partner: " + JSON.stringify(await t.page(() => editor.getValue())));
      await t.page(() => { editor.setSelection({ startLineNumber: 2, startColumn: 25, endLineNumber: 2, endColumn: 27 }); return true; });
      await t.sleep(1200);
      await d.type("ol");
      t.ok(await until(t, () => editor.getModel().getValue() === "<ulx>\n  <li><ol><li>egg</li></ol></li>\n</ulx>\n", 3000), "and editing a closing tag changes its opening tag: " + JSON.stringify(await t.page(() => editor.getValue())));
      t.eq(await flip(t, d, "cfg-linkedediting"), false, "the tag switch turns off");
      await d.left(area);
      await t.page(() => { editor.setValue("<div>eggs</div>\n"); editor.setPosition({ lineNumber: 1, column: 5 }); return true; });
      await t.sleep(1200);
      await d.type("x");
      await t.sleep(600);
      t.eq(await line(1), "<divx>eggs</div>", "with it off, only the opening tag changes");

      await t.page(() => { app.updateConfig("autoClosingBrackets", true); app.updateConfig("quickSuggestions", true); app.updateConfig("linkedEditing", true); editor.setValue("<div>eggs</div>\n"); return true; });
      await t.page(async () => { await app.saveFile(); return true; });
      await closeSettings(t);
    },
  },
  {
    name: "indentation settings with a real mouse and keyboard: Tab size and Insert spaces decide what Tab types, and Detect indentation follows a file that uses tabs",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("set-indent", { "a.js": "if (true) {\n\n}\n", "tabs.js": "if (true) {\n\tif (true) {\n\t\treturn;\n\t}\n}\n" });
      await setup(t, dir, "a.js");
      const saved = await t.page(() => JSON.stringify({ tabSize: app.config.tabSize, insertSpaces: app.config.insertSpaces, detectIndentation: app.config.detectIndentation }));
      try {
        if (await t.page(() => app.config.detectIndentation)) t.eq(await flip(t, d, "cfg-detectindent"), false, "Detect indentation turns off");
        t.ok(await t.page(() => !document.getElementById("cfg-insertspaces").disabled), "Insert spaces can be changed once Detect is off");
        if (!(await t.page(() => app.config.insertSpaces))) await flip(t, d, "cfg-insertspaces");
        await t.page(() => { document.getElementById("cfg-tabsize").scrollIntoView({ block: "center" }); return true; });
        await d.left('document.getElementById("cfg-tabsize")');
        await d.key("ctrl+a");
        await d.type("2");
        await d.key("Tab");
        t.ok(await until(t, () => Number(app.config.tabSize) === 2, 2000), "Tab size is 2");
        await d.left(area);
        await t.page(() => { editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
        await d.key("Tab");
        t.eq(await t.page(() => editor.getModel().getLineContent(2)), "  ", "Tab types two spaces");
        await d.key("BackSpace");
        await t.page(() => { document.getElementById("cfg-tabsize").scrollIntoView({ block: "center" }); return true; });
        await d.left('document.getElementById("cfg-tabsize")');
        await d.key("ctrl+a");
        await d.type("4");
        await d.key("Tab");
        await until(t, () => Number(app.config.tabSize) === 4, 2000);
        await d.left(area);
        await t.page(() => { editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
        await d.key("Tab");
        t.eq(await t.page(() => editor.getModel().getLineContent(2)), "    ", "with 4 it types four");
        await d.key("BackSpace");
        t.eq(await flip(t, d, "cfg-insertspaces"), false, "Insert spaces turns off");
        await d.left(area);
        await t.page(() => { editor.setPosition({ lineNumber: 2, column: 1 }); return true; });
        await d.key("Tab");
        t.eq(await t.page(() => editor.getModel().getLineContent(2)), "\t", "now Tab types a real tab");
        await d.key("BackSpace");
        t.eq(await flip(t, d, "cfg-detectindent"), true, "Detect indentation turns on");
        t.ok(await t.page(() => document.getElementById("cfg-insertspaces").disabled), "and Insert spaces waits for it");
        await t.page(async (p) => { app.updateConfig("insertSpaces", true); await app.openFile(p); return true; }, dir + "/tabs.js");
        await t.sleep(600);
        t.eq(await t.page(() => editor.getModel().getOptions().insertSpaces), false, "a file indented with tabs keeps tabs");
        await d.left(area);
        await t.page(() => { editor.setPosition({ lineNumber: 3, column: 10 }); return true; });
        await d.key("Return");
        t.ok(await t.page(() => /^\t\t/.test(editor.getModel().getLineContent(4))), "and Enter indents with tabs: " + JSON.stringify(await t.page(() => editor.getModel().getLineContent(4))));
        await d.key("ctrl+z");
      } finally {
        await t.page((s) => { const c = JSON.parse(s); for (const [k, v] of Object.entries(c)) app.updateConfig(k, v); return true; }, saved);
      }
      await closeSettings(t);
    },
  },
  {
    name: "terminal settings with a real mouse: Terminal font and Terminal font size change the open terminal, and Lines kept per tab reaches new terminals",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("set-term", { "a.txt": "a\n" });
      await setup(t, dir, "a.txt");
      const saved = await t.page(() => JSON.stringify({ terminalFont: app.config.terminalFont, terminalFontSize: app.config.terminalFontSize, termScrollback: app.config.termScrollback }));
      try {
        await t.page(() => { const b = document.getElementById("bottom-panel"); if (!b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
        await until(t, () => !!document.querySelector("#term-section .xterm-rows, #term-section .term-input, #term-section textarea"), 8000);
        await t.page(async () => { await app.runCommand("echo eggs-are-in"); return true; });
        await until(t, () => /eggs-are-in/.test(document.getElementById("term-section")?.innerText || ""), 8000);
        const fontOf = () => t.page(() => { const n = [...document.querySelectorAll("#term-section *")].find((x) => x.children.length === 0 && /eggs-are-in/.test(x.textContent) && x.getBoundingClientRect().height > 0); return n ? getComputedStyle(n).fontFamily + "|" + getComputedStyle(n).fontSize : ""; });
        const before = await fontOf();
        t.ok(before, "the output shows: " + before);
        const label = (await t.page(() => document.getElementById("cfg-termfont").closest(".xselect").querySelector(".xselect-value").textContent.trim())).startsWith("Fira Code") ? "Hack" : "Fira Code";
        t.eq(await pick(t, d, "cfg-termfont", label), "", "Terminal font opens and picks " + label);
        t.ok(await until(t, (b) => { const n = [...document.querySelectorAll("#term-section *")].find((x) => x.children.length === 0 && /eggs-are-in/.test(x.textContent) && x.getBoundingClientRect().height > 0); return n && (getComputedStyle(n).fontFamily + "|" + getComputedStyle(n).fontSize) !== b; }, 3000, before), "the terminal text changes font: " + before + " -> " + (await fontOf()));
        const mid = await fontOf();
        await t.page(() => { document.getElementById("cfg-termfontsize").scrollIntoView({ block: "center" }); return true; });
        await d.left('document.getElementById("cfg-termfontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
        await d.left('document.getElementById("cfg-termfontsize").parentElement.querySelectorAll(".stepper-btn")[1]');
        t.ok(await until(t, (b) => { const n = [...document.querySelectorAll("#term-section *")].find((x) => x.children.length === 0 && /eggs-are-in/.test(x.textContent) && x.getBoundingClientRect().height > 0); return n && (getComputedStyle(n).fontFamily + "|" + getComputedStyle(n).fontSize) !== b; }, 3000, mid), "the + stepper makes it bigger: " + mid + " -> " + (await fontOf()));
        t.eq(await pick(t, d, "cfg-termscrollback", "2,000"), "", "Lines kept per tab picks 2,000");
        t.eq(await t.page(() => Number(app.config.termScrollback)), 2000, "the setting is saved");
      } finally {
        await t.page((s) => { const c = JSON.parse(s); for (const [k, v] of Object.entries(c)) app.updateConfig(k, v); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; }, saved);
      }
      await closeSettings(t);
    },
  },
  {
    name: "keyboard shortcuts with a real mouse and keyboard: Show… lists every command, search finds one, a new shortcut is recorded and works, a single letter is refused, a taken one asks first, and Remove, Back to default and Reset all undo it",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("set-keys", { "a.js": "const a = 1;\n" });
      await setup(t, dir, "a.js");
      const row = '[...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")';
      const chips = () => t.page(() => [...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent.trim() ?? null);
      const act = (title) => row + '.querySelector(\'.keys-act[title^="' + title + '"], .keys-act[data-tip^="' + title + '"]\')';
      const bottomOpen = () => t.page(() => document.getElementById("bottom-panel").classList.contains("open"));
      const openKeys = async () => {
        await t.page(() => { document.getElementById("open-shortcuts").scrollIntoView({ block: "center" }); return true; });
        await d.left('document.getElementById("open-shortcuts")');
        await until(t, () => document.activeElement?.classList.contains("keys-search"), 3000);
        await d.type("toggle terminal");
        await t.sleep(300);
      };
      try {
        await t.page(() => { document.getElementById("open-shortcuts").scrollIntoView({ block: "center" }); return true; });
        await d.left('document.getElementById("open-shortcuts")');
        t.ok(await until(t, () => !!document.querySelector(".keys-modal") && document.activeElement?.classList.contains("keys-search"), 3000), "Show… opens Keyboard shortcuts with the cursor in its search");
        t.ok(await t.page(() => document.querySelectorAll(".keys-modal .keys-row").length > 60), "every command is listed: " + (await t.page(() => document.querySelectorAll(".keys-modal .keys-row").length)));
        await d.type("toggle terminal");
        await t.sleep(300);
        t.eq(await chips(), "Ctrl`", "search finds Toggle terminal with its shortcut");
        t.ok(await t.page(() => document.querySelectorAll(".keys-modal .keys-row").length < 6), "and hides the rest");
        await d.left(act("Change shortcut"));
        t.ok(await until(t, (r) => /Press the new shortcut/.test(new Function("return " + r)()?.textContent || ""), 2000, row), "Change asks for the new keys");
        await d.key("h");
        t.ok(await until(t, (r) => /alone would get in the way/.test(new Function("return " + r)()?.textContent || ""), 2000, row), "a single letter is refused");
        await d.key("ctrl+alt+shift+h");
        t.ok(await until(t, () => /Ctrl.*Alt.*Shift.*H/.test([...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent || ""), 2000), "the new shortcut is saved: " + (await chips()));
        await d.left('[...document.querySelectorAll(".keys-modal .modal-btn")].find((b) => b.textContent === "Close")');
        t.ok(await until(t, () => !document.querySelector(".keys-modal"), 2000), "Close closes it");
        await d.left(area);
        const was = await bottomOpen();
        await d.key("ctrl+alt+shift+h");
        t.ok(await until(t, (w) => document.getElementById("bottom-panel").classList.contains("open") !== w, 3000, was), "the new shortcut toggles the terminal");
        await d.key("ctrl+alt+shift+h");
        t.ok(await until(t, (w) => document.getElementById("bottom-panel").classList.contains("open") === w, 3000, was), "and again");

        await openKeys();
        await d.left(act("Change shortcut"));
        await until(t, (r) => /Press the new shortcut/.test(new Function("return " + r)()?.textContent || ""), 2000, row);
        await d.key("ctrl+p");
        t.ok(await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex" && /is used by/.test(document.getElementById("custom-confirm-message").textContent), 3000), "a shortcut another command uses asks first: " + (await t.page(() => document.getElementById("custom-confirm-message").textContent)));
        t.ok(await t.page(() => { const b = document.getElementById("custom-confirm-cancel").getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.id === "custom-confirm-cancel"; }), "the question sits on top of the shortcuts window, so its buttons can be clicked");
        await d.left('document.getElementById("custom-confirm-cancel")');
        t.ok(await until(t, () => /Ctrl.*Alt.*Shift.*H/.test([...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent || ""), 2000), "Cancel keeps the shortcut it had: " + (await chips()));

        await d.left(act("Back to default"));
        t.ok(await until(t, () => [...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent.trim() === "Ctrl`", 2000), "Back to default brings Ctrl+` back: " + (await chips()));
        await d.left(act("Remove shortcut"));
        t.ok(await until(t, () => [...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent.trim() === "—", 2000), "Remove leaves it without a shortcut: " + JSON.stringify(await chips()));
        await d.left('[...document.querySelectorAll(".keys-modal .modal-btn")].find((b) => b.textContent === "Reset all")');
        t.ok(await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", 3000), "Reset all asks first");
        await d.left('document.getElementById("custom-confirm-ok")');
        t.ok(await until(t, () => [...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent.trim() === "Ctrl`", 2000), "and puts every shortcut back: " + (await chips()));

        await d.left(act("Change shortcut"));
        await until(t, (r) => /Press the new shortcut/.test(new Function("return " + r)()?.textContent || ""), 2000, row);
        await d.key("Escape");
        t.ok(await until(t, () => !!document.querySelector(".keys-modal") && [...document.querySelectorAll(".keys-modal .keys-row")].find((r) => r.dataset.id === "view.terminal")?.querySelector(".keys-chips")?.textContent.trim() === "Ctrl`", 2000), "Esc while recording only cancels the recording");
        await d.key("Escape");
        t.ok(await until(t, () => !document.querySelector(".keys-modal"), 2000), "a second Esc closes the window");
      } finally {
        await t.page(() => { document.querySelector(".keys-modal")?.remove(); app.keys?.resetAll?.(); const b = document.getElementById("bottom-panel"); if (b.classList.contains("open")) ui.toggleBottomPanel(); return true; });
      }
      await closeSettings(t);
    },
  },
  {
    name: "Watch downloads folder with a real mouse: a file that lands in the downloads folder is offered for the project, Move puts it in place, Undo and Redo work, and with watching off nothing is offered",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("set-inbox", { "src/cart.js": "export const total = 1;\n", "package.json": "{\"name\":\"hen-shop\"}\n" });
      const dl = t.dir("set-inbox-downloads", {});
      await setup(t, dir, "src/cart.js");
      const hint = () => t.page(() => document.getElementById("inbox-folder-path")?.textContent || "");
      const cart = () => fs.readFileSync(path.join(dir, "src/cart.js"), "utf8");
      try {
        await t.page((dl) => { localStorage.setItem("cooper.inbox.dir", dl); return true; }, dl);
        if (await t.page(() => app.config.watchDownloads)) {
          t.eq(await flip(t, d, "cfg-watchdownloads"), false, "watching turns off");
          t.ok(await until(t, () => /Watching is off/.test(document.getElementById("inbox-folder-path")?.textContent || ""), 3000), "the folder line says so: " + (await hint()));
        }
        t.eq(await flip(t, d, "cfg-watchdownloads"), true, "watching turns on");
        t.ok(await until(t, (dl) => (document.getElementById("inbox-folder-path")?.textContent || "").includes(dl), 6000, dl), "the folder line shows the folder it watches: " + (await hint()));
        t.ok(await t.page(() => document.getElementById("inbox-folder-auto").style.display !== "none"), "Auto shows for a folder you picked");
        await t.sleep(1500);

        fs.writeFileSync(path.join(dl, "cart.js"), "export const total = 2;\nexport const eggs = 12;\n");
        t.ok(await until(t, () => !!document.querySelector(".inbox-modal"), 15000), "a downloaded cart.js opens Downloaded files");
        const offer = await t.page(() => document.querySelector(".inbox-modal")?.innerText || "");
        t.ok(/cart\.js/.test(offer) && /src/.test(offer), "it offers cart.js for src/cart.js: " + offer.replace(/\s+/g, " ").slice(0, 200));
        await d.left('[...document.querySelectorAll(".inbox-modal .modal-btn")].find((b) => /^(Move|Open)$/.test(b.textContent.trim()))');
        t.ok(await until(t, () => !document.querySelector(".inbox-modal"), 4000), "Move closes it");
        const end = Date.now() + 5000;
        while (Date.now() < end && !/eggs = 12/.test(cart())) await t.sleep(150);
        t.ok(/total = 2/.test(cart()) && /eggs = 12/.test(cart()), "the project's cart.js now holds the download: " + JSON.stringify(cart()));
        t.ok(await until(t, () => /cart\.js$/.test(app.explorer.active() || "") && /eggs = 12/.test(editor.getValue()), 4000), "and it opens in the editor");
        t.ok(await until(t, () => !document.getElementById("btn-undo").disabled, 3000), "Undo is ready");
        t.ok(/Undo import/.test(await t.page(() => document.getElementById("btn-undo").dataset.tip || document.getElementById("btn-undo").title || "")), "and says it undoes the import");
        await d.left('document.getElementById("btn-undo")');
        t.ok(await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex" && /Undo the import/.test(document.getElementById("custom-confirm-message").textContent), 3000), "Undo asks first");
        await d.left('document.getElementById("custom-confirm-ok")');
        const back = Date.now() + 5000;
        while (Date.now() < back && cart() !== "export const total = 1;\n") await t.sleep(150);
        t.eq(cart(), "export const total = 1;\n", "Undo puts the old cart.js back");
        t.ok(await until(t, () => !document.getElementById("btn-redo").disabled, 3000), "Redo is ready");
        await d.left('document.getElementById("btn-redo")');
        if (await until(t, () => document.getElementById("custom-confirm-modal").style.display === "flex", 1500)) await d.left('document.getElementById("custom-confirm-ok")');
        const again = Date.now() + 5000;
        while (Date.now() < again && !/eggs = 12/.test(cart())) await t.sleep(150);
        t.ok(/eggs = 12/.test(cart()), "Redo brings the download back");

        t.eq(await flip(t, d, "cfg-watchdownloads"), false, "watching turns off again");
        fs.writeFileSync(path.join(dl, "prices.js"), "export const price = 3;\n");
        await t.sleep(6000);
        t.eq(await t.page(() => !!document.querySelector(".inbox-modal")), false, "with watching off a new download is left alone");
      } finally {
        await t.page(() => { document.querySelector(".inbox-modal")?.remove(); localStorage.removeItem("cooper.inbox.dir"); app.updateConfig("watchDownloads", true); return true; });
      }
      await closeSettings(t);
    },
  },
  {
    name: "file tree settings with a real mouse: changing one while Settings is open shows the file tree beside it, so Show hidden files and Sort the file tree can be seen at once",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("set-tree", { ".env.example": "A=1\n", "b.txt": "b\n", "a.md": "# a\n", "src/c.js": "c\n" });
      await setup(t, dir, "b.txt");
      const saved = await t.page(() => JSON.stringify({ showHiddenFiles: app.config.showHiddenFiles, treeSort: app.config.treeSort }));
      try {
        await t.page(() => { if (app.config.showHiddenFiles) app.updateConfig("showHiddenFiles", false); const l = document.getElementById("left-panel"); if (l.classList.contains("open")) { l.classList.remove("open"); } return true; });
        await t.sleep(300);
        t.ok(await t.page(() => document.getElementById("right-panel").classList.contains("open") && !document.getElementById("left-panel").classList.contains("open")), "Settings is open and the file tree is not");
        t.eq(await flip(t, d, "cfg-showhidden"), true, "Show hidden files turns on");
        t.ok(await until(t, () => document.getElementById("left-panel").classList.contains("open") && document.getElementById("right-panel").classList.contains("open"), 3000), "the file tree opens beside Settings");
        t.ok(await until(t, () => !!document.querySelector('#file-tree .file-item[data-path$="/.env.example"]'), 4000), "and shows the hidden file");
        t.eq(await pick(t, d, "cfg-treesort", "By file type"), "", "Sort the file tree picks By file type");
        t.ok(await until(t, () => { const names = [...document.querySelectorAll("#file-tree .file-item")].map((n) => n.dataset.path.split("/").pop()); return names.indexOf("a.md") > -1 && names.indexOf("b.txt") > -1 && names.indexOf("a.md") < names.indexOf("b.txt"); }, 4000), "the tree follows at once");
      } finally {
        await t.page((s) => { const c = JSON.parse(s); for (const [k, v] of Object.entries(c)) app.updateConfig(k, v); return true; }, saved);
      }
      await closeSettings(t);
    },
  },
  {
    name: "Restore last folder on startup with a real mouse: on, the folder comes back after a restart; off, Cooper starts empty",
    async run(t) {
      let d = driver(t);
      const dir = t.dir("set-restore", { "eggs.txt": "eggs\n" });
      await setup(t, dir, "eggs.txt");
      if (!(await t.page(() => app.config.restoreLastFolder))) await flip(t, d, "cfg-restorefolder");
      t.eq(await t.page(() => app.config.restoreLastFolder), true, "the switch is on");
      await t.sleep(400);
      await t.app.stop();
      await t.app.start();
      t.ok(await until(t, (p) => window.app?.explorer?.root?.() === p, 15000, dir), "after a restart the folder is back");
      await t.page(pageHelpers);
      d = driver(t);
      await setup(t, dir, null);
      t.eq(await flip(t, d, "cfg-restorefolder"), false, "the switch turns off");
      await t.sleep(400);
      await t.app.stop();
      await t.app.start();
      await t.sleep(2500);
      t.eq(await t.page(() => window.app?.explorer?.root?.() || null), null, "with it off Cooper starts with no folder");
      await t.page(() => { app.updateConfig("restoreLastFolder", true); return true; });
      t.ok(fs.existsSync(path.join(dir, "eggs.txt")), "the folder itself is untouched");
    },
  },
];
