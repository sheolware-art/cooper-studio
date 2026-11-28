import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(150);
  }
  return null;
}

const where = () => {
  const dock = app.terminalDock;
  const section = document.getElementById("term-section");
  const tabs = document.getElementById("term-tabs");
  const panel = document.getElementById("bottom-panel");
  const cards = [...document.querySelectorAll("#term-section .term-card")].map((c) => c.dataset.command);
  return {
    docked: dock.docked(),
    shown: dock.shown(),
    inViewer: !!section.closest(".viewer"),
    inPanel: section.parentElement === panel,
    parked: !!section.closest("#term-park"),
    tabsInBar: !!tabs.closest(".term-dock-bar"),
    tabsInPanel: !!tabs.closest("#bottom-panel .panel-header"),
    panelOpen: panel.classList.contains("open"),
    editorTab: !!document.querySelector('.tab[data-path="cooper:terminal"]'),
    connected: section.isConnected,
    cards,
  };
};

const lastCard = () => { const c = [...document.querySelectorAll("#term-section .term-card")].filter((x) => x.offsetParent).pop(); return c ? { cls: c.className, command: c.dataset.command, body: c.querySelector(".term-card-body")?.innerText || "" } : null; };
const idle = () => { const c = [...document.querySelectorAll("#term-section .term-card")].pop(); return !!c && !c.classList.contains("is-running"); };

export default [
  {
    name: "the terminal moves into an editor tab and back: its tabs, cards and running command come along, commands run there, it can sit beside the code, output still arrives while the tab is hidden, and closing the tab puts it back in the panel",
    async run(t) {
      const dir = t.dir("term-dock", { "a.js": "const a = 1;\n", "notes.txt": "x\n" });
      const d = driver(t);
      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        await app.openFile(dir + "/notes.txt");
        await app.openFile(dir + "/a.js");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        await __t.sleep(300);
        return true;
      }, dir);
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+grave");
      await t.sleep(800);
      await t.page(async () => { const i = document.getElementById("term-input"); i.value = ""; ui.clearOutput(); await __t.sleep(200); return true; });
      await d.type("echo before-move");
      await d.key("Return");
      await until(t, idle);
      await d.type("for i in $(seq 1 30); do echo tick$i; sleep 0.1; done");
      await d.key("Return");
      await t.sleep(400);

      await d.left('document.getElementById("term-to-editor")');
      await until(t, () => app.terminalDock.shown());
      const moved = await t.page(where);
      t.ok(moved.docked && moved.shown && moved.inViewer && moved.tabsInBar && moved.editorTab && !moved.panelOpen, JSON.stringify(moved));
      t.ok(moved.cards.includes("echo before-move"), "the cards came along: " + JSON.stringify(moved.cards));
      t.ok(await until(t, () => { const c = [...document.querySelectorAll("#term-section .term-card")].pop(); return c && c.classList.contains("is-ok") && /tick30/.test(c.textContent); }), "the running command went on and finished in the tab");
      t.eq(await t.page(() => document.activeElement?.id), "term-input", "the command line has the keyboard");

      await d.type("echo in-editor");
      await d.key("Return");
      await until(t, idle);
      t.ok(/in-editor/.test((await t.page(lastCard))?.body || ""), "a command runs in the editor tab");
      const size = await t.page(() => { const v = document.querySelector("#term-section").getBoundingClientRect(); const card = document.querySelector(".editor-card").getBoundingClientRect(); return { w: Math.round(v.width), h: Math.round(v.height), cw: Math.round(card.width) }; });
      t.ok(size.h > 300 && size.w > size.cw * 0.8, "it fills the editor area: " + JSON.stringify(size));

      await d.type("sleep 1; echo late-line");
      await d.key("Return");
      await t.page(async (dir) => { await app.openFile(dir + "/a.js"); return true; }, dir);
      await t.sleep(300);
      const hidden = await t.page(where);
      t.ok(!hidden.shown && hidden.parked && hidden.connected, "the hidden tab keeps the terminal in the page: " + JSON.stringify(hidden));
      await t.sleep(1800);
      await t.page(() => { app.explorer.activate("cooper:terminal"); return true; });
      await until(t, () => app.terminalDock.shown());
      t.ok(await until(t, () => [...document.querySelectorAll("#term-section .term-card")].some((c) => c.dataset.command === "sleep 1; echo late-line" && c.classList.contains("is-ok") && /late-line/.test(c.textContent))), "output that came while the tab was hidden is there");

      await t.page(() => { app.explorer.moveToOther(); return true; });
      await until(t, () => app.terminalDock.shown() && app.explorer.isSplit());
      const side = await t.page(() => {
        const dock = document.getElementById("term-dock").getBoundingClientRect();
        const ed = [...document.querySelectorAll(".editor-group")].map((g) => g.getBoundingClientRect()).sort((a, b) => a.left - b.left)[0];
        return { split: app.explorer.isSplit(), dockLeft: Math.round(dock.left), dockWidth: Math.round(dock.width), editorLeft: Math.round(ed.left), editorWidth: Math.round(ed.width) };
      });
      t.ok(side.split && side.dockLeft > side.editorLeft + 100 && side.dockWidth > 200, "the terminal sits beside the code: " + JSON.stringify(side));
      await d.left('document.getElementById("term-input")');
      await d.type("echo beside-code");
      await d.key("Return");
      await until(t, idle);
      t.ok(/beside-code/.test((await t.page(lastCard))?.body || ""), "commands run while it sits beside the code");
      await t.page(() => { app.explorer.joinGroups(); return true; });
      await t.sleep(400);
      t.ok((await t.page(where)).connected, "joining the groups keeps the terminal");

      await t.page(() => { app.explorer.activate("cooper:terminal"); return true; });
      await until(t, () => app.terminalDock.shown());
      await d.left('document.querySelector(\'.tab[data-path="cooper:terminal"] .tab-close\')');
      await until(t, () => !app.terminalDock.docked());
      const back = await t.page(where);
      t.ok(!back.docked && back.inPanel && back.tabsInPanel && !back.editorTab, "closing the tab puts the terminal back in the panel: " + JSON.stringify(back));
      t.ok(["echo before-move", "echo in-editor", "sleep 1; echo late-line", "echo beside-code"].every((c) => back.cards.includes(c)), JSON.stringify(back.cards));

      await t.page(() => { app.commands.exec("term.toEditor"); return true; });
      await until(t, () => app.terminalDock.shown());
      await t.page(async () => { ui.bottomView("problems"); await __t.sleep(200); document.getElementById("bottom-panel").dataset.view = "terminal"; document.querySelectorAll("#bottom-panel .panel-view").forEach((b) => b.classList.toggle("is-active", b.dataset.view === "terminal")); await __t.sleep(100); return true; });
      const note = await t.page(() => { const n = document.getElementById("term-docked-note"); return { visible: !!n.offsetParent, text: n.textContent.replace(/\s+/g, " ").trim() }; });
      t.ok(note.visible && /in an editor tab/.test(note.text), "the panel says where the terminal went: " + JSON.stringify(note));
      await d.left('[...document.querySelectorAll("#term-docked-note button")].find((b) => /back here/.test(b.textContent))');
      await until(t, () => !app.terminalDock.docked() && document.getElementById("bottom-panel").classList.contains("open"));
      const home = await t.page(where);
      t.ok(!home.docked && home.inPanel && home.panelOpen && !home.editorTab, "Move it back here puts it back: " + JSON.stringify(home));
      t.ok(await until(t, () => document.getElementById("term-section").offsetHeight > 100), "the terminal shows in the panel again");
    },
  },
];
