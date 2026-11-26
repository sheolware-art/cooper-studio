(function () {
  "use strict";

  window.app = window.app || {};

  const TA = () => window.__TAURI__;
  const invoke = (cmd, args) => TA().core.invoke(cmd, args);
  const ex = () => window.app.explorer;
  const fsx = () => window.app.fsx;
  const toast = (m, t, ms) => window.ui?.toast?.(m, t, ms);
  const errText = (e) => String(e?.message || e || "Something went wrong").trim();
  const isWin = /windows/i.test(navigator.userAgent);
  const RECENT = "cooper.remote.recent";

  const state = { current: null, busy: false };
  const LABEL = { ssh: "SSH", docker: "Container", wsl: "WSL" };

  async function which(names) {
    return invoke("lsp_which", { names, check: [] }).catch(() => ({}));
  }

  async function run(program, args, timeout = 60) {
    return invoke("proc_run", { program, args, cwd: "", timeout });
  }

  function under(path, root) {
    const a = String(path || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const b = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
    return !!b && (a === b || a.startsWith(b + "/"));
  }

  function remember(entry) {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(RECENT) || "[]"); } catch (_) {}
    list = [entry, ...list.filter((x) => !(x.kind === entry.kind && x.name === entry.name && x.path === entry.path))].slice(0, 8);
    try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch (_) {}
  }

  async function use(target, open) {
    await invoke("remote_set", { target: { engine: "", ...target } });
    state.current = { engine: "", ...target };
    if (open && !under(ex()?.root?.(), target.local_root)) await window.app.openFolder(open);
    paint();
    return state.current;
  }

  async function connectSsh(host, path) {
    host = String(host || "").trim();
    path = String(path || "").trim() || "~";
    if (!/^[\w.-]+(@[\w.-]+)?$/.test(host) && !/^[\w.-]+@[\w.-]+$/.test(host)) throw new Error("Give the server as user@host or a name from your ~/.ssh/config");
    const found = await which(["ssh", "sshfs"]);
    if (!found.ssh) throw new Error("ssh was not found on this computer");
    if (!found.sshfs) throw new Error("Cooper needs sshfs to show the remote files. Install it (Debian/Ubuntu: sudo apt install sshfs · Fedora: sudo dnf install fuse-sshfs · Arch: sudo pacman -S sshfs · macOS: brew install macfuse sshfs) and connect again.");
    const probe = await run(found.ssh, ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, "cd " + (path === "~" ? "~" : "'" + path.replace(/'/g, "'\\''") + "'") + " && pwd"], 30);
    if (probe.code !== 0) throw new Error("Could not reach " + host + " over SSH: " + (probe.stderr || probe.stdout).trim().split("\n").pop() + " · Cooper uses your SSH keys (ssh-agent); passwords cannot be typed here");
    const remotePath = probe.stdout.trim().split("\n").pop();
    const mount = await invoke("remote_mount_dir", { name: host + "-" + (remotePath.split("/").filter(Boolean).pop() || "root") });
    const entries = await fsx().readDir(mount).catch(() => []);
    if (!entries.length) {
      const r = await run(found.sshfs, [host + ":" + remotePath, mount, "-o", "reconnect,ServerAliveInterval=15,ServerAliveCountMax=3,BatchMode=yes"], 60);
      if (r.code !== 0) throw new Error("sshfs could not show " + host + ":" + remotePath + ": " + (r.stderr || r.stdout).trim().split("\n").pop());
    }
    remember({ kind: "ssh", name: host, path: remotePath });
    return use({ kind: "ssh", name: host, local_root: mount, remote_root: remotePath }, mount);
  }

  async function engine(preferred) {
    const found = await which(["docker", "podman"]);
    const e = preferred || (found.docker ? "docker" : found.podman ? "podman" : "");
    if (!e || !found[e]) throw new Error("Neither docker nor podman was found on this computer");
    return e;
  }

  async function containers(preferred) {
    const e = await engine(preferred).catch(() => "");
    if (!e) return [];
    const r = await run(e, ["ps", "--format", "{{.Names}}"], 20).catch(() => null);
    return r?.code === 0 ? r.stdout.split("\n").map((x) => x.trim()).filter(Boolean) : [];
  }

  async function connectContainer(name, preferred) {
    name = String(name || "").trim();
    if (!/^[\w.-]+$/.test(name)) throw new Error("Give the container's name or id");
    const e = await engine(preferred);
    const r = await run(e, ["inspect", "-f", "{{json .Mounts}}", name], 20);
    if (r.code !== 0) throw new Error("There is no running container called " + name + " (" + e + ")");
    let mounts = [];
    try { mounts = JSON.parse(r.stdout.trim() || "[]") || []; } catch (_) {}
    const binds = mounts.filter((m) => (m.Type === "bind" || !m.Type) && m.Source && m.Destination && !/docker\.sock|^\/(proc|sys|dev|etc|run)\b/.test(m.Destination + m.Source));
    const root = ex()?.root?.();
    const pick = binds.find((m) => root && (under(root, m.Source) || under(m.Source, root))) || binds[0];
    if (!pick) throw new Error(name + " has no project folder shared with this computer. Start it with the project mounted (for example docker run -v \"$PWD\":/workspace …) and connect again.");
    remember({ kind: "docker", name, path: pick.Destination, engine: e });
    return use({ kind: "docker", name, local_root: pick.Source, remote_root: pick.Destination, engine: e }, pick.Source);
  }

  async function connectWsl(distro, path) {
    if (!isWin) throw new Error("WSL folders can be opened on Windows only");
    distro = String(distro || "").trim();
    path = String(path || "").trim();
    if (!/^[\w.-]+$/.test(distro) || !path.startsWith("/")) throw new Error("Give the distro and a folder, for example Ubuntu:/home/me/project");
    const local = "\\\\wsl.localhost\\" + distro + path.replace(/\//g, "\\");
    if (!(await fsx().exists(local).catch(() => false))) throw new Error(local + " was not found; check the distro name and the folder");
    remember({ kind: "wsl", name: distro, path });
    return use({ kind: "wsl", name: distro, local_root: local, remote_root: path }, local);
  }

  let forwarded = [];

  async function ports() {
    forwarded = await invoke("ports_list").catch(() => []);
    paint();
    return forwarded;
  }

  function sshHost() {
    const t = state.current;
    if (!t || t.kind !== "ssh") throw new Error("Port forwarding works on a folder opened over SSH. For a container, publish the port when you start it (docker run -p 3000:3000 …).");
    return t.name;
  }

  async function forward(remotePort, localPort) {
    const host = sshHost();
    const port = Number(remotePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Give a port number between 1 and 65535");
    const f = await invoke("ports_forward", { host, remotePort: port, localPort: localPort ? Number(localPort) : null });
    await ports();
    return f;
  }

  async function unforward(id) {
    const ok = await invoke("ports_stop", { id });
    await ports();
    return ok;
  }

  async function listening() {
    return invoke("ports_listening", { host: sshHost() }).catch(() => []);
  }

  async function askForward() {
    try {
      const host = sshHost();
      const busy = new Set(forwarded.filter((f) => f.host === host).map((f) => f.remote_port));
      const found = (await listening()).filter((p) => !busy.has(p));
      let port = null;
      if (found.length) {
        const pick = await window.ui.pick("Ports listening on " + host, [...found.map((p) => ({ label: "Port " + p, value: p })), { label: "Another port…", value: 0 }]);
        if (!pick) return null;
        port = pick.value || null;
      }
      if (!port) {
        const v = await window.ui.prompt("Port on " + host + " to open on this computer:", "3000", "Forward");
        if (!v) return null;
        port = Number(String(v).trim());
      }
      const f = await forward(port);
      const same = f.local_port === f.remote_port;
      if (await window.ui.confirm("Port " + f.remote_port + " on " + host + " is now " + f.url + (same ? "" : " (" + f.remote_port + " was taken here)") + ". Open it in the browser?", "Open")) await invoke("ports_open", { port: f.local_port }).catch(() => {});
      return f;
    } catch (e) { toast(errText(e), "err", 9000); return null; }
  }

  async function managePorts() {
    const list = await ports();
    if (!list.length) return askForward();
    const pick = await window.ui.pick("Forwarded ports", [
      ...list.map((f) => ({ label: f.url + "  ←  " + f.host + ":" + f.remote_port, value: f })),
      { label: "Forward another port…", value: null },
    ]);
    if (!pick) return;
    if (!pick.value) return askForward();
    const f = pick.value;
    const what = await window.ui.pick(f.url, [{ label: "Open in the browser", value: "open" }, { label: "Copy the address", value: "copy" }, { label: "Stop forwarding", value: "stop" }]);
    if (what?.value === "open") await invoke("ports_open", { port: f.local_port }).catch((e) => toast(errText(e), "err"));
    if (what?.value === "copy") { try { await navigator.clipboard.writeText(f.url); toast("Copied " + f.url, "info", 2000); } catch (_) {} }
    if (what?.value === "stop") { await unforward(f.id); toast("Stopped forwarding port " + f.remote_port, "info", 3000); }
  }

  async function disconnect(opts = {}) {
    const t = state.current;
    if (!t) return false;
    for (const f of await invoke("ports_list").catch(() => [])) if (f.host === t.name) await invoke("ports_stop", { id: f.id }).catch(() => {});
    forwarded = [];
    state.current = null;
    await invoke("remote_set", { target: null }).catch(() => {});
    if (t.kind === "ssh") {
      if (!opts.keepFolder && under(ex()?.root?.(), t.local_root)) await window.app.closeFolder?.();
      const found = await which(["fusermount3", "fusermount", "umount"]);
      const tool = found.fusermount3 ? [found.fusermount3, ["-u", t.local_root]] : found.fusermount ? [found.fusermount, ["-u", t.local_root]] : found.umount ? [found.umount, [t.local_root]] : null;
      if (tool) await run(tool[0], tool[1], 20).catch(() => {});
    }
    paint();
    return true;
  }

  function paint() {
    const box = document.getElementById("status-remote");
    if (!box) return;
    const t = state.current;
    box.style.display = t ? "" : "none";
    const n = t ? forwarded.filter((f) => f.host === t.name).length : 0;
    box.textContent = t ? LABEL[t.kind] + ": " + t.name + (n ? " · " + n + " port" + (n === 1 ? "" : "s") : "") : "";
    box.title = t ? "Commands and new terminals run on " + t.name + " in " + t.remote_root + " · click for options" : "";
  }

  function menu(anchor) {
    const t = state.current;
    if (!t) return;
    window.app.statusMenu?.(anchor, LABEL[t.kind] + ": " + t.name, [
      { label: "New terminal on " + t.name, run: () => window.app.newTerminal?.() },
      ...(t.kind === "ssh" ? [{ label: "Forward a port…", run: () => askForward() }, { label: "Forwarded ports (" + forwarded.filter((f) => f.host === t.name).length + ")…", run: () => managePorts() }] : []),
      { label: "Disconnect", run: () => disconnect().then(() => toast("Disconnected from " + t.name, "info", 3000)) },
    ], "above");
  }

  async function ask(kind) {
    try {
      if (kind === "ssh") {
        const v = await window.ui.prompt("SSH: user@host:/path/to/project (your SSH keys are used)", recentFor("ssh"), "Connect");
        if (!v) return;
        const m = /^([^:\s]+)(?::(.*))?$/.exec(v.trim());
        if (!m) throw new Error("Write it like user@host:/home/user/project");
        await connectSsh(m[1], m[2] || "~");
      } else if (kind === "docker") {
        const list = await containers();
        const v = await window.ui.prompt("Running container" + (list.length ? " (" + list.slice(0, 6).join(", ") + ")" : ""), list[0] || "", "Open");
        if (!v) return;
        await connectContainer(v);
      } else if (kind === "wsl") {
        const v = await window.ui.prompt("WSL: Distro:/path/to/project", recentFor("wsl") || "Ubuntu:/home/", "Open");
        if (!v) return;
        const i = v.indexOf(":");
        await connectWsl(v.slice(0, i), v.slice(i + 1));
      }
      const t = state.current;
      if (t) toast("Connected to " + t.name + " · new terminals, Run and the assistant's commands work there", "ok", 6000);
    } catch (e) { toast(errText(e), "err", 10000); }
  }

  function recentFor(kind) {
    try {
      const x = JSON.parse(localStorage.getItem(RECENT) || "[]").find((r) => r.kind === kind);
      return x ? x.name + ":" + x.path : "";
    } catch (_) { return ""; }
  }

  window.app.remote = {
    active: () => state.current, connectSsh, connectContainer, connectWsl, disconnect, containers, ask,
    forward, unforward, ports, listening, askForward, managePorts,
    recent: () => { try { return JSON.parse(localStorage.getItem(RECENT) || "[]"); } catch (_) { return []; } },
  };

  const wire = () => {
    const box = document.getElementById("status-remote");
    box?.addEventListener("click", (e) => menu(e.currentTarget));
    invoke("remote_get").then((t) => { if (t) { state.current = t; paint(); } }).catch(() => {});
    document.addEventListener("cooper:folder-changed", (e) => {
      const t = state.current;
      if (t && !under(e.detail?.root, t.local_root)) disconnect({ keepFolder: true });
    });
    for (const [id, title, run, show] of [
      ["remote.ssh", "Open a folder over SSH…", () => ask("ssh"), true],
      ["remote.container", "Open a running container…", () => ask("docker"), true],
      ["remote.wsl", "Open a WSL folder…", () => ask("wsl"), isWin],
      ["remote.disconnect", "Disconnect", () => disconnect(), true],
      ["remote.forwardPort", "Forward a port from the server…", () => askForward(), true],
      ["remote.ports", "Forwarded ports…", () => managePorts(), true],
    ]) if (show) window.app.commands?.register?.({ id, cat: "Remote", title, run });
  };
  if (window.editor && window.monaco) setTimeout(wire, 0);
  else document.addEventListener("cooper:editor-ready", () => setTimeout(wire, 0), { once: true });
})();
