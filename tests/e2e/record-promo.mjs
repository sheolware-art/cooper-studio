import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.env.COOPER_PROMO_RUNNING) {
  console.error("record-promo.mjs is already running; it does not start itself again");
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.argv.slice(2).find((a) => !a.startsWith("--")) || "terminal";
const exportOnly = process.argv.includes("--export-only");

if (!process.env.COOPER_PROMO_SCOPED && spawnSync("systemd-run", ["--version"], { stdio: "ignore" }).status === 0) {
  const scoped = spawnSync("systemd-run", ["--user", "--scope", "--quiet", "-p", "MemoryMax=6G", "-p", "MemorySwapMax=1G", process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: { ...process.env, COOPER_PROMO_SCOPED: "1" }, stdio: "inherit" });
  process.exit(scoped.status ?? 1);
}
const out = path.resolve(process.env.COOPER_PROMO_OUT || path.join(os.homedir(), "Videos", "cooper-promo"));
fs.mkdirSync(out, { recursive: true });

const env = {
  ...process.env,
  COOPER_PROMO_OUT: out,
  COOPER_PROMO_RUNNING: "1",
  COOPER_E2E_SCREEN: process.env.COOPER_PROMO_SCREEN || "3072x1728x24",
  COOPER_E2E_SCALE: process.env.COOPER_PROMO_SCALE || "2",
  XCURSOR_THEME: "breeze_cursors",
  XCURSOR_SIZE: "48",
  LANG: "C.UTF-8",
  LC_ALL: "C.UTF-8",
  LANGUAGE: "en",
  npm_config_update_notifier: "false",
  NO_UPDATE_NOTIFIER: "1",
  GIT_PAGER: "cat",
  ...(fs.existsSync(path.join(os.homedir(), ".rustup")) ? { RUSTUP_HOME: path.join(os.homedir(), ".rustup"), CARGO_HOME: path.join(os.homedir(), ".cargo") } : {}),
  PAGER: "cat",
};

if (!exportOnly) {
  const run = spawnSync(process.execPath, [path.join(here, "run.mjs"), "--headless", "--specs=promo", "--timeout=600", name + " promo"], { env, stdio: "inherit" });
  if (run.status !== 0) process.exit(run.status || 1);
}

const raw = path.join(out, name + "-raw.mp4");
if (!fs.existsSync(raw)) {
  console.error("No recording was made. Is there a scene called \"" + name + " promo\" in tests/e2e/promo?");
  process.exit(1);
}
const shotsFile = path.join(out, name + "-shots.json");
if (fs.existsSync(shotsFile) && fs.statSync(shotsFile).mtimeMs >= fs.statSync(raw).mtimeMs - 60000) {
  const { edit } = await import(pathToFileURL(path.join(here, "promo", "edit.mjs")).href);
  const video = await edit({ raw, shotsFile, final: path.join(out, "cooper-" + name + "-4k.mp4") });
  console.log("Video: " + video);
  process.exit(0);
}
const duration = Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", raw], { encoding: "utf8" }).stdout) || 0;
const final = path.join(out, "cooper-" + name + "-4k.mp4");
const { blankRuns, freezeFilter } = await import(pathToFileURL(path.join(here, "promo", "deglitch.mjs")).href);
const blanks = await blankRuns(raw);
if (blanks.runs.length) console.log("Frames with missing bars, replaced by the frame before: " + blanks.runs.map((r) => r.first + (r.last > r.first ? "-" + r.last : "")).join(", "));
const freeze = freezeFilter(blanks.runs);
const done = spawnSync("ffmpeg", [
  "-loglevel", "error", "-y",
  "-vaapi_device", "/dev/dri/renderD128",
  "-i", raw,
  "-vf", "fps=30," + (freeze ? freeze + "," : "") + "fps=30,fade=in:st=0:d=0.35,fade=out:st=" + Math.max(0, duration - 0.6).toFixed(2) + ":d=0.6,format=nv12,hwupload",
  "-c:v", "h264_vaapi", "-profile:v", "high", "-qp", "16", "-g", "60", "-movflags", "+faststart", "-an",
  final,
], { stdio: "inherit" });
if (done.status !== 0) process.exit(done.status || 1);
console.log("Video: " + final);
