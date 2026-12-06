(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const K = () => window.app.aiKit;
  const C = () => window.app.aiConnect;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const isWin = /windows/i.test(navigator.userAgent);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  let job = null;
  const cards = new Set();
  const servers = { job: null, id: null, cards: new Set() };

  const TOOLS = {
    typos: { group: "other", title: "Spell checker for code", name: "typos", blurb: "Finds misspelled words in code, comments and file names, and lists them in Problems with the right spelling." },
    python: { group: "other", title: "Python", name: "Python", blurb: "A private copy of Python for running and debugging scripts, for computers without Python. Your own Python is used first." },
    ruff: { group: "format", title: "Python formatter and checker", name: "Ruff", blurb: "Formats Python on Format and on save, and lists mistakes in Problems. Very fast." },
    prettier: { group: "format", title: "Web formatter", name: "Prettier", blurb: "Formats JavaScript, TypeScript, CSS, HTML, JSON, Markdown, YAML, Vue and Svelte." },
    stylua: { group: "format", title: "Lua formatter", name: "StyLua", blurb: "Formats Lua on Format and on save. Uses your project's stylua.toml when there is one." },
    shellcheck: { group: "format", title: "Shell script checker", name: "ShellCheck", blurb: "Finds bugs in Bash and sh scripts and lists them in Problems." },
    "clang-format": { group: "format", title: "C and C++ formatter", name: "clang-format", blurb: "Formats C and C++ with the LLVM formatter. Uses your project's .clang-format file when there is one." },
    "google-java-format": { group: "format", title: "Java formatter", name: "google-java-format", blurb: "Formats Java in Google's style." },
    ktlint: { group: "format", title: "Kotlin formatter", name: "ktlint", blurb: "Formats Kotlin in the official Kotlin style. Needs Java 11 or newer; if it is missing, Cooper downloads a private Java runtime for it." },
    shfmt: { group: "format", title: "Shell script formatter", name: "shfmt", blurb: "Formats Bash and sh scripts." },
    codelldb: { group: "debug", title: "C, C++, Rust and Zig debugger", name: "CodeLLDB", blurb: "Debug C, C++, Rust and Zig programs. Not needed when lldb-dap or GDB 14 or newer is already installed." },
    netcoredbg: { group: "debug", title: "C# debugger", name: "netcoredbg", blurb: "The open-source .NET debugger from Samsung. Needs the .NET SDK to build your project." },
    "java-debug": { group: "debug", title: "Java debugger", name: "java-debug", blurb: "The Java debugger Visual Studio Code uses, as a plug-in for the Java language server. Install Java under Language servers too." },
    rdbg: { group: "debug", title: "Ruby debugger", name: "rdbg", blurb: "The official Ruby debugger (the debug gem)." },
    "php-debug": { group: "debug", title: "PHP debugger", name: "PHP Debug", blurb: "The Xdebug adapter Visual Studio Code uses. Your PHP needs the Xdebug extension; Cooper cannot add it to PHP for you." },
    dlv: { group: "debug", title: "Go debugger", name: "Delve", blurb: "The standard debugger for Go." },
    git: { group: "git", title: "Git", name: "MinGit", blurb: "Source control, change markers and the assistant's git tools need git. This is the official minimal Git for Windows.", unsupported: "Install git with your system's package manager; Cooper downloads its own copy only on Windows." },
    "rust-analyzer": { group: "lsp", title: "Rust", name: "rust-analyzer", blurb: "Completion, errors and go to definition for Rust." },
    clangd: { group: "lsp", title: "C and C++", name: "clangd", blurb: "Completion, errors and go to definition for C and C++, from the LLVM project." },
    basedpyright: { group: "lsp", title: "Python", name: "basedpyright", blurb: "Completion, type checking and go to definition for Python." },
    gopls: { group: "lsp", title: "Go", name: "gopls", blurb: "The official Go language server." },
    "bash-language-server": { group: "lsp", title: "Shell scripts", name: "bash-language-server", blurb: "Completion and explanations for Bash and sh scripts." },
    "yaml-language-server": { group: "lsp", title: "YAML", name: "yaml-language-server", blurb: "Checks YAML files such as GitHub workflows and Docker Compose against their schemas." },
    intelephense: { group: "lsp", title: "PHP", name: "intelephense", blurb: "Completion, errors and go to definition for PHP." },
    "lua-language-server": { group: "lsp", title: "Lua", name: "lua-language-server", blurb: "Completion, errors and go to definition for Lua." },
    taplo: { group: "lsp", title: "TOML", name: "taplo", blurb: "Completion and checks for TOML files such as Cargo.toml and pyproject.toml." },
    marksman: { group: "lsp", title: "Markdown", name: "marksman", blurb: "Links between Markdown files, heading completion and broken link checks." },
    "dockerfile-language-server": { group: "lsp", title: "Dockerfile", name: "docker-langserver", blurb: "Completion and checks for Dockerfiles." },
    zls: { group: "lsp", title: "Zig", name: "zls", blurb: "Completion, errors and go to definition for Zig." },
    "svelte-language-server": { group: "lsp", title: "Svelte", name: "svelteserver", blurb: "Completion, errors and go to definition in Svelte components." },
    vtsls: { group: "lsp", title: "TypeScript and JavaScript", name: "vtsls", blurb: "The TypeScript language server Visual Studio Code uses: completion, errors, go to definition and refactoring that follow your tsconfig.json and the types in node_modules. Uses your project's own TypeScript when it has one." },
    "vue-language-server": { group: "lsp", title: "Vue", name: "Vue language tools", blurb: "Completion, errors and go to definition in Vue components, for the template and the script. Installs the official Vue language server together with the vtsls TypeScript server it works with." },
    "ruby-lsp": { group: "lsp", title: "Ruby", name: "ruby-lsp", blurb: "Completion, errors, formatting and go to definition for Ruby, from Shopify." },
    jdtls: { group: "lsp", title: "Java", name: "Eclipse JDT", blurb: "The Java language server used by Visual Studio Code. Needs Java 21; if it is missing, Cooper downloads a private Java 21 runtime (about 50 MB) for it." },
    "kotlin-lsp": { group: "lsp", title: "Kotlin", name: "Kotlin by JetBrains", blurb: "JetBrains' official Kotlin language server and debugger, for Gradle and Maven projects. A large download (about 370 MB)." },
    dart: { group: "lsp", title: "Dart", name: "Dart SDK", blurb: "The official Dart SDK from Google: completion, errors, formatting and debugging for Dart, plus the dart command in the terminal. Flutter apps need Flutter itself." },
    fsautocomplete: { group: "lsp", title: "F#", name: "FsAutoComplete", blurb: "Completion, errors and go to definition for F#, the server the Ionide extension uses. Installed with your .NET SDK." },
    "elixir-ls": { group: "lsp", title: "Elixir", name: "ElixirLS", blurb: "Completion, errors, formatting and go to definition for Elixir. Runs on your own Elixir and Erlang." },
    gleam: { group: "lsp", title: "Gleam", name: "Gleam", blurb: "The Gleam compiler with its built-in language server: completion, errors and go to definition, plus the gleam command for running and testing." },
    "vscode-langservers-extracted": { group: "lsp", title: "HTML, CSS and JSON", name: "VS Code language servers", blurb: "The HTML, CSS, SCSS, Less and JSON servers from Visual Studio Code: completion, checks, formatting, and schema validation for package.json, tsconfig.json and other well-known JSON files." },
    "angular-language-server": { group: "lsp", title: "Angular", name: "Angular Language Service", blurb: "Completion, errors and go to definition inside Angular templates and components. Starts only in projects with angular.json, beside the TypeScript and HTML servers." },
    "astro-ls": { group: "lsp", title: "Astro", name: "Astro language server", blurb: "Completion, errors and go to definition in .astro components, for the markup and the script." },
    "prisma-language-server": { group: "lsp", title: "Prisma", name: "Prisma language server", blurb: "Completion, checks, formatting and go to definition for schema.prisma files." },
    "elm-language-server": { group: "lsp", title: "Elm", name: "elm-language-server", blurb: "Completion, errors and go to definition for Elm. Uses the elm compiler from your project or PATH for full checks." },
    "vim-language-server": { group: "lsp", title: "Vim script", name: "vim-language-server", blurb: "Completion and go to definition for .vim files and vimrc." },
    "solidity-language-server": { group: "lsp", title: "Solidity", name: "Solidity by Nomic Foundation", blurb: "Completion, errors and go to definition for Solidity smart contracts in Hardhat and Foundry projects." },
    verible: { group: "lsp", title: "Verilog and SystemVerilog", name: "Verible", blurb: "Checks, formatting and go to definition for Verilog and SystemVerilog, from the CHIPS Alliance." },
    vhdl_ls: { group: "lsp", title: "VHDL", name: "VHDL-LS", blurb: "Completion, errors and go to definition for VHDL, with the standard IEEE libraries built in." },
    glsl_analyzer: { group: "lsp", title: "GLSL", name: "glsl_analyzer", blurb: "Completion, errors and go to definition for OpenGL and Vulkan shaders." },
    "wgsl-analyzer": { group: "lsp", title: "WGSL", name: "wgsl-analyzer", blurb: "Completion, errors and go to definition for WebGPU shaders." },
    neocmakelsp: { group: "lsp", title: "CMake", name: "neocmakelsp", blurb: "Completion, checks, formatting and go to definition for CMakeLists.txt and .cmake files." },
    crystalline: { group: "lsp", title: "Crystal", name: "Crystalline", blurb: "Completion, errors and go to definition for Crystal. Needs Crystal itself for full checks." },
    ols: { group: "lsp", title: "Odin", name: "ols", blurb: "Completion, errors, formatting and go to definition for Odin." },
    nimlangserver: { group: "lsp", title: "Nim", name: "nimlangserver", blurb: "The official Nim language server: completion, errors and go to definition. Runs on your own Nim." },
    "asm-lsp": { group: "lsp", title: "Assembly", name: "asm-lsp", blurb: "Hover documentation and completion for x86, x86-64, ARM and RISC-V instructions and registers." },
    "just-lsp": { group: "lsp", title: "Just", name: "just-lsp", blurb: "Completion, checks and go to definition for justfiles." },
    starpls: { group: "lsp", title: "Starlark and Bazel", name: "starpls", blurb: "Completion, errors and go to definition for Bazel BUILD files and Starlark." },
    perlnavigator: { group: "lsp", title: "Perl", name: "Perl Navigator", blurb: "Completion, syntax checks, Perl::Critic warnings and go to definition for Perl. Runs on your own Perl." },
    "ansible-language-server": { group: "lsp", title: "Ansible", name: "Ansible language server", blurb: "Completion, documentation and ansible-lint checks in playbooks and roles. Starts in projects with ansible.cfg or galaxy.yml, beside the YAML server." },
    helm_ls: { group: "lsp", title: "Helm", name: "helm-ls", blurb: "Completion and checks inside Helm chart templates, where plain YAML tools see only errors." },
    "jsonnet-language-server": { group: "lsp", title: "Jsonnet", name: "jsonnet-language-server", blurb: "Completion, errors, formatting and go to definition for Jsonnet, from Grafana." },
    "fish-lsp": { group: "lsp", title: "Fish", name: "fish-lsp", blurb: "Completion, documentation and checks for fish shell scripts." },
    "dot-language-server": { group: "lsp", title: "Graphviz DOT", name: "dot-language-server", blurb: "Completion and checks for Graphviz .dot and .gv files." },
    "cucumber-language-server": { group: "lsp", title: "Gherkin", name: "Cucumber language server", blurb: "Completion of steps and checks for Cucumber .feature files." },
    "awk-language-server": { group: "lsp", title: "AWK", name: "awk-language-server", blurb: "Completion, documentation and go to definition for AWK scripts." },
    pses: { group: "lsp", title: "PowerShell", name: "PowerShell Editor Services", blurb: "The server behind the PowerShell extension for Visual Studio Code: completion, PSScriptAnalyzer checks, formatting and go to definition. Runs on your PowerShell." },
    lemminx: { group: "lsp", title: "XML", name: "LemMinX", blurb: "Completion, validation against XSD and DTD, and formatting for XML, from Red Hat." },
    "tailwindcss-language-server": { group: "lsp", title: "Tailwind CSS", name: "Tailwind CSS IntelliSense", blurb: "Completion, hover previews and checks for Tailwind classes in HTML, CSS, JSX, Vue and Svelte. Starts only in projects that use Tailwind." },
    deno: { group: "lsp", title: "Deno", name: "Deno", blurb: "The Deno runtime with its own TypeScript server. In folders with deno.json it checks, runs and debugs your code the Deno way." },
    flutter: { group: "other", title: "Flutter SDK", name: "Flutter", blurb: "Google's toolkit for apps from one Dart code base. Flutter projects get completion with Flutter's own packages, Run and F5 debugging. Building for Linux desktop or Android also needs their system tools; flutter doctor in the terminal lists what is missing." },
    bun: { group: "other", title: "Bun", name: "Bun", blurb: "A fast JavaScript runtime and package manager. Projects with a bun.lock run and install with it." },
    tinymist: { group: "lsp", title: "Typst", name: "Tinymist", blurb: "Completion, errors, formatting and go to definition for Typst documents." },
    texlab: { group: "lsp", title: "LaTeX", name: "TexLab", blurb: "Completion of commands, environments, labels and citations, plus errors and go to definition for LaTeX and BibTeX. Compiling needs a TeX distribution such as TeX Live or Tectonic." },
    typst: { group: "other", title: "Typst compiler", name: "Typst", blurb: "Turns .typ documents into PDF when you press Run, and adds the typst command to the terminal. A single small program; no TeX needed." },
    "terraform-ls": { group: "lsp", title: "Terraform", name: "terraform-ls", blurb: "HashiCorp's official server for Terraform: completion of resources and their fields, errors and go to definition in .tf files." },
    sqls: { group: "lsp", title: "SQL", name: "sqls", blurb: "Completion, formatting and checks for SQL files. Table and column names are completed when a database connection is set up in its config." },
    "bicep-langserver": { group: "lsp", title: "Bicep", name: "Bicep language server", blurb: "Microsoft's server for Azure Bicep: completion of resource types and properties, errors and go to definition. Runs on your own .NET runtime." },
    "v-analyzer": { group: "lsp", title: "V", name: "v-analyzer", blurb: "Completion, errors, inlay hints and go to definition for the V language." },
    "luau-lsp": { group: "lsp", title: "Luau", name: "luau-lsp", blurb: "Completion, type checking and go to definition for Luau, the typed Lua used by Roblox." },
    mesonlsp: { group: "lsp", title: "Meson", name: "mesonlsp", blurb: "Completion, checks, formatting and go to definition for meson.build files." },
    wat_server: { group: "lsp", title: "WebAssembly text", name: "WebAssembly Language Tools", blurb: "Completion, type checks, formatting and go to definition for .wat and .wast files." },
    "serve-d": { group: "lsp", title: "D", name: "serve-d", blurb: "Completion, errors, formatting and go to definition for D, with dub projects understood." },
    ada_language_server: { group: "lsp", title: "Ada and SPARK", name: "Ada Language Server", blurb: "AdaCore's server: completion, errors and go to definition for Ada, SPARK and GPR project files." },
    cue: { group: "lsp", title: "CUE", name: "CUE", blurb: "The cue command with its built-in language server: errors, formatting and go to definition for .cue files." },
    nu: { group: "lsp", title: "Nushell", name: "Nushell", blurb: "The nu shell with its built-in language server: completion, errors and hover for .nu scripts." },
    elp: { group: "lsp", title: "Erlang", name: "Erlang Language Platform", blurb: "WhatsApp's server for Erlang: completion, errors, quick fixes and go to definition. Picks the build that matches your Erlang/OTP." },
    "purescript-language-server": { group: "lsp", title: "PureScript", name: "purescript-language-server", blurb: "Completion, errors and go to definition for PureScript. Needs the purs compiler and spago." },
    "rescript-language-server": { group: "lsp", title: "ReScript", name: "ReScript language server", blurb: "Completion, type hover, errors and go to definition for ReScript projects." },
    "mdx-language-server": { group: "lsp", title: "MDX", name: "MDX language server", blurb: "Completion, checks and go to definition for MDX: Markdown with JSX components." },
    protols: { group: "lsp", title: "Protocol Buffers", name: "protols", blurb: "Completion, errors and go to definition for .proto files." },
    "graphql-lsp": { group: "lsp", title: "GraphQL", name: "GraphQL language server", blurb: "Completion, errors and go to definition in .graphql files, from the schema in your .graphqlrc or graphql.config." },
    "clojure-lsp": { group: "lsp", title: "Clojure", name: "clojure-lsp", blurb: "Completion, errors, refactoring and go to definition for Clojure and ClojureScript." },
    "csharp-ls": { group: "lsp", title: "C#", name: "csharp-ls", blurb: "Completion, errors and go to definition for C#." },
  };

  const SOURCE = {
    github: "Cooper downloads the official build from GitHub into its own folder.",
    npm: "Cooper installs it with npm into its own folder.",
    go: "Cooper builds it with your Go into its own folder.",
    dotnet: "Cooper installs it with your .NET into its own folder.",
    gem: "Cooper installs it with your Ruby into its own folder.",
    jdtls: "Cooper downloads it from eclipse.org into its own folder.",
    kotlin: "Cooper downloads it from JetBrains into its own folder.",
    maven: "Cooper downloads it from Maven Central into its own folder.",
    openvsx: "Cooper downloads it from Open VSX into its own folder.",
    hashicorp: "Cooper downloads the official build from releases.hashicorp.com into its own folder and checks it against HashiCorp's checksums.",
    pypi: "Cooper downloads the official build from PyPI into its own folder.",
    dart: "Cooper downloads the official Dart SDK (about 230 MB) from Google into its own folder.",
    flutter: "Cooper downloads the stable Flutter SDK (about 1 GB, more on first run) from Google into its own folder and checks it against Google's checksum.",
  };

  async function python() {
    const names = isWin ? ["python", "py"] : ["python3", "python"];
    try {
      const found = await TA().core.invoke("lsp_which", { names, check: [] });
      for (const n of names) if (found[n]) return found[n];
    } catch (_) {}
    const st = await TA().core.invoke("tools_status").catch(() => null);
    return st?.launch?.[isWin ? "python" : "python3"]?.command || null;
  }

  async function systemDebugpy(py) {
    if (!py) return null;
    try {
      const r = await TA().core.invoke("proc_run", { program: py, args: ["-c", "import debugpy; print(debugpy.__version__)"], cwd: "", timeout: 20 });
      if (r && r.code === 0) return String(r.stdout || "").trim() || "installed";
    } catch (_) {}
    return null;
  }

  function status() {
    return TA().core.invoke("debugpy_status").catch(() => null);
  }

  async function debugpyLib() {
    const st = await status();
    return st?.installed ? st.path : null;
  }

  async function installDebugpy() {
    if (job) return false;
    const py = await python();
    if (!py) { toast("Python was not found. Install Python 3 first.", "err", 7000); return false; }
    const bar = K().progress(() => TA().core.invoke("debugpy_cancel").catch(() => {}));
    job = bar;
    repaint();
    const channel = new (TA().core.Channel)();
    const follow = bar.follow("debugpy", "Looking for the latest debugpy…");
    channel.onmessage = (m) => { try { follow(typeof m === "string" ? JSON.parse(m) : m); } catch (_) {} };
    try {
      const version = await TA().core.invoke("debugpy_install", { python: py, channel });
      updates.map.delete("debugpy");
      badge();
      toast("The Python debugger is ready" + (version && version !== "test" ? " (debugpy " + version + ")" : ""), "info", 4000);
      window.app.sound?.play?.("ok");
      return true;
    } catch (e) {
      if (/cancel/i.test(errText(e))) toast("Download cancelled", "info");
      else toast(errText(e), "err", 8000);
      return false;
    } finally {
      job = null;
      repaint();
      usage();
    }
  }

  async function removeDebugpy() {
    if (!(await window.ui.confirm("Remove the Python debugger add-on from this computer?", "Remove"))) return;
    try { await TA().core.invoke("debugpy_remove"); toast("The Python debugger add-on was removed", "info"); }
    catch (e) { toast(errText(e), "err"); }
    repaint();
    usage();
  }

  function button(label, run, primary) {
    const b = el("button", "gh-btn" + (primary ? " is-primary" : ""), label);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); run(); });
    return b;
  }

  async function paintDebugpy(card) {
    const [st, sys] = await Promise.all([status(), python().then(systemDebugpy)]);
    if (!card.isConnected) return;
    const { box, btns, setStatus, clear } = K().cardParts(card);
    clear();
    if (job) {
      setStatus("Downloading…");
      box.append(job.el);
      return;
    }
    if (st?.installed) {
      const next = updates.map.get("debugpy");
      if (next) setStatus("Update available · debugpy " + (st.version || "") + " → " + next, true);
      else setStatus("Ready · debugpy " + (st.version || "") + " add-on", true);
      if (sys) box.append(el("div", "ai-ollama-hint", "Your Python also has debugpy " + sys + "; Cooper uses that one first."));
      if (next) btns.append(button("Update", () => updateOne("debugpy"), true));
      btns.append(button("Remove", removeDebugpy));
      return;
    }
    if (sys) {
      setStatus("Ready · debugpy " + sys + " from your Python", true);
      box.append(el("div", "ai-ollama-hint", "Nothing to download. Projects with their own .venv use the debugpy installed there."));
      return;
    }
    setStatus("Not installed");
    box.append(el("div", "ai-ollama-hint", "Cooper downloads debugpy (about 5 MB, from PyPI) into its own folder. No password and no pip are needed, and your Python stays untouched."));
    btns.append(button("Install", installDebugpy, true));
  }

  function repaint() {
    for (const c of cards) c.isConnected ? paintDebugpy(c) : cards.delete(c);
  }

  async function installServer(id, opts) {
    const quiet = !!opts?.quiet;
    const info = TOOLS[id];
    if (!info) return false;
    if (servers.job) { if (!quiet) toast("Another add-on is downloading; wait for it to finish", "info"); return false; }
    if (!document.querySelector('#panel-addons .ai-card[data-provider="tool-' + id + '"]')) show("tool-" + id);
    const bar = K().progress(() => TA().core.invoke("tool_cancel").catch(() => {}));
    servers.job = bar;
    servers.id = id;
    paintServers();
    const channel = new (TA().core.Channel)();
    const follow = bar.follow(info.name);
    channel.onmessage = (m) => { try { follow(typeof m === "string" ? JSON.parse(m) : m); } catch (_) {} };
    try {
      await TA().core.invoke("tool_install", { id, channel });
      updates.map.delete(id);
      updates.unreachable.delete(id);
      pick.ids.delete(id);
      badge();
      if (!quiet) {
        toast(info.name + " is ready" + (info.group === "lsp" ? " · " + info.title + " files now get completion and error checks" : ""), "info", 4000);
        window.app.sound?.play?.("ok");
      }
      return true;
    } catch (e) {
      if (quiet) opts.error = errText(e);
      else if (/cancel/i.test(errText(e))) toast("Download cancelled", "info");
      else toast(errText(e), "err", 8000);
      return false;
    } finally {
      servers.job = null;
      servers.id = null;
      await window.app.lsp?.refresh?.();
      document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
      paintServers();
      usage();
    }
  }

  async function uninstall(id) {
    const cmd = (await serverStatus())?.servers.find((x) => x.id === id)?.cmd;
    for (const c of window.app.lsp?.clients?.() || []) if (c.launch && c.server.cmd === cmd) c.stop();
    await TA().core.invoke("tool_remove", { id });
    await window.app.lsp?.refresh?.();
    document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
    paintServers();
    usage();
  }

  async function catalog() {
    const st = await serverStatus();
    return (st?.servers || []).filter((s) => TOOLS[s.id]).map((s) => ({
      id: s.id, title: TOOLS[s.id].title, name: TOOLS[s.id].name, group: s.group, about: TOOLS[s.id].blurb,
      installed: s.installed, version: s.version || "", update: updates.map.get(s.id) || "", onSystem: s.system, needs: s.needs || "", available: s.supported, broken: !!s.broken,
    }));
  }

  async function removeServer(id) {
    if (!(await window.ui.confirm("Remove " + TOOLS[id].name + " from this computer?", "Remove"))) return;
    try {
      const cmd = (await serverStatus())?.servers.find((x) => x.id === id)?.cmd;
      for (const c of window.app.lsp?.clients?.() || []) if (c.launch && c.server.cmd === cmd) c.stop();
      await TA().core.invoke("tool_remove", { id });
      toast(TOOLS[id].name + " was removed", "info");
    } catch (e) { toast(errText(e), "err"); }
    await window.app.lsp?.refresh?.();
    document.dispatchEvent(new CustomEvent("cooper:tools-changed"));
    paintServers();
    usage();
  }

  let nativeAlt = null;
  async function nativeDebugger() {
    if (nativeAlt) return nativeAlt;
    nativeAlt = (async () => {
      const found = await TA().core.invoke("lsp_which", { names: ["lldb-dap", "lldb-vscode", "gdb"], check: [] }).catch(() => ({}));
      if (found["lldb-dap"] || found["lldb-vscode"]) return "lldb-dap";
      if (!found.gdb) return null;
      const r = await TA().core.invoke("proc_run", { program: found.gdb, args: ["-nx", "-batch", "-ex", "python print('ok')", "-ex", "show version"], cwd: "", timeout: 20 }).catch(() => null);
      const major = Number(/GNU gdb[^\d]*(\d+)/.exec(r?.stdout || "")?.[1] || 0);
      return /ok/.test(r?.stdout || "") && major >= 14 ? "GDB " + major : null;
    })();
    return nativeAlt;
  }

  const updates = { at: 0, map: new Map(), checking: null, running: false, unreachable: new Set() };
  const pick = { ids: new Set(), running: false, stop: false, done: 0, total: 0, current: null, failed: [] };
  const HEALTH_KEY = "cooper.addons.health";
  const HEALTH_EVERY = 7 * 24 * 3600 * 1000;
  const repairTried = new Set();
  let pickBar = null;
  let filterBox = null;
  const CHECK_EVERY = 6 * 3600 * 1000;
  let updateLine = null;
  const plain = (v) => String(v || "").trim().replace(/^v(?=\d)/, "");

  async function checkUpdates(force) {
    if (updates.checking) return updates.checking;
    if (!force && updates.at && Date.now() - updates.at < CHECK_EVERY) return updates.map;
    updates.checking = (async () => {
      const [st, dbg] = await Promise.all([serverStatus(), status()]);
      const ids = (st?.servers || []).filter((x) => x.installed).map((x) => x.id);
      const map = new Map();
      const [list, py] = await Promise.all([
        ids.length ? TA().core.invoke("tools_latest", { ids }).catch(() => []) : [],
        dbg?.installed ? TA().core.invoke("debugpy_latest").catch(() => "") : "",
      ]);
      for (const l of list) {
        if (l.error || !l.latest || !l.installed || l.installed === "latest") continue;
        if (plain(l.installed) !== plain(l.latest)) map.set(l.id, l.latest);
      }
      health(list.filter((l) => l.error).map((l) => l.id), st);
      if (py && dbg?.version && plain(py) !== plain(dbg.version)) map.set("debugpy", py);
      updates.map = map;
      updates.at = Date.now();
      badge();
      paintUpdates();
      paintServers();
      repaint();
      return map;
    })().finally(() => { updates.checking = null; });
    return updates.checking;
  }

  function health(failing, st) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(HEALTH_KEY) || "{}") || {}; } catch (_) {}
    const before = new Set(saved.failing || []);
    updates.unreachable = new Set(failing);
    const steady = failing.filter((id) => before.has(id) && TOOLS[id]);
    if (steady.length && (!saved.told || Date.now() - saved.told > HEALTH_EVERY)) {
      const names = steady.map((id) => TOOLS[id].name);
      toast((names.length === 1 ? names[0] + " could not find its download site" : names.length + " add-ons could not find their download sites (" + names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "") + ")") + " · the installed versions keep working, and Cooper tries again on its own", "info", 9000);
      saved.told = Date.now();
    }
    saved.failing = failing;
    try { localStorage.setItem(HEALTH_KEY, JSON.stringify(saved)); } catch (_) {}
    const gone = (st?.servers || []).filter((x) => x.broken && x.supported && !x.needs && TOOLS[x.id] && !repairTried.has(x.id)).map((x) => x.id);
    if (gone.length) repair(gone);
  }

  async function repair(ids) {
    for (const id of ids) {
      repairTried.add(id);
      if (servers.job || pick.running) return;
      const opts = { quiet: true };
      if (await installServer(id, opts)) toast("Cooper set up " + TOOLS[id].name + " again because its files were missing", "info", 6000);
    }
  }

  function canPick(s) {
    return s && !s.installed && !s.system && s.supported && !s.needs && !s.broken;
  }

  function picker(id) {
    const label = el("label", "addon-pick");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = pick.ids.has(id);
    box.disabled = pick.running;
    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("change", () => {
      if (box.checked) pick.ids.add(id); else pick.ids.delete(id);
      paintPick();
    });
    label.append(box, document.createTextNode("Select"));
    return label;
  }

  function shownPickable() {
    return [...document.querySelectorAll("#panel-addons .ai-card[data-provider^='tool-']")].filter((c) => !c.hidden && c.querySelector(".addon-pick input:not(:disabled)")).map((c) => c.dataset.provider.slice(5));
  }

  function paintPick() {
    if (!pickBar?.isConnected) return;
    pickBar.replaceChildren();
    pickBar.classList.toggle("is-live", pick.running || pick.ids.size > 0);
    if (pick.running) {
      const now = pick.current ? TOOLS[pick.current]?.name || pick.current : "";
      pickBar.append(el("span", "addons-pick-text", "Installing " + Math.min(pick.done + 1, pick.total) + " of " + pick.total + (now ? " · " + now : "")));
      pickBar.append(button(pick.stop ? "Stopping…" : "Stop", () => { pick.stop = true; TA().core.invoke("tool_cancel").catch(() => {}); paintPick(); }));
      return;
    }
    const shown = shownPickable().filter((id) => !pick.ids.has(id));
    const n = pick.ids.size;
    pickBar.append(el("span", "addons-pick-text", n ? n + " selected" : "Tick Select on the add-ons you want, then install them together"));
    if (shown.length && filterBox?.value.trim()) pickBar.append(button("Select all " + shown.length + " shown", () => { for (const id of shown) pick.ids.add(id); paintPick(); paintServers(); }));
    if (n) {
      pickBar.append(button("Clear", () => { pick.ids.clear(); paintPick(); paintServers(); }));
      const go = button("Install selected", installPicked, true);
      go.disabled = !!servers.job || updates.running;
      pickBar.append(go);
    }
  }

  async function installPicked() {
    if (pick.running) return;
    const ids = [...pick.ids].filter((id) => TOOLS[id]);
    if (!ids.length) return;
    Object.assign(pick, { running: true, stop: false, done: 0, total: ids.length, current: null, failed: [] });
    paintPick();
    paintServers();
    try {
      for (const id of ids) {
        if (pick.stop) break;
        pick.current = id;
        paintPick();
        const opts = { quiet: true };
        if (!(await installServer(id, opts)) && !pick.stop) pick.failed.push(TOOLS[id].name + ": " + (opts.error || "failed"));
        pick.done++;
      }
    } finally {
      const stopped = pick.stop;
      Object.assign(pick, { running: false, stop: false, current: null });
      paintPick();
      paintServers();
      const ok = pick.done - pick.failed.length - (stopped ? 1 : 0);
      if (pick.failed.length) toast(Math.max(ok, 0) + " installed · " + pick.failed.length + " failed: " + pick.failed.join(" · ").slice(0, 300), "err", 12000);
      else if (stopped) toast("Stopped · " + Math.max(ok, 0) + " of " + pick.total + " installed", "info", 5000);
      else {
        toast("All " + pick.total + " add-ons are ready", "info", 4000);
        window.app.sound?.play?.("ok");
      }
    }
  }

  function applyFilter() {
    const q = (filterBox?.value || "").trim().toLowerCase();
    const page = document.querySelector("#panel-addons .addons-page");
    if (!page) return;
    for (const c of page.querySelectorAll(".ai-card")) c.hidden = !!q && !c.textContent.toLowerCase().includes(q);
    for (const sec of page.querySelectorAll(".ai-section")) sec.hidden = !!q && ![...sec.querySelectorAll(".ai-card")].some((c) => !c.hidden);
    paintPick();
  }

  function badge() {
    const b = document.getElementById("btn-addons");
    if (!b) return;
    const n = updates.map.size;
    b.classList.toggle("has-update", n > 0);
    b.title = n ? "Add-ons · " + n + " update" + (n === 1 ? "" : "s") + " available" : "Add-ons";
    paintUpdates();
  }

  function paintUpdates() {
    if (!updateLine?.isConnected) return;
    updateLine.replaceChildren();
    const n = updates.map.size;
    if (!n) return;
    updateLine.append(el("span", null, n + " update" + (n === 1 ? "" : "s") + " available"));
    const all = button(updates.running ? "Updating…" : "Update all", updateAll, true);
    all.disabled = updates.running || !!servers.job || !!job;
    updateLine.append(all);
  }

  async function updateOne(id) {
    return id === "debugpy" ? installDebugpy() : installServer(id);
  }

  async function updateAll() {
    if (updates.running) return;
    updates.running = true;
    paintUpdates();
    let failed = 0;
    try {
      for (const id of [...updates.map.keys()]) {
        if (!(await updateOne(id))) failed++;
      }
    } finally {
      updates.running = false;
      badge();
    }
    if (!failed) toast("All add-ons are up to date", "info", 3000);
  }

  function serverStatus() {
    return TA().core.invoke("tools_status").catch(() => null);
  }

  async function paintServers() {
    const live = [...servers.cards].filter((c) => c.isConnected);
    servers.cards = new Set(live);
    if (!live.length) return;
    const st = await serverStatus();
    for (const card of live) {
      if (!card.isConnected) continue;
      const id = card.dataset.provider.slice(5);
      const s = st?.servers.find((x) => x.id === id);
      const { box, btns, setStatus, clear } = K().cardParts(card);
      clear();
      if (!s) { setStatus("Could not check"); continue; }
      if (servers.job && servers.id === id) {
        setStatus(pick.running ? "Downloading · " + (pick.done + 1) + " of " + pick.total : "Downloading…");
        box.append(servers.job.el);
        continue;
      }
      if (pick.running && pick.ids.has(id)) {
        setStatus("Waiting in the queue");
        continue;
      }
      if (s.broken && !s.system) {
        setStatus("Files missing");
        box.append(el("div", "ai-ollama-hint", "This add-on was installed, but its files are gone. Repair downloads it again."));
        const b = button("Repair", () => installServer(id), true);
        b.disabled = !!servers.job || pick.running;
        btns.append(b, button("Remove", () => removeServer(id)));
        continue;
      }
      if (s.installed) {
        const next = updates.map.get(id);
        if (next) setStatus("Update available · " + TOOLS[id].name + " " + s.version + " → " + next, true);
        else setStatus("Ready · " + TOOLS[id].name + (s.version && s.version !== "test" ? " " + s.version : "") + " add-on", true);
        if (s.source === "open-vsx") box.append(el("div", "ai-ollama-hint", "Installed from Open VSX because the usual download did not work on this computer."));
        if (updates.unreachable.has(id)) box.append(el("div", "ai-ollama-hint", "Its download site could not be reached on the last check. The installed version keeps working, and Cooper tries again on its own."));
        if (next) {
          const b = button("Update", () => updateOne(id), true);
          b.disabled = !!servers.job;
          btns.append(b);
        }
        btns.append(button("Remove", () => removeServer(id)));
        continue;
      }
      if (s.system) {
        setStatus("Ready · found on this computer", true);
        continue;
      }
      const alt = id === "codelldb" ? await nativeDebugger() : null;
      if (alt) {
        setStatus("Ready · uses " + alt + " on this computer", true);
        box.append(el("div", "ai-ollama-hint", "Install CodeLLDB only if debugging with " + alt + " does not work for you."));
        btns.append(picker(id), button("Install", () => installServer(id)));
        continue;
      }
      if (!s.supported) {
        setStatus(TOOLS[id].unsupported ? "Not installed" : "Not available on this system");
        if (TOOLS[id].unsupported) box.append(el("div", "ai-ollama-hint", TOOLS[id].unsupported));
        continue;
      }
      if (s.needs) {
        const need = { go: ["Go", "Go"], dotnet: [".NET", "the .NET SDK"], ruby: ["Ruby", "Ruby"], elixir: ["Elixir", "Elixir and Erlang"], git: ["Git", "git"], nim: ["Nim", "Nim"], crystal: ["Crystal", "Crystal"], erl: ["Erlang", "Erlang/OTP"], perl: ["Perl", "Perl"], pwsh: ["PowerShell", "PowerShell 7 (pwsh)"], powershell: ["PowerShell", "Windows PowerShell"] }[s.needs] || [s.needs, s.needs];
        setStatus("Needs " + need[0]);
        box.append(el("div", "ai-ollama-hint", "Install " + need[1] + " first; Cooper then sets up " + TOOLS[id].name + " with it."));
        continue;
      }
      setStatus("Not installed");
      const node = s.kind === "npm" && !s.node ? " Node.js 18 or newer was not found, so Cooper first downloads it (about 30 MB) for its own use." : "";
      box.append(el("div", "ai-ollama-hint", SOURCE[s.kind] + node + " No password is needed."));
      const b = button("Install", () => installServer(id), true);
      b.disabled = !!servers.job || pick.running;
      btns.append(picker(id), b);
    }
    for (const id of [...pick.ids]) if (!canPick(st?.servers.find((x) => x.id === id))) pick.ids.delete(id);
    if (filterBox?.value.trim()) applyFilter();
    else paintPick();
  }

  let usageLine = null;

  async function usage() {
    if (!usageLine?.isConnected) return;
    let u = null;
    try { u = await TA().core.invoke("addons_usage"); } catch (_) {}
    if (!u || !usageLine.isConnected) return;
    const total = u.ollama + u.ollama_models + u.whisper + u.piper + u.debugpy + (u.lsp || 0);
    usageLine.textContent = total ? "Add-ons use " + K().size(total) + " on this computer" + (u.ollama_models ? " · Ollama models " + K().size(u.ollama_models) : "") : "No add-ons are installed yet";
  }

  function page() {
    const host = document.getElementById("panel-addons");
    if (!host) return null;
    const body = el("div", "addons-page");
    body.append(el("div", "addons-intro", "Extra programs Cooper can download and remove for you. Each one is optional; nothing is installed until you press Install."));
    usageLine = el("div", "addons-usage", "Measuring…");
    updateLine = el("div", "addons-updates");
    filterBox = document.createElement("input");
    filterBox.type = "text";
    filterBox.className = "themed-input addons-filter";
    filterBox.placeholder = "Filter add-ons (language, tool)…";
    filterBox.autocomplete = "off";
    filterBox.spellcheck = false;
    filterBox.addEventListener("input", applyFilter);
    pickBar = el("div", "addons-pick");
    body.append(usageLine, updateLine, filterBox, pickBar);

    const ai = C().section("AI", "Run models, voice input and read-aloud on this computer, offline.");
    const ollamaCard = C().card({ id: "ollama", title: "Ollama (local models)", tag: "Local · free", blurb: "Runs open AI models on this computer. Nothing you type leaves your machine.", status: "Looking for Ollama…", actions: [] });
    const whisperCard = C().card({ id: "whisper", title: "Whisper (voice input)", tag: "Local · free", blurb: "Turns what you say into text on this computer, offline. Without it, voice input uses Gemini.", status: "Looking for Whisper…", actions: [] });
    const piperCard = C().card({ id: "piper", title: "Piper (read answers aloud)", tag: "Local · free", blurb: "Reads the assistant's answers aloud with a natural voice, offline. Without it, Gemini or the system voice is used.", status: "Looking for Piper…", actions: [] });
    const searchCard = C().card({ id: "codesearch", title: "Code search model", tag: "Local · free", blurb: "Lets the assistant find code by what it does, not only by its words, using a small model in Ollama.", status: "Checking…", actions: [] });
    ai.append(ollamaCard, whisperCard, piperCard, searchCard);

    const groups = {
      git: C().section("Version control", "Track changes and work with GitHub."),
      debug: C().section("Debugging", "Step through code, stop at breakpoints and look at variables."),
      format: C().section("Formatting and checks", "Tidy code on Format and on save, and find mistakes before running it."),
      lsp: C().section("Language servers", "Completion, error checks and go to definition in the editor. A server already on this computer is used first."),
      other: C().section("More", "Other helpers."),
    };
    const pyCard = C().card({ id: "debugpy", title: "Python debugger", tag: "Free", blurb: "debugpy, the debugger Visual Studio Code uses for Python. Needed to debug .py files.", status: "Checking…", actions: [] });
    groups.debug.append(pyCard);
    servers.cards = new Set();
    for (const [id, info] of Object.entries(TOOLS)) {
      const c = C().card({ id: "tool-" + id, title: info.title, tag: info.name, blurb: info.blurb, status: "Checking…", actions: [] });
      servers.cards.add(c);
      groups[info.group].append(c);
    }
    const extSection = window.app.extensions?.section?.();
    const skillSection = window.app.aiSkills?.section?.();
    const mcpSection = window.app.mcp?.section?.();
    const acpSection = window.app.acp?.section?.();
    body.append(...(extSection ? [extSection] : []), ...(skillSection ? [skillSection] : []), ai, ...(acpSection ? [acpSection] : []), ...(mcpSection ? [mcpSection] : []), ...Object.values(groups).filter((g) => g.querySelector(".ai-card")));
    host.replaceChildren(body);

    const ctx = {
      use: async (id) => { await C().use(id); window.app.aiOllama?.repaint?.(); },
      render: () => window.app.aiOllama?.repaint?.(),
    };
    window.app.aiOllama?.mount(ollamaCard, ctx);
    window.app.aiWhisper?.mount(whisperCard);
    window.app.aiPiper?.mount(piperCard);
    window.app.codeSearch?.mount(searchCard);
    cards.add(pyCard);
    paintDebugpy(pyCard);
    paintServers();
    usage();
    paintUpdates();
    checkUpdates(false);
    return body;
  }

  function show(focus) {
    const right = document.getElementById("right-panel");
    if (!right?.classList.contains("open") || right.dataset.view !== "addons") window.ui.togglePanel("addons");
    page();
    if (focus) {
      const c = document.querySelector('#panel-addons .ai-card[data-provider="' + focus + '"]');
      if (c) {
        c.scrollIntoView({ block: "nearest" });
        c.classList.add("is-flash");
        setTimeout(() => c.classList.remove("is-flash"), 1200);
      }
    }
  }

  document.addEventListener("cooper:right-view", (e) => {
    if (e.detail?.view === "addons" && e.detail.open && !document.querySelector("#panel-addons .addons-page")) page();
  });

  setTimeout(() => checkUpdates(false).catch(() => {}), 8000);
  setInterval(() => checkUpdates(false).catch(() => {}), CHECK_EVERY);

  window.app.addons = { show, page, installDebugpy, debugpyLib, installServer, installPicked, uninstall, catalog, info: (id) => TOOLS[id] || null, picked: () => [...pick.ids], checkUpdates, updates: () => new Map(updates.map), busy: () => !!job || !!servers.job || pick.running };
})();
