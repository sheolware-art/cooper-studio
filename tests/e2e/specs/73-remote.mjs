import fs from "node:fs";
import path from "node:path";

async function withEnv(t, bin, fn) {
  const saved = process.env.PATH;
  const rc = path.join(path.dirname(t.downloads), "home", ".bashrc");
  const rcText = fs.readFileSync(rc, "utf8");
  process.env.PATH = bin + path.delimiter + saved;
  fs.writeFileSync(rc, rcText + "export PATH=" + JSON.stringify(bin) + ":$PATH\n");
  await t.app.stop();
  await t.app.start();
  try { return await fn(); } finally {
    process.env.PATH = saved;
    fs.writeFileSync(rc, rcText);
    await t.app.stop();
    await t.app.start();
  }
}

function fakes(t, log) {
  const bin = t.dir("remote-bin", {});
  const write = (name, body) => { t.write(path.join(bin, name), body); fs.chmodSync(path.join(bin, name), 0o755); };
  write("ssh", `#!/bin/sh
host=""; tty=""
while [ $# -gt 0 ]; do case "$1" in -o) shift 2;; -t) tty=1; shift;; *) if [ -z "$host" ]; then host="$1"; shift; else break; fi;; esac; done
echo "ssh host=$host tty=$tty cmd=$*" >> ${JSON.stringify(log)}
if [ -n "$tty" ]; then echo "remote shell on $host"; exec sh; fi
exec sh -c "$*"
`);
  write("sshfs", `#!/bin/sh
echo "sshfs $*" >> ${JSON.stringify(log)}
src="\${1#*:}"; dst="$2"
rmdir "$dst" && ln -s "$src" "$dst"
`);
  for (const f of ["fusermount3", "fusermount"]) write(f, `#!/bin/sh
echo "${f} $*" >> ${JSON.stringify(log)}
[ -L "$2" ] && rm "$2" && mkdir "$2"
exit 0
`);
  return bin;
}

