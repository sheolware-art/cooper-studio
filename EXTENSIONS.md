# Writing a Cooper extension

A Cooper extension is a folder with a `cooper-extension.json` file in it.
With extensions you can add, change or remove anything in Cooper.

Most parts only describe what to add:

- **Editing**
  - `languages`: file types, colouring, and comment and bracket rules
  - `languageServers`: completion, errors and go to definition, through LSP
  - `themes`: editor colour themes, in Monaco format or as a VS Code theme file
  - `iconThemes`: file and folder icons for the file tree and tabs, in VS Code's icon theme format
  - `snippets`: in the VS Code snippet format
  - `formatters`: a program that reads the file on stdin and writes the result to stdout
  - `debuggers`: a Debug Adapter Protocol (DAP) program
- **Running code**
  - `testFrameworks`: new kinds of tests in the test explorer
  - `notebookKernels`: run notebooks in languages other than Python, or replace the Python kernel
  - `tasks`: named terminal commands, such as build, deploy or lint
- **Cooper's own controls**
  - `commands`: new entries in the command palette, made of steps
  - `keybindings`: keyboard shortcuts
  - `toolbar` and `statusBar`: new buttons and status bar items
  - `styles` and `hide`: change how Cooper looks, or hide any part of it
  - `settings`: set Cooper's settings
- **The assistant**
  - `mcpServers`: give the assistant new tools through MCP
  - `aiCommands`: new slash commands in the AI chat
  - `aiInstructions`: rules the assistant always follows

`scripts` are different: they are JavaScript that runs inside Cooper with full
access. A script can change anything, from the editor to the AI panel to
Cooper's own features.

Users add an extension from **Add-ons → Extensions → Add extension…** and pick
the folder. Cooper copies it into its own data folder. Before it does, it shows
the user every program the extension runs or downloads, and every script.

An extension can be turned off without removing it: use **Turn off** on its
card, ask the assistant, or run **Turn off all extensions** from the command
palette if something stops working.

## From a VS Code extension

Cooper can take a VS Code extension in two ways:

- **Search Open VSX** in **Add-ons → Extensions**: type a name such as
  `dracula` or `kotlin`, pick a kind if you like (themes, languages, snippets),
  and press **Install**. Before anything is downloaded, Cooper reads the
  extension's `package.json` from [Open VSX](https://open-vsx.org) and tells you
  what it adds and what it leaves out, or that there is nothing it can use.
  Then it downloads the `.vsix`, checks it against the SHA-256 that Open VSX
  lists, and adds it. When a newer version is out, the button says **Update**.
  Searching only happens when you press Enter or **Search**.
- **Add VS Code extension…** takes a `.vsix` file you already have.

You can also ask the assistant: it searches Open VSX, and asks you before it
adds anything. Either way Cooper reads the extension's `package.json` and keeps
the parts that are only data:

| In the VS Code extension | In Cooper |
|---|---|
| `contributes.languages` (with `language-configuration.json`) | `languages` |
| `contributes.grammars`, JSON or plist | the language's `grammar`, or `grammars` for embedded and injected ones |
| `contributes.themes`, with `include` and `.tmTheme` files | `themes` |
| `contributes.iconThemes` with SVG, PNG or JPG icons | `iconThemes` |
| `contributes.snippets` | `snippets` |

Names and descriptions written as `%key%` are taken from `package.nls.json`.
JSON files with comments are cleaned up, plist grammars and themes are turned
into JSON, and the extension's licence file is kept next to them. The new
extension is called `publisher.name` in lowercase, so adding a newer `.vsix` of
the same extension replaces the old one.

VS Code extension code (`main` or `browser`) does not run in Cooper. Commands,
shortcuts, views, settings, debuggers and the other parts that need it are
left out. An icon theme that draws its icons with a font is left out too. Cooper lists them before you add the extension and on its
card. An extension pack only names other extensions: add each one by itself.

The `cooper-extension.json` that Cooper writes has a `vscode` field with the
extension's id and what was left out. You can open the extensions folder and
change the result like any other extension.

## Let the assistant write it

You do not have to write the files yourself. Press **Create with AI…** in
Add-ons → Extensions, or just ask Cooper's assistant, for example "make an
extension for .barn files with these keywords" or "add a theme like Solarized".
The assistant reads this guide, writes the files and installs the extension.
If something is wrong, Cooper tells the assistant what, and it fixes it. You
are always asked before an extension that runs a program is installed.

