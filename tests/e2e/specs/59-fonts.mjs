export default [
  {
    name: "every bundled code font in the font list loads in regular and bold, including the new ones",
    async run(t) {
      const r = await t.page(async () => {
        const out = { failed: [], families: [] };
        for (const sel of ["cfg-fontfamily", "cfg-termfont"]) {
          for (const opt of document.querySelectorAll("#" + sel + " option")) {
            if (opt.dataset.os) continue;
            const fam = (/^'([^']+)'/.exec(opt.value) || [])[1];
            if (!fam || out.families.includes(fam)) continue;
            out.families.push(fam);
            for (const weight of ["400", "700"]) {
              const faces = await document.fonts.load(weight + " 14px '" + fam + "'", "abc{}");
              if (!faces.length) out.failed.push(fam + " " + weight);
            }
          }
        }
        return out;
      }, null, 60000);
      t.eq(r.failed, []);
      for (const fam of ["Maple Mono", "Commit Mono", "Atkinson Hyperlegible Mono", "Monaspace Krypton", "Intel One Mono", "Inconsolata"]) t.ok(r.families.includes(fam), fam);
      t.ok(r.families.length >= 27, String(r.families.length));
    },
  },
];
