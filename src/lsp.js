(function () {
  "use strict";

  window.app = window.app || {};
  window.ui = window.ui || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui.toast?.(m, t, ms);

  function nodeModules(cmd) {
    return launches[cmd]?.extra?.modules || null;
  }

  function pythonSettings() {
    const mode = (window.app.config || {}).pythonTypeCheck || "standard";
    return { basedpyright: { analysis: { typeCheckingMode: mode } }, python: { analysis: { typeCheckingMode: mode } } };
  }

  async function javaInit() {
    let st = null;
    try { st = await invoke("tools_status"); } catch (_) {}
    const jar = st?.launch?.["java-debug"]?.extra?.jar;
    return { bundles: jar ? [jar] : [] };
  }

  async function vueInit(client) {
    const own = fsx().joinPath(client.root, "node_modules/typescript/lib");
    const mods = nodeModules("vue-language-server") || nodeModules("vtsls");
    const tsdk = (await fsx().exists(own).catch(() => false)) ? own : mods ? fsx().joinPath(mods, "typescript/lib") : "";
    return { typescript: { tsdk } };
  }

  function tsLanguageId(model) {
    const path = model.uri.path;
    if (/\.tsx$/i.test(path)) return "typescriptreact";
    if (/\.jsx$/i.test(path)) return "javascriptreact";
    return model.getLanguageId() === "javascript" ? "javascript" : "typescript";
  }

  function vtslsSettings() {
    const mods = nodeModules("vue-language-server") || nodeModules("vtsls");
    const plugins = mods ? [{ name: "@vue/typescript-plugin", location: fsx().joinPath(mods, "@vue/language-server"), languages: ["vue"], configNamespace: "typescript", enableForWorkspaceTypeScriptVersions: true }] : [];
    return { vtsls: { tsserver: { globalPlugins: plugins }, autoUseWorkspaceTsdk: true } };
  }

  function vueBridge(vue, method, params) {
    if (method !== "tsserver/request" || !Array.isArray(params)) return;
    const ts = [...clients.values()].find((c) => c.role === "ts" && c.root === vue.root && c.state !== "stopped");
    for (const [id, command, args] of params) {
      if (!ts) { vue.notify("tsserver/response", [[id, null]]); continue; }
      ts.ready
        .then(() => ts.request("workspace/executeCommand", { command: "typescript.tsserverRequest", arguments: [command, args, { isAsync: true, lowPriority: true }] }, 60000))
        .then((r) => vue.notify("tsserver/response", [[id, r?.body ?? null]]))
        .catch(() => vue.notify("tsserver/response", [[id, null]]));
    }
  }

  const SERVERS = {
    rust: { addon: "rust-analyzer", lsp: "rust", roots: ["Cargo.toml"], install: "rustup component add rust-analyzer",
      try: [{ cmd: "rust-analyzer", check: true }] },
    python: { addon: "basedpyright", lsp: "python", roots: ["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "Pipfile"],
      install: "npm install -g pyright",
      try: [
        { cmd: "basedpyright-langserver", args: ["--stdio"], settings: pythonSettings },
        { cmd: "pyright-langserver", args: ["--stdio"], settings: pythonSettings },
        { cmd: "pylsp" },
        { cmd: "jedi-language-server" },
        { cmd: "ruff", args: ["server"], partial: "errors and formatting only" },
      ] },
    c: { addon: "clangd", lsp: "c", roots: ["compile_commands.json", ".clangd", "CMakeLists.txt", "Makefile", "meson.build"],
      install: "sudo pacman -S clang", try: [{ cmd: "clangd" }] },
    cpp: { addon: "clangd", lsp: "cpp", roots: ["compile_commands.json", ".clangd", "CMakeLists.txt", "Makefile", "meson.build"],
      install: "sudo pacman -S clang", try: [{ cmd: "clangd" }] },
    go: { addon: "gopls", lsp: "go", roots: ["go.mod", "go.work"], install: "go install golang.org/x/tools/gopls@latest", try: [{ cmd: "gopls" }] },
    shell: { addon: "bash-language-server", lsp: "shellscript", roots: [], install: "npm install -g bash-language-server",
      try: [{ cmd: "bash-language-server", args: ["start"] }] },
    yaml: { addon: "yaml-language-server", lsp: "yaml", roots: [], install: "npm install -g yaml-language-server",
      try: [{ cmd: "yaml-language-server", args: ["--stdio"] }] },
    php: { addon: "intelephense", lsp: "php", roots: ["composer.json"], install: "npm install -g intelephense",
      try: [{ cmd: "intelephense", args: ["--stdio"] }] },
    ruby: { addon: "ruby-lsp", lsp: "ruby", roots: ["Gemfile"], install: "",
      try: [{ cmd: "ruby-lsp" }, { cmd: "solargraph", args: ["stdio"] }] },
    lua: { addon: "lua-language-server", lsp: "lua", roots: [".luarc.json"], install: "sudo pacman -S lua-language-server",
      try: [{ cmd: "lua-language-server" }] },
    java: { addon: "jdtls", lsp: "java", roots: ["pom.xml", "build.gradle", "build.gradle.kts", ".project"], install: "",
      try: [{ cmd: "jdtls", init: javaInit }] },
    kotlin: { addon: "kotlin-lsp", lsp: "kotlin", roots: ["settings.gradle.kts", "settings.gradle", "build.gradle.kts", "build.gradle", "pom.xml"], install: "",
      try: [{ cmd: "kotlin-lsp", args: ["--stdio"] }, { cmd: "kotlin-language-server" }] },
    vue: { addon: "vue-language-server", lsp: "vue", roots: ["package.json"], install: "",
      try: [{ cmd: "vue-language-server", args: ["--stdio"], init: vueInit, bridge: vueBridge }],
      with: [{ cmd: "vtsls", args: ["--stdio"], role: "ts", languageId: "vue", settings: vtslsSettings }] },
    dart: { addon: "dart", lsp: "dart", roots: ["pubspec.yaml"], install: "",
      try: [{ cmd: "dart", args: ["language-server", "--protocol=lsp", "--client-id=cooper-studio"], init: { onlyAnalyzeProjectsWithOpenFiles: true, suggestFromUnimportedLibraries: true, closingLabels: false, outline: false, flutterOutline: false } }] },
    toml: { addon: "taplo", lsp: "toml", roots: [], install: "", try: [{ cmd: "taplo", args: ["lsp", "stdio"] }] },
    markdown: { addon: "marksman", lsp: "markdown", roots: [".marksman.toml", ".git"], install: "", try: [{ cmd: "marksman", args: ["server"] }] },
    dockerfile: { addon: "dockerfile-language-server", lsp: "dockerfile", roots: [], install: "", try: [{ cmd: "docker-langserver", args: ["--stdio"] }] },
    zig: { addon: "zls", lsp: "zig", roots: ["build.zig"], install: "", try: [{ cmd: "zls" }] },
    svelte: { addon: "svelte-language-server", lsp: "svelte", roots: ["package.json"], install: "", try: [{ cmd: "svelteserver", args: ["--stdio"] }] },
    csharp: { addon: "csharp-ls", lsp: "csharp", roots: [".sln", ".csproj"], install: "",
      try: [{ cmd: "csharp-ls" }, { cmd: "OmniSharp", args: ["-lsp"] }] },
    typescript: { addon: "vtsls", lsp: "typescript", roots: ["tsconfig.json", "jsconfig.json", "package.json"], install: "npm install -g @vtsls/language-server", languageIdOf: tsLanguageId, optional: true,
      try: [{ cmd: "vtsls", args: ["--stdio"], settings: { vtsls: { autoUseWorkspaceTsdk: true }, typescript: { updateImportsOnFileMove: { enabled: "always" } }, javascript: { updateImportsOnFileMove: { enabled: "always" } } } }] },
  };
  SERVERS.javascript = SERVERS.typescript;

  const SCHEMA = (name) => "https://json.schemastore.org/" + name + ".json";
  const JSON_SCHEMAS = [
    { fileMatch: ["package.json"], url: SCHEMA("package") },
    { fileMatch: ["tsconfig.json", "tsconfig.*.json"], url: SCHEMA("tsconfig") },
    { fileMatch: ["jsconfig.json", "jsconfig.*.json"], url: SCHEMA("jsconfig") },
    { fileMatch: [".eslintrc", ".eslintrc.json"], url: SCHEMA("eslintrc") },
    { fileMatch: [".prettierrc", ".prettierrc.json"], url: SCHEMA("prettierrc") },
    { fileMatch: [".babelrc", ".babelrc.json", "babel.config.json"], url: SCHEMA("babelrc") },
    { fileMatch: ["composer.json"], url: SCHEMA("composer") },
    { fileMatch: ["turbo.json"], url: "https://turbo.build/schema.json" },
    { fileMatch: ["vercel.json"], url: SCHEMA("now") },
    { fileMatch: ["renovate.json", ".renovaterc", ".renovaterc.json"], url: SCHEMA("renovate") },
    { fileMatch: ["deno.json", "deno.jsonc"], url: "https://raw.githubusercontent.com/denoland/deno/main/cli/schemas/config-file.v1.json" },
    { fileMatch: ["biome.json", "biome.jsonc"], url: "https://biomejs.dev/schemas/latest/schema.json" },
    { fileMatch: [".vscode/settings.json", ".vscode/launch.json", ".vscode/tasks.json"], url: SCHEMA("vscode") },
    { fileMatch: ["lerna.json"], url: SCHEMA("lerna") },
    { fileMatch: ["nest-cli.json"], url: SCHEMA("nest-cli") },
    { fileMatch: ["angular.json"], url: "https://raw.githubusercontent.com/angular/angular-cli/main/packages/angular/cli/lib/config/workspace-schema.json" },
    { fileMatch: ["tauri.conf.json"], url: "https://schema.tauri.app/config/2" },
    { fileMatch: ["manifest.json", "*.webmanifest"], url: SCHEMA("web-manifest-combined") },
  ];

  async function astroInit(client) {
    const own = fsx().joinPath(client.root, "node_modules/typescript/lib");
    const mods = nodeModules("astro-ls");
    const tsdk = (await fsx().exists(own).catch(() => false)) ? own : mods ? fsx().joinPath(mods, "typescript/lib") : "";
    return { typescript: { tsdk } };
  }

  async function mdxInit(client) {
    const own = fsx().joinPath(client.root, "node_modules/typescript/lib");
    const mods = nodeModules("mdx-language-server");
    const tsdk = (await fsx().exists(own).catch(() => false)) ? own : mods ? fsx().joinPath(mods, "typescript/lib") : "";
    return { typescript: { enabled: !!tsdk, tsdk } };
  }

  const WEB = "vscode-langservers-extracted";
  Object.assign(SERVERS, {
    html: { addon: WEB, lsp: "html", roots: ["package.json"], install: "npm install -g vscode-langservers-extracted", optional: true,
      try: [{ cmd: "vscode-html-language-server", args: ["--stdio"], init: { provideFormatter: true, embeddedLanguages: { css: true, javascript: true } } }] },
    css: { addon: WEB, lsp: "css", roots: ["package.json"], install: "npm install -g vscode-langservers-extracted", optional: true, languageIdOf: (m) => m.getLanguageId(),
      try: [{ cmd: "vscode-css-language-server", args: ["--stdio"], init: { provideFormatter: true }, settings: { css: { validate: true }, scss: { validate: true }, less: { validate: true } } }] },
    json: { addon: WEB, lsp: "json", roots: [], install: "npm install -g vscode-langservers-extracted", optional: true,
      languageIdOf: (m) => (/(\.jsonc|[\\/](tsconfig|jsconfig)[^\\/]*\.json|\.code-workspace|[\\/]\.vscode[\\/][^\\/]+\.json)$/i.test(m.uri.path) ? "jsonc" : "json"),
      try: [{ cmd: "vscode-json-language-server", args: ["--stdio"], init: { provideFormatter: true, handledSchemaProtocols: ["file", "http", "https"] },
        settings: { json: { validate: { enable: true }, format: { enable: true }, schemas: JSON_SCHEMAS }, http: { proxyStrictSSL: true } } }] },
    astro: { addon: "astro-ls", lsp: "astro", roots: ["astro.config.mjs", "astro.config.ts", "astro.config.js", "package.json"], install: "", try: [{ cmd: "astro-ls", args: ["--stdio"], init: astroInit }] },
    prisma: { addon: "prisma-language-server", lsp: "prisma", roots: ["package.json"], install: "", try: [{ cmd: "prisma-language-server", args: ["--stdio"] }] },
    elm: { addon: "elm-language-server", lsp: "elm", roots: ["elm.json"], install: "", try: [{ cmd: "elm-language-server", args: ["--stdio"] }] },
    vim: { addon: "vim-language-server", lsp: "vim", roots: [], install: "", try: [{ cmd: "vim-language-server", args: ["--stdio"] }] },
    sol: { addon: "solidity-language-server", lsp: "solidity", roots: ["foundry.toml", "hardhat.config.ts", "hardhat.config.js", "package.json"], install: "", try: [{ cmd: "nomicfoundation-solidity-language-server", args: ["--stdio"] }] },
    systemverilog: { addon: "verible", lsp: "systemverilog", roots: [".rules.verible_lint", "verible.filelist"], install: "", try: [{ cmd: "verible-verilog-ls" }, { cmd: "svls" }] },
    vhdl: { addon: "vhdl_ls", lsp: "vhdl", roots: ["vhdl_ls.toml"], install: "", try: [{ cmd: "vhdl_ls" }] },
    glsl: { addon: "glsl_analyzer", lsp: "glsl", roots: [], install: "", try: [{ cmd: "glsl_analyzer" }] },
    wgsl: { addon: "wgsl-analyzer", lsp: "wgsl", roots: [], install: "", try: [{ cmd: "wgsl-analyzer" }] },
    cmake: { addon: "neocmakelsp", lsp: "cmake", roots: ["CMakeLists.txt"], install: "", try: [{ cmd: "neocmakelsp", args: ["stdio"] }, { cmd: "cmake-language-server" }] },
    crystal: { addon: "crystalline", lsp: "crystal", roots: ["shard.yml"], install: "", try: [{ cmd: "crystalline" }] },
    odin: { addon: "ols", lsp: "odin", roots: ["ols.json"], install: "", try: [{ cmd: "ols" }] },
    nim: { addon: "nimlangserver", lsp: "nim", roots: ["nim.cfg", "config.nims"], install: "", try: [{ cmd: "nimlangserver" }, { cmd: "nimlsp" }] },
    asm: { addon: "asm-lsp", lsp: "asm", roots: [".asm-lsp.toml"], install: "", try: [{ cmd: "asm-lsp" }] },
    just: { addon: "just-lsp", lsp: "just", roots: [], install: "", try: [{ cmd: "just-lsp" }] },
    starlark: { addon: "starpls", lsp: "starlark", roots: ["MODULE.bazel", "WORKSPACE", "WORKSPACE.bazel"], install: "", try: [{ cmd: "starpls", args: ["server"] }] },
    perl: { addon: "perlnavigator", lsp: "perl", roots: [], install: "", try: [{ cmd: "perlnavigator", args: ["--stdio"] }] },
    xml: { addon: "lemminx", lsp: "xml", roots: [], install: "", try: [{ cmd: "lemminx" }] },
    powershell: { addon: "pses", lsp: "powershell", roots: [], install: "", try: [{ cmd: "powershell-editor-services" }] },
    jsonnet: { addon: "jsonnet-language-server", lsp: "jsonnet", roots: ["jsonnetfile.json"], install: "", try: [{ cmd: "jsonnet-language-server" }] },
    fish: { addon: "fish-lsp", lsp: "fish", roots: [], install: "", try: [{ cmd: "fish-lsp", args: ["start"] }] },
    nushell: { addon: "nu", lsp: "nushell", roots: [], install: "", try: [{ cmd: "nu", args: ["--lsp"] }] },
    dot: { addon: "dot-language-server", lsp: "dot", roots: [], install: "", try: [{ cmd: "dot-language-server", args: ["--stdio"] }] },
    gherkin: { addon: "cucumber-language-server", lsp: "cucumber", roots: ["cucumber.js", "cucumber.yml", "package.json"], install: "", try: [{ cmd: "cucumber-language-server", args: ["--stdio"] }] },
    awk: { addon: "awk-language-server", lsp: "awk", roots: [], install: "", try: [{ cmd: "awk-language-server" }] },
    vala: { addon: "", lsp: "vala", roots: ["meson.build"], install: "", try: [{ cmd: "vala-language-server" }] },
    cue: { addon: "cue", lsp: "cue", roots: ["cue.mod"], install: "", try: [{ cmd: "cue", args: ["lsp"] }] },
    roc: { addon: "", lsp: "roc", roots: [], install: "", try: [{ cmd: "roc_language_server" }] },
    dhall: { addon: "", lsp: "dhall", roots: [], install: "", try: [{ cmd: "dhall-lsp-server" }] },
    haxe: { addon: "", lsp: "haxe", roots: ["build.hxml"], install: "", try: [{ cmd: "haxe-language-server" }] },
    mojo: { addon: "", lsp: "mojo", roots: ["pixi.toml", "mojoproject.toml"], install: "pip install mojo", try: [{ cmd: "mojo-lsp-server" }] },
    ocaml: { addon: "", lsp: "ocaml", roots: ["dune-project", "dune"], install: "opam install ocaml-lsp-server", try: [{ cmd: "ocamllsp" }] },
    erlang: { addon: "elp", lsp: "erlang", roots: ["rebar.config", "erlang.mk"], install: "", try: [{ cmd: "elp", args: ["server"] }, { cmd: "erlang_ls" }] },
    r: { addon: "", lsp: "r", roots: ["DESCRIPTION", ".Rproj.user"], install: "R -e \"install.packages('languageserver', repos='https://cloud.r-project.org')\"", try: [{ cmd: "R", args: ["--no-echo", "-e", "languageserver::run()"] }] },
    julia: { addon: "", lsp: "julia", roots: ["Project.toml"], install: "julia -e \"using Pkg; Pkg.add(\\\"LanguageServer\\\")\"", try: [{ cmd: "julia", args: ["--startup-file=no", "--history-file=no", "-e", "using LanguageServer; runserver()"] }] },
    d: { addon: "serve-d", lsp: "d", roots: ["dub.json", "dub.sdl"], install: "dub fetch serve-d && dub run serve-d", try: [{ cmd: "serve-d" }] },
    ada: { addon: "ada_language_server", lsp: "ada", roots: ["alire.toml"], install: "", try: [{ cmd: "ada_language_server" }] },
    fortran: { addon: "", lsp: "fortran", roots: [".fortls", "fpm.toml"], install: "pip install fortls", try: [{ cmd: "fortls" }] },
    scheme: { addon: "", lsp: "racket", roots: ["info.rkt"], install: "raco pkg install --auto racket-langserver", match: (m) => /\.rkt$/i.test(m.uri.path), try: [{ cmd: "racket", args: ["-l", "racket-langserver"] }] },
  });
  SERVERS.yaml.match = (m) => !helmTemplate(m);
  SERVERS.scss = SERVERS.css;
  SERVERS.less = SERVERS.css;
  SERVERS.verilog = SERVERS.systemverilog;
  SERVERS["objective-c"] = { ...SERVERS.c, lsp: "objective-c", languageIdOf: (m) => (/\.mm$/i.test(m.uri.path) ? "objective-cpp" : "objective-c") };

  const DENO = { addon: "deno", lsp: "typescript", roots: ["deno.json", "deno.jsonc"], install: "", languageIdOf: tsLanguageId,
    try: [{ cmd: "deno", args: ["lsp"], init: { enable: true, lint: true }, settings: { deno: { enable: true, lint: true } } }] };

  const FLUTTER_DART = { ...SERVERS.dart, addon: "flutter",
    try: [{ ...SERVERS.dart.try[0], cmd: "flutter", via: (p) => p.replace(/flutter(\.bat)?$/i, (m, bat) => "dart" + (bat || "")) }] };

  const TAILWIND_LANGS = ["html", "css", "scss", "less", "javascript", "typescript", "vue", "svelte"];
  const EXTRAS = [{
    addon: "tailwindcss-language-server", lsp: "html", languages: TAILWIND_LANGS, detect: tailwindRoot,
    languageIdOf: (m) => (m.getLanguageId() === "javascript" || m.getLanguageId() === "typescript" ? tsLanguageId(m) : m.getLanguageId()),
    try: [{ cmd: "tailwindcss-language-server", args: ["--stdio"], role: "tailwind",
      settings: { tailwindCSS: { emmetCompletions: false, validate: true, lint: { cssConflict: "warning", invalidApply: "error", invalidScreen: "error", invalidVariant: "error", invalidConfigPath: "error", invalidTailwindDirective: "error", recommendedVariantOrder: "warning" }, classAttributes: ["class", "className", "ngClass", "class:list"] } } }],
  }, {
    addon: "helm_ls", lsp: "helm", languages: ["yaml"], detect: async (path, m) => (m && !helmTemplate(m) ? null : helmChart(path)), languageIdOf: () => "helm",
    try: [{ cmd: "helm_ls", args: ["serve"], role: "helm" }],
  }, {
    addon: "ansible-language-server", lsp: "ansible", languages: ["yaml"], detect: (path) => ansibleRoot(path), languageIdOf: () => "ansible",
    try: [{ cmd: "ansible-language-server", args: ["--stdio"], role: "ansible", settings: { ansible: { ansible: { path: "ansible" }, validation: { enabled: true, lint: { enabled: true, path: "ansible-lint" } }, python: { interpreterPath: "" } } } }],
  }, {
    addon: "angular-language-server", lsp: "html", languages: ["html", "typescript"], detect: (path) => angularRoot(path),
    languageIdOf: (m) => (m.getLanguageId() === "typescript" ? "typescript" : "html"),
    try: [{ cmd: "ngserver", role: "angular", args: (client) => angularArgs(client) }],
  }];

  function helmTemplate(m) {
    return /[\\/]templates[\\/][^\\/]+\.(ya?ml|tpl)$/i.test(m.uri.path) && m.getValue().includes("{{");
  }

  function helmChart(path) {
    return findUp(path, (dir) => has(dir, "Chart.yaml"));
  }

  function ansibleRoot(path) {
    return findUp(path, async (dir) => (await has(dir, "ansible.cfg")) || has(dir, "galaxy.yml"));
  }

  function angularRoot(path) {
    return findUp(path, (dir) => has(dir, "angular.json"));
  }

  function angularArgs(client) {
    const probes = [fsx().joinPath(client.root, "node_modules"), nodeModules("ngserver")].filter(Boolean).join(",");
    return ["--stdio", "--tsProbeLocations", probes, "--ngProbeLocations", probes];
  }

  async function findUp(path, test) {
    const top = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    let dir = fsx().dirName(path);
    while (dir && dir.length >= top.length) {
      if (await test(dir)) return dir;
      const up = fsx().dirName(dir);
      if (!up || up === dir) break;
      dir = up;
    }
    return null;
  }

  const has = (dir, name) => fsx().exists(fsx().joinPath(dir, name)).catch(() => false);

  function denoRoot(path) {
    return findUp(path, async (dir) => (await has(dir, "deno.json")) || has(dir, "deno.jsonc"));
  }

  function tailwindRoot(path) {
    return findUp(path, async (dir) => {
      for (const ext of ["js", "cjs", "mjs", "ts"]) if (await has(dir, "tailwind.config." + ext)) return true;
      try { return /"(@tailwindcss\/[\w-]+|tailwindcss)"\s*:/.test(await fsx().readText(fsx().joinPath(dir, "package.json"))); } catch (_) { return false; }
    });
  }

  function flutterRoot(path) {
    return findUp(path, async (dir) => {
      try { return /^\s*flutter\s*:\s*$[\s\S]*?^\s*sdk\s*:\s*flutter/m.test(await fsx().readText(fsx().joinPath(dir, "pubspec.yaml"))); } catch (_) { return false; }
    });
  }

  async function specFor(model, path) {
    const spec = SERVERS[model.getLanguageId()];
    if (spec === SERVERS.typescript && await denoRoot(path)) return DENO;
    if (spec === SERVERS.dart && (await installed()).flutter && await flutterRoot(path)) return FLUTTER_DART;
    return spec;
  }

  const binaryOf = (server, have) => (server.via ? server.via(have[server.cmd]) : have[server.cmd]);

  const serves = (c, model) => (c.spec === SERVERS[model.getLanguageId()] || (c.spec === DENO && SERVERS[model.getLanguageId()] === SERVERS.typescript) || (c.spec === FLUTTER_DART && model.getLanguageId() === "dart")) && !(c.spec.match && !c.spec.match(model));

  async function attachExtras(model, path) {
    const lang = model.getLanguageId();
    for (const x of EXTRAS) {
      if (!x.languages.includes(lang)) continue;
      const root = await x.detect(path, model);
      if (!root || model.isDisposed()) continue;
      const have = await installed();
      const server = x.try.find((t) => have[t.cmd]);
      if (!server) continue;
      const key = server.cmd + "|" + root + "|" + server.role;
      let c = clients.get(key);
      if (!c) {
        c = new Client(x, server, binaryOf(server, have), root);
        clients.set(key, c);
        c.start();
      }
      register(lang, server.role);
      try { await c.ready; } catch (_) { continue; }
      if (!model.isDisposed()) c.open(model);
    }
  }
  Object.assign(SERVERS, {
    swift: { addon: "", lsp: "swift", roots: ["Package.swift"], install: "", try: [{ cmd: "sourcekit-lsp" }] },
    elixir: { addon: "elixir-ls", lsp: "elixir", roots: ["mix.exs"], install: "", try: [{ cmd: "elixir-ls" }, { cmd: "expert", args: ["--stdio"] }, { cmd: "lexical" }] },
    scala: { addon: "", lsp: "scala", roots: ["build.sbt", "build.sc", "build.mill", "project.scala"], install: "cs install metals", try: [{ cmd: "metals" }] },
    haskell: { addon: "", lsp: "haskell", roots: ["hie.yaml", "stack.yaml", "cabal.project", "package.yaml"], install: "ghcup install hls",
      try: [{ cmd: "haskell-language-server-wrapper", args: ["--lsp"] }, { cmd: "haskell-language-server", args: ["--lsp"] }] },
    fsharp: { addon: "fsautocomplete", lsp: "fsharp", roots: ["global.json"], install: "", try: [{ cmd: "fsautocomplete" }] },
    gleam: { addon: "gleam", lsp: "gleam", roots: ["gleam.toml"], install: "", try: [{ cmd: "gleam", args: ["lsp"] }] },
    hcl: { addon: "terraform-ls", lsp: "terraform", roots: [".terraform", ".terraform.lock.hcl"], install: "", match: (m) => /\.tf(vars)?$/i.test(m.uri.path),
      languageIdOf: (m) => (/\.tfvars$/i.test(m.uri.path) ? "terraform-vars" : "terraform"), try: [{ cmd: "terraform-ls", args: ["serve"] }] },
    nix: { addon: "", lsp: "nix", roots: ["flake.nix"], install: "nix profile install nixpkgs#nil", try: [{ cmd: "nil" }, { cmd: "nixd" }] },
    sql: { addon: "sqls", lsp: "sql", roots: [], install: "", try: [{ cmd: "sqls" }] },
    proto: { addon: "protols", lsp: "proto", roots: ["buf.yaml", "buf.work.yaml"], install: "", try: [{ cmd: "protols" }, { cmd: "buf", args: ["lsp", "serve"] }] },
    graphql: { addon: "graphql-lsp", lsp: "graphql", roots: [".graphqlrc", ".graphqlrc.yml", ".graphqlrc.yaml", ".graphqlrc.json", "graphql.config.js", "graphql.config.ts", "package.json"], install: "",
      try: [{ cmd: "graphql-lsp", args: ["server", "-m", "stream"] }] },
    typst: { addon: "tinymist", lsp: "typst", roots: ["typst.toml"], install: "", try: [{ cmd: "tinymist", args: ["lsp"] }] },
    latex: { addon: "texlab", lsp: "latex", roots: [".latexmkrc", "latexmkrc"], install: "", languageIdOf: (m) => (/\.bib$/i.test(m.uri.path) ? "bibtex" : "latex"), try: [{ cmd: "texlab" }] },
    bicep: { addon: "bicep-langserver", lsp: "bicep", roots: ["bicepconfig.json"], install: "", languageIdOf: (m) => (/\.bicepparam$/i.test(m.uri.path) ? "bicep-params" : "bicep"), try: [{ cmd: "bicep-langserver" }] },
    v: { addon: "v-analyzer", lsp: "v", roots: ["v.mod"], install: "", try: [{ cmd: "v-analyzer" }] },
    lean4: { addon: "", lsp: "lean4", roots: ["lakefile.lean", "lakefile.toml", "lean-toolchain"], install: "curl https://elan.lean-lang.org/elan-init.sh -sSf | sh", try: [{ cmd: "lake", args: ["serve", "--"] }, { cmd: "lean", args: ["--server"] }] },
    purescript: { addon: "purescript-language-server", lsp: "purescript", roots: ["spago.yaml", "spago.dhall", "bower.json"], install: "", try: [{ cmd: "purescript-language-server", args: ["--stdio"], settings: { purescript: { addSpagoSources: true, buildCommand: "spago build --json-errors" } } }] },
    rescript: { addon: "rescript-language-server", lsp: "rescript", roots: ["rescript.json", "bsconfig.json"], install: "", try: [{ cmd: "rescript-language-server", args: ["--stdio"], init: { extensionConfiguration: { askToStartBuild: false, inlayHints: { enable: true }, codeLens: true, signatureHelp: { enabled: true } } } }] },
    luau: { addon: "luau-lsp", lsp: "luau", roots: [".luaurc", "default.project.json", "aftman.toml", "rokit.toml"], install: "", try: [{ cmd: "luau-lsp", args: ["lsp"] }] },
    meson: { addon: "mesonlsp", lsp: "meson", roots: [], install: "", try: [{ cmd: "mesonlsp", args: ["--lsp"] }, { cmd: "Swift-MesonLSP", args: ["--lsp"] }] },
    qml: { addon: "", lsp: "qml", roots: ["CMakeLists.txt", ".qmlls.ini"], install: "", try: [{ cmd: "qmlls" }, { cmd: "qmlls6" }, { cmd: "qmlls-qt6" }] },
    gdscript: { addon: "", lsp: "gdscript", roots: ["project.godot"], install: "", try: [{ cmd: "godot-editor", connect: 6005, hint: "Open this project in the Godot editor to get GDScript completion and errors here · Godot serves them on port 6005" }] },
    mdx: { addon: "mdx-language-server", lsp: "mdx", roots: ["package.json"], install: "", try: [{ cmd: "mdx-language-server", args: ["--stdio"], init: mdxInit }] },
    wat: { addon: "wat_server", lsp: "wat", roots: [], install: "", try: [{ cmd: "wat_server" }] },
    clojure: { addon: "clojure-lsp", lsp: "clojure", roots: ["deps.edn", "project.clj", "shadow-cljs.edn", "bb.edn"], install: "", try: [{ cmd: "clojure-lsp" }] },
  });

  const OWNER = "lsp";
  const clients = new Map();
  const held = new Map();
  const byUri = new Map();
  const diagnostics = new Map();
  const peekModels = new Set();
  const registered = new Set();
  let found = null;
  let knownFound = null;
  let foundAt = 0;
  let launches = {};
  const missingShown = new Set();

  const pathOf = (uri) => monaco.Uri.parse(uri).fsPath;
  const uriOf = (path) => monaco.Uri.file(path).toString();
  const toPos = (p) => ({ lineNumber: p.line + 1, column: p.character + 1 });
  const toRange = (r) => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
  const fromPos = (p) => ({ line: p.lineNumber - 1, character: p.column - 1 });
  const fromRange = (r) => ({
    start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
    end: { line: r.endLineNumber - 1, character: r.endColumn - 1 },
  });

  async function installed() {
    if (found && Date.now() - foundAt < 60000) return found;
    const names = [];
    const check = [];
    for (const spec of [...Object.values(SERVERS), DENO, FLUTTER_DART, ...EXTRAS]) {
      for (const t of [...spec.try, ...(spec.with || [])]) {
        if (t.connect) continue;
        if (!names.includes(t.cmd)) names.push(t.cmd);
        if (t.check && !check.includes(t.cmd)) check.push(t.cmd);
      }
    }
    const [which, addons] = await Promise.all([
      invoke("lsp_which", { names, check }).catch(() => ({})),
      invoke("tools_status").catch(() => null),
    ]);
    found = which || {};
    launches = {};
    for (const [cmd, l] of Object.entries(addons?.launch || {})) {
      if (found[cmd]) continue;
      found[cmd] = l.command;
      launches[cmd] = l;
    }
    for (const spec of Object.values(SERVERS)) for (const t of spec.try) if (t.connect) found[t.cmd] = "port " + t.connect;
    foundAt = Date.now();
    knownFound = found;
    syncMonacoTs();
    return found;
  }

  async function rootFor(path, markers) {
    const top = String(ex()?.root?.() || "").replace(/[\\/]+$/, "");
    let dir = fsx().dirName(path);
    if (markers.length) {
      while (dir && dir.length >= top.length) {
        for (const m of markers) {
          try { if (await fsx().exists(fsx().joinPath(dir, m))) return dir; } catch (_) {}
        }
        const up = fsx().dirName(dir);
        if (!up || up === dir) break;
        dir = up;
      }
    }
    return top || fsx().dirName(path);
  }

  const IDLE_STOP_MS = 5 * 60 * 1000;

  class Client {
    constructor(spec, server, path, root) {
      this.spec = spec;
      this.server = server;
      this.name = server.cmd;
      this.root = root;
      this.key = server.cmd + "|" + root + (server.role ? "|" + server.role : "");
      this.id = 0;
      this.seq = 0;
      this.pending = new Map();
      this.caps = {};
      this.ready = null;
      this.docs = new Map();
      this.progress = new Map();
      this.state = "starting";
      this.binary = path;
      this.launch = launches[server.cmd] || null;
      this.role = server.role || "main";
    }

    start() {
      this.ready = (async () => {
        const channel = new (TA().core.Channel)();
        channel.onmessage = (raw) => this.receive(raw);
        this.id = await invoke("lsp_start", this.server.connect ? { command: "", args: [], cwd: this.root, onMessage: channel, connect: this.server.connect } : {
          command: this.binary, args: [...(this.launch?.args || []), ...(typeof this.server.args === "function" ? this.server.args(this) : this.server.args || [])], cwd: this.root, onMessage: channel, env: this.launch?.env || null,
        });
        const res = await this.request("initialize", {
          processId: null,
          clientInfo: { name: "Cooper Studio" },
          rootUri: uriOf(this.root),
          rootPath: this.root,
          workspaceFolders: [{ uri: uriOf(this.root), name: fsx().baseName(this.root) }],
          capabilities: CLIENT_CAPS,
          initializationOptions: (typeof this.server.init === "function" ? await this.server.init(this) : this.server.init) || undefined,
        }, 60000);
        this.caps = res?.capabilities || {};
        this.notify("initialized", {});
        if (this.server.settings) {
          const settings = typeof this.server.settings === "function" ? this.server.settings(this) : this.server.settings;
          this.notify("workspace/didChangeConfiguration", { settings });
        }
        this.state = "ready";
        paintStatus();
        return this;
      })();
      this.ready.catch((err) => {
        this.state = "failed";
        console.warn("[Cooper] language server:", this.name, err);
        if (this.server.connect) {
          if (clients.get(this.key) === this) clients.delete(this.key);
          if (!missingShown.has(this.key)) toast(this.server.hint || this.name + " is not listening on port " + this.server.connect, "info", 8000);
          missingShown.add(this.key);
        } else {
          toast(this.name + " could not start: " + String(err?.message || err).slice(0, 120), "err", 6000);
        }
        paintStatus();
      });
      return this.ready;
    }

    send(msg) {
      if (!this.id) return;
      invoke("lsp_send", { id: this.id, message: JSON.stringify({ jsonrpc: "2.0", ...msg }) }).catch(() => {});
    }

    notify(method, params) { this.send({ method, params }); }

    request(method, params, ms = 15000) {
      const id = ++this.seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); this.cancel(id); reject(new Error(method + " timed out")); }, ms);
        this.pending.set(id, { resolve, reject, timer });
        this.send({ id, method, params });
      });
    }

    cancel(id) { this.notify("$/cancelRequest", { id }); }

    ask(method, params, token) {
      if (this.state !== "ready") return Promise.resolve(null);
      const id = this.seq + 1;
      const p = this.request(method, params).catch(() => null);
      token?.onCancellationRequested?.(() => this.cancel(id));
      return p;
    }

    receive(raw) {
      let msg;
      try { msg = JSON.parse(raw); } catch (_) { return; }
      if (msg.cooperExit !== undefined) { this.exited(msg.cooperExit); return; }
      if (msg.id !== undefined && msg.method === undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message || "error"));
        else p.resolve(msg.result);
        return;
      }
      if (msg.id !== undefined) { this.serverRequest(msg); return; }
      this.serverNotify(msg.method, msg.params || {});
    }

    reply(id, result) { this.send({ id, result }); }

    async serverRequest(msg) {
      const { id, method, params } = msg;
      switch (method) {
        case "workspace/configuration": {
          const all = typeof this.server.settings === "function" ? this.server.settings(this) : this.server.settings || {};
          this.reply(id, (params?.items || []).map((it) => {
            if (!it.section) return all;
            const v = it.section.split(".").reduce((o, k) => (o == null ? o : o[k]), all);
            return v === undefined ? null : v;
          }));
          break;
        }
        case "workspace/workspaceFolders":
          this.reply(id, [{ uri: uriOf(this.root), name: fsx().baseName(this.root) }]);
          break;
        case "workspace/applyEdit":
          try { await applyWorkspaceEdit(params.edit); this.reply(id, { applied: true }); }
          catch (err) { this.reply(id, { applied: false, failureReason: String(err?.message || err) }); }
          break;
        case "window/showDocument":
          if (params?.uri?.startsWith("file:")) openAt(pathOf(params.uri), params.selection);
          this.reply(id, { success: true });
          break;
        default:
          this.reply(id, null);
      }
    }

    serverNotify(method, params) {
      if (method === "textDocument/publishDiagnostics") {
        setDiagnostics(this, params.uri, params.diagnostics || []);
      } else if (method === "$/progress") {
        const v = params.value || {};
        if (v.kind === "end") this.progress.delete(params.token);
        else this.progress.set(params.token, {
          title: v.title || this.progress.get(params.token)?.title || "",
          message: v.message || "",
          percentage: v.percentage,
        });
        paintStatus();
      } else if (method === "window/showMessage") {
        if (params.type === 1) toast(this.name + ": " + String(params.message).slice(0, 200), "err", 7000);
        else if (params.type === 2) toast(this.name + ": " + String(params.message).slice(0, 200), "warn", 5000);
      } else if (method === "window/logMessage") {
        if (params.type === 1) console.warn("[" + this.name + "]", params.message);
      } else if (this.server.bridge) {
        this.server.bridge(this, method, params);
      }
    }

    exited(code) {
      this.state = "stopped";
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error("server exited")); }
      this.pending.clear();
      clients.delete(this.key);
      for (const [key, c] of byUri) if (c === this) byUri.delete(key);
      for (const d of this.docs.values()) d.sub?.dispose();
      clearMarkers(this);
      if (code) toast(this.name + " stopped (exit " + code + ")", "warn", 5000);
      paintStatus();
    }

    stop() {
      clearTimeout(this.idleTimer);
      if (this.state === "stopped") return;
      this.state = "stopped";
      const id = this.id;
      this.request("shutdown", null, 2000).catch(() => {}).finally(() => {
        this.notify("exit", null);
        setTimeout(() => invoke("lsp_stop", { id }).catch(() => {}), 300);
      });
      for (const d of this.docs.values()) d.sub?.dispose();
      for (const [key, c] of byUri) if (c === this) byUri.delete(key);
      clearMarkers(this);
      clients.delete(this.key);
      paintStatus();
    }

    syncKind() {
      const s = this.caps.textDocumentSync;
      return typeof s === "number" ? s : s?.change ?? 1;
    }

    open(model) {
      const uri = model.uri.toString();
      clearTimeout(this.idleTimer);
      if (this.docs.has(uri)) return;
      const doc = { model, version: model.getVersionId(), sub: null };
      this.docs.set(uri, doc);
      byUri.set(docKey(uri, this.role), this);
      this.notify("textDocument/didOpen", {
        textDocument: { uri, languageId: this.server.languageId || this.spec.languageIdOf?.(model) || SERVERS[model.getLanguageId()]?.languageIdOf?.(model) || SERVERS[model.getLanguageId()]?.lsp || this.spec.lsp, version: doc.version, text: model.getValue() },
      });
      setTimeout(() => refreshDocFeatures(model), 60);
      doc.sub = model.onDidChangeContent((e) => {
        doc.version = model.getVersionId();
        const incremental = this.syncKind() === 2 && e.changes.length === 1;
        const contentChanges = incremental
          ? [{ range: fromRange(e.changes[0].range), rangeLength: e.changes[0].rangeLength, text: e.changes[0].text }]
          : [{ text: model.getValue() }];
        this.notify("textDocument/didChange", { textDocument: { uri, version: doc.version }, contentChanges });
      });
    }

    close(uri) {
      const doc = this.docs.get(uri);
      if (!doc) return;
      doc.sub?.dispose();
      this.docs.delete(uri);
      byUri.delete(docKey(uri, this.role));
      this.notify("textDocument/didClose", { textDocument: { uri } });
      if (!this.docs.size) {
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => { if (!this.docs.size && this.state === "ready") this.stop(); }, IDLE_STOP_MS);
      }
    }

    saved(uri) {
      const doc = this.docs.get(uri);
      if (!doc) return;
      const s = this.caps.textDocumentSync;
      const withText = typeof s === "object" && typeof s.save === "object" && s.save?.includeText;
      this.notify("textDocument/didSave", { textDocument: { uri }, ...(withText ? { text: doc.model.getValue() } : {}) });
    }
  }

  const CLIENT_CAPS = {
    general: { positionEncodings: ["utf-16"] },
    workspace: {
      applyEdit: true,
      didChangeWatchedFiles: { dynamicRegistration: true },
      configuration: true,
      workspaceFolders: true,
      symbol: { symbolKind: { valueSet: Array.from({ length: 26 }, (_, i) => i + 1) } },
      workspaceEdit: { documentChanges: true, resourceOperations: ["create", "rename", "delete"] },
      fileOperations: { dynamicRegistration: false, willRename: true, didRename: true },
    },
    window: { workDoneProgress: true, showDocument: { support: true } },
    textDocument: {
      synchronization: { didSave: true, dynamicRegistration: false },
      completion: {
        completionItem: {
          snippetSupport: true, insertReplaceSupport: true, labelDetailsSupport: true,
          documentationFormat: ["markdown", "plaintext"],
          resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] },
        },
        contextSupport: true,
      },
      hover: { contentFormat: ["markdown", "plaintext"] },
      signatureHelp: { signatureInformation: { documentationFormat: ["markdown", "plaintext"], parameterInformation: { labelOffsetSupport: true } } },
      definition: { linkSupport: true },
      typeDefinition: { linkSupport: true },
      implementation: { linkSupport: true },
      declaration: { linkSupport: true },
      references: {},
      documentHighlight: {},
      rename: { prepareSupport: true },
      formatting: {},
      rangeFormatting: {},
      onTypeFormatting: {},
      codeLens: {},
      codeAction: {
        codeActionLiteralSupport: { codeActionKind: { valueSet: ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"] } },
        resolveSupport: { properties: ["edit"] },
        isPreferredSupport: true,
        dataSupport: true,
      },
      inlayHint: {},
      documentSymbol: { hierarchicalDocumentSymbolSupport: true, symbolKind: { valueSet: Array.from({ length: 26 }, (_, i) => i + 1) } },
      callHierarchy: {},
      semanticTokens: {
        requests: { full: true, range: false },
        tokenTypes: ["namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number", "regexp", "operator", "decorator"],
        tokenModifiers: ["declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification", "documentation", "defaultLibrary"],
        formats: ["relative"], overlappingTokenSupport: false, multilineTokenSupport: false,
      },
      foldingRange: { lineFoldingOnly: true },
      documentLink: {},
      selectionRange: {},
      linkedEditingRange: {},
      publishDiagnostics: { relatedInformation: true, tagSupport: { valueSet: [1, 2] } },
    },
  };

  function severity(s) {
    const M = monaco.MarkerSeverity;
    return s === 1 ? M.Error : s === 2 ? M.Warning : s === 3 ? M.Info : M.Hint;
  }

  function markerOf(d, source) {
    return {
      severity: severity(d.severity ?? 1),
      message: String(d.message || ""),
      source: d.source || source,
      code: d.code == null ? undefined : String(typeof d.code === "object" ? d.code.value : d.code),
      startLineNumber: d.range.start.line + 1,
      startColumn: d.range.start.character + 1,
      endLineNumber: d.range.end.line + 1,
      endColumn: d.range.end.character + 1,
      tags: (d.tags || []).map((t) => (t === 1 ? monaco.MarkerTag.Unnecessary : monaco.MarkerTag.Deprecated)),
    };
  }

  const docKey = (key, role) => (role && role !== "main" ? key + "\u0000" + role : key);
  const ownerOf = (role) => (role && role !== "main" ? OWNER + ":" + role : OWNER);

  function setDiagnostics(client, uri, list) {
    const path = pathOf(uri);
    const key = docKey(path, client.role);
    if (list.length) diagnostics.set(key, { client: client.name, role: client.role, path, list });
    else diagnostics.delete(key);
    const model = monaco.editor.getModel(monaco.Uri.parse(uri)) || monaco.editor.getModel(monaco.Uri.file(path));
    if (model) monaco.editor.setModelMarkers(model, ownerOf(client.role), list.map((d) => markerOf(d, client.name)));
    document.dispatchEvent(new CustomEvent("cooper:diagnostics"));
  }

  function clearMarkers(client) {
    for (const [key, d] of diagnostics) {
      if (d.client !== client.name) continue;
      diagnostics.delete(key);
      const model = monaco.editor.getModel(monaco.Uri.file(d.path));
      if (model) monaco.editor.setModelMarkers(model, ownerOf(d.role), []);
    }
    document.dispatchEvent(new CustomEvent("cooper:diagnostics"));
  }

  function languageOf(path) {
    return ex()?.languageFor?.(fsx().baseName(path)) || "plaintext";
  }

  async function modelFor(path) {
    const uri = monaco.Uri.file(path);
    let model = monaco.editor.getModel(uri);
    if (model) return model;
    const doc = await fsx().readDoc(path);
    model = monaco.editor.getModel(uri) || monaco.editor.createModel(doc.text, languageOf(path), uri);
    model.__encoding = doc.encoding;
    peekModels.add(model.uri.toString());
    return model;
  }

  function editsOf(edit) {
    const out = new Map();
    const ops = [];
    const add = (uri, list) => {
      const p = pathOf(uri);
      out.set(p, [...(out.get(p) || []), ...list]);
    };
    if (edit?.documentChanges) {
      for (const c of edit.documentChanges) {
        if (c.kind) ops.push(c);
        else add(c.textDocument.uri, c.edits || []);
      }
    } else if (edit?.changes) {
      for (const [uri, list] of Object.entries(edit.changes)) add(uri, list);
    }
    return { files: out, ops };
  }

  function notifyChanged(paths) {
    if (!paths.length) return;
    for (const c of clients.values()) {
      if (c.state !== "ready") continue;
      c.notify("workspace/didChangeWatchedFiles", { changes: paths.map((p) => ({ uri: uriOf(p), type: 2 })) });
    }
  }

  async function applyWorkspaceEdit(edit, expect) {
    const { files, ops } = editsOf(edit);
    const written = [];
    const skipped = [];
    const matches = (model, list) => expect == null || list.every((e) => model.getValueInRange(toRange(e.range)) === expect);
    for (const op of ops) {
      if (op.kind === "create") await fsx().writeText(pathOf(op.uri), "");
      else if (op.kind === "rename") { await fsx().rename(pathOf(op.oldUri), pathOf(op.newUri)); await ex()?.relocate?.(pathOf(op.oldUri), pathOf(op.newUri)); }
      else if (op.kind === "delete") await fsx().remove(pathOf(op.uri), true);
    }
    const open = new Set(ex()?.openPaths?.() || []);
    for (const [path, list] of files) {
      if (!list.length) continue;
      const operations = list.map((e) => ({ range: toRange(e.range), text: e.newText, forceMoveMarkers: true }));
      if (open.has(path)) {
        const model = monaco.editor.getModel(monaco.Uri.file(path));
        if (model && !matches(model, list)) { skipped.push(path); continue; }
        model?.pushEditOperations([], operations, () => null);
        continue;
      }
      const model = await modelFor(path);
      if (peekModels.has(model.uri.toString())) {
        const doc = await fsx().readDoc(path);
        if (model.getValue() !== doc.text) model.setValue(doc.text);
        model.__encoding = doc.encoding;
      }
      if (!matches(model, list)) { skipped.push(path); continue; }
      model.pushEditOperations([], operations, () => null);
      await fsx().writeDoc(path, model.getValue(), model.__encoding || "utf-8");
      window.app.searchCache?.drop([path]);
      written.push(path);
      for (const c of clients.values()) {
        if (c.state === "ready" && c.role === "main" && serves(c, model) && path.startsWith(c.root)) c.open(model);
      }
    }
    notifyChanged(written);
    if (ops.length) await window.app.refreshExplorer?.();
    if (skipped.length) {
      toast("Skipped " + skipped.map((p) => fsx().baseName(p)).join(", ") + " · it changed since the language server read it", "warn", 7000);
    }
    return skipped.length === 0;
  }

  function globRe(glob, ignoreCase) {
    let re = "";
    for (let i = 0; i < glob.length; i++) {
      const ch = glob[i];
      if (ch === "*" && glob[i + 1] === "*") { re += ".*"; i++; if (glob[i + 1] === "/") i++; }
      else if (ch === "*") re += "[^/]*";
      else if (ch === "?") re += "[^/]";
      else if (ch === "{") {
        const end = glob.indexOf("}", i);
        if (end < 0) { re += "\\{"; continue; }
        re += "(" + glob.slice(i + 1, end).split(",").map((a) => a.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")).join("|") + ")";
        i = end;
      } else if (ch === "[") {
        const end = glob.indexOf("]", i);
        if (end < 0) { re += "\\["; continue; }
        re += glob.slice(i, end + 1);
        i = end;
      } else re += ch.replace(/[.+^$()|\\]/g, "\\$&");
    }
    try { return new RegExp("^" + re + "$", ignoreCase ? "i" : ""); } catch (_) { return null; }
  }

  function fileOpWants(reg, path, isDir) {
    const filters = reg?.filters;
    if (!Array.isArray(filters) || !filters.length) return false;
    const norm = String(path).replace(/\\/g, "/");
    return filters.some((f) => {
      if (f?.scheme && f.scheme !== "file") return false;
      const kind = f?.pattern?.matches;
      if (kind === "file" && isDir === true) return false;
      if (kind === "folder" && isDir === false) return false;
      const re = f?.pattern?.glob ? globRe(f.pattern.glob, f.pattern.options?.ignoreCase) : null;
      return !!re && re.test(norm);
    });
  }

  async function renameFiles(pairs, run) {
    const list = (pairs || []).filter((p) => p?.from && p?.to && p.from !== p.to);
    const ready = [...clients.values()].filter((c) => c.state === "ready" && c.role === "main");
    const asks = [];
    for (const c of ready) {
      const ops = c.caps?.workspace?.fileOperations;
      const files = list.filter((p) => p.from.startsWith(c.root) && fileOpWants(ops?.willRename, p.from, p.dir)).map((p) => ({ oldUri: uriOf(p.from), newUri: uriOf(p.to) }));
      if (files.length) asks.push(c.request("workspace/willRenameFiles", { files }, 6000).catch(() => null));
    }
    const edits = (await Promise.all(asks)).filter((e) => e && (e.changes || e.documentChanges));
    const touched = new Set();
    for (const edit of edits) {
      for (const [path, items] of editsOf(edit).files) if (items.length) touched.add(path);
      await applyWorkspaceEdit(edit);
    }
    const result = await run();
    for (const c of ready) {
      if (c.state !== "ready") continue;
      const ops = c.caps?.workspace?.fileOperations;
      const files = list.filter((p) => fileOpWants(ops?.didRename, p.from, p.dir)).map((p) => ({ oldUri: uriOf(p.from), newUri: uriOf(p.to) }));
      if (files.length) c.notify("workspace/didRenameFiles", { files });
    }
    if (touched.size) toast("Updated the imports in " + touched.size + (touched.size === 1 ? " file" : " files"), "ok", 4000);
    return result;
  }

  function monacoEdits(edits) {
    return (edits || []).map((e) => ({ range: toRange(e.range), text: e.newText }));
  }

  async function openAt(path, range) {
    await window.app.openFile(path);
    const ed = window.editor;
    if (!ed || !range) return;
    const r = range.start ? toRange(range) : range;
    ed.setSelection(r);
    ed.revealRangeInCenterIfOutsideViewport(r);
    ed.focus();
  }

  async function locations(result) {
    if (!result) return [];
    const list = Array.isArray(result) ? result : [result];
    const out = [];
    for (const l of list) {
      const uri = l.targetUri || l.uri;
      const range = l.targetSelectionRange || l.range;
      if (!uri || !range) continue;
      const path = pathOf(uri);
      try { await modelFor(path); } catch (_) { continue; }
      out.push({ uri: monaco.Uri.file(path), range: toRange(range) });
    }
    return out;
  }

  async function codeQuery(kind, { path, line, symbol, column, newName }) {
    if (!(ex()?.openPaths?.() || []).includes(path)) await window.app.openFile(path, { quiet: true });
    const model = monaco.editor.getModel(monaco.Uri.file(path));
    if (!model) throw new Error("Could not open " + path);
    want(model.getLanguageId());
    const ln = Math.max(1, Math.min(model.getLineCount(), Number(line) || 1));
    let col = Number(column) || 0;
    if (!col && symbol) {
      const text = model.getLineContent(ln);
      const re = new RegExp("(^|[^\\w$])(" + String(symbol).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(?![\\w$])");
      const m = re.exec(text);
      if (!m) throw new Error("\"" + symbol + "\" is not on line " + ln + " of " + fsx().baseName(path));
      col = m.index + m[1].length + 1;
    }
    if (!col) throw new Error("Give the symbol name (or a column) on that line");
    const none = (await attach(model)) === false;
    let c = clientOf(model);
    for (let i = 0; !c && !none && i < 30; i++) { await new Promise((r) => setTimeout(r, 200)); c = clientOf(model); }
    if (!c) throw new Error("No language server is running for " + model.getLanguageId() + " files; see list_addons");
    await c.ready;
    const position = { lineNumber: ln, column: col };
    if (kind === "rename") {
      if (!c.caps.renameProvider) throw new Error(c.name + " cannot rename");
      const word = model.getWordAtPosition(position);
      const edit = await c.ask("textDocument/rename", { ...docPos(model, position), newName });
      if (!edit) throw new Error("Nothing to rename there");
      const files = [...editsOf(edit).files].map(([p, l]) => ({ path: p, changes: l.length }));
      const ok = await applyWorkspaceEdit(edit, word?.word);
      return { files, complete: ok };
    }
    const method = kind === "references" ? "textDocument/references" : "textDocument/definition";
    const params = { ...docPos(model, position), ...(kind === "references" ? { context: { includeDeclaration: true } } : {}) };
    const raw = await c.ask(method, params);
    const out = [];
    for (const l of (Array.isArray(raw) ? raw : raw ? [raw] : []).slice(0, 200)) {
      const uri = l.targetUri || l.uri;
      const range = l.targetSelectionRange || l.range;
      if (!uri || !range) continue;
      const p = pathOf(uri);
      let text = "";
      try { text = (await modelFor(p)).getLineContent(range.start.line + 1).trim(); } catch (_) {}
      out.push({ path: p, line: range.start.line + 1, column: range.start.character + 1, text: text.slice(0, 200) });
    }
    return { server: c.name, locations: out };
  }

  const within = (outer, inner) => {
    const a = outer.start, b = outer.end, x = inner.start, y = inner.end;
    const le = (p, q) => p.line < q.line || (p.line === q.line && p.character <= q.character);
    return le(a, x) && le(y, b);
  };

  function nestFlat(list) {
    const items = list.filter((s) => s.location?.range).map((s) => ({ name: s.name, detail: s.containerName || "", kind: s.kind, range: s.location.range, selectionRange: s.location.range, children: [] }));
    items.sort((p, q) => p.range.start.line - q.range.start.line || p.range.start.character - q.range.start.character);
    const roots = [];
    const stack = [];
    for (const it of items) {
      while (stack.length && !within(stack[stack.length - 1].range, it.range)) stack.pop();
      (stack.length ? stack[stack.length - 1].children : roots).push(it);
      stack.push(it);
    }
    return roots;
  }

  const SEM_TYPES = ["namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "property", "enumMember", "function", "method", "macro", "decorator"];
  const SEM_LEGEND = { tokenTypes: SEM_TYPES.map((t) => "sem" + t), tokenModifiers: [] };
  let semanticEmitter = null;
  const semanticChanged = () => semanticEmitter || (semanticEmitter = new monaco.Emitter());

  function refreshDocFeatures(model) {
    if (model.isDisposed?.()) return;
    for (const ed of window.app.editors?.() || []) {
      if (ed.getModel() !== model) continue;
      try { ed.getContribution("editor.linkDetector")?.computeLinksNow?.(); } catch (_) {}
    }
    semanticEmitter?.fire();
  }

  function semanticData(data, legend) {
    const wanted = window.app.semanticTypes?.() || new Set();
    const map = (legend.tokenTypes || []).map((name) => {
      const i = SEM_TYPES.indexOf(name);
      return i >= 0 && wanted.has(name) ? i : -1;
    });
    const out = [];
    let line = 0, char = 0, lastLine = 0, lastChar = 0;
    for (let i = 0; i + 5 <= data.length; i += 5) {
      const dl = data[i];
      line += dl;
      char = dl ? data[i + 1] : char + data[i + 1];
      const type = map[data[i + 3]];
      if (type === undefined || type < 0) continue;
      const nl = line - lastLine;
      out.push(nl, nl ? char : char - lastChar, data[i + 2], type, 0);
      lastLine = line;
      lastChar = char;
    }
    return new Uint32Array(out);
  }

  const symbolCache = new WeakMap();

  async function symbolTree(model, role = "main", token) {
    const c = clientOf(model, role);
    if (!c?.caps.documentSymbolProvider) return null;
    const hit = symbolCache.get(model);
    if (hit && hit.version === model.getVersionId() && hit.client === c) return hit.tree;
    const r = await c.ask("textDocument/documentSymbol", { textDocument: { uri: model.uri.toString() } }, token);
    if (!Array.isArray(r)) return null;
    const norm = (n) => ({ name: n.name, detail: n.detail || "", kind: n.kind, range: n.range, selectionRange: n.selectionRange || n.range, children: (n.children || []).map(norm) });
    const tree = r.length && r[0].location ? nestFlat(r) : r.map(norm);
    symbolCache.set(model, { version: model.getVersionId(), client: c, tree });
    return tree;
  }

  async function readyClient(model) {
    const none = (await attach(model)) === false;
    let c = clientOf(model);
    for (let i = 0; !c && !none && i < 30; i++) { await new Promise((r) => setTimeout(r, 200)); c = clientOf(model); }
    if (c) await c.ready;
    return c;
  }

  async function workspaceSymbols(query) {
    const ready = [...clients.values()].filter((c) => c.state === "ready" && c.caps.workspaceSymbolProvider);
    const seen = new Set();
    const out = [];
    const answers = await Promise.all(ready.map((c) => c.ask("workspace/symbol", { query: String(query || "") }).then((r) => [c, r]).catch(() => [c, null])));
    for (const [c, r] of answers) {
      for (const s of Array.isArray(r) ? r : []) {
        const uri = s.location?.uri;
        if (!uri || !/^file:/.test(uri)) continue;
        const range = s.location.range || { start: { line: 0, character: 0 } };
        const path = pathOf(uri);
        const key = path + ":" + range.start.line + ":" + s.name;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ name: s.name, kind: s.kind, container: s.containerName || "", path, line: range.start.line + 1, column: range.start.character + 1, server: c.name });
      }
    }
    return out;
  }

  async function callHierarchy(model, position, direction) {
    const c = await readyClient(model);
    if (!c) throw new Error("No language server is running for " + model.getLanguageId() + " files");
    if (!c.caps.callHierarchyProvider) throw new Error(c.name + " does not support call hierarchy");
    const items = await c.ask("textDocument/prepareCallHierarchy", docPos(model, position));
    if (!items?.length) return { item: null, calls: [] };
    const item = items[0];
    const incoming = direction !== "outgoing";
    const r = await c.ask(incoming ? "callHierarchy/incomingCalls" : "callHierarchy/outgoingCalls", { item });
    const calls = (r || []).map((x) => {
      const other = incoming ? x.from : x.to;
      const fileUri = incoming ? other.uri : item.uri;
      const sites = (x.fromRanges || []).length ? x.fromRanges : [other.selectionRange];
      return { name: other.name, detail: other.detail || "", kind: other.kind, path: pathOf(other.uri), line: other.selectionRange.start.line + 1, column: other.selectionRange.start.character + 1, sites: sites.map((rg) => ({ path: pathOf(incoming ? fileUri : item.uri), line: rg.start.line + 1, column: rg.start.character + 1, range: rg })) };
    });
    return { item: { name: item.name, kind: item.kind, path: pathOf(item.uri), line: item.selectionRange.start.line + 1 }, calls, server: c.name };
  }

  const clientOf = (model, role) => byUri.get(docKey(model.uri.toString(), role)) || null;
  const clientsOf = (model) => {
    const uri = model.uri.toString();
    return [...byUri].filter(([k]) => k === uri || k.startsWith(uri + "\u0000")).map(([, c]) => c);
  };
  const docPos = (model, position) => ({ textDocument: { uri: model.uri.toString() }, position: fromPos(position) });

  const KIND = () => {
    const K = monaco.languages.CompletionItemKind;
    return [K.Text, K.Text, K.Method, K.Function, K.Constructor, K.Field, K.Variable, K.Class, K.Interface,
      K.Module, K.Property, K.Unit, K.Value, K.Enum, K.Keyword, K.Snippet, K.Color, K.File, K.Reference,
      K.Folder, K.EnumMember, K.Constant, K.Struct, K.Event, K.Operator, K.TypeParameter];
  };

  function markdown(value) {
    if (!value) return undefined;
    if (typeof value === "string") return { value };
    if (value.kind === "markdown") return { value: value.value };
    if (value.kind === "plaintext") return { value: value.value.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&") };
    if (value.language) return { value: "```" + value.language + "\n" + value.value + "\n```" };
    return { value: String(value.value ?? "") };
  }

  function completionItem(item, model, position, client) {
    const word = model.getWordUntilPosition(position);
    const fallback = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column);
    let range = fallback;
    let text = item.insertText ?? item.label;
    const te = item.textEdit;
    if (te) {
      text = te.newText;
      range = te.range ? toRange(te.range) : { insert: toRange(te.insert), replace: toRange(te.replace) };
    }
    const label = item.labelDetails
      ? { label: item.label, detail: item.labelDetails.detail, description: item.labelDetails.description }
      : item.label;
    return {
      label,
      kind: KIND()[item.kind] ?? monaco.languages.CompletionItemKind.Text,
      detail: item.detail,
      documentation: markdown(item.documentation),
      insertText: text,
      insertTextRules: item.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
      range,
      sortText: item.sortText,
      filterText: item.filterText,
      preselect: item.preselect,
      commitCharacters: item.commitCharacters,
      additionalTextEdits: item.additionalTextEdits ? monacoEdits(item.additionalTextEdits) : undefined,
      tags: item.deprecated || item.tags?.includes(1) ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
      __lsp: item,
      __client: client,
    };
  }

  function register(language, role = "main") {
    if (registered.has(language + "|" + role)) return;
    registered.add(language + "|" + role);
    const L = monaco.languages;

    L.registerCompletionItemProvider(language, {
      triggerCharacters: [".", ":", ">", "/", "\"", "'", "<", "@", "#", "(", ",", "$"],
      async provideCompletionItems(model, position, context, token) {
        const c = clientOf(model, role);
        if (!c?.caps.completionProvider) return null;
        const trig = c.caps.completionProvider.triggerCharacters || [];
        if (context.triggerKind === L.CompletionTriggerKind.TriggerCharacter && !trig.includes(context.triggerCharacter)) return null;
        const res = await c.ask("textDocument/completion", {
          ...docPos(model, position),
          context: context.triggerCharacter
            ? { triggerKind: 2, triggerCharacter: context.triggerCharacter }
            : { triggerKind: context.triggerKind === L.CompletionTriggerKind.TriggerForIncompleteCompletions ? 3 : 1 },
        }, token);
        if (!res) return null;
        const items = Array.isArray(res) ? res : res.items || [];
        return { suggestions: items.map((i) => completionItem(i, model, position, c)), incomplete: !!res.isIncomplete };
      },
      async resolveCompletionItem(item, token) {
        const c = item.__client;
        if (!c?.caps.completionProvider?.resolveProvider || !item.__lsp) return item;
        const r = await c.ask("completionItem/resolve", item.__lsp, token);
        if (!r) return item;
        if (r.documentation) item.documentation = markdown(r.documentation);
        if (r.detail) item.detail = r.detail;
        if (r.additionalTextEdits) item.additionalTextEdits = monacoEdits(r.additionalTextEdits);
        return item;
      },
    });

    L.registerHoverProvider(language, {
      async provideHover(model, position, token) {
        const c = clientOf(model, role);
        if (!c?.caps.hoverProvider) return null;
        const r = await c.ask("textDocument/hover", docPos(model, position), token);
        if (!r?.contents) return null;
        const list = Array.isArray(r.contents) ? r.contents : [r.contents];
        const contents = list.map(markdown).filter((m) => m && m.value.trim());
        if (!contents.length) return null;
        return { contents, range: r.range ? toRange(r.range) : undefined };
      },
    });

    L.registerSignatureHelpProvider(language, {
      signatureHelpTriggerCharacters: ["(", ","],
      signatureHelpRetriggerCharacters: [")"],
      async provideSignatureHelp(model, position, token) {
        const c = clientOf(model, role);
        if (!c?.caps.signatureHelpProvider) return null;
        const r = await c.ask("textDocument/signatureHelp", docPos(model, position), token);
        if (!r?.signatures?.length) return null;
        return {
          value: {
            activeSignature: r.activeSignature || 0,
            activeParameter: r.activeParameter || 0,
            signatures: r.signatures.map((s) => ({
              label: s.label,
              documentation: markdown(s.documentation),
              parameters: (s.parameters || []).map((p) => ({ label: p.label, documentation: markdown(p.documentation) })),
              activeParameter: s.activeParameter,
            })),
          },
          dispose() {},
        };
      },
    });

    const locate = (method, cap) => async (model, position, token) => {
      const c = clientOf(model, role);
      if (!c?.caps[cap]) return null;
      return locations(await c.ask(method, docPos(model, position), token));
    };
    L.registerDefinitionProvider(language, { provideDefinition: locate("textDocument/definition", "definitionProvider") });
    L.registerTypeDefinitionProvider(language, { provideTypeDefinition: locate("textDocument/typeDefinition", "typeDefinitionProvider") });
    L.registerImplementationProvider(language, { provideImplementation: locate("textDocument/implementation", "implementationProvider") });
    L.registerDeclarationProvider(language, { provideDeclaration: locate("textDocument/declaration", "declarationProvider") });

    L.registerReferenceProvider(language, {
      async provideReferences(model, position, context, token) {
        const c = clientOf(model, role);
        if (!c?.caps.referencesProvider) return null;
        return locations(await c.ask("textDocument/references", {
          ...docPos(model, position), context: { includeDeclaration: context.includeDeclaration },
        }, token));
      },
    });

    L.registerDocumentHighlightProvider(language, {
      async provideDocumentHighlights(model, position, token) {
        const c = clientOf(model, role);
        if (!c?.caps.documentHighlightProvider) return null;
        const r = await c.ask("textDocument/documentHighlight", docPos(model, position), token);
        return (r || []).map((h) => ({ range: toRange(h.range), kind: (h.kind || 1) - 1 }));
      },
    });

    L.registerRenameProvider(language, {
      async provideRenameEdits(model, position, newName, token) {
        const c = clientOf(model, role);
        if (!c?.caps.renameProvider) return null;
        const word = model.getWordAtPosition(position);
        const edit = await c.ask("textDocument/rename", { ...docPos(model, position), newName }, token);
        if (!edit) return { edits: [], rejectReason: "Nothing to rename here" };
        await applyWorkspaceEdit(edit, word?.word);
        const n = editsOf(edit).files.size;
        if (n > 1) toast("Renamed in " + n + " files", "ok", 3000);
        return { edits: [] };
      },
      async resolveRenameLocation(model, position, token) {
        const c = clientOf(model, role);
        const word = model.getWordAtPosition(position);
        const fallback = word && { range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn), text: word.word };
        if (!c?.caps.renameProvider?.prepareProvider) return fallback || { rejectReason: "Nothing to rename here" };
        const r = await c.ask("textDocument/prepareRename", docPos(model, position), token);
        if (!r) return { range: new monaco.Range(1, 1, 1, 1), text: "", rejectReason: "This cannot be renamed" };
        if (r.range) return { range: toRange(r.range), text: r.placeholder ?? model.getValueInRange(toRange(r.range)) };
        if (r.start) return { range: toRange(r), text: model.getValueInRange(toRange(r)) };
        return fallback;
      },
    });

    L.registerDocumentFormattingEditProvider(language, {
      async provideDocumentFormattingEdits(model, options, token) {
        const c = clientOf(model, role);
        const lspFirst = (window.app.config || {}).formatPrefer === "lsp" && c?.caps.documentFormattingProvider;
        const own = lspFirst ? null : await window.app.formatters?.format?.(model);
        if (own) return own;
        if (!c?.caps.documentFormattingProvider) return null;
        const r = await c.ask("textDocument/formatting", {
          textDocument: { uri: model.uri.toString() },
          options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
        }, token);
        return monacoEdits(r);
      },
    });

    L.registerDocumentRangeFormattingEditProvider(language, {
      async provideDocumentRangeFormattingEdits(model, range, options, token) {
        const c = clientOf(model, role);
        if (!c?.caps.documentRangeFormattingProvider) return null;
        const r = await c.ask("textDocument/rangeFormatting", {
          textDocument: { uri: model.uri.toString() }, range: fromRange(range),
          options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
        }, token);
        return monacoEdits(r);
      },
    });

    L.registerOnTypeFormattingEditProvider(language, {
      autoFormatTriggerCharacters: ["}", ";", "\n", ")", "]", ":", ">", ","],
      async provideOnTypeFormattingEdits(model, position, ch, options, token) {
        const c = clientOf(model, role);
        const cap = c?.caps.documentOnTypeFormattingProvider;
        if (!cap || ![cap.firstTriggerCharacter, ...(cap.moreTriggerCharacter || [])].includes(ch)) return null;
        const r = await c.ask("textDocument/onTypeFormatting", {
          ...docPos(model, position), ch,
          options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
        }, token);
        return monacoEdits(r);
      },
    });

    L.registerCodeLensProvider(language, {
      onDidChange: lensChanged().event,
      async provideCodeLenses(model, token) {
        const c = clientOf(model, role);
        if (!c?.caps.codeLensProvider) return null;
        const r = await c.ask("textDocument/codeLens", { textDocument: { uri: model.uri.toString() } }, token);
        const lenses = (r || []).filter((l) => l?.range).map((l) => ({ range: toRange(l.range), __lsp: l, __client: c, command: l.command ? lensCommand(c, l.command) : undefined }));
        return { lenses, dispose() {} };
      },
      async resolveCodeLens(model, lens, token) {
        const c = lens.__client;
        if (lens.command || !c?.caps.codeLensProvider?.resolveProvider) return lens;
        const r = await c.ask("codeLens/resolve", lens.__lsp, token);
        if (r?.command) lens.command = lensCommand(c, r.command);
        return lens;
      },
    });

    L.registerCodeActionProvider(language, {
      async provideCodeActions(model, range, context, token) {
        const c = clientOf(model, role);
        if (!c?.caps.codeActionProvider) return null;
        const path = model.uri.fsPath;
        const all = diagnostics.get(docKey(path, role))?.list || [];
        const overlapping = all.filter((d) => monaco.Range.areIntersectingOrTouching(toRange(d.range), range));
        const r = await c.ask("textDocument/codeAction", {
          textDocument: { uri: model.uri.toString() },
          range: fromRange(range),
          context: { diagnostics: overlapping, triggerKind: context.trigger === 1 ? 1 : 2 },
        }, token);
        const actions = (r || []).map((a) => ({
          title: a.title,
          kind: a.kind || (a.command && !a.edit ? undefined : "quickfix"),
          isPreferred: a.isPreferred,
          diagnostics: (a.diagnostics || []).map((d) => markerOf(d, c.name)),
          disabled: a.disabled?.reason,
          command: { id: APPLY, title: a.title, arguments: [c.key, a] },
        }));
        return { actions, dispose() {} };
      },
    }, { providedCodeActionKinds: ["quickfix", "refactor", "source"] });

    L.registerDocumentSemanticTokensProvider?.(language, {
      onDidChange: semanticChanged().event,
      getLegend: () => SEM_LEGEND,
      async provideDocumentSemanticTokens(model, lastResultId, token) {
        const c = clientOf(model, role);
        const legend = c?.caps.semanticTokensProvider?.legend;
        if (!legend || !c.caps.semanticTokensProvider.full || (window.app.config || {}).semanticHighlighting === false) return null;
        const r = await c.ask("textDocument/semanticTokens/full", { textDocument: { uri: model.uri.toString() } }, token);
        if (!r?.data) return null;
        return { data: semanticData(r.data, legend) };
      },
      releaseDocumentSemanticTokens() {},
    });

    L.registerFoldingRangeProvider(language, {
      async provideFoldingRanges(model, context, token) {
        const c = clientOf(model, role);
        if (!c?.caps.foldingRangeProvider) return null;
        const r = await c.ask("textDocument/foldingRange", { textDocument: { uri: model.uri.toString() } }, token);
        if (!Array.isArray(r)) return null;
        const kinds = { comment: L.FoldingRangeKind.Comment, imports: L.FoldingRangeKind.Imports, region: L.FoldingRangeKind.Region };
        return r.filter((f) => f.endLine > f.startLine).map((f) => ({ start: f.startLine + 1, end: f.endLine + 1, kind: kinds[f.kind] }));
      },
    });

    L.registerLinkProvider(language, {
      async provideLinks(model, token) {
        const c = clientOf(model, role);
        if (!c?.caps.documentLinkProvider) return null;
        const r = await c.ask("textDocument/documentLink", { textDocument: { uri: model.uri.toString() } }, token);
        const links = (r || []).filter((l) => l.target).map((l) => ({ range: toRange(l.range), url: l.target, tooltip: l.tooltip }));
        return { links };
      },
    });

    L.registerSelectionRangeProvider(language, {
      async provideSelectionRanges(model, positions, token) {
        const c = clientOf(model, role);
        if (!c?.caps.selectionRangeProvider) return null;
        const r = await c.ask("textDocument/selectionRange", { textDocument: { uri: model.uri.toString() }, positions: positions.map(fromPos) }, token);
        if (!Array.isArray(r)) return null;
        return r.map((sel) => {
          const out = [];
          for (let x = sel; x; x = x.parent) out.push({ range: toRange(x.range) });
          return out;
        });
      },
    });

    L.registerLinkedEditingRangeProvider(language, {
      async provideLinkedEditingRanges(model, position, token) {
        const c = clientOf(model, role);
        if (!c?.caps.linkedEditingRangeProvider) return null;
        const r = await c.ask("textDocument/linkedEditingRange", docPos(model, position), token);
        if (!r?.ranges?.length) return null;
        return { ranges: r.ranges.map(toRange), wordPattern: r.wordPattern ? new RegExp(r.wordPattern) : undefined };
      },
    });

    L.registerDocumentSymbolProvider(language, {
      displayName: "Language server",
      async provideDocumentSymbols(model, token) {
        const tree = await symbolTree(model, role, token);
        if (!tree) return null;
        const conv = (n) => ({ name: n.name, detail: n.detail || "", kind: Math.max(0, (n.kind || 13) - 1), tags: [], range: toRange(n.range), selectionRange: toRange(n.selectionRange), children: (n.children || []).map(conv) });
        return tree.map(conv);
      },
    });

    if (L.registerInlayHintsProvider) {
      L.registerInlayHintsProvider(language, {
        async provideInlayHints(model, range, token) {
          const c = clientOf(model, role);
          if (!c?.caps.inlayHintProvider) return null;
          const r = await c.ask("textDocument/inlayHint", { textDocument: { uri: model.uri.toString() }, range: fromRange(range) }, token);
          const hints = (r || []).map((h) => ({
            position: toPos(h.position),
            label: typeof h.label === "string" ? h.label : h.label.map((p) => p.value).join(""),
            kind: h.kind === 1 ? L.InlayHintKind.Type : h.kind === 2 ? L.InlayHintKind.Parameter : undefined,
            paddingLeft: h.paddingLeft,
            paddingRight: h.paddingRight,
          }));
          return { hints, dispose() {} };
        },
      });
    }
  }

  const APPLY = "cooper.lsp.applyAction";
  const LENS = "cooper.lsp.lens";
  let lensEmitter = null;
  const lensChanged = () => (lensEmitter ||= new monaco.Emitter());
  let commandsReady = false;

  function lensCommand(c, cmd) {
    registerCommands();
    return { id: LENS, title: cmd.title || "", arguments: [c.key, cmd] };
  }

  async function runLens(c, cmd) {
    const args = cmd.arguments || [];
    if (/showReferences|peekLocations|goToLocations|references/i.test(cmd.command) && args.length >= 3) {
      const uri = typeof args[0] === "string" ? args[0] : args[0]?.uri || args[0]?.external;
      const pos = args[1];
      const list = await locations(args[2]);
      const ed = window.editor;
      if (uri && pos && ed && list?.length) {
        const model = monaco.editor.getModel(monaco.Uri.parse(uri)) || ed.getModel();
        if (ed.getModel() !== model) await window.app.openFile(model.uri.fsPath);
        const where = { lineNumber: pos.line + 1, column: pos.character + 1 };
        ed.setPosition(where);
        try { await window.editor._commandService.executeCommand("editor.action.showReferences", model.uri, where, list); return; } catch (_) {}
        ed.trigger("lens", "editor.action.referenceSearch.trigger", null);
        return;
      }
    }
    const known = c.caps.executeCommandProvider?.commands || [];
    if (known.includes(cmd.command)) { await c.ask("workspace/executeCommand", { command: cmd.command, arguments: args }); return; }
    window.ui?.toast?.(cmd.title ? "\"" + cmd.title.replace(/\$\([^)]*\)\s*/g, "") + "\" needs the language's own extension to run" : "This lens has no action here", "info", 3500);
  }

  function registerCommands() {
    if (commandsReady || !monaco.editor.registerCommand) return;
    commandsReady = true;
    monaco.editor.registerCommand(LENS, async (_, key, cmd) => {
      const c = clients.get(key);
      if (c && cmd) await runLens(c, cmd).catch((e) => window.ui?.toast?.("Lens failed: " + (e?.message || e), "warn", 4000));
    });
    monaco.editor.registerCommand(APPLY, async (_, key, action) => {
      const c = clients.get(key);
      if (!c) return;
      let a = action;
      if (!a.edit && !a.command && c.caps.codeActionProvider?.resolveProvider) {
        a = (await c.ask("codeAction/resolve", a)) || a;
      }
      if (a.edit) await applyWorkspaceEdit(a.edit);
      const cmd = a.command && typeof a.command === "object" ? a.command : a.edit ? null : a;
      if (cmd?.command) await c.ask("workspace/executeCommand", { command: cmd.command, arguments: cmd.arguments });
    });
  }

  async function attach(model) {
    if (!model || model.uri.scheme !== "file" || model.isDisposed()) return;
    const path = model.uri.fsPath;
    if (!(ex()?.openPaths?.() || []).includes(path)) return;
    if (model.getValueLength() > 4 * 1024 * 1024) return;
    peekModels.delete(model.uri.toString());
    if (!TA()?.core?.invoke) return;
    if (window.app.trust && !window.app.trust.ok()) { paintStatus(); return false; }
    attachExtras(model, path).catch(() => {});
    const spec = await specFor(model, path);
    if (!spec || (spec.match && !spec.match(model))) return false;

    const have = await installed();
    const server = spec.try.find((t) => have[t.cmd]);
    if (!server) {
      noteMissing(model.getLanguageId(), spec);
      paintStatus();
      return false;
    }
    const root = await rootFor(path, spec.roots);
    if (model.isDisposed() || !(ex()?.openPaths?.() || []).includes(path)) return;
    const key = server.cmd + "|" + root;
    let client = clients.get(key);
    if (!client && held.has(key)) { paintStatus(); return false; }
    if (!client) {
      client = new Client(spec, server, binaryOf(server, have), root);
      clients.set(key, client);
      registerCommands();
      paintStatus();
      client.start();
    }
    register(model.getLanguageId());
    const companions = (spec.with || []).filter((w) => have[w.cmd]).map((w) => {
      const k = w.cmd + "|" + root + "|" + w.role;
      let cc = clients.get(k);
      if (!cc) {
        cc = new Client(spec, w, have[w.cmd], root);
        clients.set(k, cc);
        cc.start();
      }
      register(model.getLanguageId(), w.role);
      return cc;
    });
    try { await client.ready; } catch (_) { return; }
    if (model.isDisposed()) return;
    client.open(model);
    for (const cc of companions) cc.ready.then(() => { if (!model.isDisposed()) cc.open(model); }).catch(() => {});
    if (client.caps?.codeLensProvider) setTimeout(() => lensEmitter?.fire(), 300);
    window.app.checkDiagnosticsOff?.(path);
    paintStatus();
  }

  function detach(model) {
    const uri = model.uri.toString();
    peekModels.delete(uri);
    for (const c of clientsOf(model)) c.close(uri);
  }

  function noteMissing(language, spec) {
    if (missingShown.has(language)) return;
    missingShown.add(language);
    if (spec.extension && spec.download) {
      toast("No " + language + " language server · download it in Add-ons → Extensions (" + spec.extensionName + ")", "info", 6000);
    } else if (spec.install && !spec.optional) {
      toast("No " + language + " language server · click the status bar to install it", "info", 6000);
    }
  }

  function activeClient() {
    const model = window.editor?.getModel?.();
    return model ? clientOf(model) : null;
  }

  const BUILTIN = [
    { specs: () => [SERVERS.typescript, DENO], defaults: (L) => [L.typescript?.typescriptDefaults, L.typescript?.javascriptDefaults], owners: ["typescript", "javascript"],
      modes: (on) => ({ completionItems: !on, hovers: !on, documentSymbols: !on, definitions: !on, references: !on, documentHighlights: !on, rename: !on, diagnostics: !on, signatureHelp: !on, codeActions: !on, inlayHints: !on, documentRangeFormattingEdits: true, onTypeFormattingEdits: true }) },
    { specs: () => [SERVERS.json], defaults: (L) => [L.json?.jsonDefaults], owners: ["json"],
      modes: (on) => ({ documentFormattingEdits: !on, documentRangeFormattingEdits: !on, completionItems: !on, hovers: !on, documentSymbols: !on, tokens: true, colors: true, foldingRanges: true, diagnostics: !on, selectionRanges: true }) },
    { specs: () => [SERVERS.css], defaults: (L) => [L.css?.cssDefaults, L.css?.scssDefaults, L.css?.lessDefaults], owners: ["css", "scss", "less"],
      modes: (on) => ({ completionItems: !on, hovers: !on, documentSymbols: !on, definitions: !on, references: !on, documentHighlights: !on, rename: !on, colors: true, foldingRanges: true, diagnostics: !on, selectionRanges: true, documentFormattingEdits: !on, documentRangeFormattingEdits: !on }) },
    { specs: () => [SERVERS.html], defaults: (L) => [L.html?.htmlDefaults], owners: ["html"],
      modes: (on) => ({ completionItems: !on, hovers: !on, documentSymbols: !on, links: true, documentHighlights: !on, rename: !on, colors: true, foldingRanges: true, diagnostics: !on, selectionRanges: true, documentFormattingEdits: !on, documentRangeFormattingEdits: !on }) },
  ];
  const quiet = new Map();
  const wanted = new Set();
  const asleep = new Map();

  const bareTs = new Set();

  function noteBareTs() {
    const L = window.monaco?.typescript || window.monaco?.languages?.typescript;
    if (!L) return;
    const sets = { typescript: L.typescriptDefaults, javascript: L.javascriptDefaults };
    for (const [lang, d] of Object.entries(sets)) monaco.languages.onLanguage(lang, () => {
      const check = () => { if (d?.modeConfiguration?.definitions === false) bareTs.add(lang); };
      const id = tsModeId();
      if (!id || typeof window.require !== "function") { check(); return; }
      window.require([id], () => Promise.resolve().then(check));
    });
  }
  function tsModeId() {
    const src = [...document.scripts].map((x) => x.src).find((x) => /\/vs\/tsMode-[^/]+\.js$/.test(x));
    return src ? "vs/" + src.split("/").pop().replace(/\.js$/, "") : "";
  }

  const restTimers = new Map();
  function restTsSoon(lang) {
    if (lang !== "javascript" && lang !== "typescript") return;
    clearTimeout(restTimers.get(lang));
    restTimers.set(lang, setTimeout(() => {
      restTimers.delete(lang);
      if (monaco.editor.getModels().some((m) => !m.isDisposed() && m.getLanguageId() === lang)) return;
      const L = monaco.typescript || monaco.languages.typescript;
      const d = lang === "typescript" ? L?.typescriptDefaults : L?.javascriptDefaults;
      if (d?.setCompilerOptions) d.setCompilerOptions(d.getCompilerOptions());
    }, 20000));
  }

  function reviveTs() {
    if (!bareTs.size || typeof window.require !== "function") return;
    const id = tsModeId();
    if (!id) return;
    const L = monaco.typescript || monaco.languages.typescript;
    const langs = [...bareTs];
    bareTs.clear();
    const setup = (m) => {
      for (const lang of langs) {
        if (lang === "typescript") m.setupTypeScript(L.typescriptDefaults);
        else m.setupJavaScript(L.javascriptDefaults);
      }
    };
    let loaded = null;
    try { loaded = window.require(id); } catch (_) {}
    if (loaded?.setupJavaScript) setup(loaded);
    else window.require([id], setup);
  }

  function want(language) {
    let added = false;
    for (const b of BUILTIN) if (b.owners.includes(language) && !wanted.has(b)) { wanted.add(b); added = true; }
    if (!added) return;
    syncMonacoTs();
    if (!asleep.get(BUILTIN[0])) reviveTs();
  }

  function watchWants(ed) {
    if (!ed) return;
    const shown = () => want(ed.getModel()?.getLanguageId?.());
    shown();
    ed.onDidChangeModel(shown);
    ed.onDidChangeModelLanguage(shown);
  }

  function syncMonacoTs() {
    const M = window.monaco;
    if (!M?.languages) return;
    const L = { typescript: M.typescript || M.languages.typescript, json: M.json || M.languages.json, css: M.css || M.languages.css, html: M.html || M.languages.html };
    for (const b of BUILTIN) {
      const specs = b.specs();
      const mine = [...clients.values()].filter((c) => specs.includes(c.spec) && c.role === "main");
      const ready = mine.some((c) => c.state === "ready");
      const failed = mine.length > 0 && mine.every((c) => c.state === "failed");
      const known = knownFound || found;
      const available = !known || !!specs[0]?.try?.some((t) => known[t.cmd]);
      const served = ready || (available && !failed);
      asleep.set(b, !served && !wanted.has(b));
      const on = served || !wanted.has(b);
      if (quiet.get(b) === on) continue;
      const defaults = b.defaults(L).filter((d) => d?.setModeConfiguration);
      if (!defaults.length) continue;
      quiet.set(b, on);
      for (const d of defaults) d.setModeConfiguration(b.modes(on));
      if (on) for (const m of monaco.editor.getModels()) dropMonacoTs(m.uri, b.owners);
    }
  }

  function dropMonacoTs(uri, owners) {
    const model = monaco.editor.getModel(uri);
    if (!model) return;
    for (const owner of owners) {
      if (monaco.editor.getModelMarkers({ resource: uri, owner }).length) monaco.editor.setModelMarkers(model, owner, []);
    }
  }

  function watchMonacoTs() {
    monaco.editor.onDidChangeMarkers((uris) => {
      for (const b of BUILTIN) if (quiet.get(b)) for (const uri of uris) dropMonacoTs(uri, b.owners);
    });
  }

  function paintStatus() {
    syncMonacoTs();
    const el = document.getElementById("status-lsp");
    if (!el) return;
    const model = window.editor?.getModel?.();
    const language = model?.getLanguageId?.();
    const spec = SERVERS[language];
    const path = model?.uri?.scheme === "file" ? model.uri.fsPath : "";
    const opened = path && (ex()?.openPaths?.() || []).includes(path);
    if (!spec || !opened) { el.style.display = "none"; return; }
    if (window.app.trust && !window.app.trust.ok()) {
      el.style.display = "";
      el.textContent = "restricted";
      el.classList.remove("is-busy", "is-failed");
      el.classList.add("is-missing");
      el.title = "Language servers do not run in restricted mode · click Restricted on the left to trust this folder";
      return;
    }
    el.style.display = "";
    const c = activeClient() || [...clients.values()].find((x) => x.spec === spec && path.startsWith(x.root)) || null;
    el.classList.remove("is-busy", "is-missing", "is-failed");
    const stopped = !c && [...held.values()].find((h) => h.spec === spec && path.startsWith(h.root));
    if (stopped) {
      el.textContent = stopped.name + " stopped";
      el.title = "Click to start " + stopped.name + " again";
      return;
    }
    if (!c) {
      const known = found && spec.try.some((t) => found[t.cmd]);
      el.textContent = known ? "starting…" : "no language server";
      if (!known && found) el.classList.add("is-missing");
      el.title = known ? "" : "Click to install a " + language + " language server";
      return;
    }
    if (c.state === "failed") { el.textContent = c.name + " failed"; el.classList.add("is-failed"); return; }
    const busy = [...c.progress.values()][0];
    if (c.state === "starting" || busy) {
      el.classList.add("is-busy");
      const pct = busy?.percentage != null ? " " + Math.round(busy.percentage) + "%" : "";
      el.textContent = c.name + " · " + (busy ? (busy.title || busy.message || "working") : "starting") + pct;
      el.title = busy?.message || "";
      return;
    }
    el.textContent = c.name + (c.server.partial ? " (" + c.server.partial + ")" : "");
    el.title = c.name + " · " + c.root;
  }

  function statusClick(e) {
    const model = window.editor?.getModel?.();
    const language = model?.getLanguageId?.();
    const spec = SERVERS[language];
    if (!spec) return;
    const c = activeClient();
    const items = [];
    if (c) {
      items.push({ label: "Restart " + c.name, run: () => { c.stop(); found = null; setTimeout(() => attachAll(), 500); } });
      items.push({ label: "Stop " + c.name, run: () => { held.set(c.key, { key: c.key, name: c.name, spec: c.spec, root: c.root }); c.stop(); } });
    } else if (held.size && [...held.values()].some((h) => h.spec === spec)) {
      for (const h of held.values()) if (h.spec === spec) items.push({ label: "Start " + h.name, run: () => { held.delete(h.key); attachAll(); paintStatus(); } });
    } else if (spec.addon && window.app.addons) {
      items.push({ label: "Install from Add-ons", run: () => window.app.addons.installServer(spec.addon) });
    } else if (spec.install) {
      items.push({ label: "Install: " + spec.install, run: async () => {
        await window.app.runCommand?.(spec.install);
        const s = window.app.terminalSessions?.()?.find((x) => x.running?.line === spec.install);
        await s?.done;
        found = null;
        attachAll();
      } });
    }
    if (spec.try.length > 1 || !spec.install) {
      items.push({ label: "Supported: " + spec.try.map((t) => t.cmd).join(", "), run: () => {} });
    }
    window.app.statusMenu?.(e.currentTarget, language + " language server", items);
  }

  document.addEventListener("cooper:trust-changed", (e) => {
    held.clear();
    if (e.detail?.trusted) attachAll();
    else stopAll();
    paintStatus();
  });

  function attachAll() {
    for (const m of monaco.editor.getModels()) attach(m);
  }

  function stopAll() {
    for (const c of [...clients.values()]) c.stop();
    diagnostics.clear();
  }

  const ZIG = {
    keywords: ["const", "var", "fn", "pub", "return", "if", "else", "while", "for", "switch", "break", "continue", "struct", "enum", "union", "error", "try", "catch", "defer", "errdefer", "comptime", "inline", "export", "extern", "test", "and", "or", "orelse", "unreachable", "undefined", "null", "true", "false", "usingnamespace", "async", "await", "suspend", "resume", "threadlocal", "packed", "align", "noreturn", "anytype", "type", "void", "bool"],
    tokenizer: {
      root: [
        [/\/\/.*$/, "comment"],
        [/@[a-zA-Z_]\w*/, "keyword"],
        [/\b[iu]\d+\b|\b(f16|f32|f64|f128|usize|isize|c_int|c_uint|comptime_int|comptime_float)\b/, "type"],
        [/[a-zA-Z_]\w*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
        [/"([^"\\]|\\.)*"/, "string"],
        [/'([^'\\]|\\.)*'/, "string"],
        [/\\\\.*$/, "string"],
        [/0x[0-9a-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/, "number"],
      ],
    },
  };
  const HASKELL = {
    keywords: ["case", "class", "data", "default", "deriving", "do", "else", "foreign", "if", "import", "in", "infix", "infixl", "infixr", "instance", "let", "module", "newtype", "of", "then", "type", "where", "qualified", "as", "hiding", "forall", "mdo", "family", "pattern"],
    tokenizer: {
      root: [
        [/\{-/, "comment", "@comment"],
        [/--(?![!#$%&*+.\/<=>?@\\^|~:]).*$/, "comment"],
        [/[A-Z][\w']*(\.[A-Z][\w']*)*/, "type"],
        [/[a-z_][\w']*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
        [/0[xX][0-9a-fA-F]+|\d+(\.\d+)?([eE][+-]?\d+)?/, "number"],
        [/"/, "string", "@string"],
        [/'(\\.|[^\\'])'/, "string"],
        [/[!#$%&*+.\/<=>?@\\^|~:-]+/, "operator"],
      ],
      comment: [[/[^{-]+/, "comment"], [/\{-/, "comment", "@push"], [/-\}/, "comment", "@pop"], [/[{-]/, "comment"]],
      string: [[/[^\\"]+/, "string"], [/\\./, "string.escape"], [/"/, "string", "@pop"]],
    },
  };
  const GLEAM = {
    keywords: ["as", "assert", "auto", "case", "const", "delegate", "derive", "echo", "else", "fn", "if", "implement", "import", "let", "macro", "opaque", "panic", "pub", "test", "todo", "type", "use"],
    tokenizer: {
      root: [
        [/\/\/.*$/, "comment"],
        [/@[a-z_]\w*/, "annotation"],
        [/[A-Z]\w*/, "type"],
        [/[a-z_]\w*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
        [/0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(\.\d[\d_]*)?([eE][+-]?\d+)?/, "number"],
        [/"/, "string", "@string"],
        [/[|>=<!+\-*\/%&:]+/, "operator"],
      ],
      string: [[/[^\\"]+/, "string"], [/\\./, "string.escape"], [/"/, "string", "@pop"]],
    },
  };
  const NIX = {
    keywords: ["let", "in", "with", "rec", "inherit", "if", "then", "else", "assert", "or"],
    builtins: ["true", "false", "null", "import", "builtins", "map", "throw", "abort", "toString", "derivation"],
    tokenizer: {
      root: [
        [/#.*$/, "comment"],
        [/\/\*/, "comment", "@comment"],
        [/''/, "string", "@indented"],
        [/"/, "string", "@string"],
        [/https?:\/\/[^\s;]+/, "string"],
        [/<[\w.\-+\/]+>/, "string"],
        [/(\.{1,2}|~)?\/[\w.\-+]+(\/[\w.\-+]+)*/, "string"],
        [/[a-zA-Z_][\w'\-]*/, { cases: { "@keywords": "keyword", "@builtins": "type", "@default": "identifier" } }],
        [/\d+(\.\d+)?/, "number"],
        [/[+\-*!<>&|=?]+/, "operator"],
      ],
      comment: [[/[^*]+/, "comment"], [/\*\//, "comment", "@pop"], [/\*/, "comment"]],
      string: [[/\$\{/, "delimiter", "@interp"], [/[^\\"$]+/, "string"], [/\\./, "string.escape"], [/\$/, "string"], [/"/, "string", "@pop"]],
      indented: [[/\$\{/, "delimiter", "@interp"], [/'''|''\$|''\\./, "string.escape"], [/''/, "string", "@pop"], [/[^'$]+/, "string"], [/['$]/, "string"]],
      interp: [[/\}/, "delimiter", "@pop"], { include: "root" }],
    },
  };
  const LATEX = {
    tokenizer: {
      root: [
        [/%.*$/, "comment"],
        [/\\(begin|end)(?=\s*\{)/, "keyword", "@env"],
        [/\\[a-zA-Z@]+\*?/, "keyword"],
        [/\\./, "keyword"],
        [/\$\$/, "string", "@displaymath"],
        [/\$/, "string", "@math"],
        [/\\\[/, "string", "@displaybracket"],
        [/[&~^_]/, "operator"],
        [/\d+(\.\d+)?(pt|em|ex|cm|mm|in|bp|sp)?/, "number"],
      ],
      env: [[/\s*\{/, "delimiter"], [/[a-zA-Z*]+/, "type"], [/\}/, "delimiter", "@pop"]],
      math: [[/\$/, "string", "@pop"], [/\\[a-zA-Z]+/, "string.escape"], [/[^$\\]+/, "string"], [/\\./, "string"]],
      displaymath: [[/\$\$/, "string", "@pop"], [/\\[a-zA-Z]+/, "string.escape"], [/[^$\\]+/, "string"], [/./, "string"]],
      displaybracket: [[/\\\]/, "string", "@pop"], [/\\[a-zA-Z]+/, "string.escape"], [/[^\\]+/, "string"], [/\\./, "string"]],
    },
  };
  const TYPST = {
    tokenizer: {
      root: [
        [/\/\/.*$/, "comment"],
        [/\/\*/, "comment", "@comment"],
        [/^\s*=+\s.*$/, "type"],
        [/#(let|set|show|if|else|for|in|while|break|continue|return|import|include|context|none|auto|true|false)\b/, "keyword"],
        [/#[a-zA-Z_][\w-]*(\.[a-zA-Z_][\w-]*)*/, "type"],
        [/\$/, "string", "@math"],
        [/"/, "string", "@string"],
        [/`[^`]*`/, "string"],
        [/<[\w:.-]+>/, "tag"],
        [/@[\w:.-]+/, "tag"],
        [/\\./, "string.escape"],
      ],
      comment: [[/[^*/]+/, "comment"], [/\*\//, "comment", "@pop"], [/[*/]/, "comment"]],
      math: [[/\$/, "string", "@pop"], [/\\./, "string.escape"], [/[^$\\]+/, "string"]],
      string: [[/[^\\"]+/, "string"], [/\\./, "string.escape"], [/"/, "string", "@pop"]],
    },
  };
  const TOML = {
    tokenizer: {
      root: [
        [/#.*$/, "comment"],
        [/^\s*\[\[?[^\]]*\]\]?/, "type"],
        [/[A-Za-z0-9_.-]+(?=\s*=)/, "key"],
        [/"""/, "string", "@mlstring"],
        [/"([^"\\]|\\.)*"/, "string"],
        [/'[^']*'/, "string"],
        [/\b(true|false)\b/, "keyword"],
        [/\d{4}-\d{2}-\d{2}([T ][\d:.]+)?(Z|[+-]\d{2}:\d{2})?/, "number"],
        [/[+-]?(0x[0-9a-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?|inf|nan)/, "number"],
      ],
      mlstring: [[/"""/, "string", "@pop"], [/./, "string"]],
    },
  };

  function simpleGrammar({ keywords = [], types = [], line, block, strings = ['"'], ignoreCase = false, extra = [] }) {
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const root = [];
    if (block) root.push([new RegExp(esc(block[0])), "comment", "@comment"]);
    if (line) root.push([new RegExp(esc(line) + ".*$"), "comment"]);
    root.push(...extra);
    strings.forEach((q, i) => root.push([new RegExp(esc(q)), "string", "@str" + i]));
    root.push([/[A-Za-z_][\w]*[?!]?/, { cases: { "@keywords": "keyword", "@types": "type", "@default": "identifier" } }]);
    root.push([/0[xX][0-9a-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/, "number"]);
    const tokenizer = { root };
    if (block) tokenizer.comment = [[new RegExp(esc(block[1])), "comment", "@pop"], [/./, "comment"]];
    strings.forEach((q, i) => { tokenizer["str" + i] = [[new RegExp(esc(q)), "string", "@pop"], [/\\./, "string.escape"], [/./, "string"]]; });
    return { grammar: { ignoreCase, keywords, types, tokenizer }, conf: { comments: { ...(line ? { lineComment: line } : {}), ...(block ? { blockComment: block } : {}) }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, ...strings.filter((q) => q.length === 1).map((q) => ({ open: q, close: q }))] } };
  }

  const C_TYPES = ["void", "bool", "int", "uint", "float", "double", "char"];
  const SIMPLE = {
    diff: [{ extensions: [".diff", ".patch", ".rej"], aliases: ["Diff"] }, { strings: [], extra: [[/^(diff|index|similarity|dissimilarity|rename|copy|new file|deleted file|old mode|new mode|Binary files|Only in)\b.*$/, "keyword"], [/^(\+\+\+|---) .*$/, "keyword"], [/^@@.*?@@/, "type"], [/^\+.*$/, "inserted"], [/^-.*$/, "deleted"], [/^\\.*$/, "comment"], [/.+$/, ""]] }],
    "git-commit": [{ aliases: ["Git Commit Message"], filenames: ["COMMIT_EDITMSG", "MERGE_MSG", "TAG_EDITMSG", "git-rebase-todo"] }, { line: "#", strings: [], extra: [[/^(pick|p|reword|r|edit|e|squash|s|fixup|f|exec|x|break|b|drop|d|label|l|reset|t|merge|m|update-ref|u)(?= [0-9a-f]{4,})/, "keyword"], [/\b[0-9a-f]{7,40}\b/, "number"], [/.+$/, ""]] }],
    json5: [{ extensions: [".json5"], aliases: ["JSON5"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'"], extra: [[/[A-Za-z_$][\w$]*(?=\s*:)/, "attribute.name"]], keywords: ["true", "false", "null", "Infinity", "NaN"] }],
    jsonl: [{ extensions: [".jsonl", ".ndjson"], aliases: ["JSON Lines"] }, { strings: ['"'], extra: [[/"(?:[^"\\]|\\.)*"(?=\s*:)/, "attribute.name"]], keywords: ["true", "false", "null"] }],
    "go.mod": [{ aliases: ["Go Module"], filenames: ["go.mod", "go.work"] }, { line: "//", strings: ['"', "`"], extra: [[/v\d+\.\d+\.\d+[\w.+-]*/, "number"]], keywords: ["module", "go", "require", "replace", "exclude", "retract", "toolchain", "use", "godebug", "tool", "ignore"] }],
    v: [{ extensions: [".vsh", ".vv"], aliases: ["V"], filenames: ["v.mod"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'", "`"], extra: [[/[@]\w+|\$\w+/, "annotation"]], keywords: ["as", "asm", "assert", "atomic", "break", "const", "continue", "defer", "else", "enum", "false", "fn", "for", "go", "goto", "if", "import", "in", "interface", "is", "isreftype", "lock", "match", "module", "mut", "none", "or", "pub", "return", "rlock", "select", "shared", "sizeof", "spawn", "static", "struct", "true", "type", "typeof", "union", "unsafe", "volatile", "__offsetof", "nil"], types: ["bool", "string", "i8", "i16", "int", "i32", "i64", "u8", "u16", "u32", "u64", "f32", "f64", "rune", "voidptr", "byteptr", "charptr", "usize", "isize", "map", "chan", "thread", "IError", "Option", "Result"] }],
    lean4: [{ extensions: [".lean"], aliases: ["Lean 4", "Lean"] }, { line: "--", block: ["/-", "-/"], strings: ['"'], extra: [[/#\w+/, "keyword"], [/[@]\[[^\]]*\]/, "annotation"]], keywords: ["theorem", "lemma", "def", "abbrev", "example", "axiom", "inductive", "structure", "class", "instance", "where", "extends", "namespace", "section", "end", "open", "import", "variable", "universe", "fun", "λ", "let", "have", "show", "from", "by", "at", "do", "then", "else", "if", "match", "with", "for", "in", "return", "mut", "private", "protected", "noncomputable", "partial", "unsafe", "macro", "syntax", "deriving", "calc", "termination_by", "decreasing_by", "sorry", "rfl", "simp", "exact", "intro", "intros", "apply", "rw", "cases", "induction", "omega", "decide", "true", "false", "Type", "Prop", "Sort"], types: ["Nat", "Int", "Float", "String", "Char", "Bool", "List", "Array", "Option", "IO", "Unit", "Fin", "UInt8", "UInt32", "UInt64", "HashMap", "Except", "Id"] }],
    purescript: [{ extensions: [".purs"], aliases: ["PureScript"] }, { line: "--", block: ["{-", "-}"], strings: ['"""', '"', "'"], keywords: ["module", "where", "import", "as", "hiding", "data", "type", "newtype", "class", "instance", "derive", "foreign", "infix", "infixl", "infixr", "forall", "∀", "let", "in", "case", "of", "if", "then", "else", "do", "ado", "true", "false", "role", "nominal", "representational", "phantom"], types: ["Int", "Number", "String", "Char", "Boolean", "Array", "Maybe", "Either", "Effect", "Aff", "Unit", "Record", "List", "Tuple", "Map"] }],
    rescript: [{ extensions: [".res", ".resi"], aliases: ["ReScript"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "`"], extra: [[/[@]{1,2}[\w.]+/, "annotation"]], keywords: ["and", "as", "assert", "async", "await", "catch", "constraint", "else", "exception", "external", "false", "for", "if", "in", "include", "lazy", "let", "module", "mutable", "of", "open", "private", "rec", "switch", "true", "try", "type", "when", "while", "with", "dict"], types: ["int", "float", "string", "bool", "unit", "array", "list", "option", "result", "promise", "char", "bigint", "dict"] }],
    luau: [{ extensions: [".luau"], aliases: ["Luau"], filenames: [".luaurc"] }, { line: "--", block: ["--[[", "]]"], strings: ['"', "'", "`"], keywords: ["and", "break", "continue", "do", "else", "elseif", "end", "export", "false", "for", "function", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "type", "typeof", "until", "while", "self"], types: ["any", "nil", "boolean", "number", "string", "thread", "buffer", "vector", "unknown", "never", "table", "userdata", "Instance", "Vector3", "CFrame", "Color3", "Enum"] }],
    meson: [{ aliases: ["Meson"], filenames: ["meson.build", "meson.options", "meson_options.txt"] }, { line: "#", strings: ["'''", "'"], keywords: ["if", "elif", "else", "endif", "foreach", "endforeach", "break", "continue", "and", "or", "not", "in", "true", "false"], types: ["project", "executable", "library", "shared_library", "static_library", "both_libraries", "dependency", "subdir", "files", "include_directories", "declare_dependency", "configure_file", "custom_target", "run_target", "test", "benchmark", "install_headers", "install_data", "install_subdir", "find_program", "import", "get_option", "message", "warning", "error", "subproject", "meson", "build_machine", "host_machine", "target_machine", "summary", "set_variable", "get_variable", "environment", "generator", "add_project_arguments", "add_global_arguments", "join_paths", "run_command"] }],
    qml: [{ extensions: [".qml", ".qmltypes"], aliases: ["QML"], filenames: ["qmldir"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'", "`"], extra: [[/\b[A-Z]\w*(?=\s*\{)/, "type"], [/\b[a-z]\w*(?=\s*:)/, "attribute.name"]], keywords: ["import", "as", "property", "signal", "function", "readonly", "required", "default", "alias", "component", "enum", "pragma", "on", "if", "else", "for", "while", "do", "switch", "case", "break", "continue", "return", "var", "let", "const", "new", "this", "parent", "true", "false", "null", "undefined", "typeof", "instanceof", "in", "of", "try", "catch", "finally", "throw"], types: ["int", "real", "double", "bool", "string", "url", "color", "date", "point", "rect", "size", "list", "variant", "var", "Item", "Rectangle", "Text", "Image", "Window", "ApplicationWindow", "Column", "Row", "Button", "MouseArea", "ListView", "Repeater", "Component", "QtObject", "Timer", "Connections", "Loader"] }],
    gdscript: [{ extensions: [".gd"], aliases: ["GDScript"] }, { line: "#", strings: ['"""', '"', "'"], extra: [[/[@]\w+/, "annotation"], [/\$[\w/"]+|%\w+/, "variable"]], keywords: ["if", "elif", "else", "for", "while", "match", "when", "break", "continue", "pass", "return", "class", "class_name", "extends", "is", "in", "as", "self", "super", "signal", "func", "static", "const", "enum", "var", "await", "breakpoint", "preload", "yield", "assert", "and", "or", "not", "true", "false", "null", "PI", "TAU", "INF", "NAN", "void"], types: ["int", "float", "bool", "String", "StringName", "NodePath", "Vector2", "Vector2i", "Vector3", "Vector3i", "Vector4", "Color", "Rect2", "Transform2D", "Transform3D", "Basis", "Quaternion", "Array", "Dictionary", "Callable", "Signal", "Object", "Node", "Node2D", "Node3D", "Resource", "RefCounted", "PackedScene", "Variant", "PackedStringArray", "PackedByteArray", "PackedVector2Array", "CharacterBody2D", "CharacterBody3D", "Control", "Sprite2D", "Area2D", "RigidBody2D", "Input", "Engine"] }],
    wat: [{ extensions: [".wat", ".wast"], aliases: ["WebAssembly Text"] }, { line: ";;", block: ["(;", ";)"], strings: ['"'], extra: [[/\$[\w.!#$%&'*+\-/:<=>?@\\^`|~]+/, "variable"], [/\b(i32|i64|f32|f64|v128)\.[\w.]+/, "keyword"]], keywords: ["module", "func", "param", "result", "local", "global", "type", "import", "export", "memory", "table", "elem", "data", "start", "mut", "block", "loop", "if", "then", "else", "end", "br", "br_if", "br_table", "return", "call", "call_indirect", "drop", "select", "unreachable", "nop", "offset", "declare", "item", "ref", "rec", "struct", "array", "field", "sub", "final", "try_table", "throw", "tag", "assert_return", "assert_trap", "assert_invalid", "assert_malformed", "invoke", "register"], types: ["i32", "i64", "f32", "f64", "v128", "funcref", "externref", "anyref", "eqref", "i31ref", "structref", "arrayref", "nullref"] }],
    mojo: [{ extensions: [".mojo", ".🔥"], aliases: ["Mojo"] }, { line: "#", strings: ['"""', '"', "'"], keywords: ["def", "fn", "struct", "trait", "alias", "var", "let", "inout", "owned", "borrowed", "mut", "ref", "out", "read", "raises", "return", "if", "elif", "else", "for", "while", "in", "break", "continue", "pass", "import", "from", "as", "with", "try", "except", "finally", "raise", "class", "lambda", "and", "or", "not", "is", "None", "True", "False", "async", "await", "yield", "global", "comptime", "deinit"], types: ["Int", "UInt", "Int8", "Int16", "Int32", "Int64", "UInt8", "UInt16", "UInt32", "UInt64", "Float16", "Float32", "Float64", "Bool", "String", "StringLiteral", "List", "Dict", "Set", "Optional", "Tuple", "SIMD", "DType", "Self", "Pointer", "UnsafePointer", "Span", "Error"] }],
    ocaml: [{ extensions: [".ml", ".mli"], aliases: ["OCaml"] }, { block: ["(*", "*)"], keywords: ["and", "as", "assert", "begin", "class", "constraint", "do", "done", "downto", "else", "end", "exception", "external", "false", "for", "fun", "function", "functor", "if", "in", "include", "inherit", "initializer", "lazy", "let", "match", "method", "module", "mutable", "new", "nonrec", "object", "of", "open", "or", "private", "rec", "sig", "struct", "then", "to", "true", "try", "type", "val", "virtual", "when", "while", "with"], types: ["int", "float", "string", "bool", "unit", "list", "array", "option", "char", "bytes", "ref"] }],
    erlang: [{ extensions: [".erl", ".hrl", ".escript"], aliases: ["Erlang"], filenames: ["rebar.config"] }, { line: "%", strings: ['"', "'"], extra: [[/-[a-z_]+/, "keyword"], [/\?[A-Z_]\w*/, "variable"]], keywords: ["after", "and", "andalso", "band", "begin", "bnot", "bor", "bsl", "bsr", "bxor", "case", "catch", "cond", "div", "end", "fun", "if", "let", "not", "of", "or", "orelse", "receive", "rem", "try", "when", "xor", "maybe", "else"] }],
    elm: [{ extensions: [".elm"], aliases: ["Elm"] }, { line: "--", block: ["{-", "-}"], strings: ['"""', '"', "'"], keywords: ["module", "exposing", "import", "as", "type", "alias", "port", "if", "then", "else", "case", "of", "let", "in", "where", "infix"], types: ["Int", "Float", "String", "Bool", "Char", "List", "Maybe", "Result", "Cmd", "Sub", "Html", "Msg", "Model", "Never"] }],
    nim: [{ extensions: [".nim", ".nims", ".nimble"], aliases: ["Nim"] }, { line: "#", block: ["#[", "]#"], strings: ['"""', '"', "'"], keywords: ["addr", "and", "as", "asm", "bind", "block", "break", "case", "cast", "concept", "const", "continue", "converter", "defer", "discard", "distinct", "div", "do", "elif", "else", "end", "enum", "except", "export", "finally", "for", "from", "func", "if", "import", "in", "include", "interface", "is", "isnot", "iterator", "let", "macro", "method", "mixin", "mod", "nil", "not", "notin", "object", "of", "or", "out", "proc", "ptr", "raise", "ref", "return", "shl", "shr", "static", "template", "try", "tuple", "type", "using", "var", "when", "while", "xor", "yield", "true", "false"], types: ["int", "int8", "int16", "int32", "int64", "uint", "uint8", "float", "float32", "float64", "string", "bool", "char", "seq", "array", "set", "Table", "auto", "void"] }],
    odin: [{ extensions: [".odin"], aliases: ["Odin"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "`", "'"], extra: [[/#\w+/, "keyword"], [/[@]\(?\w*/, "annotation"]], keywords: ["package", "import", "proc", "struct", "enum", "union", "map", "bit_set", "bit_field", "dynamic", "distinct", "using", "when", "if", "else", "for", "in", "not_in", "do", "switch", "case", "fallthrough", "break", "continue", "return", "defer", "or_else", "or_return", "or_break", "or_continue", "foreign", "cast", "transmute", "auto_cast", "context", "nil", "true", "false", "where", "matrix"], types: ["int", "uint", "i8", "i16", "i32", "i64", "i128", "u8", "u16", "u32", "u64", "u128", "f16", "f32", "f64", "bool", "b8", "string", "cstring", "rune", "rawptr", "uintptr", "any", "typeid", "byte"] }],
    fortran: [{ extensions: [".f90", ".f95", ".f03", ".f08", ".f", ".for", ".f77", ".fpp"], aliases: ["Fortran"] }, { line: "!", strings: ['"', "'"], ignoreCase: true, keywords: ["program", "end", "module", "submodule", "use", "implicit", "none", "subroutine", "function", "call", "return", "if", "then", "else", "elseif", "endif", "do", "enddo", "while", "select", "case", "default", "contains", "interface", "type", "class", "allocate", "deallocate", "intent", "in", "out", "inout", "parameter", "dimension", "allocatable", "print", "write", "read", "open", "close", "stop", "pure", "elemental", "recursive", "result", "save", "target", "pointer", "public", "private", "only", "exit", "cycle", "where", "forall", "associate", "block", "concurrent", "go", "to"], types: ["integer", "real", "double", "precision", "complex", "logical", "character"] }],
    cmake: [{ extensions: [".cmake"], aliases: ["CMake"], filenames: ["CMakeLists.txt"] }, { line: "#", strings: ['"'], ignoreCase: true, extra: [[/\$\{[^}]*\}/, "variable"]], keywords: ["if", "elseif", "else", "endif", "foreach", "endforeach", "while", "endwhile", "function", "endfunction", "macro", "endmacro", "set", "unset", "project", "cmake_minimum_required", "add_executable", "add_library", "target_link_libraries", "target_include_directories", "target_compile_options", "target_compile_definitions", "target_sources", "find_package", "include", "option", "message", "install", "add_subdirectory", "list", "string", "file", "return", "add_custom_command", "add_custom_target", "add_test", "enable_testing", "configure_file", "set_target_properties", "fetchcontent_declare", "fetchcontent_makeavailable"] }],
    makefile: [{ extensions: [".mk", ".mak"], aliases: ["Makefile"], filenames: ["Makefile", "makefile", "GNUmakefile"] }, { line: "#", strings: [], extra: [[/^[\w.\-/% ]+(?=:(?!=))/, "type"], [/\$[({][^)}]*[)}]|\$[@<^+*%?]/, "variable"]], keywords: ["ifeq", "ifneq", "ifdef", "ifndef", "else", "endif", "include", "define", "endef", "export", "unexport", "override", "vpath", "PHONY"] }],
    glsl: [{ extensions: [".glsl", ".vert", ".frag", ".geom", ".comp", ".tesc", ".tese", ".vs", ".fs", ".rgen", ".rchit", ".rmiss"], aliases: ["GLSL"] }, { line: "//", block: ["/*", "*/"], extra: [[/#\s*\w+/, "keyword"]], keywords: ["attribute", "const", "uniform", "varying", "layout", "centroid", "flat", "smooth", "noperspective", "break", "continue", "do", "for", "while", "switch", "case", "default", "if", "else", "in", "out", "inout", "return", "discard", "struct", "precision", "highp", "mediump", "lowp", "invariant", "buffer", "shared", "coherent", "volatile", "restrict", "readonly", "writeonly", "true", "false"], types: [...C_TYPES, "mat2", "mat3", "mat4", "vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4", "bvec2", "bvec3", "bvec4", "dvec2", "dvec3", "dvec4", "sampler2D", "sampler3D", "samplerCube", "sampler2DArray", "image2D"] }],
    hlsl: [{ extensions: [".hlsl", ".hlsli", ".fx", ".fxh"], aliases: ["HLSL"] }, { line: "//", block: ["/*", "*/"], extra: [[/#\s*\w+/, "keyword"]], keywords: ["cbuffer", "tbuffer", "struct", "register", "packoffset", "static", "const", "uniform", "in", "out", "inout", "return", "if", "else", "for", "while", "do", "switch", "case", "default", "break", "continue", "discard", "true", "false", "groupshared", "numthreads"], types: [...C_TYPES, "half", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "int2", "int3", "int4", "uint2", "uint3", "uint4", "Texture2D", "Texture3D", "TextureCube", "SamplerState", "RWTexture2D", "StructuredBuffer", "RWStructuredBuffer", "ByteAddressBuffer"] }],
    vhdl: [{ extensions: [".vhd", ".vhdl"], aliases: ["VHDL"] }, { line: "--", strings: ['"'], ignoreCase: true, keywords: ["abs", "access", "after", "alias", "all", "and", "architecture", "array", "assert", "attribute", "begin", "block", "body", "buffer", "bus", "case", "component", "configuration", "constant", "downto", "else", "elsif", "end", "entity", "exit", "file", "for", "function", "generate", "generic", "if", "impure", "in", "inout", "is", "label", "library", "loop", "map", "mod", "nand", "new", "next", "nor", "not", "null", "of", "on", "open", "or", "others", "out", "package", "port", "procedure", "process", "pure", "range", "record", "rem", "report", "return", "rol", "ror", "select", "severity", "signal", "shared", "sla", "sll", "sra", "srl", "subtype", "then", "to", "type", "until", "use", "variable", "wait", "when", "while", "with", "xnor", "xor"], types: ["std_logic", "std_logic_vector", "std_ulogic", "integer", "natural", "positive", "boolean", "bit", "bit_vector", "unsigned", "signed", "real", "time", "string", "character"] }],
    d: [{ extensions: [".d", ".di"], aliases: ["D"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "`", "'"], keywords: ["abstract", "alias", "align", "asm", "assert", "auto", "body", "break", "case", "cast", "catch", "class", "const", "continue", "debug", "default", "delegate", "delete", "deprecated", "do", "else", "enum", "export", "extern", "false", "final", "finally", "for", "foreach", "foreach_reverse", "function", "goto", "if", "immutable", "import", "in", "inout", "interface", "invariant", "is", "lazy", "mixin", "module", "new", "nothrow", "null", "out", "override", "package", "pragma", "private", "protected", "public", "pure", "ref", "return", "scope", "shared", "static", "struct", "super", "switch", "synchronized", "template", "this", "throw", "true", "try", "typeof", "union", "unittest", "version", "while", "with"], types: [...C_TYPES, "long", "ulong", "byte", "ubyte", "short", "ushort", "real", "wchar", "dchar", "string", "size_t"] }],
    crystal: [{ extensions: [".cr"], aliases: ["Crystal"] }, { line: "#", strings: ['"'], extra: [[/:[a-z_]\w*/, "string"], [/@\w+/, "variable"]], keywords: ["abstract", "alias", "annotation", "as", "begin", "case", "class", "def", "do", "else", "elsif", "end", "ensure", "enum", "extend", "for", "fun", "if", "in", "include", "lib", "macro", "module", "next", "nil", "of", "out", "private", "protected", "require", "rescue", "return", "select", "self", "struct", "super", "then", "true", "false", "type", "typeof", "union", "unless", "until", "when", "while", "with", "yield", "property", "getter", "setter"], types: ["Int32", "Int64", "UInt8", "Float64", "String", "Bool", "Array", "Hash", "Nil", "Char", "Symbol", "Tuple", "NamedTuple", "Proc"] }],
    ada: [{ extensions: [".adb", ".ads", ".ada"], aliases: ["Ada"] }, { line: "--", strings: ['"'], ignoreCase: true, keywords: ["abort", "abs", "abstract", "accept", "access", "aliased", "all", "and", "array", "at", "begin", "body", "case", "constant", "declare", "delay", "delta", "digits", "do", "else", "elsif", "end", "entry", "exception", "exit", "for", "function", "generic", "goto", "if", "in", "interface", "is", "limited", "loop", "mod", "new", "not", "null", "of", "or", "others", "out", "overriding", "package", "pragma", "private", "procedure", "protected", "raise", "range", "record", "rem", "renames", "requeue", "return", "reverse", "select", "separate", "some", "subtype", "synchronized", "tagged", "task", "terminate", "then", "type", "until", "use", "when", "while", "with", "xor"], types: ["Integer", "Natural", "Positive", "Float", "Boolean", "Character", "String", "Duration"] }],
    asm: [{ extensions: [".asm", ".s", ".nasm", ".inc"], aliases: ["Assembly"] }, { strings: ['"', "'"], ignoreCase: true, extra: [[/[;#].*$/, "comment"], [/^\s*[\w.$]+:/, "type"], [/\.[a-z]\w*/, "keyword"], [/%?\b([re]?[abcd]x|[re]?[sd]i|[re]?[sb]p|r\d+[dwb]?|[abcd][lh]|[xw]\d+|sp|lr|pc|xmm\d+|ymm\d+)\b/, "variable"]], keywords: ["mov", "movzx", "movsx", "add", "sub", "mul", "imul", "div", "idiv", "jmp", "je", "jne", "jz", "jnz", "jg", "jl", "jge", "jle", "call", "ret", "push", "pop", "cmp", "test", "lea", "and", "or", "xor", "not", "shl", "shr", "sar", "inc", "dec", "int", "syscall", "nop", "ldr", "str", "b", "bl", "bx", "beq", "bne", "cbz", "cbnz", "blr", "adr", "svc", "section", "global", "extern", "db", "dw", "dd", "dq", "resb", "equ", "times"] }],
    prisma: [{ extensions: [".prisma"], aliases: ["Prisma"] }, { line: "//", extra: [[/[@][@]?\w+(\.\w+)?/, "annotation"]], keywords: ["model", "enum", "datasource", "generator", "type", "view"], types: ["String", "Int", "Float", "Boolean", "DateTime", "Json", "Bytes", "Decimal", "BigInt", "Unsupported"] }],
    vim: [{ extensions: [".vim", ".vimrc"], aliases: ["Vim script"], filenames: [".vimrc", "_vimrc"] }, { strings: ["'"], extra: [[/^\s*".*$/, "comment"], [/[gslabvw]:\w+/, "variable"]], keywords: ["function", "endfunction", "def", "enddef", "if", "elseif", "else", "endif", "for", "endfor", "while", "endwhile", "try", "catch", "finally", "endtry", "let", "unlet", "const", "var", "set", "setlocal", "call", "return", "execute", "augroup", "autocmd", "command", "nnoremap", "noremap", "inoremap", "vnoremap", "xnoremap", "map", "nmap", "imap", "vmap", "source", "syntax", "highlight", "echo", "echom", "vim9script", "import", "export"] }],
    just: [{ extensions: [".just"], aliases: ["Just"], filenames: ["justfile", "Justfile", ".justfile"] }, { line: "#", strings: ['"', "'"], extra: [[/^@?[\w-]+(?=[^:=\n]*:(?!=))/, "type"], [/\{\{[^}]*\}\}/, "variable"]], keywords: ["alias", "export", "set", "import", "mod", "if", "else", "true", "false"] }],
    starlark: [{ extensions: [".bzl", ".star", ".bazel"], aliases: ["Starlark"], filenames: ["BUILD", "WORKSPACE", "MODULE.bazel", "BUILD.bazel", "WORKSPACE.bazel", "Tiltfile"] }, { line: "#", strings: ['"""', "'''", '"', "'"], keywords: ["def", "if", "elif", "else", "for", "in", "return", "load", "and", "or", "not", "pass", "break", "continue", "lambda", "True", "False", "None"], types: ["cc_library", "cc_binary", "cc_test", "py_library", "py_binary", "py_test", "java_library", "java_binary", "genrule", "filegroup", "glob", "select", "package", "exports_files", "bazel_dep", "module", "use_repo", "use_extension"] }],
    groovy: [{ extensions: [".groovy", ".gradle", ".gvy", ".gy", ".gsh"], aliases: ["Groovy"], filenames: ["Jenkinsfile"] }, { line: "//", block: ["/*", "*/"], strings: ['"""', "'''", '"', "'"], keywords: ["abstract", "as", "assert", "break", "case", "catch", "class", "const", "continue", "def", "default", "do", "else", "enum", "extends", "final", "finally", "for", "goto", "if", "implements", "import", "in", "instanceof", "interface", "new", "package", "private", "protected", "public", "return", "static", "super", "switch", "this", "throw", "throws", "trait", "try", "var", "while", "true", "false", "null"], types: ["int", "long", "boolean", "double", "float", "char", "byte", "short", "void", "String", "List", "Map", "Object"] }],
    commonlisp: [{ extensions: [".lisp", ".cl", ".lsp", ".asd"], aliases: ["Common Lisp"] }, { line: ";", block: ["#|", "|#"], extra: [[/:[\w-]+/, "string"]], keywords: ["defun", "defmacro", "defvar", "defparameter", "defconstant", "defclass", "defmethod", "defgeneric", "defpackage", "in-package", "lambda", "let", "let*", "flet", "labels", "if", "when", "unless", "cond", "case", "loop", "do", "dolist", "dotimes", "progn", "setf", "setq", "quote", "function", "return", "return-from", "block", "handler-case", "unwind-protect", "nil", "t"] }],
    elisp: [{ extensions: [".el"], aliases: ["Emacs Lisp"], filenames: [".emacs", "_emacs"] }, { line: ";", extra: [[/:[\w-]+/, "string"]], keywords: ["defun", "defmacro", "defvar", "defcustom", "defconst", "defgroup", "lambda", "let", "let*", "if", "when", "unless", "cond", "progn", "setq", "setq-default", "require", "provide", "interactive", "use-package", "add-hook", "nil", "t"] }],
    prolog: [{ extensions: [".pro", ".prolog"], aliases: ["Prolog"] }, { line: "%", block: ["/*", "*/"], strings: ['"', "'"], extra: [[/[A-Z_]\w*/, "variable"], [/:-|-->/, "keyword"]], keywords: ["is", "not", "true", "fail", "false", "assert", "asserta", "assertz", "retract", "findall", "bagof", "setof", "member", "append", "length", "format", "write", "nl", "halt", "module", "use_module", "dynamic"] }],
    cobol: [{ extensions: [".cob", ".cbl", ".cpy", ".cobol"], aliases: ["COBOL"] }, { strings: ['"', "'"], ignoreCase: true, extra: [[/^.{6}\*.*$/, "comment"], [/\*>.*$/, "comment"]], keywords: ["identification", "division", "program-id", "environment", "data", "procedure", "working-storage", "section", "file", "fd", "pic", "picture", "value", "move", "to", "display", "accept", "perform", "until", "varying", "from", "by", "if", "else", "end-if", "evaluate", "when", "end-evaluate", "compute", "add", "subtract", "multiply", "divide", "giving", "stop", "run", "call", "using", "goback", "open", "close", "read", "write", "end-perform", "copy"] }],
    haxe: [{ extensions: [".hx", ".hxml"], aliases: ["Haxe"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'"], keywords: ["abstract", "break", "case", "cast", "catch", "class", "continue", "default", "do", "dynamic", "else", "enum", "extends", "extern", "false", "final", "for", "function", "if", "implements", "import", "in", "inline", "interface", "macro", "new", "null", "override", "package", "private", "public", "return", "static", "switch", "this", "throw", "true", "try", "typedef", "untyped", "using", "var", "while"], types: ["Int", "Float", "String", "Bool", "Void", "Dynamic", "Array", "Map", "Null"] }],
    vala: [{ extensions: [".vala", ".vapi"], aliases: ["Vala"] }, { line: "//", block: ["/*", "*/"], strings: ['"""', '"', "'"], keywords: ["abstract", "as", "async", "base", "break", "case", "catch", "class", "const", "construct", "continue", "default", "delegate", "delete", "do", "dynamic", "else", "enum", "errordomain", "extern", "false", "finally", "for", "foreach", "get", "if", "in", "interface", "internal", "is", "lock", "namespace", "new", "null", "out", "override", "owned", "private", "protected", "public", "ref", "return", "set", "signal", "sizeof", "static", "struct", "switch", "this", "throw", "throws", "true", "try", "typeof", "unowned", "using", "var", "virtual", "void", "weak", "while", "yield"], types: ["int", "uint", "bool", "char", "string", "double", "float", "long", "int64", "uint8"] }],
    raku: [{ extensions: [".raku", ".rakumod", ".rakutest", ".p6", ".pm6"], aliases: ["Raku"] }, { line: "#", strings: ['"', "'"], extra: [[/[$@%&][\w:-]+/, "variable"]], keywords: ["my", "our", "has", "sub", "method", "class", "role", "grammar", "token", "rule", "regex", "module", "unit", "use", "need", "if", "elsif", "else", "unless", "given", "when", "default", "for", "loop", "while", "until", "repeat", "return", "say", "print", "put", "is", "does", "but", "multi", "proto", "only", "self", "True", "False", "Nil"], types: ["Int", "Str", "Num", "Rat", "Bool", "Array", "Hash", "List", "Any", "Mu"] }],
    awk: [{ extensions: [".awk"], aliases: ["AWK"] }, { line: "#", extra: [[/\$\d+|\$NF/, "variable"], [/\b(BEGIN|END|NR|NF|FS|OFS|RS|ORS|FILENAME)\b/, "type"]], keywords: ["if", "else", "while", "for", "do", "break", "continue", "next", "nextfile", "exit", "return", "delete", "function", "func", "getline", "print", "printf", "in"] }],
    hare: [{ extensions: [".ha"], aliases: ["Hare"] }, { line: "//", strings: ['"', "`", "'"], keywords: ["abort", "align", "alloc", "append", "as", "assert", "break", "case", "const", "continue", "def", "defer", "delete", "else", "enum", "export", "false", "fn", "for", "free", "if", "insert", "is", "len", "let", "match", "null", "offset", "return", "size", "static", "struct", "switch", "true", "type", "union", "use", "vaarg", "vaend", "vastart", "yield"], types: ["int", "uint", "i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64", "f32", "f64", "bool", "str", "rune", "void", "size", "uintptr", "nullable"] }],
    roc: [{ extensions: [".roc"], aliases: ["Roc"] }, { line: "#", strings: ['"""', '"', "'"], keywords: ["app", "platform", "package", "module", "imports", "import", "exposes", "exposing", "provides", "requires", "packages", "as", "if", "then", "else", "when", "is", "expect", "dbg", "crash", "Bool", "Ok", "Err"], types: ["Str", "U8", "U32", "U64", "I64", "F64", "Dec", "List", "Dict", "Set", "Result", "Task"] }],
    jsonnet: [{ extensions: [".jsonnet", ".libsonnet"], aliases: ["Jsonnet"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'"], extra: [[/#.*$/, "comment"]], keywords: ["assert", "else", "error", "false", "for", "function", "if", "import", "importstr", "importbin", "in", "local", "null", "tailstrict", "then", "self", "super", "true"], types: ["std"] }],
    cue: [{ extensions: [".cue"], aliases: ["CUE"] }, { line: "//", strings: ['"""', '"'], keywords: ["package", "import", "for", "in", "if", "let", "true", "false", "null"], types: ["string", "int", "float", "bool", "bytes", "number", "struct", "list", "_", "top", "bottom"] }],
    kdl: [{ extensions: [".kdl"], aliases: ["KDL"] }, { line: "//", block: ["/*", "*/"], extra: [[/\/-/, "comment"], [/\b[\w-]+(?==)/, "attribute.name"]], keywords: ["true", "false", "null", "#true", "#false", "#null"] }],
    pkl: [{ extensions: [".pkl", ".pcf"], aliases: ["Pkl"], filenames: ["PklProject"] }, { line: "//", block: ["/*", "*/"], extra: [[/[@]\w+/, "annotation"]], keywords: ["abstract", "amends", "as", "class", "else", "extends", "external", "false", "for", "function", "hidden", "if", "import", "in", "is", "let", "local", "module", "new", "nothing", "null", "open", "out", "outer", "this", "throw", "trace", "true", "typealias", "when", "const", "fixed"], types: ["String", "Int", "Float", "Boolean", "Duration", "DataSize", "Listing", "Mapping", "Dynamic", "List", "Map", "Set"] }],
    dhall: [{ extensions: [".dhall"], aliases: ["Dhall"] }, { line: "--", block: ["{-", "-}"], strings: ["''", '"'], keywords: ["let", "in", "if", "then", "else", "as", "using", "merge", "missing", "with", "forall", "toMap", "assert", "True", "False"], types: ["Bool", "Natural", "Integer", "Double", "Text", "List", "Optional", "Type", "Kind", "Sort"] }],
    thrift: [{ extensions: [".thrift"], aliases: ["Thrift"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'"], extra: [[/#.*$/, "comment"]], keywords: ["namespace", "include", "cpp_include", "typedef", "enum", "struct", "union", "exception", "service", "extends", "required", "optional", "oneway", "throws", "const"], types: ["bool", "byte", "i8", "i16", "i32", "i64", "double", "string", "binary", "map", "list", "set", "void"] }],
    capnp: [{ extensions: [".capnp"], aliases: ["Cap'n Proto"] }, { line: "#", extra: [[/[@]0x[0-9a-fA-F]+|[@]\d+/, "annotation"]], keywords: ["struct", "enum", "union", "group", "interface", "const", "annotation", "using", "import", "extends"], types: ["Void", "Bool", "Int8", "Int16", "Int32", "Int64", "UInt8", "UInt16", "UInt32", "UInt64", "Float32", "Float64", "Text", "Data", "List", "AnyPointer"] }],
    jinja: [{ extensions: [".j2", ".jinja", ".jinja2"], aliases: ["Jinja"] }, { strings: [], extra: [[/\{#[\s\S]*?#\}/, "comment"], [/\{%-?|-?%\}|\{\{-?|-?\}\}/, "delimiter"]], keywords: ["if", "elif", "else", "endif", "for", "endfor", "in", "block", "endblock", "extends", "include", "import", "from", "macro", "endmacro", "set", "with", "endwith", "filter", "endfilter", "raw", "endraw", "not", "and", "or", "is", "true", "false", "none"] }],
    dot: [{ extensions: [".dot", ".gv"], aliases: ["Graphviz DOT"] }, { line: "//", block: ["/*", "*/"], extra: [[/#.*$/, "comment"], [/->|--/, "operator"]], ignoreCase: true, keywords: ["graph", "digraph", "subgraph", "node", "edge", "strict"], types: ["label", "shape", "color", "style", "rankdir", "fontname", "fontsize", "fillcolor", "penwidth", "arrowhead", "rank", "splines"] }],
    mermaid: [{ extensions: [".mmd", ".mermaid"], aliases: ["Mermaid"] }, { strings: ['"'], extra: [[/%%.*$/, "comment"], [/-->|---|==>|-\.->|->>|-->>|--x|--o/, "operator"]], keywords: ["graph", "flowchart", "sequenceDiagram", "classDiagram", "stateDiagram", "stateDiagram-v2", "erDiagram", "gantt", "pie", "journey", "gitGraph", "mindmap", "timeline", "quadrantChart", "sankey-beta", "xychart-beta", "block-beta", "subgraph", "end", "participant", "actor", "loop", "alt", "else", "opt", "par", "note", "class", "state", "section", "title", "TD", "TB", "LR", "RL", "BT"] }],
    plantuml: [{ extensions: [".puml", ".plantuml", ".pu", ".iuml"], aliases: ["PlantUML"] }, { strings: ['"'], extra: [[/'.*$/, "comment"], [/@(start|end)\w+/, "keyword"], [/-+>|<-+|\.\.>|--|\.\./, "operator"]], keywords: ["actor", "participant", "boundary", "control", "entity", "database", "collections", "queue", "class", "interface", "abstract", "enum", "package", "namespace", "component", "node", "usecase", "state", "activity", "start", "stop", "if", "then", "else", "endif", "while", "endwhile", "repeat", "note", "end", "as", "title", "skinparam", "left", "right", "of", "over", "alt", "loop", "group", "autonumber"] }],
    asciidoc: [{ extensions: [".adoc", ".asciidoc", ".asc"], aliases: ["AsciiDoc"] }, { strings: [], extra: [[/^\/\/.*$/, "comment"], [/^=+\s.*$/, "keyword"], [/^\.[^\s.].*$/, "type"], [/\*[^*\n]+\*/, "strong"], [/_[^_\n]+_/, "emphasis"], [/`[^`\n]+`/, "string"], [/https?:\/\/\S+/, "string"], [/^\[.*\]$/, "annotation"]], keywords: [] }],
    org: [{ extensions: [".org"], aliases: ["Org"] }, { strings: [], extra: [[/^#\+\w+:?.*$/, "comment"], [/^\*+\s.*$/, "keyword"], [/\b(TODO|DONE|NEXT|WAIT)\b/, "type"], [/\[\[[^\]]*\](\[[^\]]*\])?\]/, "string"], [/=[^=\n]+=|~[^~\n]+~/, "string"]], keywords: [] }],
    fish: [{ extensions: [".fish"], aliases: ["Fish"] }, { line: "#", strings: ['"', "'"], extra: [[/\$\w+/, "variable"]], keywords: ["function", "end", "if", "else", "switch", "case", "for", "in", "while", "begin", "and", "or", "not", "return", "break", "continue", "set", "set_color", "echo", "test", "contains", "status", "string", "math", "source", "alias", "abbr", "argparse", "builtin", "command", "functions", "emit"] }],
    nushell: [{ extensions: [".nu"], aliases: ["Nushell"] }, { line: "#", strings: ['"', "'", "`"], extra: [[/\$[\w.-]+/, "variable"]], keywords: ["def", "def-env", "export", "extern", "let", "let-env", "mut", "const", "if", "else", "match", "for", "in", "while", "loop", "break", "continue", "return", "use", "module", "alias", "source", "overlay", "try", "catch", "where", "each", "true", "false", "null"], types: ["int", "float", "string", "bool", "list", "record", "table", "path", "duration", "filesize", "datetime", "any", "nothing"] }],
    gherkin: [{ extensions: [".feature"], aliases: ["Gherkin"] }, { line: "#", strings: ['"""', '"'], extra: [[/^\s*@\S+/, "annotation"], [/<[^>]+>/, "variable"], [/^\s*\|/, "delimiter"]], keywords: ["Feature", "Background", "Scenario", "Outline", "Examples", "Rule", "Given", "When", "Then", "And", "But", "Example", "Scenarios"] }],
    dotenv: [{ extensions: [".env"], aliases: ["Environment"], filenames: [".env", ".env.local", ".env.development", ".env.production", ".env.test", ".env.example"] }, { line: "#", strings: ['"', "'"], extra: [[/^\s*(export\s+)?[A-Za-z_][\w.]*(?==)/, "variable"], [/\$\{?\w+\}?/, "variable"]], keywords: ["export"] }],
    c3: [{ extensions: [".c3", ".c3i", ".c3t"], aliases: ["C3"] }, { line: "//", block: ["/*", "*/"], strings: ['"', "'", "`"], extra: [[/[@$#]\w+/, "annotation"]], keywords: ["alias", "assert", "asm", "bitstruct", "break", "case", "catch", "const", "continue", "def", "default", "defer", "distinct", "do", "else", "enum", "extern", "fault", "faultdef", "for", "foreach", "foreach_r", "fn", "if", "import", "inline", "interface", "macro", "module", "nextcase", "null", "return", "static", "struct", "switch", "tlocal", "try", "typedef", "union", "var", "while", "true", "false"], types: ["void", "bool", "char", "ichar", "short", "ushort", "int", "uint", "long", "ulong", "int128", "uint128", "iptr", "uptr", "isz", "usz", "float", "double", "float16", "bfloat16", "String", "ZString", "any", "typeid", "anyfault"] }],
    move: [{ extensions: [".move"], aliases: ["Move"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], extra: [[/#\[[^\]]*\]/, "annotation"], [/[@]0x[0-9a-fA-F]+|[@]\w+/, "number"]], keywords: ["abort", "acquires", "as", "break", "const", "continue", "copy", "else", "entry", "enum", "false", "friend", "fun", "has", "if", "inline", "let", "loop", "match", "module", "move", "mut", "native", "public", "return", "script", "spec", "struct", "true", "use", "while", "phantom", "package"], types: ["u8", "u16", "u32", "u64", "u128", "u256", "bool", "address", "signer", "vector", "key", "store", "drop"] }],
    wgsl: [{ extensions: [".wgsl"], aliases: ["WGSL"] }, { line: "//", block: ["/*", "*/"], strings: [], extra: [[/[@]\w+/, "annotation"]], keywords: ["alias", "break", "case", "const", "const_assert", "continue", "continuing", "default", "diagnostic", "discard", "else", "enable", "false", "fn", "for", "if", "let", "loop", "override", "requires", "return", "struct", "switch", "true", "var", "while"], types: ["bool", "f16", "f32", "i32", "u32", "vec2", "vec3", "vec4", "vec2f", "vec3f", "vec4f", "vec2i", "vec3i", "vec4i", "vec2u", "vec3u", "vec4u", "mat2x2", "mat3x3", "mat4x4", "mat4x4f", "array", "atomic", "ptr", "sampler", "texture_2d", "texture_3d", "texture_cube", "texture_storage_2d", "function", "private", "workgroup", "uniform", "storage", "read", "write", "read_write"] }],
    cairo: [{ extensions: [".cairo"], aliases: ["Cairo"] }, { line: "//", strings: ['"', "'"], extra: [[/#\[[^\]]*\]/, "annotation"]], keywords: ["as", "break", "const", "continue", "else", "enum", "extern", "false", "fn", "if", "impl", "implicits", "let", "loop", "match", "mod", "mut", "nopanic", "of", "pub", "ref", "return", "self", "struct", "trait", "true", "type", "use", "while", "func", "end", "tempvar", "local", "from", "import", "with_attr", "assert", "felt"], types: ["felt252", "u8", "u16", "u32", "u64", "u128", "u256", "usize", "i8", "i16", "i32", "i64", "i128", "bool", "ByteArray", "Array", "Span", "Option", "Result", "ContractAddress", "Self"] }],
    moonbit: [{ extensions: [".mbt", ".mbti"], aliases: ["MoonBit"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["fn", "let", "mut", "struct", "enum", "trait", "impl", "type", "pub", "priv", "match", "if", "else", "while", "for", "in", "loop", "return", "break", "continue", "test", "guard", "raise", "try", "catch", "async", "typealias", "derive", "with", "import", "package", "true", "false"] }],
    templ: [{ extensions: [".templ"], aliases: ["templ"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["package", "import", "templ", "func", "css", "script", "if", "else", "for", "range", "switch", "case", "default", "return", "var", "const", "type", "struct", "nil", "true", "false"] }],
    typespec: [{ extensions: [".tsp"], aliases: ["TypeSpec"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["import", "using", "namespace", "model", "op", "interface", "union", "enum", "scalar", "alias", "is", "extends", "dec", "fn", "extern", "valueof", "typeof", "const", "true", "false", "void", "never", "unknown", "null"] }],
    wit: [{ extensions: [".wit"], aliases: ["WIT"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["package", "world", "interface", "use", "import", "export", "include", "func", "record", "variant", "enum", "flags", "resource", "type", "static", "constructor", "with", "as", "own", "borrow"] }],
    vyper: [{ extensions: [".vy", ".vyi"], aliases: ["Vyper"] }, { line: "#", strings: ['"'], keywords: ["def", "event", "struct", "interface", "flag", "enum", "if", "elif", "else", "for", "in", "return", "pass", "break", "continue", "assert", "raise", "log", "import", "from", "as", "implements", "uses", "initializes", "exports", "public", "external", "internal", "view", "pure", "payable", "nonpayable", "constant", "immutable", "indexed", "True", "False", "self"] }],
    clarity: [{ extensions: [".clar"], aliases: ["Clarity"] }, { line: ";;", strings: ['"'], keywords: ["define-public", "define-private", "define-read-only", "define-constant", "define-data-var", "define-map", "define-trait", "impl-trait", "use-trait", "let", "begin", "if", "match", "asserts!", "unwrap!", "unwrap-panic", "ok", "err", "some", "none", "true", "false"] }],
    cadence: [{ extensions: [".cdc"], aliases: ["Cadence"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["access", "all", "self", "contract", "resource", "struct", "event", "entitlement", "attachment", "fun", "let", "var", "if", "else", "while", "for", "in", "return", "break", "continue", "import", "from", "transaction", "prepare", "execute", "pre", "post", "create", "destroy", "emit", "as", "nil", "true", "false"] }],
    ballerina: [{ extensions: [".bal"], aliases: ["Ballerina"] }, { line: "//", strings: ['"'], keywords: ["import", "public", "function", "service", "resource", "remote", "isolated", "type", "record", "object", "class", "returns", "return", "if", "else", "foreach", "in", "while", "match", "check", "checkpanic", "error", "var", "final", "const", "worker", "transaction", "from", "select", "where", "let", "true", "false", "nil"] }],
    chapel: [{ extensions: [".chpl"], aliases: ["Chapel"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["proc", "iter", "var", "const", "param", "type", "record", "class", "module", "use", "import", "if", "then", "else", "for", "forall", "coforall", "foreach", "while", "do", "in", "return", "yield", "begin", "cobegin", "sync", "on", "with", "where", "true", "false", "nil", "new", "ref", "inout", "out", "override", "config", "export", "extern", "private", "public"] }],
    imba: [{ extensions: [".imba"], aliases: ["Imba"] }, { line: "#", strings: ['"'], keywords: ["def", "let", "const", "if", "elif", "else", "unless", "for", "of", "in", "while", "return", "class", "tag", "extend", "import", "export", "from", "new", "self", "super", "do", "await", "true", "false", "null", "undefined", "prop", "attr", "get", "set", "static"] }],
    marko: [{ extensions: [".marko"], aliases: ["Marko"] }, { line: "//", block: ["<!--", "-->"], strings: ['"'], keywords: ["import", "export", "static", "class", "let", "const", "if", "else", "for", "of", "in", "await", "return", "true", "false"] }],
    gdshader: [{ extensions: [".gdshader", ".gdshaderinc"], aliases: ["Godot Shader"] }, { line: "//", block: ["/*", "*/"], strings: ['"'], keywords: ["shader_type", "render_mode", "uniform", "varying", "const", "struct", "void", "if", "else", "for", "while", "do", "switch", "case", "default", "break", "continue", "return", "discard", "in", "out", "inout", "true", "false"] }],
    ignore: [{ extensions: [".gitignore", ".dockerignore"], aliases: ["Ignore"], filenames: [".gitignore", ".dockerignore", ".npmignore", ".prettierignore", ".eslintignore", ".gitattributes", ".hgignore", ".vscodeignore", ".helmignore"] }, { line: "#", strings: [], extra: [[/^!/, "keyword"], [/\*\*?|\?/, "operator"]], keywords: [] }],
  };

  function registerSimple(known) {
    for (const [id, [info, spec]] of Object.entries(SIMPLE)) {
      if (known.has(id)) continue;
      try {
        monaco.languages.register({ id, ...info });
        monaco.languages.onLanguage(id, () => {
          try {
            const { grammar, conf } = simpleGrammar(spec);
            monaco.languages.setMonarchTokensProvider(id, grammar);
            monaco.languages.setLanguageConfiguration(id, conf);
          } catch (e) {
            console.warn("Cooper could not set up " + id + ":", e);
          }
        });
      } catch (e) {
        console.warn("Cooper could not set up " + id + ":", e);
      }
    }
  }

  const JSONC_FILES = ["*.jsonc", "*.code-workspace", "**/tsconfig*.json", "**/jsconfig*.json", "**/.vscode/*.json", "**/.devcontainer/*.json", "**/.devcontainer.json", "**/devcontainer.json", "**/.eslintrc.json", "**/.eslintrc", "**/.babelrc", "**/.babelrc.json", "**/.swcrc", "**/tslint.json", "**/api-extractor.json", "**/typedoc.json", "**/.jshintrc", "**/.jscsrc", "**/language-configuration.json", "**/*.tmLanguage.json", "**/argv.json", "**/keybindings.json", "**/snippets.json", "**/*.code-snippets", "**/settings.json", "**/launch.json", "**/tasks.json", "**/extensions.json"];

  function allowJsonComments() {
    const json = window.monaco?.json?.jsonDefaults || window.monaco?.languages?.json?.jsonDefaults;
    if (!json?.setDiagnosticsOptions) return;
    const now = json.diagnosticsOptions || {};
    const schemas = (now.schemas || []).filter((x) => x.uri !== "cooper://jsonc");
    schemas.push({ uri: "cooper://jsonc", fileMatch: JSONC_FILES, schema: { allowComments: true, allowTrailingCommas: true } });
    json.setDiagnosticsOptions({ ...now, validate: now.validate !== false, schemas });
  }

  function languages() {
    allowJsonComments();
    const known = new Set(monaco.languages.getLanguages().map((l) => l.id));
    registerSimple(known);
    if (!known.has("toml")) {
      monaco.languages.register({ id: "toml", extensions: [".toml"], aliases: ["TOML"] });
      monaco.languages.onLanguage("toml", () => {
        monaco.languages.setMonarchTokensProvider("toml", TOML);
        monaco.languages.setLanguageConfiguration("toml", { comments: { lineComment: "#" }, brackets: [["[", "]"], ["{", "}"]], autoClosingPairs: [{ open: "[", close: "]" }, { open: "{", close: "}" }, { open: '"', close: '"' }, { open: "'", close: "'" }] });
      });
    }
    if (!known.has("zig")) {
      monaco.languages.register({ id: "zig", extensions: [".zig", ".zon"], aliases: ["Zig"] });
      monaco.languages.onLanguage("zig", () => {
        monaco.languages.setMonarchTokensProvider("zig", ZIG);
        monaco.languages.setLanguageConfiguration("zig", { comments: { lineComment: "//" }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"' }] });
      });
    }
    if (!known.has("haskell")) {
      monaco.languages.register({ id: "haskell", extensions: [".hs", ".lhs"], aliases: ["Haskell"] });
      monaco.languages.onLanguage("haskell", () => {
        monaco.languages.setMonarchTokensProvider("haskell", HASKELL);
        monaco.languages.setLanguageConfiguration("haskell", { comments: { lineComment: "--", blockComment: ["{-", "-}"] }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"' }] });
      });
    }
    if (!known.has("nix")) {
      monaco.languages.register({ id: "nix", extensions: [".nix"], aliases: ["Nix"] });
      monaco.languages.onLanguage("nix", () => {
        monaco.languages.setMonarchTokensProvider("nix", NIX);
        monaco.languages.setLanguageConfiguration("nix", { comments: { lineComment: "#", blockComment: ["/*", "*/"] }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"' }] });
      });
    }
    if (!known.has("latex")) {
      monaco.languages.register({ id: "latex", extensions: [".tex", ".sty", ".cls", ".ltx", ".bib"], aliases: ["LaTeX"] });
      monaco.languages.onLanguage("latex", () => {
        monaco.languages.setMonarchTokensProvider("latex", LATEX);
        monaco.languages.setLanguageConfiguration("latex", { comments: { lineComment: "%" }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: "$", close: "$" }] });
      });
    }
    if (!known.has("typst")) {
      monaco.languages.register({ id: "typst", extensions: [".typ"], aliases: ["Typst"] });
      monaco.languages.onLanguage("typst", () => {
        monaco.languages.setMonarchTokensProvider("typst", TYPST);
        monaco.languages.setLanguageConfiguration("typst", { comments: { lineComment: "//", blockComment: ["/*", "*/"] }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"' }, { open: "$", close: "$" }] });
      });
    }
    if (!known.has("gleam")) {
      monaco.languages.register({ id: "gleam", extensions: [".gleam"], aliases: ["Gleam"] });
      monaco.languages.onLanguage("gleam", () => {
        monaco.languages.setMonarchTokensProvider("gleam", GLEAM);
        monaco.languages.setLanguageConfiguration("gleam", { comments: { lineComment: "//" }, brackets: [["{", "}"], ["[", "]"], ["(", ")"]], autoClosingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"' }] });
      });
    }
    for (const [id, alias] of [["svelte", "Svelte"], ["vue", "Vue"], ["astro", "Astro"]]) {
      if (known.has(id)) continue;
      monaco.languages.register({ id, extensions: ["." + id], aliases: [alias] });
      const html = monaco.languages.getLanguages().find((l) => l.id === "html");
      Promise.resolve(html?.loader?.()).then((mod) => {
        if (!mod) return;
        monaco.languages.setMonarchTokensProvider(id, mod.language);
        monaco.languages.setLanguageConfiguration(id, mod.conf);
      }).catch(() => {});
    }
    fixModelLanguages();
  }

  function fixModelLanguages() {
    const pick = ex()?.languageFor;
    if (!pick || !window.monaco?.editor) return;
    for (const m of monaco.editor.getModels()) {
      if (m.uri.scheme !== "file" || m.getLanguageId() !== "plaintext") continue;
      const id = pick(fsx().baseName(m.uri.fsPath), m.getValue());
      if (!id || id === "plaintext") continue;
      monaco.editor.setModelLanguage(m, id);
      attach(m);
    }
  }

  function wire() {
    noteBareTs();
    syncMonacoTs();
    languages();
    fixModelLanguages();
    watchMonacoTs();
    monaco.editor.onDidCreateModel((m) => setTimeout(() => attach(m), 0));
    monaco.editor.onWillDisposeModel((m) => { detach(m); restTsSoon(m.getLanguageId()); });
    const hook = (ed) => {
      watchWants(ed);
      ed.onDidChangeModel(() => {
        paintStatus();
        attach(ed.getModel());
      });
    };
    window.app.onEditor ? window.app.onEditor(hook) : hook(window.editor);
    document.addEventListener("cooper:editor-focus", () => paintStatus());

    monaco.editor.registerEditorOpener?.({
      openCodeEditor(source, resource, selection) {
        if (resource.scheme !== "file") return false;
        const path = resource.fsPath;
        window.app.openFile(path).then(() => {
          const ed = window.editor;
          if (!ed || !selection) return;
          const r = selection.startLineNumber ? selection : new monaco.Range(selection.lineNumber, selection.column, selection.lineNumber, selection.column);
          ed.setSelection(r);
          ed.revealRangeInCenterIfOutsideViewport(r);
          ed.focus();
        });
        return true;
      },
    });

    const save = window.app.saveFile;
    if (typeof save === "function" && !save.__lsp) {
      const wrapped = async function () {
        const out = await save.apply(this, arguments);
        const model = window.editor?.getModel?.();
        if (model) for (const c of clientsOf(model)) c.saved(model.uri.toString());
        return out;
      };
      wrapped.__lsp = true;
      window.app.saveFile = wrapped;
    }

    document.getElementById("status-lsp")?.addEventListener("click", statusClick);
    document.addEventListener("cooper:setting", (e) => {
      if (["editorTheme", "semanticHighlighting"].includes(e.detail?.key)) setTimeout(() => semanticEmitter?.fire(), 0);
      if (e.detail?.key !== "pythonTypeCheck") return;
      for (const c of clients.values()) {
        if (c.state !== "ready" || typeof c.server.settings !== "function") continue;
        c.notify("workspace/didChangeConfiguration", { settings: c.server.settings(c) });
      }
    });
    document.addEventListener("cooper:folder-changed", () => { stopAll(); found = null; setTimeout(attachAll, 300); });
    document.addEventListener("cooper:disk-changed", (e) => notifyChanged(e.detail?.paths || []));
    installed().then(() => { attachAll(); paintStatus(); });
  }

  window.app.lsp = {
    fixLanguages: fixModelLanguages,
    asleep: (language) => BUILTIN.some((b) => b.owners.includes(language) && asleep.get(b)),
    wake: (language) => want(language),
    handles(path) {
      const model = monaco.editor.getModel(monaco.Uri.file(path));
      const c = model && clientOf(model);
      return !!c && c.state === "ready";
    },
    canFormat(model) {
      const c = model && clientOf(model);
      return !!c?.caps?.documentFormattingProvider;
    },
    async formatEdits(model) {
      const c = model && clientOf(model);
      if (!c?.caps?.documentFormattingProvider) return null;
      const opts = model.getOptions();
      const r = await c.ask("textDocument/formatting", { textDocument: { uri: model.uri.toString() }, options: { tabSize: opts.tabSize, insertSpaces: opts.insertSpaces } });
      return monacoEdits(r);
    },
    async sourceAction(model, kind) {
      const c = model && clientOf(model);
      if (!c || c.state !== "ready" || !c.caps?.codeActionProvider) return false;
      const kinds = c.caps.codeActionProvider.codeActionKinds;
      if (Array.isArray(kinds) && !kinds.some((k) => k === kind || kind.startsWith(k + ".") || k.startsWith(kind))) return false;
      const path = model.uri.fsPath;
      const last = model.getLineCount();
      const all = [...diagnostics.values()].filter((d) => d.path === path && d.client === c.name).flatMap((d) => d.list);
      const r = await c.ask("textDocument/codeAction", {
        textDocument: { uri: model.uri.toString() },
        range: { start: { line: 0, character: 0 }, end: { line: last - 1, character: model.getLineMaxColumn(last) - 1 } },
        context: { diagnostics: all, only: [kind], triggerKind: 2 },
      });
      let a = (r || []).find((x) => x && !x.disabled && (x.kind === kind || String(x.kind || "").startsWith(kind + ".")));
      if (!a) return false;
      if (!a.edit && !a.command && c.caps.codeActionProvider?.resolveProvider) a = (await c.ask("codeAction/resolve", a)) || a;
      if (a.edit) await applyWorkspaceEdit(a.edit);
      const cmd = a.command && typeof a.command === "object" ? a.command : null;
      if (cmd?.command) await c.ask("workspace/executeCommand", { command: cmd.command, arguments: cmd.arguments });
      return !!(a.edit || cmd);
    },
    diagnostics: () => {
      const out = new Map();
      for (const d of diagnostics.values()) {
        const cur = out.get(d.path);
        out.set(d.path, cur ? { client: cur.client, list: [...cur.list, ...d.list] } : { client: d.client, list: d.list });
      }
      return out;
    },
    applyEdit: applyWorkspaceEdit,
    renameFiles,
    notifyChanged,
    clients: () => [...clients.values()],
    servers: SERVERS,
    restart() { stopAll(); held.clear(); found = null; attachAll(); },
    async restartLanguage(language) {
      const spec = SERVERS[language];
      for (const c of [...clients.values()]) if (c.spec === spec) c.stop();
      for (const [k, h] of held) if (h.spec === spec) held.delete(k);
      found = null;
      await new Promise((r) => setTimeout(r, 400));
      attachAll();
    },
    async command(path, language, command, args) {
      const spec = SERVERS[language];
      let c = null;
      for (let i = 0; i < 600 && !c; i++) {
        c = [...clients.values()].find((x) => x.spec === spec && x.role === "main" && x.state !== "stopped" && x.state !== "failed" && path.startsWith(x.root));
        if (!c) await new Promise((r) => setTimeout(r, 100));
      }
      if (!c) throw new Error("the " + language + " language server is not running; install it in Add-ons");
      await c.ready;
      return c.request("workspace/executeCommand", { command, arguments: args || [] }, 180000);
    },
    refresh() { found = null; held.clear(); return installed().then(() => { attachAll(); paintStatus(); }); },
    found: () => installed(),
    grammar: (spec) => simpleGrammar(spec),
    query: codeQuery,
    can: (model, cap) => !!(model && clientOf(model)?.caps?.[cap]),
    toLocations: (list) => locations(list),
    refreshSemantic: () => semanticEmitter?.fire(),
    symbols: async (model, asked) => { if (asked) want(model.getLanguageId()); await readyClient(model); return symbolTree(model); },
    workspaceSymbols,
    callHierarchy,
    addServer(lang, spec) {
      SERVERS[lang] = { addon: "", install: "", roots: [], ...spec, lsp: spec.lsp || lang };
      found = null;
    },
    removeServers(extension) {
      for (const [lang, spec] of Object.entries(SERVERS)) if (spec.extension === extension) delete SERVERS[lang];
      for (const c of [...clients.values()]) if (c.spec.extension === extension) c.stop();
      found = null;
    },
  };
  window.app.lspBuild = "lsp-v1";

  if (window.monaco) languages();
  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
