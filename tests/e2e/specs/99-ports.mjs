import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { driver, pageHelpers } from "../realmouse.mjs";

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

async function until(t, fn, arg, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await t.page(fn, arg)) return true;
    await t.sleep(150);
  }
  return false;
}

function get(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 3000 }, (res) => {
      let body = "";
      res.on("data", (d) => { body += d; });
      res.on("end", () => resolve(body));
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}

function fakes(t, log, serverPort) {
  const bin = t.dir("ports-bin", {});
  const write = (name, body) => { t.write(path.join(bin, name), body); fs.chmodSync(path.join(bin, name), 0o755); };
  t.write(path.join(bin, "forward.cjs"), `const net = require("net");
const [, local, , remote] = process.argv[2].split(":");
net.createServer((c) => { const s = net.connect(Number(remote), "127.0.0.1"); c.pipe(s); s.pipe(c); c.on("error", () => {}); s.on("error", () => {}); }).listen(Number(local), "127.0.0.1");
`);
  write("ssh", `#!/bin/sh
host=""; fwd=""
while [ $# -gt 0 ]; do case "$1" in -o) shift 2;; -N|-t) shift;; -L) fwd="$2"; shift 2;; *) if [ -z "$host" ]; then host="$1"; shift; else break; fi;; esac; done
echo "ssh host=$host fwd=$fwd cmd=$*" >> ${JSON.stringify(log)}
if [ -n "$fwd" ]; then exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(bin, "forward.cjs"))} "$fwd"; fi
case "$*" in *"ss -ltnH"*) echo "LISTEN 0 511 *:${serverPort} *:*"; echo "LISTEN 0 128 0.0.0.0:22 0.0.0.0:*"; exit 0;; esac
exec sh -c "$*"
`);
  write("sshfs", `#!/bin/sh
src="\${1#*:}"; dst="$2"
rmdir "$dst" && ln -s "$src" "$dst"
`);
  for (const f of ["fusermount3", "fusermount"]) write(f, `#!/bin/sh
[ -L "$2" ] && rm "$2" && mkdir "$2"
exit 0
`);
  return bin;
}

export default [
  {
    name: "port forwarding over SSH with a real keyboard and mouse: Cooper lists the ports the server listens on, forwards the chosen one to a free local port, the page answers through it, the status bar counts it, and stopping or disconnecting ends it",
    async run(t) {
      if (process.platform === "win32") t.skip("Linux test");
      const server = http.createServer((req, res) => res.end("hello from the barn"));
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const serverPort = server.address().port;
      const log = path.join(t.dir("ports-log", {}), "calls.log");
      fs.writeFileSync(log, "");
      const bin = fakes(t, log, serverPort);
      const project = t.dir("ports-server", { "app.js": "require('http')\n" });
      try {
        await withEnv(t, bin, async () => {
          const d = driver(t);
          await t.page(pageHelpers);
          t.eq(await t.page(async (p) => { await app.remote.connectSsh("me@barn", p); return app.remote.active()?.kind; }, project, 30000), "ssh");

          await d.left('document.getElementById("status-remote")');
          t.ok(await until(t, () => [...document.querySelectorAll(".status-menu .menu-item")].some((x) => x.textContent === "Forward a port…")), "the SSH menu offers Forward a port");
          await d.left('[...document.querySelectorAll(".status-menu .menu-item")].find((x) => x.textContent === "Forward a port…")');
          t.ok(await until(t, (p) => { const i = document.getElementById("command-palette-input"); return !!i && i.offsetParent !== null && [...document.querySelectorAll("#command-palette-list .quick-item")].some((x) => x.textContent.includes("Port " + p)); }, serverPort, 20000), "the list shows the port the server listens on, and not ssh's port 22: " + await t.page(() => [...document.querySelectorAll("#command-palette-list .quick-item")].map((x) => x.textContent).join(" | ")));
          t.eq(await t.page(() => [...document.querySelectorAll("#command-palette-list .quick-item")].some((x) => /Port 22\b/.test(x.textContent))), false);
          await d.type(String(serverPort));
          await t.sleep(250);
          await d.key("Return");
          t.ok(await until(t, () => document.getElementById("custom-confirm-modal")?.style.display === "flex", null, 20000), "it says where the port is and offers to open it");
          const msg = await t.page(() => document.querySelector("#custom-confirm-modal .modal-body, #custom-confirm-message")?.textContent || document.getElementById("custom-confirm-modal").textContent);
          await d.left('document.getElementById("custom-confirm-cancel")');
          const list = await t.page(() => app.remote.ports());
          t.eq(list.length, 1, JSON.stringify(list));
          const f = list[0];
          t.eq([f.host, f.remote_port], ["me@barn", serverPort]);
          t.ok(f.local_port !== serverPort, "the server's port is taken on this computer, so a free one is used: " + f.local_port);
          t.ok(msg.includes("localhost:" + f.local_port) && msg.includes("was taken here"), msg);
          t.eq(await get(f.local_port), "hello from the barn", "the page answers through the forwarded port");
          t.ok(await until(t, () => /· 1 port$/.test(document.getElementById("status-remote").textContent)), "the status bar counts it");
          t.ok(/fwd=127\.0\.0\.1:\d+:localhost:\d+/.test(fs.readFileSync(log, "utf8")), "ssh was asked for a local forward");

          await t.page(() => { app.remote.managePorts(); return true; });
          t.ok(await until(t, () => document.getElementById("command-palette-input")?.offsetParent !== null), "Forwarded ports opens");
          await d.type("localhost");
          await d.key("Return");
          await t.sleep(300);
          await d.type("Stop");
          await d.key("Return");
          t.ok(await until(t, async () => (await app.remote.ports()).length === 0), "Stop forwarding ends it");
          t.eq(await get(f.local_port), null, "and the port is closed");

          const again = await t.page((p) => app.remote.forward(p).then((x) => x.local_port), serverPort, 30000);
          t.eq(await get(again), "hello from the barn");
          t.eq(await t.page((p) => app.remote.forward(p).then((x) => x.local_port), serverPort, 30000), again, "forwarding the same port twice reuses it");
          t.ok((await t.page(() => app.remote.forward(70000).then(() => "ok", (e) => e.message))).includes("between 1 and 65535"));
          await t.page(() => app.remote.disconnect().then(() => true));
          t.eq(await t.page(() => app.remote.ports().then((l) => l.length)), 0, "disconnecting stops its forwards");
          t.eq(await get(again), null);
          t.ok((await t.page(() => app.remote.forward(3000).then(() => "ok", (e) => e.message))).includes("works on a folder opened over SSH"), "without SSH it explains why");
        });
      } finally {
        server.close();
      }
    },
  },
];
