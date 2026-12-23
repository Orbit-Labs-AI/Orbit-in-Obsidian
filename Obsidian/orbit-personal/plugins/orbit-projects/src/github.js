"use strict";
const https = require("node:https");
const zlib = require("node:zlib");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { checksSummary } = require("../../../../orbit-core/projects/entities");
const { incomplete, readPages } = require("../../../../orbit-core/projects/pages");
const { readChecks } = require("../../../../orbit-core/projects/repo-states");
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024, LIST_SIZE = 30, PAGE_SIZE = 100, MAX_PAGES = 10, ETAGS_KEPT = 200, MAX_HOPS = 3;
const API = "https://api.github.com";
const GH_URL = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/(pull|issues)\/(\d+))?(?:[/?#]\S*)?$/i;
const GQL_ITEMS = `query($o:String!,$n:String!){repository(owner:$o,name:$n){pullRequests(first:30,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title state isDraft url updatedAt body additions deletions changedFiles reviewDecision author{login} labels(first:8){nodes{name}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}} issues(first:30,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title state url updatedAt body author{login} labels(first:8){nodes{name}} comments{totalCount}}}}}`;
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
const linksOf = header => Object.fromEntries(String(header || "").split(",").map(part => /<([^>]+)>[^;]*;\s*rel="([^"]+)"/.exec(part.trim())).filter(Boolean).map(m => [m[2], m[1]]));
const reasonOf = data => (Array.isArray(data?.errors) ? data.errors.map(e => (typeof e === "string" ? e : e?.message)).filter(Boolean).join("; ").slice(0, 200) : "");
function refusalOf(status, headers, data) {
  const isRate = status === 429 || (status === 403 && (headers["x-ratelimit-remaining"] === "0" || +headers["retry-after"] > 0 || /rate limit/i.test(data?.message || "")));
  return Object.assign(new Error(data?.message || `GitHub HTTP ${status}`), {
    status, fromGitHub: true, reason: reasonOf(data), isRate, isSso: status === 403 && Boolean(headers["x-github-sso"]),
  });
}
function githubWords(error) {
  if (!error?.fromGitHub) return "";
  const { status } = error;
  if (error.isRate) return t("GitHub takes no more requests from you for now. Try again later.");
  if (error.isSso) return t("This organization on GitHub asks for single sign-on (SSO). Authorize your token or the GitHub CLI for it first.");
  if (!status) return t("GitHub could not be reached. Check the connection, then try again.");
  if (status < 400) return t("This repository has moved on GitHub. Connect its new name.");
  if (status === 401) return t("GitHub did not accept the login. Run gh auth login in a terminal, then try again.");
  if (status === 403) return t("GitHub does not let your login do this here.");
  if (status === 404) return t("GitHub does not find this for your login: it is private, was deleted or never existed.");
  if (status === 410) return t("This was deleted on GitHub.");
  if (status >= 500) return t("GitHub has a problem at the moment. Try again later.");
  return error.reason ? t("GitHub refused this: {reason}", { reason: error.reason }) : t("GitHub refused this.");
}
class GitHubClient {
  constructor({ requestImpl = null } = {}) {
    this.requestImpl = requestImpl;
    this.agent = new https.Agent({ keepAlive: true, maxSockets: 6 });
    this.etags = new Map();
    }
  dispose() { this.agent.destroy(); this.etags.clear(); }
  async request(url, { method = "GET", token = "", body = null, cacheKey = "", hops = 0 } = {}) {
    const key = method === "GET" ? (cacheKey || url) : "", cached = key ? this.etags.get(key) : null;
    const headers = { "User-Agent": "Orbit-Projects/0.0.10", Accept: "application/vnd.github+json", "Accept-Encoding": "br, gzip, deflate" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    const payload = body !== null ? JSON.stringify(body) : null;
    if (payload) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = String(Buffer.byteLength(payload)); }
    const send = () => this.exchange(url, { method, headers, payload });
    let res;
    try { res = await send(); }
    catch (error) {
      if (method !== "GET" || !error.lostKept) throw error;
      for (const idle of Object.values(this.agent.freeSockets).flat()) idle.destroy();
      res = await send();
    }
    const { location = "" } = res.headers;
    if (method === "GET" && res.status !== 304 && res.status >= 300 && res.status < 400 && location.startsWith(`${API}/`) && hops < MAX_HOPS) {
      return this.request(location, { token, cacheKey: key, hops: hops + 1 });
    }
    if (res.status === 304 && cached) return { status: 304, notModified: true, data: cached.data, links: cached.links, etag: cached.etag };
    let data = null;
    if (res.text && res.status !== 204) {
      try { data = JSON.parse(res.text); }
      catch { if (res.status < 300) throw incomplete(); }
    }
    if (res.status >= 300) throw refusalOf(res.status, res.headers, data);
    const links = linksOf(res.headers.link);
    if (key && res.headers.etag) {
      this.etags.delete(key);
      this.etags.set(key, { etag: res.headers.etag, data, links });
      if (this.etags.size > ETAGS_KEPT) this.etags.delete(this.etags.keys().next().value);
    }
    return { status: res.status, notModified: false, data, links, etag: res.headers.etag || "" };
  }
  exchange(url, { method, headers, payload }) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ok = v => {
        if (settled) return;
        settled = true;
        resolve(v);
      };
      const fail = err => {
        if (settled) return;
        settled = true;
        reject(Object.assign(err, { fromGitHub: true }));
      };
      const req = (this.requestImpl || https.request)(url, { method, headers, agent: method === "GET" ? this.agent : false, timeout: 15000 }, r => {
        const status = r.statusCode || 0;
        if (status === 304) {
          r.on("error", () => {});
          r.resume();
          ok({ status: 304, headers: r.headers || {}, text: "" });
          return;
        }
        const chunks = [];
        let bytes = 0;
        const stream = decompress(r);
        const abortWith = err => {
          if (settled) return;
          fail(err);
          if (stream !== r) stream.destroy?.();
        };
        stream.on("error", fail);
        if (stream !== r) {
          r.on("error", abortWith);
        }
        r.on("aborted", () => abortWith(new Error("GitHub response aborted")));
        stream.on("data", c => {
          if (settled) return;
          const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
          bytes += buf.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            fail(new Error("GitHub response too large"));
            req.destroy?.();
            stream.destroy?.();
            return;
          }
          chunks.push(buf);
        });
        stream.on("end", () => {
          ok({ status, headers: r.headers || {}, text: Buffer.concat(chunks).toString("utf8") });
        });
      });
      req.on("timeout", () => {
        req.destroy?.();
        fail(new Error("GitHub timeout"));
      });
      req.on("error", err => fail(Object.assign(err, { lostKept: Boolean(req.reusedSocket) })));
      if (payload) req.write(payload);
      req.end();
    });
  }
  async fetchRepoItems(repo, { token = "" } = {}) {
    const [o, n] = String(repo || "").split("/");
    if (token && o && n) {
      try {
        const g = await this.request(`${API}/graphql`, { method: "POST", token, body: { query: GQL_ITEMS, variables: { o, n } } });
        const r = g.data?.data?.repository;
        if (r && !g.data?.errors?.length) {
          const pulls = (r.pullRequests?.nodes || []).map(x => ({ kind: "pr", repo, number: x.number, title: x.title, state: String(x.state
            || "open").toLowerCase(), draft: Boolean(x.isDraft), url: x.url, updatedAt: x.updatedAt, body: x.body || "", handle: x.author?.login || "",
            additions: x.additions || 0, deletions: x.deletions || 0, changedFiles: x.changedFiles || 0, review: normReview(x.reviewDecision),
            checks: normCi(x.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state), labels: (x.labels?.nodes || []).map(l => l.name) }));
          const issues = (r.issues?.nodes || []).map(x => ({ kind: "issue", repo, number: x.number, title: x.title, state: String(x.state
            || "open").toLowerCase(), url: x.url, updatedAt: x.updatedAt, body: x.body || "", handle: x.author?.login || "",
            commentsCount: x.comments?.totalCount || 0, labels: (x.labels?.nodes || []).map(l => l.name) }));
          const more = { pulls: r.pullRequests?.totalCount > pulls.length, issues: r.issues?.totalCount > issues.length };
          return { source: "graphql", notModified: false, pulls, issues, more };
        }
      } catch (error) {
        if (error?.fromGitHub && (!error.status || error.status === 401)) throw error;
      }
    }
    const newest = "state=all&sort=updated&direction=desc";
    const [prR, isR] = await Promise.all([
      this.request(`${API}/repos/${repo}/pulls?${newest}&per_page=${LIST_SIZE}`, { token, cacheKey: `pr:${repo}` }),
      this.request(`${API}/repos/${repo}/issues?${newest}&per_page=${PAGE_SIZE}`, { token, cacheKey: `is:${repo}` }),
    ]);
    if (!Array.isArray(prR.data) || !Array.isArray(isR.data)) throw incomplete();
    const prList = prR.data, onlyIssues = isR.data.filter(x => !x.pull_request);
    const pulls = prList.map(x => ({
      kind: "pr",
      repo,
      number: x.number,
      title: x.title,
      state: x.merged_at ? "merged" : (x.state || "open"),
      draft: Boolean(x.draft),
      url: x.html_url,
      updatedAt: x.updated_at,
      body: x.body || "",
      handle: x.user?.login || "",
      additions: x.additions || 0,
      deletions: x.deletions || 0,
      changedFiles: x.changed_files || 0,
      review: "",
      checks: "",
      labels: (x.labels || []).map(l => l.name),
    }));
    const issues = onlyIssues.slice(0, LIST_SIZE).map(x => ({
      kind: "issue",
      repo,
      number: x.number,
      title: x.title,
      state: x.state || "open",
      url: x.html_url,
      updatedAt: x.updated_at,
      body: x.body || "",
      handle: x.user?.login || "",
      commentsCount: x.comments || 0,
      labels: (x.labels || []).map(l => l.name),
    }));
    const more = { pulls: Boolean(prR.links?.next), issues: onlyIssues.length > LIST_SIZE || Boolean(isR.links?.next) };
    return { source: "rest", notModified: prR.notModified && isR.notModified, pulls, issues, more };
  }
  async fetchItemDetail(repo, number, kind, { token = "" } = {}) {
    const isPull = kind === "pr", root = `${API}/repos/${repo}`, failed = {}, more = {};
    const read = async url => {
      const answer = await this.request(url, { token });
      return { status: 200, body: answer.data, etag: "", links: answer.links };
    };
    const section = async (name, work) => {
      try { return await work(); }
      catch (error) { failed[name] = error; return []; }
    };
    const rows = (name, path, slim, key) => section(name, async () => {
      const list = await readPages(read, `${root}/${path}?per_page=${PAGE_SIZE}`, { maxPages: MAX_PAGES, truncate: true, slim, key });
      more[name] = !list.complete;
      return list.rows;
    });
    const [main, comments] = await Promise.all([
      this.request(`${root}/${isPull ? "pulls" : "issues"}/${number}`, { token }),
      rows("comments", `issues/${number}/comments`, c => ({ id: c.id, handle: c.user?.login || "", body: c.body || "", createdAt: c.created_at || "" })),
    ]);
    if (!Number.isInteger(main.data?.number)) throw incomplete();
    const { title, body, state, draft, merged, head } = main.data;
    const item = { title, body: body || "", state: merged ? "merged" : state || "open", draft: Boolean(draft) };
    if (!isPull) return { item, comments, files: [], checks: [], commits: [], failed, more };
    const headSha = head?.sha || "";
    const gh = { conditional: read, repoPath: name => `/repos/${name}`, url: (path, query) => `${API}${path}?${new URLSearchParams(query)}` };
    const [files, commits, checks] = await Promise.all([
      rows("files", `pulls/${number}/files`, f => ({ filename: f.filename, status: f.status, additions: f.additions || 0, deletions: f.deletions || 0 }), f => f.filename),
      rows("commits", `pulls/${number}/commits`, c => ({
        sha: String(c.sha || "").slice(0, 7), message: String(c.commit?.message || "").split("\n")[0], handle: c.author?.login || "", key: c.sha,
      }), c => c.key),
      section("checks", async () => (headSha ? (await readChecks(gh, repo, headSha)).runs : []).map(run => {
        const summary = checksSummary([run]);
        return { name: run.name, status: summary.skipped ? "skipped" : summary.state };
      })),
    ]);
    return { item, headSha, comments, files, checks, commits, failed, more };
  }
  async headOf(repo, number, { token = "" } = {}) {
    return (await this.request(`${API}/repos/${repo}/pulls/${number}`, { token })).data?.head?.sha || "";
  }
  async fetchCard(url, opts = {}) {
    const info = parseGitHubUrl(url);
    if (!info) return null;
    const p = info.number ? `/repos/${info.repo}/${info.itemKind === "pr" ? "pulls" : "issues"}/${info.number}` : `/repos/${info.repo}`;
    const d = (await this.request(`${API}${p}`, opts)).data;
    if (!d || typeof d !== "object") return null;
    return {
      kind: "github",
      repo: info.repo,
      itemKind: info.itemKind,
      number: info.number,
      title: d.title || d.full_name || info.repo,
      description: String(d.description || d.body || "").slice(0, 240),
      state: d.merged ? "merged" : (d.state || "repo"),
      handle: d.user?.login || d.owner?.login || "",
      url: d.html_url || info.url,
      additions: d.additions || 0,
      deletions: d.deletions || 0,
      updatedAt: d.updated_at || "",
    };
  }
  postComment(repo, num, body, opts) {
    return this.request(`${API}/repos/${repo}/issues/${num}/comments`, { ...opts, method: "POST", body: { body } });
  }
  submitReview(repo, num, { event, body = "", headSha = "" }, opts) {
    return this.request(`${API}/repos/${repo}/pulls/${num}/reviews`, { ...opts, method: "POST", body: { event, body, ...(headSha ? { commit_id: headSha } : {}) } });
  }
  setItemState(repo, num, state, opts) {
    return this.request(`${API}/repos/${repo}/issues/${num}`, { ...opts, method: "PATCH", body: { state } });
  }
  addLabels(repo, num, labels, opts) {
    return this.request(`${API}/repos/${repo}/issues/${num}/labels`, { ...opts, method: "POST", body: { labels } });
  }
  async publishIssue(repo, { title, body, number = 0 }, opts) {
    const answer = await this.request(`${API}/repos/${repo}/issues${number ? `/${number}` : ""}`, { ...opts, method: number ? "PATCH" : "POST", body: { title, body } });
    if (!Number.isInteger(answer.data?.number)) throw incomplete();
    return answer;
  }
  async newestIssues(repo, opts) {
    const { data } = await this.request(`${API}/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=${PAGE_SIZE}`, opts);
    if (!Array.isArray(data)) throw incomplete();
    return data.filter(x => !x.pull_request);
  }
}
module.exports = { MAX_RESPONSE_BYTES, parseGitHubUrl, githubWords, GitHubClient, normCi, normReview };
