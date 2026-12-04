"use strict";
const https = require("node:https"), zlib = require("node:zlib");
const GH_URL = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/(pull|issues)\/(\d+))?(?:[/?#]\S*)?$/i;
const GQL_ITEMS = `query($o:String!,$n:String!){repository(owner:$o,name:$n){pullRequests(first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number title state isDraft url updatedAt body additions deletions changedFiles reviewDecision author{login} labels(first:8){nodes{name}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}} issues(first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number title state url updatedAt body author{login} labels(first:8){nodes{name}} comments{totalCount}}}}}`;
const decompress = res => {
  const e = String(res.headers?.["content-encoding"] || "").toLowerCase().trim();
  return e === "br" ? res.pipe(zlib.createBrotliDecompress()) : e === "gzip" ? res.pipe(zlib.createGunzip()) : e === "deflate" ? res.pipe(zlib.createInflate()) : res;
  };
const normCi = s => {
  const v = String(s || "").toLowerCase();
  return v === "success" ? "success" : v === "failure" || v === "error" ? "failure" : v ? "pending" : "";
  };
const normReview = s => {
  const v = String(s || "").toUpperCase();
  return v === "APPROVED" ? "approved" : v === "CHANGES_REQUESTED" ? "changes" : v === "REVIEW_REQUIRED" ? "pending" : "";
  };
const parseGitHubUrl = raw => {
  const m = GH_URL.exec(String(raw || "").trim());
  return m ? {
    repo: m[1].replace(/\.git$/i, ""), itemKind: m[2] ? (m[2].toLowerCase() === "pull" ? "pr" : "issue") : "repo", number: m[3] ? +m[3] : null, url: m[0]
  } : null;
  };
class GitHubClient {
  constructor({ requestImpl = null } = {}) {
    this.requestImpl = requestImpl;
    this.agent = new https.Agent({ keepAlive: true, maxSockets: 6 });
    this.etags = new Map();
    }
  dispose() { this.agent.destroy(); this.etags.clear(); }
  async request(url, { method = "GET", token = "", body = null, cacheKey = "" } = {}) {
    const key = method === "GET" ? (cacheKey || url) : "", cached = key ? this.etags.get(key) : null;
    const headers = { "User-Agent": "Orbit-Projects/0.0.10", Accept: "application/vnd.github+json", "Accept-Encoding": "br, gzip, deflate" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    const payload = body !== null ? JSON.stringify(body) : null;
    if (payload) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = String(Buffer.byteLength(payload)); }
    const res = await new Promise((resolve, reject) => {
      const req = (this.requestImpl || https.request)(url, { method, headers, agent: this.agent, timeout: 15000 }, r => {
        const status = r.statusCode || 0;
        if (status === 304) { r.resume(); resolve({ status: 304, headers: r.headers || {}, text: "" }); return; }
        const chunks = [], stream = decompress(r);
        if (stream !== r) r.on("error", reject);
        stream.on("data", c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        stream.on("end", () => resolve({ status, headers: r.headers || {}, text: Buffer.concat(chunks).toString("utf8") }));
        stream.on("error", reject);
      });
      req.on("timeout", () => { req.destroy(); reject(new Error("GitHub timeout")); });
      req.on("error", reject); if (payload) req.write(payload); req.end();
    });
    if (res.status === 304 && cached) return { status: 304, notModified: true, data: cached.data, etag: cached.etag };
    let data = null;
    if (res.text && res.status !== 204) {
      try { data = JSON.parse(res.text); } catch { data = null; }
    }
    if (res.status >= 400) throw Object.assign(new Error(data?.message || `GitHub HTTP ${res.status}`), { status: res.status });
    if (key && res.headers?.etag) this.etags.set(key, { etag: res.headers.etag, data });
    return { status: res.status, notModified: false, data, etag: res.headers?.etag || "" };
  }
  async fetchRepoItems(repo, { token = "" } = {}) {
    const [o, n] = String(repo || "").split("/");
    if (token && o && n) {
      try {
        const g = await this.request("https://api.github.com/graphql", { method: "POST", token, body: { query: GQL_ITEMS, variables: { o, n } } });
        const r = g.data?.data?.repository;
        if (r && !g.data?.errors?.length) {
          const pulls = (r.pullRequests?.nodes || []).map(x => ({ kind: "pr", repo, number: x.number, title: x.title, state: String(x.state
            || "open").toLowerCase(), draft: Boolean(x.isDraft), url: x.url, updatedAt: x.updatedAt, body: x.body || "", handle: x.author?.login || "",
            additions: x.additions || 0, deletions: x.deletions || 0, changedFiles: x.changedFiles || 0, review: normReview(x.reviewDecision),
            checks: normCi(x.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state), labels: (x.labels?.nodes || []).map(l => l.name) }));
          const issues = (r.issues?.nodes || []).map(x => ({ kind: "issue", repo, number: x.number, title: x.title, state: String(x.state
            || "open").toLowerCase(), url: x.url, updatedAt: x.updatedAt, body: x.body || "", handle: x.author?.login || "",
            commentsCount: x.comments?.totalCount || 0, labels: (x.labels?.nodes || []).map(l => l.name) }));
          return { source: "graphql", notModified: false, pulls, issues };
        }
      } catch {}
    }
    const [prR, isR] = await Promise.all([
      this.request(`https://api.github.com/repos/${repo}/pulls?state=all&per_page=30`, { token, cacheKey: `pr:${repo}` }),
      this.request(`https://api.github.com/repos/${repo}/issues?state=all&per_page=30`, { token, cacheKey: `is:${repo}` }),
    ]);
    const pulls = (prR.data || []).map(x => ({ kind: "pr", repo, number: x.number, title: x.title, state: x.merged_at ? "merged" : (x.state
      || "open"), draft: Boolean(x.draft), url: x.html_url, updatedAt: x.updated_at, body: x.body || "", handle: x.user?.login || "",
      additions: x.additions || 0, deletions: x.deletions || 0, changedFiles: x.changed_files || 0, review: "", checks: "", labels: (x.labels
      || []).map(l => l.name) }));
    const issues = (isR.data || []).filter(x => !x.pull_request).map(x => ({ kind: "issue", repo, number: x.number, title: x.title, state: x.state
      || "open", url: x.html_url, updatedAt: x.updated_at, body: x.body || "", handle: x.user?.login || "", commentsCount: x.comments || 0,
      labels: (x.labels || []).map(l => l.name) }));
    return { source: "rest", notModified: prR.notModified && isR.notModified, pulls, issues };
  }
  async fetchItemDetail(repo, number, kind, { token = "" } = {}) {
    const cm = ((await this.request(`https://api.github.com/repos/${repo}/issues/${number}/comments`, { token })).data || []).map(c => ({ id: c.id, handle: c.user?.login || "", body: c.body || "", createdAt: c.created_at || "" }));
    if (kind !== "pr") return { comments: cm, files: [], checks: [], commits: [] };
    const [fR, cR] = await Promise.all([this.request(`https://api.github.com/repos/${repo}/pulls/${number}/files`, { token }).catch(() => ({ data: [] })), this.request(`https://api.github.com/repos/${repo}/pulls/${number}/commits`, { token }).catch(() => ({ data: [] }))]);
    const sha = cR.data?.[cR.data.length - 1]?.sha || "";
    const chR = sha ? await this.request(`https://api.github.com/repos/${repo}/commits/${sha}/check-runs`, { token }).catch(() => ({ data: { check_runs: [] } })) : {
      data: {
        check_runs: []
      } };
    return { comments: cm, files: (fR.data || []).map(f => ({ filename: f.filename, status: f.status, additions: f.additions || 0,
      deletions: f.deletions || 0 })), checks: (chR.data?.check_runs || []).map(r => ({ name: r.name, status: normCi(r.conclusion || r.status)
      || "pending" })), commits: (cR.data || []).map(c => ({ sha: String(c.sha || "").slice(0, 7), message: String(c.commit?.message || "").split("\n")[0],
      handle: c.author?.login || "" })) };
  }
  async fetchCard(url, opts = {}) {
    const info = parseGitHubUrl(url); if (!info) return null;
    const p = info.number ? `/repos/${info.repo}/${info.itemKind === "pr" ? "pulls" : "issues"}/${info.number}` : `/repos/${info.repo}`;
    const d = (await this.request(`https://api.github.com${p}`, opts)).data;
    return { kind: "github", repo: info.repo, itemKind: info.itemKind, number: info.number, title: d.title || d.full_name || info.repo,
      description: String(d.description || d.body || "").slice(0, 240), state: d.merged ? "merged" : (d.state || "repo"), handle: d.user?.login
      || d.owner?.login || "", url: d.html_url || info.url, additions: d.additions || 0, deletions: d.deletions || 0, updatedAt: d.updated_at || "" };
  }
  postComment(repo, num, body, opts) {
    return this.request(`https://api.github.com/repos/${repo}/issues/${num}/comments`, { ...opts, method: "POST", body: { body } }); }
  submitReview(repo, num, event, body, opts) {
    return this.request(`https://api.github.com/repos/${repo}/pulls/${num}/reviews`, { ...opts, method: "POST", body: { event, body: body || "" } });
    }
  setItemState(repo, num, state, opts) {
    return this.request(`https://api.github.com/repos/${repo}/issues/${num}`, { ...opts, method: "PATCH", body: { state } }); }
  setLabels(repo, num, labels, opts) {
    return this.request(`https://api.github.com/repos/${repo}/issues/${num}`, { ...opts, method: "PATCH", body: { labels } }); }
  publishIssue(repo, { title, body, number = 0 }, opts) {
    return this.request(`https://api.github.com/repos/${repo}/issues${number ? `/${number}` : ""}`, { ...opts, method: number ? "PATCH" : "POST", body: { title, body } });
    }
}
module.exports = { parseGitHubUrl, GitHubClient, normCi, normReview };
