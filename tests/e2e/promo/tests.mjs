import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pageHelpers } from "../realmouse.mjs";
import { stage } from "./stage.mjs";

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

const BASKET = `pub struct Item {
    pub price: f64,
    pub qty: u32,
}

pub fn total(items: &[Item]) -> f64 {
    items.iter().map(|i| i.price * i.qty as f64).sum()
}

pub fn with_vat(price: f64) -> f64 {
    (price * 1.2 * 100.0).round() / 100.0
}

pub fn discount(price: f64, percent: f64) -> f64 {
    price - price * percent / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_basket_costs_nothing() {
        assert_eq!(total(&[]), 0.0);
    }

    #[test]
    fn adds_up_the_basket() {
        let items = [Item { price: 2.0, qty: 3 }, Item { price: 1.5, qty: 2 }];
        assert_eq!(total(&items), 9.0);
    }

    #[test]
    fn adds_vat() {
        assert_eq!(with_vat(10.0), 12.0);
    }

    #[test]
    fn takes_a_discount() {
        assert_eq!(discount(20.0, 25.0), 15.0);
    }
}
`;

const EGGS = `pub fn boil_minutes(size: &str) -> u32 {
    match size {
        "small" => 5,
        "medium" => 6,
        _ => 7,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_eggs_boil_fast() {
        assert_eq!(boil_minutes("small"), 5);
    }

    #[test]
    fn large_eggs_take_longer() {
        assert_eq!(boil_minutes("large"), 7);
    }

    #[test]
    #[ignore]
    fn jumbo_eggs_are_not_sold_yet() {
        assert_eq!(boil_minutes("jumbo"), 9);
    }
}
`;

export function testsProject(base) {
  const dir = path.join(base, "hen-shop-rs");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "Cargo.toml"), '[package]\nname = "hen_shop"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n');
  fs.writeFileSync(path.join(dir, "src", "lib.rs"), "pub mod basket;\npub mod eggs;\n");
  fs.writeFileSync(path.join(dir, "src", "basket.rs"), BASKET);
  fs.writeFileSync(path.join(dir, "src", "eggs.rs"), EGGS);
  fs.writeFileSync(path.join(dir, ".gitignore"), "target/\n");
  const env = { ...process.env, CARGO_TERM_COLOR: "never" };
  try { execFileSync("cargo", ["test", "--offline", "--no-run", "-q"], { cwd: dir, env, stdio: "ignore", timeout: 240000 }); } catch (_) {}
  return dir;
}