## A complete example

```
hen-lang/
├── cooper-extension.json
├── syntaxes/hen.json
├── language-configuration.json
├── snippets/hen.json
├── themes/barn-color-theme.json
└── bin/henfmt
```

`cooper-extension.json`:

```json
{
  "name": "hen-lang",
  "displayName": "Hen Language",
  "version": "1.2.0",
  "publisher": "your-name",
  "description": "Everything for .hen files.",
  "license": "MIT",

  "languages": [
    {
      "id": "hen",
      "aliases": ["Hen"],
      "extensions": [".hen"],
      "filenames": ["Henfile"],
      "grammar": "syntaxes/hen.json",
      "configuration": "language-configuration.json"
    }
  ],

  "languageServers": [
    {
      "languages": ["hen"],
      "command": "hen-ls",
      "args": ["--stdio"],
      "roots": ["hen.toml"],
      "initializationOptions": {},
      "settings": {},
      "download": { "github": "your-name/hen-ls", "bin": "hen-ls" }
    }
  ],

  "themes": [
    { "id": "barn", "label": "Barn Night", "file": "themes/barn-color-theme.json" }
  ],

  "snippets": [
    { "language": "hen", "file": "snippets/hen.json" }
  ],

  "formatters": [
    { "languages": ["hen"], "command": "${extensionPath}/bin/henfmt", "args": ["--file", "${file}"] }
  ],

  "debuggers": [
    {
      "languages": ["hen"],
      "type": "hen",
      "label": "Hen debugger",
      "command": "hen-dap",
      "args": [],
      "request": "launch",
      "launch": { "program": "${file}", "cwd": "${workspaceFolder}" }
    }
  ]
}
```

## Fields

### Top level

| Field | Required | Notes |
|---|---|---|
| `name` | yes | Lowercase letters, digits, dots and dashes. It is also the folder name inside Cooper. |
| `version` | yes | Any text, for example `1.2.0`. |
| `displayName`, `publisher`, `description`, `license` | no | Shown on the extension card. |

An extension must add at least one of the parts below. Every file path is
relative to the extension folder and must stay inside it.

### `languages`

- `id`: the language id, for example `hen`. Using an existing id (such as
  `python`) adds file types or replaces the colouring of that language.
- `extensions`, `filenames`, `aliases`: lists of strings.
- `filenamePatterns` (optional): file name globs such as `*.hen.txt`.
- `firstLine` (optional): a regular expression for the first line of files that
  have no known file type, such as `^#!.*\bhen\b`.
- `grammar`: a file, or the object itself, in one of three forms:
  - **TextMate**: a VS Code `.tmLanguage.json` grammar (an object with
    `scopeName` and `patterns`). It is colored exactly like VS Code colors it,
    so the grammar from a language's VS Code extension can be used as it is
    (JSON only here; **Add VS Code extension…** converts `.tmLanguage` plist
    files for you).
  - **simple**: `{ "line": "#", "block": ["/*", "*/"], "strings": ["\""], "keywords": [...], "types": [...], "ignoreCase": false, "extra": [["@\\w+", "annotation"]] }`
  - **Monarch**: any object with a `tokenizer` (the format Monaco uses; regular
    expressions are written as strings).
- `configuration`: a VS Code `language-configuration.json` (comments, brackets,
  autoClosingPairs, surroundingPairs, wordPattern, indentationRules).

### `grammars`

TextMate grammars that have no language of their own: other grammars include
them by their scope name, or they add colouring inside other languages.

- `scopeName`: the scope, for example `source.hen.embedded`.
- `file`: the grammar (JSON, an object with `scopeName` and `patterns`).
- `injectTo` (optional): scopes it injects itself into, for example
  `["text.html.markdown"]` to colour `hen` code blocks in Markdown. Injections
  apply to languages opened after the extension loads.

### `languageServers`

- `languages`: which language ids it serves.
- `command`: a program name on PATH, or `${extensionPath}/...` for a program
  inside the extension.
- `args`, `roots` (files that mark a project root), `initializationOptions`,
  `settings` (sent as `workspace/didChangeConfiguration`), `languageId` (the id
  sent to the server, if it differs).
- `download` (optional): `{ "github": "owner/repo", "bin": "program-name" }`.
  The card then shows a **Download** button. Cooper picks the right file for the
  user's system from the latest GitHub release, checks that it runs, falls back
  to older releases if needed, and keeps it inside the extension folder.

