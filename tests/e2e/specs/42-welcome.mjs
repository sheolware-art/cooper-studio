export default [
  {
    name: "the welcome screen shows a code hen in the accent color while no file is open, and hides when one opens",
    async run(t) {
      const dir = t.dir("welcome", { "a.js": "let a = 1;\n" });
      const r = await t.page(async (dir) => {
        await __t.until(() => !document.getElementById("splash"), 10000);
        await __t.closeAll();
        await __t.until(() => app.welcome.shown(), 5000);
        app.welcome.replay();
        await __t.until(() => document.querySelector("#welcome .welcome-hen")?.classList.contains("is-typing"), 3000);
        const box = document.getElementById("welcome");
        const pre = box.querySelector(".welcome-hen");
        const out = {
          shown: app.welcome.shown(),
          visible: getComputedStyle(box).display !== "none",
          typing: pre.classList.contains("is-typing"),
          chars: pre.querySelectorAll(".welcome-c").length,
          eye: pre.querySelectorAll(".welcome-eye").length,
          title: box.querySelector(".welcome-title").textContent,
          actions: [...box.querySelectorAll(".welcome-side > .welcome-act .welcome-act-label")].map((n) => n.textContent),
          tip: box.querySelector(".welcome-tip-text").textContent.length > 10,
        };
        await __t.sleep(1900);
        const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb").split(",").map((v) => Number(v.trim()));
        const s3 = getComputedStyle(pre.querySelector(".welcome-c.s3")).color.match(/[\d.]+/g).map(Number);
        out.accentMatch = accent.every((v, i) => Math.abs(v - s3[i]) < 2) && Math.abs(s3[3] - 0.88) < 0.02;
        out.typedIn = getComputedStyle(pre.lastElementChild || pre.querySelector(".welcome-c:last-of-type")).opacity;
        const was = app.config.editorTheme;
        const bgOf = () => getComputedStyle(box).backgroundColor;
        app.applyEditorTheme("sheolware-purple");
        await __t.until(() => bgOf() === "rgb(21, 18, 30)", 3000);
        out.bgPurple = bgOf();
        app.applyEditorTheme("sheolware-balance");
        await __t.until(() => bgOf() === "rgb(43, 46, 61)", 3000);
        out.bgBell = bgOf();
        app.applyEditorTheme("github-light");
        await __t.until(() => bgOf() === "rgb(255, 255, 255)", 3000);
        out.bgPaper = bgOf();
        out.titlePaper = getComputedStyle(box.querySelector(".welcome-title")).color;
        app.applyEditorTheme(was);
        await __t.sleep(300);
        await __t.openFolder(dir);
        out.recent = [...box.querySelectorAll(".welcome-recent .welcome-act-label")].map((n) => n.textContent);
        await app.openFile(dir + "/a.js");
        out.hiddenAfterOpen = await __t.until(() => !app.welcome.shown() && getComputedStyle(box).display === "none", 5000);
        await __t.closeAll();
        out.backAfterClose = await __t.until(() => app.welcome.shown(), 5000);
        [...box.querySelectorAll(".welcome-side > .welcome-act")].find((b) => /New file/.test(b.textContent)).click();
        out.newFileOpened = await __t.until(() => !app.welcome.shown() && document.querySelectorAll("#tabs-container .tab").length === 1, 5000);
        await __t.closeAll();
        await __t.until(() => app.welcome.shown(), 5000);
        box.style.width = "560px";
        await __t.sleep(100);
        out.narrowHen = getComputedStyle(pre).display;
        out.narrowActions = getComputedStyle(box.querySelector(".welcome-side")).display;
        box.style.width = "";
        await __t.sleep(100);
        out.wideHen = getComputedStyle(pre).display;
        const fake = document.createElement("div");
        fake.id = "splash";
        document.querySelector(".app-shell").append(fake);
        app.welcome.replay();
        await __t.sleep(200);
        out.waitsForSplash = pre.querySelectorAll(".welcome-c").length;
        fake.remove();
        await __t.until(() => pre.querySelectorAll(".welcome-c").length > 0, 3000);
        out.typesAfterSplash = pre.classList.contains("is-typing") && pre.querySelectorAll(".welcome-c").length;
        return out;
      }, dir, 40000);
      t.eq(r.shown, true);
      t.eq(r.visible, true);
      t.eq(r.typing, true);
      t.eq(r.eye, 1);
      t.eq(r.chars, 930);
      t.eq(r.title, "Cooper Studio");
      t.eq(r.actions, ["New file", "Open folder", "Clone a repository", "Work with AI"]);
      t.eq(r.tip, true);
      t.eq(r.accentMatch, true);
      t.eq(r.typedIn, "1");
      t.eq(r.bgPurple, "rgb(21, 18, 30)");
      t.eq(r.bgBell, "rgb(43, 46, 61)");
      t.eq(r.bgPaper, "rgb(255, 255, 255)");
      t.eq(r.titlePaper, "rgb(42, 38, 48)");
      t.ok(r.recent.includes("e2e-welcome") || r.recent.some((n) => /welcome/.test(n)), JSON.stringify(r.recent));
      t.ok(r.hiddenAfterOpen, "still shown after a file opened");
      t.ok(r.backAfterClose, "not back after closing all");
      t.ok(r.newFileOpened, "New file did not open a tab");
      t.eq(r.narrowHen, "none");
      t.eq(r.narrowActions, "flex");
      t.eq(r.wideHen, "block");
      t.eq(r.waitsForSplash, 0);
      t.eq(r.typesAfterSplash, 930);
    },
  },
];
