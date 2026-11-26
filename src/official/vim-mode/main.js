const lib = window.__cooperMonacoVim;
if (!lib?.initVimMode) throw new Error("The Vim engine did not load");
const { initVimMode, VimMode } = lib;
const KEY = "cooper.vim.on";
const ex = () => cooper.app.explorer;

cooper.style(`
.vim-status { display: inline-flex; align-items: center; gap: 8px; font-family: var(--font-mono); font-size: 11px; letter-spacing: 0.03em; }
.vim-status .vim-node[hidden] { display: none; }
.vim-status .vim-node { display: inline-flex; align-items: center; gap: 6px; min-width: 64px; }
.vim-status .vim-node > * + * { margin-left: 10px; }
.vim-status .vim-node > :first-child { color: var(--accent); font-weight: 600; }
.vim-status input { width: 240px; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; }
`);

const status = cooper.statusItem({ text: "", tooltip: "Vim mode · run Vim: Turn off in the command palette to use normal keys" });
status.classList.add("vim-status");
status.textContent = "";

const adapters = new Map();
const isOn = () => { try { return localStorage.getItem(KEY) !== "0"; } catch (_) { return true; } };
const editors = () => (cooper.app.editors?.() || [cooper.editor()]).filter((e) => e && e.getDomNode?.());

function attach(ed) {
  if (adapters.has(ed)) return;
  const node = document.createElement("span");
  node.className = "vim-node";
  status.append(node);
  const vim = initVimMode(ed, node);
  adapters.set(ed, { vim, node });
}

function detach(ed) {
  const a = adapters.get(ed);
  if (!a) return;
  try { a.vim.dispose(); } catch (_) {}
  a.node.remove();
  adapters.delete(ed);
}

function paint() {
  const active = document.activeElement?.closest?.(".monaco-editor");
  let shown = false;
  for (const [ed, a] of adapters) {
    const mine = active ? ed.getDomNode() === active : ed === cooper.editor();
    a.node.hidden = !mine || shown;
    if (mine && !shown) shown = true;
  }
  if (!shown) { const first = adapters.get(cooper.editor()) || [...adapters.values()][0]; if (first) first.node.hidden = false; }
}

function sync() {
  if (!isOn()) {
    for (const ed of [...adapters.keys()]) detach(ed);
    status.style.display = "none";
    return;
  }
  status.style.display = "";
  const now = editors();
  for (const ed of now) attach(ed);
  for (const ed of [...adapters.keys()]) if (!now.includes(ed)) detach(ed);
  paint();
}

function setOn(on) {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (_) {}
  sync();
  cooper.toast(on ? "Vim mode is on" : "Vim mode is off · normal keys are back", "info", 2500);
}

async function closeActive() {
  const path = ex()?.active?.();
  if (path) await ex().closeTab?.(path);
}

VimMode.Vim.defineEx("write", "w", () => cooper.app.saveFile());
VimMode.Vim.defineEx("quit", "q", () => closeActive());
VimMode.Vim.defineEx("wq", "wq", async () => { await cooper.app.saveFile(); await closeActive(); });
VimMode.Vim.defineEx("xit", "x", async () => { await cooper.app.saveFile(); await closeActive(); });
VimMode.Vim.defineEx("wall", "wa", async () => { for (const p of ex()?.openPaths?.() || []) if (ex().isDirty(p)) { ex().activate(p); await cooper.app.saveFile(); } });

cooper.command({ id: "off", title: "Vim: Turn off", run: () => setOn(false) });
cooper.command({ id: "on", title: "Vim: Turn on", run: () => setOn(true) });

const created = cooper.monaco.editor.onDidCreateEditor(() => setTimeout(sync, 0));
cooper.on("focusin", paint);
cooper.on("cooper:folder-changed", () => setTimeout(sync, 300));
sync();

cooper.app.vimMode = { isOn, setOn, attached: () => adapters.size, mode: () => status.textContent.trim() };

return () => {
  created.dispose();
  for (const ed of [...adapters.keys()]) detach(ed);
  delete cooper.app.vimMode;
};
