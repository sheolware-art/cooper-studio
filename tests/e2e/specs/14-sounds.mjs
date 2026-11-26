export default [
  {
    name: "sounds play for clicks, switches and notices, and the setting silences them",
    async run(t) {
      const r = await t.page(async () => {
        const S = app.sound;
        const box = document.getElementById("cfg-sounds");
        const vol = document.getElementById("cfg-soundvolume");
        const defaults = { on: app.config.sounds, checked: box.checked, volume: vol.value, quiet: S.isQuiet() };
        const n0 = S.played();
        document.getElementById("btn-split").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        await __t.sleep(80);
        const click = S.played() - n0;
        await __t.sleep(300);
        const n1 = S.played();
        ui.toast("sound check", "err", 500);
        await __t.sleep(300);
        const notice = S.played() - n1;
        const state = S.state();
        box.checked = false;
        box.dispatchEvent(new Event("change", { bubbles: true }));
        await __t.sleep(100);
        const n2 = S.played();
        document.getElementById("btn-split").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        ui.toast("sound check", "ok", 500);
        S.play("pause");
        await __t.sleep(300);
        const muted = S.played() - n2;
        box.checked = true;
        box.dispatchEvent(new Event("change", { bubbles: true }));
        await __t.sleep(100);
        return { defaults, click, notice, state, muted, back: app.config.sounds, names: S.names() };
      });
      t.eq(r.defaults, { on: true, checked: true, volume: "normal", quiet: true });
      t.eq(r.click, 1);
      t.eq(r.notice, 1);
      t.ok(r.state === "running" || r.state === "suspended", r.state);
      t.eq(r.muted, 0);
      t.eq(r.back, true);
      for (const n of ["open", "click", "ok", "err", "pause"]) t.ok(r.names.includes(n), n);
    },
  },
];