### `themes`

- `file`: either a Monaco theme (`{ "base": "vs-dark", "inherit": true, "rules": [...], "colors": {...} }`)
  or a VS Code colour theme (`{ "type": "dark", "colors": {...}, "tokenColors": [...] }`).
- `label`: the name in Settings → Editor theme.

### `iconThemes`

- `id` and `label`: the name in Settings → Appearance → File icon theme.
- `file`: a VS Code file icon theme. Cooper reads `file`, `folder`,
  `folderExpanded`, `fileNames`, `fileExtensions`, `folderNames`,
  `folderNamesExpanded`, `languageIds`, and the `light` part, which is used in
  a light editor theme. A file name wins over its extension, and a longer
  extension (`test.js`) wins over a shorter one (`js`).
- `icons`: a JSON file that maps each `iconDefinitions` id to its picture:
  `{ "_js": { "svg": "<svg ...>" }, "_pkg": { "png": "<base64>" } }`. `jpg` works
  like `png`. When Cooper takes an icon theme from a `.vsix`, it writes this
  file for you.

### `snippets`

- `language` (or `languages`) and `file` in the VS Code snippet format:
  `{ "Name": { "prefix": "abc", "body": ["line 1", "line 2"], "description": "..." } }`.

### `formatters`

- `languages`, `command`, `args`. The file text is sent on stdin and the
  formatted text is read from stdout. `${file}` is the file's path.
- `okExitCodes` (optional): exit codes that still mean success, default `[0]`.

### `debuggers`

- `languages`, `command`, `args`, `type`, `label`, `request` (`launch` or `attach`)
  and `launch`: the arguments sent with the launch request.
- Variables: `${file}`, `${fileDirname}`, `${fileBasename}`,
  `${fileBasenameNoExtension}`, `${workspaceFolder}`, `${extensionPath}`.

### `testFrameworks`

Each entry adds a kind of test to the test explorer, and it is used before the
built-in kinds (pytest, Jest, Vitest, Go and Rust). This means an extension can
also replace one of them.

```json
"testFrameworks": [
  {
    "id": "bats",
    "label": "Bats",
    "files": "\\.bats$",
    "tests": "^@test \"(?<name>[^\"]+)\"",
    "command": "bats",
    "args": ["--tap", "${files}"],
    "argsAll": ["--tap", "-r", "."],
    "report": "tap",
    "root": [".git"]
  }
]
```

- `files`: a regular expression for the test file **names**.
- `tests`: a regular expression that finds the tests in a file. The test name is
  the `name` group, or else the first group.
- `command`, `args`: what runs the chosen tests. `argsAll`, if given, is used
  when all tests run.
- Variables you can use in the arguments:
  - `${files}`: every chosen file, as separate arguments
  - `${relativeFiles}`: the same files, as paths relative to `${cwd}`
  - `${tests}`: every chosen test name, as separate arguments
  - `${testsRegex}`: the chosen names as `^(a|b)$`
  - `${test}`: the first chosen test name
  - `${file}`, `${fileDirname}`, `${relativeFile}`: the first chosen file
  - `${workspaceFolder}`, `${cwd}`, `${extensionPath}`
  - `${report}`: a file path to write a JUnit report to
- `report`: how Cooper reads the results:
  - `tap`: TAP lines such as `ok 1 - name` (the default)
  - `junit`: a JUnit XML report written to `${report}`, or printed to stdout
  - `lines`: your own regular expressions in `passed`, `failed` and `skipped`,
    each with a `name` group (and an optional `message` group), matched against
    the output

  If nothing matches, every test passes or fails by the exit code.
- `root`: file names that mark the folder to run in. Cooper looks upward from
  the test file. `cwd` sets the folder directly.
- `env` (environment variables) and `timeout` (in seconds) are optional.

### `notebookKernels`

```json
"notebookKernels": [
  { "language": "r", "label": "R", "command": "Rscript", "args": ["${extensionPath}/kernel.R"] }
]
```

`language` must match the notebook's `kernelspec.language` (python, r, julia,
and so on). A kernel for `python` replaces Cooper's built-in Python kernel.

The kernel is a program that reads and writes one JSON object per line.

