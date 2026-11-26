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

  function inline(text, base) {
    const saved = [];
    const keep = (html) => { saved.push(html); return "\u0000" + (saved.length - 1) + "\u0000"; };
    let s = String(text);
    s = s.replace(/`([^`\n]+)`/g, (_, c) => keep("<code>" + esc(c) + "</code>"));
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

  function toHtml(source, base) {
    const lines = String(source).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [];
    const flush = () => { if (para.length) { out.push("<p>" + para.map((l) => inline(l, base)).join("<br>") + "</p>"); para = []; } };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(FENCE);
      if (fence) {
        flush();
        const body = [];
        const close = fence[1][0];
        i++;
        while (i < lines.length && !new RegExp("^\\s*\\" + close + "{" + fence[1].length + ",}\\s*$").test(lines[i])) body.push(lines[i++]);
        i++;
        out.push("<pre><code>" + esc(body.join("\n")) + "</code></pre>");
        continue;
      }
      const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (h) { flush(); out.push("<h" + h[1].length + ">" + inline(h[2], base) + "</h" + h[1].length + ">"); i++; continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push("<hr>"); i++; continue; }
      if (i + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        flush();
        const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
        const row = (l, tag) => "<tr>" + cells(l).map((c, k) => "<" + tag + ' style="text-align:' + (align[k] || "left") + '">' + inline(c, base) + "</" + tag + ">").join("") + "</tr>";
        let table = "<table><thead>" + row(line, "th") + "</thead><tbody>";
        i += 2;
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) table += row(lines[i++], "td");
        out.push(table + "</tbody></table>");
        continue;
      }
      if (LIST.test(line)) {
        flush();
        const l = list(lines, i, base);
        out.push(l.html);
        i = l.next;
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        flush();
        const inner = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) inner.push(lines[i++].replace(/^\s*>\s?/, ""));
        out.push("<blockquote>" + toHtml(inner.join("\n"), base) + "</blockquote>");
        continue;
      }
      if (!line.trim()) { flush(); i++; continue; }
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

  window.app.mdPreview = { toHtml, page };
})();
