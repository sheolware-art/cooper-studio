(function () {
  "use strict";

  window.app = window.app || {};

  const PAGE = 30000;
  const DROP = "script, style, noscript, template, svg, canvas, iframe, object, embed, form, button, select, input, textarea, nav, footer, aside, [hidden], [aria-hidden='true'], [role='navigation'], [role='banner'], [role='contentinfo'], .sidebar, .navbar, .nav, .menu, .breadcrumb, .cookie, .advert, .ads, .footer";
  const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "UL", "OL", "DL", "DT", "DD", "TABLE", "TR", "BLOCKQUOTE", "FIGURE", "FIGCAPTION", "DETAILS", "SUMMARY", "HR", "ADDRESS"]);

  function absolute(href, base) {
    try { return new URL(href, base).href; } catch (_) { return ""; }
  }

  function toMarkdown(html, base) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const title = (doc.querySelector("meta[property='og:title']")?.content || doc.title || "").trim();
    const description = (doc.querySelector("meta[name='description']")?.content || "").trim();
    const root = doc.querySelector("main, article, [role='main'], #content, .content, .markdown-body, .documentation") || doc.body;
    if (!root) return { title, text: "" };
    root.querySelectorAll(DROP).forEach((n) => { if (n !== root && !n.closest("pre")) n.remove(); });
    const out = [];
    const push = (s) => out.push(s);
    const walk = (node, ctx) => {
      if (node.nodeType === 3) {
        const t = ctx.pre ? node.nodeValue : node.nodeValue.replace(/\s+/g, " ");
        if (t) push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) {
        const text = node.textContent.replace(/\s+/g, " ").trim();
        if (text) push("\n\n" + "#".repeat(Number(tag[1])) + " " + text + "\n\n");
        return;
      }
      if (tag === "PRE") {
        const lang = (/language-([\w+#-]+)/.exec(node.querySelector("code")?.className || node.className || "") || [])[1] || "";
        push("\n\n```" + lang + "\n" + node.textContent.replace(/\n+$/, "") + "\n```\n\n");
        return;
      }
      if (tag === "CODE" && !ctx.pre) { push("`" + node.textContent + "`"); return; }
      if (tag === "BR") { push("\n"); return; }
      if (tag === "IMG") { const alt = (node.getAttribute("alt") || "").trim(); if (alt) push("[image: " + alt + "]"); return; }
      if (tag === "A") {
        const text = node.textContent.replace(/\s+/g, " ").trim();
        const href = absolute(node.getAttribute("href") || "", base);
        if (text && /^https?:/.test(href) && href !== base) push("[" + text + "](" + href + ")");
        else if (text) push(text);
        return;
      }
      if (tag === "LI") {
        push("\n" + "  ".repeat(ctx.depth) + (ctx.ordered ? (ctx.n = (ctx.n || 0) + 1) + ". " : "- "));
        for (const c of node.childNodes) walk(c, { ...ctx, depth: ctx.depth + 1, ordered: false });
        return;
      }
      if (tag === "TR") {
        const cells = [...node.children].map((c) => c.textContent.replace(/\s+/g, " ").trim());
        push("\n| " + cells.join(" | ") + " |");
        if (node.parentElement?.firstElementChild === node && node.querySelector("th")) push("\n|" + cells.map(() => " --- ").join("|") + "|");
        return;
      }
      if (tag === "STRONG" || tag === "B") { const t = node.textContent.trim(); if (t) push("**" + t + "**"); return; }
      const block = BLOCK.has(tag);
      if (block) push("\n\n");
      const next = tag === "OL" ? { ...ctx, ordered: true, n: 0 } : tag === "UL" ? { ...ctx, ordered: false } : ctx;
      for (const c of node.childNodes) walk(c, next);
      if (block) push("\n\n");
    };
    walk(root, { depth: 0, pre: false });
    const text = out.join("").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+(?=[^\s-])/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return { title, description, text };
  }

  async function read(url, start = 0) {
    const page = await window.__TAURI__.core.invoke("web_read", { url });
    const type = page.content_type.toLowerCase();
    let title = "";
    let text = page.body;
    if (/html|xml/.test(type) || (!type && /^\s*</.test(text))) {
      const md = toMarkdown(page.body, page.url);
      title = md.title;
      text = (md.description && !md.text.includes(md.description) ? md.description + "\n\n" : "") + md.text;
    } else if (/json/.test(type)) {
      try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (_) {}
    } else if (!/^text\//.test(type) && /[\u0000-\u0008]/.test(text.slice(0, 2000))) {
      throw new Error("That address is not a web page or text (" + (type || "unknown type") + ")");
    }
    const from = Math.max(0, Number(start) || 0);
    const part = text.slice(from, from + PAGE);
    const more = from + PAGE < text.length;
    return { status: page.status, url: page.url, title, type, text: part, total: text.length, start: from, next: more ? from + PAGE : null, truncated: page.truncated };
  }

  window.app.aiWeb = { read, toMarkdown, PAGE };
})();
