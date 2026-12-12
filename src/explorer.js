

(function () {
  "use strict";

  window.ui = window.ui || {};
  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const hasFs = () => !!(TA()?.fs && TA()?.dialog);

  const ENCODINGS = {
    "utf-8": "UTF-8",
    "utf-8-bom": "UTF-8 with BOM",
    "utf-16le": "UTF-16 LE",
    "utf-16be": "UTF-16 BE",
    "windows-1254": "Windows-1254",
  };

  function decodeBytes(raw) {
    const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw || []);
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
      return { text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(b.subarray(3)), encoding: "utf-8-bom", binary: false };
    }
    if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder("utf-16le", { ignoreBOM: true }).decode(b.subarray(2)), encoding: "utf-16le", binary: false };
    if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder("utf-16be", { ignoreBOM: true }).decode(b.subarray(2)), encoding: "utf-16be", binary: false };
    const head = b.subarray(0, 8000);
    const binary = head.includes(0);
    try {
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b), encoding: "utf-8", binary };
    } catch (_) {
      return { text: new TextDecoder("windows-1254").decode(b), encoding: "windows-1254", binary };
    }
  }

  let cp1254 = null;
  function encodeText(text, encoding) {
    if (encoding === "utf-8-bom") {
      const body = new TextEncoder().encode(text);
      const out = new Uint8Array(body.length + 3);
      out.set([0xef, 0xbb, 0xbf]);
      out.set(body, 3);
      return out;
    }
    if (encoding === "utf-16le" || encoding === "utf-16be") {
      const le = encoding === "utf-16le";
      const out = new Uint8Array(2 + text.length * 2);
      out.set(le ? [0xff, 0xfe] : [0xfe, 0xff]);
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        out[2 + i * 2] = le ? c & 0xff : c >> 8;
        out[3 + i * 2] = le ? c >> 8 : c & 0xff;
      }
      return out;
    }
    if (encoding === "windows-1254") {
      if (!cp1254) {
        cp1254 = new Map();
        const dec = new TextDecoder("windows-1254");
        for (let i = 0; i < 256; i++) cp1254.set(dec.decode(new Uint8Array([i])), i);
      }
      const out = [];
      for (const ch of text) {
        const byte = cp1254.get(ch);
        if (byte === undefined) {
          const err = new Error("“" + ch + "” cannot be written in Windows-1254");
          err.unencodable = ch;
          throw err;
        }
        out.push(byte);
      }
      return new Uint8Array(out);
    }
    return new TextEncoder().encode(text);
  }

  const fsx = {
    ok: hasFs,
    pickFolder: () => TA().dialog.open({ directory: true, multiple: false, title: "Open folder" }),
    readDir:   (p)    => TA().fs.readDir(p),
    readText:  async (p) => decodeBytes(await TA().fs.readFile(p)).text,
    decode:    (bytes) => decodeBytes(bytes).text,
    writeText: (p, t) => TA().fs.writeTextFile(p, t),
    readDoc:   async (p) => decodeBytes(await TA().fs.readFile(p)),
    writeDoc:  (p, t, enc) => TA().fs.writeFile(p, encodeText(t, enc)),
    encodingName: (enc) => ENCODINGS[enc] || "UTF-8",
    encodings: ENCODINGS,
    mkdir:     (p)    => TA().fs.mkdir(p, { recursive: true }),
    remove:    (p, r) => TA().fs.remove(p, { recursive: !!r }),
    rename:    (a, b) => TA().fs.rename(a, b),
    copyFile:  (a, b) => TA().fs.copyFile(a, b),
    exists:    (p)    => TA().fs.exists(p),

    async stat(p) { try { return await TA().fs.stat(p); } catch (_) { return null; } },
    async sizeOf(p) { return (await fsx.stat(p))?.size ?? 0; },

    joinPath(base, name) {
      const sep = base.includes("\\") && !base.includes("/") ? "\\" : "/";
      return base.replace(/[\\/]+$/, "") + sep + name;
    },
    baseName(p) { return String(p).split(/[\\/]/).filter(Boolean).pop() || String(p); },
    dirName(p) {
      const parts = String(p).split(/[\\/]/);
      parts.pop();
      return parts.join(String(p).includes("\\") ? "\\" : "/");
    },
    extOf(name) {
      const i = String(name).lastIndexOf(".");
      return i < 0 ? "" : name.slice(i + 1).toLowerCase();
    },
  };

  const { joinPath, baseName, dirName, extOf } = fsx;
  const readDir = fsx.readDir, readText = fsx.readText, writeText = fsx.writeText;
  const pickFolder = fsx.pickFolder, sizeOf = fsx.sizeOf, exists = fsx.exists;
  window.app.fsx = fsx;

  const LANGS = {
    js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
    ts: "typescript", tsx: "typescript",
    json: "json", jsonc: "json", geojson: "json", topojson: "json", webmanifest: "json", "code-workspace": "json", "code-snippets": "json",
    css: "css", scss: "scss", sass: "scss", less: "less",
    html: "html", htm: "html", vue: "vue", svelte: "svelte", svg: "xml",
    md: "markdown", markdown: "markdown", mdx: "mdx", bicepparam: "bicep",
    rs: "rust", toml: "toml", zig: "zig", zon: "zig",
    py: "python", pyw: "python", rb: "ruby", go: "go", java: "java", kt: "kotlin", kts: "kotlin", lua: "lua", dart: "dart",
    c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hxx: "cpp", cs: "csharp",
    php: "php", sh: "shell", bash: "shell", zsh: "shell",
    ps1: "powershell", bat: "bat", cmd: "bat",
    swift: "swift", ex: "elixir", exs: "elixir", scala: "scala", sc: "scala", sbt: "scala", hs: "haskell", lhs: "haskell",
    fs: "fsharp", fsx: "fsharp", fsi: "fsharp", gleam: "gleam", clj: "clojure", cljs: "clojure", cljc: "clojure", edn: "clojure", bb: "clojure",
    tf: "hcl", tfvars: "hcl", hcl: "hcl", nix: "nix", proto: "proto", graphql: "graphql", gql: "graphql",
    tex: "latex", sty: "latex", cls: "latex", ltx: "latex", bib: "latex", typ: "typst",
    ml: "ocaml", mli: "ocaml", s: "asm", asm: "asm", cu: "cpp", cuh: "cpp", mm: "objective-c", m: "objective-c", mojo: "mojo", sol: "sol", v: "verilog", sv: "systemverilog", svh: "systemverilog",
    yml: "yaml", yaml: "yaml", xml: "xml", sql: "sql", ini: "ini", cfg: "ini",
    txt: "plaintext", log: "plaintext", env: "dotenv", editorconfig: "ini", gitignore: "ignore", dockerignore: "ignore",
    pyi: "python", pyx: "python", pxd: "python", pxi: "python", rpy: "python", gyp: "python", gypi: "python",
    erb: "html", ejs: "html", njk: "jinja", nunjucks: "jinja", mustache: "handlebars", tmpl: "handlebars", gotmpl: "handlebars",
    diff: "diff", patch: "diff", rej: "diff",
    ksh: "shell", csh: "shell", tcsh: "shell", ebuild: "shell", eclass: "shell", "zsh-theme": "shell", bats: "shell", ash: "shell",
    conf: "ini", service: "ini", socket: "ini", timer: "ini", mount: "ini", automount: "ini", path: "ini", slice: "ini", desktop: "ini", tscn: "ini", tres: "ini", godot: "ini", url: "ini", reg: "ini", inf: "ini", properties: "ini", prefs: "ini",
    plist: "xml", resx: "xml", ui: "xml", props: "xml", targets: "xml", nuspec: "xml", xlf: "xml", xliff: "xml", kml: "xml", gpx: "xml", rss: "xml", atom: "xml", wsdl: "xml", xsl: "xml", xslt: "xml", storyboard: "xml", xib: "xml", csproj: "xml", vbproj: "xml", fsproj: "xml", vcxproj: "xml", manifest: "xml", glade: "xml", qrc: "xml",
    vbs: "vb", rq: "sparql", sparql: "sparql", ru: "ruby", gemspec: "ruby", podspec: "ruby", rake: "ruby", thor: "ruby", jbuilder: "ruby",
    json5: "json5", jsonl: "jsonl", ndjson: "jsonl",
  };

  const NAMED = {
    ".bashrc": "shell", ".bash_profile": "shell", ".bash_login": "shell", ".bash_logout": "shell", ".bash_aliases": "shell", ".profile": "shell",
    ".zshrc": "shell", ".zshenv": "shell", ".zprofile": "shell", ".zlogin": "shell", ".zlogout": "shell", ".kshrc": "shell", ".cshrc": "shell",
    ".xinitrc": "shell", ".xprofile": "shell", ".xsession": "shell", ".envrc": "shell", "pkgbuild": "shell", "apkbuild": "shell", "makepkg.conf": "shell",
    "containerfile": "dockerfile", "vagrantfile": "ruby", "brewfile": "ruby", "podfile": "ruby", "fastfile": "ruby", "appfile": "ruby", "guardfile": "ruby", "capfile": "ruby", "berksfile": "ruby", "dangerfile": "ruby", ".irbrc": "ruby", ".pryrc": "ruby",
    "commit_editmsg": "git-commit", "merge_msg": "git-commit", "tag_editmsg": "git-commit", "git-rebase-todo": "git-commit",
    ".gitmodules": "ini", ".gitconfig": "ini", ".npmrc": "ini", ".yarnrc": "ini", ".pypirc": "ini", ".pylintrc": "ini", "pylintrc": "ini", ".flake8": "ini", "setup.cfg": "ini", "tox.ini": "ini", ".coveragerc": "ini", "pytest.ini": "ini", "mypy.ini": "ini", ".wslconfig": "ini", "pacman.conf": "ini",
    ".prettierrc": "json", ".stylelintrc": "json", ".markdownlintrc": "json", ".nycrc": "json", ".watchmanconfig": "json", "composer.lock": "json", "flake.lock": "json", "deno.lock": "json", "bun.lock": "json",
    "cargo.lock": "toml", "poetry.lock": "toml", "uv.lock": "toml", "pdm.lock": "toml", "pipfile": "toml", "gopkg.lock": "toml",
    "go.mod": "go.mod", "go.work": "go.mod", "pnpm-lock.yaml": "yaml", ".clang-format": "yaml", ".clang-tidy": "yaml", ".clangd": "yaml",
    "nginx.conf": "ini", "procfile": "shell", ".htaccess": "ini",
  };

  const BINARY = new Set([
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "tiff",
    "pdf", "zip", "gz", "tar", "rar", "7z", "bz2", "xz",
    "exe", "dll", "so", "dylib", "bin", "obj", "o", "a", "lib",
    "woff", "woff2", "ttf", "otf", "eot",
    "mp3", "wav", "ogg", "flac", "mp4", "mov", "avi", "webm", "mkv",
    "class", "jar", "wasm", "pyc", "db", "sqlite", "sqlite3",
  ]);

  const MAX_BYTES = 2 * 1024 * 1024;

  const VIEW_KINDS = {
    image: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"],
    pdf: ["pdf"],
    audio: ["mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac"],
    video: ["mp4", "m4v", "webm", "ogv", "mov", "mkv", "avi"],
    font: ["woff", "woff2", "ttf", "otf"],
    notebook: ["ipynb"],
  };
  const VIEW_BY_EXT = new Map();
  for (const [kind, exts] of Object.entries(VIEW_KINDS)) for (const e of exts) VIEW_BY_EXT.set(e, kind);
  let viewerSeq = 0;

  function isVlang(text) {
    if (/\b(endmodule|always|assign|wire|reg)\b/.test(text)) return false;
    return /^\s*(pub\s+)?(fn|struct|enum|interface)\s|^\s*module\s+\w+\s*$|^\s*import\s+[\w.]+\s*$/m.test(text);
  }

  function languageFor(name, text = "") {
    const lower = name.toLowerCase();
    if (lower.endsWith(".v") && isVlang(text)) return "v";
    if (lower === "dockerfile") return "dockerfile";
    if (NAMED[lower]) return NAMED[lower];
    if (/^dockerfile\.|\.dockerfile$|^containerfile\./.test(lower)) return "dockerfile";
    if (/^\.env(\.|$)/.test(lower)) return "dotenv";
    const known = window.monaco?.languages?.getLanguages?.() || [];
    const byName = known.find((l) => (l.filenames || []).some((f) => f.toLowerCase() === lower));
    if (byName) return byName.id;
    const byPattern = known.find((l) => (l.filenamePatterns || []).some((p) => patternRe(p)?.test(lower)));
    if (byPattern) return byPattern.id;
    const ext = extOf(name);
    if (LANGS[ext]) return LANGS[ext];
    const byExt = ext && known.find((l) => (l.extensions || []).some((e) => e.toLowerCase() === "." + ext));
    if (byExt) return byExt.id;
    const first = String(text || "").slice(0, 500).split("\n", 1)[0];
    const byLine = first && known.find((l) => l.firstLine && lineRe(l.firstLine)?.test(first));
    return byLine ? byLine.id : "plaintext";
  }

  const patternCache = new Map();
  function patternRe(glob) {
    if (!patternCache.has(glob)) {
      const name = String(glob).toLowerCase().replace(/^(\*\*\/)+/, "");
      patternCache.set(glob, name.includes("/") ? null : new RegExp("^" + name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$"));
    }
    return patternCache.get(glob);
  }
  const lineCache = new Map();
  function lineRe(src) {
    if (!lineCache.has(src)) { try { lineCache.set(src, new RegExp(src)); } catch (_) { lineCache.set(src, null); } }
    return lineCache.get(src);
  }

  let rootPath = null;
  let welcomeModel = null;
  let activePath = null;
  let unwatch = null;
  let watchTimer = null;

  const expanded = new Set();
  const openFiles = new Map();

  const groups = [{ id: 0, pane: null, editor: null, strip: null, tabs: null, paths: [], active: null, views: new Map(), shown: null }];
  let focused = 0;
  let splitRatio = 0.5;
  let splitDown = false;
  try { splitDown = localStorage.getItem("cooper.splitDown") === "1"; } catch (_) {}
  try { splitRatio = Math.min(0.8, Math.max(0.2, Number(localStorage.getItem("cooper.splitRatio")) || 0.5)); } catch (_) {}
  const G = () => groups[focused] || groups[0];
  let dragFrom = 0;

  const selected = new Set();
  let anchorPath = null;
  let kbPath = null;
  let cutPaths = new Set();

  const UNTITLED = "untitled:";
  const isUntitled = (p) => String(p || "").startsWith(UNTITLED);
  let untitledSeq = 0;

  const closedStack = [];
  let sessionTimer = null;

  const isUnder = (p, dir) => {
    const a = String(p), d = String(dir).replace(/[\\/]+$/, "");
    return a === d || a.startsWith(d + "/") || a.startsWith(d + "\\");
  };

  let editorReadyPromise = null;
  function whenEditorReady() {
    if (window.editor && window.monaco) return Promise.resolve();
    if (!editorReadyPromise) {
      editorReadyPromise = new Promise((resolve) => {
        document.addEventListener("cooper:editor-ready", () => resolve(), { once: true });
      });
    }
    return editorReadyPromise;
  }

  const sessionKey = () => "cooper.session:" + String(rootPath || "").replace(/[\\/]+$/, "");

  let sessionFrozen = false;

  function saveSession() {
    if (!rootPath || sessionFrozen) return;
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(writeSession, 250);
  }

  function writeSession() {
    if (!rootPath || sessionFrozen) return;
    try {
      for (const g of groups) {
        const f = g.active && openFiles.get(g.active);
        if (f && g.editor && g.editor.getModel() === f.model) {
          const view = g.editor.saveViewState();
          g.views.set(g.active, view);
          if (g.id === 0) f.viewState = view;
        }
      }
      const keep = (p) => !isUntitled(p) && openFiles.has(p) && !openFiles.get(p).virtual;
      const order = [...new Set(groups.flatMap((g) => g.paths))].filter(keep);
      const cur = activePath && openFiles.get(activePath);
      const data = {
        files: order,
        active: cur && !cur.untitled ? activePath : order[0] || null,
        view: Object.fromEntries(order.map((p) => [p, groups[0].views.get(p) || openFiles.get(p).viewState || null])),
        groups: groups.map((g) => ({
          paths: g.paths.filter(keep),
          active: g.active && keep(g.active) ? g.active : null,
          view: Object.fromEntries(g.paths.filter(keep).map((p) => [p, g.views.get(p) || null])),
          pinned: [...pinsOf(g)].filter(keep),
        })),
        focused,
      };
      localStorage.setItem(sessionKey(), JSON.stringify(data));
    } catch (_) {}
  }

  async function closeAll() {
    const files = Array.from(openFiles.values()).filter((f) => !f.untitled);
    const dirty = files.filter((f) => f.dirty);
    if (dirty.length) {
      const names = dirty.slice(0, 3).map((f) => f.name).join(", ") + (dirty.length > 3 ? ` and ${dirty.length - 3} more` : "");
      const ok = await window.ui.confirm(`Unsaved changes in ${names}.`, "Don't save", { extra: dirty.length > 1 ? "Save all" : "Save" });
      if (!ok) return false;
      if (ok === "extra") {
        for (const f of dirty) {
          activate(f.path);
          await window.app.saveFile();
          if (f.dirty) return false;
        }
      }
    }
    clearTimeout(sessionTimer);
    writeSession();
    sessionFrozen = true;
    try {
      for (const f of files) await closeFile(f.path, { force: true });
    } finally {
      sessionFrozen = false;
    }
    return true;
  }

  const KEEP_SESSIONS = 30;

  function pruneSessions() {
    const root = String(rootPath || "").replace(/[\\/]+$/, "");
    if (!root) return;
    try {
      const map = JSON.parse(localStorage.getItem("cooper.session.used") || "{}") || {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || "";
        if (k.startsWith("cooper.session:")) { const r = k.slice(15); if (r && !(r in map)) map[r] = 0; }
      }
      map[root] = Date.now();
      Object.keys(map).sort((a, b) => map[b] - map[a]).slice(KEEP_SESSIONS).forEach((r) => {
        localStorage.removeItem("cooper.session:" + r);
        delete map[r];
      });
      localStorage.setItem("cooper.session.used", JSON.stringify(map));
    } catch (_) {}
  }

  async function restoreSession() {
    pruneSessions();
    if (!rootPath) return;
    let data;
    try { data = JSON.parse(localStorage.getItem(sessionKey())); } catch (_) { return; }
    if (!data || !Array.isArray(data.files) || !data.files.length) return;

    const layout = Array.isArray(data.groups) && data.groups.length
      ? data.groups
      : [{ paths: data.files, active: data.active, view: data.view || {} }];

    let budget = 24;
    const fill = async (gi, spec) => {
      focusGroup(gi);
      const g = groups[gi];
      for (const path of spec.paths || []) {
        if (budget <= 0) break;
        if (!openFiles.has(path)) {
          try { if (!(await exists(path))) continue; } catch (_) { continue; }
          budget--;
        }
        await openFile(path, { quiet: true });
        const view = spec.view?.[path] || (gi === 0 ? data.view?.[path] : null);
        if (view && g.paths.includes(path)) {
          g.views.set(path, view);
          if (gi === 0 && openFiles.get(path)) openFiles.get(path).viewState = view;
        }
      }
      for (const p of spec.pinned || []) if (g.paths.includes(p)) pinsOf(g).add(p);
      sortPinned(g);
      const target = spec.active && g.paths.includes(spec.active) ? spec.active : g.paths[0];
      if (target) activate(target);
    };

    await fill(0, layout[0]);
    if (layout[1]?.paths?.length) {
      ensureSplit();
      await fill(1, layout[1]);
      if (!groups[1]?.paths.length) unsplit();
    }
    focusGroup(data.focused === 1 && groups[1] ? 1 : 0);
  }

  window.app.reopenClosed = async function () {
    const last = closedStack.pop();
    if (!last) { toast("No recently closed file", "warn"); return; }
    await openFile(last.path);
    if (last.viewState && activePath === last.path) {
      G().views.set(last.path, last.viewState);
      window.editor?.restoreViewState(last.viewState);
    }
  };

  let fileIndex = [];
  let folderCount = 0;
  let indexing = false;

  const MAX_INDEX = 20000;

  const el = (id) => document.getElementById(id);
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);

  function allowed(entry) {
    const c = window.app.config;
    if (!c.showHiddenFiles && entry.name.startsWith(".")) return false;
    if (c.excludeHeavyFolders && entry.isDirectory &&
        (window.app.HEAVY_FOLDERS || []).includes(entry.name)) return false;
    return true;
  }

  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  const byName = (a, b) => collator.compare(a.name, b.name);

  function visibleEntries(entries) {
    const mode = window.app.config?.treeSort || "default";
    const dirsFirst = (a, b) => (!!a.isDirectory !== !!b.isDirectory ? (a.isDirectory ? -1 : 1) : 0);
    const list = entries.filter(allowed);
    if (mode === "mixed") return list.sort(byName);
    if (mode === "filesFirst") return list.sort((a, b) => -dirsFirst(a, b) || byName(a, b));
    if (mode === "type") return list.sort((a, b) => dirsFirst(a, b) || (a.isDirectory ? 0 : String(extOf(a.name) || "").toLowerCase().localeCompare(String(extOf(b.name) || "").toLowerCase())) || byName(a, b));
    if (mode === "modified") return list.sort((a, b) => dirsFirst(a, b) || (b.mtime || 0) - (a.mtime || 0) || byName(a, b));
    return list.sort((a, b) => dirsFirst(a, b) || byName(a, b));
  }

  const NEST_EXACT = {
    "package.json": ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "pnpm-workspace.yaml", "bun.lockb", "bun.lock", ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", ".nvmrc", ".node-version"],
    "Cargo.toml": ["Cargo.lock", "rust-toolchain", "rust-toolchain.toml", "rustfmt.toml", ".rustfmt.toml", "clippy.toml", ".clippy.toml"],
    "pyproject.toml": ["poetry.lock", "uv.lock", "pdm.lock", ".python-version"],
    "Pipfile": ["Pipfile.lock"],
    "go.mod": ["go.sum", "go.work.sum"],
    "go.work": ["go.work.sum"],
    "Gemfile": ["Gemfile.lock"],
    "composer.json": ["composer.lock"],
    "mix.exs": ["mix.lock"],
    "pubspec.yaml": ["pubspec.lock"],
    "flake.nix": ["flake.lock"],
    ".gitignore": [".gitattributes", ".gitmodules", ".mailmap"],
    "Dockerfile": [".dockerignore"],
  };
  const NEST_PREFIX = { "tsconfig.json": /^tsconfig\..+\.json$/, ".env": /^\.env\..+$/ };
  const NEST_CAPTURE = [
    [".ts", [".js", ".d.ts", ".js.map", ".d.ts.map"]],
    [".tsx", [".js", ".js.map"]],
    [".mts", [".mjs", ".d.mts", ".mjs.map"]],
    [".cts", [".cjs", ".d.cts", ".cjs.map"]],
    [".js", [".js.map", ".min.js", ".d.ts"]],
    [".jsx", [".js", ".js.map"]],
    [".mjs", [".mjs.map", ".d.mts"]],
    [".cjs", [".cjs.map", ".d.cts"]],
    [".scss", [".css", ".css.map"]],
    [".sass", [".css", ".css.map"]],
    [".less", [".css", ".css.map"]],
    [".css", [".css.map", ".min.css"]],
    [".coffee", [".js", ".js.map"]],
  ];

  function nestPlan(files) {
    const names = new Set(files.map((e) => e.name));
    const parent = new Map();
    for (const e of files) {
      const n = e.name;
      for (const [p, kids] of Object.entries(NEST_EXACT)) if (p !== n && names.has(p) && kids.includes(n)) { parent.set(n, p); break; }
      if (parent.has(n)) continue;
      for (const [p, re] of Object.entries(NEST_PREFIX)) if (p !== n && names.has(p) && re.test(n)) { parent.set(n, p); break; }
      if (parent.has(n)) continue;
      for (const [srcExt, kids] of NEST_CAPTURE) {
        for (const kid of kids) {
          if (!n.endsWith(kid) || n.length <= kid.length) continue;
          const src = n.slice(0, -kid.length) + srcExt;
          if (src !== n && names.has(src)) { parent.set(n, src); break; }
        }
        if (parent.has(n)) break;
      }
    }
    for (const [kid, p] of parent) {
      let top = p;
      const seen = new Set([kid]);
      while (parent.has(top) && !seen.has(top)) { seen.add(top); top = parent.get(top); }
      parent.set(kid, top);
    }
    return parent;
  }

  async function compactChain(path, name, memo) {
    if (window.app.config?.compactFolders === false) return { path, name };
    let at = path;
    let label = name;
    for (let i = 0; i < 24; i++) {
      let kids;
      try { kids = await memoRead(at, memo); } catch (_) { break; }
      const shown = kids.filter(allowed);
      if (shown.length !== 1 || !shown[0].isDirectory || shown[0].isSymlink) break;
      at = joinPath(at, shown[0].name);
      label += "/" + shown[0].name;
    }
    return { path: at, name: label };
  }

  async function memoRead(dir, memo) {
    if (memo?.has(dir)) return memo.get(dir);
    const list = await readDir(dir);
    memo?.set(dir, list);
    return list;
  }

  let indexGen = 0;

  async function buildIndex() {
    const my = ++indexGen;
    if (!rootPath) { fileIndex = []; folderCount = 0; indexing = false; paintStatus(); return; }

    const root = rootPath;
    const firstRun = fileIndex.length === 0;
    indexing = true;
    if (firstRun) paintStatus();

    const out = [];
    let folders = 0;
    const rootLen = rootPath.replace(/[\\/]+$/, "").length + 1;
    const queue = [rootPath];

    while (queue.length && out.length < MAX_INDEX) {
      if (my !== indexGen || root !== rootPath) return;
      const dir = queue.shift();
      let entries;
      try { entries = await readDir(dir); } catch (_) { continue; }

      for (const entry of entries) {
        if (!allowed(entry)) continue;
        if (entry.isSymlink && !entry.isDirectory && !entry.isFile) continue;
        const path = joinPath(dir, entry.name);

        if (entry.isDirectory) { folders++; queue.push(path); }
        else {
          out.push({ path, name: entry.name, rel: path.slice(rootLen) });
          if (out.length >= MAX_INDEX) break;
        }
      }
    }

    if (my !== indexGen || root !== rootPath) return;
    fileIndex = out;
    folderCount = folders;
    indexing = false;
    paintStatus();
  }

  function paintStatus() {
    const count = el("explorer-status-count");
    const info = el("explorer-status-info");

    if (!rootPath) {
      if (count) count.textContent = "0 files";
      if (info) info.textContent = "Ready";
      return;
    }
    if (indexing && !fileIndex.length) {
      if (count) count.textContent = "indexing…";
      if (info) info.textContent = "";
      return;
    }

    const capped = fileIndex.length >= MAX_INDEX ? "+" : "";
    if (count) count.textContent = fileIndex.length + capped + (fileIndex.length === 1 ? " file" : " files");
    if (info) info.textContent = folderCount + (folderCount === 1 ? " folder" : " folders");
  }

  const iconCache = new Map();

  function iconInto(node, name, size) {
    if (!name) return;
    const key = name + "|" + size;
    let url = iconCache.get(key);
    if (url === undefined) {
      const markup = window.Icons?.svg?.(name, size) || "";
      url = markup ? 'url("data:image/svg+xml,' + encodeURIComponent(markup.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/currentColor/g, "#000")) + '")' : "";
      iconCache.set(key, url);
    }
    node.replaceChildren();
    if (!url) return;
    node.classList.add("ic-mask");
    node.style.setProperty("--ic", url);
    node.style.setProperty("--ic-size", size + "px");
  }

  function makeRow(entry, path) {
    const row = document.createElement("div");
    row.className = "file-item" + (entry.isDirectory ? " folder" : "");
    row.dataset.path = path;
    row.dataset.kind = entry.isDirectory ? "dir" : "file";
    row.title = path;
    wireRowDrag(row, path, !!entry.isDirectory);

    const chev = document.createElement("i");
    chev.className = "chevron";
    if (entry.isDirectory) {
      chev.classList.add("ic");
      iconInto(chev, "chev-right", 12);
      if (expanded.has(path)) row.classList.add("open");
    }
    row.appendChild(chev);

    const icon = document.createElement("i");
    icon.className = "ic file-icon";
    const themed = window.app.iconThemes?.lookup?.(entry.name, { dir: entry.isDirectory, open: expanded.has(path) });
    if (themed) icon.replaceChildren(window.app.iconThemes.image(themed, 15));
    else iconInto(icon, entry.isDirectory ? (expanded.has(path) ? "folder-open" : "folder") : window.Icons?.forFile?.(entry.name), 15);
    row.appendChild(icon);

    const label = document.createElement("span");
    label.className = "file-label";
    label.textContent = entry.name;
    row.appendChild(label);

    if (openFiles.get(path)?.dirty) {
      const dot = document.createElement("span");
      dot.className = "file-dot";
      row.appendChild(dot);
      row.classList.add("dirty");
    }

    if (path === activePath) row.classList.add("active");
    if (selected.has(path)) row.classList.add("selected");
    if (path === kbPath) row.classList.add("kb");
    if (cutPaths.has(path)) row.classList.add("is-cut");
    return row;
  }

  async function planLevel(dir, memo, out) {
    let entries;
    try {
      entries = await memoRead(dir, memo);
    } catch (err) {
      console.error("[Cooper] readDir:", dir, err);
      if (dir === rootPath) {
        toast("Could not read the folder — is fs:scope allowed? " + (err?.message || err), "err", 7000);
      }
      return;
    }

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.isSymlink || e.isDirectory) continue;
      const info = await fsx.stat(joinPath(dir, e.name));
      if (info?.isDirectory) entries[i] = { ...e, isDirectory: true, isFile: false };
    }

    if (window.app.config?.treeSort === "modified") {
      entries = await Promise.all(entries.map(async (e) => {
        const st = await fsx.stat(joinPath(dir, e.name));
        const t = st?.mtime ? new Date(st.mtime).getTime() : 0;
        return { ...e, mtime: Number.isFinite(t) ? t : 0 };
      }));
    }

    const list = visibleEntries(entries);

    if (!list.length && dir !== rootPath) { out.push({ t: "empty" }); return; }

    const nest = window.app.config?.nestFiles === false ? new Map() : nestPlan(list.filter((e) => !e.isDirectory));
    const nested = new Map();
    for (const [kid, p] of nest) {
      const arr = nested.get(p) || [];
      arr.push(kid);
      nested.set(p, arr);
    }

    const shown = list.filter((e) => e.isDirectory || !nest.has(e.name));
    const cut = shown.length > ROW_LIMIT && !showAll.has(dir) ? shown.length - ROW_LIMIT : 0;
    const limit = cut ? new Set(shown.slice(0, ROW_LIMIT)) : null;

    for (const entry of list) {
      if (!entry.isDirectory && nest.has(entry.name)) continue;
      if (limit && !limit.has(entry)) continue;
      if (entry.isDirectory) {
        const chain = await compactChain(joinPath(dir, entry.name), entry.name, memo);
        const open = expanded.has(chain.path);
        out.push({ t: "row", entry: { ...entry, name: chain.name }, path: chain.path, compact: chain.name !== entry.name ? chain.name : "", key: "d|" + chain.path + "|" + chain.name + "|" + (open ? 1 : 0) });
        if (open) {
          out.push({ t: "in", cls: "file-children" });
          await planLevel(chain.path, memo, out);
          out.push({ t: "out" });
        }
        continue;
      }
      const path = joinPath(dir, entry.name);
      const kidsOf = nested.get(entry.name);
      const open = !!kidsOf?.length && expanded.has("nest:" + path);
      out.push({ t: "row", entry, path, nest: kidsOf?.length || 0, open, key: "f|" + path + "|" + (kidsOf?.length || 0) + "|" + (open ? 1 : 0) });
      if (open) {
        out.push({ t: "in", cls: "file-children file-nest" });
        for (const kid of list.filter((e) => kidsOf.includes(e.name))) {
          const kp = joinPath(dir, kid.name);
          out.push({ t: "row", entry: kid, path: kp, key: "f|" + kp + "|0|0" });
        }
        out.push({ t: "out" });
      }
    }
    if (cut) out.push({ t: "more", dir, count: cut, path: dir + "\u0000more", key: "more|" + dir + "|" + cut });
  }

  const ROW_LIMIT = 1000;
  const showAll = new Set();

  function moreRow(item) {
    const row = document.createElement("div");
    row.className = "file-item is-more";
    row.dataset.more = item.dir;
    row.dataset.rowKey = item.key;
    row.innerHTML = '<span class="chevron"></span>';
    const label = document.createElement("span");
    label.className = "file-label";
    label.textContent = "Show " + item.count.toLocaleString("en-US") + " more " + (item.count === 1 ? "item" : "items") + "…";
    row.appendChild(label);
    row.title = "This folder is large; the rest is hidden to keep the tree fast";
    return row;
  }

  function rowFromPlan(item, reuse) {
    if (item.t === "more") return moreRow(item);
    const old = reuse.get(item.path);
    if (old && old.dataset.rowKey === item.key) {
      reuse.delete(item.path);
      old.classList.toggle("active", item.path === activePath);
      old.classList.toggle("selected", selected.has(item.path));
      old.classList.toggle("kb", item.path === kbPath);
      old.classList.toggle("is-cut", cutPaths.has(item.path));
      old.classList.remove("context", "dragging", "drop-into", "find-hit");
      const dirty = !!openFiles.get(item.path)?.dirty;
      old.classList.toggle("dirty", dirty);
      const dot = old.querySelector(":scope > .file-dot");
      if (dirty && !dot) { const d = document.createElement("span"); d.className = "file-dot"; old.querySelector(".file-label")?.after(d); }
      else if (!dirty && dot) dot.remove();
      const label = old.querySelector(".file-label");
      if (label && label.firstElementChild) label.textContent = item.entry.name;
      return old;
    }
    const row = makeRow(item.entry, item.path);
    row.dataset.rowKey = item.key;
    if (item.compact) { row.classList.add("is-compact"); row.dataset.compact = item.compact; }
    if (item.nest) {
      row.classList.add("has-nest");
      row.classList.toggle("open", !!item.open);
      row.dataset.nest = String(item.nest);
      const chev = row.querySelector(".chevron");
      if (chev) { chev.classList.add("ic", "nest-toggle"); iconInto(chev, "chev-right", 12); chev.title = item.nest + " nested " + (item.nest === 1 ? "file" : "files"); }
    }
    return row;
  }

  function planTree(plan) {
    const root = [];
    const stack = [root];
    for (const item of plan) {
      const top = stack[stack.length - 1];
      if (item.t === "in") {
        const prev = top[top.length - 1];
        const box = { t: "box", cls: item.cls, key: "box|" + (prev?.path || "") + "|" + item.cls, kids: [] };
        top.push(box);
        stack.push(box.kids);
      } else if (item.t === "out") stack.pop();
      else top.push(item);
    }
    return root;
  }

  function patchLevel(parent, nodes, reuse, boxes) {
    const want = nodes.map((n) => {
      if (n.t === "row" || n.t === "more") return rowFromPlan(n, reuse);
      if (n.t === "box") {
        let box = boxes.get(n.key);
        if (box) boxes.delete(n.key);
        else { box = document.createElement("div"); box.className = n.cls; box.dataset.box = n.key; }
        return box;
      }
      const empty = document.createElement("div");
      empty.className = "file-item is-empty";
      empty.innerHTML = '<span class="chevron"></span><span class="file-label">empty</span>';
      return empty;
    });
    const keep = new Set(want);
    for (const child of Array.from(parent.childNodes)) if (!keep.has(child)) child.remove();
    let cur = parent.firstChild;
    for (const node of want) {
      if (node === cur) { cur = cur.nextSibling; continue; }
      parent.insertBefore(node, cur);
    }
    nodes.forEach((n, i) => { if (n.t === "box") patchLevel(want[i], n.kids, reuse, boxes); });
  }

  async function toggleNest(path) {
    const key = "nest:" + path;
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
    await renderTree();
  }

  let renderGen = 0;

  let renderHeld = false;
  let renderOwed = false;

  function holdRender(on) {
    renderHeld = !!on;
    if (!renderHeld && renderOwed) { renderOwed = false; renderTree(); }
  }

  let iconsDirty = false;
  document.addEventListener("cooper:icons-changed", () => { iconsDirty = true; lastTreeSignature = ""; renderTree(); renderTabs(); });

  async function renderTree() {
    if (renderHeld) {
      if (document.querySelector("#file-tree .tree-rename")) { renderOwed = true; return; }
      renderHeld = false;
    }
    const host = el("file-tree");
    const npm = document.querySelector(".npm-controls");
    if (!host) return;
    const my = ++renderGen;
    const root = rootPath;

    if (npm) npm.style.display = rootPath ? "" : "none";

    if (!rootPath) {
      host.innerHTML = '<div class="empty">No folder open<br><small>(Ctrl+O)</small><button type="button" class="gh-link tree-clone tree-open" onclick="app.openFolder()">Open folder…</button><button type="button" class="gh-link tree-clone" onclick="app.github?.clone()">Clone a repository…</button></div>';
      paintStatus();
      return;
    }

    if (!host.querySelector(".file-item")) {
      const wait = document.createElement("div");
      wait.className = "empty";
      wait.textContent = "Loading…";
      host.replaceChildren(wait);
    }

    const plan = [];
    await planLevel(root, new Map(), plan);
    if (my !== renderGen || root !== rootPath) return;

    let signature = root + "\n";
    for (const item of plan) signature += (item.key || item.t) + "\n";

    if (signature === lastTreeSignature && host.querySelector(".file-item")) return;
    lastTreeSignature = signature;
    const fresh = iconsDirty;
    iconsDirty = false;

    const reuse = new Map();
    if (!fresh) for (const node of host.querySelectorAll(".file-item[data-path]")) reuse.set(node.dataset.path, node);
    const boxes = new Map();
    if (!fresh) for (const node of host.querySelectorAll(".file-children[data-box]")) boxes.set(node.dataset.box, node);

    const keepScroll = host.scrollTop;
    if (!plan.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.innerHTML = "This folder is empty<br><small>right-click to create a file</small>";
      host.replaceChildren(empty);
    } else {
      patchLevel(host, planTree(plan), reuse, boxes);
    }
    host.scrollTop = keepScroll;
    if (finder.text) findPaint();
    stickyLater();
  }

  const sticky = { el: null, key: "", frame: 0, paths: [] };

  function stickyBox() {
    const tree = el("file-tree");
    if (!tree) return null;
    if (sticky.el?.isConnected) return sticky.el;
    const box = document.createElement("div");
    box.className = "tree-sticky";
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      const item = e.target.closest?.(".tree-sticky-row");
      const row = item && rowEl(item.dataset.path);
      if (!row) return;
      const tree = el("file-tree");
      tree.scrollTop += row.getBoundingClientRect().top - tree.getBoundingClientRect().top - parseFloat(getComputedStyle(tree).paddingTop || "0");
      kbFocus(row);
      select([row.dataset.path], row.dataset.path);
      tree.focus({ preventScroll: true });
    });
    const parent = tree.parentElement;
    if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
    parent.insertBefore(box, tree);
    sticky.el = box;
    return box;
  }

  function parentRow(row) {
    const box = row?.parentElement;
    if (!box || box.id === "file-tree") return null;
    const owner = box.previousElementSibling;
    return owner?.classList?.contains("file-item") ? owner : parentRow(box);
  }

  function stickyChain(tree, offset) {
    const top = tree.getBoundingClientRect().top + offset;
    const first = rows().find((r) => r.getBoundingClientRect().bottom > top + 1);
    const chain = [];
    for (let p = parentRow(first); p; p = parentRow(p)) if (p.getBoundingClientRect().top < top) chain.unshift(p);
    return chain.slice(-5);
  }

  function stickyPaint() {
    sticky.frame = 0;
    const tree = el("file-tree");
    const box = stickyBox();
    if (!tree || !box) return;
    let chain = [];
    if (tree.scrollTop > 2 && !tree.querySelector(".tree-rename")) {
      const pad = parseFloat(getComputedStyle(tree).paddingTop || "0");
      const height = rows()[0]?.offsetHeight || 24;
      chain = stickyChain(tree, pad);
      if (chain.length) chain = stickyChain(tree, pad + chain.length * height);
    }
    sticky.paths = chain.map((r) => r.dataset.path);
    const key = sticky.paths.join("|");
    box.style.top = tree.offsetTop + "px";
    box.style.left = tree.offsetLeft + "px";
    box.style.width = tree.clientWidth + "px";
    box.classList.toggle("is-on", chain.length > 0);
    if (key === sticky.key) return;
    sticky.key = key;
    const base = tree.getBoundingClientRect().left;
    box.replaceChildren(...chain.map((row) => {
      const item = document.createElement("div");
      item.className = "tree-sticky-row";
      item.dataset.path = row.dataset.path;
      item.style.paddingLeft = Math.max(0, row.getBoundingClientRect().left - base) + 2 + "px";
      item.title = row.dataset.path;
      const ic = row.querySelector(".file-icon")?.cloneNode(true);
      const label = document.createElement("span");
      label.className = "file-label";
      label.textContent = row.querySelector(".file-label")?.textContent || baseName(row.dataset.path);
      if (ic) item.append(ic);
      item.append(label);
      return item;
    }));
  }

  function stickyLater() {
    if (!sticky.frame) sticky.frame = requestAnimationFrame(stickyPaint);
  }

  window.app.treeSticky = () => sticky.paths.slice();

  function rowEl(path) {
    return document.querySelector(`#file-tree .file-item[data-path="${CSS.escape(path)}"]`);
  }

  function markActiveInTree() {
    document.querySelectorAll("#file-tree .file-item.active")
      .forEach((n) => n.classList.remove("active"));
    if (activePath) rowEl(activePath)?.classList.add("active");
  }

  function paintDirty(path, dirty) {
    const row = rowEl(path);
    if (!row) return;
    row.classList.toggle("dirty", !!dirty);
    const has = row.querySelector(".file-dot");
    if (dirty && !has) {
      const dot = document.createElement("span");
      dot.className = "file-dot";
      row.appendChild(dot);
    } else if (!dirty && has) {
      has.remove();
    }
  }

  async function revealInTree(path) {
    if (!rootPath || !path || !path.startsWith(rootPath)) { markActiveInTree(); return; }

    let changed = false;
    let dir = dirName(path);
    const rootTrim = rootPath.replace(/[\\/]+$/, "");

    while (dir && dir.length > rootTrim.length) {
      if (!expanded.has(dir)) { expanded.add(dir); changed = true; }
      const up = dirName(dir);
      if (up === dir) break;
      dir = up;
    }

    if (changed) await renderTree();
    if (!rowEl(path) && !showAll.has(dirName(path))) { showAll.add(dirName(path)); await renderTree(); }
    markActiveInTree();
    const row = rowEl(path);
    const host = el("file-tree");
    if (row && host) {
      const top = row.offsetTop - host.offsetTop;
      if (changed || top < host.scrollTop || top + row.offsetHeight > host.scrollTop + host.clientHeight) row.scrollIntoView({ block: "nearest" });
    }
  }

  async function toggleDir(path) {
    if (expanded.has(path)) expanded.delete(path);
    else expanded.add(path);
    await renderTree();
  }

  function allRows() {
    return Array.from(document.querySelectorAll("#file-tree .file-item:not(.is-empty):not(.is-more)"));
  }

  function rows() {
    return allRows().filter((r) => !r.classList.contains("find-out"));
  }

  function paintSelection() {
    for (const r of rows()) {
      r.classList.toggle("selected", selected.has(r.dataset.path));
      r.classList.toggle("is-cut", cutPaths.has(r.dataset.path));
    }
  }

  function select(paths, anchor) {
    selected.clear();
    for (const p of paths || []) selected.add(p);
    if (anchor !== undefined) anchorPath = anchor;
    paintSelection();
  }

  function toggleSelected(path) {
    if (selected.has(path)) selected.delete(path);
    else selected.add(path);
    anchorPath = path;
    paintSelection();
  }

  function selectRange(path) {
    const all = rows().map((r) => r.dataset.path);
    const a = all.indexOf(anchorPath ?? path);
    const b = all.indexOf(path);
    if (a < 0 || b < 0) { select([path], path); return; }
    const [lo, hi] = a < b ? [a, b] : [b, a];
    selected.clear();
    for (const p of all.slice(lo, hi + 1)) selected.add(p);
    paintSelection();
  }

  function clearKb() {
    document.querySelectorAll("#file-tree .file-item.kb").forEach((n) => n.classList.remove("kb"));
  }

  function selectedPaths() {
    let list = Array.from(selected);
    if (!list.length) {
      const kb = document.querySelector("#file-tree .file-item.kb:not(.is-empty)");
      if (kb) list = [kb.dataset.path];
    }
    if (rootPath) list = list.filter((p) => same(p, rootPath) || isUnder(p, rootPath));
    return list.filter((p) => !list.some((q) => q !== p && isUnder(p, q)));
  }

  function setCut(paths) {
    cutPaths = new Set(paths || []);
    paintSelection();
  }

  function kbFocus(row) {
    if (!row) return;
    kbPath = row.dataset.path || null;
    rows().forEach((r) => r.classList.remove("kb"));
    row.classList.add("kb");
    row.scrollIntoView({ block: "nearest" });
  }

  function kbMove(delta) {
    const all = rows();
    if (!all.length) return;
    const at = all.findIndex((r) => r.classList.contains("kb"));
    const next = at < 0 ? (delta > 0 ? 0 : all.length - 1)
                        : Math.min(all.length - 1, Math.max(0, at + delta));
    kbFocus(all[next]);
  }

  function dropTarget(e) {
    const row = e.target.closest?.(".file-item:not(.is-empty)");
    if (!row) return rootPath;
    return row.dataset.kind === "dir" ? row.dataset.path : dirName(row.dataset.path);
  }

  function setupTreeDrop() {
    const host = el("file-tree");
    if (!host) return;

    host.addEventListener("dragover", (e) => {
      if (!dragFile || !rootPath) return;
      const into = dropTarget(e);
      if (!into || isUnder(into, dragFile) || same(dirName(dragFile), into)) {
        host.classList.remove("drop-root");
        return;
      }
      e.preventDefault();
      host.classList.toggle("drop-root", same(into, rootPath));
    });

    host.addEventListener("dragleave", (e) => {
      if (!host.contains(e.relatedTarget)) host.classList.remove("drop-root");
    });

    host.addEventListener("drop", (e) => {
      host.classList.remove("drop-root");
      if (!dragFile || !rootPath) return;
      const into = dropTarget(e);
      const from = dragFile;
      dragFile = null;
      if (!into) return;
      e.preventDefault();
      moveMany(dragList(from), into);
    });
  }

  function same(a, b) {
    return String(a).replace(/[\\/]+$/, "") === String(b).replace(/[\\/]+$/, "");
  }

  const finder = { text: "", box: null, hits: [] };

  function findBox() {
    if (finder.box?.isConnected) return finder.box;
    const host = el("file-tree");
    const box = document.createElement("div");
    box.className = "tree-find";
    box.setAttribute("role", "status");
    host?.parentElement?.insertBefore(box, host);
    finder.box = box;
    return box;
  }

  const filterOn = () => !!window.app.config?.treeFilter;

  function findPaint() {
    const q = finder.text.toLowerCase();
    finder.hits = [];
    const all = allRows();
    for (const r of all) {
      const label = r.querySelector(".file-label");
      const name = (label?.textContent || "").toLowerCase();
      const at = q ? name.indexOf(q) : -1;
      r.classList.toggle("find-hit", at >= 0);
      if (label) {
        const text = label.textContent;
        if (at >= 0) label.replaceChildren(text.slice(0, at), Object.assign(document.createElement("mark"), { textContent: text.slice(at, at + q.length) }), text.slice(at + q.length));
        else if (label.firstElementChild) label.textContent = text;
      }
      if (at >= 0) finder.hits.push(r);
    }
    const filtering = !!finder.text && filterOn();
    el("file-tree")?.classList.toggle("is-filtering", filtering);
    if (filtering) {
      const keep = new Set();
      const floor = String(rootPath || "").length;
      for (const r of finder.hits) {
        let p = r.dataset.path;
        keep.add(p);
        const owner = r.parentElement?.closest?.(".file-nest")?.previousElementSibling;
        if (owner?.dataset?.path) keep.add(owner.dataset.path);
        while (p && p.length > floor) {
          const up = dirName(p);
          if (up === p) break;
          keep.add(up);
          p = up;
        }
      }
      for (const r of all) r.classList.toggle("find-out", !keep.has(r.dataset.path));
    } else {
      for (const r of all) r.classList.remove("find-out");
    }
    if (!finder.text) { finder.box?.remove(); finder.box = null; return; }
    const box = findBox();
    box.textContent = "";
    const word = document.createElement("b");
    word.textContent = finder.text;
    const note = document.createElement("span");
    note.textContent = finder.hits.length ? finder.hits.length + (finder.hits.length === 1 ? " match" : " matches") + " · ↑↓ next · Enter open · Esc close" : "no match";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "tree-find-filter" + (filterOn() ? " is-on" : "");
    toggle.title = filterOn() ? "Show every row again (matches stay marked)" : "Hide the rows that do not match";
    toggle.innerHTML = (window.Icons?.svg?.("filter", 11) || "") + "<span>Filter</span>";
    toggle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      window.app.updateConfig("treeFilter", !filterOn());
      findPaint();
      findJump(0);
    });
    box.append(window.Icons?.svg ? Object.assign(document.createElement("i"), { className: "ic", innerHTML: window.Icons.svg("search", 11) }) : "", word, note, toggle);
    box.classList.toggle("is-miss", !finder.hits.length);
  }

  function findJump(dir) {
    if (!finder.hits.length) return;
    const all = rows();
    const cur = all.findIndex((r) => r.classList.contains("kb"));
    let next = null;
    if (dir === 0 && cur >= 0 && finder.hits.includes(all[cur])) next = all[cur];
    else if (dir >= 0) next = finder.hits.find((r) => all.indexOf(r) > (dir === 0 ? cur - 1 : cur)) || finder.hits[0];
    else next = [...finder.hits].reverse().find((r) => all.indexOf(r) < cur) || finder.hits[finder.hits.length - 1];
    if (!next) return;
    kbFocus(next);
    select([next.dataset.path], next.dataset.path);
  }

  function findClose() {
    if (!finder.text && !finder.box) return;
    finder.text = "";
    findPaint();
  }

  function findKey(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    if (finder.text) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); findClose(); return true; }
      if (e.key === "Backspace") { e.preventDefault(); finder.text = finder.text.slice(0, -1); findPaint(); findJump(0); return true; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); findJump(e.key === "ArrowDown" ? 1 : -1); return true; }
      if (e.key === "Enter") { findClose(); return false; }
      if (e.key.length === 1) { e.preventDefault(); finder.text += e.key; findPaint(); findJump(0); return true; }
      return false;
    }
    if (e.key.length === 1 && e.key !== " " && rootPath) {
      e.preventDefault();
      finder.text = e.key;
      findPaint();
      findJump(0);
      return true;
    }
    return false;
  }

  window.app.treeFind = (text) => { finder.text = String(text || ""); findPaint(); findJump(0); return finder.hits.map((r) => r.dataset.path); };

  function setupTreeKeys() {
    const host = el("file-tree");
    if (!host) return;
    host.tabIndex = 0;
    host.addEventListener("scroll", stickyLater, { passive: true });
    window.addEventListener("resize", stickyLater);
    host.addEventListener("focusout", (e) => { if (!host.contains(e.relatedTarget)) findClose(); });

    host.addEventListener("keydown", async (e) => {
      if (findKey(e)) return;
      if (/^(Arrow(Up|Down|Left|Right)|Enter| |Home|End|PageUp|PageDown)$/.test(e.key)) host.classList.add("kb-nav");
      if (/^(Home|End|PageUp|PageDown)$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const all = rows();
        if (!all.length) return;
        const at = Math.max(0, all.findIndex((r) => r.classList.contains("kb")));
        const page = Math.max(1, Math.floor(host.clientHeight / (all[0].offsetHeight || 22)) - 1);
        const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.min(all.length - 1, Math.max(0, at + (e.key === "PageDown" ? page : -page)));
        kbFocus(all[next]);
        if (e.shiftKey) selectRange(all[next].dataset.path);
        else select([all[next].dataset.path], all[next].dataset.path);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        kbMove(e.key === "ArrowDown" ? 1 : -1);
        const now = document.querySelector("#file-tree .file-item.kb");
        if (now) {
          if (e.shiftKey) selectRange(now.dataset.path);
          else select([now.dataset.path], now.dataset.path);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        select(rows().map((r) => r.dataset.path));
        return;
      }
      if (e.key === "Escape" && (selected.size > 1 || cutPaths.size)) {
        e.preventDefault();
        const kb = document.querySelector("#file-tree .file-item.kb");
        select(kb ? [kb.dataset.path] : [], kb?.dataset.path ?? null);
        if (cutPaths.size) window.fileOps?.clearClipboard?.();
        return;
      }

      const row = document.querySelector("#file-tree .file-item.kb");
      if (!row) return;

      const path = row.dataset.path;
      const isDir = row.dataset.kind === "dir";

      const nestable = row.classList.contains("has-nest");
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (isDir && !expanded.has(path)) { await toggleDir(path); kbFocus(rowEl(path)); }
        else if (nestable && !expanded.has("nest:" + path)) { await toggleNest(path); kbFocus(rowEl(path)); }
        else kbMove(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (isDir && expanded.has(path)) { await toggleDir(path); kbFocus(rowEl(path)); }
        else if (nestable && expanded.has("nest:" + path)) { await toggleNest(path); kbFocus(rowEl(path)); }
        else if (row.parentElement?.classList.contains("file-nest")) kbFocus(row.parentElement.previousElementSibling);
        else {
          let up = dirName(path);
          while (up && !rowEl(up) && up.length > String(rootPath || "").length) { const next = dirName(up); if (next === up) break; up = next; }
          kbFocus(rowEl(up));
        }
      } else if ((e.key === "Enter" || e.key === " ") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (isDir) { await toggleDir(path); kbFocus(rowEl(path)); }
        else openFile(path);
      }
    });

    host.addEventListener("mousedown", (e) => {
      host.classList.remove("kb-nav");
      findClose();
      const row = e.target.closest?.(".file-item:not(.is-empty)");
      if (row) kbFocus(row);
      if (row && e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && row.dataset.kind === "file" && !row.classList.contains("active")) {
        host.querySelectorAll(".file-item.active").forEach((n) => n.classList.remove("active"));
        row.classList.add("active");
      }
    });
  }

  let dragFile = null;
  let lastTreeSignature = "";
  let dragPath = null;

  function wireRowDrag(row, path, isDir) {
    row.draggable = true;

    row.addEventListener("dragstart", (ev) => {
      ev.stopPropagation();
      dragFile = path;
      row.classList.add("dragging");
      try {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", path);
      } catch (_) {}
    });

    row.addEventListener("dragend", () => {
      dragFile = null;
      row.classList.remove("dragging");
      for (const n of document.querySelectorAll(".file-item.drop-into")) n.classList.remove("drop-into");
    });

    if (!isDir) return;

    row.addEventListener("dragover", (ev) => {
      if (!dragFile || isUnder(path, dragFile)) return;
      ev.preventDefault();
      ev.stopPropagation();
      row.classList.add("drop-into");
    });

    row.addEventListener("dragleave", () => row.classList.remove("drop-into"));

    row.addEventListener("drop", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      row.classList.remove("drop-into");
      const from = dragFile;
      dragFile = null;
      if (from && from !== path) moveMany(dragList(from), path);
    });
  }

  async function moveEntry(from, intoDir, opts = {}) {
    const name = baseName(from);
    const target = joinPath(intoDir, name);
    if (target === from) return false;

    if (await exists(target)) {
      if (!opts.quiet) toast(name + " already exists in that folder", "warn", 4000);
      return false;
    }

    try {
      const move = () => fsx.rename(from, target);
      await (window.app.lsp?.renameFiles ? window.app.lsp.renameFiles([{ from, to: target }], move) : move());
      window.app.searchCache?.clear();
      await relocate(from, target);
      if (opts.moved) opts.moved.push({ from, to: target });
      else window.fileOps?.rememberMoves?.([{ from, to: target }]);
      if (!opts.quiet) {
        await window.app.refreshExplorer();
        toast(name + " → " + baseName(intoDir), "ok", 3000);
      }
      return true;
    } catch (err) {
      console.error("[Cooper] move failed:", from, err);
      if (!opts.quiet) toast(name + " could not be moved", "err", 4000);
      return false;
    }
  }

  function dragList(from) {
    return selected.has(from) && selected.size > 1 ? selectedPaths() : [from];
  }

  async function moveMany(list, intoDir) {
    list = list.filter((p) => !isUnder(intoDir, p) && !same(dirName(p), intoDir));
    if (!list.length) return;
    if (list.length === 1) { await moveEntry(list[0], intoDir); select([]); return; }
    let moved = 0;
    const blocked = [];
    const pairs = [];
    for (const p of list) {
      if (await moveEntry(p, intoDir, { quiet: true, moved: pairs })) moved++;
      else blocked.push(baseName(p));
    }
    window.fileOps?.rememberMoves?.(pairs);
    select([]);
    await window.app.refreshExplorer();
    if (blocked.length) {
      toast(moved + " moved · " + blocked.length + " not moved (" + blocked.slice(0, 3).join(", ") +
        (blocked.length > 3 ? "…" : "") + " already exist there or failed)", "warn", 6000);
    } else {
      toast(moved + " items → " + baseName(intoDir), "ok", 3000);
    }
  }

  window.app.moveEntry = moveEntry;

  function moveTab(from, to, after, src, dst) {
    const s0 = groups[src ?? focused] || G();
    const d0 = groups[dst ?? src ?? focused] || s0;
    if (!s0.paths.includes(from)) return;
    if (s0 !== d0) { moveToGroup(from, s0, d0, to, after); return; }
    const list = s0.paths.filter((p) => p !== from);
    let at = to ? list.indexOf(to) : -1;
    if (at < 0) at = list.length - 1;
    list.splice(after || at === list.length - 1 && !to ? at + 1 : at, 0, from);
    s0.paths = list;
    sortPinned(s0);
    renderTabs();
    saveSession();
  }

  const mru = [];
  const sw = { el: null, list: [], at: 0 };

  function touchMru(path) {
    const i = mru.indexOf(path);
    if (i >= 0) mru.splice(i, 1);
    mru.unshift(path);
    if (mru.length > 100) mru.length = 100;
  }

  function paintSwitcher() {
    if (!sw.el) {
      sw.el = document.createElement("div");
      sw.el.className = "tab-switcher";
      sw.el.setAttribute("role", "listbox");
      document.body.appendChild(sw.el);
      sw.el.addEventListener("mousedown", (e) => {
        const row = e.target.closest(".tab-switcher-row");
        if (!row) return;
        e.preventDefault();
        sw.at = Number(row.dataset.i);
        commitSwitcher();
      });
    }
    sw.el.replaceChildren();
    const head = document.createElement("div");
    head.className = "tab-switcher-head";
    head.textContent = "Recently used · keep Ctrl held, Tab moves, let go to open";
    sw.el.appendChild(head);
    sw.list.forEach((p, i) => {
      const f = openFiles.get(p);
      const row = document.createElement("div");
      row.className = "tab-switcher-row" + (i === sw.at ? " is-on" : "");
      row.dataset.i = String(i);
      const ic = document.createElement("i");
      ic.className = "ic";
      ic.innerHTML = (f?.viewer ? window.Icons?.svg?.("file", 14) : window.Icons?.file ? window.Icons.file(f?.name || p, 14) : window.Icons?.svg?.(window.Icons.forFile?.(f?.name || p), 14)) || "";
      const name = document.createElement("span");
      name.className = "tab-switcher-name";
      name.textContent = (f?.name || baseName(p)) + (f?.dirty ? " ●" : "");
      const where = document.createElement("span");
      where.className = "tab-switcher-dir";
      where.textContent = rootPath && p.startsWith(rootPath) ? dirName(p).slice(rootPath.length + 1) : dirName(p);
      row.append(ic, name, where);
      sw.el.appendChild(row);
    });
    sw.el.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
  }

  function closeSwitcher() {
    sw.el?.remove();
    sw.el = null;
    sw.list = [];
  }

  function commitSwitcher() {
    const target = sw.list[sw.at];
    closeSwitcher();
    if (target) openFile(target);
  }

  window.addEventListener("keyup", (e) => { if (sw.el && (e.key === "Control" || e.key === "Meta" || !e.ctrlKey)) commitSwitcher(); }, true);
  window.addEventListener("keydown", (e) => { if (sw.el && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSwitcher(); } else if (sw.el && e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commitSwitcher(); } }, true);
  window.addEventListener("blur", () => { if (sw.el) commitSwitcher(); });

  window.app.cycleTab = function (step) {
    const here = G().paths;
    if (!sw.el) {
      const list = mru.filter((p) => here.includes(p) && openFiles.has(p));
      for (const p of here) if (!list.includes(p)) list.push(p);
      if (activePath && list.includes(activePath)) { list.splice(list.indexOf(activePath), 1); list.unshift(activePath); }
      if (list.length < 2) return;
      sw.list = list;
      sw.at = step > 0 ? 1 : list.length - 1;
    } else {
      sw.at = (sw.at + step + sw.list.length) % sw.list.length;
    }
    paintSwitcher();
  };
  window.app.tabSwitcher = () => (sw.el ? { list: sw.list.map((p) => baseName(p)), at: sw.at } : null);
  window.app.recentTabs = () => mru.filter((p) => openFiles.has(p));

  const pinsOf = (g) => g.pinned || (g.pinned = new Set());

  function sortPinned(g) {
    const pins = pinsOf(g);
    for (const p of [...pins]) if (!g.paths.includes(p)) pins.delete(p);
    g.paths = [...g.paths.filter((p) => pins.has(p)), ...g.paths.filter((p) => !pins.has(p))];
  }

  function togglePin(path, gi) {
    const g = groups[gi ?? focused] || G();
    if (!g.paths.includes(path)) return;
    const pins = pinsOf(g);
    if (pins.has(path)) pins.delete(path);
    else { pins.add(path); if (g.preview === path) g.preview = null; }
    sortPinned(g);
    renderTabs();
    saveSession();
  }

  const isPinned = (path, g) => pinsOf(g || G()).has(path);
  window.app.togglePin = (path) => togglePin(path || activePath);
  window.app.isPinned = (path) => isPinned(path || activePath);

  async function revertFile(path) {
    const p = path || activePath;
    const f = p && openFiles.get(p);
    if (!f || f.untitled) { toast("Open a saved file to revert it", "info"); return false; }
    if (f.viewer) { await reloadFromDisk([p], { force: true }); return true; }
    if (!f.dirty) { toast(f.name + " has no unsaved changes", "info", 2500); return false; }
    const ok = await window.ui.confirm("Throw away the unsaved changes in " + f.name + " and go back to the saved file? Ctrl+Z still brings them back.", "Revert");
    if (!ok) return false;
    let fresh;
    try { const d = await fsx.readDoc(p); fresh = d.text; f.encoding = d.encoding; }
    catch (err) { toast("Could not read " + f.name + ": " + (err?.message || err), "err"); return false; }
    const model = f.model;
    const ed = groups.find((g) => g.editor?.getModel() === model)?.editor;
    const view = ed?.saveViewState();
    model.pushStackElement();
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: fresh }], () => null);
    model.pushStackElement();
    f.savedVersion = model.getAlternativeVersionId();
    f.dirty = false;
    f.conflict = false;
    dropDraft(p);
    paintDirty(p, false);
    await markStamp(f);
    if (view) ed.restoreViewState(view);
    renderTabs();
    toast(f.name + " reverted to the saved file", "ok", 2500);
    return true;
  }
  window.app.revertFile = revertFile;

  window.app.moveTab = moveTab;

  function makeTab(f, g) {
    const tab = document.createElement("div");
    tab.className = "tab"
      + (f.path === g.active ? " active" : "")
      + (f.dirty ? " dirty" : "")
      + (f.conflict ? " conflict" : "")
      + (pinsOf(g).has(f.path) ? " is-pinned" : "")
      + (g.preview === f.path ? " is-preview" : "");

    if (f.path) {
      tab.dataset.path = f.path;
      tab.title = f.untitled ? f.name + " · not saved yet (Ctrl+S saves it)"
        : f.conflict ? f.path + " — changed on disk" : f.path;
      tab.draggable = true;

      tab.addEventListener("dragstart", (e) => {
        dragPath = f.path;
        dragFrom = g.id;
        tab.classList.add("dragging");
        try {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", f.path);
        } catch (_) {}
      });

      tab.addEventListener("dragend", () => {
        dragPath = null;
        tab.classList.remove("dragging");
        for (const t of document.querySelectorAll(".tab.drop-left, .tab.drop-right")) {
          t.classList.remove("drop-left", "drop-right");
        }
      });

      tab.addEventListener("dragover", (e) => {
        if (!dragPath || (dragPath === f.path && dragFrom === g.id)) return;
        e.preventDefault();
        const rect = tab.getBoundingClientRect();
        const after = e.clientX > rect.left + rect.width / 2;
        tab.classList.toggle("drop-right", after);
        tab.classList.toggle("drop-left", !after);
      });

      tab.addEventListener("dragleave", () => {
        tab.classList.remove("drop-left", "drop-right");
      });

      tab.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const after = tab.classList.contains("drop-right");
        tab.classList.remove("drop-left", "drop-right");
        if (dragPath && !(dragPath === f.path && dragFrom === g.id)) moveTab(dragPath, f.path, after, dragFrom, g.id);
        dragPath = null;
      });
    }

    const dot = document.createElement("span");
    dot.className = "tab-dot";

    const name = document.createElement("span");
    name.className = "tab-name";
    name.textContent = f.name;

    const close = document.createElement("button");
    close.type = "button";
    const pinned = pinsOf(g).has(f.path);
    close.className = "tab-close" + (pinned ? " tab-unpin" : "");
    close.title = pinned ? "Unpin" : "Close tab";
    close.innerHTML = window.Icons?.svg(pinned ? "lock" : "x", 12) || "";
    if (g.preview === f.path) name.title = "Preview · the next file you open replaces it. Double-click or edit to keep it";

    const themed = !f.viewer && window.app.iconThemes?.lookup?.(f.name || "");
    if (themed) {
      const ic = document.createElement("span");
      ic.className = "tab-icon";
      ic.append(window.app.iconThemes.image(themed, 14));
      tab.append(dot, ic, name, close);
    } else tab.append(dot, name, close);
    return tab;
  }

  function tabKey(f, g) {
    const themed = !f.viewer && window.app.iconThemes?.lookup?.(f.name || "");
    return [f.path === g.active, !!f.dirty, !!f.conflict, pinsOf(g).has(f.path), g.preview === f.path, f.name, !!f.untitled, themed ? JSON.stringify(themed) : "", window.app.iconThemes?.version?.() ?? "", window.Icons?.svg("x", 12) || ""].join("\u0001");
  }

  function renderTabs() {
    for (const g of groups) {
      const host = g.tabs;
      if (!host) continue;
      const seen = new Set();
      const cache = g.tabCache || (g.tabCache = new Map());
      const want = [];
      for (const p of g.paths) {
        const f = openFiles.get(p);
        if (!f) continue;
        const key = tabKey(f, g);
        let hit = cache.get(p);
        if (!hit || hit.key !== key || hit.f !== f) {
          hit = { key, f, tab: makeTab(f, g) };
          cache.set(p, hit);
          if (g.shown && !g.shown.has(p)) hit.tab.classList.add("tab-enter");
        } else hit.tab.classList.remove("tab-enter");
        seen.add(p);
        want.push(hit.tab);
      }
      for (const p of [...cache.keys()]) if (!seen.has(p)) cache.delete(p);
      g.shown = seen;
      const keepScroll = host.scrollLeft;
      want.forEach((tab, i) => { if (host.children[i] !== tab) host.insertBefore(tab, host.children[i] || null); });
      while (host.children.length > want.length) host.lastElementChild.remove();
      host.scrollLeft = keepScroll;
      g.strip?.classList.toggle("is-focused", g === G());
      g.pane?.classList.toggle("is-focused", g === G());
    }
    el("tab-row")?.classList.toggle("is-empty", groups.every((g) => !g.paths.length));
    window.ui.refreshTabArrows?.();
  }

  function showIn(g, path) {
    const ed = g.editor;
    const next = openFiles.get(path);
    if (!ed || !next) return;
    const cur = g.active && openFiles.get(g.active);
    if (cur && g.active !== path && ed.getModel() === cur.model) {
      const view = ed.saveViewState();
      g.views.set(g.active, view);
      if (g.id === 0) cur.viewState = view;
    }
    if (!g.paths.includes(path)) g.paths.push(path);
    g.active = path;
    if (g === G()) activePath = path;
    ed.setModel(next.model);
    const view = g.views.get(path) || (g.id === 0 ? next.viewState : null);
    if (view) ed.restoreViewState(view);
    if (next.viewer) window.app.viewer?.show(next, { pane: g.pane, editor: ed });
    else window.app.viewer?.hide(g.pane);
  }

  function activate(path, { keepFocus = false } = {}) {
    const g = G();
    const next = openFiles.get(path);
    if (!g.editor || !next) return;
    window.ui.toggleBottomMax?.(false);
    touchMru(path);

    showIn(g, path);
    if (!next.viewer && !keepFocus) g.editor.focus();

    renderTabs();
    revealInTree(path);
    window.app.refreshStatusBar?.();
    window.app.syncUndoButtons?.();
    saveSession();

    g.tabs?.querySelector(`.tab[data-path="${CSS.escape(path)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function emptyGroup(g) {
    g.active = null;
    if (g === G()) activePath = null;
    if (welcomeModel) g.editor?.setModel(welcomeModel);
    window.app.viewer?.hide(g.pane);
    if (g === G()) {
      markActiveInTree();
      window.app.refreshStatusBar?.();
    }
  }

  function detachTab(g, path) {
    const at = g.paths.indexOf(path);
    if (at < 0) return;
    g.paths.splice(at, 1);
    if (g.active !== path) { g.views.delete(path); return; }
    g.views.delete(path);
    const next = g.paths[at] || g.paths[at - 1] || null;
    if (next) {
      g.active = null;
      showIn(g, next);
      if (g === G()) { revealInTree(next); window.app.refreshStatusBar?.(); }
      return;
    }
    if (g.id === 1) { unsplit(); return; }
    if (groups[1]) { collapseIntoFirst(); return; }
    emptyGroup(g);
  }

  function collapseIntoFirst() {
    const g0 = groups[0], g1 = groups[1];
    if (!g1) return;
    const active = g1.active;
    g0.paths = g1.paths.slice();
    g0.views = new Map(g1.views);
    g0.active = null;
    const wasFocused = focused;
    unsplit();
    focused = 0;
    if (active) showIn(g0, active);
    else emptyGroup(g0);
    activePath = g0.active;
    renderTabs();
    if (wasFocused === 1) g0.editor?.focus();
  }

  function focusGroup(i) {
    if (!groups[i]) return;
    const changed = focused !== i;
    focused = i;
    activePath = groups[i].active;
    for (const g of groups) {
      g.pane?.classList.toggle("is-focused", g.id === i);
      g.strip?.classList.toggle("is-focused", g.id === i);
    }
    if (!changed) return;
    markActiveInTree();
    window.app.refreshStatusBar?.();
    window.app.syncUndoButtons?.();
    document.dispatchEvent(new CustomEvent("cooper:editor-focus", { detail: { group: i } }));
    saveSession();
  }

  function applyRatio() {
    const card = document.querySelector(".editor-card");
    card?.style.setProperty("--split", (splitRatio * 100).toFixed(2) + "%");
    el("tab-row")?.classList.toggle("is-split", !!groups[1] && !splitDown);
    el("editor-groups")?.classList.toggle("is-down", splitDown);
    placeStrip();
    const btn = el("btn-split");
    if (btn) {
      btn.classList.toggle("active", !!groups[1]);
      btn.title = groups[1] ? "Close split, keep tabs (Ctrl+\\ opens the file on the other side)" : "Split editor (Ctrl+\\)";
    }
    el("editor-groups")?.classList.toggle("is-split", !!groups[1]);
    window.app.scheduleLayout?.();
  }

  function placeStrip() {
    const g = groups[1];
    if (!g?.strip) return;
    if (splitDown) {
      if (!g.tabHome) {
        g.tabHome = document.createElement("div");
        g.tabHome.className = "tabbar tab-row group-tabs";
      }
      if (g.pane.firstChild !== g.tabHome) g.pane.prepend(g.tabHome);
      if (g.strip.parentNode !== g.tabHome) g.tabHome.appendChild(g.strip);
    } else {
      if (g.strip.parentNode !== el("tab-row")) el("tab-row")?.appendChild(g.strip);
      g.tabHome?.remove();
    }
  }

  function setDown(on) {
    splitDown = !!on;
    try { localStorage.setItem("cooper.splitDown", splitDown ? "1" : "0"); } catch (_) {}
    applyRatio();
    for (const g of groups) g?.editor?.layout();
    window.ui.refreshTabArrows?.();
  }

  function setupSash(sash) {
    sash.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const wrap = el("editor-groups");
      const rect = wrap.getBoundingClientRect();
      document.body.classList.add("is-splitting");
      document.body.classList.toggle("is-splitting-down", splitDown);
      const move = (ev) => {
        splitRatio = Math.min(0.8, Math.max(0.2, splitDown ? (ev.clientY - rect.top) / rect.height : (ev.clientX - rect.left) / rect.width));
        applyRatio();
        for (const g of groups) g.editor?.layout();
      };
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        document.body.classList.remove("is-splitting", "is-splitting-down");
        try { localStorage.setItem("cooper.splitRatio", String(splitRatio)); } catch (_) {}
        window.ui.refreshTabArrows?.();
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    });
    sash.addEventListener("dblclick", () => {
      splitRatio = 0.5;
      try { localStorage.setItem("cooper.splitRatio", "0.5"); } catch (_) {}
      applyRatio();
    });
  }

  function makeStrip(gi) {
    const strip = document.createElement("div");
    strip.className = "tab-strip";
    strip.dataset.group = String(gi);
    const nav = (dir) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tab-nav-btn " + dir;
      b.title = dir === "left" ? "Scroll left" : "Scroll right";
      b.innerHTML = window.Icons?.svg(dir === "left" ? "chev-left" : "chev-right", 13) || "";
      b.addEventListener("click", () => window.ui.scrollTabs(dir, b));
      return b;
    };
    const tabs = document.createElement("div");
    tabs.className = "tabs";
    strip.append(nav("left"), tabs, nav("right"));
    return strip;
  }

  function ensureSplit() {
    if (groups[1]) return groups[1];
    const wrap = el("editor-groups");
    const pane = document.createElement("div");
    pane.className = "editor-group";
    pane.dataset.group = "1";
    const host = document.createElement("div");
    host.className = "editor-host";
    host.addEventListener("mousedown", (e) => e.stopPropagation());
    pane.appendChild(host);
    const sash = document.createElement("div");
    sash.className = "editor-sash";
    sash.title = "Drag to resize · double-click to make both sides equal";
    wrap.append(sash, pane);

    const strip = makeStrip(1);
    el("tab-row")?.appendChild(strip);

    const editor = monaco.editor.create(host, { ...(window.app.editorOptions?.() || {}), model: null, automaticLayout: false });
    const g = { id: 1, pane, editor, strip, tabs: strip.querySelector(".tabs"), paths: [], active: null, views: new Map(), shown: null, sash, host };
    groups[1] = g;
    wireStrip(strip, 1);
    wireEditorFocus(g);
    setupSash(sash);
    if (window.ResizeObserver) {
      g.observer = new ResizeObserver(() => editor.layout());
      g.observer.observe(host);
    }
    applyRatio();
    window.app.editorCreated?.(editor);
    return g;
  }

  function unsplit() {
    const g = groups[1];
    if (!g) return;
    if (focused === 1) { focused = 0; activePath = groups[0].active; }
    window.app.viewer?.forget?.(g.pane);
    g.observer?.disconnect();
    try { g.editor.setModel(null); } catch (_) {}
    g.editor.dispose();
    g.sash?.remove();
    g.pane.remove();
    g.strip?.remove();
    g.tabHome?.remove();
    groups.length = 1;
    applyRatio();
    renderTabs();
    window.app.editorRemoved?.(g.editor);
    window.app.refreshStatusBar?.();
    document.dispatchEvent(new CustomEvent("cooper:editor-focus", { detail: { group: 0 } }));
    saveSession();
  }

  function moveToGroup(path, src, dst, to, after) {
    if (src === dst || !openFiles.has(path)) return;
    focusGroup(dst.id);
    if (!dst.paths.includes(path)) {
      const at = to ? dst.paths.indexOf(to) : -1;
      if (at >= 0) dst.paths.splice(after ? at + 1 : at, 0, path);
      else dst.paths.push(path);
    }
    activate(path);
    const keep = groups[dst.id] === dst;
    detachTab(src, path);
    if (keep && groups.includes(dst)) focusGroup(dst.id);
    renderTabs();
    saveSession();
  }

  function splitDownCmd() {
    if (groups[1]) { setDown(true); return; }
    if (!activePath || !openFiles.has(activePath)) { toast("Open a file first, then split", "info"); return; }
    setDown(true);
    openSplit();
  }

  function splitRight() {
    if (!activePath || !openFiles.has(activePath)) { toast("Open a file first, then split", "info"); return; }
    if (!groups[1] && splitDown) setDown(false);
    openSplit();
  }

  function openSplit() {
    const path = activePath;
    const from = focused;
    ensureSplit();
    const target = from === 1 ? 0 : 1;
    focusGroup(target);
    activate(path);
  }

  function moveToOther() {
    const path = activePath;
    if (!path || !openFiles.has(path)) return;
    const src = G();
    if (!groups[1]) {
      if (src.paths.length < 2) { splitRight(); return; }
      ensureSplit();
    }
    moveToGroup(path, src, groups[src.id === 0 ? 1 : 0]);
  }

  function focusOther() {
    if (!groups[1]) return;
    const i = focused === 0 ? 1 : 0;
    focusGroup(i);
    groups[i].editor?.focus();
  }

  function joinGroups() {
    const g1 = groups[1];
    if (!g1) return;
    const g0 = groups[0];
    for (const p of g1.paths) if (!g0.paths.includes(p)) g0.paths.push(p);
    const active = g1.active;
    unsplit();
    focusGroup(0);
    if (active) activate(active);
    else renderTabs();
  }

  async function closeTab(path, gi) {
    const g = groups[gi ?? focused] || G();
    if (!g.paths.includes(path)) return closeFile(path);
    const elsewhere = groups.some((o) => o !== g && o.paths.includes(path));
    if (!elsewhere) return closeFile(path);
    if (g !== G()) focusGroup(g.id);
    detachTab(g, path);
    renderTabs();
    saveSession();
    return true;
  }

  function wireEditorFocus(g) {
    g.editor?.onDidFocusEditorWidget(() => focusGroup(groups.indexOf(g)));
  }

  function track(entry) {
    const model = entry.model;
    model.onDidChangeContent(() => {
      if (openFiles.get(entry.path) !== entry) return;
      const isDirty = model.getAlternativeVersionId() !== entry.savedVersion;
      if (isDirty) scheduleDraft(entry);
      else dropDraft(entry.path);

      if (isDirty) for (const g of groups) if (g.preview === entry.path) { g.preview = null; renderTabs(); }
      if (isDirty === entry.dirty) return;
      entry.dirty = isDirty;
      renderTabs();
      paintDirty(entry.path, isDirty);
    });
  }

  function remapExpanded(from, to) {
    const base = String(from).replace(/[\\/]+$/, "");
    for (const p of Array.from(expanded)) {
      if (!isUnder(p, base)) continue;
      expanded.delete(p);
      expanded.add(to + p.slice(base.length));
    }
  }

  async function relocate(from, to) {
    remapExpanded(from, to);
    if (!window.monaco) return;
    const list = Array.from(openFiles.entries());
    if (!list.some(([p]) => isUnder(p, from))) return;

    const next = new Map();
    let newActive = activePath;
    let activeView = null;

    for (const [p, f] of list) {
      if (!isUnder(p, from)) { next.set(p, f); continue; }

      const newPath = to + p.slice(String(from).replace(/[\\/]+$/, "").length);
      if (f.viewer) {
        const moved = { ...f, path: newPath, name: baseName(newPath) };
        next.set(newPath, moved);
        if (p === activePath) newActive = newPath;
        continue;
      }
      const text = f.model.getValue();
      const wasDirty = f.dirty;
      const view = p === activePath ? window.editor?.saveViewState() : f.viewState;

      let disk = text;
      let encoding = f.encoding || "utf-8";
      try { const d = await fsx.readDoc(newPath); disk = d.text; encoding = d.encoding; } catch (_) {}

      const uri = monaco.Uri.file(newPath);
      let model = monaco.editor.getModel(uri);
      if (model) model.setValue(disk);
      else model = monaco.editor.createModel(disk, languageFor(baseName(newPath)), uri);

      const entry = {
        path: newPath, name: baseName(newPath), model, viewState: view, dirty: false,
        savedVersion: model.getAlternativeVersionId(), stamp: null, conflict: false, encoding,
      };
      next.set(newPath, entry);
      track(entry);

      if (wasDirty && text !== disk) {
        model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
        entry.dirty = model.getAlternativeVersionId() !== entry.savedVersion;
        if (entry.dirty) scheduleDraft(entry);
      }

      dropDraft(p);
      markStamp(entry);

      if (p === activePath) { newActive = newPath; activeView = view; }
      for (const g of groups) if (g.editor?.getModel() === f.model) g.editor.setModel(model);
      f.model.dispose();
    }

    openFiles.clear();
    for (const [k, v] of next) openFiles.set(k, v);
    const base = String(from).replace(/[\\/]+$/, "");
    const remap = (p) => (p && isUnder(p, from) ? to + p.slice(base.length) : p);
    for (const g of groups) {
      g.paths = g.paths.map(remap);
      g.active = remap(g.active);
      g.views = new Map([...g.views].map(([k, v]) => [remap(k), v]));
      if (g.shown) g.shown = new Set([...g.shown].map(remap));
    }
    activePath = G().active || newActive;

    if (activePath && activeView && window.editor) window.editor.restoreViewState(activeView);
    closedStack.forEach((c) => { if (isUnder(c.path, from)) c.path = to + c.path.slice(String(from).replace(/[\\/]+$/, "").length); });

    renderTabs();
    saveSession();
    window.app.refreshStatusBar?.();
    for (const g of groups) {
      const cur = g.active && openFiles.get(g.active);
      if (cur?.viewer) window.app.viewer?.show(cur, { reload: true, pane: g.pane, editor: g.editor });
    }
  }

  async function reloadFromDisk(paths, opts = {}) {
    let stale = false;
    for (const p of paths || []) {
      const f = openFiles.get(p);
      if (!f || (f.dirty && !opts.force)) continue;
      if (f.viewer) { await refreshViewer(f); stale = true; continue; }

      let fresh;
      try { const d = await fsx.readDoc(p); fresh = d.text; f.encoding = d.encoding; }
      catch (_) { await closeFile(p, { force: true }); continue; }

      const view = p === activePath ? window.editor?.saveViewState() : null;
      if (fresh !== f.model.getValue()) f.model.setValue(fresh);
      f.dirty = false;
      f.savedVersion = f.model.getAlternativeVersionId();
      f.conflict = false;
      dropDraft(p);
      paintDirty(p, false);
      await markStamp(f);
      if (view) window.editor?.restoreViewState(view);
      stale = true;
    }
    if (stale) renderTabs();
  }

  async function closeUnder(dir) {
    for (const p of Array.from(openFiles.keys())) {
      if (isUnder(p, dir)) await closeFile(p, { force: true });
    }
  }

  async function openFile(path, opts = {}) {
    if (opts.preview && window.app.config?.previewTabs && !openFiles.has(path)) return openPreview(path, opts);
    if (!opts.preview) for (const g of groups) if (g.preview === path) { g.preview = null; renderTabs(); }
    const quiet = !!opts.quiet;
    if (!window.editor || !window.monaco) {
      if (quiet) await whenEditorReady();
      else { toast("Editor is still loading", "warn"); return; }
    }
    let keepBefore = null;
    if (openFiles.has(path)) {
      if (opts.force && openFiles.get(path).viewer) {
        const order = G().paths;
        keepBefore = order[order.indexOf(path) + 1] || null;
        await closeFile(path, { force: true, keepClosed: true });
      } else { activate(path, { keepFocus: !!opts.keepFocus }); return; }
    }

    const name = baseName(path);
    const kind = VIEW_BY_EXT.get(extOf(name));
    if (kind) return openViewer(path, kind);
    if (BINARY.has(extOf(name))) return openViewer(path, "hex");
    const size = await sizeOf(path);
    if (size > MAX_BYTES && !opts.force) return openViewer(path, "large", size);

    let doc;
    try {
      doc = await fsx.readDoc(path);
    } catch (err) {
      console.warn("[Cooper] read failed:", path, err);
      if (!quiet) toast("Could not read " + name, "err");
      return;
    }
    if (doc.binary) return openViewer(path, "hex");
    const text = doc.text;
    if (doc.encoding === "windows-1254" && !quiet) {
      toast(name + " is not UTF-8 · opened as Windows-1254 (Turkish) and saved the same way", "info", 6000);
    }

    const uri = monaco.Uri.file(path);
    let model = monaco.editor.getModel(uri);
    if (model) model.setValue(text);
    else model = monaco.editor.createModel(text, languageFor(name, text), uri);

    const entry = {
      path, name, model, viewState: null, dirty: false,
      savedVersion: model.getAlternativeVersionId(),
      stamp: null,
      conflict: false,
      encoding: doc.encoding,
    };

    track(entry);
    openFiles.set(path, entry);
    markStamp(entry);
    activate(path, { keepFocus: !!opts.keepFocus });
    if (keepBefore && G().paths.includes(keepBefore)) moveTab(path, keepBefore, false);
  }

  async function openPreview(path, opts) {
    const g = G();
    const old = g.preview;
    const oldFile = old && openFiles.get(old);
    let at = -1;
    if (old && old !== path && oldFile && !oldFile.dirty && g.paths.includes(old) && !pinsOf(g).has(old) && !groups.some((o) => o !== g && o.paths.includes(old))) {
      at = g.paths.indexOf(old);
      await closeFile(old, { force: true, keepClosed: true });
    }
    await openFile(path, { ...opts, preview: false });
    const now = G();
    if (!openFiles.has(path) || !now.paths.includes(path)) return;
    now.preview = path;
    if (at >= 0 && at < now.paths.length - 1) {
      now.paths.splice(now.paths.indexOf(path), 1);
      now.paths.splice(at, 0, path);
      sortPinned(now);
    }
    renderTabs();
  }

  async function openViewer(path, kind, size) {
    const name = baseName(path);
    const uri = monaco.Uri.from({ scheme: "cooper-viewer", path: "/" + (++viewerSeq) + "/" + name });
    const model = monaco.editor.createModel("", "plaintext", uri);
    const entry = {
      path, name, model, viewState: null, dirty: false, savedVersion: model.getAlternativeVersionId(),
      stamp: null, conflict: false, encoding: null, viewer: kind,
      size: size ?? await sizeOf(path),
    };
    openFiles.set(path, entry);
    await markStamp(entry);
    activate(path);
  }

  function openSpecial(path, name, kind) {
    if (openFiles.has(path)) { activate(path); return path; }
    const uri = monaco.Uri.from({ scheme: "cooper-viewer", path: "/" + (++viewerSeq) + "/" + name });
    const model = monaco.editor.createModel("", "plaintext", uri);
    const entry = {
      path, name, model, viewState: null, dirty: false, savedVersion: model.getAlternativeVersionId(),
      stamp: null, conflict: false, encoding: null, viewer: kind, size: 0, virtual: true,
    };
    openFiles.set(path, entry);
    activate(path);
    return path;
  }

  async function closeFile(path, opts = {}) {
    const f = openFiles.get(path);
    if (!f) return false;

    if (f.dirty && !opts.force) {
      const ok = await window.ui.confirm(`${f.name} has unsaved changes.`, "Don't save", { extra: "Save" });
      if (!ok) return false;
      if (ok === "extra") {
        activate(path);
        await window.app.saveFile();
        if (f.dirty) return false;
      }
    }
    if (!openFiles.has(path)) return false;
    if (f.viewer === "notebook") window.app.notebook?.closed?.(path);
    if (f.viewer === "terminal") window.app.terminalDock?.closed?.();

    const node = G().tabs?.querySelector(`.tab[data-path="${CSS.escape(path)}"]`);
    if (node && !opts.force) {
      node.style.maxWidth = node.offsetWidth + "px";
      requestAnimationFrame(() => node.classList.add("closing"));
      await new Promise((r) => setTimeout(r, 130));
    }

    const holder = groups.find((g) => g.active === path && g.editor?.getModel() === f.model);
    const lastView = holder ? holder.editor.saveViewState() : f.viewState;
    if (!f.untitled && !opts.keepClosed) closedStack.push({ path, viewState: lastView });
    if (closedStack.length > 20) closedStack.shift();
    openFiles.delete(path);
    const mi = mru.indexOf(path);
    if (mi >= 0) mru.splice(mi, 1);
    for (const g of groups) { if (g.preview === path) g.preview = null; g.pinned?.delete(path); }

    for (let guard = 0; guard < 4; guard++) {
      const g = groups.find((x) => x.paths.includes(path));
      if (!g) break;
      detachTab(g, path);
    }
    const fx = document.activeElement;
    const elsewhere = fx && fx !== document.body && !fx.closest(".editor-group, #editor-groups, .tab-row, #tab-row");
    if (G().active && G() === holder && !elsewhere) G().editor?.focus();

    dropDraft(path);
    f.model.dispose();
    saveSession();
    renderTabs();
    paintDirty(path, false);
    return true;
  }

  window.ui.confirm = function (message, okLabel = "Yes", opts = {}) {
    return new Promise((resolve) => {
      const modal  = el("custom-confirm-modal");
      const msg    = el("custom-confirm-message");
      const ok     = el("custom-confirm-ok");
      const cancel = el("custom-confirm-cancel");

      if (!modal || !ok || !cancel) { resolve(window.confirm(message)); return; }

      msg.textContent = message;
      ok.textContent = okLabel;
      const risky = /delete|remove|discard|close|reset|quit|stop|overwrite|undo|don't save/i.test(okLabel);
      ok.classList.toggle("danger", risky);
      ok.classList.toggle("primary", !risky);
      let extra = null;
      if (opts.extra) {
        extra = document.createElement("button");
        extra.type = "button";
        extra.id = "custom-confirm-extra";
        extra.className = "modal-btn primary";
        extra.textContent = opts.extra;
        ok.after(extra);
        extra.addEventListener("click", () => done("extra"));
      }
      modal.style.display = "flex";

      const done = (v) => {
        modal.style.display = "none";
        extra?.remove();
        ok.removeEventListener("click", yes);
        cancel.removeEventListener("click", no);
        document.removeEventListener("keydown", key, true);
        resolve(v);
      };
      const yes = () => done(true);
      const no  = () => done(false);
      const key = (e) => {
        if (e.key === "Escape") { e.preventDefault(); no(); }
        else if (e.key === "Enter") { e.preventDefault(); if (document.activeElement === cancel) no(); else if (extra && document.activeElement !== ok) done("extra"); else yes(); }
      };

      ok.addEventListener("click", yes);
      cancel.addEventListener("click", no);
      document.addEventListener("keydown", key, true);
      ok.focus();
    });
  };

  window.ui.prompt = function (title, initial = "", okLabel = "OK", opts = {}) {
    return new Promise((resolve) => {
      const modal  = el("custom-prompt-modal");
      const head   = el("custom-prompt-title");
      const input  = el("custom-prompt-input");
      const ok     = el("custom-prompt-ok");
      const cancel = el("custom-prompt-cancel");

      if (!modal || !input || !ok || !cancel) { resolve(window.prompt(title, initial)); return; }

      head.textContent = title;
      input.value = initial;
      ok.textContent = okLabel;
      modal.style.display = "flex";

      const done = (v) => {
        modal.style.display = "none";
        ok.removeEventListener("click", yes);
        cancel.removeEventListener("click", no);
        document.removeEventListener("keydown", key, true);
        resolve(v);
      };
      const yes = () => done(input.value.trim() || null);
      const no  = () => done(null);
      const key = (e) => {
        if (e.key === "Escape") { e.preventDefault(); no(); }
        else if (e.key === "Enter") { e.preventDefault(); yes(); }
      };

      ok.addEventListener("click", yes);
      cancel.addEventListener("click", no);
      document.addEventListener("keydown", key, true);

      input.focus();

      const dot = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 && opts.stem !== false ? dot : input.value.length);
    });
  };

  let watchStarting = false;
  let watchAgain = false;

  async function startWatch() {
    if (watchStarting) { watchAgain = true; return; }
    watchStarting = true;
    try {
      await stopWatch();
      if (!rootPath || !TA()?.fs?.watch) return;
      const target = rootPath;
      const off = await TA().fs.watch(target, onDiskChange, { recursive: true, delayMs: 500 });
      if (rootPath !== target) { try { await off(); } catch (_) {} watchAgain = true; return; }
      unwatch = off;
    } catch (err) {
      console.warn("[Cooper] fs.watch unavailable or denied:", err);
    } finally {
      watchStarting = false;
      if (watchAgain) { watchAgain = false; startWatch(); }
    }
  }

  async function stopWatch() {
    try { if (typeof unwatch === "function") await unwatch(); } catch (_) {}
    unwatch = null;
  }

  function watchIgnored(p) {
    if (!rootPath) return true;
    const base = rootPath.replace(/[\\/]+$/, "");
    const rel = String(p).slice(base.length + 1);
    if (!rel) return false;

    const c = window.app.config;
    const heavy = window.app.HEAVY_FOLDERS || [];
    const segments = rel.split(/[\\/]/);

    if (segments.some((seg) => seg === ".git")) return true;

    return segments.some((seg) =>
      (c.excludeHeavyFolders && heavy.includes(seg)) ||
      (!c.showHiddenFiles && seg.length > 1 && seg.startsWith("."))
    );
  }

  function onlyRead(e) {
    const k = e?.type;
    return !!k && typeof k === "object" && Object.keys(k).length === 1 && "access" in k;
  }

  function eventPaths(ev) {
    const out = [];
    const take = (e) => { if (e && Array.isArray(e.paths) && !onlyRead(e)) out.push(...e.paths); };
    if (Array.isArray(ev)) ev.forEach(take); else take(ev);
    return out;
  }

  const changedPaths = new Set();
  let lastIndexAt = 0;
  let indexTimer = 0;

  function onDiskChange(ev) {
    const paths = eventPaths(ev).filter((p) => !watchIgnored(p));
    if (!paths.length) return;

    paths.forEach((p) => changedPaths.add(p));
    clearTimeout(watchTimer);
    watchTimer = setTimeout(flushDiskChanges, 700);
  }

  async function flushDiskChanges() {
    const changed = Array.from(changedPaths);
    changedPaths.clear();
    window.app.searchCache?.drop(changed);
    if (changed.length) document.dispatchEvent(new CustomEvent("cooper:disk-changed", { detail: { paths: changed } }));
    if (!changed.length || !rootPath) return;

    let tabsStale = false;
    const reloaded = [];
    const reloadedInfo = [];
    for (const p of changed) {
      const f = openFiles.get(p);
      if (!f) continue;
      if (f.viewer) { await refreshViewer(f); continue; }

      if (f.dirty) {
        const now = await diskStamp(p);
        if (now && f.stamp && now !== f.stamp && !f.conflict) {
          f.conflict = true;
          tabsStale = true;
          toast(f.name + " changed outside Cooper — you will be asked on save", "warn", 6000);
        }
        continue;
      }

      try {
        const d = await fsx.readDoc(p);
        const fresh = d.text;
        f.encoding = d.encoding;
        if (fresh === f.model.getValue()) continue;

        const view = p === activePath ? window.editor?.saveViewState() : null;
        const before = f.model.getValue();
        f.model.setValue(fresh);
        reloadedInfo.push({ path: p, before, after: fresh });
        f.dirty = false;
        f.savedVersion = f.model.getAlternativeVersionId();
        f.conflict = false;
        dropDraft(p);
        paintDirty(p, false);
        await markStamp(f);
        reloaded.push(f.name);
        tabsStale = true;
        if (view) window.editor?.restoreViewState(view);
      } catch (_) {  }
    }
    if (reloaded.length) {
      toast(reloaded.length === 1
        ? reloaded[0] + " reloaded from disk"
        : reloaded.length + " files reloaded from disk", "info", 4000);
    }
    if (tabsStale) renderTabs();
    if (reloadedInfo.length) document.dispatchEvent(new CustomEvent("cooper:disk-reloaded", { detail: { files: reloadedInfo } }));

    const base = rootPath.replace(/[\\/]+$/, "");
    const visible = changed.some((p) => {
      const dir = dirName(p);
      return dir === base || expanded.has(dir);
    });
    if (visible) {
      await renderTree();
      markActiveInTree();
    }
    window.app.scheduleGit?.(400);

    if (Date.now() - lastIndexAt > 5000) {
      lastIndexAt = Date.now();
      buildIndex();
    } else {
      clearTimeout(indexTimer);
      indexTimer = setTimeout(() => {
        lastIndexAt = Date.now();
        buildIndex();
      }, 5000);
    }
  }

  async function setupDragDrop() {
    const wv = TA()?.webview?.getCurrentWebview?.();
    if (!wv?.onDragDropEvent) return;
    try {
      let ratio = window.devicePixelRatio || 1;
      try { ratio = await TA().window.getCurrentWindow().scaleFactor(); } catch (_) {}
      const toAi = (payload) => {
        const at = window.app.aiAttach;
        if (!at?.dropAt || !payload.position) return false;
        const k = ratio * (window.app.uiZoom?.() || 1);
        return at.dropAt(payload.position.x / k, payload.position.y / k, payload.type === "over" || payload.type === "enter");
      };
      const toTerm = (payload) => {
        if (!window.app.terminalDropAt || !payload.position) return false;
        const k = ratio * (window.app.uiZoom?.() || 1);
        return window.app.terminalDropAt(payload.position.x / k, payload.position.y / k, payload.type === "over" || payload.type === "enter");
      };
      await wv.onDragDropEvent(async ({ payload }) => {
        const leave = payload.type === "leave";
        const ai = leave ? (window.app.aiAttach?.dropAt?.(-1, -1, false), false) : toAi(payload);
        const term = leave ? (window.app.terminalDropAt?.(-1, -1, false), false) : !ai && toTerm(payload);
        if (payload.type === "over" || payload.type === "enter") { document.body.classList.toggle("drop-target", !ai && !term); return; }
        document.body.classList.remove("drop-target");
        if (payload.type !== "drop") return;

        const paths = payload.paths || [];
        if (!paths.length) return;
        if (ai) { window.app.aiAttach.dropAt(-1, -1, false); await window.app.aiAttach.addPaths(paths); return; }
        if (term) {
          const k = ratio * (window.app.uiZoom?.() || 1);
          window.app.terminalDrop(paths, payload.position.x / k, payload.position.y / k);
          return;
        }

        const info = await fsx.stat(paths[0]);
        if (info?.isDirectory) window.app.openFolder(paths[0]);
        else for (const p of paths.slice(0, 8)) await openFile(p);
      });
    } catch (err) {
      console.warn("[Cooper] drag and drop setup failed:", err);
    }
  }

  window.app.openFolder = async function (preset) {
    let path = preset;

    if (!path) {
      if (!TA()) {
        toast("No Tauri API — is withGlobalTauri on?", "err", 6000);
        console.error("[Cooper] window.__TAURI__ is undefined");
        return;
      }
      if (!TA().dialog) {
        toast("dialog plugin is not registered — is .plugin(tauri_plugin_dialog::init()) in main.rs?", "err", 7000);
        console.error("[Cooper] window.__TAURI__.dialog is undefined");
        return;
      }
      if (!TA().fs) {
        toast("fs plugin is not registered — is .plugin(tauri_plugin_fs::init()) in main.rs?", "err", 7000);
        console.error("[Cooper] window.__TAURI__.fs is undefined");
        return;
      }

      try {
        path = await pickFolder();
      } catch (err) {
        console.error("[Cooper] dialog.open:", err);
        toast("Could not open the folder dialog: " + (err?.message || err), "err", 7000);
        return;
      }
    }
    if (!path) return;

    let there = true;
    try { there = await exists(path); } catch (_) { there = false; }
    if (!there) {
      window.app.rememberFolder?.("");
      if (preset) {
        toast("Last folder not found: " + baseName(path), "warn", 5000);
      } else {
        toast("Folder not found: " + path, "err", 6000);
      }
      return;
    }

    if (rootPath && rootPath !== path && !(await closeAll())) return;

    await window.app.trust?.check?.(path);

    rootPath = path;
    lastTreeSignature = "";
    expanded.clear();
    showAll.clear();
    selected.clear();
    cutPaths.clear();
    anchorPath = null;
    window.app.searchCache?.clear();
    window.app.forgetProject?.();
    window.app.refreshStartTitle?.();
    window.app.rememberFolder?.(path);
    document.dispatchEvent(new CustomEvent("cooper:folder-changed", { detail: { root: path } }));

    const header = el("project-header");
    const title = el("project-title");
    if (header) header.style.display = "";
    if (title) { title.textContent = baseName(path); title.title = path; }

    const left = el("left-panel");
    if (left && !left.classList.contains("open")) window.ui.togglePanel("explorer");

    await renderTree();
    buildIndex();
    startWatch();
    window.app.scheduleGit?.(200);
    performance.mark("cooper:tree");
    await whenEditorReady();
    if (rootPath !== path) return;
    await restoreSession();
    performance.mark("cooper:session");
    document.dispatchEvent(new CustomEvent("cooper:folder-shown"));
    await offerDrafts(rootPath);
  };

  window.app.refreshExplorer = async function () {
    await renderTree();
    await buildIndex();
  };

  window.app.closeFolder = async function () {
    if (!(await closeAll())) return;
    await stopWatch();
    rootPath = null;
    expanded.clear();
    showAll.clear();
    window.app.searchCache?.clear();
    fileIndex = [];
    folderCount = 0;
    window.app.rememberFolder?.("");
    document.dispatchEvent(new CustomEvent("cooper:folder-changed", { detail: { root: null } }));

    const header = el("project-header");
    if (header) header.style.display = "none";

    await renderTree();
  };

  window.app.openFile = openFile;
  window.app.closeFile = closeFile;

  window.app.explorer = {
    root: () => rootPath,
    index: () => fileIndex,
    saveSession,
    counts: () => ({ files: fileIndex.length, folders: folderCount }),
    openPaths: () => Array.from(openFiles.keys()),
    isDirty: (p) => !!openFiles.get(p)?.dirty,
    activate: (p) => { if (openFiles.has(p)) activate(p); },
    isUntitled,
    closeTab,
    openSpecial,
    tabPaths: () => G().paths.slice(),
    split: splitRight,
    splitDown: splitDownCmd,
    flipSplit: () => setDown(!splitDown),
    splitIsDown: () => !!groups[1] && splitDown,
    moveToOther,
    focusOther,
    joinGroups,
    isSplit: () => !!groups[1],
    focusedGroup: () => focused,
    layout: () => groups.map((g) => ({ paths: g.paths.slice(), active: g.active })),
    selection: selectedPaths,
    select,
    setCut,
    kindOf: (p) => rowEl(p)?.dataset.kind || null,
    focusRow: (p) => { const r = rowEl(p); if (r) kbFocus(r); return !!r; },
    moveMany,
    viewerOf: (p) => {
      const f = openFiles.get(p);
      return f?.viewer ? { kind: f.viewer, size: f.size, name: f.name } : null;
    },
    nameOf: (p) => openFiles.get(p)?.name || baseName(p),
    newFile: (opts) => newUntitled(opts),
    saveAs: (opts) => saveAs(opts),
    active: () => activePath,
    refresh: () => window.app.refreshExplorer(),
    rerender: () => renderTree(),
    reveal: revealInTree,
    holdRender,
    restamp: async (p) => { const f = openFiles.get(p); if (f) await markStamp(f); },
    setViewerDirty: (p, on) => {
      const f = openFiles.get(p);
      if (!f) return;
      f.dirty = !!on;
      paintDirty(p, !!on);
    },
    expand: (p) => expanded.add(p),
    collapseAll: async () => { expanded.clear(); await renderTree(); },
    clearFocus: clearKb,
    open: openFile,
    close: closeFile,
    closeUnder,
    relocate,
    reload: reloadFromDisk,
    textOf: (p) => {
      const f = openFiles.get(p);
      return f && !f.viewer && f.model ? f.model.getValue() : null;
    },
    applyText: async (p, text) => {
      const f = openFiles.get(p);
      if (!f || f.viewer || !f.model || f.untitled) return false;
      if (f.model.getValue() !== text) {
        f.model.pushStackElement();
        f.model.pushEditOperations([], [{ range: f.model.getFullModelRange(), text }], () => null);
        f.model.pushStackElement();
      }
      const encoding = await writeEntry(f, p);
      if (!encoding) return false;
      f.encoding = encoding;
      f.dirty = false;
      f.conflict = false;
      f.savedVersion = f.model.getAlternativeVersionId();
      dropDraft(p);
      await markStamp(f);
      renderTabs();
      paintDirty(p, false);
      return true;
    },
    isUnder,
    isBinary: (name) => BINARY.has(extOf(name)),
    languageFor,
    encodingOf: (p) => openFiles.get(p)?.encoding || null,
    setEncoding: (p, enc) => {
      const f = openFiles.get(p);
      if (!f || !fsx.encodings[enc]) return false;
      f.encoding = enc;
      f.savedVersion = -1;
      f.dirty = true;
      renderTabs();
      paintDirty(p, true);
      return true;
    },
  };

  const formatThenSave = window.app.saveFile;

  const DRAFT_PREFIX = "cooper.draft:";
  const DRAFT_MAX = 300000;
  const DRAFT_AGE = 7 * 24 * 60 * 60 * 1000;
  const draftTimers = new Map();

  function draftKey(path) {
    return DRAFT_PREFIX + path;
  }

  function writeDraft(entry) {
    if (!entry || !entry.dirty) return;
    const text = entry.model.getValue();
    if (text.length > DRAFT_MAX) return;
    try {
      localStorage.setItem(draftKey(entry.path), JSON.stringify({ text, at: Date.now() }));
    } catch (_) {}
  }

  function dropDraft(path) {
    try { localStorage.removeItem(draftKey(path)); } catch (_) {}
    const t = draftTimers.get(path);
    if (t) { clearTimeout(t); draftTimers.delete(path); }
  }

  function scheduleDraft(entry) {
    const old = draftTimers.get(entry.path);
    if (old) clearTimeout(old);
    draftTimers.set(entry.path, setTimeout(() => writeDraft(entry), 1500));
  }

  function listDrafts(root) {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(DRAFT_PREFIX)) continue;
        const path = key.slice(DRAFT_PREFIX.length);
        if (root && !isUnder(path, root)) continue;
        let data = null;
        try { data = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
        if (!data || !data.text) { localStorage.removeItem(key); continue; }
        if (Date.now() - (data.at || 0) > DRAFT_AGE) { localStorage.removeItem(key); continue; }
        out.push({ path, text: data.text, at: data.at });
      }
    } catch (_) {}
    return out;
  }

  async function offerDrafts(root) {
    const drafts = listDrafts(root);
    if (!drafts.length) return;

    const names = drafts.slice(0, 3).map((d) => baseName(d.path)).join(", ");
    const more = drafts.length > 3 ? ` and ${drafts.length - 3} more` : "";
    const ok = await window.ui.confirm(
      `Unsaved changes found in ${drafts.length} file(s) (${names}${more}). Restore them?`,
      "Restore"
    );

    if (!ok) {
      for (const d of drafts) dropDraft(d.path);
      return;
    }

    let restored = 0;
    for (const d of drafts) {
      try {
        if (!(await exists(d.path))) { dropDraft(d.path); continue; }
        await openFile(d.path, { quiet: true });
        const f = openFiles.get(d.path);
        if (!f) continue;
        if (f.model.getValue() !== d.text) {
          f.model.setValue(d.text);
          f.dirty = true;
        }
        restored++;
      } catch (_) {}
    }

    renderTabs();
    toast(restored + " files restored — remember to save", "ok", 6000);
  }

  window.app.clearDrafts = function () {
    for (const d of listDrafts(null)) dropDraft(d.path);
  };

  async function diskStamp(path) {
    try {
      const st = await fsx.stat(path);
      if (!st) return null;
      return String(st.size ?? "") + ":" + String(st.mtime ?? st.modifiedAt ?? st.mtimeMs ?? "");
    } catch (_) { return null; }
  }

  async function refreshViewer(f) {
    if (f.viewer === "notebook") {
      const now = await diskStamp(f.path);
      if (!now || now === f.stamp) return;
      f.stamp = now;
      if (window.app.notebook?.isDirty?.(f.path)) { toast(f.name + " changed on disk · saving will replace those changes with yours", "warn", 7000); return; }
      await window.app.notebook?.reload?.(f.path);
      return;
    }
    f.size = await sizeOf(f.path);
    await markStamp(f);
    if (activePath === f.path) window.app.viewer?.show(f, { reload: true });
  }

  async function markStamp(f) {
    if (!f || f.untitled) return;
    f.stamp = await diskStamp(f.path);
  }

  async function resolveConflict(f) {
    const keep = await window.ui.confirm(
      f.name + " changed outside Cooper. Write your version?",
      "Write mine"
    );
    if (keep) return true;

    try {
      const d = await fsx.readDoc(f.path);
      const fresh = d.text;
      f.encoding = d.encoding;
      const view = f.path === activePath ? window.editor?.saveViewState() : null;
      f.model.setValue(fresh);
      f.dirty = false;
      f.conflict = false;
      f.savedVersion = f.model.getAlternativeVersionId();
      dropDraft(f.path);
      await markStamp(f);
      if (view) window.editor?.restoreViewState(view);
      renderTabs();
      paintDirty(f.path, false);
      toast(f.name + " loaded from disk", "ok", 3000);
    } catch (_) {
      toast("Could not read from disk", "err");
    }
    return false;
  }

  window.app.saveFile = async function (opts = {}) {
    const auto = !!opts?.auto;
    const f = activePath && openFiles.get(activePath);
    if (!f) { if (!auto) toast("Nothing to save yet", "warn"); return; }
    if (auto && !f.dirty) return;
    if (f.untitled) { if (!auto) await saveAs(); return; }
    if (f.viewer === "notebook") {
      if (auto && !f.dirty) return;
      try {
        await window.app.notebook.save(f.path);
        await markStamp(f);
        if (!auto) toast("Saved " + f.name, "ok", 1500);
      } catch (e) { toast("Could not save " + f.name + ": " + (e?.message || e), "err", 6000); }
      return;
    }
    if (f.viewer) { if (!auto) toast(f.name + " is shown as a preview · there is nothing to save", "info"); return; }

    await formatThenSave.apply(this, arguments);

    if (f.stamp) {
      const now = await diskStamp(f.path);
      if (now && now !== f.stamp) {
        const overwrite = await resolveConflict(f);
        if (!overwrite) return;
      }
    }

    const before = f.model.getValueLength() < 2000000 ? await fsx.readText(f.path).catch(() => null) : null;
    try {
      const encoding = await writeEntry(f, f.path);
      if (!encoding) return;
      f.encoding = encoding;
      f.dirty = false;
      f.conflict = false;
      f.savedVersion = f.model.getAlternativeVersionId();
      dropDraft(f.path);
      document.dispatchEvent(new CustomEvent("cooper:saved", { detail: { path: f.path, text: f.model.getValue(), before } }));
      await markStamp(f);
      renderTabs();
      paintDirty(f.path, false);
      if (!auto) toast(f.name + " saved", "ok");
    } catch (err) {
      console.warn("[Cooper] write failed:", f.path, err);
      toast("Could not save " + f.name, "err");
    }
  };

  async function writeEntry(f, path) {
    const enc = f.encoding || "utf-8";
    try {
      await fsx.writeDoc(path, f.model.getValue(), enc);
      return enc;
    } catch (err) {
      if (!err?.unencodable) throw err;
      const ok = await window.ui.confirm(
        f.name + " is " + fsx.encodingName(enc) + " and " + err.message.replace(/ cannot.*/, "") +
        " has no place in it. Save the file as UTF-8 instead?", "Save as UTF-8");
      if (!ok) return null;
      await fsx.writeDoc(path, f.model.getValue(), "utf-8");
      return "utf-8";
    }
  }

  function newUntitled(opts = {}) {
    if (!window.editor || !window.monaco) { toast("Editor is still loading", "warn"); return null; }
    let n = Number(opts.n) || 0;
    if (!n || openFiles.has(UNTITLED + n)) {
      n = untitledSeq + 1;
      while (openFiles.has(UNTITLED + n)) n++;
    }
    untitledSeq = Math.max(untitledSeq, n);

    const path = UNTITLED + n;
    const name = "Untitled-" + n;
    const text = opts.text || "";
    const uri = monaco.Uri.from({ scheme: "untitled", path: "/" + name });
    let model = monaco.editor.getModel(uri);
    if (model) model.setValue(text);
    else model = monaco.editor.createModel(text, opts.language || "plaintext", uri);

    const entry = {
      path, name, model, viewState: null, dirty: !!text,
      savedVersion: text ? -1 : model.getAlternativeVersionId(),
      stamp: null, conflict: false, encoding: "utf-8", untitled: true,
    };
    track(entry);
    openFiles.set(path, entry);
    if (entry.dirty) scheduleDraft(entry);
    if (opts.activate === false) { G().paths.push(path); renderTabs(); }
    else activate(path);
    return path;
  }

  function suggestedName(f) {
    if (!f.untitled) return f.name;
    const lang = f.model.getLanguageId();
    const ext = lang === "plaintext" ? ".txt"
      : (window.monaco?.languages.getLanguages().find((l) => l.id === lang)?.extensions || [])[0] || ".txt";
    return f.name.toLowerCase() + ext;
  }

  async function saveAs(opts = {}) {
    const f = activePath && openFiles.get(activePath);
    if (!f) { toast("Nothing to save yet", "warn"); return false; }
    if (f.viewer) { toast(f.name + " is shown as a preview · copy it in the file tree instead", "info"); return false; }

    let target = opts.path;
    if (!target) {
      if (!TA()?.dialog?.save) { toast("The save dialog is not available", "err"); return false; }
      const dir = f.untitled ? rootPath : dirName(f.path);
      try {
        target = await TA().dialog.save({
          title: f.untitled ? "Save " + f.name : "Save " + f.name + " as",
          defaultPath: dir ? joinPath(dir, suggestedName(f)) : suggestedName(f),
        });
      } catch (err) {
        console.error("[Cooper] dialog.save:", err);
        toast("Could not open the save dialog: " + (err?.message || err), "err", 7000);
        return false;
      }
    }
    if (!target) return false;
    if (!f.untitled && same(target, f.path)) { await window.app.saveFile(); return true; }
    if (openFiles.get(activePath) !== f) return false;

    await formatThenSave.call(this, {});

    let encoding;
    try {
      encoding = await writeEntry(f, target);
    } catch (err) {
      console.warn("[Cooper] write failed:", target, err);
      toast("Could not save " + baseName(target) + ": " + (err?.message || err), "err", 7000);
      return false;
    }
    if (!encoding) return false;

    await adopt(f, target, encoding);
    toast(f.untitled ? baseName(target) + " saved" : "Saved as " + baseName(target), "ok");
    return true;
  }

  async function adopt(f, target, encoding) {
    const wasActive = activePath === f.path;
    const view = wasActive ? window.editor?.saveViewState() : f.viewState;

    const other = openFiles.get(target);
    if (other && other !== f) await closeFile(target, { force: true });

    const name = baseName(target);
    const text = f.model.getValue();
    const uri = monaco.Uri.file(target);
    let model = monaco.editor.getModel(uri);
    if (model) model.setValue(text);
    else model = monaco.editor.createModel(text, languageFor(name, text), uri);
    if (model.getEOL() !== f.model.getEOL()) {
      model.setEOL(f.model.getEOL() === "\r\n"
        ? monaco.editor.EndOfLineSequence.CRLF
        : monaco.editor.EndOfLineSequence.LF);
    }

    const entry = {
      path: target, name, model, viewState: view, dirty: false,
      savedVersion: model.getAlternativeVersionId(), stamp: null, conflict: false, encoding,
    };
    track(entry);

    openFiles.delete(f.path);
    openFiles.set(target, entry);
    for (const g of groups) {
      if (!g.paths.includes(f.path)) continue;
      g.paths = g.paths.map((p) => (p === f.path ? target : p));
      const old = g.views.get(f.path);
      g.views.delete(f.path);
      if (old) g.views.set(target, old);
      if (g.active === f.path) {
        if (g.editor?.getModel() === f.model) g.views.set(target, g.editor.saveViewState());
        g.active = null;
        showIn(g, target);
      }
    }
    activePath = G().active;

    dropDraft(f.path);
    paintDirty(f.path, false);
    renderTabs();
    if (wasActive) G().editor?.focus();
    f.model.dispose();

    await markStamp(entry);
    saveSession();
    if (rootPath && isUnder(target, rootPath)) {
      window.app.searchCache?.drop([target]);
      await window.app.refreshExplorer();
      markActiveInTree();
    }
    window.app.scheduleGit?.(300);
  }

  function restoreUntitled() {
    const drafts = listDrafts(null)
      .filter((d) => isUntitled(d.path))
      .sort((a, b) => Number(a.path.slice(UNTITLED.length)) - Number(b.path.slice(UNTITLED.length)));
    let restored = 0;
    for (const d of drafts) {
      if (openFiles.has(d.path)) continue;
      dropDraft(d.path);
      if (newUntitled({ n: d.path.slice(UNTITLED.length), text: d.text, activate: false })) restored++;
    }
    if (restored) {
      toast(restored === 1 ? "An unsaved new file was restored" : restored + " unsaved new files were restored", "info", 5000);
    }
  }

  function tabMenu(tab, gi, x, y) {
    const path = tab.dataset.path;
    const f = openFiles.get(path);
    if (!f) return;
    const pick = () => { focusGroup(gi); activate(path); };
    const list = () => [...(groups[gi]?.paths || [])];
    const closeMany = async (paths) => { for (const p of paths) if (!(await closeTab(p, gi))) break; };
    const key = (id) => window.app.keys?.label?.(id) || "";
    const right = list().slice(list().indexOf(path) + 1);
    const pinnedHere = (p) => isPinned(p, groups[gi]);
    const rel = rootPath && path.startsWith(rootPath) ? path.slice(rootPath.length + 1) : path;
    const copy = async (text, what) => {
      try { await navigator.clipboard.writeText(text); toast(what + " copied", "ok", 1500); }
      catch (_) { toast("Could not copy the " + what.toLowerCase(), "err"); }
    };
    const items = [
      { label: "Save", icon: "save", keys: key("file.save"), run: async () => { pick(); await window.app.saveFile(); } },
      { label: "Save as…", icon: "save", keys: key("file.saveAs"), run: async () => { pick(); await saveAs(); } },
      null,
      { label: isPinned(path, groups[gi]) ? "Unpin" : "Pin", icon: "lock", run: () => togglePin(path, gi) },
      !f.untitled && f.dirty && !f.viewer && { label: "Revert to the saved file", icon: "undo", run: () => { pick(); revertFile(path); } },
      null,
      { label: "Close", icon: "x", keys: key("file.close"), run: () => closeTab(path, gi) },
      { label: "Close others", icon: "x", run: () => closeMany(list().filter((p) => p !== path && !pinnedHere(p))), disabled: list().filter((p) => p !== path && !pinnedHere(p)).length < 1 },
      { label: "Close to the right", icon: "x", run: () => closeMany(right.filter((p) => !pinnedHere(p))), disabled: !right.filter((p) => !pinnedHere(p)).length },
      { label: "Close saved", icon: "x", run: () => closeMany(list().filter((p) => !openFiles.get(p)?.dirty && !pinnedHere(p))) },
      { label: "Close all", icon: "x", run: () => closeMany(list().filter((p) => !pinnedHere(p))) },
      null,
      { label: groups[1] ? "Open in other side" : "Split right", icon: "split", keys: key("view.splitRight"), run: () => { pick(); splitRight(); } },
      !groups[1] && { label: "Split down", icon: "split", run: () => { pick(); splitDownCmd(); } },
      groups[1] && { label: splitDown ? "Put the sides next to each other" : "Put the sides above each other", icon: "split", run: () => setDown(!splitDown) },
      { label: groups[1] ? "Move to other side" : "Move to new side", icon: "split", keys: key("view.moveToOther"), run: () => { pick(); moveToOther(); } },
      groups[1] && { label: "Close split (keep tabs)", icon: "split", run: () => joinGroups() },
    ];
    if (!f.untitled) {
      items.push(
        null,
        { label: "Reveal in file tree", icon: "folder-open", run: () => {
          window.ui.showLeft?.("explorer");
          revealInTree(path);
        } },
        { label: "Copy path", icon: "link", run: () => copy(path, "Path") },
        { label: "Copy relative path", icon: "link", run: () => copy(rel, "Relative path") },
        window.app.gitExtra && !f.viewer && { label: "File history", icon: "history", run: () => window.app.gitExtra.showHistory(path) },
        window.app.workspace && !f.viewer && { label: "Compare with a saved version…", icon: "history", run: () => window.app.workspace.compareVersion(path) },
      );
    }
    const r = tab.getBoundingClientRect();
    window.ui.menuAt(x ?? r.left, y ?? r.bottom + 2, items.filter((it) => it !== false && it !== undefined), { title: f.name, cls: "tab-menu" });
  }

  window.app.newFile = newUntitled;
  window.app.saveAs = saveAs;

  const updateConfig = window.app.updateConfig;
  window.app.updateConfig = function (key, value) {
    const out = updateConfig.apply(this, arguments);
    if (rootPath && (key === "showHiddenFiles" || key === "excludeHeavyFolders" || key === "treeSort" || key === "compactFolders" || key === "nestFiles")) {
      window.app.refreshExplorer();
    }
    return out;
  };

  function wire() {
    el("file-tree")?.addEventListener("click", (e) => {
      const row = e.target.closest(".file-item");
      if (!row) { if (rootPath) { clearKb(); select([]); } return; }
      if (row.classList.contains("is-empty")) return;
      if (row.classList.contains("is-more")) { showAll.add(row.dataset.more); renderTree(); return; }
      const p = row.dataset.path;
      if (e.ctrlKey || e.metaKey) { toggleSelected(p); return; }
      if (e.shiftKey) { selectRange(p); return; }
      select([p], p);
      if (row.dataset.kind === "dir") { toggleDir(p); return; }
      if (row.classList.contains("has-nest") && e.target.closest(".nest-toggle")) { toggleNest(p); return; }
      const tree = el("file-tree");
      Promise.resolve(openFile(p, { preview: e.detail <= 1 })).then(() => {
        if (e.detail > 1) return;
        if (document.activeElement?.closest?.(".monaco-editor") || document.activeElement === document.body) tree?.focus({ preventScroll: true });
      });
    });
    el("file-tree")?.addEventListener("dblclick", (e) => {
      const row = e.target.closest(".file-item");
      if (!row || row.dataset.kind !== "file" || e.ctrlKey || e.metaKey || e.shiftKey) return;
      Promise.resolve(openFile(row.dataset.path)).then(() => { if (!openFiles.get(row.dataset.path)?.viewer) G().editor?.focus(); });
    });

    const strip0 = document.querySelector('#tab-row .tab-strip[data-group="0"]');
    groups[0].strip = strip0;
    groups[0].tabs = el("tabs-container");
    groups[0].pane = document.querySelector('.editor-group[data-group="0"]');
    if (strip0) wireStrip(strip0, 0);
    window.addEventListener("resize", () => window.ui.refreshTabArrows?.());

    setupTreeKeys();
    setupTreeDrop();
    setupDragDrop();
    renderTabs();
  }

  function wireStrip(strip, gi) {
    const tabs = strip.querySelector(".tabs");
    const index = () => {
      const i = groups.findIndex((g) => g.strip === strip);
      return i < 0 ? gi : i;
    };
    strip.addEventListener("mousedown", () => focusGroup(index()), true);
    tabs.addEventListener("click", (e) => {
      const tab = e.target.closest(".tab");
      if (!tab?.dataset.path) return;
      const i = index();
      if (e.target.closest(".tab-unpin")) togglePin(tab.dataset.path, i);
      else if (e.target.closest(".tab-close")) closeTab(tab.dataset.path, i);
      else { focusGroup(i); activate(tab.dataset.path); }
    });
    tabs.addEventListener("auxclick", (e) => {
      if (e.button !== 1) return;
      const tab = e.target.closest(".tab");
      if (!tab?.dataset.path) return;
      e.preventDefault();
      if (isPinned(tab.dataset.path, groups[index()])) { toast("This tab is pinned · unpin it to close it", "info", 2500); return; }
      closeTab(tab.dataset.path, index());
    });
    tabs.addEventListener("dblclick", (e) => {
      const hit = e.target.closest(".tab[data-path]");
      if (hit) { const g = groups[index()]; if (g?.preview === hit.dataset.path) { g.preview = null; renderTabs(); } return; }
      focusGroup(index());
      newUntitled();
    });
    tabs.addEventListener("contextmenu", (e) => {
      const tab = e.target.closest(".tab[data-path]");
      if (!tab) return;
      e.preventDefault();
      tabMenu(tab, index(), e.clientX, e.clientY);
    });
    tabs.addEventListener("scroll", () => window.ui.refreshTabArrows?.());
    tabs.addEventListener("dragover", (e) => { if (dragPath) e.preventDefault(); });
    tabs.addEventListener("drop", (e) => {
      if (!dragPath) return;
      e.preventDefault();
      moveTab(dragPath, null, true, dragFrom, index());
      dragPath = null;
    });
  }

  window.app.editorGroups = () => groups.map((g) => g.editor).filter(Boolean);

  function onEditorReady() {
    if (!groups[0].editor) groups[0].editor = window.editor;
    const main = groups[0].editor;
    try {
      Object.defineProperty(window, "editor", {
        configurable: true,
        get: () => (groups[focused] || groups[0]).editor || main,
        set: (v) => { groups[0].editor = v; },
      });
    } catch (_) {}
    wireEditorFocus(groups[0]);
    applyRatio();
    const first = window.editor?.getModel() || null;
    if (first && window.monaco) {
      welcomeModel = monaco.editor.createModel(first.getValue(), first.getLanguageId());
      window.editor.setModel(welcomeModel);
    } else {
      welcomeModel = first;
    }

    renderTabs();
    restoreUntitled();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }

  if (window.editor) onEditorReady();
  else document.addEventListener("cooper:editor-ready", onEditorReady, { once: true });
})();