export default [
  {
    name: "without sshfs, opening a folder over SSH explains how to install it",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      if (t.has("sshfs")) t.skip("sshfs is installed here");
      const r = await t.page(async () => {
        try { await app.remote.connectSsh("me@barn", "/srv/app"); return "connected"; } catch (e) { return String(e?.message || e); }
      }, null, 20000);
      t.ok(/needs sshfs/.test(r) && /apt install sshfs/.test(r) && /pacman -S sshfs/.test(r), r);
    },
  },
  {
    name: "a folder over SSH opens through sshfs, and the assistant's commands, Run and new terminals go to the server until it is disconnected",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const log = path.join(t.dir("remote-log", {}), "calls.log");
      fs.writeFileSync(log, "");
      const bin = fakes(t, log);
      const server = t.dir("remote-server", { "hello.txt": "hello from the server\n", "src/app.py": "print('remote app')\n" });
      const r = await withEnv(t, bin, () => t.page(async ({ server }) => {
        const out = {};
        try {
          const target = await app.remote.connectSsh("me@barn", server);
          out.target = { kind: target.kind, name: target.name, remote: target.remote_root, mountIsRoot: app.explorer.root() === target.local_root };
          await __t.until(() => [...document.querySelectorAll("#panel-explorer [data-path]")].some((x) => x.dataset.path.endsWith("/hello.txt")), 10000).catch(() => {});
          out.tree = [...document.querySelectorAll("#panel-explorer [data-path]")].some((x) => x.dataset.path.endsWith("/hello.txt"));
          out.status = document.getElementById("status-remote").textContent;
          const plan = await app.aiTools.plan("run_command", { command: "pwd && cat ../hello.txt", cwd: "src" });
          const res = await app.aiTools.execute("run_command", { command: "pwd && cat ../hello.txt", cwd: "src" }, plan, {});
          out.ai = res.text;
          const s = await app.runCommandSession("cat " + JSON.stringify(target.local_root + "/hello.txt"), { cwd: target.local_root });
          await __t.until(() => !s.running, 15000);
          out.run = !!(await __t.until(() => [...s.pane.querySelectorAll(".term-card")].some((c) => c.textContent.includes("hello from the server")), 5000).catch(() => false));
          if (!out.run) out.runPane = { text: s.pane.textContent.slice(-400), cards: s.pane.querySelectorAll(".term-card").length, live: !!s.pt?.live, running: s.running, html: s.pane.innerHTML.slice(0, 300) };
          out.runTab = s.title;
          app.newTerminal?.();
          await __t.sleep(1500);
          await app.remote.disconnect();
          out.after = { active: app.remote.active(), status: getComputedStyle(document.getElementById("status-remote")).display, root: app.explorer.root() };
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, { server }, 60000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.target, { kind: "ssh", name: "me@barn", remote: server, mountIsRoot: true });
      t.eq(r.tree, true);
      t.eq(r.status, "SSH: me@barn");
      t.ok(r.ai.includes(path.join(server, "src")) && r.ai.includes("hello from the server"), r.ai);
      t.eq(r.run, true, JSON.stringify(r.runPane));
      t.eq(r.runTab, "run on me@barn");
      t.eq(r.after, { active: null, status: "none", root: null });
      const calls = fs.readFileSync(log, "utf8");
      t.ok(/^sshfs me@barn:\S+ \S+ -o reconnect/m.test(calls), calls);
      t.ok(calls.includes("cmd=bash -lc 'cd " + path.join(server, "src") + " && pwd && cat ../hello.txt'"), calls);
      t.ok(/ssh host=me@barn tty=1 cmd=cd \S+ && exec "\$SHELL" -l/.test(calls), calls);
      t.ok(/fusermount3? -u /.test(calls), calls);
    },
  },
  {
    name: "a running container with the project shared opens, and commands run inside it in the shared folder",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const log = path.join(t.dir("docker-log", {}), "calls.log");
      fs.writeFileSync(log, "");
      const project = t.dir("docker-project", { "main.go": "package main\n" });
      const bin = t.dir("docker-bin", {});
      t.write(path.join(bin, "docker"), `#!/bin/sh
echo "docker $*" >> ${JSON.stringify(log)}
case "$1" in
  ps) echo barn-dev; exit 0;;
  inspect) [ "$4" = "barn-dev" ] || exit 1; echo '[{"Type":"bind","Source":${JSON.stringify(project)},"Destination":"/workspace"},{"Type":"bind","Source":"/var/run/docker.sock","Destination":"/var/run/docker.sock"}]'; exit 0;;
  exec) shift; [ "$1" = "-it" ] && shift; shift; dir="$1"; shift; shift; shift; shift; line="$*"
    real=$(printf '%s' "$dir" | sed "s#^/workspace#${project}#"); line=$(printf '%s' "$line" | sed "s#/workspace#${project}#g")
    cd "$real" && exec sh -c "echo inside-container; $line";;
esac
exit 1
`);
      fs.chmodSync(path.join(bin, "docker"), 0o755);
      const r = await withEnv(t, bin, () => t.page(async () => {
        const out = {};
        try {
          out.list = await app.remote.containers("docker");
          const target = await app.remote.connectContainer("barn-dev", "docker");
          out.target = { kind: target.kind, local: target.local_root, remote: target.remote_root, root: app.explorer.root() };
          out.status = document.getElementById("status-remote").textContent;
          const res = await app.aiTools.execute("run_command", { command: "ls" }, await app.aiTools.plan("run_command", { command: "ls" }), {});
          out.ai = res.text;
          try { await app.remote.connectContainer("nope", "docker"); } catch (e) { out.missing = String(e.message); }
          await app.remote.disconnect();
        } catch (e) { out.error = String(e?.message || e); }
        return out;
      }, null, 60000));
      t.eq(r.error, undefined, JSON.stringify(r));
      t.eq(r.list, ["barn-dev"]);
      t.eq(r.target, { kind: "docker", local: project, remote: "/workspace", root: project });
      t.eq(r.status, "Container: barn-dev");
      t.ok(/inside-container/.test(r.ai) && /main\.go/.test(r.ai), r.ai);
      t.ok(/no running container called nope/.test(r.missing), r.missing);
      const calls = fs.readFileSync(log, "utf8");
      t.ok(calls.includes("docker exec -w /workspace barn-dev sh -lc ls"), calls);
    },
  },
];
