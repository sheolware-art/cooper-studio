import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const GOOD_TOKEN = "ghp_cooperTestToken123";

export async function startFakeGitHub(root) {
  const store = path.join(root, "github-remotes");
  fs.mkdirSync(store, { recursive: true });
  const state = { user: { login: "cooper-test", name: "Cooper Test" }, repos: [], requests: [], gists: [], pulls: {}, reviews: [], checks: {}, statuses: {}, logs: {}, comments: {}, threads: {}, bares: {}, calls: [], repoInfo: {} };
  const headSha = (repo, ref) => {
    const bareDir = state.bares[repo];
    if (!bareDir) return "0".repeat(40);
    const r = spawnSync("git", ["--git-dir", bareDir, "rev-parse", ref], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : "0".repeat(40);
  };
  const talk = (repo, number) => {
    const key = repo + "#" + number;
    return (state.comments[key] = state.comments[key] || { review_comments: [], comments: [], reviews: [] });
  };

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
      state.requests.push({ method: req.method, url: req.url, auth: req.headers.authorization || "", host: req.headers.host || "" });
      const send = (code, value) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(value === undefined ? "" : JSON.stringify(value));
      };
      const blob = /^\/blob\/logs\/(\d+)$/.exec(req.url);
      if (blob) {
        state.blobAuth = (state.blobAuth || []).concat(req.headers.authorization || "");
        res.writeHead(200, { "content-type": "text/plain" });
        res.end(state.logs[blob[1]] || "");
        return;
      }
      if (req.headers.authorization !== "Bearer " + GOOD_TOKEN) return send(401, { message: "Bad credentials" });
      const url = new URL(req.url, "http://x");
      if (req.method === "POST" && url.pathname === "/graphql") {
        const input = JSON.parse(body || "{}");
        const q = String(input.query || "");
        const v = input.variables || {};
        state.calls.push({ graphql: q.match(/(reviewThreads|resolveReviewThread|markPullRequestReadyForReview)/)?.[1] || "other", variables: v });
        if (/resolveReviewThread/.test(q)) {
          for (const list of Object.values(state.threads)) for (const t of list) if (t.id === v.id) t.isResolved = true;
          return send(200, { data: { resolveReviewThread: { thread: { id: v.id, isResolved: true } } } });
        }
        if (/markPullRequestReadyForReview/.test(q)) {
          for (const list of Object.values(state.pulls)) for (const p of list) if (p.pull.node_id === v.id) { p.pull.draft = false; p.pull.mergeable_state = p.pull.after_ready || "clean"; }
          return send(200, { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } });
        }
        if (/reviewThreads/.test(q)) {
          const nodes = (state.threads[v.owner + "/" + v.name + "#" + v.number] || []).map((t) => ({ id: t.id, isResolved: !!t.isResolved, comments: { nodes: [{ databaseId: t.comment }] } }));
          return send(200, { data: { repository: { pullRequest: { reviewThreads: { nodes } } } } });
        }
        return send(200, { errors: [{ message: "Unknown query" }] });
      }
      const cm = /^\/repos\/([\w.-]+\/[\w.-]+)\/commits\/(\w+)\/(check-runs|status)$/.exec(url.pathname);
      if (cm && req.method === "GET") {
        if (cm[3] === "check-runs") { const list = state.checks[cm[2]] || []; return send(200, { total_count: list.length, check_runs: list }); }
        const list = state.statuses[cm[2]] || [];
        return send(200, { state: list.some((x) => x.state === "failure") ? "failure" : list.some((x) => x.state === "pending") ? "pending" : "success", statuses: list });
      }
      const jm = /^\/repos\/([\w.-]+\/[\w.-]+)\/actions\/jobs\/(\d+)\/logs$/.exec(url.pathname);
      if (jm && req.method === "GET") {
        if (!(jm[2] in state.logs)) return send(404, { message: "Not Found" });
        res.writeHead(302, { location: "http://localhost:" + server.address().port + "/blob/logs/" + jm[2] });
        res.end();
        return;
      }
      const rr = /^\/repos\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)\/rerun-failed-jobs$/.exec(url.pathname);
      if (rr && req.method === "POST") { state.calls.push({ rerun: Number(rr[2]) }); return send(201, {}); }
      const dm = /^\/repos\/([\w.-]+\/[\w.-]+)\/git\/refs\/heads\/(.+)$/.exec(url.pathname);
      if (dm && req.method === "DELETE") {
        state.calls.push({ deleteBranch: dm[2] });
        if (state.bares[dm[1]]) spawnSync("git", ["--git-dir", state.bares[dm[1]], "update-ref", "-d", "refs/heads/" + dm[2]]);
        return send(204);
      }
      const im = /^\/repos\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/comments$/.exec(url.pathname);
      if (im) {
        const box = talk(im[1], im[2]);
        if (req.method === "GET") return send(200, box.comments);
        if (req.method === "POST") {
          const c = { id: 9000 + box.comments.length, body: JSON.parse(body || "{}").body || "", user: { login: state.user.login }, created_at: new Date().toISOString(), html_url: "https://github.com/" + im[1] + "/pull/" + im[2] + "#issuecomment" };
          box.comments.push(c);
          return send(201, c);
        }
      }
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
      if (rm && req.method === "GET") return send(200, { full_name: rm[1], default_branch: state.defaultBranch || "main", html_url: "https://github.com/" + rm[1], allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: true, ...(state.repoInfo[rm[1]] || {}) });
      const pm = /^\/repos\/([\w.-]+\/[\w.-]+)\/pulls(?:\/(\d+))?(\/files|\/reviews|\/comments|\/merge|\/update-branch|\/comments\/\d+\/replies)?$/.exec(url.pathname);
      if (pm && !pm[2] && req.method === "POST") {
        const input = JSON.parse(body || "{}");
        if (!input.title || !input.head || !input.base) return send(422, { message: "Validation Failed", errors: [{ message: "title, head and base are required" }] });
        const list = (state.pulls[pm[1]] = state.pulls[pm[1]] || []);
        const number = list.length + 1;
        const pull = { number, node_id: "PR_" + number, title: input.title, body: input.body || "", draft: !!input.draft, head: { ref: input.head, sha: headSha(pm[1], input.head) }, base: { ref: input.base }, state: "open", merged: false, mergeable: true, mergeable_state: input.draft ? "draft" : "clean", html_url: "https://github.com/" + pm[1] + "/pull/" + number, user: { login: state.user.login } };
        list.push({ pull, files: [] });
        state.created = (state.created || []).concat({ repo: pm[1], ...input });
        return send(201, pull);
      }
      if (pm) {
        const list = state.pulls[pm[1]] || [];
        if (!pm[2] && req.method === "GET") {
          const head = url.searchParams.get("head");
          const want = url.searchParams.get("state") || "open";
          return send(200, list.map((p) => p.pull).filter((p) => (want === "all" || p.state === want) && (!head || state.user.login + ":" + p.head.ref === head || head.endsWith(":" + p.head.ref))));
        }
        const hit = list.find((p) => String(p.pull.number) === pm[2]);
        if (!hit) return send(404, { message: "Not Found" });
        if (!pm[3] && req.method === "GET") {
          if (state.bares[pm[1]] && hit.pull.state === "open") hit.pull.head.sha = headSha(pm[1], hit.pull.head.ref);
          return send(200, hit.pull);
        }
        if (pm[3] === "/comments" && req.method === "GET") return send(200, talk(pm[1], pm[2]).review_comments);
        if (pm[3] === "/reviews" && req.method === "GET") return send(200, talk(pm[1], pm[2]).reviews);
        if (pm[3] && pm[3].endsWith("/replies") && req.method === "POST") {
          const box = talk(pm[1], pm[2]);
          const to = Number(pm[3].split("/")[2]);
          const c = { id: 7000 + box.review_comments.length, in_reply_to_id: to, body: JSON.parse(body || "{}").body || "", user: { login: state.user.login }, path: box.review_comments.find((x) => x.id === to)?.path, created_at: new Date().toISOString() };
          box.review_comments.push(c);
          state.calls.push({ reply: to, body: c.body });
          return send(201, c);
        }
        if (pm[3] === "/update-branch" && req.method === "PUT") {
          state.calls.push({ updateBranch: hit.pull.number });
          hit.pull.mergeable_state = "clean";
          return send(202, { message: "Updating pull request branch." });
        }
        if (pm[3] === "/merge" && req.method === "PUT") {
          const input = JSON.parse(body || "{}");
          if (hit.pull.mergeable === false || hit.pull.draft) return send(405, { message: "Pull Request is not mergeable" });
          state.calls.push({ merge: hit.pull.number, method: input.merge_method, sha: input.sha || "" });
          const bareDir = state.bares[pm[1]];
          if (bareDir) spawnSync("git", ["--git-dir", bareDir, "update-ref", "refs/heads/" + hit.pull.base.ref, headSha(pm[1], hit.pull.head.ref)]);
          Object.assign(hit.pull, { state: "closed", merged: true, mergeable_state: "unknown" });
          return send(200, { merged: true, message: "Pull Request successfully merged", sha: headSha(pm[1], hit.pull.base.ref) });
        }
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
    linkBare(repo, dir) { state.bares[repo] = dir; },
    pull(repo, number) { return (state.pulls[repo] || []).find((p) => p.pull.number === number)?.pull; },
    setChecks(sha, runs) { state.checks[sha] = runs; },
    setLog(id, text) { state.logs[String(id)] = text; },
    talk,
    addThread(repo, number, thread) { (state.threads[repo + "#" + number] = state.threads[repo + "#" + number] || []).push(thread); },
    close: () => new Promise((r) => server.close(r)),
  };
}
