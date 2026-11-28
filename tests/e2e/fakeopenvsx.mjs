import http from "node:http";
import crypto from "node:crypto";

export async function startFakeOpenVsx() {
  const state = { extensions: new Map(), requests: [], badSha: new Set() };
  let base = "";
  const key = (e) => e.namespace + "." + e.name;
  const files = (e) => {
    const at = `${base}/api/${e.namespace}/${e.name}/${e.version}/file/`;
    return { download: at + key(e) + "-" + e.version + ".vsix", manifest: at + "package.json", sha256: at + key(e) + "-" + e.version + ".sha256" };
  };
  const meta = (e) => ({
    namespace: e.namespace, name: e.name, version: e.version, displayName: e.displayName, description: e.description || "",
    namespaceDisplayName: e.publisher || e.namespace, verified: !!e.verified, deprecated: !!e.deprecated, license: e.license || "MIT",
    categories: e.categories || [], downloadCount: e.downloads || 0, averageRating: e.rating ?? null,
    downloadSizes: { universal: e.vsix.length }, files: files(e),
  });

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    state.requests.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams) });
    const send = (code, body, type = "application/json", extra = {}) => {
      const b = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
      res.writeHead(code, { "content-type": type, "content-length": b.length, ...extra });
      res.end(req.method === "HEAD" ? undefined : b);
    };
    if (u.pathname === "/api/-/search") {
      const q = (u.searchParams.get("query") || "").toLowerCase();
      const cat = u.searchParams.get("category") || "";
      const size = Number(u.searchParams.get("size")) || 20;
      const offset = Number(u.searchParams.get("offset")) || 0;
      const all = [...state.extensions.values()].filter((e) => (!q || (key(e) + " " + e.displayName + " " + (e.description || "")).toLowerCase().includes(q)) && (!cat || (e.categories || []).includes(cat)));
      const page = all.slice(offset, offset + size).map((e) => ({ namespace: e.namespace, name: e.name, version: e.version, displayName: e.displayName, description: e.description || "", downloadCount: e.downloads || 0, averageRating: e.rating ?? null, verified: !!e.verified, deprecated: !!e.deprecated, files: { download: files(e).download } }));
      return send(200, { offset, totalSize: all.length, extensions: page });
    }
    const m = /^\/api\/([^/]+)\/([^/]+)(?:\/([^/]+))?(?:\/file\/(.+))?$/.exec(u.pathname);
    const e = m && state.extensions.get(m[1] + "." + m[2]);
    if (!e) return send(404, { error: "Extension not found: " + (m ? m[1] + "." + m[2] : u.pathname) });
    if (m[3] && m[3] !== "latest" && m[3] !== e.version) return send(404, { error: "Extension not found: " + key(e) + " " + m[3] });
    if (!m[4]) return send(200, meta(e));
    const file = decodeURIComponent(m[4]);
    if (file === "package.json") return send(200, e.packageJson);
    if (file.endsWith(".sha256")) return send(200, state.badSha.has(key(e)) ? "0".repeat(64) : crypto.createHash("sha256").update(e.vsix).digest("hex") + "  " + key(e) + "-" + e.version + ".vsix\n", "text/plain");
    if (file.endsWith(".vsix")) {
      const r = /bytes=(\d+)-/.exec(req.headers.range || "");
      const start = r ? Number(r[1]) : 0;
      if (start > 0) return send(206, e.vsix.subarray(start), "application/octet-stream", { "content-range": `bytes ${start}-${e.vsix.length - 1}/${e.vsix.length}` });
      return send(200, e.vsix, "application/octet-stream");
    }
    return send(404, { error: "no such file" });
  });
  server.unref();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + server.address().port;
  return {
    url: base,
    state,
    add(e) { state.extensions.set(key(e), e); },
    reset() { state.extensions.clear(); state.requests.length = 0; state.badSha.clear(); },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
