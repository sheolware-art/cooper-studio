(function () {
  "use strict";

  window.app = window.app || {};

  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const SECTIONS = [
    {
      id: "claude-key",
      title: "Claude with an API key",
      tag: "Recommended",
      intro: "Best results for coding. You pay per use from Anthropic credit; this is separate from a Claude Pro or Max plan.",
      steps: [
        { text: "Open the Claude Console and sign in (or create an account).", page: "claude", label: "Open the Claude Console" },
        { text: "Under Billing, add a little credit. Requests fail while the balance is empty." },
        { text: "Under API keys, create a key and copy it. It starts with sk-ant-." },
        { text: "In Cooper: AI panel → Models → Claude → Connect…, paste the key and press Connect.", action: "claude", label: "Connect Claude now" },
        { text: "Done. Pick the model (Opus 5.5 is the default, Sonnet 5.5 is cheaper) from the model button at the top of the AI panel." },
      ],
    },
    {
      id: "claude-plan",
      title: "Claude with a Pro or Max plan",
      tag: "No API key",
      intro: "Cooper's AI panel works with API keys only. With a Claude plan, use Anthropic's own Claude Code: it runs in Cooper's terminal and uses your plan.",
      steps: [
        { text: "Install Claude Code once (it needs Node.js):", code: "npm install -g @anthropic-ai/claude-code" },
        { text: "Right-click in the terminal → Claude Code (your Claude plan), or the command palette (Ctrl+Shift+P) → Start Claude Code. It starts in the terminal at the bottom and knows it runs inside Cooper.", action: "claude-code", label: "Open Claude Code now" },
        { text: "The first start asks a few questions (colour theme, whether you trust this folder). These screens use the arrow keys and Enter; typing letters does nothing there." },
        { text: "If the top line says “API Usage Billing”, Claude Code is using API credit. Type /login and choose “Claude account with subscription”.", code: "/login" },
        { text: "A browser page opens. Sign in with your Claude account (Google works) and approve. If no browser opens, open the link shown in the terminal and paste the code back." },
        { text: "Now type your request and press Enter. A warning about “remote managed settings (403)” is harmless and can be ignored." },
      ],
    },
    {
      id: "gemini",
      title: "Gemini (free to start)",
      tag: "Free tier",
      intro: "Google's models. A free daily quota is included and no card is needed.",
      steps: [
        { text: "Open Google AI Studio and sign in with your Google account.", page: "gemini", label: "Open AI Studio" },
        { text: "Click “Create API key” and copy the key (it starts with AIza)." },
        { text: "In Cooper: AI panel → Models → Gemini → Connect…, paste the key, then pick a model from the list.", action: "gemini", label: "Connect Gemini now" },
        { text: "If you see “rate limit or free quota reached”, wait a little or pick a lighter model." },
      ],
    },
    {
      id: "openrouter",
      title: "OpenRouter, Groq, OpenAI, DeepSeek, Mistral, xAI",
      intro: "Each works the same way: create a key in that provider's console and paste it into its card. OpenRouter gives one key for many companies' models; models ending in “:free” cost nothing.",
      steps: [
        { text: "AI panel → Models → pick the provider → Connect… The dialog has a link to the right page.", action: "connections", label: "Open Models" },
        { text: "After connecting, choose a model. Models marked “no tools” can chat but cannot change files or run commands." },
      ],
    },
    {
      id: "ollama",
      title: "Ollama (on this computer, free)",
      tag: "Local",
      intro: "Runs models on your own machine, so nothing leaves it. Ollama is a separate program; Cooper can install it for you.",
      steps: [
        { text: "AI panel → Models → Ollama → Install. Cooper downloads Ollama (about 1.5 GB) into its own folder; no password is needed.", action: "connections", label: "Open Models" },
        { text: "Prefer a system-wide install? Press “Install with the system…” instead; it opens the terminal. On Arch or CachyOS that is:", code: "sudo pacman -S ollama && sudo systemctl enable --now ollama" },
        { text: "On Windows the system-wide install uses winget:", code: "winget install --id Ollama.Ollama -e" },
        { text: "Download a model on the same card: pick a suggestion or type a name and press Download. qwen3:8b (5 GB) is a good start with 16 GB of memory; qwen3:4b (2.5 GB) fits 8 GB.", page: "ollama-library", label: "All models" },
        { text: "Press Use. Cooper starts Ollama by itself when you chat and stops the one it installed when Cooper closes." },
        { text: "Have a .gguf model file, for example from Hugging Face? Press “Import a .gguf file…” on the Ollama card and pick it. Ollama keeps its own copy, so the disk needs that much free space again; the original file can be deleted afterwards. Model names may use small letters, digits, dots and dashes. Ollama reads the chat format from the file, which works for common models such as Qwen, Llama and Gemma." },
        { text: "Local models are slower and less capable than Claude; a graphics card helps a lot. Remove on the card takes Cooper's Ollama away again; the trash button deletes a model." },
      ],
    },
    {
      id: "use",
      title: "Using the assistant",
      intro: "Open the AI panel with Ctrl+J or the Work with AI button (the Cooper hen) at the left of the toolbar.",
      steps: [
        { text: "Write in the box and press Enter (or the Send button). Shift+Enter adds a new line." },
        { text: "Ctrl+Enter runs the request as a background task instead, so you can keep chatting. Tasks at the top of the panel shows them, asks for approvals and opens each one as a chat when it ends." },
        { text: "In a large project, press “Scan this project once” (or History → Memory → Scan project): the assistant reads the project in the background and keeps an overview, so later chats find their way faster." },
        { text: "Attach files with the {paperclip} button, by dropping them on the AI panel or by typing @ and a file name. Images can also be pasted. Attached files only go to the chat; nothing is copied into the project." },
        { text: "Type @terminal, @git or @problems to send the latest terminal output, your uncommitted changes or the error list along with the message." },
        { text: "Type / for quick commands such as /explain, /fix, /tests or /review; “+ New command…” adds your own." },
        { text: "Press the {mic} button (or Ctrl+M) and speak; press it again to stop. Your words appear in the box. Esc cancels a recording." },
        { text: "The {headphones} button starts a hands-free conversation: it listens, sends when you pause, reads the answer aloud and listens again. Say “stop listening” or press Esc to end it." },
        { text: "Press {speaker} under an answer to hear it. Piper (AI → Models) reads offline; otherwise Gemini or the system voice is used." },
        { text: "Speech becomes text with Gemini (connect it once), or offline with Whisper: AI panel → Models → Whisper → Install downloads it with a speech model, and nothing you say leaves the computer.", action: "connections", label: "Open Models" },
        { text: "The open file and selected lines are sent along; click their labels under the box to leave them out." },
        { text: "Permissions: Chat only, Plan first (it writes a plan and waits for Approve plan), Ask first (you approve every change and command), Auto-edit (file changes go ahead, commands ask) or Full control. When an approval waits, press the {mic} button and say “yes” or “no” (or “always allow”). Yes to all approves the rest of that answer at once; risky steps and files outside the project still ask." },
        { text: "Say “remember that …” and the assistant keeps it for later chats. History → Memory shows and edits what it remembers." },
        { text: "The assistant can read the terminal (for example what a server printed), take a screenshot of Cooper to see how something looks, change Cooper's settings when you ask, and even edit Cooper's own code when you open its folder as the project." },
        { text: "When an answer changed files, a summary appears with Review and Revert. Revert puts every file back. {history} under an answer rewinds all files to before that answer, undoing every later change too." },
        { text: "{opinion} under an answer asks another connected model for a second opinion." },
        { text: "History lists earlier chats of this project. New chat starts over." },
        { text: "Select code and press Ctrl+I to change it in place; Accept or Reject the result." },
        { text: "Right-click in the editor for Explain or Fix with AI, use {sparkles} on a problem or a failed terminal command, {sparkles} in the git panel writes the commit message and {search} there reviews your changes before you commit." },
        { text: "Put project rules (code style, how to run the tests) in AGENTS.md at the project root; the assistant follows them." },
        { text: "Claude answers show an approximate cost; the Claude Console has the exact amount. Settings → AI can warn you at a daily spending limit." },
        { text: "When Cooper is in the background, a desktop notification tells you that a long answer has finished or that an approval is waiting." },
      ],
    },
  ];

  let sheet = null;

  function rich(text) {
    const box = el("div");
    for (const part of String(text).split(/(\{[a-z-]+\})/)) {
      const m = part.match(/^\{([a-z-]+)\}$/);
      if (m && window.Icons?.svg) {
        const i = el("span", "ai-guide-icon");
        i.innerHTML = icon(m[1], 12);
        box.append(i);
      } else if (part) {
        box.append(document.createTextNode(part));
      }
    }
    return box;
  }

  function act(id) {
    const c = window.app.aiConnect;
    if (id === "connections") { close(); window.app.aiChat?.connections(); }
    else if (id === "claude-code") { close(); c?.openClaudeCode(); }
    else { close(); c?.keyDialog(id); }
  }

  function copyBox(code) {
    const row = el("div", "ai-cmd-row ai-guide-code");
    const c = el("code", null, code);
    const b = el("button", "ai-code-btn", "Copy");
    b.type = "button";
    b.addEventListener("click", () => navigator.clipboard.writeText(code).then(() => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1200); }).catch(() => toast("Could not reach the clipboard", "err")));
    row.append(c, b);
    return row;
  }

  function render(body, focus) {
    body.replaceChildren();
    body.append(el("div", "ai-sheet-lead", "How to set up and use AI in Cooper"));
    for (const s of SECTIONS) {
      const sec = el("details", "ai-guide-sec");
      sec.dataset.section = s.id;
      if (s.id === focus || (!focus && s.id === "claude-key")) sec.open = true;
      const sum = el("summary", "ai-guide-head");
      sum.append(el("span", "ai-guide-title", s.title));
      if (s.tag) sum.append(el("span", "ai-badge" + (/free|local/i.test(s.tag) ? " is-free" : /recommend/i.test(s.tag) ? " is-star" : ""), s.tag));
      sec.append(sum);
      if (s.intro) { const intro = rich(s.intro); intro.className = "ai-card-text ai-guide-intro"; sec.append(intro); }
      const ol = el("ol", "ai-guide-steps");
      for (const step of s.steps) {
        const li = el("li");
        li.append(rich(step.text));
        if (step.code) li.append(copyBox(step.code));
        const links = el("div", "ai-guide-links");
        if (step.page) {
          const b = el("button", "gh-link", step.label || "Open the page");
          b.type = "button";
          b.addEventListener("click", () => window.app.ai?.openPage(step.page).catch((e) => toast(String(e?.message || e), "err")));
          links.append(b);
        }
        if (step.action) {
          const b = el("button", "gh-btn is-primary", step.label || "Open");
          b.type = "button";
          b.addEventListener("click", () => act(step.action));
          links.append(b);
        }
        if (links.childNodes.length) li.append(links);
        ol.append(li);
      }
      sec.append(ol);
      body.append(sec);
    }
    if (focus) body.querySelector('[data-section="' + focus + '"]')?.scrollIntoView({ block: "start" });
  }

  function close() {
    if (!sheet) return;
    sheet.parentElement?.classList.remove("has-sheet");
    sheet.remove();
    sheet = null;
  }

  function show(focus) {
    window.app.aiChat?.open?.();
    const wrap = document.querySelector("#panel-ai .ai");
    if (!wrap) return;
    window.app.aiConnect?.close?.();
    close();
    sheet = el("div", "ai-sheet ai-guide");
    const head = el("div", "ai-sheet-head");
    const back = el("button", "icon-btn");
    back.type = "button";
    back.title = "Back to the chat";
    back.innerHTML = icon("chev-left", 14);
    back.addEventListener("click", close);
    head.append(back, el("span", "ai-sheet-title", "AI guide"));
    const body = el("div", "ai-sheet-body");
    sheet.append(head, body);
    wrap.append(sheet);
    wrap.classList.add("has-sheet");
    render(body, focus);
  }

  window.app.aiGuide = { show, close, sections: () => SECTIONS.map((s) => s.id), isOpen: () => !!sheet };
})();
