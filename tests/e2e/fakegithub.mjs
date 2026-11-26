import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const GOOD_TOKEN = "ghp_cooperTestToken123";

export async function startFakeGitHub(root) {
  const store = path.join(root, "github-remotes");
  fs.mkdirSync(store, { recursive: true });
  const state = { user: { login: "cooper-test", name: "Cooper Test" }, repos: [], requests: [], gists: [], pulls: {}, reviews: [] };

  const bare = (name) => {
    const dir = path.join(store, name + ".git");
    spawnSync("git", ["init", "-q", "--bare", "-b", "main", dir]);
    return dir;
  };
  const repoJson = (name, priv, description, dir) => ({
    full_name: state.user.login + "/" + name,
    clone_url: dir,
    html_url: "https://github.com/" + state.user.login + "/" + name,
    private: priv,
    description,
  });

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      state.requests.push({ method: req.method, url: req.url, auth: req.headers.authorization || "" });
      const send = (code, value) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.headers.authorization !== "Bearer " + GOOD_TOKEN) return send(401, { message: "Bad credentials" });
      const url = new URL(req.url, "http://x");
      if (req.method === "GET" && url.pathname === "/user") return send(200, state.user);
      if (req.method === "GET" && url.pathname === "/user/repos") return send(200, url.searchParams.get("page") === "1" ? state.repos : []);
      if (req.method === "POST" && url.pathname === "/user/repos") {
        const input = JSON.parse(body || "{}");
        if (state.repos.some((r) => r.full_name.endsWith("/" + input.name))) {
          return send(422, { message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] });
        }
        const repo = repoJson(input.name, !!input.private, input.description || "", bare(input.name));
        state.repos.unshift(repo);
        return send(201, repo);
      }
      if (url.pathname === "/gists" && req.method === "GET") return send(200, url.searchParams.get("page") === "1" ? state.gists.map((g) => ({ ...g, files: Object.fromEntries(Object.keys(g.files).map((k) => [k, { filename: k }])) })) : []);
      if (url.pathname === "/gists" && req.method === "POST") {
        const input = JSON.parse(body || "{}");
        const g = { id: "g" + (state.gists.length + 1), description: input.description, public: !!input.public, html_url: "https://gist.github.com/g" + (state.gists.length + 1), updated_at: new Date().toISOString(), files: input.files };
        state.gists.push(g);
        return send(201, g);
      }
      const gm = /^\/gists\/(\w+)$/.exec(url.pathname);
      if (gm) {
        const g = state.gists.find((x) => x.id === gm[1]);
        if (!g) return send(404, { message: "Not Found" });
        if (req.method === "PATCH") { Object.assign(g.files, JSON.parse(body || "{}").files || {}); g.updated_at = new Date().toISOString(); }
        return send(200, { ...g, files: Object.fromEntries(Object.entries(g.files).map(([k, f]) => [k, { filename: k, content: f.content, truncated: false }])) });
      }
      const rm = /^\/repos\/([\w.-]+\/[\w.-]+)$/.exec(url.pathname);
      if (rm && req.method === "GET") return send(200, { full_name: rm[1], default_branch: state.defaultBranch || "main", html_url: "https://github.com/" + rm[1] });
      const pm = /^\/repos\/([\w.-]+\/[\w.-]+)\/pulls(?:\/(\d+))?(\/files|\/reviews)?$/.exec(url.pathname);
      if (pm && !pm[2] && req.method === "POST") {
        const input = JSON.parse(body || "{}");
        if (!input.title || !input.head || !input.base) return send(422, { message: "Validation Failed", errors: [{ message: "title, head and base are required" }] });
        const list = (state.pulls[pm[1]] = state.pulls[pm[1]] || []);
        const number = list.length + 1;
        const pull = { number, title: input.title, body: input.body || "", draft: !!input.draft, head: { ref: input.head }, base: { ref: input.base }, state: "open", html_url: "https://github.com/" + pm[1] + "/pull/" + number };
        list.push({ pull, files: [] });
        state.created = (state.created || []).concat({ repo: pm[1], ...input });
        return send(201, pull);
      }
      if (pm) {
        const list = state.pulls[pm[1]] || [];
        if (!pm[2] && req.method === "GET") return send(200, list.map((p) => p.pull));
        const hit = list.find((p) => String(p.pull.number) === pm[2]);
        if (!hit) return send(404, { message: "Not Found" });
        if (!pm[3] && req.method === "GET") return send(200, hit.pull);
        if (pm[3] === "/files" && req.method === "GET") return send(200, url.searchParams.get("page") === "1" ? hit.files : []);
        if (pm[3] === "/reviews" && req.method === "POST") {
          const input = JSON.parse(body || "{}");
          for (const c of input.comments || []) {
            const f = hit.files.find((x) => x.filename === c.path);
            if (!f) return send(422, { message: "Unprocessable Entity", errors: [{ message: "Path could not be resolved" }] });
          }
          state.reviews.push({ repo: pm[1], number: hit.pull.number, ...input });
          return send(200, { id: state.reviews.length, state: input.event === "APPROVE" ? "APPROVED" : input.event === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : "COMMENTED", html_url: hit.pull.html_url + "#pullrequestreview-" + state.reviews.length });
        }
      }
      send(404, { message: "Not Found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  return {
    url: "http://127.0.0.1:" + server.address().port,
    state,
    token: GOOD_TOKEN,
    addRepo(name, files = {}) {
      const dir = bare(name);
      const work = path.join(store, name + "-seed");
      fs.rmSync(work, { recursive: true, force: true });
      spawnSync("git", ["clone", "-q", dir, work]);
      for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(work, rel), text);
      spawnSync("git", ["-C", work, "add", "-A"]);
      spawnSync("git", ["-C", work, "-c", "user.name=Seed", "-c", "user.email=seed@cooper.invalid", "commit", "-q", "-m", "seed"]);
      spawnSync("git", ["-C", work, "push", "-q", "origin", "HEAD:main"]);
      fs.rmSync(work, { recursive: true, force: true });
      const repo = repoJson(name, false, "seeded", dir);
      state.repos.push(repo);
      return repo;
    },
    addPull(repo, pull, files) {
      (state.pulls[repo] = state.pulls[repo] || []).push({ pull: { html_url: "https://github.com/" + repo + "/pull/" + pull.number, state: "open", ...pull }, files });
    },
    close: () => new Promise((r) => server.close(r)),
  };
}
