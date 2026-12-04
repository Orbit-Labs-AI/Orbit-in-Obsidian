"use strict";
const { t } = require("../../orbit-core/runtime/i18n");

const DEFAULT_BASE = "https://api.github.com", USER_AGENT = "Orbit-Projects/0.1.0", API_VERSION = "2022-11-28";
const JSON_TYPE = "application/vnd.github+json", FULL_TYPE = "application/vnd.github.full+json", HTML_TYPE = "application/vnd.github.html+json";
const PAGE_SIZE = 100, MAX_PAGES = 5, MAX_FILTER_PAGES = 25, MAX_CHECK_PAGES = 3;
const CACHE_ENTRIES = 300, CACHE_BYTES = 3 * 1024 * 1024, DEFAULT_TIMEOUT_MS = 15000, MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const FAILED_RUNS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale", "error"]);
const ERRORS = Object.freeze({
  auth: () => t("GitHub did not accept the token."),
  rate: () => t("GitHub's rate limit is reached."),
  sso: () => t("GitHub requires single sign-on (SSO) authorization for this organization. Authorize your token or GitHub CLI for SSO first."),
  permissions: () => t("This GitHub token does not have sufficient permissions for this action. Check its repository and account permissions."),
  access: () => t("The repository is private or does not exist for this account."),
  invalid: () => t("GitHub refused the request."),
  offline: () => t("GitHub could not be reached."),
});

class GitHubError extends Error {
  constructor(code, status = 0, reset = 0) {
    super((ERRORS[code] || (() => t("GitHub answered with an error.")))());
    this.name = "GitHubError"; this.code = code; this.status = status;
    if (reset) this.reset = reset;
  }
}

function loopbackHttpAllowed(flag) {
  if (typeof flag === "boolean") return flag;
  if (typeof flag === "function") return Boolean(flag());
  if (globalThis.__ORBIT_PROJECTS_ALLOW_LOOPBACK_HTTP__ === true) return true;
  try { return process.env?.ORBIT_PROJECTS_ALLOW_HTTP === "1" || process.env?.ORBIT_E2E_ALLOW_HTTP === "1"; } catch { return false; }
}

const isLoopback = h => LOOPBACK.has(String(h || "").toLowerCase());
function badIp(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host.includes(":")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  return a > 255 || b > 255 || c > 255 || d > 255 || !a || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
}
const allowedUrl = (u, allowLb) => {
  const lb = isLoopback(u.hostname);
  return u.protocol === "http:" ? Boolean(loopbackHttpAllowed(allowLb) && lb) : u.protocol === "https:" && (lb || !badIp(u.hostname));
};

function normalizeBase(v, opts = {}) {
  if (typeof v !== "string" || !v.trim()) return null;
  let u;
  try { u = new URL(v.trim()); } catch { return null; }
  return !u.username && !u.password && !u.search && !u.hash && allowedUrl(u, opts?.allowLoopbackHttp) ? `${u.origin}${u.pathname.replace(/\/+$/, "")}` : null;
}

const isGitHubCom = b => normalizeBase(b) === DEFAULT_BASE;
const isCardBaseCompatible = (b, opts = {}) => {
  const n = normalizeBase(b, opts);
  if (!n) return false;
  if (n === DEFAULT_BASE) return true;
  try { return loopbackHttpAllowed(opts?.allowLoopbackHttp) && isLoopback(new URL(n).hostname); } catch { return false; }
};
const lowerHeaders = h => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(", ") : String(v ?? "")]));

function decoderFor(enc) {
  const z = require("zlib"), e = String(enc || "").trim().toLowerCase();
  return e === "gzip" || e === "x-gzip" ? z.createGunzip() : e === "deflate" ? z.createInflate() : e === "br" && typeof z.createBrotliDecompress === "function" ? z.createBrotliDecompress() : null;
}

