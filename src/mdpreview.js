(function () {
  "use strict";

  window.app = window.app || {};

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function imageUrl(src, base) {
    if (/^https?:\/\//i.test(src)) return src;
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return "";
    const clean = src.split(/[?#]/)[0];
    const parts = (clean.startsWith("/") ? clean : (base || "") + "/" + clean).split("/");
    const out = [];
    for (const p of parts) {
      if (p === "..") out.pop();
      else if (p !== ".") out.push(p);
    }
    const full = out.join("/");
    const convert = window.__TAURI__?.core?.convertFileSrc;
    return convert ? convert(full, "cooperfile") : "";
  }

  const TAGS = new Set(["p", "div", "center", "span", "h1", "h2", "h3", "h4", "h5", "h6", "img", "br", "hr", "a", "picture", "source", "details", "summary", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "ul", "ol", "li", "blockquote", "pre", "code", "kbd", "sub", "sup", "b", "i", "strong", "em", "u", "s", "del", "ins", "small", "mark", "dl", "dt", "dd", "figure", "figcaption"]);
  const DROP = /^(script|style|iframe|frame|frameset|object|embed|template|noscript|link|meta|base|form|input|button|textarea|select|svg|math)$/;
  const ATTRS = new Set(["align", "width", "height", "alt", "title", "colspan", "rowspan", "open", "start", "media"]);
  const BLOCK = /^\s{0,3}<\/?(p|div|center|h[1-6]|picture|details|summary|table|thead|tbody|tr|th|td|ul|ol|li|blockquote|pre|dl|dt|dd|figure|figcaption|hr|source)(\s|\/?>|$)/i;
  const LONE = /^\s{0,3}<\/?(a|img|br|kbd|sub|sup|b|i|strong|em|span|small)(\s[^>]*)?\/?>.*>\s*$|^\s{0,3}<(img|br)(\s[^>]*)?\/?>\s*$/i;

  function cleanHtml(html, base) {
    const doc = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
    const walk = (node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === 8) { child.remove(); continue; }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName.toLowerCase();
        if (DROP.test(tag)) { child.remove(); continue; }
        walk(child);
        if (!TAGS.has(tag)) { child.replaceWith(...child.childNodes); continue; }
        for (const a of [...child.attributes]) {
          const name = a.name.toLowerCase();
          if (name === "src" && (tag === "img" || tag === "source")) {
            const url = imageUrl(a.value.trim(), base);
            if (url) child.setAttribute("src", url);
            else child.removeAttribute(a.name);
          } else if (name === "srcset" && tag === "source") {
            const url = imageUrl(a.value.trim().split(/\s+/)[0] || "", base);
            if (url) child.setAttribute("srcset", url);
            else child.removeAttribute(a.name);
          } else if (name === "href" && tag === "a") {
            child.removeAttribute(a.name);
            if (!child.hasAttribute("title")) child.setAttribute("title", a.value);
          } else if (!ATTRS.has(name)) {
            child.removeAttribute(a.name);
          }
        }
      }
    };
    walk(doc.body);
    return doc.body.innerHTML;
  }

  function inline(text, base) {
    const saved = [];
    const keep = (html) => { saved.push(html); return "\u0000" + (saved.length - 1) + "\u0000"; };
    let s = String(text);
    s = s.replace(/`([^`\n]+)`/g, (_, c) => keep("<code>" + esc(c) + "</code>"));
    s = s.replace(/<img\b[^>]*>/gi, (m) => keep(cleanHtml(m, base)));
    s = s.replace(/<br\s*\/?>/gi, () => keep("<br>"));
    s = s.replace(/<\/?(kbd|sub|sup|b|i|u|s|small|mark|strong|em|del|ins)>/gi, (m) => keep(m.toLowerCase()));
    s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, src) => {
      const url = imageUrl(src, base);
      return url ? keep('<img src="' + esc(url) + '" alt="' + esc(alt) + '">') : keep(esc(alt));
    });
    s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, url) => keep('<a title="' + esc(url) + '">') + label + keep("</a>"));
    s = esc(s);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => saved[Number(i)]);
  }

  const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const FENCE = /^\s*(```+|~~~+)\s*([\w+#.-]*)/;

  function list(lines, at, base) {
    const first = lines[at].match(LIST);
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    let html = ordered ? "<ol>" : "<ul>";
    let i = at;
    while (i < lines.length) {
      const m = lines[i].match(LIST);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent) {
        const sub = list(lines, i, base);
        html = html.replace(/<\/li>$/, "") + sub.html + "</li>";
        i = sub.next;
        continue;
      }
      const task = m[3].match(/^\[( |x|X)\]\s+(.*)$/);
      html += task
        ? '<li class="task"><input type="checkbox" disabled' + (task[1] === " " ? "" : " checked") + "> " + inline(task[2], base) + "</li>"
        : "<li>" + inline(m[3], base) + "</li>";
      i++;
    }
    return { html: html + (ordered ? "</ol>" : "</ul>"), next: i };
  }

  function cells(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  }

  function toHtml(source, base, off = 0) {
    const lines = String(source).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [];
    let paraAt = 0;
    const ln = (k) => ' data-line="' + (k + 1 + off) + '"';
    const flush = () => {
      if (!para.length) return;
      const body = para.map((l, k) => {
        if (k === para.length - 1) return inline(l, base);
        const hard = /( {2,}|\\)$/.test(l);
        const text = hard && l.endsWith("\\") ? l.slice(0, -1) : l.replace(/\s+$/, "");
        return inline(text, base) + (hard ? "<br>" : "\n");
      }).join("");
      out.push("<p" + ln(paraAt) + ">" + body + "</p>");
      para = [];
    };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(FENCE);
      if (fence) {
        flush();
        const body = [];
        const close = fence[1][0];
        const at = i;
        i++;
        while (i < lines.length && !new RegExp("^\\s*\\" + close + "{" + fence[1].length + ",}\\s*$").test(lines[i])) body.push(lines[i++]);
        i++;
        out.push("<pre" + ln(at) + "><code>" + esc(body.join("\n")) + "</code></pre>");
        continue;
      }
      const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (h) { flush(); out.push("<h" + h[1].length + ln(i) + ">" + inline(h[2], base) + "</h" + h[1].length + ">"); i++; continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push("<hr" + ln(i) + ">"); i++; continue; }
      if (i + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        flush();
        const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
        const row = (l, tag) => "<tr>" + cells(l).map((c, k) => "<" + tag + ' style="text-align:' + (align[k] || "left") + '">' + inline(c, base) + "</" + tag + ">").join("") + "</tr>";
        let table = "<table" + ln(i) + "><thead>" + row(line, "th") + "</thead><tbody>";
        i += 2;
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) table += row(lines[i++], "td");
        out.push(table + "</tbody></table>");
        continue;
      }
      if (LIST.test(line)) {
        flush();
        const l = list(lines, i, base);
        out.push(l.html.replace(/^<(ul|ol)>/, "<$1" + ln(i) + ">"));
        i = l.next;
        continue;
      }
      if (BLOCK.test(line) || LONE.test(line)) {
        flush();
        const at = i;
        const body = [];
        while (i < lines.length && lines[i].trim()) body.push(lines[i++]);
        out.push("<div" + ln(at) + ">" + cleanHtml(body.join("\n"), base) + "</div>");
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        flush();
        const inner = [];
        const at = i;
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) inner.push(lines[i++].replace(/^\s*>\s?/, ""));
        out.push("<blockquote" + ln(at) + ">" + toHtml(inner.join("\n"), base, off + at) + "</blockquote>");
        continue;
      }
      if (!line.trim()) { flush(); i++; continue; }
      if (!para.length) paraAt = i;
      para.push(line);
      i++;
    }
    flush();
    return out.join("\n");
  }

  function colors() {
    const box = document.querySelector(".monaco-editor") || document.body;
    const st = getComputedStyle(box);
    const bg = st.backgroundColor && st.backgroundColor !== "rgba(0, 0, 0, 0)" ? st.backgroundColor : getComputedStyle(document.body).backgroundColor;
    const fg = st.color || "#ddd";
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#6cc";
    return { bg, fg, accent };
  }

  function page(source, base) {
    const c = colors();
    return "<!doctype html><html><head><meta charset=\"utf-8\"><style>" +
      "body{margin:0 auto;max-width:860px;padding:24px 32px;background:" + c.bg + ";color:" + c.fg + ";font:14px/1.6 system-ui,sans-serif;overflow-wrap:break-word}" +
      "h1,h2{border-bottom:1px solid color-mix(in srgb," + c.fg + " 20%,transparent);padding-bottom:.25em}" +
      "h1,h2,h3,h4,h5,h6{margin:1.2em 0 .5em;line-height:1.25}a{color:" + c.accent + "}" +
      "code{font-family:ui-monospace,monospace;font-size:.92em;background:color-mix(in srgb," + c.fg + " 12%,transparent);padding:.1em .35em;border-radius:4px}" +
      "pre{background:color-mix(in srgb," + c.fg + " 8%,transparent);padding:12px;border-radius:6px;overflow:auto}pre code{background:none;padding:0}" +
      "blockquote{margin:0;padding:0 1em;border-left:3px solid " + c.accent + ";opacity:.85}" +
      "table{border-collapse:collapse;display:block;overflow:auto}th,td{border:1px solid color-mix(in srgb," + c.fg + " 25%,transparent);padding:5px 12px}" +
      "img{max-width:100%}hr{border:0;border-top:1px solid color-mix(in srgb," + c.fg + " 25%,transparent);margin:1.5em 0}li.task{list-style:none;margin-left:-1.3em}" +
      "</style></head><body>" + toHtml(source, base) + "</body></html>";
  }

  const IMAGE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp" };
  const isMarkdown = (ed) => ["markdown", "mdx"].includes(ed?.getModel?.()?.getLanguageId?.());

  function frame() {
    const f = document.getElementById("live-preview-frame");
    return f && f.style.display !== "none" && f.getAttribute("sandbox") === "allow-same-origin" && f.hasAttribute("srcdoc") ? f : null;
  }

  function follow() {
    const ed = window.editor;
    const f = frame();
    if (!f || !isMarkdown(ed)) return;
    const range = ed.getVisibleRanges?.()[0];
    const doc = f.contentDocument;
    const win = f.contentWindow;
    if (!range || !doc?.body || !win) return;
    const line = range.startLineNumber;
    const marks = [...doc.querySelectorAll("body > [data-line]")].map((n) => ({ n, l: Number(n.getAttribute("data-line")) || 0 }));
    let a = null;
    let b = null;
    for (const m of marks) { if (m.l <= line) a = m; else { b = m; break; } }
    let y = 0;
    if (a) {
      const top = a.n.getBoundingClientRect().top + win.scrollY;
      y = top;
      if (b) y += (b.n.getBoundingClientRect().top + win.scrollY - top) * ((line - a.l) / Math.max(1, b.l - a.l));
      y = Math.max(0, y - 12);
    }
    win.scrollTo(0, y);
    window.app.mdPreview.scrolled = { line, y: Math.round(win.scrollY) };
  }

  async function pasteImage(ed, file) {
    const fsx = window.app.fsx;
    const path = ed.getModel()?.uri?.fsPath;
    if (!fsx || !path || !window.__TAURI__?.fs?.writeFile) return;
    const dir = fsx.dirName(path);
    const ext = IMAGE_TYPES[file.type] || "png";
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    let name = "image-" + stamp + "." + ext;
    for (let n = 1; await fsx.exists(fsx.joinPath(dir, name)); n++) name = "image-" + stamp + "-" + n + "." + ext;
    try {
      await window.__TAURI__.fs.writeFile(fsx.joinPath(dir, name), new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      window.ui?.toast?.("Could not save the image: " + (e?.message || e), "err", 5000);
      return;
    }
    const sel = ed.getSelection();
    const alt = sel && !sel.isEmpty() ? ed.getModel().getValueInRange(sel).replace(/[\[\]\n]/g, " ") : "image";
    ed.executeEdits("cooper-paste-image", [{ range: sel, text: "![" + alt + "](" + name.replace(/ /g, "%20") + ")", forceMoveMarkers: true }]);
    ed.focus();
    window.app.refreshExplorer?.();
    window.ui?.toast?.("Image saved next to the file as " + name, "ok", 3000);
  }

  function hook(ed) {
    if (!ed || ed.__cooperMd) return;
    ed.__cooperMd = true;
    ed.onDidScrollChange?.(() => { if (ed === window.editor) follow(); });
    const node = ed.getContainerDomNode?.() || ed.getDomNode?.();
    node?.addEventListener("paste", (e) => {
      if (!isMarkdown(ed) || ed.getOption?.(monaco.editor.EditorOption.readOnly)) return;
      const data = e.clipboardData;
      if (!data || (data.getData("text/plain") || "").trim()) return;
      const file = [...(data.items || [])].find((it) => it.kind === "file" && IMAGE_TYPES[it.type])?.getAsFile();
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      pasteImage(ed, file);
    }, true);
  }

  document.addEventListener("cooper:editor-ready", () => {
    document.getElementById("live-preview-frame")?.addEventListener("load", () => follow());
    if (!window.monaco?.editor) return;
    for (const ed of monaco.editor.getEditors?.() || []) hook(ed);
    monaco.editor.onDidCreateEditor?.(hook);
  }, { once: true });

  window.app.mdPreview = { toHtml, page, follow, pasteImage, cleanHtml };
})();
