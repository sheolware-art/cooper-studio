import fs from "node:fs";
import { driver, pageHelpers } from "../realmouse.mjs";

async function until(t, fn, arg, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

async function choose(t, d, text) {
  t.ok(await until(t, () => { const m = document.getElementById("command-palette-input"); return !!m && m.offsetParent !== null; }), "the profile list opens");
  await d.type(text);
  await t.sleep(250);
  await d.key("Return");
}

async function name(t, d, value) {
  t.ok(await until(t, () => document.getElementById("custom-prompt-modal")?.style.display === "flex"), "it asks for a name");
  await d.type(value);
  await d.key("Return");
}

export default [
  {
    name: "profiles with a real mouse and keyboard: a new profile copies the settings, changes stay in it, switching brings each profile's settings, shortcuts and style back, an empty profile starts from defaults, and deleting returns to Default",
    async run(t) {
      const d = driver(t);
      await t.page(pageHelpers);
      const file = await t.page(() => app.profiles.path());
      try { fs.rmSync(file); } catch (_) {}
      await t.page(async () => { await app.profiles.reload(); app.updateConfig("fontSize", 13); app.keys.set("view.zen", ["Ctrl+Alt+Z"]); return true; });
      t.eq(await t.page(() => app.profiles.list()), { active: "Default", names: ["Default"] });
      t.eq(await t.page(() => getComputedStyle(document.getElementById("status-profile")).display), "none", "the Default profile is not shown in the status bar");

      await t.page(async () => { const r = document.getElementById("right-panel"); if (!r.classList.contains("open") || r.dataset.view !== "settings") ui.togglePanel("settings"); await __t.sleep(300); const g = document.getElementById("profile-pick").closest(".setting-group"); if (g.classList.contains("collapsed")) g.querySelector(".setting-group-head").click(); await __t.sleep(300); document.getElementById("profile-pick").scrollIntoView({ block: "center" }); return true; });
      await d.left('document.getElementById("profile-pick")');
      await choose(t, d, "New profile from");
      await name(t, d, "Rust work");
      t.ok(await until(t, async () => (await app.profiles.list()).active === "Rust work"), "the new profile is on");
      t.eq(await t.page(() => app.config.fontSize), 13, "it starts as a copy");
      t.ok(await until(t, () => document.getElementById("status-profile").textContent === "Rust work" && getComputedStyle(document.getElementById("status-profile")).display !== "none"), "the status bar shows it");
      t.eq(await t.page(() => document.getElementById("profile-pick").textContent), "Rust work");

      await t.page(() => { app.updateConfig("fontSize", 18); app.keys.set("view.zen", ["Ctrl+Alt+J"]); app.aiControl.setStyle(":root { --accent: #33aa66; }"); return true; });

      await d.left('document.getElementById("status-profile")');
      await choose(t, d, "Default");
      t.ok(await until(t, async () => (await app.profiles.list()).active === "Default"), "switching back to Default from the status bar");
      t.eq(await t.page(() => app.config.fontSize), 13, "Default has its own font size");
      t.eq(await t.page(() => app.keys.combos("view.zen")), ["Ctrl+Alt+Z"], "and its own shortcut");
      t.eq(await t.page(() => app.aiControl.current().css), "", "and no custom style");

      await t.page(() => { app.profiles.ui.menu(); return true; });
      await choose(t, d, "Rust work");
      t.ok(await until(t, async () => (await app.profiles.list()).active === "Rust work"), "Rust work again");
      t.eq(await t.page(() => app.config.fontSize), 18, "its changes were kept");
      t.eq(await t.page(() => app.keys.combos("view.zen")), ["Ctrl+Alt+J"]);
      t.ok((await t.page(() => app.aiControl.current().css)).includes("#33aa66"), "with its style");

      await t.page(() => { app.profiles.ui.menu(); return true; });
      await choose(t, d, "New empty");
      await name(t, d, "Clean");
      t.ok(await until(t, async () => (await app.profiles.list()).active === "Clean"), "an empty profile");
      t.eq(await t.page(() => app.config.fontSize), await t.page(() => app.configDefaults.fontSize), "starts from Cooper's defaults");
      t.eq(await t.page(() => app.aiControl.current().css), "");

      await t.page(() => { app.profiles.ui.menu(); return true; });
      await choose(t, d, "Delete Clean");
      t.ok(await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex"), "deleting asks first");
      await d.left('document.getElementById("custom-confirm-ok")');
      t.ok(await until(t, async () => { const l = await app.profiles.list(); return l.active === "Default" && !l.names.includes("Clean"); }), "deleting goes back to Default");
      t.eq(await t.page(() => app.config.fontSize), 13);

      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      t.eq(Object.keys(saved.profiles), ["Default", "Rust work"], "profiles are kept in profiles.json");
      t.eq(saved.profiles["Rust work"].config.fontSize, 18);
      t.eq(await t.page(async () => { try { await app.profiles.remove("Default"); return "removed"; } catch (e) { return e.message; } }), "The Default profile cannot be deleted");

      await t.page(async () => { await app.profiles.remove("Rust work"); app.updateConfig("fontSize", app.configDefaults.fontSize); ui.togglePanel("settings"); return true; });
    },
  },
];
