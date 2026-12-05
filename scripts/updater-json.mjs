import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [tag, repo] = process.argv.slice(2);
if (!tag || !repo) {
  console.error("usage: node scripts/updater-json.mjs <tag> <owner/repo>");
  process.exit(2);
}

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const assets = JSON.parse(gh("release", "view", tag, "--repo", repo, "--json", "assets")).assets.map((a) => a.name);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cooper-sigs-"));
gh("release", "download", tag, "--repo", repo, "--pattern", "*.sig", "--dir", dir, "--clobber");

const url = (name) => "https://github.com/" + repo + "/releases/download/" + encodeURIComponent(tag) + "/" + encodeURIComponent(name);
const entry = (name) => {
  if (!name) return null;
  const sig = path.join(dir, name + ".sig");
  if (!fs.existsSync(sig)) return null;
  return { signature: fs.readFileSync(sig, "utf8").trim(), url: url(name) };
};
const find = (re) => assets.find((n) => re.test(n) && !n.endsWith(".sig"));

const platforms = {};
const put = (keys, name) => {
  const e = entry(name);
  if (!e) return;
  for (const k of keys) platforms[k] = e;
};

put(["linux-x86_64", "linux-x86_64-appimage"], find(/_amd64\.AppImage$/));
put(["linux-aarch64", "linux-aarch64-appimage"], find(/_aarch64\.AppImage$/));
put(["windows-x86_64", "windows-x86_64-nsis"], find(/_x64-setup\.exe$/));
put(["windows-x86_64-msi"], find(/_x64_[^_]*\.msi$/));
put(["darwin-aarch64", "darwin-x86_64", "darwin-aarch64-app", "darwin-x86_64-app"], find(/\.app\.tar\.gz$/));

if (!Object.keys(platforms).length) {
  console.error("No signed update files were found in " + tag);
  process.exit(1);
}

const out = {
  version: tag.replace(/^v/, ""),
  notes: "See https://github.com/" + repo + "/releases/tag/" + tag,
  pub_date: new Date().toISOString(),
  platforms,
};
const file = path.join(dir, "latest.json");
fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
gh("release", "upload", tag, file, "--repo", repo, "--clobber");
console.log("latest.json: " + Object.keys(platforms).join(", "));
