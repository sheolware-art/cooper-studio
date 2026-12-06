(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args || {});
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;

  const SKIP_DIRS = new Set([".git", "node_modules", "target", "dist", "build", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".cache", ".idea", ".gradle", ".mypy_cache", ".pytest_cache", ".ruff_cache", "coverage", ".turbo", ".svelte-kit"]);
  const READ_GIT = new Set(["status", "diff", "log", "show", "blame", "rev-parse", "ls-files", "shortlog", "describe"]);
  const RESULT_CAP = 40000;
  const READ_LINES = 2000;
  const DEFAULT_PROTECTED = ".env, .env.*, *.pem, *.key, *.p12, *.pfx, *.keystore, id_rsa*, id_ed25519*, id_ecdsa*, id_dsa*, .npmrc, .pypirc, .netrc, credentials.json, *.kdbx";

  const obj = (properties, required) => ({ type: "object", properties, required: required || [], additionalProperties: false });
  const str = (description) => ({ type: "string", description });
  const int = (description) => ({ type: "integer", description });
  const bool = (description) => ({ type: "boolean", description });

  const TOOLS = [
    { name: "list_files", description: "List files and folders as a tree. Heavy folders such as .git, node_modules and target are skipped.", input_schema: obj({ path: str("Folder to list, relative to the project folder. Defaults to the project folder."), depth: int("How many levels deep to go, 1 to 6. Defaults to 2.") }) },
    { name: "read_file", description: "Read a text file. Each line is prefixed with its number and a tab; the prefix is not part of the file. Shows unsaved editor changes when the file is open. Long files return the first 2000 lines unless a range is given.", input_schema: obj({ path: str("File path, relative to the project folder or absolute."), start_line: int("First line to read, 1-based."), end_line: int("Last line to read, inclusive.") }, ["path"]) },
    { name: "search", description: "Search file contents in the project (ripgrep when available). Returns matching lines as path:line:text.", input_schema: obj({ pattern: str("Text or regular expression to look for."), regex: bool("Treat the pattern as a regular expression. Defaults to false (plain text)."), path: str("Folder or file to search in, relative to the project folder."), glob: str("Only search files matching this glob, for example *.py") }, ["pattern"]) },
    { name: "read_web_page", description: "Read a web page or online document (for example library documentation, an API reference, a README, a changelog or a JSON endpoint) and get its text as Markdown, without menus and scripts. Only reads; it never posts anything. Long pages come in parts: call again with start to read further.", input_schema: obj({ url: str("The full http:// or https:// address."), start: { type: "number", description: "Where to continue in a long page (the value the previous part gave). Default 0." } }, ["url"]) },
    { name: "browser_open", description: "Open a web page in Cooper's own browser (a separate Chrome with a profile of its own, none of the user's logins) to see and use a web app, most often the project's dev server, for example http://localhost:5173 after you started it with run_in_terminal. Returns the page's interactive elements, each with a [ref] number, and its text, plus any new errors. Use browser_screenshot to see how it looks.", input_schema: obj({ url: str("Full address, for example http://localhost:3000/login") }, ["url"]) },
    { name: "browser_snapshot", description: "Read the page open in the browser again: its interactive elements with [ref] numbers, its text, and new errors. Numbers change when the page changes, so take a new snapshot before you click when in doubt.", input_schema: obj({}) },
    { name: "browser_click", description: "Click an element of the open page by its [ref] number from the last snapshot, with a real mouse click. Returns the page afterwards.", input_schema: obj({ ref: int("The element's number from the snapshot") }, ["ref"]) },
    { name: "browser_type", description: "Type text into a field of the open page (its [ref] number from the snapshot), replacing what is in it. Set submit to press Enter afterwards. Returns the page afterwards.", input_schema: obj({ ref: int("The field's number from the snapshot"), text: str("The text to type"), submit: bool("Press Enter after typing") }, ["ref", "text"]) },
    { name: "browser_press", description: "Press a key in the browser, for example Enter, Escape, Tab, ArrowDown or PageDown. Returns the page afterwards.", input_schema: obj({ key: str("Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home or End") }, ["key"]) },
    { name: "browser_screenshot", description: "Take a screenshot of the page open in the browser and look at it, to check layout, colours, images and what the user would see.", input_schema: obj({}) },
    { name: "browser_console", description: "Read the browser's console messages, JavaScript errors and failed network requests (4xx, 5xx, failed loads) since you last read them. Use it to debug a web app.", input_schema: obj({}) },
    { name: "browser_evaluate", description: "Run a JavaScript expression in the open page and get its value back as JSON, for example document.querySelectorAll('li').length or a fetch to check an API.", input_schema: obj({ expression: str("A JavaScript expression; it may be async") }, ["expression"]) },
    { name: "browser_close", description: "Close the browser when you are done with it.", input_schema: obj({}) },
    { name: "run_subagents", description: "Send up to four helpers to research parts of a bigger task at the same time, for example finding where something is handled in different areas of a large project, or comparing how several modules do the same thing. Each helper works on its own with read-only tools (reading, searching, symbols, web pages) and ends with a short report, which you get back together. They cannot change files or run commands. Give each a clear, self-contained job.", input_schema: obj({ tasks: { type: "array", minItems: 1, maxItems: 4, description: "One entry per helper", items: obj({ title: str("A few words naming the job"), prompt: str("The full instructions for this helper: what to find out and what to report") }, ["prompt"]) } }, ["tasks"]) },
    { name: "list_pull_requests", description: "List the open pull requests of this project's GitHub repository (from git remote origin): number, title, author and branches.", input_schema: obj({}) },
    { name: "read_pull_request", description: "Read a GitHub pull request of this project: title, description and every changed file as a diff whose lines are numbered with the new file's line numbers. Use those numbers for review comments.", input_schema: obj({ number: { type: "number", description: "The pull request number." } }, ["number"]) },
    { name: "review_pull_request", description: "Post a review to a GitHub pull request: a summary, optional inline comments on changed lines, and a verdict. The user always sees and approves it before it is posted, because it is public.", input_schema: obj({ number: { type: "number", description: "The pull request number." }, summary: str("The review summary in Markdown."), verdict: { type: "string", enum: ["comment", "approve", "request_changes"], description: "comment (default), approve, or request_changes." }, comments: { type: "array", description: "Inline comments, each on a line that read_pull_request numbered.", items: { type: "object", properties: { path: { type: "string" }, line: { type: "number" }, body: { type: "string" } }, required: ["path", "line", "body"] } } }, ["number", "summary"]) },
    { name: "find_code", description: "Find the files most related to a description in plain words, for example \"where are login errors shown\" or \"database connection setup\". Ranks the whole project by how well each file matches and returns the best files with matching lines and their main definitions. Use it first in a large or unfamiliar project, then read_file the best hits. For an exact name or text, use search instead.", input_schema: obj({ query: str("What you are looking for, in words. Include likely names, for example: user login validate password."), limit: int("How many files to return, 1 to 20. Defaults to 8.") }, ["query"]) },
    { name: "read_terminal", description: "Read what the terminal panel shows: its tabs, and the latest commands in a tab with their output and exit code (or that they are still running). Use it after run_in_terminal to see what a server or watcher printed, or when the user mentions an error in the terminal.", input_schema: obj({ tab: int("Tab id to read (see the tab list in the result). Defaults to the active tab."), commands: int("How many of the latest commands to show, 1 to 10. Defaults to 3."), max_chars: int("Most characters of output per command, 200 to 20000. Defaults to 4000; the end of long output is kept.") }) },
    { name: "get_settings", description: "Read Cooper's settings (theme, fonts, editor, terminal, AI and more) as JSON with their current values.", input_schema: obj({ filter: str("Only keys containing this text, for example font or ai.") }) },
    { name: "set_setting", description: "Change one Cooper setting, for example theme, fontSize or wordWrap. Use get_settings first to see the keys and value types. AI permission, protected-file and spending settings cannot be changed this way.", input_schema: obj({ key: str("Setting key from get_settings."), value: { description: "New value with the same type as the current one (string, number or boolean)." } }, ["key", "value"]) },
    { name: "remember", description: "Save a short note to the assistant's memory so later chats know it, for example a preference of the user or a fact about this project. Use it when the user asks you to remember something or states a lasting preference. Keep notes short and specific.", input_schema: obj({ note: str("The note, one sentence."), scope: { type: "string", enum: ["project", "global"], description: "project: only for this project (default). global: about the user, for every project." } }, ["note"]) },
    { name: "forget", description: "Remove notes from the assistant's memory that contain the given text, when the user asks you to forget something or a note is wrong.", input_schema: obj({ text: str("Text that the notes to remove contain.") }, ["text"]) },
    { name: "look_at_screen", description: "Take a screenshot of Cooper's window, or of one part of it, and look at it. Use it to check how something looks (an image or PDF open in the editor, a layout, colours, an error shown on screen) or when the user says \"look at this\". The image comes back with the result.", input_schema: obj({ area: { type: "string", enum: ["window", "editor", "terminal", "sidebar", "assistant"], description: "window: the whole window (default). editor: the editor or file preview. terminal: the bottom panel. sidebar: the left panel (files or git). assistant: the right panel." } }) },
    { name: "write_file", description: "Create a file, or replace a file's whole content. Missing folders are created. The change is undoable in the editor.", input_schema: obj({ path: str("File path, relative to the project folder or absolute."), content: str("The complete new content of the file.") }, ["path", "content"]) },
    { name: "edit_file", description: "Replace an exact piece of text in an existing file. old_str must match the file exactly, including whitespace and indentation, and must appear only once unless replace_all is true.", input_schema: obj({ path: str("File path."), old_str: str("The exact text to replace."), new_str: str("The text to put in its place."), replace_all: bool("Replace every occurrence instead of exactly one.") }, ["path", "old_str", "new_str"]) },
    { name: "rename_file", description: "Rename or move a file or folder.", input_schema: obj({ from: str("Current path."), to: str("New path.") }, ["from", "to"]) },
    { name: "delete_file", description: "Move a file or folder to the trash (it can be restored from there).", input_schema: obj({ path: str("Path to delete.") }, ["path"]) },
    { name: "run_command", description: "Run a shell command and wait for it to finish. Returns the exit code and the combined output (the end of it when long). Stdin is closed, so interactive prompts fail; pass flags such as --yes instead.", input_schema: obj({ command: str("The command line to run in the user's shell."), cwd: str("Working folder, relative to the project folder. Defaults to the project folder."), timeout_seconds: int("Stop the command after this many seconds, 1 to 1800. Defaults to 120.") }, ["command"]) },
    { name: "run_in_terminal", description: "Start a long-running command (a dev server, a watcher) in Cooper's terminal panel. You do not see its output; the user does.", input_schema: obj({ command: str("The command line to start."), cwd: str("Working folder, relative to the project folder.") }, ["command"]) },
    { name: "git", description: "Run git in the project. Read-only commands (status, diff, log, show, blame, ...) run directly; anything that changes the repository or talks to a remote may need the user's approval.", input_schema: obj({ args: { type: "array", items: { type: "string" }, description: "Arguments after the word git, for example [\"diff\", \"--stat\"]." } }, ["args"]) },
    { name: "open_file", description: "Open a file in the editor for the user, optionally at a line.", input_schema: obj({ path: str("File path."), line: int("Line to show and put the cursor on.") }, ["path"]) },
    { name: "get_editor_state", description: "Describe what the user sees: open tabs, the active file, cursor position, selected text, split layout and git branch.", input_schema: obj({}) },
    { name: "get_problems", description: "List errors and warnings from the problems panel (language servers and checkers).", input_schema: obj({ path: str("Only problems in this file.") }) },
    { name: "list_app_commands", description: "List Cooper Studio's own commands (the command palette) with their ids.", input_schema: obj({ filter: str("Only commands whose id or title contains this text.") }) },
    { name: "app_command", description: "Run one of Cooper Studio's own commands by id, as if the user picked it in the command palette (for example view.terminal, file.save, debug.start, git.pull).", input_schema: obj({ id: str("Command id from list_app_commands.") }, ["id"]) },
    { name: "extension_guide", description: "Read the full guide to Cooper extensions: the cooper-extension.json format for languages, language servers, themes, snippets, formatters, debuggers, test frameworks, notebook kernels, tasks, commands, shortcuts, toolbar and status bar items, styles, hiding parts of Cooper, settings, MCP servers, AI commands, AI instructions and scripts that run inside Cooper with full access, with examples. With an extension the user can add, change or remove anything in Cooper. Read it before writing or changing an extension.", input_schema: obj({}) },
    { name: "list_extensions", description: "List the Cooper extensions that are installed: name, version, what each adds, whether it loaded, any problems, and the folder it lives in (read its files with read_file to change one).", input_schema: obj({}) },
    { name: "install_extension", description: "Create a Cooper extension, or replace an installed one with the same name, from the files you give, and turn it on at once. Cooper checks the files and returns any problem so you can fix it and call this again. The user is asked first when the extension runs programs. Call extension_guide first.", input_schema: obj({ name: str("The extension name from cooper-extension.json: lowercase letters, digits, dots and dashes."), files: { type: "object", description: "Every file of the extension: keys are paths inside the extension folder (for example cooper-extension.json, syntaxes/lang.json, bin/run), values are the file contents as text. Files under bin/ or starting with #! become runnable.", additionalProperties: { type: "string" } } }, ["name", "files"]) },
    { name: "install_vsix", description: "Add a VS Code extension from its .vsix file on this computer. Cooper takes its languages, colouring (TextMate grammars), colour themes and snippets and keeps them as a Cooper extension; its code, commands, views and settings do not run in Cooper, and the result says what was left out. The user is asked first. Use it when the user has a .vsix file or asks for a VS Code theme or language they downloaded.", input_schema: obj({ path: str("The .vsix file: a full path, ~/..., or a path inside the open folder.") }, ["path"]) },
    { name: "search_open_vsx", description: "Search Open VSX, the open registry of VS Code extensions, for colour themes, language support (colouring, comments, brackets) and snippets the user can add to Cooper. Returns each extension's id (publisher.name), version, name, description, downloads, whether its publisher is verified and whether it is installed. Only the languages, colouring, themes and snippets of a VS Code extension work in Cooper, not its code.", input_schema: obj({ query: str("What to look for, for example \"dracula\", \"kotlin\" or \"dark theme\"."), category: { type: "string", enum: ["", "Themes", "Programming Languages", "Snippets"], description: "Only this kind of extension (optional)." } }, ["query"]) },
    { name: "install_open_vsx", description: "Download a VS Code extension from Open VSX by its id and add its languages, colouring, themes and snippets as a Cooper extension, or update it when an older version is installed. Cooper first reads its package.json and refuses one with nothing it can use, then asks the user, downloads it and checks its SHA-256. Find the id with search_open_vsx.", input_schema: obj({ id: str("The Open VSX id: publisher.name, for example dracula-theme.theme-dracula.") }, ["id"]) },
    { name: "remove_extension", description: "Remove an installed Cooper extension by name.", input_schema: obj({ name: str("The extension name from list_extensions.") }, ["name"]) },
    { name: "turn_extension", description: "Turn an installed Cooper extension off or on without removing it. Use it when an extension breaks something.", input_schema: obj({ name: str("The extension name from list_extensions."), on: { type: "boolean", description: "true turns it on, false turns it off." } }, ["name", "on"]) },
    { name: "list_addons", description: "List Cooper's add-ons: language servers, debuggers, formatters, runtimes (Deno, Bun, Flutter, Python) and more that Cooper can download for the user. Shows each add-on's id, what it is for, and whether it is installed, has an update, is already on the computer, or needs something first.", input_schema: obj({ filter: str("Only add-ons whose id, name or purpose contains this text, for example python, rust or debug.") }) },
    { name: "install_addon", description: "Download and install one of Cooper's add-ons by id (see list_addons), or update it when an update is available. Cooper picks the right build for the computer, checks that it runs and switches the language server, formatter or debugger on at once.", input_schema: obj({ id: str("Add-on id from list_addons, for example ruff or rust-analyzer.") }, ["id"]) },
    { name: "remove_addon", description: "Remove an installed add-on by id.", input_schema: obj({ id: str("Add-on id from list_addons.") }, ["id"]) },
    { name: "list_mcp_servers", description: "List the MCP servers connected to Cooper's assistant: their command or address, whether they are connected, their tools, and the names (not the values) of their environment variables and headers.", input_schema: obj({}) },
    { name: "add_mcp_server", description: "Connect an MCP server to Cooper's assistant, or replace one with the same name. Give either command (with args, env, cwd) for a server that runs on this computer, or url (with headers) for a remote server over https. Its tools become available to you right after it connects. The user is always asked first.", input_schema: obj({ name: str("Short name, for example github or postgres."), command: str("Program that starts a local server, for example npx or uvx."), args: { type: "array", items: { type: "string" }, description: "Arguments for the command, for example [\"-y\", \"@modelcontextprotocol/server-memory\"]." }, env: { type: "object", additionalProperties: { type: "string" }, description: "Environment variables for a local server, such as an access token the user gave you." }, cwd: str("Working folder for a local server."), url: str("https:// address of a remote server."), headers: { type: "object", additionalProperties: { type: "string" }, description: "HTTP headers for a remote server, for example Authorization." } }, ["name"]) },
    { name: "mcp_sign_in", description: "Sign the user in to a remote MCP server that asks for it (its status is signin in list_mcp_servers). Cooper opens the sign-in page in the user's browser and waits until they finish; the login is kept in the system keyring.", input_schema: obj({ name: str("Server name.") }, ["name"]) },
    { name: "remove_mcp_server", description: "Disconnect and remove an MCP server by name.", input_schema: obj({ name: str("Server name from list_mcp_servers.") }, ["name"]) },
    { name: "describe_ui", description: "Describe Cooper's own interface so you can change how it looks: its main regions with CSS selectors, every toolbar button (id, title, hidden or not), the CSS variables on :root with their values, the current themes, any custom style already applied, and the icon names you can use for buttons.", input_schema: obj({}) },
    { name: "set_ui_style", description: "Change how Cooper itself looks with CSS: colours, sizes, spacing, fonts, rounded corners, hiding small parts, anything. The style is kept and applied on every start. Prefer overriding CSS variables on :root. Use describe_ui first and look_at_screen afterwards to check. The user can always ask to undo it.", input_schema: obj({ css: str("The CSS to apply."), mode: { type: "string", enum: ["append", "replace", "reset"], description: "append: add to the custom style (default). replace: replace the whole custom style. reset: remove all custom style." } }) },
    { name: "toolbar", description: "Change Cooper's toolbar: hide or show buttons, put them in a new order, or add buttons that run a command (a Cooper command from list_app_commands or one made with create_command). Built-in buttons can be hidden but not removed; added buttons can be removed.", input_schema: obj({ hide: { type: "array", items: { type: "string" }, description: "Button ids to hide." }, show: { type: "array", items: { type: "string" }, description: "Button ids to show again." }, order: { type: "array", items: { type: "string" }, description: "Button ids in the order they should come first; others follow." }, add: { type: "array", items: obj({ label: str("Tooltip and name of the button."), icon: str("Icon name from describe_ui; without one the button shows two letters of the label."), command: str("Command id the button runs.") }, ["label", "command"]), description: "Buttons to add." }, remove: { type: "array", items: { type: "string" }, description: "Ids of added buttons to remove." } }) },
    { name: "create_command", description: "Make a new Cooper command out of steps and add it to the command palette (under My commands), for example save, format and run the tests in one go. Give it a shortcut with set_shortcut or a toolbar button with toolbar. Using an existing id replaces that command.", input_schema: obj({ id: str("Short id, becomes my.<id>."), title: str("Title shown in the command palette."), steps: { type: "array", description: "Steps run in order. Each step is one of: {\"command\": \"<command id>\"}, {\"terminal\": \"<shell command run in the terminal panel>\"}, {\"setting\": {\"key\": \"<setting>\", \"value\": <value>}}, {\"open\": \"<file path>\"}, {\"wait\": <milliseconds>}, {\"message\": \"<text shown to the user>\"}.", items: { type: "object" } } }, ["title", "steps"]) },
    { name: "delete_command", description: "Delete a command made with create_command (its toolbar buttons go too).", input_schema: obj({ id: str("Command id, my.<id>.") }, ["id"]) },
    { name: "set_shortcut", description: "Give a Cooper command a keyboard shortcut, change it, remove it (keys: []) or put it back to the default (reset: true). Reports shortcuts that were already used by other commands.", input_schema: obj({ command: str("Command id from list_app_commands, or a Monaco editor action as monaco:<action id>."), keys: { type: "array", items: { type: "string" }, description: "Shortcuts such as Ctrl+Alt+T or F7." }, reset: bool("Use the default shortcut again.") }, ["command"]) },
    { name: "set_layout", description: "Arrange Cooper's window: which side panels and bottom panel are open, whether the editor is split, and the side panel widths.", input_schema: obj({ left: { type: "string", enum: ["explorer", "git", "closed"] }, right: { type: "string", enum: ["ai", "settings", "addons", "closed"] }, bottom: { type: "string", enum: ["terminal", "problems", "debug", "closed"] }, split: bool("Split the editor in two (true) or join it back (false)."), left_width: int("Left panel width in pixels, 160 to 900."), right_width: int("Right panel width in pixels, 160 to 900.") }) },
    { name: "list_cooper_changes", description: "List the changes you made to Cooper itself (settings, style, toolbar, commands, shortcuts) that can be undone, oldest first.", input_schema: obj({}) },
    { name: "undo_cooper_changes", description: "Undo changes you made to Cooper itself: the last one, or all of them when the user wants Cooper back the way it was.", input_schema: obj({ all: bool("Undo every change instead of only the last one.") }) },
    { name: "go_to_definition", description: "Find where a symbol (function, class, variable, type) is defined, through the language server. Give the file, the line and the symbol's name on that line.", input_schema: obj({ path: str("File path."), line: int("Line number, 1-based."), symbol: str("The symbol's name as written on that line.") }, ["path", "line", "symbol"]) },
    { name: "find_references", description: "Find every place a symbol is used in the project, through the language server. More exact than search: it understands the code.", input_schema: obj({ path: str("File path."), line: int("Line number, 1-based."), symbol: str("The symbol's name as written on that line.") }, ["path", "line", "symbol"]) },
    { name: "file_symbols", description: "List the functions, classes, methods and other symbols of a file as a tree with their line numbers, through the language server. A fast way to see how a file is organised before reading it.", input_schema: obj({ path: str("The file, relative to the project folder.") }, ["path"]) },
    { name: "project_symbols", description: "Find functions, classes, types and other symbols anywhere in the project by name, through the running language servers. Gives the file and line of each match.", input_schema: obj({ query: str("Part of the symbol name, for example parseConfig or User.") }, ["query"]) },
    { name: "call_hierarchy", description: "Show which functions call a function (incoming), or which functions it calls (outgoing), through the language server. Give the file, the line and the function's name on that line.", input_schema: obj({ path: str("The file, relative to the project folder."), line: { type: "number", description: "The 1-based line where the function name is." }, symbol: str("The function name on that line."), direction: { type: "string", enum: ["incoming", "outgoing"], description: "incoming: who calls it (default). outgoing: what it calls." } }, ["path", "line", "symbol"]) },
    { name: "rename_symbol", description: "Rename a symbol everywhere it is used, through the language server, safely across files. Prefer it to editing each place by hand.", input_schema: obj({ path: str("File path."), line: int("Line number, 1-based."), symbol: str("The current name as written on that line."), new_name: str("The new name.") }, ["path", "line", "symbol", "new_name"]) },
    { name: "debug_state", description: "Look at the debugger: whether a session runs or is stopped, the call stack, the variables of the current frame, the breakpoints and the end of the debug console.", input_schema: obj({}) },
    { name: "set_breakpoint", description: "Set or remove a breakpoint, optionally with a condition, a hit count, or as a logpoint that prints a message without stopping.", input_schema: obj({ path: str("File path."), line: int("Line number, 1-based."), remove: bool("Remove it instead."), condition: str("Only stop when this expression is true."), hit_count: str("Only stop after this many hits: 5 (5th hit and later), >5, =5 or %5 (every 5th)."), log_message: str("Make it a logpoint: print this message instead of stopping. Put expressions in braces, for example: total is {total}.") }, ["path", "line"]) },
    { name: "debug_watch", description: "Manage the debugger's watch expressions, which are evaluated every time the program stops: add one, remove one, or list them with their current values.", input_schema: obj({ action: { type: "string", enum: ["add", "remove", "list"] }, expression: str("The expression, for add and remove.") }, ["action"]) },
    { name: "debug_control", description: "Drive the debugger: start debugging a file (like F5), continue, pause, step over, step into, step out or stop. After it stops, read debug_state.", input_schema: obj({ action: { type: "string", enum: ["start", "continue", "pause", "step_over", "step_into", "step_out", "stop", "restart"] }, path: str("File to debug when starting. Defaults to the active file.") }, ["action"]) },
    { name: "debug_evaluate", description: "Evaluate an expression in the stopped program, in the current frame, and return its value.", input_schema: obj({ expression: str("Expression in the program's language.") }, ["expression"]) },
    { name: "connect_remote", description: "Work on another machine: open a project over SSH (target user@host, path on the server; needs the user's SSH keys and sshfs), in a running Docker or Podman container (target is the container name; the project must be shared with it), or in WSL on Windows (target is the distro). Afterwards the files show in Cooper, and run_command, run_in_terminal, tests and new terminals run there.", input_schema: obj({ kind: { type: "string", enum: ["ssh", "container", "wsl"] }, target: str("user@host, the container name, or the WSL distro."), path: str("Project folder on the server or in WSL. Not needed for containers.") }, ["kind", "target"]) },
    { name: "disconnect_remote", description: "Stop working on the remote machine or container and go back to this computer.", input_schema: obj({}) },
    { name: "sync_settings", description: "Move Cooper's settings between computers through the user's private GitHub gist: upload saves this computer's settings, shortcuts, look, toolbar, commands, extensions, MCP servers and add-on list; download replaces them here with the saved ones (it can be undone). Keys and tokens are never included.", input_schema: obj({ direction: { type: "string", enum: ["upload", "download"] } }, ["direction"]) },
    { name: "read_notebook", description: "Read a Jupyter notebook (.ipynb) as a list of cells with their index, type, source, execution count and a text summary of their outputs. Better than read_file for notebooks.", input_schema: obj({ path: str("Notebook path.") }, ["path"]) },
    { name: "edit_notebook", description: "Change a Jupyter notebook: insert a cell before an index, replace a cell's source, or delete a cell. The notebook is saved. Use read_notebook for the indexes.", input_schema: obj({ path: str("Notebook path; a new .ipynb file is created when it does not exist."), action: { type: "string", enum: ["insert", "replace", "delete"] }, index: int("Cell index, 0-based. For insert, the new cell goes before this index (use the cell count to add at the end)."), cell_type: { type: "string", enum: ["code", "markdown"] }, source: str("The cell's text.") }, ["path", "action", "index"]) },
    { name: "run_notebook", description: "Run cells of a Python Jupyter notebook in Cooper's notebook kernel (variables are kept between runs) and return every cell with its outputs. Running stops at the first cell that raises an error.", input_schema: obj({ path: str("Notebook path."), cells: { description: "\"all\" or a list of 0-based cell indexes.", anyOf: [{ type: "string" }, { type: "array", items: { type: "integer" } }] } }, ["path"]) },
    { name: "list_tests", description: "List the tests Cooper found in the project (pytest, Jest, Vitest, Go and Rust), grouped by file, with their ids and the result of their last run.", input_schema: obj({ refresh: bool("Look for tests again first, after adding or renaming tests.") }) },
    { name: "run_tests", description: "Run tests and get the results with the failure messages. target: all (default), failed (the ones that failed last time), a file path, a test id from list_tests or a test name.", input_schema: obj({ target: str("all, failed, a file path, a test id or a test name.") }) },
    { name: "open_folder", description: "Create a folder if it does not exist yet and open it in Cooper as the project folder. Use it before writing files when no folder is open, or when the user wants a new project somewhere else, for example on the Desktop. Afterwards relative paths, run_command and the other tools work inside that folder.", input_schema: obj({ path: str("Absolute folder path. ~ means the user's home folder, for example ~/Desktop/music-player; see the Desktop folder in your instructions.") }, ["path"]) },
  ];

  const KIND = {
    list_files: "read", read_file: "read", search: "read", find_code: "read", read_terminal: "read", get_settings: "read", remember: "read", forget: "read", look_at_screen: "read", get_editor_state: "read", get_problems: "read", list_app_commands: "read", open_file: "read",
    write_file: "edit", edit_file: "edit", rename_file: "edit", delete_file: "edit",
    run_command: "command", run_in_terminal: "command", app_command: "command", open_folder: "command",
    extension_guide: "read", list_extensions: "read", install_extension: "command", install_vsix: "command", search_open_vsx: "read", use_skill: "read", install_open_vsx: "command", remove_extension: "command", turn_extension: "command",
    list_addons: "read", install_addon: "command", remove_addon: "command", list_mcp_servers: "read", add_mcp_server: "command", remove_mcp_server: "command", mcp_sign_in: "command",
    connect_remote: "command", disconnect_remote: "command", sync_settings: "command", list_tests: "read", run_tests: "command", read_notebook: "read", edit_notebook: "edit", run_notebook: "command",
    describe_ui: "read", set_ui_style: "command", toolbar: "command", create_command: "command", delete_command: "command", set_shortcut: "command", set_layout: "read", list_cooper_changes: "read", undo_cooper_changes: "command",
    read_web_page: "command", browser_snapshot: "read", browser_screenshot: "read", browser_console: "read", browser_close: "read", run_subagents: "read", list_pull_requests: "read", read_pull_request: "read", review_pull_request: "command", go_to_definition: "read", find_references: "read", file_symbols: "read", project_symbols: "read", call_hierarchy: "read", rename_symbol: "edit", debug_state: "read", set_breakpoint: "read", debug_watch: "read", debug_control: "command", debug_evaluate: "command",
  };

  const B = () => { if (!window.app.aiBrowser) throw new Error("The browser is not available"); return window.app.aiBrowser; };
  const isAbs = (p) => /^([a-zA-Z]:[\\/]|[\\/])/.test(p);
  const winRoot = () => /\\/.test(ex()?.root?.() || "");

  function normalize(p) {
    const win = /^[a-zA-Z]:/.test(p) || winRoot();
    const parts = p.replace(/\\/g, "/").split("/");
    const head = parts[0] === "" ? "" : /^[a-zA-Z]:$/.test(parts[0]) ? parts.shift() : null;
    if (head === "") parts.shift();
    const out = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") out.pop();
      else out.push(part);
    }
    const joined = (head === "" ? "/" : head ? head + "/" : "") + out.join("/");
    return win ? joined.replace(/\//g, "\\") : joined;
  }

  function resolve(p, fallbackRoot) {
    const root = ex()?.root?.();
    const raw = String(p ?? "").trim();
    if (!raw || raw === ".") {
      if (!root && !fallbackRoot) throw new Error("No folder is open, so give an absolute path");
      return root || fallbackRoot;
    }
    if (raw.startsWith("~")) throw new Error("Use a full path instead of ~");
    if (isAbs(raw)) return normalize(raw);
    if (!root) throw new Error("No folder is open, so give an absolute path");
    return normalize(root + "/" + raw);
  }

  async function folderPath(p) {
    let raw = String(p ?? "").trim();
    if (raw === "~" || /^~[\\/]/.test(raw)) {
      const home = await TA()?.path?.homeDir?.();
      if (!home) throw new Error("The home folder is unknown; give a full path");
      raw = home.replace(/[\\/]+$/, "") + raw.slice(1);
    }
    if (!isAbs(raw)) throw new Error("Give a full folder path, for example ~/Desktop/my-app");
    const path = normalize(raw);
    if (/^([a-zA-Z]:)?[\\/]?$/.test(path)) throw new Error("Choose a folder inside the disk, not the disk itself");
    return path;
  }

  function inProject(path) {
    const root = ex()?.root?.();
    if (!root) return false;
    return path === root || !!ex()?.isUnder?.(path, root);
  }

  function rel(path) {
    const root = ex()?.root?.();
    if (root && inProject(path) && path !== root) return path.slice(root.length + 1).replace(/\\/g, "/");
    return path;
  }

  function globToRe(glob) {
    return new RegExp("^" + glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
  }

  function protectedPatterns() {
    const text = window.app.config?.aiProtected ?? DEFAULT_PROTECTED;
    return String(text).split(/[,\n]/).map((s) => s.trim()).filter(Boolean).map(globToRe);
  }

  function isProtected(path) {
    const name = String(path).split(/[\\/]/).pop() || "";
    if (/\.(example|sample|template|dist)$/i.test(name)) return false;
    if (/[\\/]\.ssh[\\/]/.test(path) || /[\\/]\.gnupg[\\/]/.test(path)) return true;
    return protectedPatterns().some((re) => re.test(name));
  }

  function guard(path) {
    if (isProtected(path)) throw new Error(rel(path) + " is protected (it looks like a secrets file). The user can change this in Settings → AI.");
  }

  function cap(text, limit = RESULT_CAP) {
    const s = String(text ?? "");
    if (s.length <= limit) return s;
    return "[… " + (s.length - limit) + " characters cut from the start …]\n" + s.slice(s.length - limit);
  }

  async function exists(path) {
    try { return await fsx().exists(path); } catch (_) { return false; }
  }

  async function readCurrent(path) {
    const open = ex()?.textOf?.(path);
    if (open != null) return { text: open, encoding: ex().encodingOf(path) || "utf-8", open: true };
    const doc = await fsx().readDoc(path);
    return { text: doc.text, encoding: doc.encoding || "utf-8", open: false };
  }

  async function kind(path) {
    try {
      const entries = await fsx().readDir(path);
      return Array.isArray(entries) ? "dir" : "file";
    } catch (_) {
      return (await exists(path)) ? "file" : null;
    }
  }

  async function listTree(path, depth) {
    const lines = [];
    const LIMIT = 1500;
    async function walk(dir, level, indent) {
      if (lines.length >= LIMIT) return;
      let entries;
      try { entries = await fsx().readDir(dir); } catch (_) { return; }
      entries.sort((a, b) => (b.isDirectory - a.isDirectory) || a.name.localeCompare(b.name));
      for (const e of entries) {
        if (lines.length >= LIMIT) { lines.push(indent + "…"); return; }
        if (e.isDirectory) {
          const skip = SKIP_DIRS.has(e.name);
          lines.push(indent + e.name + "/" + (skip ? "  (skipped)" : ""));
          if (!skip && level < depth) await walk(fsx().joinPath(dir, e.name), level + 1, indent + "  ");
        } else {
          lines.push(indent + e.name);
        }
      }
    }
    await walk(path, 1, "");
    return lines.length ? lines.join("\n") : "(empty folder)";
  }

  function numbered(text, start, end) {
    const all = String(text).replace(/\r\n?/g, "\n").split("\n");
    if (all.length > 1 && all[all.length - 1] === "") all.pop();
    const total = all.length;
    const from = Math.max(1, start || 1);
    let to = end ? Math.min(total, end) : Math.min(total, from + READ_LINES - 1);
    if (to < from) to = from - 1;
    const body = [];
    for (let i = from; i <= to; i++) body.push(i + "\t" + all[i - 1]);
    let note = "";
    if (from > 1 || to < total) note = "\n[lines " + from + "–" + to + " of " + total + (to < total ? "; read more with start_line=" + (to + 1) : "") + "]";
    if (!total) return "(empty file)";
    return body.join("\n") + note;
  }

  function after(text, oldStr, newStr, all) {
    const crlf = text.includes("\r\n");
    let o = oldStr, n = newStr;
    if (crlf && !o.includes("\r\n") && o.includes("\n")) { o = o.replace(/\n/g, "\r\n"); n = n.replace(/\r?\n/g, "\r\n"); }
    if (!o) throw new Error("old_str is empty; use write_file to create or replace a whole file");
    const count = text.split(o).length - 1;
    if (!count) throw new Error("old_str was not found in the file. Read the file again and copy the text exactly, including indentation.");
    if (count > 1 && !all) throw new Error("old_str appears " + count + " times. Include more surrounding lines so it is unique, or set replace_all.");
    return { text: all ? text.split(o).join(n) : text.replace(o, () => n), count: all ? count : 1 };
  }

  async function refreshAfter(paths) {
    try { await window.app.refreshExplorer?.(); } catch (_) {}
    window.app.gitGutter?.refresh?.();
    window.app.scm?.refresh?.();
    for (const p of paths || []) document.dispatchEvent(new CustomEvent("cooper:ai-changed", { detail: { path: p } }));
  }

  async function writeText(path, text, encoding) {
    if (await ex()?.applyText?.(path, text)) return;
    const parent = fsx().dirName(path);
    if (parent && !(await exists(parent))) await fsx().mkdir(parent);
    await fsx().writeDoc(path, text, encoding || "utf-8");
    await ex()?.reload?.([path]);
  }

  async function plan(name, input) {
    switch (name) {
      case "write_file": {
        const path = resolve(input.path);
        guard(path);
        if (typeof input.content !== "string") throw new Error("content must be text");
        const had = (await kind(path)) === "file";
        if ((await kind(path)) === "dir") throw new Error(rel(path) + " is a folder");
        const before = had ? (await readCurrent(path)).text : null;
        return { kind: "edit", path, title: (had ? "Write " : "Create ") + rel(path), before, after: input.content, outside: !inProject(path) };
      }
      case "edit_file": {
        const path = resolve(input.path);
        guard(path);
        if ((await kind(path)) !== "file") throw new Error(rel(path) + " does not exist; use write_file to create it");
        const cur = await readCurrent(path);
        const next = after(cur.text, String(input.old_str ?? ""), String(input.new_str ?? ""), !!input.replace_all);
        return { kind: "edit", path, title: "Edit " + rel(path), before: cur.text, after: next.text, count: next.count, outside: !inProject(path) };
      }
      case "rename_file": {
        const from = resolve(input.from), to = resolve(input.to);
        if (!(await kind(from))) throw new Error(rel(from) + " does not exist");
        if (await kind(to)) throw new Error(rel(to) + " already exists");
        return { kind: "edit", path: from, to, title: "Rename " + rel(from) + " → " + rel(to), outside: !inProject(from) || !inProject(to) };
      }
      case "delete_file": {
        const path = resolve(input.path);
        if (path === ex()?.root?.()) throw new Error("The project folder itself cannot be deleted");
        const k = await kind(path);
        if (!k) throw new Error(rel(path) + " does not exist");
        let before;
        if (k === "file" && !ex()?.isBinary?.(path.split(/[\\/]/).pop())) {
          try { const cur = await readCurrent(path); if (cur.text.length < 5_000_000) before = cur.text; } catch (_) {}
        }
        return { kind: "edit", path, title: "Move " + rel(path) + " to the trash", outside: !inProject(path), before, folder: k === "dir" };
      }
      case "run_command": {
        const cwd = resolve(input.cwd || "");
        return { kind: "command", title: "Run", command: String(input.command || ""), cwd };
      }
      case "run_in_terminal": {
        const cwd = resolve(input.cwd || "");
        return { kind: "command", title: "Start in terminal", command: String(input.command || ""), cwd };
      }
      case "git": {
        const args = Array.isArray(input.args) ? input.args.map(String) : [];
        if (!args.length) throw new Error("args is empty");
        const verb = args.find((a) => !a.startsWith("-")) || "";
        const readOnly = READ_GIT.has(verb) || (verb === "branch" && args.every((a) => a === "branch" || /^-(a|r|v|vv|-list|-show-current)$/.test(a))) || (verb === "remote" && args.every((a) => a === "remote" || a === "-v"));
        return { kind: readOnly ? "read" : "command", title: "git", command: "git " + args.join(" "), args };
      }
      case "set_setting": {
        const key = String(input.key || "");
        const defaults = window.app.configDefaults || {};
        if (!(key in defaults)) throw new Error("There is no setting called " + key + "; see get_settings");
        if (LOCKED_SETTINGS.has(key)) throw new Error(key + " can only be changed by the user in Settings");
        const want = typeof defaults[key];
        const value = input.value;
        if (want !== "object" && typeof value !== want && !(want === "number" && Number.isFinite(Number(value)))) throw new Error(key + " needs a " + want + " value");
        return { kind: "command", title: "Change setting", command: key + " = " + JSON.stringify(value) + "  (now " + JSON.stringify(window.app.config?.[key]) + ")", key, value: want === "number" ? Number(value) : value };
      }
      case "open_folder": {
        const path = await folderPath(input.path);
        const k = await kind(path);
        if (k === "file") throw new Error(path + " is a file, not a folder");
        if (path === ex()?.root?.()) throw new Error(path + " is already the open folder");
        return { kind: "command", title: k ? "Open folder" : "Create and open folder", command: path, path, create: !k, rule: "folder:" + path };
      }
      case "install_extension": {
        const name = String(input.name || "");
        const files = input.files && typeof input.files === "object" && !Array.isArray(input.files) ? input.files : null;
        if (!files) throw new Error("files must be an object of path → text");
        for (const [k, v] of Object.entries(files)) if (typeof v !== "string") throw new Error(k + " must be text");
        const raw = files["cooper-extension.json"];
        if (typeof raw !== "string") throw new Error("files must include cooper-extension.json");
        let m;
        try { m = JSON.parse(raw); } catch (e) { throw new Error("cooper-extension.json is not valid JSON: " + (e?.message || e)); }
        const E = window.app.extensions;
        const runs = E.programs(m);
        const had = E.list().some((x) => x.id === name);
        return { kind: "command", title: (had ? "Replace" : "Install") + " extension", command: name + " " + (m.version || "") + " · adds " + (E.summary(m) || "nothing") + (runs.length ? " · runs " + runs.join(", ") : ""), always: runs.length > 0, rule: runs.length ? "" : "extension:" + name, name, files };
      }
      case "install_vsix": {
        let raw = String(input.path || "").trim();
        if (!raw) throw new Error("path is empty");
        if (!/\.vsix$/i.test(raw)) throw new Error(raw + " is not a .vsix file");
        const root = ex()?.root?.();
        const path = isAbs(raw) || /^~([\\/]|$)/.test(raw) ? await folderPath(raw) : root ? normalize(root.replace(/[\\/]+$/, "") + "/" + raw) : await folderPath(raw);
        if ((await kind(path)) !== "file") throw new Error("There is no file at " + path);
        const peek = await invoke("vsix_peek", { path });
        const m = peek.manifest;
        const E = window.app.extensions;
        const had = E.list().some((x) => x.id === peek.name);
        const left = E.notAdded(m);
        return { kind: "command", title: (had ? "Replace" : "Add") + " VS Code extension", command: (m.displayName || peek.name) + " " + (m.version || "") + " · adds " + (E.summary(m) || "nothing") + (left.length ? " · not added: " + left.join(", ") : ""), rule: "vsix:" + peek.name, path };
      }
      case "use_skill": {
        const name = String(input.name || "").trim();
        if (!name) throw new Error("name is empty");
        return { kind: "read", title: "Use skill " + name + (input.file ? " · " + input.file : "") };
      }
      case "install_open_vsx": {
        const id = String(input.id || "").trim();
        if (!id) throw new Error("id is empty");
        const preview = await invoke("openvsx_preview", { id });
        if (!preview.canAdd) throw new Error(preview.reason);
        const E = window.app.extensions;
        const had = E.list().find((x) => x.id === preview.cooper);
        const left = E.notAdded(preview.adds);
        const kb = preview.size ? (preview.size >= 1e6 ? (preview.size / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(preview.size / 1e3)) + " KB") : "";
        return { kind: "command", title: (had ? "Update" : "Add") + " extension from Open VSX", command: preview.displayName + " " + preview.version + " by " + preview.publisher + (preview.verified ? " (verified)" : "") + " · adds " + (E.summary(preview.adds) || "nothing") + (left.length ? " · not added: " + left.join(", ") : "") + " · downloads " + (kb || "it") + " from " + preview.host, rule: "openvsx:" + preview.id, id: preview.id, preview };
      }
      case "set_ui_style": {
        const mode = ["append", "replace", "reset"].includes(input.mode) ? input.mode : "append";
        const css = String(input.css || "");
        if (mode !== "reset" && !css.trim()) throw new Error("css is empty");
        return { kind: "command", title: mode === "reset" ? "Remove Cooper's custom style" : "Change Cooper's look", command: mode === "reset" ? "reset" : css.length > 600 ? css.slice(0, 600) + "…" : css, rule: "cooper-style", css, mode };
      }
      case "toolbar": {
        const parts = [];
        for (const k of ["hide", "show", "order", "remove"]) if (Array.isArray(input[k]) && input[k].length) parts.push(k + " " + input[k].join(", "));
        for (const a of Array.isArray(input.add) ? input.add : []) parts.push("add \"" + a.label + "\" → " + a.command);
        if (!parts.length) throw new Error("Nothing to change; give hide, show, order, add or remove");
        return { kind: "command", title: "Change the toolbar", command: parts.join(" · "), rule: "cooper-toolbar", change: input };
      }
      case "create_command": {
        const steps = window.app.aiControl.checkSteps(input.steps);
        const shell = steps.filter((x) => x.terminal).map((x) => x.terminal);
        return { kind: "command", title: "Create a command", command: String(input.title || input.id) + ": " + steps.map((x) => Object.keys(x)[0] + " " + JSON.stringify(Object.values(x)[0])).join(" → "), always: shell.length > 0, rule: shell.length ? "" : "cooper-command", input };
      }
      case "delete_command": return { kind: "command", title: "Delete a command", command: String(input.id || ""), rule: "cooper-command-delete", id: undefined, cmdId: String(input.id || "") };
      case "set_shortcut": return { kind: "command", title: "Change a shortcut", command: String(input.command || "") + " → " + (input.reset ? "default" : (Array.isArray(input.keys) ? input.keys : [input.keys]).filter(Boolean).join(", ") || "none"), rule: "cooper-keys", input };
      case "undo_cooper_changes": return { kind: "command", title: input.all ? "Undo all changes to Cooper" : "Undo the last change to Cooper", command: (window.app.aiControl.history().slice(input.all ? 0 : -1).map((h) => h.change).join(", ")) || "nothing to undo", rule: "cooper-undo", all: !!input.all };
      case "rename_symbol": {
        const path = resolve(input.path);
        guard(path);
        if (!/^[A-Za-z_$][\w$]*$/.test(String(input.new_name || ""))) throw new Error("new_name must be a plain identifier");
        return { kind: "edit", path, title: "Rename " + input.symbol + " → " + input.new_name, outside: !inProject(path) };
      }
      case "debug_control": {
        const action = String(input.action || "");
        return { kind: "command", title: "Debugger", command: action + (action === "start" ? " " + rel(resolve(input.path || ex()?.active?.() || "")) : ""), rule: action === "start" ? "" : "debug-step", action };
      }
      case "edit_notebook": {
        const path = resolve(input.path);
        guard(path);
        if (!/\.ipynb$/i.test(path)) throw new Error("edit_notebook works on .ipynb files");
        return { kind: "edit", path, title: "Notebook: " + input.action + " cell " + input.index, outside: !inProject(path) };
      }
      case "run_notebook": return { kind: "command", title: "Run notebook cells", command: rel(resolve(input.path)) + " · " + (Array.isArray(input.cells) ? "cells " + input.cells.join(", ") : "all cells"), rule: "run-notebook" };
      case "connect_remote": return { kind: "command", title: "Connect to " + ({ ssh: "a server over SSH", container: "a container", wsl: "WSL" }[input.kind] || "a remote"), command: String(input.target || "") + (input.path ? ":" + input.path : ""), rule: "remote:" + input.kind + ":" + input.target };
      case "disconnect_remote": return { kind: "command", title: "Disconnect", command: window.app.remote?.active?.()?.name || "nothing is connected", rule: "remote-off" };
      case "sync_settings": return { kind: "command", title: input.direction === "download" ? "Download settings from GitHub" : "Upload settings to GitHub", command: input.direction === "download" ? "replace this computer's Cooper settings with the saved ones" : "save Cooper's settings to the private gist", rule: "sync-" + (input.direction === "download" ? "down" : "up"), direction: input.direction === "download" ? "download" : "upload" };
      case "run_tests": return { kind: "command", title: "Run tests", command: String(input.target || "all"), rule: "run-tests" };
      case "debug_evaluate": return { kind: "command", title: "Evaluate in the debugger", command: String(input.expression || ""), rule: "", expression: String(input.expression || "") };
      case "install_addon": {
        const id = String(input.id || "");
        const a = (await window.app.addons.catalog()).find((x) => x.id === id);
        if (!a) throw new Error("There is no add-on with id " + id + "; see list_addons");
        if (!a.available) throw new Error(a.name + " is not available on this system");
        if (a.needs) throw new Error(a.name + " needs " + a.needs + " first; tell the user to install " + a.needs);
        if (a.installed && !a.update && !a.broken) throw new Error(a.name + " is already installed (" + (a.version || "add-on") + ")");
        return { kind: "command", title: a.installed ? "Update add-on" : "Install add-on", command: a.name + " · " + a.title + (a.update ? " · " + a.version + " → " + a.update : ""), id: undefined, addon: id, rule: "addon:" + id };
      }
      case "remove_addon": {
        const id = String(input.id || "");
        const a = (await window.app.addons.catalog()).find((x) => x.id === id);
        if (!a) throw new Error("There is no add-on with id " + id + "; see list_addons");
        if (!a.installed && !a.broken) throw new Error(a.name + " is not installed as an add-on" + (a.onSystem ? " (it is on the computer itself; Cooper does not remove that)" : ""));
        return { kind: "command", title: "Remove add-on", command: a.name + " · " + a.title, addon: id, rule: "addon-remove:" + id };
      }
      case "add_mcp_server": {
        const name = String(input.name || "");
        const def = {};
        if (input.url) {
          def.url = String(input.url);
          if (input.headers) def.headers = Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k, String(v)]));
        } else if (input.command) {
          def.command = String(input.command);
          if (Array.isArray(input.args)) def.args = input.args.map(String);
          if (input.env) def.env = Object.fromEntries(Object.entries(input.env).map(([k, v]) => [k, String(v)]));
          if (input.cwd) def.cwd = String(input.cwd);
        } else throw new Error("Give either command or url");
        const what = def.url ? "connects to " + def.url : "runs " + [def.command, ...(def.args || [])].join(" ");
        const secrets = [...Object.keys(def.env || {}), ...Object.keys(def.headers || {})];
        return { kind: "command", title: "Add MCP server", command: name + " · " + what + (secrets.length ? " · with " + secrets.join(", ") : ""), always: true, name, def };
      }
      case "mcp_sign_in": return { kind: "command", title: "Sign in to an MCP server", command: String(input.name || "") + " · opens the sign-in page in the browser", always: true, name: String(input.name || "") };
      case "remove_mcp_server": {
        const name = String(input.name || "");
        if (!(await window.app.mcp.configs()).some((x) => x.name === name)) throw new Error("No MCP server called " + name + "; see list_mcp_servers");
        return { kind: "command", title: "Remove MCP server", command: name, name, rule: "mcp-remove:" + name };
      }
      case "remove_extension": {
        const name = String(input.name || "");
        if (!window.app.extensions.list().some((x) => x.id === name)) throw new Error("No extension called " + name + " is installed; see list_extensions");
        return { kind: "command", title: "Remove extension", command: name, name, rule: "extension-remove:" + name };
      }
      case "turn_extension": {
        const name = String(input.name || "");
        if (!window.app.extensions.list().some((x) => x.id === name)) throw new Error("No extension called " + name + " is installed; see list_extensions");
        return { kind: "command", title: "Turn extension " + (input.on ? "on" : "off"), command: name, name, on: !!input.on, rule: "extension-turn:" + name };
      }
      case "review_pull_request": {
        const r = window.app.ghReview.normalize(input);
        await window.app.ghReview.check(r.number, r.comments);
        const word = { comment: "Comment", approve: "Approve", request_changes: "Request changes" }[r.verdict];
        return { kind: "command", title: "Post a review on GitHub · " + word, command: "#" + r.number + " · " + word + " · " + r.summary.slice(0, 400) + (r.comments.length ? "\n" + r.comments.map((c) => "• " + c.path + ":" + c.line + " " + c.body.slice(0, 160)).join("\n") : ""), always: true, review: r };
      }
      case "browser_open": {
        const url = String(input.url || "").trim();
        let host = "";
        try { const u = new URL(url); if (!/^(https?|file):$/.test(u.protocol)) throw new Error(); host = u.host || "file"; } catch (_) { throw new Error("Give a full address, for example http://localhost:3000"); }
        const local = window.app.aiBrowser?.isLocal(url);
        return { kind: local ? "read" : "command", title: "Open in the browser", command: url, rule: "browser:" + host };
      }
      case "browser_click":
      case "browser_type":
      case "browser_press":
      case "browser_evaluate": {
        if (!window.app.aiBrowser?.running()) throw new Error("The browser is not open; use browser_open first");
        const at = window.app.aiBrowser.url();
        const local = window.app.aiBrowser.isLocal(at);
        let host = "";
        try { host = new URL(at).host; } catch (_) {}
        const what = name === "browser_click" ? "Click [" + input.ref + "]" : name === "browser_type" ? "Type into [" + input.ref + "]: " + String(input.text ?? "").slice(0, 80) + (input.submit ? " ⏎" : "") : name === "browser_press" ? "Press " + input.key : String(input.expression || "").slice(0, 200);
        return { kind: local ? "read" : "command", title: name === "browser_evaluate" ? "Run in the page" : "Use the page", command: what + "  (" + at + ")", rule: "browser-use:" + host };
      }
      case "read_web_page": {
        const url = String(input.url || "").trim();
        let host = "";
        try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error(); host = u.host; } catch (_) { throw new Error("Give a full http:// or https:// address"); }
        return { kind: "command", title: "Read web page", command: url, rule: "web:" + host, url, start: Number(input.start) || 0 };
      }
      case "app_command": {
        const id = String(input.id || "");
        const c = window.app.commands?.all?.().find((x) => x.id === id);
        if (!c) throw new Error("There is no command with id " + id + "; see list_app_commands");
        return { kind: "command", title: "Cooper command", command: c.cat + ": " + c.title + "  (" + id + ")", id };
      }
      default:
        if (window.app.mcp?.has?.(name)) return window.app.mcp.plan(name, input);
        return { kind: KIND[name] || "read", title: name };
    }
  }

  const AREAS = { editor: "#editor-groups", terminal: "#bottom-panel", sidebar: "#left-panel", assistant: "#right-panel" };

  const frame = () => new Promise((r) => setTimeout(r, 60));

  async function screenshot(area) {
    const zoom = window.app.uiZoom?.() || 1;
    const wv = window.__TAURI__?.webview?.getCurrentWebview?.();
    const unzoom = zoom !== 1 && wv?.setZoom && !/Windows/i.test(navigator.userAgent);
    if (unzoom) {
      await wv.setZoom(1);
      await frame();
      await frame();
    }
    try {
      return await capture(area);
    } finally {
      if (unzoom) await wv.setZoom(zoom).catch(() => {});
    }
  }

  async function capture(area) {
    const box = { x: 0, y: 0, width: 0, height: 0, view_width: window.innerWidth, max: 1400 };
    if (area !== "window") {
      const node = document.querySelector(AREAS[area]);
      const r = node?.getBoundingClientRect();
      if (!r || r.width < 4 || r.height < 4 || node.offsetParent === null) throw new Error("The " + area + " area is not visible right now; try area window");
      Object.assign(box, { x: r.left, y: r.top, width: r.width, height: r.height });
    }
    const shot = await invoke("ai_snapshot", { area: box });
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("The screenshot could not be read"));
      img.src = shot.url;
    });
    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
    if (!shot.cropped) {
      const scale = img.naturalWidth / Math.max(1, window.innerWidth);
      if (box.width) {
        sx = Math.max(0, Math.round(box.x * scale));
        sy = Math.max(0, Math.round(box.y * scale));
        sw = Math.min(img.naturalWidth - sx, Math.round(box.width * scale));
        sh = Math.min(img.naturalHeight - sy, Math.round(box.height * scale));
      }
    }
    const fit = Math.min(1, box.max / sw, box.max / sh);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * fit));
    canvas.height = Math.max(1, Math.round(sh * fit));
    canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1] || "";
    if (!data) throw new Error("The screenshot is empty");
    return { data, width: canvas.width, height: canvas.height };
  }

  const LOCKED_SETTINGS = new Set(["aiMode", "aiProtected", "aiDailyLimit", "shell", "aiCommands"]);

  function terminalReport(input) {
    const sessions = window.app.terminalSessions?.() || [];
    if (!sessions.length) return "The terminal panel has no tabs.";
    const activePane = window.app.terminalPane?.();
    const want = Number(input.tab);
    const s = sessions.find((x) => x.id === want) || sessions.find((x) => x.pane === activePane) || sessions[sessions.length - 1];
    const lines = ["Tabs: " + sessions.map((x) => x.id + " \"" + x.title + "\"" + (x.running ? " (running: " + x.running.line + ")" : "") + (x === s ? " ← shown below" : "")).join(", ")];
    const max = Math.max(200, Math.min(20000, Number(input.max_chars) || 4000));
    const n = Math.max(1, Math.min(10, Number(input.commands) || 3));
    const cards = [...s.pane.querySelectorAll(".term-card")].slice(-n);
    if (!cards.length) {
      const text = (s.pane.innerText || "").trim();
      lines.push(text ? text.slice(-max) : "(nothing printed yet)");
      return lines.join("\n\n");
    }
    for (const card of cards) {
      const cmd = card.querySelector(".term-card-cmd")?.textContent?.trim() || "";
      const code = card.querySelector(".term-card-code")?.textContent?.trim() || "";
      const state = card.classList.contains("is-running") ? "still running" : code ? code : card.classList.contains("is-fail") ? "failed" : "finished";
      let out = (card.querySelector(".term-card-body")?.innerText || "").replace(/\n{3,}/g, "\n\n").trimEnd();
      if (out.length > max) out = "[… " + (out.length - max) + " earlier characters left out]\n" + out.slice(-max);
      lines.push("$ " + cmd + "   [" + state + "]\n" + (out || "(no output)"));
    }
    return lines.join("\n\n");
  }

  function needsApproval(p, mode) {
    if (p.kind === "read") return false;
    if (p.always) return true;
    if (p.kind === "edit") return mode === "ask" || p.outside;
    return mode !== "full";
  }

  async function execute(name, input, p, ctx) {
    switch (name) {
      case "list_files": {
        const path = resolve(input.path || "");
        if ((await kind(path)) !== "dir") throw new Error(rel(path) + " is not a folder");
        const depth = Math.min(6, Math.max(1, Number(input.depth) || 2));
        return { text: (inProject(path) ? (rel(path) === path ? path : rel(path) || ".") : path) + "\n" + await listTree(path, depth), label: rel(path) || "." };
      }
      case "read_file": {
        const path = resolve(input.path);
        guard(path);
        const k = await kind(path);
        if (k === "dir") throw new Error(rel(path) + " is a folder; use list_files");
        if (!k) throw new Error(rel(path) + " does not exist");
        if (ex()?.isBinary?.(path.split(/[\\/]/).pop())) throw new Error(rel(path) + " is a binary file");
        const cur = await readCurrent(path);
        if (cur.text.length > 2_000_000 && !input.start_line) throw new Error("The file is very large; read it in parts with start_line and end_line");
        return { text: numbered(cur.text, Number(input.start_line) || 0, Number(input.end_line) || 0), label: rel(path) };
      }
      case "read_terminal":
        return { text: terminalReport(input), label: input.tab ? "tab " + input.tab : "terminal" };
      case "look_at_screen": {
        const area = ["window", "editor", "terminal", "sidebar", "assistant"].includes(input.area) ? input.area : "window";
        const shot = await screenshot(area);
        return { text: "Screenshot of " + (area === "window" ? "the whole window" : "the " + area + " area") + " (" + shot.width + "×" + shot.height + " px).", image: { media: "image/jpeg", data: shot.data }, label: area };
      }
      case "remember": {
        if (!window.app.aiMemory) throw new Error("Memory is not available");
        const r = await window.app.aiMemory.remember(input.note, input.scope === "global" ? "global" : "project");
        return { text: r.added ? "Saved to " + r.scope + " memory." : "That note is already in " + r.scope + " memory.", label: String(input.note || "") };
      }
      case "forget": {
        if (!window.app.aiMemory) throw new Error("Memory is not available");
        const n = await window.app.aiMemory.forget(input.text);
        return { text: n ? "Removed " + n + " note" + (n === 1 ? "" : "s") + "." : "No note contained that text.", label: String(input.text || "") };
      }
      case "get_settings": {
        const f = String(input.filter || "").toLowerCase();
        const c = window.app.config || {};
        const out = {};
        for (const k of Object.keys(window.app.configDefaults || c).sort()) if (!f || k.toLowerCase().includes(f)) out[k] = c[k];
        return { text: JSON.stringify(out, null, 1), label: f || "all", count: Object.keys(out).length };
      }
      case "set_setting": {
        window.app.aiControl?.snapshot("setting " + p.key);
        window.app.updateConfig(p.key, p.value);
        window.app.syncControls?.();
        return { text: p.key + " is now " + JSON.stringify(window.app.config?.[p.key]), label: p.key };
      }
      case "find_code": {
        const root = ex()?.root?.();
        if (!root) throw new Error("No folder is open");
        const query = String(input.query || "").trim();
        if (!query) throw new Error("query is empty");
        const files = (ex()?.index?.() || []).map((f) => f.path).filter((p) => !isProtected(p));
        if (!files.length) return { text: "The project has no files yet, or they are still being listed.", label: query, count: 0 };
        const limit = Math.max(1, Math.min(20, Number(input.limit) || 8));
        const [words, meaning] = await Promise.all([
          invoke("ai_find", { files, query, limit: limit * 2 }),
          window.app.codeSearch?.ready?.() ? window.app.codeSearch.search(query, limit * 2).catch(() => null) : null,
        ]);
        const merged = new Map();
        const add = (path, rank) => {
          if (isProtected(path)) return null;
          const m = merged.get(path) || { path, rank: 0 };
          m.rank += 1 / (20 + rank);
          merged.set(path, m);
          return m;
        };
        words.forEach((h, i) => { const m = add(h.path, i); if (m) m.words = h; });
        (meaning || []).forEach((h, i) => { const m = add(h.path, i); if (m) m.meaning = h; });
        const hits = [...merged.values()].sort((a, b) => b.rank - a.rank).slice(0, limit);
        if (!hits.length) return { text: "Nothing matched. Try other words or use search for an exact name.", label: query, count: 0 };
        const text = hits.map((h, i) => {
          const parts = [(i + 1) + ". " + rel(h.path) + (h.words ? "  (score " + h.words.score + ")" : "") + (h.meaning ? "  (similar in meaning)" : "")];
          if (h.words?.symbols.length) parts.push("   defines: " + h.words.symbols.map(([n, l]) => n + ": " + l).join("\n            "));
          if (h.words?.lines.length) parts.push("   matches: " + h.words.lines.map(([n, l]) => n + ": " + l).join("\n            "));
          if (h.meaning) parts.push("   closest parts: " + h.meaning.parts.map((p) => "lines " + p.start + "-" + p.end + (p.head ? " (" + p.head + ")" : "")).join("\n                  "));
          return parts.join("\n");
        }).join("\n\n");
        const how = meaning ? "ranked by words and by meaning" : "ranked by words";
        return { text: text + "\n\n(" + files.length + " files " + how + ")", label: query, count: hits.length };
      }
      case "search": {
        const root = ex()?.root?.();
        const where = input.path ? resolve(input.path) : root;
        if (!where) throw new Error("No folder is open");
        const pattern = String(input.pattern || "");
        if (!pattern) throw new Error("pattern is empty");
        let r;
        const rgArgs = ["--line-number", "--no-heading", "--color", "never", "--max-count", "30", "--max-columns", "300", "--max-columns-preview"];
        if (!input.regex) rgArgs.push("--fixed-strings");
        if (input.glob) rgArgs.push("--glob", String(input.glob));
        rgArgs.push("-e", pattern, "--", where);
        try { r = await invoke("proc_run", { program: "rg", args: rgArgs, cwd: root || where, timeout: 60 }); }
        catch (_) {
          const gArgs = ["-rnI", input.regex ? "-E" : "-F", "--exclude-dir=.git", "--exclude-dir=node_modules", "--exclude-dir=target", "--exclude-dir=.venv"];
          if (input.glob) gArgs.push("--include=" + String(input.glob));
          gArgs.push("-e", pattern, "--", where);
          r = await invoke("proc_run", { program: "grep", args: gArgs, cwd: root || where, timeout: 60 });
        }
        if (r.code > 1) throw new Error((r.stderr || "search failed").trim());
        const lines = r.stdout.split("\n").filter(Boolean).filter((l) => !isProtected(l.split(":")[0]));
        const shown = lines.slice(0, 300).map((l) => (root && l.startsWith(root) ? l.slice(root.length + 1) : l));
        return { text: shown.length ? shown.join("\n") + (lines.length > 300 ? "\n[" + (lines.length - 300) + " more matches not shown]" : "") : "No matches", label: pattern, count: lines.length };
      }
      case "write_file":
      case "edit_file": {
        const enc = p.before != null ? (await readCurrent(p.path)).encoding : "utf-8";
        await writeText(p.path, p.after, enc);
        await refreshAfter([p.path]);
        const lines = String(p.after).split("\n").length;
        const mcpNote = await window.app.mcp?.afterWrite?.(p.path).catch(() => "") || "";
        ctx?.onWrote?.(p.path);
        return { text: (name === "edit_file" ? "Edited " + rel(p.path) + (p.count > 1 ? " (" + p.count + " places)" : "") : (p.before == null ? "Created " : "Wrote ") + rel(p.path) + " (" + lines + " lines)") + (mcpNote ? "\n" + mcpNote : ""), label: rel(p.path) };
      }
      case "rename_file": {
        await fsx().rename(p.path, p.to);
        await ex()?.relocate?.(p.path, p.to);
        await refreshAfter([p.path, p.to]);
        ctx?.onWrote?.(p.to);
        return { text: "Renamed " + rel(p.path) + " to " + rel(p.to), label: rel(p.to) };
      }
      case "delete_file": {
        if (ex()?.closeUnder) await ex().closeUnder(p.path);
        if (ex()?.openPaths?.().includes(p.path)) await ex().close(p.path, { force: true });
        await invoke("move_to_trash", { paths: [p.path] });
        await refreshAfter([p.path]);
        return { text: "Moved " + rel(p.path) + " to the trash", label: rel(p.path) };
      }
      case "run_command": {
        const timeout = Math.min(1800, Math.max(1, Number(input.timeout_seconds) || 120));
        const id = "sh-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        ctx.onRunning?.(id);
        const r = await invoke("ai_shell", { id, command: p.command, cwd: p.cwd, timeout });
        await refreshAfter([]);
        const status = r.timed_out ? "stopped after " + timeout + " s (timeout)" : r.stopped ? "stopped by the user" : "exit code " + r.code;
        const out = r.output.trimEnd();
        return { text: status + (r.truncated ? " · output was long, only the end is kept" : "") + "\n" + (out ? cap(out) : "(no output)"), output: out, status, failed: r.code !== 0, label: p.command };
      }
      case "run_in_terminal": {
        if (!window.app.runCommand) throw new Error("The terminal is not available");
        await window.app.runCommand(p.command, { cwd: p.cwd });
        const tab = (window.app.terminalSessions?.() || []).find((x) => x.pane === window.app.terminalPane?.());
        return { text: "Started in the terminal panel" + (tab ? " (tab " + tab.id + ")" : "") + ". Use read_terminal to see what it prints; give it a few seconds first.", label: p.command };
      }
      case "git": {
        const root = ex()?.root?.();
        if (!root) throw new Error("No folder is open");
        const r = await invoke("git_run", { cwd: root, args: p.args, input: null, timeout: 300 });
        await refreshAfter([]);
        const out = ((r.stdout || "") + (r.stderr ? (r.stdout ? "\n" : "") + r.stderr : "")).trimEnd();
        return { text: "exit code " + r.code + "\n" + (out ? cap(out) : "(no output)"), output: out, failed: r.code !== 0, label: p.command };
      }
      case "open_file": {
        const path = resolve(input.path);
        await window.app.openFile(path);
        const line = Number(input.line) || 0;
        if (line > 0 && window.editor?.getModel()) {
          window.editor.setPosition({ lineNumber: line, column: 1 });
          window.editor.revealLineInCenter(line);
        }
        return { text: "Opened " + rel(path) + (line ? " at line " + line : ""), label: rel(path) };
      }
      case "get_editor_state": {
        const ed = window.editor;
        const model = ed?.getModel?.();
        const active = ex()?.active?.() || null;
        const sel = ed?.getSelection?.();
        const selected = model && sel && !sel.isEmpty() ? model.getValueInRange(sel) : "";
        const state = {
          project: ex()?.root?.() || null,
          open_tabs: (ex()?.openPaths?.() || []).map(rel),
          active_file: active ? rel(active) : null,
          unsaved: (ex()?.openPaths?.() || []).filter((x) => ex().isDirty(x)).map(rel),
          cursor: ed?.getPosition?.() ? { line: ed.getPosition().lineNumber, column: ed.getPosition().column } : null,
          selection: selected ? { from_line: sel.startLineNumber, to_line: sel.endLineNumber, text: cap(selected, 8000) } : null,
          split: ex()?.isSplit?.() ? ex().layout().map((g) => ({ tabs: g.paths.map(rel), active: g.active ? rel(g.active) : null })) : null,
          git_branch: window.app.scm?.state?.branch || null,
        };
        return { text: JSON.stringify(state, null, 2), label: "" };
      }
      case "get_problems": {
        const list = window.app.problems?.list?.() || [];
        const only = input.path ? resolve(input.path) : null;
        const out = [];
        for (const f of list) {
          if (only && f.path !== only) continue;
          for (const it of f.items) out.push(rel(f.path) + ":" + it.line + ":" + it.col + " " + it.severity + " " + it.message.split("\n")[0] + (it.source ? " [" + it.source + "]" : ""));
        }
        return { text: out.length ? out.slice(0, 300).join("\n") + (out.length > 300 ? "\n[" + (out.length - 300) + " more]" : "") : "No problems reported", label: only ? rel(only) : "", count: out.length };
      }
      case "list_app_commands": {
        const q = String(input.filter || "").toLowerCase();
        const all = (window.app.commands?.all?.() || []).filter((c) => !c.hidden && !c.editor && (!q || (c.id + " " + c.title).toLowerCase().includes(q)));
        return { text: all.map((c) => c.id + "  —  " + c.cat + ": " + c.title + (c.keys ? "  [" + c.keys + "]" : "")).join("\n") || "No matching commands", label: q };
      }
      case "extension_guide":
        return { text: await invoke("extension_guide"), label: "cooper-extension.json" };
      case "connect_remote": {
        const R = window.app.remote;
        const t = input.kind === "ssh" ? await R.connectSsh(input.target, input.path) : input.kind === "container" ? await R.connectContainer(input.target) : await R.connectWsl(input.target, input.path);
        ctx?.onFolder?.(ex()?.root?.());
        return { text: "Connected to " + t.name + " (" + t.kind + "). The project " + t.remote_root + " is open in Cooper as " + t.local_root + "; run_command, run_in_terminal, tests and new terminals now run there. Language servers still run on this computer.", label: t.name };
      }
      case "disconnect_remote": {
        const had = await window.app.remote.disconnect();
        return { text: had ? "Disconnected; commands run on this computer again" : "Nothing was connected", label: "local" };
      }
      case "sync_settings": {
        if (p.direction === "upload") {
          const r = await window.app.sync.upload();
          return { text: "Uploaded Cooper's settings to the private gist " + r.info.url + (r.skipped.length ? ". Left out large extensions: " + r.skipped.join(", ") : ""), label: "upload" };
        }
        const r = await window.app.sync.download({ installAddons: false });
        const missing = r.report.failed;
        return { text: window.app.sync.describe(r.report) + ". Add-ons that the saved settings use are not installed automatically; use install_addon if the user wants them.", label: "download", failed: missing.length > 0 };
      }
      case "read_notebook": {
        const path = resolve(input.path);
        guard(path);
        const cells = await window.app.notebook.read(path);
        return { text: JSON.stringify(cells, null, 1), label: rel(path), count: cells.length };
      }
      case "edit_notebook": {
        if (!(await kind(p.path))) await fsx().writeText(p.path, "");
        const cells = await window.app.notebook.edit(p.path, input);
        ctx?.onWrote?.(p.path);
        return { text: "Saved " + rel(p.path) + " · it now has " + cells.length + " cells:\n" + cells.map((c) => c.index + " " + c.type + ": " + c.source.split("\n")[0].slice(0, 80)).join("\n"), label: rel(p.path) };
      }
      case "run_notebook": {
        const path = resolve(input.path);
        const cells = await window.app.notebook.run(path, input.cells ?? "all");
        const k = window.app.notebook.kernel(path);
        const failed = cells.some((c) => /Error: |Traceback/.test(c.output));
        return { text: (k ? "Kernel: Python " + (k.version || "") + " (" + (k.python || "") + ")\n" : "") + JSON.stringify(cells, null, 1), label: rel(path), failed };
      }
      case "list_tests": {
        if (input.refresh || !window.app.tests.list().length) await window.app.tests.scan();
        const list = window.app.tests.list();
        const n = list.reduce((a, f) => a + f.tests.length, 0);
        return { text: n ? list.map((f) => f.file + " (" + f.kind + ")\n" + f.tests.map((t) => "  " + t.id + "  line " + t.line + (t.status ? "  [" + t.status + "]" : "")).join("\n")).join("\n") : "No tests found (Cooper finds pytest, Jest, Vitest, Go and Rust tests)", label: n + " tests", count: n };
      }
      case "run_tests": {
        const T = window.app.tests;
        if (!T.list().length) await T.scan();
        let ids = T.find(input.target);
        if (Array.isArray(ids) && !ids.length) { await T.scan(); ids = T.find(input.target); }
        if (Array.isArray(ids) && !ids.length) throw new Error("No test matches " + input.target + "; see list_tests");
        const r = await T.run(ids, { quiet: true });
        if (!r) throw new Error("Tests are already running");
        const bad = r.tests.filter((t) => t.status !== "passed" && t.status !== "skipped");
        return { text: (r.summary || "Nothing ran") + (r.errors.length ? "\n" + r.errors.join("\n") : "") + (bad.length ? "\n\n" + bad.slice(0, 30).map((t) => t.id + ": " + t.status + (t.message ? "\n" + t.message.split("\n").slice(0, 25).join("\n") : "")).join("\n\n") : ""), label: r.summary, failed: bad.length > 0 };
      }
      case "describe_ui":
        return { text: JSON.stringify(window.app.aiControl.describe(), null, 1), label: "Cooper's interface" };
      case "set_ui_style": {
        const C = window.app.aiControl;
        const css = C.change(p.mode === "reset" ? "removed the custom style" : "style", () => C.setStyle(p.css, p.mode));
        return { text: (p.mode === "reset" ? "Removed Cooper's custom style." : "Applied. Cooper's custom style is now " + css.length + " characters long.") + " Check it with look_at_screen.", label: p.mode };
      }
      case "toolbar": {
        const C = window.app.aiControl;
        const list = C.change("toolbar", () => C.toolbarChange(p.change));
        return { text: "Toolbar now: " + list.map((b) => b.id + (b.hidden ? " (hidden)" : "") + (b.custom ? " (added)" : "")).join(", "), label: "toolbar" };
      }
      case "create_command": {
        const C = window.app.aiControl;
        const m = C.change("command " + (p.input.title || p.input.id), () => C.createCommand(p.input));
        return { text: "Created " + m.id + " (" + m.title + ") with " + m.steps.length + " steps. It is in the command palette under My commands; run it with app_command, give it a key with set_shortcut or a button with toolbar.", label: m.id };
      }
      case "delete_command": {
        const C = window.app.aiControl;
        C.change("deleted " + p.cmdId, () => C.deleteCommand(p.cmdId));
        return { text: "Deleted " + p.cmdId, label: p.cmdId };
      }
      case "set_shortcut": {
        const C = window.app.aiControl;
        const r = C.change("shortcut " + p.input.command, () => C.setShortcut(p.input));
        return { text: r.command + " now has " + (r.keys.length ? r.keys.join(", ") : "no shortcut") + "." + (r.conflicts.length ? " Note: " + r.conflicts.join("; ") + "." : ""), label: r.command };
      }
      case "set_layout":
        return { text: "Layout now: " + JSON.stringify(window.app.aiControl.layout(input)), label: "layout" };
      case "list_cooper_changes": {
        const h = window.app.aiControl.history();
        return { text: h.length ? h.map((x, i) => (i + 1) + ". " + x.when + " · " + x.change).join("\n") : "No changes to Cooper can be undone", label: h.length + " changes" };
      }
      case "undo_cooper_changes": {
        const undone = window.app.aiControl.undo(p.all);
        return { text: "Undid " + undone.length + " change" + (undone.length === 1 ? "" : "s") + ": " + undone.join(", ") + ". Cooper's settings, look, toolbar, commands and shortcuts are as they were before.", label: p.all ? "all" : "last" };
      }
      case "file_symbols": {
        const path = resolve(input.path);
        if (!(window.app.explorer?.openPaths?.() || []).includes(path)) await window.app.openFile(path, { quiet: true });
        const model = monaco.editor.getModel(monaco.Uri.file(path));
        if (!model) throw new Error("Could not open " + input.path);
        const tree = await window.app.lsp.symbols(model, true);
        if (!tree) throw new Error("No language server gives symbols for " + model.getLanguageId() + " files; see list_addons");
        const S = window.app.symbols;
        const lines = S.flatten(tree).map(({ n, depth }) => "  ".repeat(depth) + S.kindName(n.kind) + " " + n.name + (n.detail ? " (" + n.detail + ")" : "") + " · line " + ((n.selectionRange || n.range).start.line + 1) + "–" + (n.range.end.line + 1));
        return { text: lines.join("\n") || "This file has no symbols", label: lines.length + " symbols" };
      }
      case "project_symbols": {
        const list = await window.app.lsp.workspaceSymbols(input.query);
        if (!list.length && !window.app.lsp.clients().some((c) => c.state === "ready")) throw new Error("No language server is running yet; open a code file of that language first");
        const root = window.app.explorer?.root?.() || "";
        const S = window.app.symbols;
        const lines = list.slice(0, 200).map((x) => S.kindName(x.kind) + " " + x.name + (x.container ? " in " + x.container : "") + " · " + (root && x.path.startsWith(root) ? x.path.slice(root.length + 1) : x.path) + ":" + x.line);
        return { text: lines.join("\n") || "No symbol matches " + input.query, label: list.length + " found" };
      }
      case "call_hierarchy": {
        const path = resolve(input.path);
        if (!(window.app.explorer?.openPaths?.() || []).includes(path)) await window.app.openFile(path, { quiet: true });
        const model = monaco.editor.getModel(monaco.Uri.file(path));
        if (!model) throw new Error("Could not open " + input.path);
        const ln = Math.max(1, Math.min(model.getLineCount(), Number(input.line) || 1));
        const text = model.getLineContent(ln);
        const m = new RegExp("(^|[^\\w$])(" + String(input.symbol || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(?![\\w$])").exec(text);
        if (!m) throw new Error("\"" + input.symbol + "\" is not on line " + ln);
        const col = m.index + m[1].length + 1;
        const r = await window.app.lsp.callHierarchy(model, { lineNumber: ln, column: col }, input.direction === "outgoing" ? "outgoing" : "incoming");
        if (!r.item) throw new Error("There is no function at " + input.symbol + " on line " + ln);
        const root = window.app.explorer?.root?.() || "";
        const short = (p) => (root && p.startsWith(root) ? p.slice(root.length + 1) : p);
        const incoming = input.direction !== "outgoing";
        const lines = r.calls.map((c) => c.name + " · " + (incoming ? c.sites.map((s) => short(s.path) + ":" + s.line).join(", ") : short(c.path) + ":" + c.line));
        return { text: (incoming ? "Calls to " : "Calls made by ") + r.item.name + ":\n" + (lines.join("\n") || "(none)"), label: r.calls.length + " calls" };
      }
      case "go_to_definition": case "find_references": {
        const r = await window.app.lsp.query(name === "find_references" ? "references" : "definition", { path: resolve(input.path), line: input.line, symbol: input.symbol });
        const lines = r.locations.map((l) => rel(l.path) + ":" + l.line + ":" + l.column + "  " + l.text);
        return { text: lines.length ? lines.join("\n") : "The language server found nothing", label: input.symbol, count: lines.length };
      }
      case "rename_symbol": {
        const r = await window.app.lsp.query("rename", { path: p.path, line: input.line, symbol: input.symbol, newName: input.new_name });
        await refreshAfter(r.files.map((f) => f.path));
        return { text: "Renamed " + input.symbol + " to " + input.new_name + " in " + r.files.length + " file" + (r.files.length === 1 ? "" : "s") + ": " + r.files.map((f) => rel(f.path) + " (" + f.changes + ")").join(", ") + (r.complete ? "" : ". Some files were skipped because they changed meanwhile."), label: input.new_name, failed: !r.complete };
      }
      case "debug_state": {
        const D = window.app.debug;
        const st = D.state();
        const out = { status: st.status, kind: st.kind, file: st.path ? rel(st.path) : null, stack: st.frames.slice(0, 20).map((f) => f.name + " " + (f.path ? rel(f.path) : "") + ":" + f.line), variables: D.variables(), breakpoints: Object.fromEntries(Object.entries(D.breakpoints()).map(([k, v]) => [rel(k), v])), watch: D.watches(), console: D.console(3000) };
        return { text: JSON.stringify(out, null, 1), label: st.status };
      }
      case "set_breakpoint": {
        const path = resolve(input.path);
        const D = window.app.debug;
        const line = Number(input.line);
        let list = D.setBreakpoint(path, line, !input.remove, input.remove || input.hit_count !== undefined || input.log_message !== undefined ? undefined : input.condition);
        if (!input.remove && (input.hit_count !== undefined || input.log_message !== undefined)) {
          D.setOptions(path, line, { condition: input.condition, hit: input.hit_count, log: input.log_message });
          list = D.breakpoints()[path] || [];
        }
        const what = (b) => b.line + (b.log ? " logs \"" + b.log + "\"" : "") + (b.condition ? " if " + b.condition : "") + (b.hit ? " hits " + b.hit : "");
        return { text: rel(path) + " breakpoints: " + (list.map(what).join(", ") || "none"), label: rel(path) + ":" + input.line };
      }
      case "debug_watch": {
        const D = window.app.debug;
        if (input.action === "add") await D.addWatch(input.expression);
        else if (input.action === "remove") D.removeWatch(String(input.expression || ""));
        const list = D.watches();
        return { text: list.length ? list.map((w) => w.expression + " = " + (w.error ? "error: " + w.error : w.value)).join("\n") : "No watch expressions", label: input.action };
      }
      case "debug_control": {
        const D = window.app.debug;
        if (p.action === "start" && input.path) await window.app.openFile(resolve(input.path));
        const fn = { start: D.start, continue: D.cont, pause: D.pause, step_over: D.stepOver, step_into: D.stepInto, step_out: D.stepOut, stop: D.stop, restart: D.restart }[p.action];
        if (!fn) throw new Error("Unknown action " + p.action);
        await fn();
        for (let i = 0; i < 50 && ["starting", "running"].includes(D.state().status) && p.action !== "pause" && p.action !== "stop"; i++) await new Promise((r) => setTimeout(r, 200));
        const st = D.state();
        return { text: "Debugger is " + st.status + (st.frames[0] ? " at " + st.frames[0].name + " " + (st.frames[0].path ? rel(st.frames[0].path) : "") + ":" + st.frames[0].line : "") + ". Read debug_state for variables.", label: p.action };
      }
      case "debug_evaluate": {
        const r = await window.app.debug.evaluate(p.expression);
        return { text: typeof r === "string" ? r : JSON.stringify(r), label: p.expression };
      }
      case "list_addons": {
        const q = String(input.filter || "").toLowerCase();
        const all = (await window.app.addons.catalog()).filter((a) => !q || (a.id + " " + a.name + " " + a.title + " " + a.about).toLowerCase().includes(q));
        const state = (a) => a.broken ? "files missing (install again)" : a.installed ? "installed " + (a.version || "") + (a.update ? ", update to " + a.update + " available" : "") : a.onSystem ? "already on this computer" : !a.available ? "not available on this system" : a.needs ? "needs " + a.needs + " first" : "not installed";
        return { text: all.length ? all.map((a) => a.id + " — " + a.title + " (" + a.name + ", " + a.group + "): " + state(a)).join("\n") : "No add-ons match", label: q || all.length + " add-ons", count: all.length };
      }
      case "install_addon": {
        const opts = { quiet: true };
        const ok = await window.app.addons.installServer(p.addon, opts);
        if (!ok) throw new Error(opts.error || "The download did not finish");
        const a = (await window.app.addons.catalog()).find((x) => x.id === p.addon);
        return { text: a.name + " " + (a.version || "") + " is installed and switched on · " + a.title, label: a.name };
      }
      case "remove_addon": {
        await window.app.addons.uninstall(p.addon);
        return { text: "Removed the " + p.addon + " add-on", label: p.addon };
      }
      case "list_mcp_servers": {
        const list = await window.app.mcp.configs();
        return { text: list.length ? JSON.stringify(list, null, 2) : "No MCP servers are configured", label: list.length + " servers" };
      }
      case "add_mcp_server": {
        const S = await window.app.mcp.put(p.name, p.def);
        if (S?.status === "signin") return { text: p.name + " is saved but needs the user to sign in. Ask them, then call mcp_sign_in (it opens the sign-in page in their browser), or they can press Sign in on its card in Add-ons.", label: p.name };
        if (S?.status !== "ready") throw new Error(p.name + " was saved but could not connect: " + (S?.error || "unknown error") + ". Fix it with add_mcp_server or remove it with remove_mcp_server.");
        return { text: p.name + " is connected · its " + S.tools.length + " tools are available to you now as mcp__" + p.name.replace(/[^A-Za-z0-9_-]/g, "_") + "__<tool>: " + S.tools.map((t) => t.name).join(", "), label: p.name };
      }
      case "mcp_sign_in": {
        const S = await window.app.mcp.signIn(p.name);
        if (S?.status !== "ready") throw new Error(p.name + " is still not connected: " + (S?.error || "unknown error"));
        return { text: p.name + " is signed in and connected · its " + S.tools.length + " tools are available now", label: p.name };
      }
      case "remove_mcp_server": {
        await window.app.mcp.drop(p.name);
        return { text: "Removed the " + p.name + " MCP server", label: p.name };
      }
      case "list_extensions": {
        const E = window.app.extensions;
        const list = E.list().map((x) => ({ name: x.id, displayName: E.nameOf(x), version: x.manifest?.version || "", adds: x.manifest ? E.summary(x.manifest) : "", runs: x.manifest ? E.programs(x.manifest) : [], loaded: !x.error, on: E.enabled(x.id), problems: x.error ? [x.error] : E.problems(x.id), folder: x.path }));
        return { text: list.length ? JSON.stringify(list, null, 2) : "No extensions are installed", label: list.length + " installed" };
      }
      case "install_extension": {
        const r = await window.app.extensions.write(p.name, p.files);
        const E = window.app.extensions;
        const text = "Installed " + p.name + " in " + r.ext.path + " · it adds " + E.summary(r.ext.manifest) + "."
          + (r.problems.length ? "\nThese parts did not load, fix them and install again: " + r.problems.join("; ") : "\nEverything loaded. Files with its languages now use it; themes are in Settings → Editor theme.")
          + (E.programs(r.ext.manifest).some((x) => /downloads from/.test(x)) ? "\nIts language server can be downloaded in Add-ons → Extensions." : "");
        return { text, label: p.name, failed: r.problems.length > 0 };
      }
      case "install_vsix": {
        const r = await window.app.extensions.addVsix(p.path, { ask: false, quiet: true, details: true, throw: true });
        const E = window.app.extensions;
        const themes = (r.ext.manifest?.themes || []).map((x) => x.label);
        const text = "Added " + E.nameOf(r.ext) + " as the Cooper extension " + r.ext.id + " · it adds " + E.summary(r.ext.manifest) + "."
          + (themes.length ? "\nIts themes are in Settings → Editor theme: " + themes.join(", ") + "." : "")
          + (r.notAdded.length ? "\nNot added (tell the user): " + r.notAdded.join("; ") + "." : "")
          + (r.problems.length ? "\nThese parts did not load: " + r.problems.join("; ") : "");
        return { text, label: r.ext.id, failed: r.problems.length > 0 };
      }
      case "use_skill":
        return await window.app.aiSkills.use(input);
      case "search_open_vsx": {
        const q = String(input.query || "").trim();
        const r = await invoke("openvsx_search", { query: q, category: input.category || null, offset: 0 });
        const E = window.app.extensions;
        const installed = new Map(E.list().map((x) => [x.id, x.manifest?.version || ""]));
        const lines = r.items.map((x) => "- " + x.id + " v" + x.version + " · " + x.displayName + (x.description ? ": " + x.description : "") + " · " + x.downloads + " downloads" + (x.verified ? " · verified publisher" : "") + (x.deprecated ? " · deprecated" : "") + (installed.has(x.cooper) ? " · installed v" + installed.get(x.cooper) : ""));
        return { text: lines.length ? "Open VSX (" + r.host + ") has " + r.total + " for \"" + q + "\"" + (r.total > lines.length ? ", the first " + lines.length + ":" : ":") + "\n" + lines.join("\n") + "\nAdd one with install_open_vsx." : "Nothing on Open VSX (" + r.host + ") matches \"" + q + "\"", label: r.total + " found" };
      }
      case "install_open_vsx": {
        const r = await window.app.extensions.installVsx(p.id, { ask: false, quiet: true, details: true, throw: true, preview: p.preview });
        const E = window.app.extensions;
        const themes = (r.ext.manifest?.themes || []).map((x) => x.label);
        const text = (r.updated ? "Updated " : "Added ") + E.nameOf(r.ext) + " " + (r.ext.manifest?.version || "") + " from Open VSX as the Cooper extension " + r.ext.id + " · it adds " + E.summary(r.ext.manifest) + "."
          + (themes.length ? "\nIts themes are in Settings → Editor theme: " + themes.join(", ") + "." : "")
          + (r.notAdded.length ? "\nNot added (tell the user): " + r.notAdded.join("; ") + "." : "")
          + (r.problems.length ? "\nThese parts did not load: " + r.problems.join("; ") : "");
        return { text, label: r.ext.id, failed: r.problems.length > 0 };
      }
      case "remove_extension": {
        await window.app.extensions.drop(p.name);
        return { text: "Removed the " + p.name + " extension", label: p.name };
      }
      case "list_pull_requests": {
        const r = await window.app.ghReview.list();
        return { text: r.pulls.length ? r.repo + " open pull requests:\n" + r.pulls.map((x) => "#" + x.number + " " + x.title + " · " + x.author + " · " + x.head + " → " + x.base + (x.draft ? " · draft" : "")).join("\n") : "There are no open pull requests in " + r.repo, label: r.pulls.length + " open" };
      }
      case "read_pull_request": {
        const r = await window.app.ghReview.read(input.number);
        return { text: r.text, label: "#" + r.number + " " + String(r.title || "").slice(0, 50) };
      }
      case "review_pull_request": {
        const r = await window.app.ghReview.post(p.review);
        return { text: "Posted the review on #" + p.review.number + (r.url ? " · " + r.url : ""), label: "#" + p.review.number };
      }
      case "browser_open": return { text: await B().open(String(input.url).trim()), label: String(input.url) };
      case "browser_snapshot": return { text: await B().snapshot(), label: B().url() };
      case "browser_click": return { text: await B().click(input.ref), label: "[" + input.ref + "]" };
      case "browser_type": return { text: await B().type(input.ref, input.text, !!input.submit), label: "[" + input.ref + "]" };
      case "browser_press": return { text: await B().press(String(input.key || "")), label: String(input.key || "") };
      case "browser_screenshot": {
        const image = await B().screenshot();
        return { text: "Screenshot of " + B().url() + " (1280 px wide).", image, label: B().url() };
      }
      case "browser_console": return { text: B().console(), label: "console" };
      case "browser_evaluate": {
        const value = await B().evaluate(String(input.expression || ""));
        let text;
        try { text = value === undefined ? "undefined" : JSON.stringify(value, null, 2); } catch (_) { text = String(value); }
        return { text: cap(text), label: "script" };
      }
      case "browser_close": await B().close(); return { text: "Closed the browser.", label: "browser" };
      case "run_subagents": {
        const list = (Array.isArray(input.tasks) ? input.tasks : []).filter((x) => x && String(x.prompt || "").trim()).slice(0, 4);
        if (!list.length) throw new Error("tasks is empty");
        if (!window.app.aiTasks?.helpers) throw new Error("Helpers are not available");
        const reports = await window.app.aiTasks.helpers(list, { stopped: ctx?.stopped });
        const text = reports.map((r, i) => "## Helper " + (i + 1) + ": " + r.title + (r.status !== "done" ? " (" + r.status + (r.error ? ": " + r.error : "") + ")" : "") + "\n" + (r.result || "(no report)")).join("\n\n");
        return { text: cap(text), label: list.length + (list.length === 1 ? " helper" : " helpers"), count: reports.filter((r) => r.status === "done").length };
      }
      case "read_web_page": {
        const page = await window.app.aiWeb.read(p.url, p.start);
        if (page.status >= 400) throw new Error("The page answered " + page.status + (page.text ? ":\n" + page.text.slice(0, 1500) : ""));
        const head = (page.title ? "# " + page.title + "\n" : "") + "Address: " + page.url + "\n" + (page.start ? "Part from character " + page.start + " of " + page.total + "\n" : "") + "\n";
        const tail = page.next != null ? "\n\n[The page continues: call read_web_page with start " + page.next + " to read more. " + page.total + " characters in all.]" : "";
        return { text: head + (page.text || "(the page has no readable text)") + tail, label: (page.title || page.url).slice(0, 60) };
      }
      case "turn_extension": {
        await window.app.extensions.setEnabled(p.name, p.on);
        return { text: "Turned the " + p.name + " extension " + (p.on ? "on" : "off"), label: p.name };
      }
      case "app_command": {
        const ok = await window.app.commands.exec(p.id);
        return { text: ok ? "Ran " + p.id : "Could not run " + p.id, label: p.id, failed: !ok };
      }
      case "open_folder": {
        if (p.create) await fsx().mkdir(p.path);
        await window.app.openFolder(p.path);
        if (ex()?.root?.() !== p.path) return { text: "The folder was not opened; the user kept the current project open.", label: p.path, failed: true };
        ctx?.onFolder?.(p.path);
        return { text: (p.create ? "Created and opened " : "Opened ") + p.path + ". It is now the project folder, so relative paths and commands work inside it.", label: p.path };
      }
      default:
        if (window.app.mcp?.has?.(name)) return window.app.mcp.call(name, input);
        throw new Error("Unknown tool " + name);
    }
  }

  function preview(name, input) {
    const s = (v) => String(v ?? "");
    switch (name) {
      case "read_file": return s(input.path) + (input.start_line ? ":" + input.start_line + (input.end_line ? "–" + input.end_line : "") : "");
      case "list_files": return s(input.path) || ".";
      case "search": return s(input.pattern);
      case "find_code": return s(input.query);
      case "read_terminal": return input.tab ? "tab " + input.tab : "";
      case "look_at_screen": return s(input.area || "window");
      case "remember": return s(input.note);
      case "forget": return s(input.text);
      case "get_settings": return s(input.filter);
      case "set_setting": return s(input.key) + " = " + JSON.stringify(input.value);
      case "write_file": case "edit_file": case "delete_file": case "open_file": return s(input.path);
      case "rename_file": return s(input.from) + " → " + s(input.to);
      case "run_command": case "run_in_terminal": return s(input.command);
      case "git": return "git " + (Array.isArray(input.args) ? input.args.join(" ") : "");
      case "app_command": return s(input.id);
      case "open_folder": return s(input.path);
      case "install_extension": case "remove_extension": case "turn_extension": case "add_mcp_server": case "remove_mcp_server": return s(input.name);
      case "install_vsix": return s(input.path);
      case "search_open_vsx": return s(input.query);
      case "use_skill": return s(input.name) + (input.file ? " · " + s(input.file) : "");
      case "install_open_vsx": return s(input.id);
      case "install_addon": case "remove_addon": return s(input.id);
      case "set_ui_style": return s(input.mode || "append");
      case "create_command": return s(input.title || input.id);
      case "delete_command": return s(input.id);
      case "set_shortcut": return s(input.command);
      case "file_symbols": return s(input.path);
      case "read_web_page": return s(input.url);
      case "browser_open": return s(input.url);
      case "browser_click": return "[" + input.ref + "]";
      case "browser_type": return "[" + input.ref + "] " + s(input.text);
      case "browser_press": return s(input.key);
      case "browser_evaluate": return s(input.expression);
      case "run_subagents": return (Array.isArray(input.tasks) ? input.tasks : []).map((x) => s(x?.title || x?.prompt)).join(" · ");
      case "read_pull_request": case "review_pull_request": return "#" + s(input.number);
      case "project_symbols": return s(input.query);
      case "call_hierarchy": return s(input.symbol) + (input.direction === "outgoing" ? " → calls" : " ← callers");
      case "go_to_definition": case "find_references": case "rename_symbol": return s(input.symbol) + (input.new_name ? " → " + s(input.new_name) : "");
      case "set_breakpoint": return s(input.path) + ":" + s(input.line);
      case "debug_watch": return s(input.action) + (input.expression ? " " + s(input.expression) : "");
      case "debug_control": return s(input.action);
      case "run_tests": return s(input.target || "all");
      case "read_notebook": case "run_notebook": return s(input.path);
      case "sync_settings": return s(input.direction);
      case "connect_remote": return s(input.target) + (input.path ? ":" + s(input.path) : "");
      case "edit_notebook": return s(input.path) + " · " + s(input.action) + " " + s(input.index);
      case "debug_evaluate": return s(input.expression);
      case "list_addons": return s(input.filter);
      case "get_problems": return s(input.path);
      case "list_app_commands": return s(input.filter);
      default: {
        if (!String(name).startsWith("mcp__")) return "";
        const args = JSON.stringify(input || {});
        return args === "{}" ? "" : args.length > 120 ? args.slice(0, 120) + "…" : args;
      }
    }
  }

  const LABELS = {
    list_files: "List files", read_file: "Read", search: "Search", find_code: "Find code", read_terminal: "Read terminal", look_at_screen: "Look at the screen", remember: "Remember", forget: "Forget", get_settings: "Settings", set_setting: "Change setting", write_file: "Write", edit_file: "Edit", rename_file: "Rename",
    delete_file: "Delete", run_command: "Run", run_in_terminal: "Terminal", git: "Git", open_file: "Open", get_editor_state: "Look at the editor",
    get_problems: "Problems", list_app_commands: "Cooper commands", app_command: "Cooper command", open_folder: "Open folder", web_search: "Web search",
    extension_guide: "Extension guide", list_extensions: "Extensions", install_extension: "Install extension", install_vsix: "Add VS Code extension", search_open_vsx: "Search Open VSX", use_skill: "Skill", install_open_vsx: "Add from Open VSX", remove_extension: "Remove extension", turn_extension: "Turn extension on/off",
    connect_remote: "Connect", disconnect_remote: "Disconnect", sync_settings: "Sync settings", list_tests: "Tests", run_tests: "Run tests", read_notebook: "Read notebook", edit_notebook: "Edit notebook", run_notebook: "Run notebook",
    describe_ui: "Look at Cooper", set_ui_style: "Change Cooper's look", toolbar: "Toolbar", create_command: "New command", delete_command: "Delete command", set_shortcut: "Shortcut", set_layout: "Layout", list_cooper_changes: "Cooper changes", undo_cooper_changes: "Undo Cooper changes",
    go_to_definition: "Definition", find_references: "References", file_symbols: "Symbols", read_web_page: "Read web page", browser_open: "Open in browser", browser_snapshot: "Read the page", browser_click: "Click", browser_type: "Type", browser_press: "Press key", browser_screenshot: "Browser screenshot", browser_console: "Browser console", browser_evaluate: "Run in page", browser_close: "Close browser", run_subagents: "Helpers", list_pull_requests: "Pull requests", read_pull_request: "Read pull request", review_pull_request: "Review pull request", project_symbols: "Find symbol", call_hierarchy: "Call hierarchy", rename_symbol: "Rename symbol", debug_state: "Debugger", set_breakpoint: "Breakpoint", debug_watch: "Watch", debug_control: "Debugger", debug_evaluate: "Evaluate",
    list_addons: "Add-ons", install_addon: "Install add-on", remove_addon: "Remove add-on", list_mcp_servers: "MCP servers", add_mcp_server: "Add MCP server", remove_mcp_server: "Remove MCP server",
  };

  const ICONS = {
    list_files: "files", read_file: "file", search: "search", find_code: "sparkles", read_terminal: "terminal", look_at_screen: "image", remember: "sparkles", forget: "trash", get_settings: "settings", set_setting: "settings", write_file: "file-plus", edit_file: "rename", rename_file: "rename",
    delete_file: "trash", run_command: "terminal", run_in_terminal: "terminal", git: "git", open_file: "file", get_editor_state: "sidebar",
    get_problems: "warning", list_app_commands: "command", app_command: "command", open_folder: "folder-plus", web_search: "search",
    extension_guide: "file", list_extensions: "files", install_extension: "file-plus", install_vsix: "file-plus", search_open_vsx: "search", use_skill: "sparkles", install_open_vsx: "file-plus", remove_extension: "trash", turn_extension: "settings",
    connect_remote: "terminal", disconnect_remote: "terminal", sync_settings: "git", list_tests: "flask", run_tests: "flask", read_notebook: "file", edit_notebook: "rename", run_notebook: "play",
    describe_ui: "sidebar", set_ui_style: "settings", toolbar: "settings", create_command: "command", delete_command: "trash", set_shortcut: "command", set_layout: "sidebar", list_cooper_changes: "files", undo_cooper_changes: "rename",
    go_to_definition: "search", find_references: "search", file_symbols: "list", read_web_page: "link", browser_open: "link", browser_snapshot: "file", browser_click: "link", browser_type: "rename", browser_press: "command", browser_screenshot: "image", browser_console: "terminal", browser_evaluate: "command", browser_close: "x", run_subagents: "list", list_pull_requests: "github", read_pull_request: "github", review_pull_request: "github", project_symbols: "search", call_hierarchy: "list", rename_symbol: "rename", debug_state: "warning", set_breakpoint: "warning", debug_watch: "search", debug_control: "warning", debug_evaluate: "warning",
    list_addons: "files", install_addon: "file-plus", remove_addon: "trash", list_mcp_servers: "command", add_mcp_server: "command", remove_mcp_server: "trash",
  };

  async function restore(change) {
    if (change.type === "rename") {
      if (!(await kind(change.to))) throw new Error(rel(change.to) + " is gone");
      if (await kind(change.from)) throw new Error(rel(change.from) + " exists again");
      await fsx().rename(change.to, change.from);
      await ex()?.relocate?.(change.to, change.from);
      await refreshAfter([change.from, change.to]);
      return;
    }
    if (change.before === null) {
      if (await kind(change.path)) {
        if (ex()?.openPaths?.().includes(change.path)) await ex().close(change.path, { force: true });
        await invoke("move_to_trash", { paths: [change.path] });
      }
      await refreshAfter([change.path]);
      return;
    }
    if (typeof change.before !== "string") throw new Error(rel(change.path) + " cannot be restored here (look in the trash)");
    await writeText(change.path, change.before, "utf-8");
    await refreshAfter([change.path]);
  }

  async function current(path) {
    try {
      if ((await kind(path)) !== "file") return null;
      return (await readCurrent(path)).text;
    } catch (_) { return null; }
  }

  const mcpLabel = (name) => {
    const m = /^mcp__(.+?)__(.+)$/.exec(name);
    return m ? m[1] + " · " + m[2] : name;
  };

  window.app.aiTools = {
    get TOOLS() { return [...TOOLS, ...(window.app.aiSkills?.tools?.() || []), ...(window.app.mcp?.tools?.() || [])]; },
    restore,
    current,
    DEFAULT_PROTECTED,
    plan,
    needsApproval,
    readOnly: (name) => KIND[name] === "read" || !!window.app.mcp?.readOnly?.(name),
    terminalText: (opts) => terminalReport(opts || {}),
    execute,
    preview,
    label: (name) => LABELS[name] || mcpLabel(name),
    icon: (name) => ICONS[name] || (String(name).startsWith("mcp__") ? "command" : "cog"),
    isProtected,
    resolve,
    rel,
    _after: after,
    _numbered: numbered,
  };
})();
