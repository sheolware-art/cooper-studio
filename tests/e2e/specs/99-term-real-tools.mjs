import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const NVIM = path.join(process.env.HOME || "", ".cache/cooper-test-tools/nvim-linux-x86_64/bin/nvim");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGElEQVR4nGP4b2BAEmIY1TAaSgbDNmkAAGmWXxDtlntaAAAAAElFTkSuQmCC";

async function until(t, fn, ms = 15000, arg) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await t.page(fn, arg);
    if (v) return v;
    await t.sleep(200);
  }
  return null;
}

const lastImage = () => {
  const cards = [...document.querySelectorAll("#output-content .term-card")];
  const img = cards[cards.length - 1]?.querySelector(".log-image img");
  return img && img.complete && img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null;
};

export default [
  {
    name: "terminal real tools: img2sixel and an imgcat script draw pictures that stay in the card, and Neovim copies to the clipboard over OSC 52",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const dir = t.dir("real-tools", { "imgcat.sh": "#!/bin/sh\nf=\"$1\"\nprintf '\\033]1337;File=name=%s;size=%d;inline=1:%s\\a\\n' \"$(basename \"$f\" | base64 -w0)\" \"$(wc -c < \"$f\")\" \"$(base64 -w0 < \"$f\")\"\n" });
      fs.writeFileSync(path.join(dir, "red.png"), Buffer.from(PNG, "base64"));
      const big = path.join(dir, "big.png");
      const py = spawnSync("python3", ["-c", "import zlib,struct,sys\nw,h=120,80\nraw=b''.join(b'\\x00'+bytes([x*2%256,y*3%256,200])*1 for y in range(h) for x in [0])\nrows=b''.join(b'\\x00'+b''.join(bytes([x*2%256,y*3%256,200]) for x in range(w)) for y in range(h))\nc=lambda t,d:struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)\nsys.stdout.buffer.write(b'\\x89PNG\\r\\n\\x1a\\n'+c(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+c(b'IDAT',zlib.compress(rows))+c(b'IEND',b''))"]);
      fs.writeFileSync(big, py.stdout);
      await t.page(async (p) => {
        await __t.openFolder(p);
        await __t.closeAll();
        app.splitTerminal(false);
        app.updateConfig("termImages", true);
        app.updateConfig("termClipboardWrite", true);
        if (!document.getElementById("bottom-panel").classList.contains("open")) window.ui.toggleTerminal();
        window.ui.clearOutput();
        return true;
      }, dir);
      await t.sleep(2000);

      const run = async (line) => {
        await t.page((line) => { window.app.runCommand(line); return true; }, line);
        await t.sleep(600);
        return until(t, () => !document.querySelector("#term-tabs .term-tab.busy"), 20000);
      };

      const sixelWorks = fs.existsSync("/usr/bin/img2sixel") && spawnSync("/usr/bin/img2sixel", [big]).stdout.length > 0;
      if (sixelWorks) {
        await run("img2sixel big.png; echo after-sixel");
        const six = await until(t, lastImage, 8000);
        t.ok(six && six.w >= 100 && six.h >= 70, "img2sixel draws a picture in the card: " + JSON.stringify(six));
      }
      await run("sh imgcat.sh big.png; echo after-imgcat");
      const iip = await until(t, lastImage, 8000);
      t.ok(iip && iip.w === 120 && iip.h === 80, "an imgcat script draws the picture: " + JSON.stringify(iip));

      if (!fs.existsSync(NVIM)) t.skip("Neovim is not in ~/.cache/cooper-test-tools");
      const real = await t.page(() => {
        window.__clip = [];
        window.__clipReal = navigator.clipboard.writeText;
        navigator.clipboard.writeText = async (x) => { window.__clip.push(String(x)); };
        return true;
      });
      try {
        await run(NVIM + " --clean -c \"lua vim.g.clipboard = 'osc52'\" -c \"call setreg('+', 'copied-in-neovim')\" -c \"sleep 300m\" -c 'qa!'");
        const clip = await until(t, () => window.__clip.length ? window.__clip.slice() : null, 6000);
        t.ok(clip && clip.includes("copied-in-neovim"), "Neovim's yank reaches the clipboard: " + JSON.stringify(clip));
      } finally {
        await t.page(() => { navigator.clipboard.writeText = window.__clipReal; return true; });
      }
    },
  },
];