1. When it is ready, it prints `{"type": "ready", "version": "4.3"}`.
2. Cooper sends each cell on stdin as `{"id": "r1", "code": "..."}`.
3. While the cell runs, the kernel prints any of these, each with the same `id`:
   - `{"id": "r1", "type": "stream", "name": "stdout", "text": "..."}`
   - `{"id": "r1", "type": "display_data", "data": {"text/html": "...", "image/png": "<base64>", "text/plain": "..."}}`
   - `{"id": "r1", "type": "execute_result", "count": 3, "data": {...}}`
   - `{"id": "r1", "type": "error", "ename": "Error", "evalue": "...", "traceback": ["..."]}`
4. When the cell is finished, it prints
   `{"id": "r1", "type": "done", "count": 3, "ok": true}`.

The variables are `${extensionPath}`, `${notebookDirname}` and `${workspaceFolder}`.
`env` is optional. **Interrupt** sends Ctrl+C (SIGINT) to the kernel.

### `tasks`

```json
"tasks": [
  { "id": "deploy", "label": "Deploy to staging", "command": "make deploy ENV=staging", "group": "deploy" },
  { "label": "Lint this file", "command": "ruff check ${file}", "cwd": "${workspaceFolder}" }
]
```

Each task becomes a **Task:** entry in the command palette. It runs in the
terminal, in the project folder unless `cwd` is set. The assistant can run
tasks too. Variables: `${workspaceFolder}`, `${file}`, `${extensionPath}`.

### `commands`

```json
"commands": [
  {
    "id": "fresh-start",
    "title": "Fresh start",
    "steps": [
      { "command": "file.close" },
      { "setting": { "key": "fontSize", "value": 15 } },
      { "terminal": "git pull" },
      { "open": "README.md" },
      { "wait": 500 },
      { "message": "Ready" }
    ]
  }
]
```

A command becomes `ext.<extension>.<id>` in the command palette. A step is one
of these:

- `command`: any command id; ask the assistant to list them
- `terminal`: a command line to run
- `setting`: a setting to change
- `open`: a file to open
- `wait`: milliseconds to wait
- `message`: a short message to show

Inside one extension you can refer to its own commands by their short `id`.

### `keybindings`

