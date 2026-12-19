<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="128" alt="Cooper Studio logo">
</p>

<h1 align="center">Cooper Studio</h1>

<p align="center">
  A fast, modern code editor with an AI assistant that can drive all of it.<br>
  For Linux, macOS and Windows.
</p>

---

Cooper Studio is a desktop code editor built with [Rust](https://www.rust-lang.org),
[Tauri](https://tauri.app) and the [Monaco](https://microsoft.github.io/monaco-editor/)
engine, with no heavy framework in between. It does everything you expect from a
full IDE, and it opens faster and uses less memory than VS Code and Zed.

Every part of Cooper can be reshaped. Add, change or remove anything with an
extension, write one yourself, or ask the AI assistant to write and install it
for you. The assistant can also read and change your project, run commands, and
control Cooper itself.

<p align="center">
  <img src="docs/screenshots/cooper-ai-inline-edit.webp" alt="Cooper Studio: the AI edits code inline and you accept or reject the change, while the assistant explains the project in the side panel">
</p>

## Free and open source

Cooper Studio is completely free. There is no paid plan, no account to create,
no trial and no feature held back. The whole source code is here under the
[GNU General Public License v3.0 or later](LICENSE): read it, build it yourself, change it and share
it. Every copy and every fork must stay free and open source under the same
license, so nobody can turn Cooper into a closed product.

Linux distributions and app stores such as Flathub, Debian, Fedora, Arch,
Homebrew and winget are welcome to package Cooper Studio under its own name and
logo; see [TRADEMARK.md](TRADEMARK.md#packages-from-distributions-and-app-stores).

The AI assistant works with your own key for the service you choose, or fully
offline with a local model through Ollama. Cooper itself never charges you.

> Cooper Studio is in **beta**. Expect some rough edges, and keep your work in git.

## Screenshots

| | |
|---|---|
| ![AI chat](docs/screenshots/cooper-ai-chat.webp) | ![Git diff](docs/screenshots/cooper-git-diff.webp) |
| The AI assistant reads your project and answers in the side panel | Side-by-side diff in source control |
| ![Debugger](docs/screenshots/cooper-debugger.webp) | ![Terminal](docs/screenshots/cooper-terminal.webp) |
| Built-in debugger with breakpoints and variables | Integrated terminal, each command in its own block |
| ![Markdown preview](docs/screenshots/cooper-markdown-preview.webp) | ![Split view](docs/screenshots/cooper-split-view.webp) |
| Markdown preview next to the source | Split editors |
| ![Themes](docs/screenshots/cooper-themes.webp) | ![GitHub Light theme](docs/screenshots/cooper-github-light-editor.png) |
| Built-in editor themes | Light themes too: GitHub Light |

## Install

### Linux

Run this in a terminal:

```bash
curl -fsSL https://github.com/sheolware-art/cooper-studio/releases/latest/download/install.sh | sh
```

Or download `cooper-studio-<version>-linux-x86_64.sh` (or `-aarch64.sh`) from
the releases page and run `bash` on it, or double-click it and choose **Run**.
It asks for your password and installs Cooper Studio for everyone on the
computer:

- the program goes to `/opt/cooper-studio`
- the `cooper-studio` command is added
- Cooper appears in your applications menu

If WebKitGTK 4.1 is missing, the installer offers to install it with your
package manager (pacman, apt, dnf or zypper). Cooper runs on Ubuntu 22.04,
Debian 12, Fedora 36 and newer, Arch and CachyOS.

To uninstall, right-click Cooper Studio in the applications menu and choose
**Uninstall Cooper Studio**, or run `/opt/cooper-studio/uninstall.sh`. Your
settings stay in `~/.local/share/com.cooper.studio` unless you choose to delete
them.

### macOS

Run this in Terminal:

```bash
curl -fsSL https://github.com/sheolware-art/cooper-studio/releases/latest/download/install-mac.sh | sh
```

It puts Cooper Studio in Applications and adds the `cooper-studio` command.
It works on Apple silicon and Intel Macs with macOS 11 or newer. To remove it,
run the same command with `sh -s -- --uninstall` at the end.

A `.dmg` is on the releases page too. Cooper Studio is not signed by Apple
yet, so a downloaded `.dmg` is blocked the first time: open **System Settings →
Privacy & Security** and click **Open Anyway**. The Terminal command above
avoids this.

### Windows

Download `Cooper.Studio_<version>_x64-setup.exe` from
[Releases](https://github.com/sheolware-art/cooper-studio/releases) and run it. You can
also do this from PowerShell:

```powershell
irm https://raw.githubusercontent.com/sheolware-art/cooper-studio/main/install.ps1 | iex
```

The installer installs Cooper for your user only, so it does not need
administrator rights.

The installer is not code-signed yet. Windows SmartScreen may say
**"Windows protected your PC"** or show an unknown publisher. To continue,
click **More info**, then **Run anyway**.

### Updates

Cooper checks for a new version once a day, and you can check from
**Settings → About** or with **Check for updates** in the command palette. When
one is ready, an **Update to x.y.z** button appears in the status bar.

- On Windows, Cooper downloads the update and restarts. It asks you to save
  open files first.
- On Linux, Cooper downloads the new installer from the releases page, checks
  that it is signed with Cooper's key, and runs it: your computer asks for your
  password in its own window, the new version replaces the old one in
  `/opt/cooper-studio` with your settings kept, and Cooper restarts. (A copy
  installed another way, such as a self-built one, still opens the releases
  page.)

Every update is signed. Cooper refuses an update whose signature does not match
its built-in key.

### Restricted mode

The first time you open a folder, Cooper asks whether you trust the authors of
its files. In restricted mode Cooper does not run code that comes with the
project: no language servers, tasks, package scripts, tests, debugger,
project formatters or Run code, and the AI asks before every change. You can
still read, edit, search and use git. Click **Restricted** in the status bar
to trust the folder later, or trust a whole parent folder at once. Turn the
question off in **Settings → Files**.

### Reporting a bug

Open **Settings → About → Report a bug** (or **Help: Report a bug** in the
command palette). Cooper fills in the version, your system and the latest
errors, hides API keys, and shows you everything first. Nothing is sent by
itself: copy it, or open it as a new issue on GitHub. **Show log** shows
Cooper's log file, which never grows past 1 MB.

## Features

**Editor**
- Monaco editor: multi-cursor, minimap, and folding
- Find and replace across files, plus a command palette and customisable keys
- Emmet abbreviations in HTML, CSS and JSX (`ul>li*3`, `m10`)
- Your own snippets in VS Code's format (**Settings → Editor → My snippets**)
- A preview before **Replace all** in the project, with each file ticked or not
- Compare two folders (select both in the file tree, then right-click)
- Many built-in themes, plus VS Code colour themes and file icon themes
  (**Settings → Appearance → File icon theme**)
- File explorer, tabs, split view, and diffs
- In the file tree, the folders you are inside stay at the top while you
  scroll; typing finds files, and the **Filter** switch hides the rest; Home,
  End, PageUp and PageDown move through the rows
- Renaming or moving a file updates the imports that point at it, when the
  language server can (TypeScript and JavaScript with vtsls, Rust with
  rust-analyzer and others); Ctrl+Z puts both back
- Image, PDF and Markdown viewers
- Local history: every save is kept, so you can compare with or go back to an earlier version
- Settings search, new windows (Ctrl+Shift+N), and VS Code's `.vscode/tasks.json` and `launch.json`
- Zen mode (Ctrl+Alt+Z): only the editor, centered and full screen; Esc brings everything back
- Errors at the end of their line, like Error Lens: errors only by default,
  or warnings and notes too, or off (**Settings → Editor → Errors at the end
  of the line**)
- A **TODO** tab in the bottom panel lists the TODO, FIXME, HACK, XXX and BUG
  notes of the project by file; click one to open it at its line
- `.http` and `.rest` files work like REST Client: requests between `###`,
  `@name = value` variables, and a **Send request** button above each request.
  The answer shows under it with status, time, headers and pretty JSON. Only
  `http://` and `https://` addresses are sent

**Languages**
- Highlighting for a long list of languages, with VS Code's own TextMate grammars for 56 languages, among them Mojo, Zig, Gleam, Odin, V, C3, MoonBit, Nim, Crystal, Lean, Nushell, Typst, Svelte, Vue, Astro, MDX, Marko, templ, TypeSpec, WIT, Move, Cairo, Vyper, Cadence, Clarity, WGSL, Prisma, Pkl, KDL, CUE, Rust, Go, Swift, Kotlin, Dart, Julia and Elixir
- Language servers (LSP): completion, errors, go to definition, rename, formatting, semantic colouring in your theme's colours, folding, clickable links, smart selection and linked tag editing
- An Outline under the file tree, breadcrumbs, symbol search in the file (Ctrl+Shift+O) and the project (Ctrl+T), and the call hierarchy (Alt+Shift+H)
- Debuggers (DAP) with conditional and hit count breakpoints, logpoints and watch expressions
- Cooper can download the language servers, formatters and debuggers for you from **Add-ons**

**Terminal and tasks**
- Built-in terminals where each command is a card with its exit status, time
  and folder; collapse, copy or run it again. The command stays on top while
  you scroll through a long output, and Ctrl+Up / Ctrl+Down jump between
  commands. A command paused with Ctrl+Z is marked as paused until fg brings
  it back
- Full-screen programs (vim, nano, less, htop, Python and Node prompts) run in
  a real terminal engine, with pictures (Sixel, iTerm), links and clipboard
- Quick fixes without AI on a failed command: free a port that is in use and
  run again, push with the upstream git suggests, and "did you mean" for a
  mistyped command. **Fix with AI** is there too
- Clickable errors and file paths, errors sent to Problems, find with regex,
  up to four split terminals, and typing into all of them at once
- Maximize the panel (the arrow next to Close, or double-click its title bar),
  and Ctrl+= / Ctrl+- / Ctrl+wheel change the terminal's font size
- Move the terminal into an editor tab to put it beside your code, and back to
  the panel when you like; its tabs, output and running commands come along
- Run and debug buttons that pick the right command for your project

**Git and GitHub**
- Changes view, staging, commits, branches, and change markers in the gutter
- Merge conflicts resolved in one click (Accept current / incoming / both), line blame, file history with compare, and stashes
- GitHub sign-in, publish and clone, pull requests created from Cooper, and pull request reviews written by the AI
- Pull requests reviewed by themselves, like Cursor's Bugbot: while Cooper is
  open, every new or updated pull request of the project is read by the second
  reviewer and you get a notification (**Settings → AI → Review new pull
  requests**). The findings wait in **Pull request reviews**; nothing is posted
  to GitHub until you press **Post as review**.

**Testing and notebooks**
- Test explorer for common test frameworks
- Jupyter notebooks (`.ipynb`) with real kernels

**Remote**
- Open folders over SSH, inside Docker or Podman containers, and in WSL on Windows
- Forward a port from the SSH server to this computer: Cooper lists the ports the server listens on (click **SSH: …** in the status bar)

**Profiles and settings sync**
- Profiles: each keeps its own settings, shortcuts, look, toolbar and commands, and you switch between them in one click (**Settings → Profiles and sync**)
- Keep your settings, keys, snippets and extensions in a private GitHub Gist

**AI assistant**
- Works with Claude, Gemini, OpenAI, Grok, Mistral, DeepSeek, OpenRouter, and others
- Cost autopilot: **Auto model** gives each Claude request the model it needs
  (Haiku for a simple question, Sonnet for ordinary work, your chosen model for
  planning, debugging and big changes) and says why under each answer; a
  **budget per answer** makes the assistant ask before one answer costs more;
  and a chip under the message box shows what the chat and today have cost.
- Add any new AI service yourself: pick whether it speaks the OpenAI, Claude or Gemini API, then enter its address and key
- Works with local models through Ollama, and works without internet: **Offline
  mode** (Settings → AI, or **Work offline** in the command palette) runs the
  assistant, tasks, Tab and code search on this computer in one step, and
  installs what is missing. When the internet drops, a request that cannot
  reach its AI service is answered by the local model instead, and the chat
  says so.
- Reads, writes and runs code in your project. You see each change in the
  file tree and the editor as it happens, and you can stop it at any time.
- Lean back and watch: each file streams into a live view as the AI types it,
  edits type themselves into the whole file, the changed lines light up, and
  new or edited files get a short mark in the file tree.
- The AI checks its own work: after it changes files, Cooper runs the project's
  lint, type check and tests (found in `package.json`, Cargo, Go, Python or a
  Makefile, or listed in `.cooper/checks.json`), shows a report, and gives any
  failure back to the AI to fix, up to three rounds. Background tasks check
  their own copy, so when several models do the same task you see whose result
  passes.
- A second reviewer: after the AI changed files, another model (from another
  AI service you connected, or another Claude model) reads the changes and
  reports real problems only. They show under the changed files and on the
  blocks in the editor, with **Ask to fix**. Background tasks are reviewed too.
- Review the AI's changes block by block: each block it changed stays marked
  in the editor, with the old lines shown above it, until you accept or reject
  it (**Alt+Y** / **Alt+N**, or **Alt+Shift+Y** / **Alt+Shift+N** for the whole
  file). Rejecting puts the old lines back and saves the file, Ctrl+Z brings the
  block back, and the AI is told what you rejected. Your own edits around the
  blocks are not mixed in. Turn it off in **Settings → AI**.
- Follows your project rules: `AGENTS.md`, `CLAUDE.md` and `COOPER.md`, Cursor's
  `.cursorrules` and `.cursor/rules/*.mdc` (with `alwaysApply`, `globs` and
  `description`), `.cooper/rules/`, `.windsurfrules` and
  `.github/copilot-instructions.md`. A rule with globs, or an `AGENTS.md` inside a
  subfolder, is given to the AI the first time it reads or changes a matching
  file; a rule with only a description is listed so the AI reads it when it is
  relevant.
- Uses [Agent Skills](https://agentskills.io), the open format that Claude
  Code, Codex, Gemini CLI, VS Code and others use: folders with a `SKILL.md` in
  `.cooper/skills`, `.agents/skills` or `.claude/skills`, in the project and in
  your home folder. The AI sees each skill's name and description, loads the
  full instructions and the skill's other files only when a task needs them,
  and keeps a loaded skill when a long chat is summarized. Type `/skill-name`
  to use one yourself. Project skills load only in folders you trust, and
  **Add-ons → Skills** lists them, with any problems, and turns each one on or
  off. A skill's scripts run like any other command, so the AI asks first.
- A browser for the AI: it opens your web app (or any page) in your Chrome,
  Chromium, Edge or Brave with a separate profile, reads it as numbered
  elements, clicks, types, presses keys, takes screenshots, and reads console
  errors and failed requests, so it can test and debug what it builds. Local
  pages need no approval; other sites do, unless you give full control. It runs
  hidden unless you turn on **Settings → AI → Show the AI's browser window**.
- Hooks in Cursor's format: put `.cursor/hooks.json` or `.cooper/hooks.json` in
  the project and your scripts run at points of the AI's work
  (`beforeSubmitPrompt`, `beforeShellExecution`, `beforeMCPExecution`,
  `beforeReadFile`, `afterFileEdit`, `afterShellExecution`, `stop`). They read
  the event as JSON on stdin and can allow, deny or ask (`{"permission": ...}`,
  or exit code 2 to deny), run a formatter after edits, or send a follow-up
  message when the AI stops. Hooks run only in folders you trust.
- Code search by meaning for the AI (`find_code`) with no setup: when you open
  a folder, Cooper gets a small built-in model once (Model2Vec potion-base-8M,
  about 30 MB) and indexes the project on this computer; after that it works
  without internet. If Ollama and its search model are installed it uses them,
  and you can pick the embeddings of OpenAI, Gemini or Mistral instead
  (**Add-ons → Code search**); with a service, your code is sent to it only for
  the projects you choose to index.
- Attach context with **@**: files and folders, `@terminal`, `@git`,
  `@problems`, `@commit:` (a commit and its changes), `@branch:` (what this
  branch changed compared with another), `@chat:` (an earlier chat),
  `@rule:` (a project rule), `@symbol:` (a function or class with its code,
  found by the language server or by a quick search), `@pr:` (a GitHub pull
  request with its changes) and `@docs:` (a documentation page; the pages you
  use are kept in the list).
- Using Claude Code with your Claude plan instead? Start it from the
  terminal's right-click menu or the command palette (**Start Claude Code**):
  it runs in Cooper's terminal, and the files it changes open in
  Cooper with the changed lines lit (also available for any other program:
  **Settings → AI → Show files other programs change**). When Claude Code
  starts in Cooper's terminal, Cooper tells it, with Claude Code's own
  `--append-system-prompt` option, that it runs inside Cooper, which folder is
  open and how the preview works. Cooper never touches your Claude sign-in;
  Claude Code handles it.
- Controls Cooper itself: theme, layout, toolbar, shortcuts, macros, language
  servers, the debugger, and undo. You just ask.
- Inline edits (Ctrl+I), voice input (Whisper), and spoken replies (Piper)
- Suggestions while typing that predict your next edits, like Cursor Tab: the
  AI sees the whole file (for a very large one, the part around the cursor plus
  every line that uses a name you just changed) and your recent edits, and can
  suggest edits anywhere in it, such as every other use of a name you renamed.
  It also sees what your other open tabs define, and when you use a name that
  is defined elsewhere in the project but not imported, it suggests the import.
  A change shows in a box beside its line with the old part struck through; Tab
  jumps to an edit further away, Tab again accepts it and moves on to the next
  one. Turn them on in **Settings → AI**; **Complete at the cursor only** is
  there for small local models.
- Reads web pages and documentation for you, and reviews GitHub pull requests (you approve before anything is posted)
- Keeps local models current: any Ollama model by name, every Whisper model on Hugging Face, and update buttons for Ollama, Whisper and your models
- Helpers (sub-agents): for a big question the assistant can send up to four
  helpers that research parts of the project at the same time with read-only
  tools and report back, so its own context stays small. They show in **Tasks**.
- Background tasks (Ctrl+Enter, or **Tasks**) work in their own copy of the
  project, a git worktree that starts from your current files, so they never
  touch your work while they run. Tick several models to have each do the same
  task side by side, then **Review** the changes and **Apply** the best one
  (each block then waits for review in the editor) or **Discard** them.
- Can write Cooper extensions for you and install them
- Lets other coding agents answer in the chat through the Agent Client
  Protocol (ACP): Claude Agent, Codex, Gemini CLI, GitHub Copilot, Cursor,
  OpenCode and the rest of the [ACP registry](https://agentclientprotocol.com),
  with your own account or subscription and no API key in Cooper. Find them in
  **Add-ons → Agents** (Cooper checks each download's SHA-256), or add your own
  with its command, then pick one with the **Agent** button in the chat. An
  agent reads and writes only the files of the open project through Cooper,
  its changes wait for block-by-block review, its terminal commands show live,
  and its permission requests come with its own options; in Full control
  Cooper answers them for you, except for risky commands. An agent also gets
  the MCP servers you set up in Cooper (by default only those without keys or
  tokens; **Add-ons → Agents** lets you give it all or none), and a saved
  agent chat goes on in the agent's own session when the agent can resume it
- Connects to MCP servers, including ones that need an OAuth sign-in. It
  speaks the current MCP version (2026-07-28: no session, the version in every
  request) and older servers alike: it asks a server which it speaks, falls back
  when it is an older one, and remembers the answer for the next start

### Extensions

A Cooper extension is a folder with a `cooper-extension.json` file. With
extensions you can add, change or remove anything in Cooper:

- languages, language servers, themes, snippets, formatters and debuggers
- test frameworks, notebook kernels for any language, and tasks
- commands, shortcuts, toolbar and status bar items, styles, and hiding parts
  of Cooper
- settings, MCP servers, AI slash commands and AI instructions
- scripts that run inside Cooper with full access

Cooper shows what an extension runs and asks before adding it. This happens
even when the AI assistant writes the extension. You can turn any extension off
with one click.

You can also use VS Code extensions: search [Open VSX](https://open-vsx.org)
in **Add-ons → Extensions** and press **Install**, or add a `.vsix` file with
**Add VS Code extension…**. Cooper takes their languages, colouring, colour
themes, file icon themes and snippets and keeps them as a Cooper extension. Before downloading
it says what an extension adds, and it checks each download's SHA-256. VS Code
extension code does not run in Cooper, so commands, views and other parts that
need it are left out, and the card says which.

Cooper also comes with official extensions that stay off until you install
them from **Add-ons → Extensions**: **Git Graph** (the commit history as a
graph), **Test Coverage** (covered and missed lines in the editor),
**Merge Editor** (resolve conflicts in three panes) and **Vim Mode** (Vim keys
in the editor). Their code is in
`src/official/` and is a good starting point for your own. See [EXTENSIONS.md](EXTENSIONS.md), or ask the AI assistant to
write one for you.

## Build from source

You need:

- [Rust](https://rustup.rs) (stable)
- [Node.js](https://nodejs.org) 20 or newer
- the Tauri system packages for your OS (see the
  [Tauri prerequisites](https://tauri.app/start/prerequisites/))

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm run build
```

- `npm run dev` runs Cooper from source.
- `npm run build` makes the installers in `src-tauri/target/release/bundle/`.
- To run the end-to-end tests, run `npm run test:e2e`.
- To record a 4K promo video of a part of Cooper, run `npm run promo -- terminal`
  (Linux; needs Xvfb, xdotool and ffmpeg with VAAPI). Set `COOPER_PROMO_OUT` to
  choose the folder; the default is `~/Videos/cooper-promo`. It runs inside a
  6 GB memory limit (systemd-run) so a runaway recording cannot take the
  whole desktop down.

To build and install Cooper on this Linux computer in one step, double-click
`build-and-install.sh` (or run it in a terminal). It installs for your user
only; right-click Cooper Studio in the applications menu to uninstall it.

A build you make yourself must not be published as "Cooper" or "Cooper Studio";
see the license section below.

## License

Cooper Studio has two kinds of license:

| What | License |
| --- | --- |
| The source code | [GNU General Public License v3.0 or later](LICENSE). You may use, change and share it. Anything you build from it must be shared under the same license, with its source code. |
| The **Cooper** and **Cooper Studio** names, the hen logo and the other brand assets | **Not** open source. All rights reserved. See [TRADEMARK.md](TRADEMARK.md). |

In short:

- **You can** fork the code.
- **You must** give your fork its own name and logo.
- **You can** say your fork is "based on Cooper Studio".

Third-party parts keep their own licenses; they are listed in [NOTICE](NOTICE).
These include Monaco, xterm.js, the themes and the provider logos. Add-ons that
Cooper downloads for you, such as language servers and AI models, also come
under their own licenses.

## Author

Made by **Mustafa Anik** at **Sheolware** ([sheolware.com](https://sheolware.com)).

Copyright 2026 Mustafa Anik, Sheolware.
