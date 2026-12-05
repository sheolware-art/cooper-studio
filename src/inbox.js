(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const fsx = () => window.app.fsx;
  const ex = () => window.app.explorer;
  const toast = (m, t, d) => window.ui.toast?.(m, t, d);

  const NAMES = [
    "Downloads", "İndirilenler", "Indirilenler", "İndirmeler", "Descargas", "Téléchargements",
    "Downloaden", "Download", "Загрузки", "Завантаження", "下载", "下載", "ダウンロード", "다운로드",
    "Stiahnuté", "Stažené", "Pobrane", "Letöltések", "Nedlastinger", "Hämtningar", "Lataukset",
    "Descărcări", "Preuzimanja", "Λήψεις", "التنزيلات", "डाउनलोड", "Unduhan", "Muat Turun",
    "Tải xuống", "ดาวน์โหลด", "Transferências", "Scaricati", "Overførsler", "Allalaadimised",
    "Lejupielādes", "Atsiuntimai", "Prenosi", "Преузимања", "Изтегляния", "Baixades", "Deskargak",
    "הורדות", "دانلودها", "بارگیری‌ها", "Спампоўкі", "Жүктемелер", "Niðurhal", "Shkarkime",
  ];

  const GUESS = /^(down|indir|İndir|descarg|télécharg|загруз|завантаж|下载|下載|ダウン|다운|stia|staž|pobr|letölt|nedlast|hämtn|latauk|descărc|preuzim|λήψ|تنزيل|डाउन|unduh|muat|tải|ดาวน์|transferênc|scaricat|overf|allalaad|lejupiel|atsiunt|prenos|преуз|изтегл|baixad|deskarg|הורד|دانلود|بارگیری)/i;

  const IS_WIN = /Windows/i.test(navigator.userAgent);
  const trimPath = (p) => String(p || "").trim().replace(/[\\/]+$/, "");

  const SKIP = /\.(part|crdownload|tmp|download|opdownload)$/i;
  const KEY = "cooper.inbox.dir";
  const MAX_SIZE = 20 * 1024 * 1024;
  const MAX_ZIP_SIZE = 100 * 1024 * 1024;
  const MAX_ZIP_FILES = 800;
  const MAX_ZIP_TOTAL = 200 * 1024 * 1024;

  const TEXT_EXT = new Set([
    "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "json", "jsonc", "json5", "map", "webmanifest",
    "html", "htm", "xhtml", "css", "scss", "sass", "less", "styl", "vue", "svelte", "astro",
    "md", "mdx", "markdown", "txt", "text", "rst", "adoc", "tex", "xml", "xsd", "xsl", "svg",
    "yml", "yaml", "toml", "ini", "cfg", "conf", "config", "env", "properties", "csv", "tsv",
    "sql", "graphql", "gql", "prisma", "proto", "py", "pyi", "pyw", "ipynb", "rb", "erb", "rake",
    "php", "java", "kt", "kts", "gradle", "groovy", "scala", "swift", "m", "mm", "h", "hh", "hpp",
    "c", "cc", "cpp", "cxx", "ino", "cs", "csproj", "fs", "fsx", "vb", "sln", "go", "mod", "sum",
    "rs", "dart", "lua", "pl", "pm", "r", "jl", "ex", "exs", "erl", "hrl", "clj", "cljs", "edn",
    "elm", "hs", "ml", "mli", "nim", "zig", "sol", "sh", "bash", "zsh", "fish", "ps1", "psm1",
    "psd1", "bat", "cmd", "dockerfile", "tf", "tfvars", "hcl", "nix", "lock", "log", "patch",
    "diff", "glsl", "wgsl", "hlsl", "vert", "frag", "cmake", "mk", "make", "bzl", "gd", "tscn",
    "http", "rest", "ejs", "hbs", "handlebars", "pug", "njk", "liquid", "twig", "jinja", "j2",
  ]);

  const CODE_PLAIN = new Set([
    "makefile", "gnumakefile", "dockerfile", "containerfile", "procfile", "gemfile", "rakefile",
    "jenkinsfile", "vagrantfile", "brewfile", "justfile", "caddyfile", "pipfile", "podfile", "gradlew", "mvnw",
  ]);

  const PLAIN_NAMES = new Set([
    "makefile", "gnumakefile", "dockerfile", "containerfile", "procfile", "gemfile", "rakefile",
    "jenkinsfile", "vagrantfile", "brewfile", "justfile", "caddyfile", "pipfile", "podfile",
    "license", "licence", "readme", "changelog", "authors", "contributors", "codeowners",
    "notice", "gradlew", "mvnw", "cname",
  ]);

  const DOT_NAMES = /^(env(\.(local|development|production|test|testing|staging|example|sample|template|defaults|dev|prod|ci))*|git(ignore|attributes|modules|keep)|editorconfig|npmrc|nvmrc|yarnrc(\.yml)?|babelrc(\.json)?|prettierrc(\.(json|js|cjs|mjs|ya?ml|toml|json5))?|eslintrc(\.(json|js|cjs|ya?ml))?|stylelintrc(\.(json|js|cjs|ya?ml))?|browserslistrc|dockerignore|npmignore|prettierignore|eslintignore|stylelintignore|vercelignore|gcloudignore|python-version|node-version|ruby-version|tool-versions|flake8|pylintrc|clang-format|clang-tidy|htaccess|swcrc|lintstagedrc(\.(json|js|cjs))?|mocharc(\.(json|js|cjs|ya?ml))?)$/i;

  const JUNK = /^(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|\.git|node_modules|__pycache__|\.venv|venv)$/i;
  const POLL_MS = 4000;
  const SAFETY_MS = 60000;

  let unwatchers = [];
  let poller = 0;
  let folders = [];
  let known = new Map();
  let ready = false;
  let pending = new Map();
  let flushTimer = 0;
  let open = null;
  let gen = 0;
  let asked = false;
  const quiet = new Map();
  const marks = new WeakMap();

  const UNDO_KEY = "cooper.inbox.undo:";
  const REDO_KEY = "cooper.inbox.redo:";
  const PICK = "__cooper_pick_folder__";
  const UNDO_MAX = 10;

  function cleanName(name) {
    return String(name)
      .replace(/\s*\(\d+\)(?=(\.[^.\s]+)*$)/, "")
      .replace(/\s+-\s+(copy|kopya|kopie|copie|copia|cópia|копия|копія|kopia|kopio|kopi|kopija|kópia|másolat|αντίγραφο|نسخة|副本|コピー|복사본)(?=(\.[^.\s]+)*$)/i, "");
  }

  function timeOf(info) {
    const raw = info?.mtime ?? info?.modifiedAt ?? info?.mtimeMs;
    const t = raw instanceof Date ? raw.getTime() : raw ? new Date(raw).getTime() : NaN;
    return Number.isFinite(t) ? t : Date.now();
  }

  function stamp(info) {
    if (!info) return "";
    return String(info.size ?? "") + ":" + String(info.mtime ?? info.modifiedAt ?? info.mtimeMs ?? "");
  }

  async function execLine(program, args) {
    if (!TA()?.shell?.Command) return "";
    try {
      const res = await TA().shell.Command.create(program, args).execute();
      if (res.code !== 0) return "";
      const lines = String(res.stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      return lines.length ? lines[lines.length - 1] : "";
    } catch (_) { return ""; }
  }

  function windowsDownloads() {
    const script =
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
      "$p=$null;" +
      "try{$p=(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path}catch{};" +
      "if(-not $p){$v=(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders' -ErrorAction SilentlyContinue).'{374DE290-123F-4565-9164-39C4925E467B}';" +
      "if($v){$p=[Environment]::ExpandEnvironmentVariables($v)}};" +
      "if($p){$p}";
    return execLine("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
  }

  async function xdgUserDir() {
    return trimPath(await execLine("sh", ["-c", "command -v xdg-user-dir >/dev/null 2>&1 && xdg-user-dir DOWNLOAD"]));
  }

  async function xdgDownload(home) {
    if (!home) return "";
    const files = [];
    try {
      const base = await TA()?.path?.configDir?.();
      if (base) files.push(fsx().joinPath(trimPath(base), "user-dirs.dirs"));
    } catch (_) {}
    const fallback = fsx().joinPath(home, ".config/user-dirs.dirs");
    if (!files.includes(fallback)) files.push(fallback);

    for (const file of files) {
      let text = "";
      try {
        if (!(await fsx().exists(file))) continue;
        text = await fsx().readText(file);
      } catch (_) { continue; }

      const m = /^\s*XDG_DOWNLOAD_DIR\s*=\s*"?([^"\n]*)"?\s*$/m.exec(text);
      if (!m) continue;

      let raw = trimPath(m[1].replace(/^\$\{?HOME\}?(?=\/|$)/, home));
      if (!raw) continue;
      if (!raw.startsWith("/")) raw = fsx().joinPath(home, raw);
      if (raw !== home) return raw;
    }
    return "";
  }

  async function homePath() {
    try {
      const home = await TA()?.path?.homeDir?.();
      if (home) return String(home).replace(/[\\/]+$/, "");
    } catch (_) {}

    const root = ex()?.root?.() || "";
    const m = /^((?:[A-Za-z]:[\\/]|\/)(?:Users|home)[\\/][^\\/]+)/.exec(root);
    return m ? m[1] : "";
  }

  function savedFolder() {
    try { return localStorage.getItem(KEY) || ""; } catch (_) { return ""; }
  }

  async function detectFolders() {
    const found = [];
    const add = async (path) => {
      const p = trimPath(path);
      if (!p || found.includes(p)) return false;
      try {
        if (await fsx().exists(p)) { found.push(p); return true; }
      } catch (_) {}
      return false;
    };

    const saved = savedFolder();
    if (saved && (await add(saved))) return found;

    const home = await homePath();
    const usable = (p) => !!trimPath(p) && trimPath(p) !== home;

    let primary = "";
    try { primary = await TA()?.path?.downloadDir?.(); } catch (_) {}

    if (!usable(primary) || !(await add(primary))) {
      primary = IS_WIN ? await windowsDownloads() : (await xdgUserDir()) || (await xdgDownload(home));
      if (usable(primary)) await add(primary);
    }

    if (home) await add(fsx().joinPath(home, "Downloads"));

    if (!found.length && home) {
      for (const name of NAMES) if (await add(fsx().joinPath(home, name))) break;
    }

    if (!found.length && home) {
      try {
        for (const entry of await fsx().readDir(home)) {
          if (!entry.isDirectory || entry.name.startsWith(".")) continue;
          if (GUESS.test(entry.name) && (await add(fsx().joinPath(home, entry.name)))) break;
        }
      } catch (_) {}
    }

    return found;
  }

  function paintFolder(state) {
    const hint = document.getElementById("inbox-folder-path");
    const auto = document.getElementById("inbox-folder-auto");
    const custom = !!savedFolder();
    if (auto) auto.style.display = custom ? "" : "none";
    if (!hint) return;
    if (state === "off") hint.textContent = "Watching is off";
    else if (state === "busy") hint.textContent = "Looking for the downloads folder…";
    else if (folders.length) hint.textContent = folders.join(" · ") + (custom ? " (custom)" : "");
    else hint.textContent = "Not found — use Change to pick it";
  }

  async function askOnce() {
    if (asked) return;
    asked = true;
    try { if (localStorage.getItem(KEY + ".declined") === "1") return; } catch (_) {}
    const ok = await window.ui.confirm?.("Downloads folder not found. Choose it now?", "Choose");
    if (ok) await window.app.pickInboxFolder();
    else { try { localStorage.setItem(KEY + ".declined", "1"); } catch (_) {} }
  }

  async function snapshot() {
    const out = new Map();
    for (const dir of folders) {
      let list = [];
      try { list = await fsx().readDir(dir); } catch (_) { continue; }

      for (const entry of list) {
        if (entry.isDirectory || !entry.name || hiddenJunk(entry.name) || SKIP.test(entry.name)) continue;
        const path = fsx().joinPath(dir, entry.name);
        let info = null;
        try { info = await fsx().stat(path); } catch (_) { continue; }
        if (!info || info.isDirectory) continue;
        out.set(path, { name: entry.name, size: info.size ?? 0, stamp: stamp(info) });
      }
    }
    return out;
  }

  async function consider(path, name) {
    if (!name || SKIP.test(name) || hiddenJunk(name)) return;
    if ((quiet.get(path) || 0) > Date.now()) return;

    let info = null;
    for (let tries = 0; tries < 3; tries++) {
      try { info = await fsx().stat(path); } catch (_) { info = null; }
      if (info && !info.isDirectory && (info.size ?? 0) > 0) break;
      await new Promise((r) => setTimeout(r, 350));
    }
    if (!info || info.isDirectory) return;
    if ((info.size ?? 0) > (/\.zip$/i.test(name) ? MAX_ZIP_SIZE : MAX_SIZE)) return;

    const mark = stamp(info);
    if (ready && known.get(path)?.stamp === mark) return;
    known.set(path, { name, size: info.size ?? 0, stamp: mark });

    pending.set(path, { path, name, size: info.size ?? 0, time: timeOf(info) });
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 700);
  }

  let polling = false;

  async function poll() {
    if (polling || !folders.length || !window.app.config?.watchDownloads) return;
    polling = true;
    try { await pollOnce(); } finally { polling = false; }
  }

  async function pollOnce() {
    const now = await snapshot();
    if (!ready) {
      known = now;
      ready = true;
      return;
    }

    for (const [path, info] of now) {
      const before = known.get(path);
      if (!before || before.stamp !== info.stamp) await consider(path, info.name);
    }

    for (const path of Array.from(known.keys())) {
      if (!now.has(path)) known.delete(path);
    }
  }

  async function onEvent(event) {
    if (!window.app.config?.watchDownloads) return;
    const paths = Array.isArray(event?.paths) ? event.paths : [];
    for (const path of paths) {
      const name = String(path).split(/[\\/]/).pop();
      await consider(path, name);
    }
  }

  function human(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  const same = (a, b) => IS_WIN ? String(a).toLowerCase() === String(b).toLowerCase() : a === b;

  async function exists(p) {
    try { return await fsx().exists(p); } catch (_) { return false; }
  }

  function codeInside(inner) {
    const lower = inner.toLowerCase();
    const bare = lower.replace(/^_+/, "").replace(/^\./, "");
    if (DOT_NAMES.test(bare)) return true;
    if (CODE_PLAIN.has(lower.split(".")[0])) return true;
    const dot = lower.lastIndexOf(".");
    if (dot <= 0) return false;
    const ext = lower.slice(dot + 1);
    return TEXT_EXT.has(ext) && !["txt", "text", "log", "csv", "tsv"].includes(ext);
  }

  function nameVariants(raw) {
    const full = cleanName(raw);
    const out = [];
    const add = (n) => { if (n && !out.includes(n)) out.push(n); };
    const inner = /\.txt$/i.test(full) ? full.slice(0, -4) : "";
    const names = inner && codeInside(inner) ? [inner, full] : [full];
    for (const name of names) {
      const dotted = name.replace(/^_+(?=\.)/, "");
      if (dotted.startsWith(".")) {
        add(dotted);
        add(name);
        continue;
      }
      const bare = name.replace(/^_+/, "");
      if (DOT_NAMES.test(bare)) add("." + bare);
      add(name);
    }
    return out;
  }

  function kindOf(name) {
    const lower = String(name).toLowerCase();
    if (lower.endsWith(".zip")) return "zip";
    if (lower.startsWith(".")) return DOT_NAMES.test(lower.slice(1)) ? "text" : "other";
    if (PLAIN_NAMES.has(lower.split(".")[0])) return "text";
    const dot = lower.lastIndexOf(".");
    if (dot <= 0) return "other";
    return TEXT_EXT.has(lower.slice(dot + 1)) ? "text" : "other";
  }

  function hiddenJunk(name) {
    return String(name).startsWith(".") && !DOT_NAMES.test(String(name).slice(1));
  }

  function projectIndex() {
    const list = ex()?.index?.();
    return Array.isArray(list) ? list : [];
  }

  function relOf(path, root) {
    const base = trimPath(root);
    const p = String(path);
    return (p.startsWith(base) ? p.slice(base.length + 1) : p).replace(/\\/g, "/");
  }

  function joinRel(root, rel) {
    return String(rel).split("/").filter(Boolean).reduce((acc, part) => fsx().joinPath(acc, part), trimPath(root));
  }

  function rank(paths) {
    const active = ex()?.active?.();
    const opened = new Set(ex()?.openPaths?.() || []);
    const built = /[\\/](dist|build|out|target|\.next|\.nuxt|\.output|coverage|node_modules|vendor|bin|obj)[\\/]/i;
    const score = (p) =>
      (p === active ? 0 : opened.has(p) ? 1 : 2) * 1000 + (built.test(p) ? 500 : 0) + p.split(/[\\/]/).length;
    const unique = [];
    for (const p of paths) if (!unique.some((u) => same(u, p))) unique.push(p);
    return unique.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  }

  async function findTargets(variants, root) {
    const idx = projectIndex();
    for (const n of variants) {
      const hits = [];
      for (const f of idx) if (f.name === n) hits.push(f.path);
      if (!hits.length) {
        const low = n.toLowerCase();
        for (const f of idx) if (f.name.toLowerCase() === low) hits.push(f.path);
      }
      const direct = fsx().joinPath(trimPath(root), n);
      if (!hits.some((h) => same(h, direct)) && (await exists(direct))) hits.push(direct);
      if (hits.length) return { name: n, hits: rank(hits) };
    }
    return { name: variants[0], hits: [] };
  }

  function newEol() {
    const e = window.app.config?.eol;
    return e === "crlf" ? "\r\n" : e === "lf" ? "\n" : null;
  }

  function eolOf(text) {
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    if (!crlf && !lf) return null;
    return crlf > lf ? "\r\n" : "\n";
  }

  function shape(text, ref, fallback) {
    const hadBom = text.charCodeAt(0) === 0xfeff;
    let body = hadBom ? text.slice(1) : text;
    const want = ref != null ? eolOf(ref) || fallback : fallback;
    if (want) {
      body = body.replace(/\r\n/g, "\n");
      if (want === "\r\n") body = body.replace(/\n/g, "\r\n");
    }
    const bom = ref != null ? ref.charCodeAt(0) === 0xfeff : hadBom;
    return (bom ? "\ufeff" : "") + body;
  }

  const utf8Size = (s) => new TextEncoder().encode(s).length;

  function bufferOf(path) {
    if (!window.monaco?.editor) return null;
    const model = monaco.editor.getModel(monaco.Uri.file(path));
    return model ? model.getValue() : null;
  }

  function hasNul(bytes) {
    const n = Math.min(bytes.length, 8000);
    for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
    return false;
  }

  async function incomingText(row) {
    if (!row.isText) return null;
    if (row.text !== undefined) return row.text;
    try {
      const t = await fsx().readText(row.source);
      row.text = t.includes("\u0000") ? null : t;
    } catch (_) {
      row.text = null;
    }
    if (row.text === null) row.isText = false;
    return row.text;
  }

  async function sameAsTarget(row, target) {
    try {
      const incoming = await incomingText(row);
      if (incoming != null) {
        const current = await fsx().readText(target);
        return shape(incoming, current, newEol()) === current;
      }
      const a = await fsx().stat(row.source);
      const b = await fsx().stat(target);
      if (!a || !b || a.size !== b.size) return false;
      const x = await TA().fs.readFile(row.source);
      const y = await TA().fs.readFile(target);
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
      return true;
    } catch (_) {
      return false;
    }
  }

  async function statusOf(row) {
    if (row.noProject) return { status: "open", dirty: false };
    const target = row.choice;
    const dirty = !!ex()?.isDirty?.(target);
    if (dirty) return { status: "change", dirty: true };
    if (!(await exists(target))) return { status: "new", dirty: false };
    return { status: (await sameAsTarget(row, target)) ? "same" : "change", dirty: false };
  }

  const STRONG = [
    /\brest of (the |your )?(code|file|component|function|class|styles?|css|implementation|module|page|logic|content|methods?|properties|rules|html|markup|template|script)\b/i,
    /\b(existing|previous|original|remaining) (code|styles?|css|logic|implementation|imports|functions|methods|content|markup|html|rules|properties|template)\b/i,
    /\b(code|content|implementation|parts?|sections?) (omitted|truncated|elided)\b/i,
    /\bfor brevity\b/i,
    /\b(remains?|stays?) the same\b/i,
    /(geri kalan|kalan (kod|kısım|kisim)|mevcut (kod|stil|kısım|kisim)|önceki (kod|kısım)|aynı kal(acak|ıyor|sın|ir)|değişmeden kal|aynen kal)/i,
  ];
  const WEAK = /\b(unchanged|same|existing|previous|other|more|etc|remaining)\b/i;
  const COMMENT_LINE = /^\s*(\/\/+|\/\*+|\*|#|--|<!--|\{\s*\/\*)\s*(.*)$/;
  const COMMENT_TAIL = /\s(\/\/+|#)\s*(.*)$/;

  function partialHint(text, name) {
    const ext = String(name).toLowerCase().split(".").pop();
    if (["md", "mdx", "markdown", "txt", "rst", "text"].includes(ext)) return null;
    const python = ext === "py" || ext === "pyi" || ext === "pyw";
    const lines = String(text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!python && /^\s*(\.{3}|…)\s*$/.test(line)) return { line: i + 1, text: line.trim() };
      const m = COMMENT_LINE.exec(line) || COMMENT_TAIL.exec(line);
      if (!m) continue;
      const body = (m[2] || "").replace(/\s*(\*\/|-->|\*\/\s*\})\s*$/, "").trim();
      const dots = /(\.{3}|…)/.test(body);
      if (/^(\.{3}|…)$/.test(body) || STRONG.some((re) => re.test(body)) || (dots && WEAK.test(body))) {
        return { line: i + 1, text: line.trim().slice(0, 90) };
      }
    }
    return null;
  }

  const countLines = (t) => String(t).split(/\r?\n/).filter((l) => l.trim()).length;

  async function checkPartial(row) {
    if (!row.isText || row.status === "same" || row.noProject) return null;
    const incoming = await incomingText(row);
    if (incoming == null) return null;

    const hint = partialHint(incoming, row.name);
    if (hint) {
      return {
        label: "looks partial",
        tip: `Line ${hint.line}: ${hint.text} — the AI may have left part of the code out. Moving it could delete that part. Compare (±) before moving.`,
      };
    }

    if (row.status !== "change") return null;
    let current = row.dirty ? bufferOf(row.choice) : null;
    if (current == null) {
      try { current = await fsx().readText(row.choice); } catch (_) { return null; }
    }
    const before = countLines(current);
    const after = countLines(incoming);
    if (before >= 30 && after < before * 0.5) {
      return {
        label: "much shorter",
        tip: `${before} → ${after} lines. The download is much shorter than the current file, so part of it may be missing. Compare (±) before moving.`,
      };
    }
    return null;
  }

  async function assess(row) {
    const ticket = (row.ticket = (row.ticket || 0) + 1);
    const result = await statusOf(row);
    if (row.ticket !== ticket) return;
    row.status = result.status;
    row.dirty = result.dirty;
    const partial = await checkPartial(row);
    const delta = await deltaOf(row);
    if (row.ticket !== ticket) return;
    row.delta = delta;
    const first = !row.checked;
    row.checked = true;
    row.partial = partial;
    if (first && !row.touched && (row.status === "same" || partial)) row.picked = false;
    paintRow(row);
    open?.refresh();
  }

  function lineBag(text) {
    const bag = new Map();
    let n = 0;
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim().replace(/\s+/g, " ");
      if (line.length < 3) continue;
      bag.set(line, (bag.get(line) || 0) + 1);
      if (++n >= 20000) break;
    }
    return { bag, n };
  }

  function similarity(a, b) {
    const A = lineBag(a);
    const B = lineBag(b);
    if (!A.n && !B.n) return 1;
    if (!A.n || !B.n) return 0;
    let common = 0;
    for (const [line, c] of A.bag) {
      const d = B.bag.get(line);
      if (d) common += Math.min(c, d);
    }
    return (2 * common) / (A.n + B.n);
  }

  async function rankBySimilarity(row) {
    row.scores = null;
    row.ambiguous = false;
    if (!row.isText || !row.options || row.options.length < 2) return;

    const candidates = [];
    for (const p of row.options) {
      if (!(await exists(p))) continue;
      const info = await fsx().stat(p);
      if (info && info.size > MAX_SIZE) continue;
      candidates.push(p);
    }
    if (candidates.length < 2) return;

    const incoming = await incomingText(row);
    if (incoming == null) return;

    const scores = new Map();
    for (const p of candidates) {
      try {
        const buffer = ex()?.isDirty?.(p) ? bufferOf(p) : null;
        scores.set(p, similarity(incoming, buffer ?? (await fsx().readText(p))));
      } catch (_) {}
    }
    if (scores.size < 2) return;

    const scored = row.options.filter((p) => scores.has(p)).sort((a, b) => scores.get(b) - scores.get(a));
    const rest = row.options.filter((p) => !scores.has(p));
    row.options = [...scored, ...rest];
    row.choice = scored[0];
    row.scores = scores;

    const top = scores.get(scored[0]);
    const next = scores.get(scored[1]);
    row.ambiguous = top - next < 0.1 || top < 0.25;
    row.matchCount = scored.length;
  }

  function optionLabel(row, target, root) {
    const score = row.scores?.get(target);
    return relOf(target, root) + (score == null ? "" : "  ·  " + Math.round(score * 100) + "% match");
  }

  const CODE_RE = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|astro)$/i;
  const STYLE_RE = /\.(css|scss|sass|less)$/i;
  const HTML_RE = /\.html?$/i;
  const LOCAL_EXTS = ["", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".json", ".vue", ".svelte", ".astro", ".css", ".scss", ".sass", ".less"];
  const NODE_BUILTINS = new Set(("assert async_hooks buffer child_process cluster console constants crypto dgram " +
    "diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process " +
    "punycode querystring readline repl stream string_decoder sys test timers tls trace_events tty url util v8 vm " +
    "wasi worker_threads zlib").split(" "));

  const keyOf = (p) => {
    const s = String(p).replace(/\\/g, "/");
    return IS_WIN ? s.toLowerCase() : s;
  };

  function stripComments(text) {
    return String(text).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  }

  function importsOf(text, file) {
    const out = new Set();
    const add = (s) => { if (s && s.trim()) out.add(s.trim()); };
    const run = (re, src) => { let m; while ((m = re.exec(src))) add(m[1]); };
    if (CODE_RE.test(file)) {
      const src = stripComments(text);
      run(/\bimport\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?["']([^"'\n]+)["']/g, src);
      run(/\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*(?:as\s+[\w$]+\s+)?from\s+["']([^"'\n]+)["']/g, src);
      run(/\brequire\(\s*["']([^"'\n]+)["']\s*\)/g, src);
      run(/\bimport\(\s*["']([^"'\n]+)["']\s*\)/g, src);
    } else if (STYLE_RE.test(file)) {
      run(/@import\s+(?:url\()?\s*["']([^"')]+)["']/g, String(text).replace(/\/\*[\s\S]*?\*\//g, ""));
    } else if (HTML_RE.test(file)) {
      run(/<(?:script|img|link|source)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"'#?]+)/gi, String(text).replace(/<!--[\s\S]*?-->/g, ""));
    }
    return [...out];
  }

  function specKind(spec, file, topDirs) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith("//")) return "skip";
    if (HTML_RE.test(file)) return spec.startsWith("/") ? "root" : "local";
    if (STYLE_RE.test(file)) {
      if (spec.startsWith("~")) return "package";
      if (spec.startsWith("/")) return "skip";
      return /\.[a-z0-9]+$/i.test(spec) || spec.startsWith(".") ? "local" : "package";
    }
    if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") return "local";
    if (/^[/@~#$]\/?/.test(spec) && !/^@[\w.-]+\/[\w.-]/.test(spec)) return "skip";
    if (topDirs.has(spec.split("/")[0])) return "skip";
    return "package";
  }

  function resolvePath(dir, rel) {
    let cur = trimPath(dir);
    for (const part of String(rel).split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        const up = fsx().dirName(cur);
        if (up) cur = up;
        continue;
      }
      cur = fsx().joinPath(cur, part);
    }
    return cur;
  }

  async function localExists(base, provided) {
    for (const ext of LOCAL_EXTS) {
      const direct = base + ext;
      if (provided.has(keyOf(direct)) || (await exists(direct))) return true;
      if (!ext) continue;
      const index = fsx().joinPath(base, "index" + ext);
      if (provided.has(keyOf(index)) || (await exists(index))) return true;
    }
    return false;
  }

  const pkgOf = (spec) => {
    const s = spec.replace(/^~/, "");
    const parts = s.split("/");
    return s.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  };

  const manifests = new Map();

  async function manifestFor(dir, root) {
    let cur = trimPath(dir);
    const top = trimPath(root);
    const walked = [];
    while (cur && cur.length >= top.length) {
      if (manifests.has(cur)) { const m = manifests.get(cur); walked.forEach((w) => manifests.set(w, m)); return m; }
      walked.push(cur);
      const file = fsx().joinPath(cur, "package.json");
      if (await exists(file)) {
        let json = null;
        try { json = JSON.parse(await fsx().readText(file)); } catch (_) {}
        const deps = new Set(Object.keys({
          ...(json?.dependencies || {}), ...(json?.devDependencies || {}),
          ...(json?.peerDependencies || {}), ...(json?.optionalDependencies || {}),
        }));
        let pm = "npm";
        for (const base of [cur, top]) {
          if (await exists(fsx().joinPath(base, "pnpm-lock.yaml"))) { pm = "pnpm"; break; }
          if (await exists(fsx().joinPath(base, "yarn.lock"))) { pm = "yarn"; break; }
          if ((await exists(fsx().joinPath(base, "bun.lockb"))) || (await exists(fsx().joinPath(base, "bun.lock")))) { pm = "bun"; break; }
        }
        const m = { dir: cur, deps, pm, name: json?.name || "" };
        walked.forEach((w) => manifests.set(w, m));
        return m;
      }
      const up = fsx().dirName(cur);
      if (!up || up === cur) break;
      cur = up;
    }
    walked.forEach((w) => manifests.set(w, null));
    return null;
  }

  async function installed(m, pkg, root) {
    const parts = pkg.split("/");
    for (const base of [m.dir, trimPath(root)]) {
      if (await exists(parts.reduce((acc, p) => fsx().joinPath(acc, p), fsx().joinPath(base, "node_modules")))) return true;
    }
    return false;
  }

  async function analyzeImports(row, provided, root, topDirs) {
    row.missing = [];
    row.needs = [];
    if (!row.isText || row.noProject || !row.picked || row.status === "same" || !row.status) return;
    const file = fsx().baseName(row.choice);
    if (!CODE_RE.test(file) && !STYLE_RE.test(file) && !HTML_RE.test(file)) return;
    const text = await incomingText(row);
    if (text == null) return;

    const dir = fsx().dirName(row.choice);
    for (const spec of importsOf(text, file).slice(0, 200)) {
      const kind = specKind(spec, file, topDirs);
      if (kind === "local" || kind === "root") {
        const clean = spec.split(/[?#]/)[0];
        let ok;
        if (kind === "root") {
          ok = (await localExists(resolvePath(root, clean), provided)) ||
               (await localExists(resolvePath(fsx().joinPath(trimPath(root), "public"), clean), provided));
        } else {
          ok = await localExists(resolvePath(dir, clean), provided);
        }
        if (!ok && !row.missing.includes(spec)) row.missing.push(spec);
      } else if (kind === "package") {
        const pkg = pkgOf(spec);
        if (!pkg || NODE_BUILTINS.has(pkg)) continue;
        const m = await manifestFor(dir, root);
        if (!m || m.deps.has(pkg) || m.name === pkg) continue;
        if (await installed(m, pkg, root)) continue;
        if (!row.needs.some((n) => n.name === pkg)) row.needs.push({ name: pkg, dir: m.dir, pm: m.pm });
      }
    }
  }

  function lineDelta(current, incoming) {
    const count = (t) => {
      const map = new Map();
      for (const raw of String(t).replace(/\r\n/g, "\n").split("\n")) {
        const k = raw.replace(/\s+$/, "");
        if (k) map.set(k, (map.get(k) || 0) + 1);
      }
      return map;
    };
    const a = count(current);
    const b = count(incoming);
    let add = 0, del = 0;
    for (const [k, n] of b) add += Math.max(0, n - (a.get(k) || 0));
    for (const [k, n] of a) del += Math.max(0, n - (b.get(k) || 0));
    return { add, del };
  }

  async function deltaOf(row) {
    if (!row.isText || row.noProject || row.status === "same") return null;
    const incoming = await incomingText(row);
    if (incoming == null) return null;
    if (row.status === "new") return { add: countLines(incoming), del: 0 };
    let current = row.dirty ? bufferOf(row.choice) : null;
    if (current == null) {
      try { current = await fsx().readText(row.choice); } catch (_) { return null; }
    }
    return lineDelta(current, shape(incoming, current, newEol()));
  }

  let checkTicket = 0;
  let checkTimer = 0;

  function scheduleChecks() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(runChecks, 150);
  }

  async function runChecks() {
    if (!open) return;
    const my = ++checkTicket;
    const dialog = open;
    const root = dialog.root;
    if (!root) return;

    let topDirs = dialog.topDirs;
    if (!topDirs) {
      topDirs = new Set();
      try {
        for (const e of await fsx().readDir(root)) if (e.isDirectory) topDirs.add(e.name);
      } catch (_) {}
      dialog.topDirs = topDirs;
    }

    const rows = dialog.rows.filter((r) => !r.noProject);
    const provided = new Set(rows.filter((r) => r.picked).map((r) => keyOf(r.choice)));
    for (const row of rows) {
      await analyzeImports(row, provided, root, topDirs);
      if (my !== checkTicket || open !== dialog) return;
      paintNote(row);
    }
    await paintBanner(dialog);
  }

  function paintNote(row) {
    const note = row.noteEl;
    if (!note) return;
    const missing = row.picked ? row.missing || [] : [];
    note.style.display = missing.length ? "" : "none";
    note.textContent = missing.length
      ? "Imports not found in the project: " + missing.slice(0, 4).join(", ") + (missing.length > 4 ? ` and ${missing.length - 4} more` : "")
      : "";
    setTip(note, missing.length ? missing.join("\n") : "");
  }

  async function guessProject(rows, root) {
    const current = keyOf(trimPath(root));
    const recents = (window.app.recentProjects?.() || []).filter((p) => keyOf(trimPath(p)) !== current).slice(0, 8);
    let best = null;
    for (const project of recents) {
      if (!(await exists(project))) continue;
      let hits = 0;
      const sample = rows.slice(0, 30);
      for (const row of sample) {
        const rel = row.zip ? row.rel : row.name;
        if ((await exists(joinRel(project, rel))) || (!row.zip && (await exists(joinRel(project, "src/" + rel))))) hits++;
      }
      if (hits && hits / sample.length >= 0.5 && (!best || hits > best.hits)) best = { path: trimPath(project), hits };
    }
    return best;
  }

  async function switchProject(path) {
    const dialog = open;
    if (!dialog) return;
    const files = new Map();
    for (const r of dialog.rows) for (const d of r.downloads || []) files.set(d.path, d);
    dialog.close();
    await removeStages([...dialog.stages]);
    await window.app.openFolder?.(path);
    if (keyOf(trimPath(ex()?.root?.() || "")) !== keyOf(trimPath(path))) return;
    for (const f of files.values()) if (await exists(f.path)) pending.set(f.path, f);
    await flush();
  }

  async function installPackages(group, button) {
    const verb = { npm: "npm install", pnpm: "pnpm add", yarn: "yarn add", bun: "bun add" }[group.pm] || "npm install";
    const line = verb + " " + group.names.join(" ");
    button.disabled = true;
    button.textContent = "Installing…";
    try {
      const run = window.app.runCommandSession || window.app.runCommand;
      const session = await run?.(line, { cwd: group.dir });
      if (session?.done) await session.done;
    } catch (err) {
      console.error("[Cooper] install failed:", err);
    }
    manifests.clear();
    scheduleChecks();
  }

  async function paintBanner(dialog) {
    const banner = dialog.banner;
    if (!banner) return;
    const rows = dialog.rows.filter((r) => !r.noProject);
    const items = [];

    const groups = new Map();
    for (const row of rows) {
      if (!row.picked) continue;
      for (const n of row.needs || []) {
        const key = n.dir + "|" + n.pm;
        if (!groups.has(key)) groups.set(key, { dir: n.dir, pm: n.pm, names: [] });
        const g = groups.get(key);
        if (!g.names.includes(n.name)) g.names.push(n.name);
      }
    }
    for (const g of groups.values()) {
      const rel = relOf(g.dir, dialog.root);
      items.push({
        text: "Needs packages that are not installed: " + g.names.join(", ") + (rel && rel !== g.dir ? "  (in " + rel + ")" : ""),
        action: "Install",
        run: (btn) => installPackages(g, btn),
      });
    }

    const assessed = rows.length && rows.every((r) => r.status);
    if (assessed && rows.every((r) => r.status === "new") && (rows.length >= 2 || rows.some((r) => r.zip))) {
      if (dialog.guess === undefined) dialog.guess = await guessProject(rows, dialog.root);
      if (open !== dialog) return;
      const name = fsx().baseName(trimPath(dialog.root));
      const other = dialog.guess;
      items.push({
        text: `None of these files exist in "${name}". Is the right project open?` +
          (other ? `  They match "${fsx().baseName(other.path)}".` : ""),
        action: other ? "Switch to " + fsx().baseName(other.path) : "",
        run: other ? () => switchProject(other.path) : null,
      });
    }

    banner.replaceChildren();
    banner.style.display = items.length ? "" : "none";
    for (const item of items) {
      const line = document.createElement("div");
      line.className = "inbox-alert";
      const text = document.createElement("span");
      text.textContent = item.text;
      line.appendChild(text);
      if (item.action && item.run) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "modal-btn primary";
        btn.textContent = item.action;
        btn.addEventListener("click", () => item.run(btn));
        line.appendChild(btn);
      }
      banner.appendChild(line);
    }
  }

  async function makeRow(group, root) {
    const file = group.newest;
    const variants = nameVariants(file.name);
    const base = {
      key: group.key,
      zip: null,
      stage: "",
      source: file.path,
      size: file.size || 0,
      time: file.time || Date.now(),
      extras: group.older.slice(),
      downloads: [group.newest, ...group.older],
      picked: true,
      touched: false,
      status: "",
      dirty: false,
      isText: kindOf(variants[0]) === "text",
      text: undefined,
    };
    if (!root) return { ...base, name: variants[0], options: [], choice: file.path, noProject: true };

    const found = await findTargets(variants, root);
    const fallback = fsx().joinPath(trimPath(root), found.name);
    const options = found.hits.slice();
    if (!options.some((p) => same(p, fallback))) options.push(fallback);
    const active = ex()?.active?.();
    if (!found.hits.length && active && ex()?.isUnder?.(active, root)) {
      const near = fsx().joinPath(fsx().dirName(active), found.name);
      if (!options.some((p) => same(p, near))) options.push(near);
    }
    const row = { ...base, name: found.name, options, choice: options[0], noProject: false };
    await rankBySimilarity(row);
    return row;
  }

  function safeParts(name) {
    const parts = String(name).replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
    if (!parts.length) return null;
    if (parts.some((p) => p === ".." || /^[a-zA-Z]:$/.test(p) || /[<>:"|?*\u0000-\u001f]/.test(p))) return null;
    const heavy = window.app.HEAVY_FOLDERS || [];
    if (parts.some((p, i) => JUNK.test(p) || (i < parts.length - 1 && heavy.includes(p)))) return null;
    return parts;
  }

  async function entryTargets(parts, root, byName) {
    const rel = parts.join("/");
    const low = rel.toLowerCase();
    const leaf = parts[parts.length - 1].toLowerCase();
    const hits = [];
    for (const f of byName.get(leaf) || []) {
      const r = String(f.rel).replace(/\\/g, "/");
      if (r === rel || r.endsWith("/" + rel)) hits.push(f.path);
      else if (r.toLowerCase() === low || r.toLowerCase().endsWith("/" + low)) hits.push(f.path);
    }
    const direct = joinRel(root, rel);
    if (!hits.some((h) => same(h, direct)) && (await exists(direct))) hits.unshift(direct);
    return rank(hits);
  }

  async function zipRows(group, root) {
    const zip = group.newest;
    const zipName = cleanName(zip.name);
    const lib = window.fflate;
    if (!lib?.unzipSync) {
      toast("ZIP support is missing (src/vendor/fflate)", "err", 6000);
      return [];
    }

    let bytes;
    try {
      bytes = await TA().fs.readFile(zip.path);
    } catch (err) {
      console.error("[Cooper] zip read failed:", zip.path, err);
      toast("Could not read " + zipName, "err");
      return [];
    }

    let count = 0, total = 0, tooMany = false;
    let files;
    try {
      files = lib.unzipSync(bytes, {
        filter: (f) => {
          if (f.name.endsWith("/") || !safeParts(f.name)) return false;
          if (f.originalSize > MAX_SIZE) return false;
          if (++count > MAX_ZIP_FILES) { tooMany = true; return false; }
          total += f.originalSize;
          return total <= MAX_ZIP_TOTAL;
        },
      });
    } catch (err) {
      console.error("[Cooper] zip open failed:", zip.path, err);
      toast(zipName + " could not be opened", "err");
      return [];
    }

    const entries = Object.keys(files)
      .map((name) => ({ parts: safeParts(name), data: files[name] }))
      .filter((e) => e.parts);
    if (!entries.length) {
      toast(zipName + " has nothing to import", "info");
      return [];
    }
    if (tooMany) toast(zipName + ": only the first " + MAX_ZIP_FILES + " files are listed", "warn", 6000);

    const byName = new Map();
    for (const f of projectIndex()) {
      const k = String(f.name).toLowerCase();
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(f);
    }

    const first = entries[0].parts[0];
    const top = entries.every((e) => e.parts.length > 1 && e.parts[0] === first) ? first : null;
    let strip = false;
    if (top) {
      let keep = 0, cut = 0;
      for (const e of entries) {
        if ((await entryTargets(e.parts, root, byName)).length) keep++;
        if ((await entryTargets(e.parts.slice(1), root, byName)).length) cut++;
      }
      strip = cut > keep || (cut === keep && !(await exists(fsx().joinPath(trimPath(root), top))));
    }

    const store = await backupStore();
    if (!store) {
      toast("No place to unpack " + zipName, "err");
      return [];
    }
    const stage = fsx().joinPath(fsx().joinPath(store, "staging"), Date.now().toString(36) + Math.random().toString(36).slice(2, 6));

    const rows = [];
    for (const e of entries) {
      const parts = strip ? e.parts.slice(1) : e.parts;
      if (!parts.length) continue;
      const rel = parts.join("/");
      const staged = joinRel(stage, e.parts.join("/"));
      try {
        await fsx().mkdir(fsx().dirName(staged));
        await TA().fs.writeFile(staged, e.data);
      } catch (err) {
        console.error("[Cooper] unpack failed:", rel, err);
        continue;
      }
      const hits = await entryTargets(parts, root, byName);
      const leaf = parts[parts.length - 1];
      rows.push({
        key: zip.path + "::" + rel,
        zip: zip.path,
        downloads: [zip, ...group.older],
        zipName,
        zipOlder: group.older.slice(),
        stage,
        source: staged,
        name: rel,
        rel,
        matched: hits.length > 0,
        options: hits,
        choice: hits[0] || "",
        size: e.data.length,
        time: zip.time || Date.now(),
        extras: [],
        picked: true,
        touched: false,
        status: "",
        dirty: false,
        isText: kindOf(leaf) === "text" && !hasNul(e.data),
        text: undefined,
        noProject: false,
      });
    }

    for (const r of rows) {
      if (r.matched && r.options.length > 1) await rankBySimilarity(r);
    }

    const votes = new Map();
    for (const r of rows) {
      if (!r.matched) continue;
      const t = relOf(r.choice, root);
      const p = t === r.rel ? "" : t.endsWith("/" + r.rel) ? t.slice(0, t.length - r.rel.length) : null;
      if (p !== null) votes.set(p, (votes.get(p) || 0) + 1);
    }
    let prefix = "", best = 0;
    for (const [p, n] of votes) if (n > best) { prefix = p; best = n; }

    for (const r of rows) {
      const plain = joinRel(root, r.rel);
      if (r.matched) {
        if (!r.options.some((o) => same(o, plain))) r.options.push(plain);
        continue;
      }
      const guess = joinRel(root, prefix + r.rel);
      r.options = [guess];
      if (!same(plain, guess)) r.options.push(plain);
      r.choice = guess;
    }
    return rows;
  }

  function setTip(el, text) {
    if (!el) return;
    if (text) el.title = text;
    else {
      el.removeAttribute("title");
      delete el.dataset.tip;
    }
  }

  function tagOf(row) {
    if (row.noProject) return ["downloaded", "is-same", ""];
    if (!row.status) return ["…", "is-same", ""];
    if (row.status === "same") return ["same", "is-same", "Identical to the file in the project"];
    if (row.partial) return [row.partial.label, "is-danger", row.partial.tip];
    if (row.status === "new") return ["new", "is-new", ""];
    if (row.ambiguous && !row.confirmed) {
      return [row.matchCount + " matches · check", "is-changed", "Several project files have this name and look alike. Make sure the right one is selected on the right."];
    }
    if (row.dirty) return ["unsaved edits", "is-changed", "Your unsaved edits are backed up and come back with Undo"];
    return ["will change", "is-changed", ""];
  }

  function paintRow(row) {
    if (row.nameEl) {
      const copies = row.extras.length;
      row.nameEl.textContent = row.name + (copies ? "  ·  newest of " + (copies + 1) : "");
      setTip(row.nameEl, copies
        ? row.source + " · older copies are skipped: " + row.extras.map((e) => fsx().baseName(e.path)).join(", ")
        : row.zip ? row.zipName + " › " + row.rel : row.source);
    }
    if (row.tagEl) {
      const [text, cls, tip] = tagOf(row);
      row.tagEl.className = "paste-tag " + cls;
      row.tagEl.textContent = text;
      setTip(row.tagEl, tip);
    }
    if (row.diffEl) row.diffEl.style.display = row.status === "change" && row.isText ? "" : "none";
    if (row.deltaEl) {
      const d = row.delta;
      const show = d && (d.add || d.del) && row.status !== "same";
      row.deltaEl.style.display = show ? "" : "none";
      if (show) {
        row.deltaEl.replaceChildren();
        if (d.add) {
          const a = document.createElement("span");
          a.className = "add";
          a.textContent = "+" + d.add;
          row.deltaEl.appendChild(a);
        }
        if (d.del) {
          const r = document.createElement("span");
          r.className = "del";
          r.textContent = "−" + d.del;
          row.deltaEl.appendChild(r);
        }
        setTip(row.deltaEl, d.add + " lines added, " + d.del + " lines removed");
      }
    }
    if (row.noteEl) paintNote(row);
    if (row.checkEl) row.checkEl.checked = row.picked;
    if (row.sizeEl) row.sizeEl.textContent = human(row.size);
  }

  function mergeInto(row, file) {
    if (holds(row, file.path)) return;
    const incoming = { path: file.path, name: file.name, size: file.size || 0, time: file.time || Date.now() };
    if (incoming.time >= (row.time || 0)) {
      row.extras.push({ path: row.source, name: fsx().baseName(row.source), size: row.size, time: row.time });
      row.source = incoming.path;
      row.size = incoming.size;
      row.time = incoming.time;
      row.text = undefined;
      row.isText = kindOf(row.name) === "text";
      if (row.noProject) row.choice = incoming.path;
      row.status = "";
      row.checked = false;
      paintRow(row);
      if (!row.noProject && !row.confirmed) {
        rankBySimilarity(row).then(() => { fillOptions(row); paintRow(row); assess(row); });
      } else {
        assess(row);
      }
    } else {
      row.extras.push(incoming);
      paintRow(row);
    }
  }

  const holds = (row, path) => row.source === path || row.extras.some((e) => e.path === path);

  function languageOf(path) {
    const name = fsx().baseName(path).toLowerCase();
    const langs = window.monaco?.languages?.getLanguages?.() || [];
    for (const l of langs) if ((l.filenames || []).some((f) => f.toLowerCase() === name)) return l.id;
    const dot = name.lastIndexOf(".");
    const ext = dot >= 0 ? name.slice(dot) : "";
    for (const l of langs) if (ext && (l.extensions || []).includes(ext)) return l.id;
    return "plaintext";
  }

  async function showDiff(row) {
    if (!window.monaco?.editor) return;
    const incoming = await incomingText(row);
    if (incoming == null) { toast("This file can't be compared as text", "info"); return; }

    let current = row.dirty ? bufferOf(row.choice) : null;
    if (current == null) {
      try { current = await fsx().readText(row.choice); }
      catch (_) { toast("Could not read the project file", "err"); return; }
    }
    const next = shape(incoming, current, newEol());

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay center";
    const box = document.createElement("div");
    box.className = "modal-box";
    box.style.cssText = "width:min(1200px,94vw);max-width:94vw;height:80vh;display:flex;flex-direction:column;";

    const head = document.createElement("div");
    head.className = "modal-header";
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;";
    const title = document.createElement("span");
    title.textContent = relOf(row.choice, ex()?.root?.() || "") + "  ·  project (left) ⟷ download (right)";
    const x = document.createElement("button");
    x.type = "button";
    x.className = "panel-close";
    x.title = "Close (Esc)";
    x.innerHTML = window.Icons?.svg("x", 13) || "×";
    head.append(title, x);

    const host = document.createElement("div");
    host.style.cssText = "flex:1;min-height:0;";
    box.append(head, host);
    overlay.appendChild(box);
    (document.querySelector(".app-shell") || document.body).appendChild(overlay);

    const lang = languageOf(row.choice);
    const left = monaco.editor.createModel(current, lang);
    const right = monaco.editor.createModel(next, lang);
    const cfg = window.app.config || {};
    const view = monaco.editor.createDiffEditor(host, {
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      renderSideBySide: true,
      ignoreTrimWhitespace: false,
      renderOverviewRuler: true,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
      fontSize: cfg.fontSize || 13,
      fontFamily: cfg.fontFamily,
    });
    view.setModel({ original: left, modified: right });

    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    const close = () => {
      document.removeEventListener("keydown", onKey, true);
      view.setModel(null);
      view.dispose();
      left.dispose();
      right.dispose();
      overlay.remove();
    };
    document.addEventListener("keydown", onKey, true);
    x.addEventListener("click", close);
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
  }

  function rowElement(row, root) {
    const line = document.createElement("div");
    line.className = "paste-row inbox-row";
    if (row.zip) line.style.paddingLeft = "24px";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = row.picked;
    check.addEventListener("change", () => {
      row.picked = check.checked;
      row.touched = true;
      open?.refresh();
    });

    const name = document.createElement("span");
    name.className = "paste-path";

    const tag = document.createElement("span");

    const diff = document.createElement("button");
    diff.type = "button";
    diff.className = "panel-close inbox-diff";
    diff.title = "Compare with the project file";
    diff.innerHTML = window.Icons?.svg("diff", 13) || "±";
    diff.style.display = "none";
    diff.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      showDiff(row);
    });

    let where;
    if (row.noProject) {
      where = document.createElement("span");
      where.className = "clean-size inbox-target";
      where.textContent = "open in editor";
    } else {
      where = document.createElement("select");
      where.className = "themed-input inbox-target";
      for (const target of row.options) {
        const opt = document.createElement("option");
        opt.value = target;
        opt.textContent = optionLabel(row, target, root);
        where.appendChild(opt);
      }
      const pick = document.createElement("option");
      pick.value = PICK;
      pick.textContent = "Choose folder…";
      where.appendChild(pick);
      where.value = row.choice;
      row.selectEl = where;
      where.addEventListener("change", async () => {
        if (where.value === PICK) {
          where.value = row.choice;
          where.dispatchEvent(new Event("cooper:sync"));
          const folder = await pickFolder(fsx().dirName(row.choice) || root, "Choose a folder for " + fsx().baseName(row.choice), root);
          if (!folder) return;
          retarget(row, fsx().joinPath(folder, fsx().baseName(row.choice)), root);
          return;
        }
        row.choice = where.value;
        row.confirmed = true;
        row.status = "";
        row.checked = false;
        paintRow(row);
        assess(row);
      });
    }

    const size = document.createElement("span");
    size.className = "clean-size";

    const delta = document.createElement("span");
    delta.className = "inbox-delta";
    delta.style.display = "none";

    const note = document.createElement("div");
    note.className = "inbox-note";
    note.style.display = "none";

    line.append(check, name, tag, delta, diff, where, size);
    if (where.tagName === "SELECT") window.ui.enhanceSelect?.(where);
    row.lineEl = line;
    row.nameEl = name;
    row.tagEl = tag;
    row.deltaEl = delta;
    row.noteEl = note;
    row.diffEl = diff;
    row.checkEl = check;
    row.sizeEl = size;
    paintRow(row);

    const frag = document.createDocumentFragment();
    frag.append(line, note);
    return frag;
  }

  async function pickFolder(start, title, root) {
    try {
      const picked = await TA()?.dialog?.open?.({ directory: true, multiple: false, title, defaultPath: start || root });
      if (!picked || Array.isArray(picked)) return "";
      const folder = trimPath(picked);
      if (!ex()?.isUnder?.(folder, root)) {
        toast("Choose a folder inside the project", "warn");
        return "";
      }
      return folder;
    } catch (err) {
      console.error("[Cooper] folder pick failed:", err);
      return "";
    }
  }

  function fillOptions(row) {
    const where = row.selectEl;
    if (!where) return;
    const root = open?.root || ex()?.root?.() || "";
    const pick = where.querySelector(`option[value="${PICK}"]`);
    for (const o of Array.from(where.options)) if (o !== pick) o.remove();
    for (const target of row.options) {
      const opt = document.createElement("option");
      opt.value = target;
      opt.textContent = optionLabel(row, target, root);
      where.insertBefore(opt, pick);
    }
    where.value = row.choice;
    where.dispatchEvent(new Event("cooper:sync"));
  }

  function retarget(row, target, root) {
    const where = row.selectEl;
    if (!row.options.some((o) => same(o, target))) {
      row.options.push(target);
      if (where) {
        const opt = document.createElement("option");
        opt.value = target;
        opt.textContent = optionLabel(row, target, root);
        where.insertBefore(opt, where.lastElementChild);
      }
    }
    const exact = row.options.find((o) => same(o, target)) || target;
    row.choice = exact;
    row.confirmed = true;
    if (where) {
      where.value = exact;
      where.dispatchEvent(new Event("cooper:sync"));
    }
    row.status = "";
    row.checked = false;
    paintRow(row);
    assess(row);
  }

  function zipHeader(first, members) {
    const line = document.createElement("div");
    line.className = "paste-row inbox-row";
    line.style.cursor = "default";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = true;
    check.title = "Select all files in this zip";
    check.addEventListener("change", () => {
      for (const r of members) {
        r.picked = check.checked;
        r.touched = true;
        paintRow(r);
      }
      open?.refresh();
    });

    const name = document.createElement("span");
    name.className = "paste-path";
    name.textContent = first.zipName + "  ·  " + members.length + (members.length === 1 ? " file" : " files") +
      (first.zipOlder.length ? "  ·  newest of " + (first.zipOlder.length + 1) : "");

    const tag = document.createElement("span");
    tag.className = "paste-tag is-same";
    tag.textContent = "zip";

    const place = document.createElement("button");
    place.type = "button";
    place.className = "panel-close inbox-diff";
    place.title = "Unpack into a folder…";
    place.innerHTML = window.Icons?.svg("folder-open", 13) || "…";
    place.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const root = open?.root || ex()?.root?.();
      if (!root) return;
      const folder = await pickFolder(root, "Unpack " + first.zipName + " into…", root);
      if (!folder) return;
      for (const r of members) retarget(r, joinRel(folder, r.rel), root);
    });

    line.append(check, name, tag, place);
    return line;
  }

  async function removeStages(stages) {
    for (const s of stages) {
      try { if (await exists(s)) await fsx().remove(s, true); } catch (_) {}
    }
  }

  async function flush() {
    const queued = Array.from(pending.values());
    pending.clear();
    const files = [];
    for (const f of queued) {
      if ((quiet.get(f.path) || 0) > Date.now()) continue;
      if (await exists(f.path)) files.push(f);
    }
    if (!files.length) return;

    const root = ex()?.root?.() || "";
    files.sort((a, b) => (a.time || 0) - (b.time || 0));

    const groups = new Map();
    for (const f of files) {
      const key = nameVariants(f.name)[0];
      const g = groups.get(key);
      if (!g) groups.set(key, { key, newest: f, older: [] });
      else if ((f.time || 0) >= (g.newest.time || 0)) { g.older.push(g.newest); g.newest = f; }
      else g.older.push(f);
    }

    const fresh = [];
    for (const g of groups.values()) {
      const kind = kindOf(g.key);

      if (kind === "zip") {
        if (!root) { toast(cleanName(g.newest.name) + " downloaded · open a folder to import it", "info", 6000); continue; }
        fresh.push(...(await zipRows(g, root)));
        continue;
      }

      if (open) {
        const twin = open.rows.find((r) => !r.zip && r.key === g.key);
        if (twin) {
          for (const f of [...g.older, g.newest]) mergeInto(twin, f);
          continue;
        }
      }

      if (kind === "other") {
        if (!root) continue;
        const found = await findTargets(nameVariants(g.newest.name), root);
        if (!found.hits.length) continue;
      }

      fresh.push(await makeRow(g, root));
    }

    if (!fresh.length) return;
    if (open) open.add(fresh);
    else showInbox(fresh, root);
    for (const r of fresh) assess(r);
  }

  function showInbox(rows, root) {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay center inbox-modal";

    const box = document.createElement("div");
    box.className = "modal-box paste-box";

    const head = document.createElement("div");
    head.className = "modal-header";

    const heading = document.createElement("span");
    heading.textContent = "Downloaded files";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "panel-close inbox-close";
    closeBtn.title = "Close";
    closeBtn.innerHTML = window.Icons?.svg("x", 13) || "×";

    head.append(heading, closeBtn);

    const body = document.createElement("div");
    body.className = "modal-body paste-body";

    const list = document.createElement("div");
    list.className = "paste-list";
    list.style.maxHeight = "min(52vh, 460px)";
    const banner = document.createElement("div");
    banner.className = "inbox-banner";
    banner.style.display = "none";
    body.append(banner, list);
    manifests.clear();

    const foot = document.createElement("div");
    foot.className = "modal-footer";

    const note = document.createElement("span");
    note.className = "clean-total";

    const later = document.createElement("button");
    later.className = "modal-btn";
    later.textContent = "Not now";

    const go = document.createElement("button");
    go.className = "modal-btn primary";
    go.textContent = "Move";

    foot.append(note, later, go);
    box.append(head, body, foot);
    overlay.appendChild(box);
    document.querySelector(".app-shell")?.appendChild(overlay);

    const before = document.activeElement;
    box.tabIndex = -1;
    box.style.outline = "none";
    try { before?.blur?.(); } catch (_) {}
    box.focus({ preventScroll: true });

    const stages = new Set();

    const refresh = () => {
      if (!open) return;
      const picked = open.rows.filter((r) => r.picked);
      note.textContent = picked.length + " / " + open.rows.length + " files";
      go.disabled = !picked.length;
      go.textContent = picked.length && picked.every((r) => r.noProject) ? "Open" : "Move";
      scheduleChecks();
    };

    const add = (fresh) => {
      const seen = new Set();
      for (const row of fresh) {
        if (row.stage) stages.add(row.stage);
        if (row.zip && !seen.has(row.zip)) {
          seen.add(row.zip);
          list.appendChild(zipHeader(row, fresh.filter((r) => r.zip === row.zip)));
        }
        open.rows.push(row);
        list.appendChild(rowElement(row, root));
      }
      refresh();
    };

    open = { overlay, list, rows: [], refresh, add, root, banner, stages };
    add(rows);

    const close = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
      open = null;
      if (before && before.isConnected && before !== document.body) {
        try { before.focus({ preventScroll: true }); } catch (_) {}
      } else {
        window.editor?.focus?.();
      }
    };
    open.close = close;
    const onKey = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      close();
      removeStages([...stages]);
    };
    document.addEventListener("keydown", onKey);

    later.addEventListener("click", () => { close(); removeStages([...stages]); });
    closeBtn.addEventListener("click", () => { close(); removeStages([...stages]); });

    go.addEventListener("click", async () => {
      const all = open.rows.slice();
      const picked = all.filter((r) => r.picked);
      close();

      let done = 0, failed = 0;
      for (const row of picked.filter((r) => r.noProject)) {
        try { await window.app.openFile?.(row.source); done++; }
        catch (err) { failed++; console.error("[Cooper] open failed:", row.source, err); }
      }

      const toProject = picked.filter((r) => !r.noProject);
      if (toProject.length) {
        const res = await importRows(toProject, root, all);
        done += res.done;
        failed += res.failed;
        await window.app.refreshExplorer?.();
        const first = res.written[0];
        if (first) await window.app.openFile?.(first);
      }
      await removeStages([...stages]);

      const undoable = toProject.length > 0 && undoList(root).length > 0;
      toast(
        done + (done === 1 ? " file" : " files") + (toProject.length ? " moved into the project" : " opened") +
        (failed ? " · " + failed + " failed" : "") +
        (undoable ? " · press Undo to go back" : ""),
        failed ? "warn" : "ok",
        7000
      );
    });
  }

  async function backupStore() {
    let base = "";
    try { base = await TA()?.path?.appLocalDataDir?.(); } catch (_) {}
    if (!base) { try { base = await TA()?.path?.appDataDir?.(); } catch (_) {} }
    if (!base) { try { base = await TA()?.path?.tempDir?.(); } catch (_) {} }
    return base ? fsx().joinPath(trimPath(base), "import-backups") : "";
  }

  function undoList(root) {
    if (!root) return [];
    try {
      const list = JSON.parse(localStorage.getItem(UNDO_KEY + root) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  }

  function redoList(root) {
    if (!root) return [];
    try {
      const list = JSON.parse(localStorage.getItem(REDO_KEY + root) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  }

  function saveRedoList(root, list) {
    try {
      if (list.length) localStorage.setItem(REDO_KEY + root, JSON.stringify(list));
      else localStorage.removeItem(REDO_KEY + root);
    } catch (_) {}
    paintRevert();
  }

  async function clearRedo(root) {
    const list = redoList(root);
    if (!list.length) return;
    for (const b of list) await dropBatch(b);
    saveRedoList(root, []);
  }

  function saveUndoList(root, list) {
    try {
      if (list.length) localStorage.setItem(UNDO_KEY + root, JSON.stringify(list));
      else localStorage.removeItem(UNDO_KEY + root);
    } catch (_) {}
    paintRevert();
  }

  async function dropBatch(batch) {
    if (!batch?.dir) return;
    try { if (await fsx().exists(batch.dir)) await fsx().remove(batch.dir, true); } catch (_) {}
  }

  async function pushUndo(root, batch) {
    const list = undoList(root);
    list.push(batch);
    while (list.length > UNDO_MAX) await dropBatch(list.shift());
    saveUndoList(root, list);
  }

  async function ensureDir(dir) {
    const made = [];
    let cur = dir;
    while (cur) {
      let there = false;
      try { there = await fsx().exists(cur); } catch (_) {}
      if (there) break;
      made.push(cur);
      const up = fsx().dirName(cur);
      if (!up || up === cur) break;
      cur = up;
    }
    if (made.length) await fsx().mkdir(dir);
    return made;
  }

  function ago(time) {
    const s = Math.max(0, Math.round((Date.now() - time) / 1000));
    if (s < 60) return "a moment ago";
    const m = Math.round(s / 60);
    if (m < 60) return m + (m === 1 ? " minute ago" : " minutes ago");
    const h = Math.round(m / 60);
    if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    return new Date(time).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  function paintRevert() {
    window.app.syncUndoButtons?.();
  }

  function markModels() {
    if (!window.monaco?.editor) return;
    for (const m of monaco.editor.getModels()) marks.set(m, m.getAlternativeVersionId());
  }

  const UNDO_REACH = 30 * 60 * 1000;

  window.app.shouldRevertImport = function () {
    const list = undoList(ex()?.root?.());
    if (!list.length) return false;
    if (Date.now() - (list[list.length - 1].time || 0) > UNDO_REACH) return false;
    const model = window.editor?.getModel?.();
    if (!model || !model.canUndo?.()) return true;
    const mark = marks.get(model);
    return mark !== undefined && model.getAlternativeVersionId() === mark;
  };

  window.app.shouldRedoImport = function () {
    if (!redoList(ex()?.root?.()).length) return false;
    const model = window.editor?.getModel?.();
    return !model || !model.canRedo?.();
  };

  window.app.redoImportLabel = function () {
    const list = redoList(ex()?.root?.());
    const last = list[list.length - 1];
    if (!last) return "";
    const n = (last.files || []).length;
    const what = n ? n + (n === 1 ? " file" : " files") : "downloads";
    return "Redo import · " + what + " · " + ago(last.time);
  };

  window.app.revertImportLabel = function () {
    const list = undoList(ex()?.root?.());
    const last = list[list.length - 1];
    if (!last) return "";
    const n = (last.files || []).length;
    const what = n ? n + (n === 1 ? " file" : " files") : "downloads back";
    return "Undo import · " + what + " · " + ago(last.time);
  };

  async function sameSize(a, b) {
    const x = await fsx().stat(a);
    const y = await fsx().stat(b);
    return !x || !y || (x.size ?? -1) === (y.size ?? -2);
  }

  async function takeOut(path, batch, ready) {
    if (!batch.dir) return false;
    try {
      if (!(await exists(path))) return false;
      if (!ready.done) { await fsx().mkdir(batch.dir); ready.done = true; }
      const keep = fsx().joinPath(batch.dir, "dl-" + String(batch.moved.length + 1).padStart(4, "0"));
      await fsx().copyFile(path, keep);
      if (!(await sameSize(path, keep))) throw new Error("copy check failed");
      quiet.set(path, Date.now() + 5000);
      await fsx().remove(path);
      batch.moved.push({ from: path, keep });
      known.delete(path);
      return true;
    } catch (err) {
      console.warn("[Cooper] could not take out of downloads:", path, err);
      return false;
    }
  }

  async function afterWrite(targets, execs) {
    if (!TA()?.shell?.Command) return;
    try {
      if (IS_WIN && targets.length) {
        await TA().shell.Command.create("powershell", [
          "-NoProfile", "-NonInteractive", "-Command",
          "$env:COOPER_PATHS -split \"`n\" | Where-Object { $_ } | ForEach-Object { Unblock-File -LiteralPath $_ -ErrorAction SilentlyContinue }",
        ], { env: { COOPER_PATHS: targets.join("\n") } }).execute();
      } else if (!IS_WIN && execs.length) {
        await TA().shell.Command.create("sh", [
          "-c", 'printf "%s\\n" "$COOPER_PATHS" | while IFS= read -r p; do [ -n "$p" ] && chmod +x -- "$p"; done; true',
        ], { env: { COOPER_PATHS: execs.join("\n") } }).execute();
      }
    } catch (err) {
      console.warn("[Cooper] post-move step failed:", err);
    }
  }

  async function importRows(rows, root, all) {
    const batch = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      time: Date.now(),
      dir: "",
      files: [],
      dirs: [],
      moved: [],
    };
    const store = await backupStore();
    if (store) batch.dir = fsx().joinPath(store, batch.id);
    const ready = { done: false };
    const needStore = async () => {
      if (!batch.dir) throw new Error("no place to keep a backup");
      if (!ready.done) { await fsx().mkdir(batch.dir); ready.done = true; }
    };

    const consumed = new Set();
    const written = [];
    const execs = [];
    let done = 0, failed = 0;

    for (const row of rows) {
      const target = row.choice;
      try {
        if (!target) throw new Error("no target");
        if (!(await exists(row.source))) throw new Error("source is gone");

        const { status, dirty } = await statusOf(row);
        if (status === "same") {
          consumed.add(row);
          done++;
          continue;
        }

        const existed = await exists(target);
        const entry = { target, existed: existed || dirty, backup: "" };
        const buffer = dirty ? bufferOf(target) : null;
        const previous = dirty && existed ? await TA().fs.readFile(target) : null;

        if (entry.existed) {
          await needStore();
          entry.backup = fsx().joinPath(batch.dir, String(batch.files.length + 1).padStart(4, "0") + ".bak");
          if (buffer != null) {
            await fsx().writeText(entry.backup, buffer);
          } else {
            await fsx().copyFile(target, entry.backup);
            if (!(await sameSize(target, entry.backup))) throw new Error("backup check failed");
          }
        } else {
          batch.dirs.push(...(await ensureDir(fsx().dirName(target))));
        }

        const text = await incomingText(row);
        try {
          if (text != null) {
            let ref = null;
            if (existed) { try { ref = await fsx().readText(target); } catch (_) { ref = null; } }
            if (ref == null && buffer != null) ref = buffer;
            const out = shape(text, ref, newEol());
            await fsx().writeText(target, out);
            const info = await fsx().stat(target);
            if (info && info.size !== utf8Size(out)) throw new Error("write check failed");
          } else {
            const bytes = await TA().fs.readFile(row.source);
            await TA().fs.writeFile(target, bytes);
            const info = await fsx().stat(target);
            if (info && info.size !== bytes.length) throw new Error("write check failed");
          }
        } catch (err) {
          try {
            if (previous) await TA().fs.writeFile(target, previous);
            else if (existed && entry.backup) await fsx().copyFile(entry.backup, target);
            else if (await exists(target)) await fsx().remove(target);
          } catch (_) {}
          throw err;
        }

        batch.files.push(entry);
        written.push(target);
        if (!existed && text != null && text.startsWith("#!")) execs.push(target);
        window.app.searchCache?.drop([target]);
        consumed.add(row);
        done++;
      } catch (err) {
        failed++;
        console.error("[Cooper] move failed:", row.name, err);
      }
    }

    for (const row of rows) {
      if (!consumed.has(row) || row.zip) continue;
      await takeOut(row.source, batch, ready);
      for (const old of row.extras || []) await takeOut(old.path, batch, ready);
    }

    const zips = new Map();
    for (const r of all || rows) {
      if (!r.zip) continue;
      if (!zips.has(r.zip)) zips.set(r.zip, { rows: [], older: r.zipOlder || [] });
      zips.get(r.zip).rows.push(r);
    }
    for (const [zipPath, z] of zips) {
      if (!z.rows.every((r) => consumed.has(r) || r.status === "same")) continue;
      if (!z.rows.some((r) => consumed.has(r))) continue;
      await takeOut(zipPath, batch, ready);
      for (const old of z.older) await takeOut(old.path, batch, ready);
    }

    if (written.length) await afterWrite(written, execs);

    if (batch.files.length || batch.moved.length) {
      await clearRedo(root);
      await pushUndo(root, batch);
    } else {
      await dropBatch(batch);
    }

    await ex()?.reload?.(written, { force: true });
    markModels();
    paintRevert();
    return { done, failed, written };
  }

  let reverting = false;

  window.app.revertImport = async function () {
    if (reverting) return;
    reverting = true;
    try { await revertLast(); }
    finally { reverting = false; paintRevert(); }
  };

  window.app.redoImport = async function () {
    if (reverting) return;
    reverting = true;
    try { await redoLast(); }
    finally { reverting = false; paintRevert(); }
  };

  function batchNames(batch) {
    const files = batch.files || [];
    const moved = batch.moved || [];
    const names = [...new Set((files.length ? files.map((f) => f.target) : moved.map((m) => m.from)).map((p) => fsx().baseName(p)))];
    const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
    return { names, shown };
  }

  async function keepCopy(path, copy) {
    const buffer = ex()?.isDirty?.(path) ? bufferOf(path) : null;
    if (buffer != null) { await fsx().writeText(copy, buffer); return true; }
    if (!(await exists(path))) return false;
    await fsx().copyFile(path, copy);
    if (!(await sameSize(path, copy))) throw new Error("copy check failed");
    return true;
  }

  async function revertLast() {
    const root = ex()?.root?.();
    const list = undoList(root);
    const batch = list[list.length - 1];
    if (!batch) { toast("Nothing to undo", "info"); return; }

    const all = batch.files || [];
    const moved = batch.moved || [];
    const kept = [];
    for (const f of all) {
      if (ex()?.isDirty?.(f.target)) { kept.push(f); continue; }
      const info = await fsx().stat(f.target);
      if (info && timeOf(info) > (batch.time || 0) + 60000) kept.push(f);
    }
    const files = all.filter((f) => !kept.includes(f));
    if (!files.length && !moved.length) {
      toast("Every file from that import was changed afterwards, so nothing was undone", "info", 6000);
      return;
    }
    const { names, shown } = batchNames({ ...batch, files });
    const keptNames = kept.map((f) => fsx().baseName(f.target));
    const ok = await window.ui.confirm(
      `Undo the import from ${ago(batch.time)}? ` +
      (files.length ? `${shown} will go back to how ${names.length === 1 ? "it was" : "they were"} before.` : "") +
      (moved.length ? ` The downloaded ${moved.length === 1 ? "file goes" : "files go"} back to the downloads folder.` : "") +
      (keptNames.length ? ` ${keptNames.slice(0, 3).join(", ")}${keptNames.length > 3 ? ` and ${keptNames.length - 3} more` : ""} changed after the import and ${keptNames.length === 1 ? "stays" : "stay"} as ${keptNames.length === 1 ? "it is" : "they are"}.` : "") +
      " You can bring it back with Redo.",
      "Undo import"
    );
    if (!ok) return;

    let canRedo = !!batch.dir;
    if (canRedo) {
      try { if (!(await exists(batch.dir))) await fsx().mkdir(batch.dir); }
      catch (_) { canRedo = false; }
    }

    const touched = [];
    let failed = 0;
    for (let i = files.length - 1; i >= 0; i--) {
      const f = files[i];
      try {
        f.redo = "";
        if (canRedo) {
          const copy = fsx().joinPath(batch.dir, String(i + 1).padStart(4, "0") + ".redo");
          if (await keepCopy(f.target, copy)) f.redo = copy;
        }
        if (f.existed) await fsx().copyFile(f.backup, f.target);
        else if (await exists(f.target)) await fsx().remove(f.target);
        touched.push(f.target);
      } catch (err) {
        failed++;
        console.error("[Cooper] undo failed:", f.target, err);
      }
    }

    const dirs = [...new Set(batch.dirs || [])].sort((a, b) => b.length - a.length);
    for (const d of dirs) {
      try { if (!(await fsx().readDir(d)).length) await fsx().remove(d); } catch (_) {}
    }

    for (const m of moved.slice().reverse()) {
      try {
        if (await exists(m.from)) continue;
        if (!(await exists(fsx().dirName(m.from)))) continue;
        quiet.set(m.from, Date.now() + 8000);
        await fsx().copyFile(m.keep, m.from);
        const info = await fsx().stat(m.from);
        if (info) known.set(m.from, { name: fsx().baseName(m.from), size: info.size ?? 0, stamp: stamp(info) });
      } catch (err) {
        failed++;
        console.error("[Cooper] could not put back:", m.from, err);
      }
    }

    window.app.searchCache?.drop(touched);
    await ex()?.reload?.(touched, { force: true });
    await window.app.refreshExplorer?.();
    markModels();

    if (failed) {
      saveUndoList(root, undoList(root).map((b) => (b.id === batch.id ? batch : b)));
      toast(failed + " item(s) could not be restored · press Undo to try again", "err", 7000);
      return;
    }

    saveUndoList(root, undoList(root).filter((b) => b.id !== batch.id));
    batch.files = files;
    if (canRedo) {
      const redo = redoList(root);
      redo.push(batch);
      saveRedoList(root, redo);
    } else {
      await dropBatch(batch);
    }
    toast(files.length
      ? (names.length === 1 ? names[0] + " is back to the previous version" : names.length + " files are back to the previous version")
      : "Downloads put back", "ok", 5000);
  }

  async function redoLast() {
    const root = ex()?.root?.();
    const list = redoList(root);
    const batch = list[list.length - 1];
    if (!batch) { toast("Nothing to redo", "info"); return; }

    const files = batch.files || [];
    const moved = batch.moved || [];
    const { names, shown } = batchNames(batch);
    const ok = await window.ui.confirm(
      `Redo the import from ${ago(batch.time)}? ` +
      (files.length ? `${shown} will be moved into the project again.` : "The downloads will be taken out again.") +
      (files.length ? " Edits made since the undo will be lost." : ""),
      "Redo import"
    );
    if (!ok) return;

    try { if (!(await exists(batch.dir))) await fsx().mkdir(batch.dir); }
    catch (err) { toast("Redo is not possible anymore", "err"); return; }

    const touched = [];
    const made = [];
    let failed = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const copy = fsx().joinPath(batch.dir, String(i + 1).padStart(4, "0") + ".bak");
        const had = await keepCopy(f.target, copy);
        f.existed = had;
        f.backup = had ? copy : "";
        if (f.redo) {
          if (!had) made.push(...(await ensureDir(fsx().dirName(f.target))));
          await fsx().copyFile(f.redo, f.target);
          if (!(await sameSize(f.redo, f.target))) throw new Error("write check failed");
        } else if (await exists(f.target)) {
          await fsx().remove(f.target);
        }
        touched.push(f.target);
      } catch (err) {
        failed++;
        console.error("[Cooper] redo failed:", f.target, err);
      }
    }
    batch.dirs = [...new Set([...(batch.dirs || []), ...made])];

    for (const m of moved) {
      try {
        if (!(await exists(m.from))) continue;
        if (!(await sameSize(m.from, m.keep))) continue;
        quiet.set(m.from, Date.now() + 5000);
        await fsx().remove(m.from);
        known.delete(m.from);
      } catch (err) {
        failed++;
        console.error("[Cooper] could not take out again:", m.from, err);
      }
    }

    if (touched.length) await afterWrite(touched, []);
    window.app.searchCache?.drop(touched);
    await ex()?.reload?.(touched, { force: true });
    await window.app.refreshExplorer?.();
    markModels();

    saveRedoList(root, redoList(root).filter((b) => b.id !== batch.id));
    const undo = undoList(root);
    undo.push(batch);
    saveUndoList(root, undo);

    if (failed) toast(failed + " item(s) could not be redone · press Undo to go back", "err", 7000);
    else toast(files.length
      ? (names.length === 1 ? names[0] + " is moved in again" : names.length + " files are moved in again")
      : "Downloads taken out again", "ok", 5000);
  }

  let staleCleaned = false;

  async function cleanStaging() {
    if (staleCleaned || open) return;
    staleCleaned = true;
    const store = await backupStore();
    if (store) await removeStages([fsx().joinPath(store, "staging")]);
  }

  async function start() {
    const my = ++gen;
    await halt();
    if (my !== gen) return;
    cleanStaging();
    if (!window.app.config?.watchDownloads) { paintFolder("off"); return; }

    paintFolder("busy");
    const list = await detectFolders();
    if (my !== gen) return;

    folders = list;
    window.app.inboxFolder = folders[0] || null;
    window.app.inboxFolders = folders.slice();
    paintFolder();
    if (!folders.length) { askOnce(); return; }

    ready = false;
    known = new Map();
    await poll();
    if (my !== gen) return;

    for (const dir of folders) {
      try {
        if (!TA()?.fs?.watch) break;
        const off = await TA().fs.watch(dir, onEvent, { recursive: false, delayMs: 300 });
        if (my !== gen) { try { await off(); } catch (_) {} return; }
        unwatchers.push(off);
      } catch (err) {
        console.warn("[Cooper] downloads watch failed:", dir, err);
      }
    }

    clearInterval(poller);
    poller = setInterval(poll, unwatchers.length === folders.length ? SAFETY_MS : POLL_MS);
  }

  async function halt() {
    const list = unwatchers;
    unwatchers = [];
    clearInterval(poller);
    poller = 0;
    for (const off of list) {
      try { if (typeof off === "function") await off(); } catch (_) {}
    }
  }

  async function stop() {
    gen++;
    await halt();
    paintFolder("off");
  }

  window.app.startInbox = start;
  window.app.stopInbox = stop;
  window.app.inboxScan = poll;

  window.app.pickInboxFolder = async function () {
    try {
      const picked = await TA()?.dialog?.open?.({
        directory: true,
        title: "Choose downloads folder",
        defaultPath: folders[0] || undefined,
      });
      if (!picked || Array.isArray(picked)) return;
      try {
        localStorage.setItem(KEY, trimPath(picked));
        localStorage.removeItem(KEY + ".declined");
      } catch (_) {}
      if (!window.app.config?.watchDownloads) {
        const box = document.getElementById("cfg-watchdownloads");
        if (box) box.checked = true;
        window.app.updateConfig?.("watchDownloads", true);
      } else await start();
      toast("Watching: " + trimPath(picked), "ok", 4000);
    } catch (err) {
      console.error("[Cooper] folder pick failed:", err);
    }
  };

  window.app.resetInboxFolder = async function () {
    try { localStorage.removeItem(KEY); } catch (_) {}
    await start();
    toast(folders.length ? "Downloads folder: " + folders[0] : "Downloads folder not found", folders.length ? "ok" : "warn", 4000);
  };

  window.app.inboxBuild = "inbox-v9";

  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(start, 1200);

    paintRevert();

    const tree = document.getElementById("file-tree");
    if (tree && window.MutationObserver) {
      let timer = 0;
      new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(paintRevert, 80);
      }).observe(tree, { childList: true });
    }

    const prevOpen = window.app.openFolder;
    if (typeof prevOpen === "function" && !prevOpen.inboxWrapped) {
      const wrapped = async function () {
        const out = await prevOpen.apply(this, arguments);
        paintRevert();
        if (!folders.length) setTimeout(start, 400);
        return out;
      };
      wrapped.inboxWrapped = true;
      window.app.openFolder = wrapped;
    }

    const prevClose = window.app.closeFolder;
    if (typeof prevClose === "function" && !prevClose.inboxWrapped) {
      const wrapped = async function () {
        const out = await prevClose.apply(this, arguments);
        paintRevert();
        return out;
      };
      wrapped.inboxWrapped = true;
      window.app.closeFolder = wrapped;
    }

    const prevUpdate = window.app.updateConfig;
    if (typeof prevUpdate === "function" && !prevUpdate.inboxWrapped) {
      const wrapped = function (key, value) {
        const out = prevUpdate.apply(this, arguments);
        if (key === "watchDownloads") {
          if (value) {
            asked = false;
            try { localStorage.removeItem(KEY + ".declined"); } catch (_) {}
            start();
          } else stop();
        }
        return out;
      };
      wrapped.inboxWrapped = true;
      window.app.updateConfig = wrapped;
    }
  });
})();
