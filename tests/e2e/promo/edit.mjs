import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { blankRuns, motion } from "./deglitch.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");

const W = 3840;
const H = 2160;
const K = 0.8;
const AW = 3072;
const AH = 1728;
const AX = (W - AW) / 2;
const AY = 150;
const RADIUS = 22;
const FPS = 30;
const MAX_ZOOM = 1.8;
const ZOOM_IN = 0.75;
const ZOOM_OUT = 0.6;
const INK = "#f3f3f5";
const DIM = "#9a9aa6";
const SANS = "Inter Variable";
const STILL = 6;
const KEEP_MID = 10;
const KEEP_END = 27;
const PACE = Number(process.env.COOPER_PROMO_PACE) || 1.5;
const MIN_SHOT = 2.6;
const BASE = 2046;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fontEnv(work) {
  const dir = path.join(work, "fc");
  const fonts = path.join(dir, "fonts");
  fs.mkdirSync(fonts, { recursive: true });
  const ttf = path.join(fonts, "InterVariable.ttf");
  if (!fs.existsSync(ttf)) {
    const copy = path.join(fonts, "InterVariable.woff2");
    fs.copyFileSync(path.join(repo, "src", "vendor", "fonts", "InterVariable.woff2"), copy);
    spawnSync("woff2_decompress", [copy], { stdio: "ignore" });
    fs.rmSync(copy, { force: true });
  }
  const conf = path.join(dir, "fonts.conf");
  fs.writeFileSync(conf, [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
    "<fontconfig>",
    '  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>',
    "  <dir>" + esc(fonts) + "</dir>",
    "  <cachedir>" + esc(path.join(dir, "cache")) + "</cachedir>",
    "</fontconfig>",
    "",
  ].join("\n"));
  return { ...process.env, FONTCONFIG_FILE: conf };
}

