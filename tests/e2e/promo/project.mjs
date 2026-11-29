import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FILES = {
  "package.json": JSON.stringify({
    name: "hen-shop",
    version: "1.2.0",
    type: "module",
    scripts: { dev: "node server.js", test: "node --test", build: "node tools/build.js", check: "node tools/check.js", colors: "node tools/colors.js" },
  }, null, 2) + "\n",
  "README.md": "# Hen Shop\n\nFresh eggs, delivered every morning.\n\n- `npm run dev` starts the shop\n- `npm test` runs the tests\n",
  "server.js": [
    'import http from "node:http";',
    'import { total } from "./src/cart.js";',
    "",
    "const port = Number(process.env.PORT) || 3000;",
    "",
    "const server = http.createServer((req, res) => {",
    '  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });',
    '  res.end("<h1>Hen Shop</h1><p>Basket: " + total([{ price: 4.5, qty: 2 }]) + " EUR</p>");',
    "});",
    "",
    'server.listen(port, () => console.log("Hen Shop is ready on http://localhost:" + port));',
    "",
  ].join("\n"),
  "src/cart.js": [
    "export function total(items) {",
    "  return items.reduce((sum, item) => sum + item.price * item.qty, 0);",
    "}",
    "",
    "export function addItem(cart, item) {",
    "  const found = cart.find((i) => i.id === item.id);",
    "  if (found) found.qty += item.qty;",
    "  else cart.push({ ...item });",
    "  return cart;",
    "}",
    "",
    "export function removeItem(cart, id) {",
    "  return cart.filter((i) => i.id !== id);",
    "}",
    "",
  ].join("\n"),
  "src/prices.js": [
    "export const VAT = 0.2;",
    "",
    "export function withVat(price) {",
    "  return Math.round(price * (1 + VAT) * 100) / 100;",
    "}",
    "",
    "export function discount(price, percent) {",
    "  return price - price * (percent / 100);",
    "}",
    "",
  ].join("\n"),
  "test/cart.test.js": [
    'import { describe, it } from "node:test";',
    'import assert from "node:assert/strict";',
    'import { total, addItem, removeItem } from "../src/cart.js";',
    'import { withVat, discount } from "../src/prices.js";',
    "",
    'describe("cart", () => {',
    '  it("adds up the basket", () => assert.equal(total([{ price: 2, qty: 3 }, { price: 1.5, qty: 2 }]), 9));',
    '  it("merges the same item", () => assert.equal(addItem([{ id: 1, qty: 1 }], { id: 1, qty: 2 })[0].qty, 3));',
    '  it("removes an item", () => assert.equal(removeItem([{ id: 1 }, { id: 2 }], 1).length, 1));',
    "});",
    "",
    'describe("prices", () => {',
    '  it("adds VAT", () => assert.equal(withVat(10), 12));',
    '  it("takes a discount", () => assert.equal(discount(20, 25), 15));',
    "});",
    "",
  ].join("\n"),
  "tools/build.js": [
    "const wait = (ms) => new Promise((r) => setTimeout(r, ms));",
    'const parts = ["cart", "prices", "checkout", "coupons", "basket", "orders", "stock", "eggs", "delivery", "users"];',
    "for (let i = 1; i <= 80; i++) {",
    '  const name = "src/" + parts[i % parts.length] + "/module-" + String(i).padStart(2, "0") + ".js";',
    '  console.log("  \\x1b[32m✓\\x1b[0m compiled " + name + "  \\x1b[2m" + (3 + ((i * 37) % 19)).toFixed(1) + " ms\\x1b[0m");',
    "  await wait(14);",
    "}",
    'console.log("\\n  \\x1b[1;32mBuild finished\\x1b[0m in 1.3 s · 80 modules · dist/ 214 kB");',
    "",
  ].join("\n"),
  "tools/check.js": [
    'console.log("Checking 4 files…");',
    'console.log("src/prices.js:8:10: error: discount can make a price negative");',
    'console.log("src/cart.js:7:13: warning: qty is not checked");',
    'console.log("\\n1 error, 1 warning");',
    "process.exit(1);",
    "",
  ].join("\n"),
  "tools/colors.js": [
    "const hsl = (h) => {",
    "  const f = (n) => { const k = (n + h * 12) % 12; return Math.round(255 * (0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };",
    "  return [f(0), f(8), f(4)];",
    "};",
    'let bar = "  ";',
    "for (let i = 0; i < 72; i++) {",
    "  const [r, g, b] = hsl(i / 72);",
    '  bar += "\\x1b[48;2;" + r + ";" + g + ";" + b + "m ";',
    "}",
    'console.log(bar + "\\x1b[0m");',
    'console.log(bar + "\\x1b[0m");',
    'console.log("\\n  \\x1b[1mHen Shop\\x1b[0m  🐔 🥚 🧺   ünïcødé · 你好 · こんにちは · مرحبا   ✓ ✗ ★ ♥ →");',
    'console.log("  \\x1b[38;2;255;180;80mamber\\x1b[0m  \\x1b[38;2;120;200;255msky\\x1b[0m  \\x1b[38;2;170;255;140mmint\\x1b[0m  \\x1b[38;2;255;120;180mrose\\x1b[0m  \\x1b[1mbold\\x1b[0m  \\x1b[3mitalic\\x1b[0m  \\x1b[4munderline\\x1b[0m");',
    "",
  ].join("\n"),
};

export function makeProject(base) {
  const dir = path.join(base, "hen-shop");
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(FILES)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: "2026-11-20T10:00:00", GIT_COMMITTER_DATE: "2026-11-20T10:00:00" };
  const git = (...a) => execFileSync("git", a, { cwd: dir, env, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Hen Shop");
  git("config", "user.email", "team@hen-shop.example");
  git("add", "package.json", "README.md", "server.js");
  git("commit", "-q", "-m", "Start the Hen Shop");
  git("add", "src", "test");
  git("commit", "-q", "-m", "Add the cart and prices");
  git("add", "tools");
  git("commit", "-q", "-m", "Add build and check tools");
  git("branch", "feature/checkout");
  git("branch", "feature/coupons");
  return dir;
}
