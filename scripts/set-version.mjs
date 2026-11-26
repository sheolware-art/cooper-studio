import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = {
  "package.json": (s, v) => s.replace(/("version":\s*")[^"]*(")/, `$1${v}$2`),
  "src-tauri/tauri.conf.json": (s, v) => s.replace(/("version":\s*")[^"]*(")/, `$1${v}$2`),
  "src-tauri/Cargo.toml": (s, v) => s.replace(/(\[package\][^[]*?\nversion\s*=\s*")[^"]*(")/, `$1${v}$2`),
};
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const current = (f) => {
  const s = read(f);
  const m = f.endsWith(".toml") ? s.match(/\[package\][^[]*?\nversion\s*=\s*"([^"]*)"/) : s.match(/"version":\s*"([^"]*)"/);
  return m && m[1];
};

const args = process.argv.slice(2);
const check = args[0] === "--check";
const version = check ? args[1] : args[0];

if (!version) {
  for (const f of Object.keys(files)) console.log(f.padEnd(28), current(f));
  process.exit(0);
}
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) {
  console.error(`"${version}" is not a version like 1.2.3`);
  process.exit(1);
}
if (check) {
  const wrong = Object.keys(files).filter((f) => current(f) !== version);
  if (wrong.length) {
    console.error(`The tag says ${version} but ${wrong.map((f) => `${f} has ${current(f)}`).join(", ")}. Run: node scripts/set-version.mjs ${version}`);
    process.exit(1);
  }
  console.log(`All files are at ${version}`);
  process.exit(0);
}
for (const [f, set] of Object.entries(files)) fs.writeFileSync(path.join(root, f), set(read(f), version));
const lock = path.join(root, "src-tauri/Cargo.lock");
if (fs.existsSync(lock)) fs.writeFileSync(lock, fs.readFileSync(lock, "utf8").replace(/(\[\[package\]\]\nname = "cooper-studio"\nversion = ")[^"]*(")/, `$1${version}$2`));
const pkgLock = path.join(root, "package-lock.json");
if (fs.existsSync(pkgLock)) {
  const j = JSON.parse(fs.readFileSync(pkgLock, "utf8"));
  j.version = version;
  if (j.packages?.[""]) j.packages[""].version = version;
  fs.writeFileSync(pkgLock, JSON.stringify(j, null, 2) + "\n");
}
console.log(`Cooper is now version ${version}`);
