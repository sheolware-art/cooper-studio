(function () {
  "use strict";

  // The built-in code search model: a static embedding model (Model2Vec potion-base-8M). A text's vector is
  // the mean of its tokens' rows in one table, so it needs no runtime, no GPU and no Ollama: a WordPiece
  // tokenizer and a lookup. Code names are split first (addItemToCart → add item to cart).

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const fsx = () => window.app.fsx;

  let model = null;
  let loading = null;

  const status = () => TA().core.invoke("static_model_status");

  function halfToFloat(h) {
    const s = (h & 0x8000) >> 15;
    const e = (h & 0x7c00) >> 10;
    const f = h & 0x03ff;
    if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
    if (e === 31) return f ? NaN : (s ? -Infinity : Infinity);
    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
  }

  function readTensors(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = Number(view.getBigUint64(0, true));
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n)));
    const names = Object.keys(header).filter((k) => k !== "__metadata__" && header[k]?.shape?.length === 2);
    const name = names.includes("embeddings") ? "embeddings" : names[0];
    if (!name) throw new Error("The model file has no embedding table");
    const { dtype, shape, data_offsets: [a, b] } = header[name];
    const raw = bytes.slice(8 + n + a, 8 + n + b);
    let matrix;
    if (dtype === "F32") matrix = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    else if (dtype === "F16") {
      const half = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
      matrix = new Float32Array(half.length);
      for (let i = 0; i < half.length; i++) matrix[i] = halfToFloat(half[i]);
    } else throw new Error("The model uses " + dtype + " numbers, which Cooper cannot read");
    return { matrix, rows: shape[0], dim: shape[1] };
  }

  async function load() {
    if (model) return model;
    if (loading) return loading;
    loading = (async () => {
      const st = await status();
      if (!st.ready) throw new Error("The built-in code search model is not downloaded yet");
      const tok = JSON.parse(await fsx().readText(fsx().joinPath(st.dir, "tokenizer.json")));
      if (tok?.model?.type !== "WordPiece" || !tok.model.vocab) throw new Error("The code search model's tokenizer is not WordPiece");
      const config = JSON.parse(await fsx().readText(fsx().joinPath(st.dir, "config.json")).catch(() => "{}"));
      const bytes = new Uint8Array(await TA().fs.readFile(fsx().joinPath(st.dir, "model.safetensors")));
      const t = readTensors(bytes);
      const vocab = new Map(Object.entries(tok.model.vocab));
      model = {
        ...t,
        vocab,
        unk: vocab.get(tok.model.unk_token || "[UNK]"),
        skip: new Set(["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"].map((x) => vocab.get(x)).filter((x) => x != null)),
        prefix: tok.model.continuing_subword_prefix ?? "##",
        maxChars: tok.model.max_input_chars_per_word || 100,
        lower: tok.normalizer?.lowercase !== false,
        normalize: config.normalize !== false,
        cache: new Map(),
      };
      return model;
    })().finally(() => { loading = null; });
    return loading;
  }

  function words(m, text) {
    let t = String(text || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/_/g, " ");
    if (m.lower) t = t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return t.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || [];
  }

  function wordpiece(m, word) {
    const hit = m.cache.get(word);
    if (hit) return hit;
    let out;
    if (word.length > m.maxChars) out = [m.unk];
    else {
      out = [];
      let start = 0;
      while (start < word.length) {
        let end = word.length;
        let id = null;
        while (start < end) {
          const sub = (start > 0 ? m.prefix : "") + word.slice(start, end);
          if (m.vocab.has(sub)) { id = m.vocab.get(sub); break; }
          end--;
        }
        if (id == null) { out = [m.unk]; break; }
        out.push(id);
        start = end;
      }
    }
    if (m.cache.size > 50000) m.cache.clear();
    m.cache.set(word, out);
    return out;
  }

  function vector(m, text) {
    const v = new Float32Array(m.dim);
    let count = 0;
    for (const w of words(m, text)) {
      for (const id of wordpiece(m, w)) {
        if (id == null || m.skip.has(id) || id >= m.rows) continue;
        const row = id * m.dim;
        for (let i = 0; i < m.dim; i++) v[i] += m.matrix[row + i];
        count++;
      }
    }
    if (count) for (let i = 0; i < m.dim; i++) v[i] /= count;
    let n = 0;
    for (const x of v) n += x * x;
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < m.dim; i++) v[i] /= n;
    return v;
  }

  async function embed(texts) {
    const m = await load();
    return texts.map((t) => vector(m, t));
  }

  function get(onProgress) {
    const channel = new (TA().core.Channel)();
    channel.onmessage = (msg) => { try { onProgress?.(JSON.parse(msg)); } catch (_) {} };
    return TA().core.invoke("static_model_get", { channel });
  }

  async function remove() {
    model = null;
    await TA().core.invoke("static_model_remove");
  }

  window.app.staticEmbed = { status, load, embed, get, cancel: () => TA().core.invoke("static_model_cancel"), remove, NAME: "potion-base-8M", SIZE: "30 MB", _words: (t) => (model ? words(model, t) : null) };
})();
