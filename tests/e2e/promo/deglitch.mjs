import { spawn } from "node:child_process";

const W = 480;
const H = 270;
const SIZE = W * H;

function ink(frame, y0, y1) {
  const vals = [];
  for (let y = y0; y < y1; y++) for (let x = 40; x < W - 10; x++) vals.push(frame[y * W + x]);
  const bg = [...vals].sort((a, b) => a - b)[vals.length >> 1];
  let n = 0;
  for (const v of vals) if (Math.abs(v - bg) > 14) n++;
  return n;
}

function strips(file) {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", "fps=30,scale=" + W + ":" + H + ",format=gray", "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "inherit"] });
    const out = [];
    let carry = Buffer.alloc(0);
    ff.stdout.on("data", (chunk) => {
      carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      while (carry.length >= SIZE) {
        const f = carry.subarray(0, SIZE);
        out.push({ toolbar: ink(f, 9, 13), status: ink(f, 265, 270) });
        carry = carry.subarray(SIZE);
      }
    });
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error("ffmpeg exited with " + code))));
  });
}

export function motion(file) {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", "fps=30,scale=" + W + ":" + H + ",format=gray", "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "inherit"] });
    const out = [];
    let carry = Buffer.alloc(0);
    let prev = null;
    ff.stdout.on("data", (chunk) => {
      carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      while (carry.length >= SIZE) {
        const f = Buffer.from(carry.subarray(0, SIZE));
        let n = 0;
        if (prev) for (let i = 0; i < SIZE; i++) if (Math.abs(f[i] - prev[i]) > 12) n++;
        out.push(prev ? n : 999);
        prev = f;
        carry = carry.subarray(SIZE);
      }
    });
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error("ffmpeg exited with " + code))));
  });
}

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] || 0;

export async function blankRuns(file) {
  const list = await strips(file);
  const mt = median(list.map((s) => s.toolbar));
  const ms = median(list.map((s) => s.status));
  const runs = [];
  list.forEach((s, i) => {
    const blank = s.status < ms * 0.3 && s.toolbar > mt * 0.5;
    if (!blank) return;
    const last = runs[runs.length - 1];
    if (last && last.last === i - 1) last.last = i;
    else runs.push({ first: i, last: i });
  });
  return { frames: list.length, runs: runs.filter((r) => r.first > 0) };
}

export function freezeFilter(runs) {
  if (!runs.length) return "";
  return "select='not(" + runs.map((r) => "between(n," + r.first + "," + r.last + ")").join("+") + ")'";
}
