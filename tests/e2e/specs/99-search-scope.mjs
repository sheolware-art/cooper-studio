export default [
  {
    name: "Search in folder from the tree menu narrows the project search, and opening another project clears that narrowing",
    async run(t) {
      const a = t.dir("scope-a", { "sub/one.txt": "needle here\n", "two.txt": "needle there\n" });
      const b = t.dir("scope-b", { "x.txt": "needle in b\n", "y/z.txt": "needle deep\n" });
      const r = await t.page(async ({ a, b }) => {
        const count = () => document.querySelectorAll("#gs-results .gs-item").length;
        const search = async (q) => {
          const input = document.getElementById("gs-input");
          input.value = q;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          await __t.until(() => count() > 0, 8000).catch(() => {});
          await __t.sleep(400);
          return count();
        };
        await __t.openFolder(a);
        window.ui.searchInFolder(a + "/sub");
        await __t.sleep(300);
        const scoped = await search("needle");
        const chipA = getComputedStyle(document.getElementById("gs-scope")).display !== "none";
        await __t.openFolder(b);
        await __t.sleep(500);
        if (document.getElementById("gs-bar")?.style.display === "none" || !document.getElementById("gs-input")?.offsetParent) window.ui.toggleGlobalSearch();
        const chipB = getComputedStyle(document.getElementById("gs-scope")).display !== "none";
        document.getElementById("gs-input").value = "";
        const other = await search("needle");
        return { scoped, chipA, chipB, other };
      }, { a, b }, 40000);
      t.eq(r.scoped, 1, "Search in folder finds only inside that folder");
      t.ok(r.chipA, "the folder chip shows");
      t.eq(r.chipB, false, "opening another project clears the folder narrowing");
      t.eq(r.other, 2, "and the search covers the new project");
    },
  },
];