function createTransport({ allowLoopbackHttp = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const agents = {};
  const send = ({ url, method = "GET", headers = {}, body, signal } = {}) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Request aborted"));
    let parsed;
    try { parsed = new URL(String(url || "")); } catch { return reject(new Error("Invalid URL")); }
    if (!allowedUrl(parsed, allowLoopbackHttp)) return reject(new Error("Refusing request target"));
    const mod = parsed.protocol === "http:" ? require("http") : require("https");
    const agent = (agents[parsed.protocol] ||= new mod.Agent({ keepAlive: true, maxSockets: 6 }));
    const has = n => Object.keys(headers || {}).some(k => k.toLowerCase() === n && String(headers[k] || "").trim());
    const reqHeaders = { ...(has("user-agent") ? {} : { "User-Agent": USER_AGENT }), ...(has("accept-encoding") ? {} : { "Accept-Encoding": "gzip, deflate, br" }), ...headers };
    let settled = false;
    const onAbort = () => req.destroy(new Error("Request aborted"));
    const done = (err, res) => { if (settled) return; settled = true; signal?.removeEventListener?.("abort", onAbort); err ? reject(err) : resolve(res); };
    const req = mod.request(parsed, { method, headers: reqHeaders, timeout: timeoutMs, agent }, res => {
      const status = +res.statusCode || 0, rh = lowerHeaders(res.headers);
      if (status >= 300 && status < 400 && status !== 304) { res.resume(); return done(null, { status, headers: rh, text: "", redirected: true }); }
      const chunks = [], dec = status === 204 || status === 304 ? null : decoderFor(rh["content-encoding"]);
      let total = 0, rx = 0;
      if (dec) res.on("data", c => { rx += c.length; });
      const stream = dec ? res.pipe(dec) : res;
      stream.on("data", c => { total += c.length; if (total > MAX_RESPONSE_BYTES) { const e = new Error("Response too large"); done(e); req.destroy(e); dec?.destroy(); } else chunks.push(c); });
      stream.on("end", () => done(null, { status, headers: rh, text: Buffer.concat(chunks).toString("utf8") }));
      stream.on("error", err => (dec && !rx && err?.code === "Z_BUF_ERROR" ? done(null, { status, headers: rh, text: "" }) : done(err)));
      if (dec) res.on("error", done);
    });
    signal?.addEventListener?.("abort", onAbort, { once: true });
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", done);
    if (body !== undefined) req.write(body);
    req.end();
  });
  send.destroy = () => { for (const k of Object.keys(agents)) { agents[k]?.destroy?.(); delete agents[k]; } };
  return send;
}

const byteLength = v => Buffer.byteLength(typeof v === "string" ? v : JSON.stringify(v), "utf8");
const encodePath = v => String(v).split("/").map(encodeURIComponent).join("/");
const linksOf = h => Object.fromEntries(String(h || "").split(",").map(p => /<([^>]+)>[^;]*;\s*rel="([^"]+)"/.exec(p.trim())).filter(Boolean).map(m => [m[2], m[1]]));

function createCache(initial = null, onChange = null) {
  const map = new Map();
  let bytes = 0;
  const sz = (k, e) => byteLength(k) + byteLength(e) + 64;
  const trim = () => { while (map.size > CACHE_ENTRIES || bytes > CACHE_BYTES) { const k = map.keys().next().value; bytes -= sz(k, map.get(k)); map.delete(k); } };
  for (const [k, v] of Object.entries(initial?.entries || initial || {})) if (v && typeof v === "object") { map.set(k, v); bytes += sz(k, v); }
  trim();
  return {
    get bytes() { return bytes; }, get size() { return map.size; },
    get: k => map.get(k) || null,
    touch(k) { const e = map.get(k); if (e) { map.delete(k); map.set(k, e); } },
    set(k, e) { if (map.has(k)) { bytes -= sz(k, map.get(k)); map.delete(k); } map.set(k, e); bytes += sz(k, e); trim(); onChange?.(); },
    clear() { map.clear(); bytes = 0; onChange?.(); },
    entries: () => [...map.entries()],
    toJSON: () => ({ schema: 1, entries: Object.fromEntries(map) }),
  };
}

function parseCardUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "github.com" || u.username || u.password) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const repo = `${parts[0]}/${parts[1]}`;
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo)) return null;
  const [, , kind, ref, ...rest] = parts;
  if (!kind) return { kind: "repo", repo };
  if (kind === "commit" && /^[0-9a-f]{7,40}$/i.test(ref || "") && !rest.length) return { kind: "commit", repo, sha: ref.toLowerCase() };
  return (kind === "issues" || kind === "pull") && /^\d{1,9}$/.test(ref || "") && (kind === "pull" || !rest.length) ? { kind: kind === "pull" ? "pull" : "issue", repo, number: +ref } : null;
}

const cardKey = c => (!c?.repo ? "" : c.kind === "repo" ? `${c.repo.toLowerCase()}#repo` : c.kind === "commit" ? `${c.repo.toLowerCase()}@${String(c.sha || "").toLowerCase()}` : `${c.repo.toLowerCase()}#${c.number}`);

