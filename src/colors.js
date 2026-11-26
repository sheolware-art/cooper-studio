(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const MAX_CHARS = 400000;

  const LANGS = [
    "javascript", "typescript", "html", "json", "markdown", "xml", "yaml", "ini", "toml", "svelte", "vue", "zig",
    "python", "rust", "go", "java", "kotlin", "swift", "dart", "php", "ruby",
    "cpp", "csharp", "lua", "shell", "powershell", "sql", "plaintext",
  ];

  const HEX = /#([0-9a-fA-F]{3,8})\b/g;
  const FUNC = /\b(rgba?|hsla?)\s*\(\s*([^)]{3,60})\)/g;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round = (v) => Math.round(v * 255);

  function fromHex(text) {
    const h = text.slice(1);
    const n = h.length;
    if (n !== 3 && n !== 4 && n !== 6 && n !== 8) return null;

    const step = n <= 4 ? 1 : 2;
    const part = (i) => {
      const chunk = h.substr(i * step, step);
      const value = parseInt(step === 1 ? chunk + chunk : chunk, 16);
      return value / 255;
    };
    const alpha = n === 4 || n === 8 ? part(3) : 1;
    return { red: part(0), green: part(1), blue: part(2), alpha };
  }

  function num(token, scale) {
    const t = token.trim();
    if (t.endsWith("%")) return clamp(parseFloat(t) / 100, 0, 1);
    const v = parseFloat(t);
    if (Number.isNaN(v)) return null;
    return scale ? clamp(v / scale, 0, 1) : clamp(v, 0, 1);
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    if (s === 0) return { red: l, green: l, blue: l };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return { red: hue(h + 1 / 3), green: hue(h), blue: hue(h - 1 / 3) };
  }

  function fromFunc(name, body) {
    const parts = body.split(/[,\/\s]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length < 3) return null;

    if (name.startsWith("rgb")) {
      const red = num(parts[0], 255), green = num(parts[1], 255), blue = num(parts[2], 255);
      if (red === null || green === null || blue === null) return null;
      const alpha = parts[3] !== undefined ? num(parts[3], 0) : 1;
      return { red, green, blue, alpha: alpha === null ? 1 : alpha };
    }

    const hue = parseFloat(parts[0]);
    const sat = num(parts[1], 100), light = num(parts[2], 100);
    if (Number.isNaN(hue) || sat === null || light === null) return null;
    const rgb = hslToRgb(hue, sat, light);
    const alpha = parts[3] !== undefined ? num(parts[3], 0) : 1;
    return { ...rgb, alpha: alpha === null ? 1 : alpha };
  }

  function scan(text) {
    const out = [];

    HEX.lastIndex = 0;
    let m;
    while ((m = HEX.exec(text))) {
      const color = fromHex(m[0]);
      if (color) out.push({ start: m.index, end: m.index + m[0].length, color });
    }

    FUNC.lastIndex = 0;
    while ((m = FUNC.exec(text))) {
      const color = fromFunc(m[1].toLowerCase(), m[2]);
      if (color) out.push({ start: m.index, end: m.index + m[0].length, color });
    }

    return out;
  }

  function hexOf(color) {
    const two = (v) => round(v).toString(16).padStart(2, "0");
    const base = "#" + two(color.red) + two(color.green) + two(color.blue);
    return color.alpha < 1 ? base + two(color.alpha) : base;
  }

  function presentations(color) {
    const r = round(color.red), g = round(color.green), b = round(color.blue);
    const a = Math.round(color.alpha * 100) / 100;
    const list = [{ label: hexOf(color) }];
    list.push({ label: a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})` });
    return list;
  }

  window.app.colorScan = { scan, fromHex, fromFunc, hexOf, presentations };

  function register() {
    if (!window.monaco?.languages?.registerColorProvider) return;

    const provider = {
      provideDocumentColors(model) {
        if (!window.app.config?.colorDecorators) return [];
        if (model.getValueLength() > MAX_CHARS) return [];

        const text = model.getValue();
        return scan(text).map((hit) => ({
          color: hit.color,
          range: monaco.Range.fromPositions(
            model.getPositionAt(hit.start),
            model.getPositionAt(hit.end)
          ),
        }));
      },

      provideColorPresentations(model, info) {
        return presentations(info.color).map((p) => ({
          label: p.label,
          textEdit: { range: info.range, text: p.label },
        }));
      },
    };

    for (const id of LANGS) {
      try { monaco.languages.registerColorProvider(id, provider); } catch (_) {}
    }
    window.app.colorsBuild = "colors-v1";
  }

  if (window.monaco) register();
  else document.addEventListener("cooper:editor-ready", register, { once: true });
})();
