(function () {
  "use strict";

  window.app = window.app || {};

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const fixes = new WeakMap();

  const IN_USE = /EADDRINUSE|address already in use|already in use|is in use|Errno (?:98|48|10048)\b|WSAEADDRINUSE|zaten kullan/i;
  const NOT_FOUND = /command not found|not recognized as|Unknown command|komut yok|komut bulunamad/i;
  const SAFE_WORD = /^[\w.+:@/-]+$/;
  const COMMON = ["git", "npm", "npx", "node", "pnpm", "yarn", "bun", "deno", "python3", "python", "pip", "pip3", "cargo", "go", "make", "docker", "ls", "cd", "cat", "grep", "code", "claude", "ssh", "curl", "vim", "nano", "echo", "mkdir", "rm", "cp", "mv", "touch"];
  const BUILTINS = ["cd", "echo", "export", "source", "alias", "exit", "history", "pwd", "type", "unset", "set"];

  let programs = null;
  let programsAt = 0;

  function loadPrograms() {
    if (!programs || Date.now() - programsAt > 5 * 60 * 1000) {
      programsAt = Date.now();
      programs = invoke("path_programs").then((list) => new Set([...(Array.isArray(list) ? list : []), ...BUILTINS])).catch(() => new Set(BUILTINS));
    }
    return programs;
  }

  function distance(a, b) {
    const m = a.length, n = b.length;
    const d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[m][n];
  }

  function closest(word, names) {
    const limit = word.length <= 4 ? 1 : 2;
    let best = null;
    for (const name of names) {
      if (name === word || Math.abs(name.length - word.length) > limit || !SAFE_WORD.test(name)) continue;
      const dist = distance(word, name);
      if (dist > limit) continue;
      const rank = COMMON.indexOf(name);
      const score = dist * 1000 + (rank < 0 ? 500 : rank) + Math.abs(name.length - word.length);
      if (!best || score < best.score || (score === best.score && name < best.name)) best = { name, score };
    }
    return best?.name || null;
  }

  function portOf(output, command) {
    const valid = (n) => (n >= 1 && n <= 65535 ? n : 0);
    const lines = output.split("\n").filter((l) => IN_USE.test(l));
    if (!lines.length) return 0;
    for (const line of lines.reverse()) {
      const nums = [...line.matchAll(/(?:\bport\b\s*:?\s*|:)(\d{2,5})\b/gi)].map((m) => valid(Number(m[1]))).filter(Boolean);
      if (nums.length) return nums[nums.length - 1];
    }
    const near = /\bport\b\D{0,12}(\d{2,5})\b/i.exec(output);
    if (near && valid(Number(near[1]))) return Number(near[1]);
    const flag = /(?:--port[=\s]+|\s-p\s*|\bPORT=|:)(\d{2,5})\b/.exec(command) || /(?:^|\s)(\d{4,5})(?=\s|$)/.exec(command);
    return flag ? valid(Number(flag[1])) : 0;
  }

  function replaceWord(command, suggestion) {
    if (!SAFE_WORD.test(suggestion)) return null;
    const words = command.split(/(\s+)/);
    let at = -1;
    let best = 3;
    for (let i = 2; i < words.length; i += 2) {
      const w = words[i];
      if (!w || w === suggestion || w.startsWith("-")) continue;
      const dist = distance(w, suggestion);
      if (dist < best) { best = dist; at = i; }
    }
    if (at < 0) return null;
    words[at] = suggestion;
    return words.join("");
  }

  const words = (command) => command.trim().split(/\s+/).filter((w, i, all) => !all.slice(0, i + 1).every((x) => /^[A-Za-z_]\w*=/.test(x)));

  function suggested(output, command) {
    const head = words(command)[0] || "";
    if (head === "npm" || head === "pnpm") {
      const m = /(?:npm|pnpm)(?: ERR!| error|)\s+((?:npm|pnpm) run [\w:.-]+)/.exec(output);
      if (m) return m[1];
    }
    const own = /[Dd]id you mean[^\n`'"‘]*[`'"‘]([\w:./-]+)[`'"’]/.exec(output) || /maybe you meant "([\w:./-]+)"/.exec(output) || /[Dd]id you mean[:\s]+([\w:./-]+)\s*\??\s*$/m.exec(output);
    if (own) return replaceWord(command, own[1]);
    if (head === "git") {
      const sub = words(command)[1] || "";
      if (sub && output.includes("'" + sub + "'")) {
        const m = /^[ \t]+([a-z][\w-]*)[ \t]*$/m.exec(output);
        if (m) return replaceWord(command, m[1]);
      }
    }
    return null;
  }

  async function typo(output, command, code) {
    if (code !== 127 && !NOT_FOUND.test(output)) return null;
    const words = command.trim().split(/\s+/);
    let i = 0;
    while (i < words.length && /^[A-Za-z_]\w*=/.test(words[i])) i++;
    const word = words[i];
    if (!word || word.includes("/") || word.includes("\\") || !SAFE_WORD.test(word)) return null;
    if (!new RegExp("(^|\\W)" + word.replace(/[.+]/g, "\\$&") + "(\\W|$)").test(output)) return null;
    const name = closest(word, await loadPrograms());
    if (!name) return null;
    words[i] = name;
    return words.join(" ");
  }

  async function find(output, command, code) {
    const list = [];
    const port = portOf(output, command);
    if (port) list.push({ kind: "port", port, label: "Free port " + port + " and run again", icon: "stop" });
    const upstream = /^\s*(git push (?:--set-upstream|-u) [\w.-]+ [\w./-]+)\s*$/m.exec(output);
    if (upstream && words(command)[0] === "git" && words(command).includes("push")) list.push({ kind: "run", command: upstream[1], label: "Run " + upstream[1], icon: "play" });
    const fixed = suggested(output, command) || (await typo(output, command, code));
    if (fixed && fixed !== command) list.push({ kind: "run", command: fixed, label: "Did you mean " + fixed, icon: "play" });
    return list;
  }

  function show(card, list) {
    card.querySelector(".term-fixes")?.remove();
    if (!list.length) return;
    fixes.set(card, list);
    const row = document.createElement("div");
    row.className = "term-fixes";
    const label = document.createElement("span");
    label.className = "term-fixes-label";
    label.textContent = "Quick fix";
    row.append(label);
    list.forEach((f, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "term-fix";
      b.dataset.fix = String(i);
      b.title = f.kind === "port" ? "Stop the program that uses port " + f.port + ", then run the command again" : f.command;
      b.innerHTML = (window.Icons?.svg?.(f.icon, 12) || "") + "<span></span>";
      b.querySelector("span").textContent = f.label;
      row.append(b);
    });
    card.append(row);
    window.ui.termFollow?.(card);
  }

  async function freePort(card, fix) {
    const port = fix.port;
    let owners = [];
    try { owners = await invoke("port_owners", { port }); } catch (e) { toast(String(e?.message || e), "err", 6000); return false; }
    if (!owners.length) {
      toast("Cooper cannot see a program of yours on port " + port + ". It may run as another user or inside a container.", "info", 7000);
      return false;
    }
    const names = owners.map((o) => (o.name || "a program") + " (" + o.pid + ")" + (o.command ? ": " + o.command : "")).join("\n");
    const ok = await window.ui.confirm("Stop what uses port " + port + "?\n\n" + names, owners.length > 1 ? "Stop them" : "Stop it");
    if (!ok) return false;
    for (const o of owners) {
      try { await invoke("port_stop", { port, pid: o.pid }); } catch (e) { toast(String(e?.message || e), "err", 7000); return false; }
    }
    toast("Port " + port + " is free", "ok", 2500);
    return true;
  }

  async function apply(card, fix) {
    const cwd = card.dataset.cwd || undefined;
    if (fix.kind === "port") {
      if (!(await freePort(card, fix))) return;
      const command = card.dataset.command;
      if (command) window.app.runCommand?.(command, cwd ? { cwd } : undefined);
      return;
    }
    const risk = window.app.commandRisk?.(fix.command);
    if (risk && !(await window.ui.confirm("Run this command? Check it first: " + risk + ".\n\n" + fix.command, "Run it"))) return;
    window.app.runCommand?.(fix.command, cwd ? { cwd } : undefined);
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".term-fix");
    const card = b?.closest(".term-card");
    if (!card) return;
    e.preventDefault();
    const fix = fixes.get(card)?.[Number(b.dataset.fix)];
    if (!fix || b.disabled) return;
    b.disabled = true;
    apply(card, fix).finally(() => {
      b.disabled = false;
      if (document.activeElement === b || document.activeElement === document.body) document.getElementById("term-input")?.focus();
    });
  });

  document.addEventListener("cooper:term-card-end", async (e) => {
    const { card, command, code, stopped } = e.detail || {};
    if (!card || stopped || code == null || code === 0 || !command) return;
    const output = (card.querySelector(".term-card-body")?.innerText || "").slice(-20000);
    try { show(card, await find(output, command, code)); } catch (_) {}
  });

  window.app.termFix = { find, portOf, closest, distance, suggested, fixesOf: (card) => (fixes.get(card) || []).map((f) => ({ ...f })) };
})();