function cardSummary(b, hint = null) {
  if (!b || typeof b !== "object") return null;
  if (hint?.kind === "repo" || (typeof b.full_name === "string" && b.stargazers_count !== undefined)) {
    const repo = String(b.full_name || hint?.repo || "");
    return repo ? { repo, kind: "repo", title: repo, text: String(b.description || ""), stars: +b.stargazers_count || 0, language: String(b.language || "") } : null;
  }
  if (hint?.kind === "commit" || (typeof b.sha === "string" && b.commit)) {
    const sha = String(b.sha || hint?.sha || "").toLowerCase(), repo = String(hint?.repo || "");
    return sha && repo ? { repo, kind: "commit", sha, title: String(b.commit?.message || "").split(/\r?\n/)[0], author: String(b.author?.login || b.commit?.author?.name || ""), updated: String(b.commit?.committer?.date || b.commit?.author?.date || "") } : null;
  }
  if (!Number.isInteger(b.number)) return null;
  const repo = String(hint?.repo || /github\.com\/([^/]+\/[^/]+)/.exec(String(b.html_url || ""))?.[1] || "");
  if (!repo) return null;
  const pull = Boolean(b.pull_request || hint?.kind === "pull" || /\/pull\/\d+/.test(String(b.html_url || "")));
  const merged = Boolean(b.merged_at || b.pull_request?.merged_at || b.merged);
  return { repo, number: b.number, kind: pull ? "pull" : "issue", title: String(b.title || ""), state: merged ? "merged" : b.state === "closed" ? "closed" : "open", draft: Boolean(b.draft), author: String(b.user?.login || ""), updated: String(b.updated_at || "") };
}

function checksState(data) {
  const runs = Array.isArray(data?.check_runs) ? data.check_runs : Array.isArray(data) ? data : [];
  if (!runs.length) return null;
  let f = 0, r = 0;
  for (const x of runs) { if (x?.status !== "completed") r++; else if (FAILED_RUNS.has(x?.conclusion)) f++; }
  return f ? "failure" : r ? "pending" : "success";
}

function splitRepo(r) { const p = String(r || "").split("/"); if (p.length !== 2 || !p[0] || !p[1]) throw new GitHubError("invalid"); return p; }

