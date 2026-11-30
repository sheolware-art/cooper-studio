(function () {
  "use strict";

  window.app = window.app || {};

  const AI = () => window.app.ai;
  const ex = () => window.app.explorer;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const icon = (name, size) => window.Icons?.svg?.(name, size || 13) || "";
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();

  const STEPS = {
    claude: ["Open the Claude Console and sign in.", "Add credit under Billing (the API is paid per use, separately from a Claude plan).", "Create a key under API keys and paste it below."],
    gemini: ["Open Google AI Studio and sign in with your Google account.", "Click “Create API key”.", "Paste it below. The free tier has daily limits; no card is needed."],
    openrouter: ["Sign in at openrouter.ai and create a key.", "Paste it below. Models whose name ends in “:free” cost nothing."],
    groq: ["Sign in to the Groq console and create a key.", "Paste it below. The free tier has rate limits."],
  };

  let sheet = null;
  let claudeCode = null;

  function host() {
    return document.getElementById("custom-prompt-modal")?.parentElement || document.body;
  }

  function dialog({ title, build, ok, onOk, wide }) {
    return new Promise((resolve) => {
      const overlay = el("div", "modal-overlay center gh-modal");
      const box = el("div", "modal-box gh-box" + (wide ? " ai-wide" : ""));
      const body = el("div", "modal-body");
      body.append(el("div", "gh-title", title));
      const error = el("div", "gh-error");
      const footer = el("div", "modal-footer");
      const cancel = el("button", "modal-btn", ok ? "Cancel" : "Close");
      cancel.type = "button";
      footer.append(cancel);
      let go = null;
      if (ok) {
        go = el("button", "modal-btn primary", ok);
        go.type = "button";
        footer.append(go);
      }
      const parts = build(body, (v) => close(v)) || {};
      body.append(error);
      box.append(body, footer);
      overlay.append(box);
      host().append(overlay);
      overlay.style.display = "flex";
      let busy = false;
      const close = (value) => {
        overlay.remove();
        document.removeEventListener("keydown", keys, true);
        resolve(value);
      };
      const submit = async () => {
        if (busy || !go) return;
        busy = true;
        go.disabled = cancel.disabled = true;
        const label = go.textContent;
        go.textContent = parts.busyLabel || "Checking…";
        error.textContent = "";
        try {
          const value = await onOk(parts);
          if (value !== undefined) { close(value); return; }
        } catch (e) {
          error.textContent = errText(e);
        }
        busy = false;
        go.disabled = cancel.disabled = false;
        go.textContent = label;
      };
      const keys = (e) => {
        if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); close(null); }
        else if (e.key === "Enter" && e.target.tagName === "INPUT" && go) { e.preventDefault(); e.stopPropagation(); submit(); }
      };
      document.addEventListener("keydown", keys, true);
      cancel.addEventListener("click", () => close(null));
      go?.addEventListener("click", submit);
      overlay.addEventListener("mousedown", (e) => { if (e.target === overlay && !busy) close(null); });
      setTimeout(() => (parts.focus || go || cancel).focus(), 30);
    });
  }

  function field(label, input, hint) {
    const wrap = el("label", "gh-field");
    wrap.append(el("span", "gh-label", label), input);
    if (hint) wrap.append(el("span", "gh-hint", hint));
    return wrap;
  }

  function textInput(type, placeholder, value) {
    const i = el("input", "modal-field" + (type === "password" ? " gh-token" : ""));
    i.type = type;
    i.autocomplete = "off";
    i.spellcheck = false;
    if (placeholder) i.placeholder = placeholder;
    if (value != null) i.value = value;
    return i;
  }

  function linkButton(label, run) {
    const b = el("button", "gh-link ai-ext", label);
    b.type = "button";
    b.innerHTML = "";
    b.append(document.createTextNode(label + " "));
    const ic = el("span", "ai-ext-ic");
    ic.innerHTML = icon("link", 11);
    b.append(ic);
    b.addEventListener("click", run);
    return b;
  }

  async function keyDialog(id = "claude") {
    await AI().providers();
    const p = AI().known(id);
    if (!p) return false;
    const info = AI().INFO[id] || {};
    const done = await dialog({
      title: "Connect " + p.name,
      ok: "Connect",
      build(body) {
        if (info.blurb) body.append(el("p", "gh-text", info.blurb));
        const steps = STEPS[id] || ["Create an API key in the " + p.name + " console.", "Paste it below."];
        const ol = el("ol", "ai-steps");
        for (const s of steps) ol.append(el("li", null, s));
        body.append(ol);
        if (p.page) body.append(linkButton("Open " + new URL(p.page).hostname.replace(/^www\./, ""), () => AI().openPage(id).catch((e) => toast(errText(e), "err"))));
        const key = textInput("password", info.key ? info.key : "API key");
        body.append(field("API key", key, "Kept in your system keyring and only ever sent to " + p.name + "."));
        return { focus: key, key, busyLabel: "Checking…" };
      },
      async onOk({ key }) {
        if (!key.value.trim()) throw new Error("Paste a key first");
        return AI().setKey(id, key.value);
      },
    });
    if (!done) return false;
    toast(p.name + " is connected", "ok");
    if (done.store === "file") toast("No system keyring answered · the key is kept in a private file in the app data folder", "warn", 7000);
    AI().setProvider(id);
    if (!AI().modelOf(id)) await pickModel(id);
    refresh();
    return true;
  }

  async function customDialog() {
    const done = await dialog({
      title: "Add an AI service",
      ok: "Add",
      build(body) {
        body.append(el("p", "gh-text", "Any service or local server that speaks the OpenAI, Claude or Gemini API. Most new AI services offer the OpenAI one: Together, Fireworks, Azure OpenAI, LiteLLM, vLLM, llama.cpp server, Jan and many more."));
        const name = textInput("text", "My server");
        const kind = el("select", "modal-field ai-kind");
        for (const [v, label] of [["openai", "OpenAI API (most services)"], ["anthropic", "Claude API (Anthropic messages)"], ["gemini", "Gemini API (Google generateContent)"]]) {
          const o = el("option", null, label);
          o.value = v;
          kind.append(o);
        }
        const base = textInput("text", "https://example.com/v1");
        const key = textInput("password", "Leave empty if the server needs no key");
        const baseField = field("Base address", base, " ");
        const HINTS = {
          openai: ["https://example.com/v1", "The address that ends before /chat/completions."],
          anthropic: ["https://example.com", "The address that ends before /v1/messages."],
          gemini: ["https://example.com", "The address that ends before /v1beta/models."],
        };
        const hint = () => { base.placeholder = HINTS[kind.value][0]; baseField.querySelector(".gh-hint").textContent = HINTS[kind.value][1]; };
        kind.addEventListener("change", hint);
        hint();
        body.append(field("Name", name), field("API format", kind, "Check the service's documentation; pick the one it says it is compatible with."), baseField, field("API key (optional)", key));
        return { focus: name, name, base, key, kind, busyLabel: "Connecting…" };
      },
      async onOk({ name, base, key, kind }) {
        if (!name.value.trim()) throw new Error("Give it a name");
        if (!/^https?:\/\//i.test(base.value.trim())) throw new Error("The address must start with http:// or https://");
        return AI().addCustom(name.value.trim(), base.value.trim(), key.value.trim(), kind.value);
      },
    });
    if (!done) return false;
    toast(done.name + " is connected", "ok");
    AI().setProvider(done.id);
    await pickModel(done.id);
    refresh();
    return true;
  }

  async function pickModel(id = AI().settings().provider) {
    await AI().providers();
    const name = AI().providerName(id);
    const current = AI().modelOf(id);
    const chosen = await dialog({
      title: name + " model",
      wide: true,
      build(body, close) {
        const filter = textInput("text", "Filter models");
        const list = el("div", "gh-repos ai-model-list");
        list.append(el("div", "gh-repos-empty", "Loading models…"));
        const refreshBtn = el("button", "gh-link", "Reload list");
        refreshBtn.type = "button";
        body.append(filter, list, refreshBtn);
        let all = [];
        const draw = () => {
          const q = filter.value.trim().toLowerCase();
          list.replaceChildren();
          const shown = all.filter((m) => !q || (m.id + " " + m.label + " " + (m.note || "")).toLowerCase().includes(q)).slice(0, 400);
          if (!shown.length) list.append(el("div", "gh-repos-empty", all.length ? "No match" : "No models found"));
          for (const m of shown) {
            const row = el("button", "gh-repo ai-model-row" + (m.id === current ? " is-on" : ""));
            row.type = "button";
            const text = el("span", "ai-model-text");
            text.append(el("span", "gh-repo-name", m.label));
            if (m.label !== m.id) text.append(el("span", "ai-model-id", m.id));
            row.append(text);
            if (m.note) row.append(el("span", "gh-repo-tag" + (m.free ? " is-free" : "") + (m.tools === false ? " is-warn" : ""), m.note));
            row.addEventListener("click", () => close(m.id));
            list.append(row);
          }
          list.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
        };
        const load = (force) => {
          list.replaceChildren(el("div", "gh-repos-empty", "Loading models…"));
          AI().models(id, force).then((m) => { all = m; draw(); }).catch((e) => {
            list.replaceChildren(el("div", "gh-repos-empty ai-bad", errText(e)));
          });
        };
        filter.addEventListener("input", draw);
        refreshBtn.addEventListener("click", () => load(true));
        load(false);
        return { focus: filter };
      },
    });
    if (!chosen) return false;
    AI().setModel(id, chosen);
    AI().setProvider(id);
    refresh();
    return true;
  }

  async function detectClaudeCode() {
    if (claudeCode && Date.now() - claudeCode.at < 30000) return claudeCode;
    let path = "";
    try {
      const r = await invoke("ai_shell", {
        id: "cc-" + Date.now().toString(36),
        command: "command -v claude 2>/dev/null || for p in \"$HOME/.local/bin/claude\" \"$HOME/.claude/local/claude\" /usr/bin/claude /usr/local/bin/claude; do [ -x \"$p\" ] && echo \"$p\" && break; done",
        cwd: "/",
        timeout: 10,
      });
      path = (r.output || "").trim().split("\n").filter(Boolean).pop() || "";
    } catch (_) {}
    claudeCode = { found: !!path && !/not found/i.test(path), path, at: Date.now() };
    return claudeCode;
  }

  const NO_NOTE = new Set(["update", "upgrade", "mcp", "config", "doctor", "install", "migrate-installer", "setup-token", "plugin", "plugins", "auth", "login", "logout", "agents", "-v", "--version", "-h", "--help"]);

  function claudeNoteText(root) {
    const desk = window.app.places?.desktop || "";
    return [
      "You are running in the built-in terminal of Cooper Studio, a desktop code editor. The user is watching Cooper while you work.",
      root ? "The folder open in Cooper is: " + root + ". Create and change files inside this folder: Cooper opens each file you write in its editor, lights up the changed lines and marks new and edited files in its file tree, so the user can follow along." : "No folder is open in Cooper right now, so Cooper cannot show the files you write. If the user wants a new project, create its folder, then ask the user to open it in Cooper with File → Open Folder (Ctrl+O).",
      "Cooper only follows the folder that is open in it. If the user asks for a project somewhere else" + (desk ? " (for example on the Desktop, " + desk + ")" : "") + ", create it there and tell the user to open that folder in Cooper with File → Open Folder (Ctrl+O) to watch and preview it.",
      "Previewing: Cooper has a Preview button in its toolbar. A self-contained .html file (CSS and JavaScript inside it) previews directly when the user opens it and presses Preview, and it refreshes as you change the file. For apps with several files or a framework, start a development server on localhost and print its address; Cooper picks up the address from the terminal and shows the app in its preview.",
      "When you are done, tell the user which file to open and to press Preview, or which address the preview shows.",
    ].join("\n");
  }

  async function claudeNote(line) {
    const m = /^(\s*)claude(?:\s+(.*))?$/.exec(String(line || ""));
    if (!m) return line;
    const rest = (m[2] || "").trim();
    const first = rest.split(/\s+/)[0] || "";
    if (/--(append-)?system-prompt/.test(rest) || NO_NOTE.has(first) || (first && !first.startsWith("-") && !/^["']/.test(first))) return line;
    const text = claudeNoteText(ex()?.root?.() || "").replace(/\s*\n\s*/g, " ");
    const isWin = /windows/i.test(navigator.userAgent);
    const quoted = isWin ? "\"" + text.replace(/"/g, "'") + "\"" : "'" + text.replace(/'/g, "'\\''") + "'";
    window.app.outside?.session(true);
    return m[1] + "claude --append-system-prompt " + quoted + (rest ? " " + rest : "");
  }

  window.app.claudeNote = claudeNote;
  window.app.claudeNoteText = claudeNoteText;

  async function openClaudeCode() {
    if (!window.app.runCommand) { toast("The terminal is not available", "err"); return; }
    window.ui?.bottomView?.("terminal");
    await window.app.runCommand("claude", { cwd: ex()?.root?.() || undefined });
    window.app.outside?.session(true);
    toast("Claude Code is starting in the terminal · sign in there with your Claude account · the files it changes open here with the changed lines lit", "info", 6000);
  }

  function badge(text, cls) {
    return el("span", "ai-badge" + (cls ? " " + cls : ""), text);
  }

  const LOGOS = {
    claude: { bg: "#D97757", fg: "#FBF4EC", path: "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" },
    gemini: { bg: "#FFFFFF", fg: "gradient", path: "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81" },
    openai: { bg: "#0D0D0D", fg: "#FFFFFF", path: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" },
    xai: { bg: "#0D0D0D", fg: "#FFFFFF", path: "M2.2 2.6h4.1L21.8 21.4h-4.1z M17.7 2.6h4.1l-7.5 9.1-2.05-2.5z M2.2 21.4h4.1l3.85-4.7-2.05-2.5z" },
    deepseek: { bg: "#FFFFFF", fg: "#4D6BFE", path: "M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45" },
    mistral: { bg: "#FFF4EC", fg: "#FA520F", path: "M17.143 3.429v3.428h-3.429v3.429h-3.428V6.857H6.857V3.43H3.43v13.714H0v3.428h10.286v-3.428H6.857v-3.429h3.429v3.429h3.429v-3.429h3.428v3.429h-3.428v3.428H24v-3.428h-3.43V3.429z" },
    openrouter: { bg: "#6467F2", fg: "#FFFFFF", path: "M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z" },
    groq: { bg: "#F55036", fg: "#FFFFFF", letter: "g" },
    ollama: { bg: "#FFFFFF", fg: "#0D0D0D", path: "M16.361 10.26a.894.894 0 0 0-.558.47l-.072.148.001.207c0 .193.004.217.059.353.076.193.152.312.291.448.24.238.51.3.872.205a.86.86 0 0 0 .517-.436.752.752 0 0 0 .08-.498c-.064-.453-.33-.782-.724-.897a1.06 1.06 0 0 0-.466 0zm-9.203.005c-.305.096-.533.32-.65.639a1.187 1.187 0 0 0-.06.52c.057.309.31.59.598.667.362.095.632.033.872-.205.14-.136.215-.255.291-.448.055-.136.059-.16.059-.353l.001-.207-.072-.148a.894.894 0 0 0-.565-.472 1.02 1.02 0 0 0-.474.007Zm4.184 2c-.131.071-.223.25-.195.383.031.143.157.288.353.407.105.063.112.072.117.136.004.038-.01.146-.029.243-.02.094-.036.194-.036.222.002.074.07.195.143.253.064.052.076.054.255.059.164.005.198.001.264-.03.169-.082.212-.234.15-.525-.052-.243-.042-.28.087-.355.137-.08.281-.219.324-.314a.365.365 0 0 0-.175-.48.394.394 0 0 0-.181-.033c-.126 0-.207.03-.355.124l-.085.053-.053-.032c-.219-.13-.259-.145-.391-.143a.396.396 0 0 0-.193.032zm.39-2.195c-.373.036-.475.05-.654.086-.291.06-.68.195-.951.328-.94.46-1.589 1.226-1.787 2.114-.04.176-.045.234-.045.53 0 .294.005.357.043.524.264 1.16 1.332 2.017 2.714 2.173.3.033 1.596.033 1.896 0 1.11-.125 2.064-.727 2.493-1.571.114-.226.169-.372.22-.602.039-.167.044-.23.044-.523 0-.297-.005-.355-.045-.531-.288-1.29-1.539-2.304-3.072-2.497a6.873 6.873 0 0 0-.855-.031zm.645.937a3.283 3.283 0 0 1 1.44.514c.223.148.537.458.671.662.166.251.26.508.303.82.02.143.01.251-.043.482-.08.345-.332.705-.672.957a3.115 3.115 0 0 1-.689.348c-.382.122-.632.144-1.525.138-.582-.006-.686-.01-.853-.042-.57-.107-1.022-.334-1.35-.68-.264-.28-.385-.535-.45-.946-.03-.192.025-.509.137-.776.136-.326.488-.73.836-.963.403-.269.934-.46 1.422-.512.187-.02.586-.02.773-.002zm-5.503-11a1.653 1.653 0 0 0-.683.298C5.617.74 5.173 1.666 4.985 2.819c-.07.436-.119 1.04-.119 1.503 0 .544.064 1.24.155 1.721.02.107.031.202.023.208a8.12 8.12 0 0 1-.187.152 5.324 5.324 0 0 0-.949 1.02 5.49 5.49 0 0 0-.94 2.339 6.625 6.625 0 0 0-.023 1.357c.091.78.325 1.438.727 2.04l.13.195-.037.064c-.269.452-.498 1.105-.605 1.732-.084.496-.095.629-.095 1.294 0 .67.009.803.088 1.266.095.555.288 1.143.503 1.534.071.128.243.393.264.407.007.003-.014.067-.046.141a7.405 7.405 0 0 0-.548 1.873c-.062.417-.071.552-.071.991 0 .56.031.832.148 1.279L3.42 24h1.478l-.05-.091c-.297-.552-.325-1.575-.068-2.597.117-.472.25-.819.498-1.296l.148-.29v-.177c0-.165-.003-.184-.057-.293a.915.915 0 0 0-.194-.25 1.74 1.74 0 0 1-.385-.543c-.424-.92-.506-2.286-.208-3.451.124-.486.329-.918.544-1.154a.787.787 0 0 0 .223-.531c0-.195-.07-.355-.224-.522a3.136 3.136 0 0 1-.817-1.729c-.14-.96.114-2.005.69-2.834.563-.814 1.353-1.336 2.237-1.475.199-.033.57-.028.776.01.226.04.367.028.512-.041.179-.085.268-.19.374-.431.093-.215.165-.333.36-.576.234-.29.46-.489.822-.729.413-.27.884-.467 1.352-.561.17-.035.25-.04.569-.04.319 0 .398.005.569.04a4.07 4.07 0 0 1 1.914.997c.117.109.398.457.488.602.034.057.095.177.132.267.105.241.195.346.374.43.14.068.286.082.503.045.343-.058.607-.053.943.016 1.144.23 2.14 1.173 2.581 2.437.385 1.108.276 2.267-.296 3.153-.097.15-.193.27-.333.419-.301.322-.301.722-.001 1.053.493.539.801 1.866.708 3.036-.062.772-.26 1.463-.533 1.854a2.096 2.096 0 0 1-.224.258.916.916 0 0 0-.194.25c-.054.109-.057.128-.057.293v.178l.148.29c.248.476.38.823.498 1.295.253 1.008.231 2.01-.059 2.581a.845.845 0 0 0-.044.098c0 .006.329.009.732.009h.73l.02-.074.036-.134c.019-.076.057-.3.088-.516.029-.217.029-1.016 0-1.258-.11-.875-.295-1.57-.597-2.226-.032-.074-.053-.138-.046-.141.008-.005.057-.074.108-.152.376-.569.607-1.284.724-2.228.031-.26.031-1.378 0-1.628-.083-.645-.182-1.082-.348-1.525a6.083 6.083 0 0 0-.329-.7l-.038-.064.131-.194c.402-.604.636-1.262.727-2.04a6.625 6.625 0 0 0-.024-1.358 5.512 5.512 0 0 0-.939-2.339 5.325 5.325 0 0 0-.95-1.02 8.097 8.097 0 0 1-.186-.152.692.692 0 0 1 .023-.208c.208-1.087.201-2.443-.017-3.503-.19-.924-.535-1.658-.98-2.082-.354-.338-.716-.482-1.15-.455-.996.059-1.8 1.205-2.116 3.01a6.805 6.805 0 0 0-.097.726c0 .036-.007.066-.015.066a.96.96 0 0 1-.149-.078A4.857 4.857 0 0 0 12 3.03c-.832 0-1.687.243-2.456.698a.958.958 0 0 1-.148.078c-.008 0-.015-.03-.015-.066a6.71 6.71 0 0 0-.097-.725C8.997 1.392 8.337.319 7.46.048a2.096 2.096 0 0 0-.585-.041Zm.293 1.402c.248.197.523.759.682 1.388.03.113.06.244.069.292.007.047.026.152.041.233.067.365.098.76.102 1.24l.002.475-.12.175-.118.178h-.278c-.324 0-.646.041-.954.124l-.238.06c-.033.007-.038-.003-.057-.144a8.438 8.438 0 0 1 .016-2.323c.124-.788.413-1.501.696-1.711.067-.05.079-.049.157.013zm9.825-.012c.17.126.358.46.498.888.28.854.36 2.028.212 3.145-.019.14-.024.151-.057.144l-.238-.06a3.693 3.693 0 0 0-.954-.124h-.278l-.119-.178-.119-.175.002-.474c.004-.669.066-1.19.214-1.772.157-.623.434-1.185.68-1.382.078-.062.09-.063.159-.012z" },
    lmstudio: { bg: "#4338CA", fg: "#FFFFFF", path: "M14.025 0c3.492 0 5.237 0 6.571.68a6.24 6.24 0 0 1 2.725 2.724C24 4.738 24 6.484 24 9.975v4.05c0 3.492 0 5.237-.68 6.571a6.24 6.24 0 0 1-2.724 2.725c-1.334.679-3.08.679-6.571.679h-4.05c-3.492 0-5.237 0-6.571-.68A6.24 6.24 0 0 1 .68 20.597C0 19.262 0 17.516 0 14.025v-4.05c0-3.492 0-5.237.68-6.571A6.23 6.23 0 0 1 3.404.68C4.738 0 6.484 0 9.975 0zM7.688 16.313a1.313 1.313 0 0 0 0 2.625h11.625a1.313 1.313 0 0 0 0-2.625zm-3-3.75a1.313 1.313 0 0 0 0 2.624h11.625a1.313 1.313 0 0 0 0-2.624zm3-3.75a1.313 1.313 0 0 0 0 2.624h11.625a1.313 1.313 0 0 0 0-2.624zm-3-3.75a1.313 1.313 0 0 0 0 2.625h11.625a1.313 1.313 0 0 0 0-2.625z" },
  };

  let logoSeq = 0;

  function logo(id, size = 18) {
    const L = LOGOS[id] || { bg: "#3F3F46", fg: "#FFFFFF", letter: String(id || "?").replace(/^custom-/, "").charAt(0).toUpperCase() };
    const box = el("span", "ai-logo");
    box.style.width = box.style.height = size + "px";
    box.dataset.provider = id || "";
    const plain = (c) => /^#(f{3}|f{6}|fbf4ec|fff4ec|0d0d0d|000000|000)$/i.test(String(c || ""));
    const grad = L.fg === "gradient" ? "ai-logo-g" + (++logoSeq) : "";
    const defs = grad ? '<defs><linearGradient id="' + grad + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4285F4"/><stop offset="0.55" stop-color="#9B72CB"/><stop offset="1" stop-color="#D96570"/></linearGradient></defs>' : "";
    const fill = grad ? "url(#" + grad + ")" : !plain(L.fg) ? L.fg : !plain(L.bg) ? L.bg : "currentColor";
    const mark = L.path
      ? '<path fill="' + fill + '" d="' + L.path + '"/>'
      : '<text x="12" y="12.8" text-anchor="middle" dominant-baseline="middle" font-size="17" font-weight="700" font-family="Inter, system-ui, sans-serif" fill="' + fill + '">' + L.letter + "</text>";
    box.innerHTML = '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" aria-hidden="true">' + defs + mark + "</svg>";
    return box;
  }

  function card({ id, title, tag, blurb, status, good, actions, current, extra, logo: mark }) {
    const c = el("div", "ai-card" + (current ? " is-current" : "") + (good ? " is-good" : ""));
    if (id) c.dataset.provider = id;
    const head = el("div", "ai-card-head");
    if (mark) head.append(mark);
    head.append(el("span", "ai-card-title", title));
    if (tag) head.append(badge(tag, /free|local/i.test(tag) ? "is-free" : /recommend/i.test(tag) ? "is-star" : ""));
    if (current) head.append(badge("In use", "is-current"));
    c.append(head);
    if (blurb) c.append(el("div", "ai-card-text", blurb));
    if (extra) c.append(extra);
    const foot = el("div", "ai-card-foot");
    const st = el("span", "ai-card-status" + (good ? " is-good" : ""));
    if (status) {
      const dot = el("i", "ai-dot");
      st.append(dot, document.createTextNode(status));
    }
    foot.append(st);
    const btns = el("span", "ai-card-actions");
    for (const a of actions || []) {
      if (!a) continue;
      const b = el("button", "gh-btn" + (a.primary ? " is-primary" : ""), a.label);
      b.type = "button";
      b.addEventListener("click", (e) => { e.stopPropagation(); a.run(); });
      btns.append(b);
    }
    foot.append(btns);
    c.append(foot);
    return c;
  }

  function section(title, note) {
    const s = el("div", "ai-section");
    s.append(el("div", "ai-section-title", title));
    if (note) s.append(el("div", "ai-section-note", note));
    return s;
  }

  async function use(id) {
    AI().setProvider(id);
    const r = await AI().readiness(id);
    if (!r.ok && r.why === "key") { await keyDialog(id); return; }
    if (!r.ok && r.why === "model") { if (!(await pickModel(id))) { refresh(); return; } }
    close();
  }

  async function remove(p) {
    const ok = await window.ui.confirm?.(p.custom ? "Remove the connection " + p.name + "?" : "Remove the " + p.name + " key from this computer?", "Remove");
    if (!ok) return;
    try {
      if (p.custom) await AI().removeCustom(p.id);
      else await AI().clearKey(p.id);
      if (AI().settings().provider === p.id && p.custom) AI().setProvider("claude");
      toast(p.name + " removed", "info");
    } catch (e) { toast(errText(e), "err"); }
    refresh();
  }

  function providerCard(p, cur, opts = {}) {
    const connected = !p.needs_key || p.has_key;
    const model = AI().modelOf(p.id);
    const isCur = cur === p.id;
    let status;
    if (p.needs_key) status = p.has_key ? "Connected" + (model ? " · " + AI().shortModel(p.id, model) : "") : "Not connected";
    else status = opts.status || (model ? AI().shortModel(p.id, model) : "No model chosen");
    const actions = [];
    if (p.needs_key && !p.has_key) {
      actions.push({ label: "Connect…", primary: true, run: () => keyDialog(p.id) });
    } else {
      if (!isCur) actions.push({ label: "Use", primary: true, run: () => use(p.id) });
      actions.push({ label: model ? "Model…" : "Choose model…", primary: isCur && !model, run: () => pickModel(p.id) });
      if (p.needs_key || p.custom) actions.push({ label: p.custom ? "Remove" : "Disconnect", run: () => remove(p) });
    }
    if (opts.extraAction) actions.unshift(opts.extraAction);
    return card({ id: p.id, title: p.name, tag: p.info?.tag, blurb: p.info?.blurb, status, good: connected && (p.needs_key ? p.has_key : opts.good !== false), actions, current: isCur, logo: logo(p.id) });
  }

  async function render() {
    if (!sheet) return;
    const body = sheet.querySelector(".ai-sheet-body");
    const list = await AI().providers(true);
    const cur = AI().settings().provider;
    const by = (id) => list.find((p) => p.id === id);
    body.replaceChildren();

    const intro = el("div", "ai-sheet-intro");
    intro.append(el("div", "ai-sheet-lead", "Pick how Cooper talks to an AI model."), el("div", "ai-section-note", "You can connect several and switch any time from the model button. Keys stay in your system keyring and only go to their own provider."));
    body.append(intro);

    const s1 = section("AI models", "Connect with an API key from the provider's console. Claude is the recommended choice for coding; Gemini, OpenRouter and Groq have free options for trying things out.");
    for (const id of ["claude", "gemini", "openai", "xai", "deepseek", "mistral", "openrouter", "groq"]) if (by(id)) s1.append(providerCard(by(id), cur));
    body.append(s1);

    const s4 = section("On this computer", "Free and private: the model runs locally, nothing leaves your machine. These are also listed under Add-ons in the toolbar.");
    const ollama = by("ollama");
    const ollamaCard = providerCard(ollama, cur, { status: "Looking for Ollama…" });
    s4.append(ollamaCard);
    const lm = by("lmstudio");
    const lmCard = lm ? providerCard(lm, cur, { status: "Looking for LM Studio…" }) : null;
    if (lmCard) s4.append(lmCard);
    let whisperCard = null;
    if (window.app.aiWhisper) {
      whisperCard = card({ id: "whisper", title: "Whisper (voice input)", tag: "Local · free", blurb: "Turns what you say into text on this computer, offline. Without it, voice input uses Gemini.", status: "Looking for Whisper…", actions: [] });
      s4.append(whisperCard);
    }
    let piperCard = null;
    if (window.app.aiPiper) {
      piperCard = card({ id: "piper", title: "Piper (read answers aloud)", tag: "Local · free", blurb: "Reads the assistant's answers aloud with a natural voice, offline. Without it, Gemini or the system voice is used.", status: "Looking for Piper…", actions: [] });
      s4.append(piperCard);
    }
    body.append(s4);
    if (whisperCard) window.app.aiWhisper.mount(whisperCard);
    if (piperCard) window.app.aiPiper.mount(piperCard);
    if (window.app.aiOllama) window.app.aiOllama.mount(ollamaCard, { use, render, pickModel });
    else probeLocal(ollamaCard, "ollama", "Ollama", "ollama");
    if (lmCard) probeLocal(lmCard, "lmstudio", "LM Studio", "lmstudio");

    const s5 = section("Custom", "Any AI service or server that speaks the OpenAI, Claude or Gemini API.");
    for (const p of list.filter((x) => x.custom)) s5.append(providerCard(p, cur));
    const add = el("button", "ai-add", "+ Add an AI service…");
    add.type = "button";
    add.addEventListener("click", () => customDialog());
    s5.append(add);
    body.append(s5);
  }

  async function probeLocal(cardEl, id, name, page) {
    const st = cardEl.querySelector(".ai-card-status");
    let text, good = false, count = 0;
    try {
      const models = await AI().models(id, true);
      count = models.length;
      good = true;
      const model = AI().modelOf(id);
      text = name + " is running · " + count + " model" + (count === 1 ? "" : "s") + (model ? " · using " + AI().shortModel(id, model) : "");
    } catch (_) {
      text = name + " is not running";
    }
    if (!st) return;
    st.replaceChildren(el("i", "ai-dot"), document.createTextNode(text));
    st.classList.toggle("is-good", good);
    cardEl.classList.toggle("is-good", good);
    if (!good) {
      const btns = cardEl.querySelector(".ai-card-actions");
      const get = el("button", "gh-btn", "Get " + name);
      get.type = "button";
      get.addEventListener("click", () => AI().openPage(page).catch((e) => toast(errText(e), "err")));
      const retry = el("button", "gh-btn", "Check again");
      retry.type = "button";
      retry.addEventListener("click", () => render());
      btns.replaceChildren(retry, get);
    } else if (!count) {
      cardEl.querySelector(".ai-card-text")?.append(el("div", "ai-hint", id === "ollama" ? "No models yet. Download one in a terminal, for example: ollama pull qwen3" : "Download a model in LM Studio and start its server."));
    }
  }

  function show(container) {
    if (!container) return;
    if (!sheet) {
      sheet = el("div", "ai-sheet");
      const head = el("div", "ai-sheet-head");
      const back = el("button", "icon-btn", "");
      back.type = "button";
      back.title = "Back to the chat";
      back.innerHTML = icon("chev-left", 14);
      back.addEventListener("click", () => close());
      const guide = el("button", "ai-head-btn ai-guide-btn");
      guide.type = "button";
      guide.innerHTML = icon("info", 12);
      guide.append(el("span", null, "Guide"));
      guide.title = "Step-by-step setup guide";
      guide.addEventListener("click", () => window.app.aiGuide?.show());
      head.append(back, el("span", "ai-sheet-title", "AI connections"), el("span", "ai-spacer"), guide);
      const body = el("div", "ai-sheet-body");
      sheet.append(head, body);
    }
    container.append(sheet);
    container.classList.add("has-sheet");
    container.querySelector(".ai-plug")?.classList.add("is-on");
    render();
  }

  function close() {
    if (!sheet) return;
    sheet.parentElement?.classList.remove("has-sheet");
    sheet.parentElement?.querySelector(".ai-plug")?.classList.remove("is-on");
    sheet.remove();
    document.dispatchEvent(new CustomEvent("cooper:ai-config"));
  }

  function refresh() {
    if (sheet?.isConnected) render();
    document.dispatchEvent(new CustomEvent("cooper:ai-config"));
  }

  let popNode = null;
  const lastModels = new Map();

  function closePop() {
    if (!popNode) return;
    popNode.anchor?.classList.remove("is-open");
    popNode.cleanup?.();
    popNode.remove();
    popNode = null;
  }

  function pop(anchor, title, fill) {
    const again = popNode && popNode.anchor === anchor;
    closePop();
    if (again) return null;
    const box = el("div", "ai-pop");
    box.anchor = anchor;
    if (title) box.append(el("div", "ai-pop-head", title));
    const body = el("div", "ai-pop-body");
    box.append(body);
    document.body.append(box);
    popNode = box;
    anchor?.classList.add("is-open");
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const panel = anchor.closest("#right-panel")?.getBoundingClientRect() || { left: 8, right: window.innerWidth - 8 };
      const width = Math.min(320, Math.max(220, panel.right - panel.left - 16));
      box.style.width = width + "px";
      const left = Math.max(8, Math.min(r.left, panel.right - width - 8, window.innerWidth - width - 8));
      box.style.left = left + "px";
      box.style.top = Math.round(r.bottom + 4) + "px";
      box.style.maxHeight = Math.max(160, window.innerHeight - r.bottom - 16) + "px";
    };
    const api = {
      section(name) { if (name) body.append(el("div", "ai-pop-sec", name)); },
      item({ label, note, on, logo: mark, run, muted, disabled }) {
        const row = el("button", "ai-pop-item" + (on ? " is-on" : "") + (muted ? " is-muted" : ""));
        row.type = "button";
        if (disabled) row.disabled = true;
        const lead = el("span", "ai-pop-lead");
        if (mark) lead.append(mark);
        row.append(lead);
        const words = el("span", "ai-pop-words");
        words.append(el("span", "ai-pop-label", label));
        if (note) words.append(el("span", "ai-pop-note", note));
        row.append(words);
        const check = el("span", "ai-pop-check");
        check.innerHTML = on ? (window.Icons?.svg?.("check", 13) || "✓") : "";
        row.append(check);
        row.addEventListener("click", () => { closePop(); run?.(); });
        body.append(row);
        return row;
      },
      divider() { body.append(el("div", "ai-pop-div")); },
      note(text) { const n = el("div", "ai-pop-empty", text); body.append(n); return n; },
      body,
      place,
    };
    fill(api);
    place();
    const outside = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) closePop(); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(); anchor.focus?.(); } };
    setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", closePop);
    box.cleanup = () => { document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", onKey, true); window.removeEventListener("resize", closePop); };
    return api;
  }

  const THINKS = [["fast", "Fast", "Answers sooner"], ["balanced", "Balanced", "The usual depth"], ["deep", "Deep", "Thinks longer on hard problems"]];

  async function menu(anchor) {
    const list = await AI().providers();
    const s = AI().settings();
    const cur = s.provider;
    const current = AI().modelOf(cur);
    const ui = pop(anchor, null, () => {});
    if (!ui) return;
    ui.section(AI().providerName(cur));
    const holder = el("div", "ai-pop-models");
    ui.body.append(holder);
    const drawModels = (models) => {
      holder.replaceChildren();
      const sorted = models.slice().sort((a, b) => (b.id === current) - (a.id === current));
      const shown = sorted.slice(0, 8);
      if (!shown.length) holder.append(el("div", "ai-pop-empty", "No models found"));
      for (const m of shown) {
        const row = el("button", "ai-pop-item" + (m.id === current ? " is-on" : ""));
        row.type = "button";
        row.append(el("span", "ai-pop-lead"));
        const words = el("span", "ai-pop-words");
        words.append(el("span", "ai-pop-label", m.label || m.id));
        if (m.note) words.append(el("span", "ai-pop-note", m.note));
        row.append(words);
        const check = el("span", "ai-pop-check");
        check.innerHTML = m.id === current ? (window.Icons?.svg?.("check", 13) || "✓") : "";
        row.append(check);
        row.addEventListener("click", () => { closePop(); AI().setModel(cur, m.id); AI().setProvider(cur); refresh(); window.app.aiChat?.refreshHead?.(); });
        holder.append(row);
      }
      if (models.length > shown.length) {
        const more = el("button", "ai-pop-item is-muted");
        more.type = "button";
        more.append(el("span", "ai-pop-lead"));
        const w = el("span", "ai-pop-words");
        w.append(el("span", "ai-pop-label", "All " + models.length + " models…"));
        more.append(w, el("span", "ai-pop-check"));
        more.addEventListener("click", () => { closePop(); pickModel(cur); });
        holder.append(more);
      }
      ui.place();
    };
    const known = lastModels.get(cur);
    if (known) drawModels(known);
    else holder.append(el("div", "ai-pop-empty", "Loading models…"));
    ui.place();
    AI().models(cur).then((models) => {
      if (!holder.isConnected) return;
      const same = known && JSON.stringify(known.map((m) => m.id)) === JSON.stringify(models.map((m) => m.id));
      lastModels.set(cur, models);
      if (!same) { drawModels(models); ui.place(); }
    }).catch((e) => {
      if (!holder.isConnected || known) return;
      holder.replaceChildren(el("div", "ai-pop-empty ai-bad", errText(e)));
    });
    if (cur !== "ollama" && cur !== "lmstudio") {
      ui.section("Thinking");
      const depth = cur === "claude" ? ({ low: "fast", medium: "fast", high: "balanced", xhigh: "deep", max: "deep" }[s.effort] || "balanced") : s.thinking;
      const notes = cur === "deepseek" ? { fast: "No thinking, answers at once", balanced: "DeepSeek's usual thinking", deep: "Thinks as much as it can" } : {};
      for (const [id, label, base] of THINKS) {
        const note = notes[id] || base;
        ui.item({ label, note, on: depth === id, run: () => {
          if (cur === "claude") window.app.updateConfig("aiEffort", { fast: "low", balanced: "high", deep: "xhigh" }[id]);
          else window.app.updateConfig("aiThinking", id);
          window.app.syncControls?.();
        } });
      }
    }
    const others = list.filter((p) => p.id !== cur && (p.needs_key ? p.has_key : !!AI().modelOf(p.id)));
    if (others.length) {
      ui.section("Switch to");
      for (const p of others) {
        const m = AI().modelOf(p.id);
        ui.item({ label: p.name, note: m ? AI().shortModel(p.id, m) : "No model chosen yet", logo: logo(p.id, 16), run: () => { use(p.id); window.app.aiChat?.refreshHead?.(); } });
      }
    }
    ui.divider();
    ui.item({ label: "AI connections…", muted: true, run: () => window.app.aiChat?.connections() });
    ui.place();
  }

  window.app.aiConnect = { card, section, logo, use, show, close, refresh, keyDialog, customDialog, pickModel, menu, pop, closePop, isOpen: () => !!sheet?.isConnected, openClaudeCode, detectClaudeCode };
})();
