const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

function wav(seconds = 1, rate = 8000) {
  const samples = seconds * rate;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(6000 * Math.sin(i / 8)), 44 + i * 2);
  return buf;
}

export default [
  {
    name: "images, binary files and large text open as previews",
    async run(t) {
      const big = "satir 0123456789 abcdefghij\n".repeat(110000);
      const dir = t.dir("previews", {
        "nokta.png": PNG_1x1,
        "veri.bin": Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256)),
        "buyuk.log": big,
      });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        const host = () => document.getElementById("viewer-host");
        await app.openFile(dir + "/nokta.png");
        const img = await __t.until(() => host().querySelector("img")?.naturalWidth && host().querySelector("img"), 8000);
        const image = { kind: host().dataset.kind, width: img ? img.naturalWidth : 0, readOnly: editor.getOption(monaco.editor.EditorOption.readOnly) };
        await app.openFile(dir + "/veri.bin");
        await __t.until(() => host().querySelector(".viewer-hex"), 8000);
        const hex = host().querySelector(".viewer-hex")?.textContent.split("\n")[0];
        await app.openFile(dir + "/buyuk.log");
        await __t.until(() => host().dataset.kind === "large" && host().querySelector(".viewer-banner"), 8000);
        const large = { kind: host().dataset.kind, editorButton: [...host().querySelectorAll(".viewer-btn")].some((b) => /Open in editor/.test(b.textContent)) };
        await app.saveFile();
        const saveToast = __t.lastToast();
        await __t.closeAll();
        return { image, hex, large, saveToast, hidden: host().hidden };
      }, dir);
      t.eq(r.image, { kind: "image", width: 1, readOnly: true });
      t.ok(r.hex.startsWith("00000000  00 01 02 03"), r.hex);
      t.eq(r.large, { kind: "large", editorButton: true });
      t.ok(/preview/.test(r.saveToast), r.saveToast);
      t.eq(r.hidden, true);
    },
  },
  {
    name: "switching quickly between audio, image and text previews does not freeze the page",
    async run(t) {
      const dir = t.dir("media", { "ses.wav": wav(), "nokta.png": PNG_1x1, "not.txt": "metin\n" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        const order = ["ses.wav", "nokta.png", "ses.wav", "not.txt", "ses.wav", "nokta.png", "ses.wav"];
        for (let round = 0; round < 6; round++) {
          for (const [i, f] of order.entries()) {
            await app.openFile(dir + "/" + f);
            await __t.sleep([0, 40, 80, 100, 130, 160, 500][(i + round) % 7]);
          }
        }
        await app.openFile(dir + "/ses.wav");
        const audio = await __t.until(() => {
          const a = document.querySelector("#viewer-host audio");
          return a && a.readyState >= 1 ? a : null;
        }, 10000);
        const out = { duration: audio ? Math.round(audio.duration) : null };
        await __t.closeAll();
        return out;
      }, dir, 60000);
      t.eq(r.duration, 1);
      t.eq(await t.page("1 + 1", null, 5000), 2);
    },
  },
];
