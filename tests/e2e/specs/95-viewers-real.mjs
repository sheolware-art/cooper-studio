import fs from "node:fs";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC", "base64");

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(120);
  }
  return false;
}

export default [
  {
    name: "welcome screen and file viewers with a real mouse: welcome buttons act, images switch fit and actual size, binary files are safe and tabs behave the same",
    async run(t) {
      const d = driver(t);
      const dir = t.dir("views", { "note.md": "# Title\n\nbody **bold** text\n\n- one\n  - nested\n- [x] done\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```js\nconst a = 1;\n```\n\n<script>window.parent.__evil = 1</script>\n", "plain.txt": "x\n" });
      fs.writeFileSync(path.join(dir, "pic.png"), PNG);
      fs.writeFileSync(path.join(dir, "blob.bin"), Buffer.from([0, 1, 2, 3, 255, 254, 0, 7, 8, 9]));
      await t.page(pageHelpers);
      await t.page(async (dir) => { await __t.openFolder(dir); await __t.closeAll(); await __t.sleep(400); return true; }, dir);
      t.ok(await until(t, () => !!document.getElementById("welcome")?.offsetParent), "with nothing open the welcome screen shows");
      const acts = await t.page(() => [...document.querySelectorAll("#welcome .welcome-act")].map((b) => b.querySelector(".welcome-act-label").textContent.trim()));
      t.ok(acts.length >= 2, "it offers actions: " + JSON.stringify(acts));
      await d.left('[...document.querySelectorAll("#welcome .welcome-act")].find((b) => /new file/i.test(b.textContent))');
      t.ok(await until(t, () => document.querySelectorAll(".tab").length > 0 && !document.getElementById("welcome")?.offsetParent), "New file opens an empty tab and hides the welcome");
      await d.key("ctrl+w");
      t.ok(await until(t, () => !!document.getElementById("welcome")?.offsetParent), "closing it brings the welcome back");

      await t.page((p) => app.openFile(p), dir + "/pic.png");
      t.ok(await until(t, () => !!document.querySelector(".viewer-image")?.complete && document.querySelector(".viewer-image").naturalWidth === 10), "a PNG shows as an image");
      t.ok(await t.page(() => /10\s*[×x]\s*10/.test(document.querySelector(".viewer-meta").textContent)), "with its size: " + await t.page(() => document.querySelector(".viewer-meta").textContent));
      const look = () => t.page(() => { const i = document.querySelector(".viewer-image"); return i.closest(".viewer-stage").className + "|" + i.className; });
      const s0 = await look();
      await d.left('document.querySelector(".viewer-image")');
      await t.sleep(250);
      t.ok((await look()) !== s0, "a click switches fit and actual size: " + s0);
      t.eq(await t.page(() => document.getElementById("btn-undo").disabled), true, "undo is off for an image");
      await d.left('document.getElementById("btn-format")');
      await t.sleep(200);
      t.eq(await t.page(() => !!document.querySelector(".viewer-image")), true, "Format on an image does no harm");

      await t.page(() => { if (!window.__vlog) { window.__vlog = []; const note = (s) => { if (window.__vlog.length < 400) window.__vlog.push(Math.round(performance.now()) + " " + s); }; const v = app.viewer; for (const k of ["show", "hide"]) { const f = v[k]; v[k] = function (...a) { note(k + " " + ((a[0] && a[0].name) || "") + " <- " + String(new Error().stack).split("\n").slice(1, 5).map((l) => l.replace(/@.*\//, "@")).join(" < ")); return f.apply(this, a); }; } window.addEventListener("error", (e) => { if (e.target && e.target.tagName === "IMG") note("IMG ERROR " + String(e.target.src).slice(-70)); }, true); } return true; });
      await t.page((p) => app.openFile(p), dir + "/blob.bin");
      t.ok(await until(t, () => !!document.querySelector(".viewer-hex, .viewer-note, .viewer-banner")), "a binary file does not open as text");
      await t.page((p) => app.openFile(p), dir + "/plain.txt");
      await t.sleep(300);
      t.eq(await t.page(() => document.querySelector(".editor-group.is-focused .view-lines")?.offsetParent != null), true, "back to text, the editor shows");
      await d.left('[...document.querySelectorAll(".tab[data-path]")].find((x) => /pic\\.png$/.test(x.dataset.path))');
      t.ok(await until(t, () => !!document.querySelector(".viewer-image")?.offsetParent), "the image tab comes back: " + JSON.stringify(await t.page(() => ({ active: app.explorer.active(), tabs: [...document.querySelectorAll(".tab[data-path]")].map((x) => x.dataset.path.split("/").pop() + (x.classList.contains("active") ? "*" : "")), viewer: !!document.querySelector(".viewer-image"), host: (document.getElementById("viewer-host")?.innerText || "").slice(0, 120), hidden: document.getElementById("viewer-host")?.hidden, log: (window.__vlog || []).slice(-14), shown: document.querySelector(".viewer-image")?.offsetParent?.className || null }))));

      await t.page((p) => app.openFile(p), dir + "/note.md");
      await t.sleep(400);
      t.eq(await t.page(() => editor.getModel().getLanguageId()), "markdown", "Markdown opens as text you can edit");
      await d.left('document.getElementById("btn-preview")');
      t.ok(await until(t, () => document.getElementById("live-preview-frame").style.display === "block"), "Preview shows Markdown");
      const md = await t.page(() => document.getElementById("live-preview-frame").getAttribute("srcdoc") || "");
      t.ok(/<h1[^>]*>Title<\/h1>/.test(md) && /<strong>bold<\/strong>/.test(md), "as a page, not as source");
      t.ok(/<ul[^>]*><li>one<ul><li>nested<\/li><\/ul><\/li>/.test(md), "nested lists: " + md.slice(md.indexOf("<ul"), md.indexOf("<ul") + 90));
      t.ok(/type="checkbox" disabled checked/.test(md), "task lists");
      t.ok(/<table[^>]*>/.test(md) && /<th[^>]*>A<\/th>/.test(md), "tables");
      t.ok(/<pre[^>]*><code>const a = 1;/.test(md), "code blocks");
      t.ok(!/<script>/.test(md) && /&lt;script&gt;/.test(md), "raw HTML stays text");
      t.eq(await t.page(() => document.getElementById("live-preview-frame").getAttribute("sandbox")), "allow-same-origin", "and the frame runs no scripts, so Cooper can scroll it along with the editor");
      await d.left('document.querySelector(".editor-group.is-focused .view-lines")');
      await d.key("ctrl+End");
      await d.type("added-live");
      t.ok(await until(t, () => /added-live/.test(document.getElementById("live-preview-frame").getAttribute("srcdoc") || "")), "the preview follows typing");
      await d.key("ctrl+z");
      await d.key("ctrl+z");
      await d.left('document.getElementById("btn-preview")');
      await t.sleep(250);
      await t.page(() => __t.closeAll());
    },
  },
];