```json
"keybindings": [
  { "command": "fresh-start", "key": "Ctrl+Alt+F" },
  { "command": "view.terminal", "key": ["Ctrl+`", "Alt+T"] }
]
```

Keys look like `Ctrl+Shift+K`, `Alt+F7` or `F5`. An extension's keys replace
Cooper's default keys for that command. A shortcut the user set themselves
still wins.

### `toolbar` and `statusBar`

```json
"toolbar": [ { "id": "deploy", "label": "Deploy", "icon": "play", "command": "task.my-ext.deploy" } ],
"statusBar": [ { "text": "⚡ Deploy", "tooltip": "Deploy to staging", "command": "task.my-ext.deploy" } ]
```

`icon` is one of Cooper's icon names, such as `play`, `bug`, `terminal`,
`git`, `search`, `settings`, `sparkles`, `flask` or `refresh`. Without an icon,
the button shows the first letters of its label.

### `styles` and `hide`

```json
"styles": ["styles/compact.css"],
"hide": ["btn-git", "status-update", "status-lines"]
```

- `styles`: CSS files that change how Cooper looks. Only `data:` images may be
  used in `url()`, and `@import` is not allowed.
- `hide`: the element ids of the parts to hide. Ask the assistant to "describe
  the UI" to see the ids. The AI button (`btn-ai`) and the settings button
  (`btn-settings`) always stay visible.

### `settings`

```json
"settings": { "fontSize": 15, "wordWrap": "on", "minimap": false }
```

Cooper sets these when the extension is added, and again when its version
changes.

- The user can change them afterwards.
- When the extension is removed, settings that still have the extension's value
  go back to their defaults.
- The assistant's safety settings cannot be set by an extension.

### `mcpServers`

```json
"mcpServers": {
  "tickets": { "command": "npx", "args": ["-y", "@acme/tickets-mcp"] },
  "docs": { "url": "https://mcp.example.com/mcp" }
}
```

These use the same format as Cooper's `mcp.json`. The assistant gets their tools
while the extension is on. A server with the same name in the user's `mcp.json`
wins.

### `aiCommands`

```json
"aiCommands": [
  { "name": "changelog", "note": "Write a changelog entry", "prompt": "Write a changelog entry for {target} in Keep a Changelog style." },
  { "name": "audit", "note": "Security audit", "file": "prompts/audit.md" }
]
```

These add slash commands such as `/changelog` to the AI chat. `{target}` becomes
the selected code, the open file or the project.

### `aiInstructions`

```json
"aiInstructions": "Always answer in Turkish. Use tabs in Go files."
```

You can also write `{ "file": "AI.md" }`. The assistant follows these
instructions in every chat while the extension is on.

### `scripts`

```json
"scripts": ["main.js"]
```

A script is JavaScript that runs inside Cooper, with the same power as Cooper's
own code. Several scripts run one after another, in the order they are listed,
so a library can come first. A script:

- can read and change anything in `cooper.app` (all of Cooper's features)
- can use `cooper.monaco` and `cooper.editor()`, and the whole page
- can call Cooper's backend through `cooper.invoke`

The script receives one object, `cooper`:

| Name | What it does |
|---|---|
| `cooper.extension` | `{ id, path, name, version, manifest }` |
| `cooper.app`, `cooper.ui` | Cooper's own modules (`window.app`, `window.ui`) |
| `cooper.monaco`, `cooper.editor()` | The Monaco API and the current editor |
| `cooper.invoke(command, args)` | Call a backend command |
| `cooper.command({ id, title, run, keys })` | Add a command, with optional shortcut keys |
| `cooper.statusItem({ text, tooltip, onClick })` | Add a status bar item |
| `cooper.style(css)` | Add CSS, with no limits |
| `cooper.element(node, parent)` | Add an element to the page (default `document.body`) |
| `cooper.on(event, fn, target)` | Listen to an event, on `document` unless `target` is given |
| `cooper.toast(text, kind, ms)` | Show a short message |
| `cooper.readFile(path)` | Read a file from the extension folder |
| `cooper.onDispose(fn)` | Run `fn` when the extension is turned off, removed or reloaded |

Everything added through `cooper.*` is removed by itself when the extension is
turned off. If the script returns a function, Cooper runs it then too. Undo
anything else you changed in that function.

```js
const words = cooper.statusItem({ text: "0 words" });
const count = () => {
  const text = cooper.editor()?.getModel()?.getValue() || "";
  words.textContent = (text.match(/\S+/g) || []).length + " words";
};
const ed = cooper.editor();
const subs = [ed?.onDidChangeModelContent(count), ed?.onDidChangeModel(count)];
count();
cooper.command({ id: "shout", title: "Upper-case the selection", keys: "Ctrl+Alt+U", run: () => {
  const ed = cooper.editor();
  const sel = ed.getSelection();
  ed.executeEdits("shout", [{ range: sel, text: ed.getModel().getValueInRange(sel).toUpperCase() }]);
} });
return () => subs.forEach((s) => s?.dispose());
```

## Official extensions

Cooper ships four extensions in `src/official/`, each a plain `scripts`
extension you can read and copy:

| Extension | What it adds |
|---|---|
| `git-graph` | **Git: Show graph** (Ctrl+Alt+G) and a button in the Git panel: the commit graph with branches and tags, the files and diff of a commit, and check out, branch, cherry-pick and revert from its menu |
| `test-coverage` | Green and red lines from `lcov.info`, Cobertura `coverage.xml` or Go `coverage.out`, the percent in the status bar, and **Coverage: Run tests with coverage** |
| `merge-editor` | **Merge: Open the merge editor**: yours and the incoming version side by side, the result below, and **Complete merge** to save and stage |
| `vim-mode` | Vim keys in the editor (normal, insert and visual modes, motions, counts, dot repeat, `/` search, `:w`, `:q`, `:wq`), with the mode and the `:` line in the status bar; **Vim: Turn off** and **Vim: Turn on** switch it. It bundles monaco-vim (MIT) as a first script, which shows how a library can come before your own code |

They are off until you click **Install** under **Add-ons → Extensions**. After
that they behave like any other extension: turn them off or remove them there.

## Safety

Some parts of an extension run on the user's computer:

- language servers, formatters, debuggers, test commands, notebook kernels,
  tasks and MCP servers are programs
- scripts run inside Cooper with full access

Cooper lists all of them and asks before adding an extension. This happens even
when the assistant writes the extension. Only add extensions from people you
trust. If an extension misbehaves, turn it off in **Add-ons → Extensions**, or
run **Turn off all extensions** from the command palette.

## License

Extensions are separate works. Each extension keeps its own license, and
writing one does not require the Cooper name or logo (see TRADEMARK.md).
