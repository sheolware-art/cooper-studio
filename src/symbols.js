(function () {
  "use strict";

  window.app = window.app || {};

  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const lsp = () => window.app.lsp;
  const errText = (e) => String(e?.message || e || "Something went wrong");
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const KINDS = ["", "file", "module", "namespace", "package", "class", "method", "property", "field", "constructor", "enum", "interface", "function", "variable", "constant", "string", "number", "boolean", "array", "object", "key", "null", "enum member", "struct", "event", "operator", "type parameter"];
  const BADGE = { 5: "C", 6: "m", 7: "p", 8: "f", 9: "c", 10: "E", 11: "I", 12: "ƒ", 13: "v", 14: "K", 22: "e", 23: "S", 26: "T", 2: "M", 3: "N", 4: "P" };
  const kindName = (k) => KINDS[k] || "symbol";

  const fileModel = (ed) => {
    const m = ed?.getModel?.();
    return m && m.uri.scheme === "file" ? m : null;
  };

  function badge(kind) {
    const b = el("span", "crumb-kind k" + (kind || 0), BADGE[kind] || "•");
    b.title = kindName(kind);
    return b;
  }

  function chainAt(tree, pos) {
    const out = [];
    let level = tree || [];
    const inside = (r) => {
      const s = r.start, e = r.end, l = pos.lineNumber - 1, c = pos.column - 1;
      return (l > s.line || (l === s.line && c >= s.character)) && (l < e.line || (l === e.line && c <= e.character));
    };
    for (;;) {
      const hit = level.find((n) => inside(n.range));
      if (!hit) break;
      out.push({ node: hit, siblings: level });
      level = hit.children || [];
    }
    return out;
  }

  function flatten(tree, depth = 0, out = []) {
    for (const n of tree || []) {
      out.push({ n, depth });
      flatten(n.children, depth + 1, out);
    }
    return out;
  }

  function jump(ed, n) {
    const r = n.selectionRange || n.range;
    const range = new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
    ed.setSelection(new monaco.Selection(range.startLineNumber, range.startColumn, range.startLineNumber, range.startColumn));
    ed.revealRangeInCenterIfOutsideViewport(range);
    ed.focus();
  }

  async function pickSymbol(ed, list, title) {
    const items = list.map(({ n, depth }) => ({ label: " ".repeat(depth) + n.name, detail: kindName(n.kind) + (n.detail ? " · " + n.detail : "") + " · line " + ((n.selectionRange || n.range).start.line + 1), node: n }));
    if (!items.length) { toast("No symbols found in this file", "info", 3000); return; }
    const hit = await window.ui.pick(title, items);
    if (hit?.node) jump(ed, hit.node);
  }

  async function treeOf(ed, asked) {
    const model = fileModel(ed);
    if (!model) return null;
    try { return await lsp()?.symbols?.(model, asked); } catch (_) { return null; }
  }

  async function symbolsInFile() {
    const ed = window.editor;
    const model = fileModel(ed);
    if (!model) { toast("Open a code file first", "info", 3000); return; }
    const tree = await treeOf(ed, true);
    if (!tree) { toast("No language server gives symbols for " + model.getLanguageId() + " files", "info", 5000); return; }
    await pickSymbol(ed, flatten(tree), "Go to a symbol in " + model.uri.path.split("/").pop());
  }

  async function symbolsInProject() {
    const root = ex()?.root?.();
    const hit = await window.ui.pickLive("Type a function, class or type name in the project", async (q) => {
      if (!q) return [];
      const list = await lsp().workspaceSymbols(q);
      if (!list.length && !lsp().clients().some((c) => c.state === "ready")) throw new Error("No language server is running · open a code file first");
      return list.map((s) => ({ label: s.name, detail: kindName(s.kind) + (s.container ? " · " + s.container : "") + " · " + (root && s.path.startsWith(root) ? s.path.slice(root.length + 1) : s.path) + ":" + s.line, sym: s }));
    }, "No symbol matches");
    if (!hit?.sym) return;
    await window.app.openFile(hit.sym.path);
    const ed = window.editor;
    ed?.setPosition({ lineNumber: hit.sym.line, column: hit.sym.column });
    ed?.revealLineInCenterIfOutsideViewport(hit.sym.line);
    ed?.focus();
  }

  async function calls(direction) {
    const ed = window.editor;
    const model = fileModel(ed);
    if (!model) { toast("Put the cursor on a function first", "info", 3000); return null; }
    const pos = ed.getPosition();
    let r;
    try { r = await lsp().callHierarchy(model, pos, direction); } catch (e) { toast(errText(e), "info", 5000); return null; }
    if (!r.item) { toast("Put the cursor on a function or method name", "info", 4000); return null; }
    const incoming = direction !== "outgoing";
    if (!r.calls.length) { toast(incoming ? "Nothing calls " + r.item.name : r.item.name + " calls no other function", "info", 4000); return r; }
    const raw = incoming
      ? r.calls.flatMap((c) => c.sites.map((s) => ({ uri: monaco.Uri.file(s.path).toString(), range: s.range })))
      : r.calls.map((c) => ({ uri: monaco.Uri.file(c.path).toString(), range: { start: { line: c.line - 1, character: c.column - 1 }, end: { line: c.line - 1, character: c.column - 1 + c.name.length } } }));
    const locs = await lsp().toLocations(raw);
    const svc = ed._commandService;
    if (svc && locs.length) {
      try {
        await svc.executeCommand("editor.action.goToLocations", model.uri, pos, locs, "peek", "", true);
        return r;
      } catch (_) {}
    }
    const hit = await window.ui.pick((incoming ? "Calls to " : "Calls made by ") + r.item.name, r.calls.map((c) => ({ label: c.name, detail: kindName(c.kind) + " · " + c.path.split(/[\\/]/).pop() + ":" + (incoming ? c.sites[0].line : c.line), c })));
    if (hit?.c) {
      const at = incoming ? hit.c.sites[0] : hit.c;
      await window.app.openFile(at.path);
      window.editor?.setPosition({ lineNumber: at.line, column: at.column });
      window.editor?.revealLineInCenterIfOutsideViewport(at.line);
    }
    return r;
  }

  const bars = new Map();

  function barOf(ed) {
    let b = bars.get(ed);
    if (b?.el.isConnected) return b;
    const pane = ed.getContainerDomNode?.()?.closest?.(".editor-group");
    if (!pane) return null;
    const node = el("div", "crumbs");
    const tabs = pane.querySelector(":scope > .group-tabs");
    if (tabs) tabs.after(node);
    else pane.prepend(node);
    b = { el: node, tree: null, version: -1, path: "", timer: null, key: "" };
    bars.set(ed, b);
    return b;
  }

  async function pickInFolder(dir, label) {
    let list;
    try { list = await fsx().readDir(dir); } catch (_) { toast("Could not read " + label, "warn", 3000); return; }
    const hidden = !!(window.app.config || {}).showHiddenFiles;
    const items = list
      .filter((e) => e.name && (hidden || !e.name.startsWith(".")))
      .sort((a, b) => (!!b.isDirectory - !!a.isDirectory) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }))
      .map((e) => ({ label: e.isDirectory ? e.name + "/" : e.name, detail: e.isDirectory ? "folder" : "", e }));
    const hit = await window.ui.pick("In " + label, items);
    if (!hit?.e) return;
    const path = fsx().joinPath(dir, hit.e.name);
    if (hit.e.isDirectory) await pickInFolder(path, label + "/" + hit.e.name);
    else await window.app.openFile(path);
  }

  function relParts(path) {
    const root = ex()?.root?.();
    const rel = root && path.startsWith(root + "/") || (root && path.startsWith(root + "\\")) ? path.slice(root.length + 1) : path.split(/[\\/]/).pop();
    return rel.split(/[\\/]/).filter(Boolean);
  }

  function paint(ed) {
    const b = barOf(ed);
    if (!b) return;
    const model = fileModel(ed);
    const on = (window.app.config || {}).breadcrumbs !== false;
    b.el.hidden = !on || !model;
    b.el.closest(".editor-group")?.classList.toggle("has-crumbs", !b.el.hidden);
    if (b.el.hidden) return;
    const pos = ed.getPosition() || { lineNumber: 1, column: 1 };
    const chain = chainAt(b.path === model.uri.fsPath ? b.tree : null, pos);
    const key = model.uri.fsPath + "|" + chain.map((c) => c.node.name + c.node.range.start.line).join("/");
    if (key === b.key) return;
    b.key = key;
    b.el.replaceChildren();
    const parts = relParts(model.uri.fsPath);
    parts.forEach((p, i) => {
      if (i) b.el.append(el("span", "crumb-sep", "›"));
      const last = i === parts.length - 1;
      const seg = el("button", "crumb" + (last ? " is-file" : ""), p);
      seg.type = "button";
      seg.title = last ? "Symbols in this file" : p;
      if (last) seg.addEventListener("click", () => { ed.focus(); b.tree ? pickSymbol(ed, flatten(b.tree), "Go to a symbol in " + p) : symbolsInFile(); });
      else {
        const root = ex()?.root?.();
        if (root && parts.length > 1) {
          seg.classList.add("is-folder");
          seg.title = "Files in " + p;
          seg.addEventListener("click", () => pickInFolder(fsx().joinPath(root, parts.slice(0, i + 1).join("/")), parts.slice(0, i + 1).join("/")));
        } else seg.tabIndex = -1;
      }
      b.el.append(seg);
    });
    for (const { node, siblings } of chain) {
      b.el.append(el("span", "crumb-sep", "›"));
      const seg = el("button", "crumb is-symbol");
      seg.type = "button";
      seg.title = kindName(node.kind) + " " + node.name;
      seg.append(badge(node.kind), document.createTextNode(node.name));
      seg.addEventListener("click", () => pickSymbol(ed, siblings.map((n) => ({ n, depth: 0 })), "Go to a symbol next to " + node.name));
      b.el.append(seg);
    }
  }

  function refresh(ed, now) {
    const b = barOf(ed);
    if (!b) return;
    clearTimeout(b.timer);
    b.timer = setTimeout(async () => {
      const model = fileModel(ed);
      if (!model || (window.app.config || {}).breadcrumbs === false) { b.key = ""; paint(ed); return; }
      if (b.path !== model.uri.fsPath || b.version !== model.getVersionId()) {
        const path = model.uri.fsPath;
        const version = model.getVersionId();
        const tree = await treeOf(ed);
        if (fileModel(ed) !== model) return;
        b.tree = tree;
        b.path = path;
        b.version = version;
        b.key = "";
      }
      paint(ed);
    }, now ? 0 : 400);
  }

  function hook(ed) {
    barOf(ed);
    ed.onDidChangeModel(() => { const b = barOf(ed); if (b) { b.tree = null; b.path = ""; b.key = ""; } paint(ed); refresh(ed, true); });
    ed.onDidChangeModelContent(() => refresh(ed));
    ed.onDidChangeCursorPosition(() => paint(ed));
    refresh(ed, true);
  }

  function wire() {
    window.app.onEditor?.(hook);
    document.addEventListener("cooper:setting", (e) => { if (e.detail?.key === "breadcrumbs") for (const ed of window.app.editors()) { const b = barOf(ed); if (b) b.key = ""; paint(ed); refresh(ed, true); } });
    document.addEventListener("cooper:diagnostics", () => { for (const ed of window.app.editors()) { const b = bars.get(ed); if (b && !b.tree) refresh(ed); } });
    document.addEventListener("cooper:folder-changed", () => { for (const ed of window.app.editors()) { const b = bars.get(ed); if (b) b.key = ""; paint(ed); } });
    const C = window.app.commands;
    const hasModel = () => !!fileModel(window.editor);
    C?.register?.({ id: "editor.symbolsInFile", cat: "Go", title: "Go to a symbol in this file…", when: hasModel, run: symbolsInFile });
    C?.register?.({ id: "editor.symbolsInProject", cat: "Go", title: "Go to a symbol in the project…", run: symbolsInProject });
    C?.register?.({ id: "editor.incomingCalls", cat: "Go", title: "Show calls to this function", when: hasModel, run: () => calls("incoming") });
    C?.register?.({ id: "editor.outgoingCalls", cat: "Go", title: "Show calls made by this function", when: hasModel, run: () => calls("outgoing") });
    C?.register?.({ id: "view.breadcrumbs", cat: "View", title: "Toggle breadcrumbs", run: () => window.app.updateConfig("breadcrumbs", (window.app.config || {}).breadcrumbs === false) });
  }

  window.app.symbols = { inFile: symbolsInFile, inProject: symbolsInProject, calls, chainAt, flatten, kindName, crumbs: (ed) => [...(barOf(ed || window.editor)?.el.querySelectorAll(".crumb") || [])].map((n) => n.textContent) };

  if (window.editor && window.monaco) wire();
  else document.addEventListener("cooper:editor-ready", wire, { once: true });
})();
