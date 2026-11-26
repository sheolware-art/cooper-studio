import fs from "node:fs";
import path from "node:path";

async function shot(t, name, rect) {
  const dir = process.env.COOPER_SHOT;
  if (!dir) return;
  try {
    const r = await t.app.insp.call("Page.snapshotRect", { ...rect, coordinateSystem: "Viewport" });
    const data = String(r.dataURL || "").replace(/^data:image\/png;base64,/, "");
    if (data) fs.writeFileSync(path.join(dir, name + ".png"), Buffer.from(data, "base64"));
  } catch (e) {
    fs.writeFileSync(path.join(dir, name + ".txt"), String(e?.message || e));
  }
}

export default [
  {
    name: "every editor theme shows as a card in Settings without a scrolling list, a click switches the theme, and extension themes appear and disappear",
    async run(t) {
      const before = await t.page(async () => {
        const right = document.getElementById("right-panel");
        if (!right.classList.contains("open") || right.dataset.view !== "settings") ui.togglePanel("settings");
        const group = document.querySelector('#panel-settings .setting-group[data-group="appearance"]');
        if (group.classList.contains("collapsed")) group.querySelector(".setting-group-head").click();
        await __t.sleep(400);
        const grid = document.getElementById("editor-theme-grid");
        document.querySelector("#panel-settings .settings-container")?.scrollTo?.(0, 0); document.getElementById("panel-settings").scrollTop = 0;
        const r = grid.getBoundingClientRect();
        const options = [...document.querySelectorAll("#cfg-editortheme option")].map((o) => o.value);
        return {
          rect: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
          options,
          cards: app.themePicker.cards().map((c) => c.id),
          selectShown: getComputedStyle(document.getElementById("cfg-editortheme")).display !== "none",
          gridScrolls: grid.scrollHeight > grid.clientHeight + 1,
          columns: getComputedStyle(grid.querySelector(".theme-cards")).gridTemplateColumns.split(" ").length,
          overflowY: getComputedStyle(grid).overflowY,
          titles: [...grid.querySelectorAll(".theme-group-title")].map((x) => x.textContent),
          sized: [...grid.querySelectorAll(".theme-card")].every((b) => b.getBoundingClientRect().height > 30 && b.getBoundingClientRect().width > 80),
          on: app.themePicker.cards().filter((c) => c.on).map((c) => c.id),
          current: app.config.editorTheme,
        };
      });
      await shot(t, "theme-grid", before.rect);
      const r = await t.page(async () => {
        const out = {};
        const start = app.config.editorTheme;
        const target = app.themePicker.cards().find((c) => c.id !== start).id;
        document.querySelector('.theme-card[data-theme="' + target + '"]').click();
        out.changed = app.config.editorTheme === target;
        out.onAfter = app.themePicker.cards().filter((c) => c.on).map((c) => c.id);
        out.target = target;
        app.updateConfig("editorTheme", start);
        out.followsOutside = JSON.stringify(app.themePicker.cards().filter((c) => c.on).map((c) => c.id)) === JSON.stringify([start]);
        await __t.sleep(50);
        out.backOn = app.themePicker.cards().filter((c) => c.on).map((c) => c.id);
        app.addEditorTheme("ext-test-hay", "Hay Bale", { base: "vs", inherit: true, rules: [{ token: "", foreground: "333333" }, { token: "keyword", foreground: "aa5500" }], colors: { "editor.background": "#fff8dc" } }, "test-ext");
        await __t.until(() => app.themePicker.cards().some((c) => c.id === "ext-test-hay"), 3000);
        out.extCard = app.themePicker.cards().find((c) => c.id === "ext-test-hay")?.name;
        out.extLast = [...document.querySelectorAll("#editor-theme-grid .theme-card")].pop()?.dataset.theme === "ext-test-hay";
        out.extBg = getComputedStyle(document.querySelector('.theme-card[data-theme="ext-test-hay"] .theme-card-preview')).backgroundColor;
        app.removeEditorThemes("test-ext");
        await __t.until(() => !app.themePicker.cards().some((c) => c.id === "ext-test-hay"), 3000);
        out.extGone = !app.themePicker.cards().some((c) => c.id === "ext-test-hay");
        out.searchHides = (app.settingsSearch("minimap"), getComputedStyle(document.getElementById("editor-theme-grid")).display === "none");
        out.searchShows = (app.settingsSearch("editor theme"), getComputedStyle(document.getElementById("editor-theme-grid")).display !== "none");
        app.settingsSearch("");
        ui.togglePanel("settings");
        return out;
      });
      t.ok(before.options.length >= 12, String(before.options.length));
      t.eq(before.cards, before.options);
      t.eq(before.selectShown, false);
      t.eq(before.gridScrolls, false);
      t.ok(before.overflowY !== "auto" && before.overflowY !== "scroll", before.overflowY);
      t.eq(before.titles, [], "one list, no headings");
      t.eq(before.sized, true);
      t.ok(before.columns >= 2, String(before.columns));
      t.eq(before.on, [before.current]);
      t.eq(r.changed, true);
      t.eq(r.onAfter, [r.target]);
      t.eq(r.followsOutside, true, "a theme changed outside the cards, like from the palette, is marked at once");
      t.eq(r.backOn.length, 1);
      t.eq(r.extCard, "Hay Bale");
      t.eq(r.extLast, true, "extension themes join the end of the list");
      t.eq(r.extBg, "rgb(255, 248, 220)");
      t.eq(r.extGone, true);
      t.eq(r.searchHides, true);
      t.eq(r.searchShows, true);
    },
  },
];