export default [
  {
    name: "tests promo",
    async run(t) {
      if (!OUT) t.skip("set COOPER_PROMO_OUT");
      const base = path.dirname(t.dir("promo-base", {}));
      const dir = testsProject(base);
      const panel = 'document.getElementById("panel-tests")';
      const byTitle = (title, scope = panel) => "(" + scope + ".querySelector('[title=" + JSON.stringify(title) + "],[data-promo-title=" + JSON.stringify(title) + "]'))";
      const byTitleStart = (title, scope = panel) => "([..." + scope + ".querySelectorAll('[title],[data-promo-title]')].find((n) => (n.getAttribute('title') || n.dataset.promoTitle || '').startsWith(" + JSON.stringify(title) + ")))";
      const testRow = (name) => '[...document.querySelectorAll("#panel-tests .tx-test")].find((r) => (r.querySelector(".tx-name")?.textContent || "").includes(' + JSON.stringify(name) + "))";
      const fileRow = (name) => '[...document.querySelectorAll("#panel-tests .tx-file")].find((r) => (r.querySelector(".tx-name")?.textContent || "").includes(' + JSON.stringify(name) + "))";
      const lens = (text) => '[...document.querySelectorAll(".editor-group.is-focused .codelens-decoration a")].find((a) => a.textContent.includes(' + JSON.stringify(text) + "))";
      const shown = (expr, ms = 4000) => until(t, new Function("try { const n = " + expr + "; return !!n && n.getBoundingClientRect().height > 0; } catch (_) { return false; }"), null, ms);
      const done = (ms = 90000) => until(t, () => !/Running/.test(document.querySelector("#panel-tests .tx-summary")?.textContent || "") && !document.querySelector("#panel-tests .tx-status.is-running"), null, ms);
      const rowAct = async (rowExpr, title) => { await s.point(rowExpr, { dx: -40, ms: 200 }); await t.sleep(150); await s.click(byTitle(title, "(" + rowExpr + ")")); };
      const lineOf = (text) => '[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.includes(' + JSON.stringify(text) + "))";

      await t.page(pageHelpers);
      await t.page(async (dir) => {
        await __t.openFolder(dir);
        await __t.closeAll();
        app.updateConfig("fontSize", 14);
        const right = document.getElementById("right-panel");
        if (right.classList.contains("open")) right.classList.remove("open");
        const b = document.getElementById("bottom-panel");
        if (b.classList.contains("open")) ui.toggleBottomPanel();
        const left = document.getElementById("left-panel");
        if (!left.classList.contains("open")) ui.togglePanel("explorer");
        await app.openFile(dir + "/src/basket.rs");
        await __t.sleep(900);
        return true;
      }, dir);
      const s = await stage(t);
      await t.page(() => { document.getElementById("left-panel").style.setProperty("--left-panel-w", "360px"); window.app.scheduleLayout?.(); return true; });
      await t.sleep(600);
      const park = () => s.glide(2400, 1150, 160);

      const rec = s.record(path.join(OUT, "tests-raw.mp4"), 30);
      await t.sleep(1200);
      await s.glide(1500, 900, 10);

      await s.scene({ title: "Every test in your project.", sub: "Cooper finds Rust, Go, pytest, Jest and Vitest tests on its own." }, async () => {
        await s.click('document.getElementById("btn-tests")');
        await shown(fileRow("basket"), 20000);
        await t.sleep(500);
        for (const name of ["empty_basket", "adds_vat", "takes_a_discount"]) await s.point(testRow(name), { dx: -40, ms: 200 });
        await t.sleep(600);
      });

      await s.scene({ title: "Run them all in one click.", sub: "Passed, failed and skipped, at a glance." }, async () => {
        await s.click(byTitle("Run all tests"));
        await t.sleep(600);
        await done();
        await park();
        await t.sleep(1300);
      });

      await s.scene({ title: "See why a test failed.", sub: "The message sits right under the test." }, async () => {
        await s.point('document.querySelector("#panel-tests .tx-message")', { ms: 260 });
        await t.sleep(700);
        await s.click(testRow("takes_a_discount"), { dx: -40 });
        await t.sleep(1100);
      });

      await s.scene({ title: "Run a test from the editor.", sub: "Every test gets a Run link above it." }, async () => {
        await shown(lens("Run test"), 5000);
        await s.point(lens("Run test"), { ms: 220 });
        await t.sleep(300);
        await s.click(lens("Run test"));
        await t.sleep(400);
        await done();
        await t.sleep(1000);
      });

      await s.scene({ title: "Fix it, and watch it pass.", sub: "Watch mode runs the tests again on every save.", keys: [["Ctrl", "S"]] }, async () => {
        await s.click(byTitleStart("Watch: run the tests again"));
        await t.sleep(500);
        await t.page(() => { const ed = window.editor; const m = ed.getModel(); const n = m.getLinesContent().findIndex((l) => l.includes("percent / 10.0")) + 1; ed.revealLineInCenter(n); return true; });
        await t.sleep(400);
        await s.click('[...document.querySelectorAll(".editor-group.is-focused .view-line")].find((l) => l.textContent.includes("percent") && l.textContent.includes("10.0"))', { dx: 60 });
        await t.page(() => { const ed = window.editor; const m = ed.getModel(); const n = m.getLinesContent().findIndex((l) => l.includes("percent / 10.0")) + 1; const c = m.getLineContent(n).indexOf("10.0") + 1; ed.setSelection(new monaco.Selection(n, c, n, c + 4)); ed.focus(); return true; });
        await t.sleep(300);
        await s.type("100.0", 90);
        await t.sleep(300);
        await s.key("ctrl+s");
        await t.sleep(900);
        await done();
        await park();
        await t.sleep(1400);
      });
      await t.page(() => { const w = document.querySelector("#panel-tests .tx-watch.is-on"); if (w) w.click(); return true; });
      await t.sleep(500);

      await s.scene({ title: "One test or one file.", sub: "Run exactly what you are working on." }, async () => {
        await rowAct(testRow("adds_vat"), "Run this test");
        await t.sleep(400);
        await done();
        await t.sleep(700);
        await rowAct(fileRow("eggs"), "Run the tests in this file");
        await t.sleep(400);
        await done();
        await t.sleep(900);
      });

      await t.page(async (p) => { await app.openFile(p); const m = monaco.editor.getModel(monaco.Uri.file(p)); m.setValue(m.getValue().replace('"medium" => 6,', '"medium" => 6,\n        "large" => 8,')); await app.saveFile(); return true; }, dir + "/src/eggs.rs");
      await t.sleep(700);
      await s.scene({ title: "Run only what failed.", sub: "One click runs the failed tests again." }, async () => {
        await s.click(byTitle("Run all tests"));
        await t.sleep(500);
        await done();
        await t.sleep(900);
        await t.page(async (p) => { const m = monaco.editor.getModel(monaco.Uri.file(p)); m.setValue(m.getValue().replace('\n        "large" => 8,', "")); await app.saveFile(); return true; }, dir + "/src/eggs.rs");
        await t.sleep(500);
        await s.click(byTitle("Run the failed tests again"));
        await t.sleep(400);
        await done();
        await t.sleep(1100);
      });

      await s.scene({ title: "The full output, too.", sub: "Everything the last run printed, one click away." }, async () => {
        await shown('document.querySelector("#panel-tests .tx-output summary")', 4000);
        await s.click('document.querySelector("#panel-tests .tx-output summary")');
        await t.sleep(600);
        await s.point('document.querySelector("#panel-tests .tx-output pre")', { ms: 260 });
        for (let i = 0; i < 4; i++) { s.x("click", 5); await t.sleep(120); }
        await t.sleep(900);
        await s.click('document.querySelector("#panel-tests .tx-output summary")');
        await t.sleep(400);
      });

      await s.scene({ title: "New tests show up by themselves.", sub: "Write one, and it is in the list." }, async () => {
        await t.page(async (p) => { await app.openFile(p); return true; }, dir + "/src/eggs.rs");
        await t.sleep(500);
        await s.click(lineOf("large_eggs_take_longer"), { dx: 120 });
        await s.key("Down");
        await s.key("Down");
        await s.key("End");
        await s.key("Return");
        await s.key("Return");
        await s.type("#[test]", 40);
        await s.key("Return");
        await s.type("fn medium_eggs_take_six_minutes() {", 30);
        await s.key("Return");
        await s.type("assert_eq!(boil_minutes(\"medium\"), 6);", 25);
        await s.key("ctrl+s");
        await t.sleep(600);
        await s.click(byTitle("Find tests again"));
        await shown(testRow("medium_eggs"), 15000);
        await t.sleep(600);
        await rowAct(testRow("medium_eggs"), "Run this test");
        await t.sleep(400);
        await done();
        await t.sleep(1100);
      });

      await t.sleep(300);
      await rec.stop();
      s.saveShots(path.join(OUT, "tests-shots.json"), { title: { head: "Tests", sub: "Find, run and fix your tests without leaving the editor." } });
      console.log("PROMO shots saved");
    },
  },
];