function render(svg, file, env) {
  fs.writeFileSync(file + ".svg", svg);
  const r = spawnSync("rsvg-convert", ["-w", String(W), "-h", String(H), "-o", file, file + ".svg"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error("rsvg-convert failed: " + r.stderr);
  return file;
}

const svgOpen = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '">';
const backgroundDefs = '<linearGradient id="bg"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#000"/></linearGradient>';

function backdropSvg() {
  return [
    svgOpen,
    "<defs>",
    backgroundDefs,
    '<mask id="hole" maskUnits="userSpaceOnUse" x="0" y="0" width="' + W + '" height="' + H + '"><rect width="' + W + '" height="' + H + '" fill="#fff"/><rect x="' + AX + '" y="' + AY + '" width="' + AW + '" height="' + AH + '" rx="' + RADIUS + '" fill="#000"/></mask>',
    "</defs>",
    '<g mask="url(#hole)">',
    '<rect width="' + W + '" height="' + H + '" fill="url(#bg)"/>',
    '<rect x="' + (AX - 1.5) + '" y="' + (AY - 1.5) + '" width="' + (AW + 3) + '" height="' + (AH + 3) + '" rx="' + (RADIUS + 1.5) + '" fill="none" stroke="#fff" stroke-opacity="0.16" stroke-width="3"/>',
    "</g>",
    "</svg>",
  ].join("");
}

const capWidth = (label) => Math.max(88, 48 + [...label].reduce((n, ch) => n + (/[A-Z0-9]/.test(ch) ? 27 : /[a-z]/.test(ch) ? 22 : 30), 0));

function keycaps(groups) {
  if (!groups?.length) return "";
  const hCap = 84;
  const top = BASE - 66;
  const items = [];
  let x = 0;
  groups.forEach((g, gi) => {
    if (gi) x += 44;
    g.forEach((label, i) => {
      if (i) x += 12;
      const w = capWidth(label);
      items.push({ label, x, w });
      x += w;
    });
  });
  const left = AX + AW - x;
  return items.map(({ label, x: ix, w }) => {
    const X = left + ix;
    return [
      '<rect x="' + X + '" y="' + (top + 7) + '" width="' + w + '" height="' + hCap + '" rx="17" fill="#030304"/>',
      '<rect x="' + X + '" y="' + top + '" width="' + w + '" height="' + hCap + '" rx="17" fill="url(#cap)" stroke="#3a3a44" stroke-width="2.5"/>',
      '<text x="' + (X + w / 2) + '" y="' + (top + 56) + '" text-anchor="middle" font-family="' + SANS + '" font-weight="600" font-size="38" fill="#ececf0">' + esc(label) + "</text>",
    ].join("");
  }).join("");
}

function textSvg(shot) {
  const line = '<tspan font-weight="700" font-size="76" letter-spacing="-1.8" fill="' + INK + '">' + esc(shot.title || "") + "</tspan>" +
    (shot.sub ? '<tspan dx="30" font-weight="400" font-size="46" letter-spacing="-0.3" fill="' + DIM + '">' + esc(shot.sub) + "</tspan>" : "");
  return [
    svgOpen,
    '<defs><linearGradient id="cap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a31"/><stop offset="1" stop-color="#1b1b20"/></linearGradient>',
    '<linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.72"/></linearGradient>',
    '<filter id="glow" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="14"/></filter></defs>',
    '<rect x="0" y="' + (H - 330) + '" width="' + W + '" height="330" fill="url(#scrim)"/>',
    '<text x="' + AX + '" y="' + BASE + '" font-family="' + SANS + '" fill="#000" opacity="0.85" filter="url(#glow)">' + line + "</text>",
    '<text x="' + AX + '" y="' + BASE + '" font-family="' + SANS + '">' + line + "</text>",
    keycaps(shot.keys),
    "</svg>",
  ].join("");
}

function titleSvg(meta) {
  const icon = fs.readFileSync(path.join(repo, "src-tauri", "icons", "icon.png")).toString("base64");
  return [
    svgOpen,
    "<defs>", backgroundDefs, "</defs>",
    '<rect width="' + W + '" height="' + H + '" fill="url(#bg)"/>',
    '<image x="' + (W / 2 - 110) + '" y="560" width="220" height="220" xlink:href="data:image/png;base64,' + icon + '"/>',
    '<text x="' + W / 2 + '" y="900" text-anchor="middle" font-family="' + SANS + '" font-weight="500" font-size="60" letter-spacing="-0.5" fill="' + DIM + '">' + esc(meta.kicker || "Cooper Studio") + "</text>",
    '<text x="' + W / 2 + '" y="1180" text-anchor="middle" font-family="' + SANS + '" font-weight="800" font-size="280" letter-spacing="-10" fill="' + INK + '">' + esc(meta.head || "") + "</text>",
    meta.sub ? '<text x="' + W / 2 + '" y="1330" text-anchor="middle" font-family="' + SANS + '" font-weight="400" font-size="68" letter-spacing="-0.6" fill="' + DIM + '">' + esc(meta.sub) + "</text>" : "",
    "</svg>",
  ].join("");
}

export function outroSvg(card) {
  const icon = card.logo ? fs.readFileSync(path.join(repo, "src-tauri", "icons", "icon.png")).toString("base64") : "";
  const lines = card.lines || [];
  const total = lines.reduce((h, l) => h + (l.gap ?? l.size * 1.25), 0) + (card.logo ? 300 : 0);
  let y = H / 2 - total / 2 + (card.logo ? 300 : 0);
  const out = [svgOpen, "<defs>", backgroundDefs, "</defs>", '<rect width="' + W + '" height="' + H + '" fill="#000"/>'];
  if (card.logo) out.push('<image x="' + (W / 2 - 120) + '" y="' + (y - 300) + '" width="240" height="240" xlink:href="data:image/png;base64,' + icon + '"/>');
  for (const l of lines) {
    y += l.gap ?? l.size * 1.25;
    out.push('<text x="' + W / 2 + '" y="' + Math.round(y - (l.gap ?? l.size * 1.25) * 0.22) + '" text-anchor="middle" font-family="' + SANS + '" font-weight="' + (l.weight || 800) + '" font-size="' + l.size + '" letter-spacing="' + (l.spacing ?? -Math.round(l.size / 28)) + '" fill="' + (l.color || INK) + '">' + esc(l.text) + "</text>");
  }
  out.push("</svg>");
  return out.join("");
}

export function zoomFor(focus) {
  if (!focus) return null;
  const pad = 90;
  const fx = AX + focus.x * K;
  const fy = AY + focus.y * K;
  const fw = focus.w * K;
  const fh = focus.h * K;
  const w = Math.max(fw + pad * 2, ((fh + pad * 2) * 16) / 9, W / MAX_ZOOM);
  if (w > W * 0.82) return null;
  const h = (w * 9) / 16;
  const x = Math.min(Math.max(0, fx + fw / 2 - w / 2), W - w);
  const y = Math.min(Math.max(0, fy + fh / 2 - h / 2), H - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

function camera(z, secs) {
  if (!z || secs < MIN_SHOT) return null;
  const t0 = Math.min(0.45, secs * 0.15);
  const t1 = secs - ZOOM_OUT;
  const m = "st(0,clip((t-" + t0.toFixed(3) + ")/" + ZOOM_IN + ",0,1));st(1,clip((t-" + t1.toFixed(3) + ")/" + ZOOM_OUT + ",0,1));st(2,ld(0)*ld(0)*(3-2*ld(0))*(1-ld(1)*ld(1)*(3-2*ld(1))))";
  const cw = "(" + W + "+(" + z.w + "-" + W + ")*ld(2))";
  const ch = "(" + H + "+(" + z.h + "-" + H + ")*ld(2))";
  return {
    w: m + ";" + cw,
    h: m + ";" + ch,
    x: m + ";clip(" + W / 2 + "+(" + (z.x + z.w / 2) + "-" + W / 2 + ")*ld(2)-" + cw + "/2,0," + W + "-" + cw + ")",
    y: m + ";clip(" + H / 2 + "+(" + (z.y + z.h / 2) + "-" + H / 2 + ")*ld(2)-" + ch + "/2,0," + H + "-" + ch + ")",
  };
}

function quietDrops(moves, a, b) {
  const drops = [];
  let i = a;
  while (i < b) {
    if ((moves[i] ?? 999) >= STILL) { i++; continue; }
    let j = i;
    while (j < b && (moves[j] ?? 999) < STILL) j++;
    const keep = j >= b ? KEEP_END : KEEP_MID;
    if (j - i > keep) drops.push([i + keep - a, j - 1 - a]);
    i = j;
  }
  return drops;
}

function mergeRanges(list) {
  const sorted = list.filter(([x, y]) => y >= x).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [x, y] of sorted) {
    const last = out[out.length - 1];
    if (last && x <= last[1] + 1) last[1] = Math.max(last[1], y);
    else out.push([x, y]);
  }
  return out;
}

function ffmpeg(args) {
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) throw new Error("ffmpeg failed");
}

const ENC = ["-c:v", "h264_vaapi", "-profile:v", "high", "-qp", "12", "-g", "60", "-an"];

export async function edit({ raw, shotsFile, final }) {
  const plan = JSON.parse(fs.readFileSync(shotsFile, "utf8"));
  const work = path.join(path.dirname(final), path.basename(final, ".mp4") + "-parts");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const env = fontEnv(work);
  const fresh = (f) => fs.existsSync(f) && fs.statSync(f).mtimeMs > fs.statSync(raw).mtimeMs;
  const rawDur = Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", raw], { encoding: "utf8" }).stdout) || 0;
  const lag = plan.stopAt && rawDur ? Math.max(0, plan.stopAt - rawDur) : 0;
  console.log("Recording started " + lag.toFixed(2) + " s after the scene clock");
  const framesFile = raw.replace(/-raw\.mp4$/, "-frames.json");
  let frameInfo = fresh(framesFile) ? JSON.parse(fs.readFileSync(framesFile, "utf8")) : null;
  if (!frameInfo) {
    const b = await blankRuns(raw);
    frameInfo = { moves: await motion(raw), blanks: b.runs };
    fs.writeFileSync(framesFile, JSON.stringify(frameInfo));
  }
  frameInfo.blanks = frameInfo.blanks.filter((r) => r.last - r.first < 20);
  const moves = frameInfo.moves;
  if (frameInfo.blanks.length) console.log("Frames with missing bars, dropped: " + frameInfo.blanks.map((r) => r.first + (r.last > r.first ? "-" + r.last : "")).join(", "));

  const backdrop = render(backdropSvg(), path.join(work, "backdrop.png"), env);
  const parts = [];

  if (plan.title) {
    const title = render(titleSvg(plan.title), path.join(work, "title.png"), env);
    const out = path.join(work, "p000.mp4");
    const secs = plan.title.secs || 2.2;
    ffmpeg(["-vaapi_device", "/dev/dri/renderD128", "-loop", "1", "-framerate", String(FPS), "-i", title, "-vf", "format=yuv420p,fade=in:st=0:d=0.5,format=nv12,hwupload", "-frames:v", String(Math.round(secs * FPS)), ...ENC, out]);
    parts.push(out);
  }

  const shots = plan.shots.filter((s) => !s.failed && s.end - s.start > 0.15);
  shots.forEach((s, i) => {
    let speed = (s.speed || 1) * PACE;
    const dur = s.end - s.start;
    const a = Math.round(Math.max(0, s.start - lag) * FPS);
    const b = a + Math.round(dur * FPS);
    const drops = mergeRanges([...(s.hold ? [] : quietDrops(moves, a, b)), ...frameInfo.blanks.filter((r) => r.last >= a && r.first < b).map((r) => [Math.max(0, r.first - a), Math.min(b - 1, r.last) - a])]);
    const kept = (b - a) - drops.reduce((n, [x, y]) => n + (y - x + 1), 0);
    if (kept / FPS / speed < MIN_SHOT) speed = Math.max(1, kept / FPS / MIN_SHOT);
    const frames = Math.max(1, Math.round(kept / speed));
    const secs = frames / FPS;
    const select = drops.length ? "select='not(" + drops.map(([x, y]) => "between(n," + x + "," + y + ")").join("+") + ")'," : "";
    const cam = process.env.COOPER_PROMO_ZOOM ? camera(zoomFor(s.focus), secs) : null;
    const text = render(textSvg(s), path.join(work, "t" + String(i + 1).padStart(3, "0") + ".png"), env);
    const last = i === shots.length - 1;
    const tail = last ? ",fade=out:st=" + Math.max(0, secs - 0.7).toFixed(2) + ":d=0.7" : "";
    const zoom = cam
      ? "libplacebo=w=" + W + ":h=" + H + ":crop_w='" + cam.w + "':crop_h='" + cam.h + "':crop_x='" + cam.x + "':crop_y='" + cam.y + "':format=yuv420p"
      : "format=yuv420p";
    const graph = [
      "[0:v]fps=" + FPS + ",trim=end_frame=" + (b - a) + "," + select + "setpts=N/(" + FPS + "*TB)/" + speed + ",fps=" + FPS + ",scale=" + AW + ":" + AH + ":flags=lanczos+accurate_rnd+full_chroma_int,format=yuv444p,pad=" + W + ":" + H + ":" + AX + ":" + AY + ":black[v]",
      "[1:v]format=rgba[b]",
      "[2:v]format=rgba,fade=in:st=0:d=0.3:alpha=1[t]",
      "[v][b]overlay=0:0:format=yuv444,format=yuv420p," + zoom + "[z]",
      "[z][t]overlay=x=0:y='if(lt(t,0.32),18*pow(1-t/0.32,2),0)':format=yuv420" + tail + ",format=nv12,hwupload[o]",
    ].join(";");
    const out = path.join(work, "p" + String(i + 1).padStart(3, "0") + ".mp4");
    ffmpeg([
      "-vaapi_device", "/dev/dri/renderD128",
      "-ss", (a / FPS).toFixed(3), "-t", (dur + 0.5).toFixed(3), "-i", raw,
      "-loop", "1", "-framerate", String(FPS), "-i", backdrop,
      "-loop", "1", "-framerate", String(FPS), "-i", text,
      "-filter_complex", graph, "-map", "[o]", "-frames:v", String(frames), ...ENC, out,
    ]);
    parts.push(out);
    process.stdout.write("\rEdited " + (i + 1) + " of " + shots.length + " shots");
  });
  process.stdout.write("\n");

  (plan.outro || []).forEach((card, i) => {
    const png = render(outroSvg(card), path.join(work, "o" + String(i + 1).padStart(2, "0") + ".png"), env);
    const out = path.join(work, "q" + String(i + 1).padStart(2, "0") + ".mp4");
    const secs = card.secs || 3;
    const fin = card.fadeIn ?? 0.6;
    const fout = card.fadeOut ?? 0.8;
    ffmpeg(["-vaapi_device", "/dev/dri/renderD128", "-loop", "1", "-framerate", String(FPS), "-i", png, "-vf", "format=yuv420p,fade=in:st=0:d=" + fin + ",fade=out:st=" + Math.max(0, secs - fout).toFixed(2) + ":d=" + fout + ",format=nv12,hwupload", "-frames:v", String(Math.round(secs * FPS)), ...ENC, out]);
    parts.push(out);
  });

  const list = path.join(work, "list.txt");
  fs.writeFileSync(list, parts.map((p) => "file '" + p.replace(/'/g, "'\\''") + "'").join("\n") + "\n");
  ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", final]);
  fs.rmSync(work, { recursive: true, force: true });
  return final;
}

export async function still({ frame, shot, out, zoomed = false }) {
  const work = path.dirname(out);
  const env = fontEnv(work);
  const backdrop = render(backdropSvg(), out + ".backdrop.png", env);
  const text = render(textSvg(shot), out + ".text.png", env);
  const z = zoomed ? zoomFor(shot.focus) : null;
  const zoom = z ? ",crop=" + z.w + ":" + z.h + ":" + z.x + ":" + z.y + ",scale=" + W + ":" + H + ":flags=lanczos" : "";
  ffmpeg(["-i", frame, "-i", backdrop, "-i", text, "-filter_complex",
    "[0:v]scale=" + AW + ":" + AH + ":flags=lanczos+accurate_rnd+full_chroma_int,format=yuv444p,pad=" + W + ":" + H + ":" + AX + ":" + AY + ":black[v];[v][1:v]overlay=0:0:format=yuv444" + zoom + "[z];[z][2:v]overlay=0:0:format=yuv444",
    "-frames:v", "1", out]);
  return out;
}