function createClient({ request, apiBase = DEFAULT_BASE, token = null, cache = null, onAuthError = null, allowLoopbackHttp, inflight = new Map(), rate = null } = {}) {
  const base = normalizeBase(apiBase, { allowLoopbackHttp });
  if (!base) throw new GitHubError("invalid");
  const bu = new URL(base), origin = bu.origin, prefix = bu.pathname.replace(/\/+$/, "");
  const graphqlUrl = `${origin}${prefix.endsWith("/v3") ? `${prefix.slice(0, -3)}/graphql` : `${prefix}/graphql`}`;
  const own = tUrl => { try { const u = new URL(tUrl); return u.origin === origin && (u.pathname === prefix || u.pathname.startsWith(`${prefix}/`) || tUrl === graphqlUrl); } catch { return false; } };
  const shared = (k, run) => inflight.get(k) || (() => { const p = Promise.resolve().then(run).finally(() => { if (inflight.get(k) === p) inflight.delete(k); }); inflight.set(k, p); return p; })();
  const parseJson = (txt, st) => { if (!txt) return null; try { return JSON.parse(txt); } catch { throw new GitHubError("failed", st); } };
  const failOf = (st, h, txt, tUrl) => {
    if (st === 401) { try { onAuthError?.({ status: 401, url: tUrl, base }); } catch {} return new GitHubError("auth", st); }
    if (st === 403 && h["x-github-sso"]) return new GitHubError("sso", st);
    let msg = "";
    if (st === 403 && txt) try { msg = String(JSON.parse(txt)?.message || ""); } catch {}
    const ra = +h["retry-after"];
    if (st === 429 || (st === 403 && (h["x-ratelimit-remaining"] === "0" || ra > 0 || /secondary rate limit|abuse detection/i.test(msg)))) {
      return Object.assign(new GitHubError("rate", st, (ra > 0 ? ra * 1000 + Date.now() : 0) || +h["x-ratelimit-reset"] * 1000 || 0), { limit: h["x-ratelimit-remaining"] === "0" ? "primary" : "secondary", resource: String(h["x-ratelimit-resource"] || "core") });
    }
    if (st === 403) {
      let isUser = false; try { isUser = new URL(tUrl).pathname === `${prefix}/user`; } catch {}
      return new GitHubError(h["x-accepted-github-permissions"] || isUser || /resource not accessible|insufficient|scope|administrative rules/i.test(msg) ? "permissions" : "access", st);
    }
    return new GitHubError(st === 404 || st === 410 ? "access" : st === 422 ? "invalid" : st ? "failed" : "offline", st);
  };

  async function exchange(method, tUrl, { accept = JSON_TYPE, body, etag = "", signal } = {}) {
    if (!own(tUrl)) throw new GitHubError("invalid");
    const headers = { Accept: accept, "User-Agent": USER_AGENT, "X-GitHub-Api-Version": API_VERSION, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(etag && method === "GET" ? { "If-None-Match": etag } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) };
    let ans;
    try { ans = await request({ url: tUrl, method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal }); } catch { throw new GitHubError("offline"); }
    if (ans?.redirected || (ans?.url && !own(ans.url))) throw new GitHubError("invalid", +ans?.status || 302);
    const st = +ans?.status || 0, rh = lowerHeaders(ans?.headers);
    if (st >= 300 && st < 400 && st !== 304) throw new GitHubError("invalid", st);
    rate?.noteHeaders?.(rh);
    return { status: st, headers: rh, text: ans?.text || "", links: linksOf(rh.link) };
  }

  function send(method, tUrl, { accept = JSON_TYPE, body, fresh = false, pick = null, page = false, signal } = {}) {
    const key = `${accept === FULL_TYPE ? "full " : ""}${tUrl}`, rawC = method === "GET" && cache && !fresh ? cache.get(key) : null, cached = rawC && (!page || rawC.links) ? rawC : null;
    const run = async () => {
      const { status, headers, text, links } = await exchange(method, tUrl, { accept, body, etag: cached?.etag || "", signal });
      if (status === 304 && cached) { cache.touch(key); return { body: cached.body, headers, links: cached.links || links }; }
      if (status < 200 || status >= 300) throw failOf(status, headers, text, tUrl);
      let parsed = parseJson(text, status);
      if (pick && parsed) parsed = pick(parsed);
      if (method === "GET" && cache) cache.set(key, { etag: headers.etag || "", body: parsed, links, at: Date.now() });
      return { body: parsed, headers, links };
    };
    return method === "GET" ? shared(`${method} ${key} ${cached?.etag || ""} ${fresh} ${page}`, run) : run();
  }

  const url = (p, q = {}) => { const sp = new URLSearchParams(); for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v)); const s = sp.toString(); return `${base}${p}${s ? `?${s}` : ""}`; };
  const req = async (m, p, o, q) => (await send(m, url(p, q), o)).body;
  const repoPath = r => { const [o, n] = splitRepo(r); return `/repos/${encodeURIComponent(o)}/${encodeURIComponent(n)}`; };
  const num = v => { if (!Number.isInteger(v) || v < 1) throw new GitHubError("invalid"); return v; };
  const absent = async fn => { try { return await fn(); } catch (e) { if (e?.code === "access" && (e.status === 404 || e.status === 410)) return null; throw e; } };
  async function list(p, q = {}, { filter = null, maxItems = PAGE_SIZE * MAX_PAGES, maxPages = filter ? MAX_FILTER_PAGES : MAX_PAGES, ...rest } = {}) {
    const items = [];
    let next = url(p, { per_page: PAGE_SIZE, ...q });
    for (let pg = 0; next && pg < maxPages && items.length < maxItems; pg++) {
      const { body, links } = await send("GET", next, { ...rest, page: true });
      if (Array.isArray(body)) items.push(...(typeof filter === "function" ? body.filter(filter) : body));
      next = links.next && own(links.next) ? links.next : null;
    }
    return items.slice(0, maxItems);
  }

  return {
    base, graphqlUrl, url, repoPath,
    conditional: (target, { etag = "", accept = JSON_TYPE, signal } = {}) => (!own(target) ? Promise.reject(new GitHubError("invalid")) : shared(`COND ${accept} ${target} ${etag}`, async () => {
      const { status, headers, text, links } = await exchange("GET", target, { accept, etag, signal });
      if (status === 304) return { status, body: null, etag: headers.etag || etag, links, headers };
      if (status < 200 || status >= 300) throw failOf(status, headers, text, target);
      return { status, body: parseJson(text, status), etag: headers.etag || "", links, headers };
    })),
    async graphql(query, variables = {}, { signal } = {}) {
      if (!token) throw new GitHubError("auth", 401);
      const { status, headers, text } = await exchange("POST", graphqlUrl, { body: { query, variables }, signal });
      if (status < 200 || status >= 300) throw failOf(status, headers, text, graphqlUrl);
      const ans = parseJson(text, status), errors = Array.isArray(ans?.errors) ? ans.errors.map(e => ({ type: String(e?.type || e?.extensions?.code || ""), path: Array.isArray(e?.path) ? e.path.map(String) : [] })) : [];
      if (!ans?.data || typeof ans.data !== "object") throw Object.assign(new GitHubError(errors.some(e => e.type === "RATE_LIMITED") ? "rate" : "invalid", status), { graphqlErrors: errors });
      return { data: ans.data, errors };
    },
    viewer: () => req("GET", "/user", { fresh: true }),
    repo: r => req("GET", repoPath(r)),
    issues: (r, { state = "open" } = {}) => list(`${repoPath(r)}/issues`, { state }, { filter: i => !i?.pull_request }),
    pulls: (r, { state = "open" } = {}) => list(`${repoPath(r)}/pulls`, { state }),
    pull: (r, n) => req("GET", `${repoPath(r)}/pulls/${num(n)}`, { accept: FULL_TYPE }),
    async checks(r, sha) {
      if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new GitHubError("invalid");
      const runs = []; let total = 0, next = url(`${repoPath(r)}/commits/${sha}/check-runs`, { per_page: PAGE_SIZE });
      for (let pg = 0; next && pg < MAX_CHECK_PAGES; pg++) {
        const { body, links } = await send("GET", next, { page: true });
        total = Math.max(total, +body?.total_count || 0);
        if (Array.isArray(body?.check_runs)) runs.push(...body.check_runs);
        next = runs.length < total && links.next && own(links.next) ? links.next : null;
      }
      return { total_count: Math.max(total, runs.length), check_runs: runs };
    },
    addComment: (r, n, body) => req("POST", `${repoPath(r)}/issues/${num(n)}/comments`, { accept: FULL_TYPE, body: { body: String(body) } }),
    review: (r, n, { event, body = "" }) => { if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) throw new GitHubError("invalid"); return req("POST", `${repoPath(r)}/pulls/${num(n)}/reviews`, { accept: FULL_TYPE, body: { event, ...(body ? { body: String(body) } : {}) } }); },
    mergePull: (r, n, { method = "squash", title, message } = {}) => { if (!["merge", "squash", "rebase"].includes(method)) throw new GitHubError("invalid"); return req("PUT", `${repoPath(r)}/pulls/${num(n)}/merge`, { body: { merge_method: method, ...(title ? { commit_title: title } : {}), ...(message ? { commit_message: message } : {}) } }); },
    addReaction: (r, n, content) => req("POST", `${repoPath(r)}/issues/${num(n)}/reactions`, { body: { content: String(content) } }),
    ref: (r, b) => absent(async () => (await req("GET", `${repoPath(r)}/git/ref/heads/${encodePath(b)}`, { fresh: true }))?.object?.sha || null),
    createRef: (r, b, sha) => req("POST", `${repoPath(r)}/git/refs`, { body: { ref: `refs/heads/${b}`, sha } }),
    deleteRef: (r, b) => req("DELETE", `${repoPath(r)}/git/refs/heads/${encodePath(b)}`),
    getContent: (r, p, ref) => absent(async () => { const b = await req("GET", `${repoPath(r)}/contents/${encodePath(p)}`, { fresh: true }, { ref }); return typeof b?.sha === "string" ? { sha: b.sha, text: b.encoding === "base64" ? Buffer.from(String(b.content || "").replace(/\s+/g, ""), "base64").toString("utf8") : null } : null; }),
    putContent: (r, p, { message, text, branch, sha }) => req("PUT", `${repoPath(r)}/contents/${encodePath(p)}`, { body: { message: String(message), content: Buffer.from(String(text), "utf8").toString("base64"), branch, ...(sha ? { sha } : {}) } }),
    createPull: (r, { title, head, base: into, body = "", draft = false }) => req("POST", `${repoPath(r)}/pulls`, { body: { title, head, base: into, body, draft } }),
    openPulls: async (r, { head } = {}) => { const [o] = splitRepo(r), ps = await list(`${repoPath(r)}/pulls`, { state: "open", ...(head ? { head: `${o}:${head}` } : {}) }, { fresh: true }); return head ? ps.filter(p => p?.head?.ref === head) : ps; },
  };
}

module.exports = { DEFAULT_BASE, USER_AGENT, MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS, MAX_CHECK_PAGES, MAX_PAGES, MAX_FILTER_PAGES, CACHE_ENTRIES, CACHE_BYTES, PAGE_SIZE, JSON_TYPE, HTML_TYPE, GitHubError, loopbackHttpAllowed, normalizeBase, isGitHubCom, isCardBaseCompatible, createTransport, createCache, createClient, parseCardUrl, cardKey, cardSummary, checksState };
