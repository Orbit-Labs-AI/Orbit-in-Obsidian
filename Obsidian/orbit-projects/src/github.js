"use strict";
// A small GitHub REST client (Orbit Projects 0.0.1). Pure (no Obsidian): the caller passes `request({ url, method, headers, body })`
// → `{ status, headers, text }` (Obsidian's requestUrl in the plugin, fetch in Node checks), so this module never imports
// Obsidian and never decides where a token comes from.
//
// Rules that keep a token safe: every URL is built here from the API base and checked against its origin before it is
// sent, pagination follows a `Link` only on that origin, a base that is not https: is refused unless it is a loopback test
// server, and an error carries a code and a fixed message, never a header, a URL with credentials or the token.
// GET answers are kept in a cache by URL with their ETag; the next GET sends If-None-Match, and a 304 answers from the
// cache (it does not count against GitHub's rate limit).
const { t } = require("../../orbit-core/runtime/i18n");

const DEFAULT_BASE = "https://api.github.com";
const USER_AGENT = "Orbit-Projects/0.1.0";
const API_VERSION = "2022-11-28";
const JSON_TYPE = "application/vnd.github+json";
// Items and comments with `body_html`: GitHub's own rendering, which safe-html.js reduces to an allow-list.
const FULL_TYPE = "application/vnd.github.full+json";
const PAGE_SIZE = 100, MAX_PAGES = 5, MAX_FILTER_PAGES = 25;
const CACHE_ENTRIES = 300, CACHE_BYTES = 3 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function errorMessage(code) {
  switch (code) {
    case "auth": return t("GitHub did not accept the token.");
    case "rate": return t("GitHub's rate limit is reached.");
    case "sso": return t("GitHub requires single sign-on (SSO) authorization for this organization. Authorize your token or GitHub CLI for SSO first.");
    case "permissions": return t("This GitHub token does not have sufficient permissions for this action. Check its repository and account permissions.");
    case "access": return t("The repository is private or does not exist for this account.");
    case "invalid": return t("GitHub refused the request.");
    case "offline": return t("GitHub could not be reached.");
    default: return t("GitHub answered with an error.");
  }
}

class GitHubError extends Error {
  // code: auth (401), rate (no quota left; `reset` in ms), sso (403 SAML SSO required), permissions (403 token scope /
  // administrative restriction), access (403, 404 or 410 repo access), invalid (422 or a request this client refuses to
  // send), offline (no answer), failed (any other status). Never echoes raw headers, URLs or tokens.
  constructor(code, status = 0, reset = 0) {
    super(errorMessage(code));
    this.name = "GitHubError"; this.code = code; this.status = status; if (reset) this.reset = reset;
  }
}

function loopbackHttpAllowed(flag) {
  if (typeof flag === "boolean") return flag;
  if (typeof flag === "function") return Boolean(flag());
  if (globalThis.__ORBIT_PROJECTS_ALLOW_LOOPBACK_HTTP__ === true) return true;
  try {
    if (typeof process !== "undefined" && (process.env?.ORBIT_PROJECTS_ALLOW_HTTP === "1" || process.env?.ORBIT_E2E_ALLOW_HTTP === "1")) return true;
  } catch { /* No process env. */ }
  return false;
}

const isLoopbackHost = host => LOOPBACK.has(String(host || "").toLowerCase());

function isDisallowedIpHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host.includes(":")) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return false;
  const octets = ipv4.slice(1).map(Number);
  if (octets.some(n => n < 0 || n > 255)) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

// The API base without a trailing slash, or null when it may not be used: https: on a non-private host (no raw private
// or link-local IP), or http: on a loopback host ONLY when the explicit test flag is enabled, with no credentials, query
// or fragment.
function normalizeBase(value, options = {}) {
  if (typeof value !== "string" || !value.trim()) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.username || url.password || url.search || url.hash) return null;
  const allowHttp = loopbackHttpAllowed(options?.allowLoopbackHttp);
  const loopback = isLoopbackHost(url.hostname);
  if (url.protocol === "http:") {
    if (!allowHttp || !loopback) return null;
  } else if (url.protocol !== "https:") {
    return null;
  } else if (!loopback && isDisallowedIpHost(url.hostname)) {
    return null;
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

const isGitHubCom = base => normalizeBase(base) === DEFAULT_BASE;

// Only official api.github.com (or an explicitly enabled loopback mock server) may serve github.com card URLs.
function isCardBaseCompatible(base, options = {}) {
  const normalized = normalizeBase(base, options);
  if (!normalized) return false;
  if (normalized === DEFAULT_BASE) return true;
  if (loopbackHttpAllowed(options?.allowLoopbackHttp)) {
    try { return isLoopbackHost(new URL(normalized).hostname); } catch { return false; }
  }
  return false;
}

// Node desktop HTTP/HTTPS transport that NEVER follows redirects automatically (prevents leaking Authorization headers
// or SSRF via 301/302/307/308 hops) and enforces the loopback test flag on every request.
function createTransport({ allowLoopbackHttp = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return ({ url, method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(String(url || "")); } catch { reject(new Error("Invalid URL")); return; }
    const allowHttp = loopbackHttpAllowed(allowLoopbackHttp);
    const loopback = isLoopbackHost(parsed.hostname);
    if (parsed.protocol === "http:") {
      if (!allowHttp || !loopback) { reject(new Error("Refusing insecure HTTP request")); return; }
    } else if (parsed.protocol !== "https:") {
      reject(new Error("Unsupported protocol")); return;
    } else if (!loopback && isDisallowedIpHost(parsed.hostname)) {
      reject(new Error("Refusing private IP target")); return;
    }
    const mod = parsed.protocol === "http:" ? require("http") : require("https");
    const hasUserAgent = Object.keys(headers || {}).some(k => k.toLowerCase() === "user-agent" && String(headers[k] || "").trim());
    const reqHeaders = hasUserAgent ? headers : { "User-Agent": USER_AGENT, ...headers };
    let settled = false;
    const finish = (err, res) => {
      if (settled) return;
      settled = true;
      if (err) reject(err); else resolve(res);
    };
    const req = mod.request(parsed, { method, headers: reqHeaders, timeout: timeoutMs }, res => {
      const status = Number(res.statusCode) || 0;
      const resHeaders = lower(res.headers);
      if (status >= 300 && status < 400 && status !== 304) {
        res.resume();
        finish(null, { status, headers: resHeaders, text: "", redirected: true });
        return;
      }
      const chunks = [];
      let total = 0;
      res.on("data", chunk => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          req.destroy(new Error("Response too large"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => finish(null, { status, headers: resHeaders, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", err => finish(err));
    });
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", err => finish(err));
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// "owner/name" → ["owner", "name"], or throws. Each part is encoded where it enters a path.
function splitRepo(repo) {
  const match = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(String(repo || ""));
  if (!match || /^\.{1,2}$/.test(match[2])) throw new GitHubError("invalid");
  return [match[1], match[2]];
}
// A path inside the repository (a branch name or a file) with each segment encoded and its slashes kept.
const encodePath = path => String(path).split("/").map(encodeURIComponent).join("/");
const lower = headers => { const out = {}; for (const [key, value] of Object.entries(headers || {})) out[key.toLowerCase()] = String(value); return out; };
function nextLink(header) {
  for (const part of String(header || "").split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part.trim());
    if (match && match[2].split(/\s+/).includes("next")) return match[1];
  }
  return null;
}
function utf8Base64(text) {
  if (typeof Buffer === "function") return Buffer.from(text, "utf8").toString("base64");
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64Utf8(data) {
  const clean = String(data || "").replace(/\s+/g, "");
  if (typeof Buffer === "function") return Buffer.from(clean, "base64").toString("utf8");
  return new TextDecoder().decode(Uint8Array.from(atob(clean), char => char.charCodeAt(0)));
}

function utf8Bytes(text) {
  if (typeof Buffer === "function") return Buffer.byteLength(text, "utf8");
  return new TextEncoder().encode(text).length;
}

// The ETag cache: { etag, body, at } by request key, at most CACHE_ENTRIES entries and CACHE_BYTES of JSON, the oldest
// dropped first. `entries` restores a saved cache (toJSON's value). `onChange` runs after each content change (the
// plugin saves the cache from it at most every 30 seconds). A 304 touch() refreshes MRU order and age without rewriting
// cache.json to disk or invalidating derived in-memory indexes.
function createCache(entries = null, onChange = null) {
  const map = new Map();
  let bytes = 0, version = 0, rebuilds = 1;
  const journal = [];
  const sizeOf = entry => utf8Bytes(JSON.stringify(entry));
  const drop = key => { const entry = map.get(key); if (!entry) return false; bytes -= entry.size; map.delete(key); return true; };
  const put = (key, value) => {
    const existed = drop(key);
    const entry = { etag: String(value.etag || ""), body: value.body, at: Number(value.at) || Date.now() };
    const size = sizeOf(entry) + utf8Bytes(key);
    if (size > CACHE_BYTES) {
      if (existed) { rebuilds++; journal.length = 0; }
      return false;
    }
    const stored = { ...entry, size };
    map.set(key, stored); bytes += size;
    let evicted = false;
    while (map.size > CACHE_ENTRIES || bytes > CACHE_BYTES) {
      if (drop(map.keys().next().value)) evicted = true;
    }
    if (existed || evicted) {
      rebuilds++;
      journal.length = 0;
    } else if (map.has(key)) {
      journal.push([key, stored]);
    }
    return true;
  };
  if (entries && typeof entries === "object" && !Array.isArray(entries)) {
    // Oldest first, so the size limits drop the oldest saved entries.
    const saved = Object.entries(entries).filter(([key, value]) => typeof key === "string" && value && typeof value === "object" && typeof value.etag === "string");
    saved.sort((a, b) => (Number(a[1].at) || 0) - (Number(b[1].at) || 0));
    for (const [key, value] of saved) put(key, value);
    rebuilds = 1;
    journal.length = 0;
  }
  return {
    get(key) { const entry = map.get(key); return entry ? { etag: entry.etag, body: entry.body, at: entry.at } : null; },
    set(key, value) { if (put(key, value)) { version++; onChange?.(); } },
    // A 304 refreshes the entry's age and moves it to the end without flushing the full cache back to disk.
    touch(key) { const entry = map.get(key); if (!entry) return; map.delete(key); entry.at = Date.now(); map.set(key, entry); },
    clear() { map.clear(); bytes = 0; version++; rebuilds++; journal.length = 0; onChange?.(); },
    entries() { return [...map].map(([key, entry]) => [key, { etag: entry.etag, body: entry.body, at: entry.at }]); },
    forEach(fn) { for (const [key, entry] of map) fn(entry, key); },
    forEachSince(offset, fn) { for (let i = offset; i < journal.length; i++) fn(journal[i][1], journal[i][0]); },
    toJSON() { const out = {}; for (const [key, entry] of map) out[key] = { etag: entry.etag, body: entry.body, at: entry.at }; return out; },
    get size() { return map.size; },
    get bytes() { return bytes; },
    get version() { return version; },
    get rebuilds() { return rebuilds; },
    get journalLength() { return journal.length; },
    // The time of the oldest entry, or 0 when empty.
    oldest() { let min = 0; for (const entry of map.values()) if (!min || entry.at < min) min = entry.at; return min; },
  };
}

// The facts a card or a row needs about an issue or a pull request (from a list or an item answer).
function summary(item, repo) {
  if (!item || typeof item !== "object" || !Number.isInteger(item.number)) return null;
  const pull = Boolean(item.pull_request) || /\/pull\/\d+$/.test(String(item.html_url || "")) || Boolean(item.head?.ref);
  const merged = Boolean(item.merged_at || item.merged || item.pull_request?.merged_at);
  return { repo, number: item.number, kind: pull ? "pull" : "issue", title: String(item.title || ""), state: merged ? "merged" : item.state === "closed" ? "closed" : "open",
    draft: Boolean(item.draft), author: String(item.user?.login || ""), updated: String(item.updated_at || "") };
}
// A github.com address that a card shows (www. allowed, no port), as Orbit Cards reads it: { kind: "repo", repo },
// { kind: "commit", repo, sha } (7 to 40 hex digits, lower case) or { kind: "issue" | "pull", repo, number }, where a
// pull request's sub-page (/pull/12/files) is the pull request; null for any other page. GitHub's own html_url of an
// answer reads the same way.
function parseCardUrl(url) {
  let parsed;
  try { parsed = new URL(String(url || "")); } catch { return null; }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.port || !["github.com", "www.github.com"].includes(parsed.hostname)) return null;
  const [owner = "", name = "", kind, ref = "", ...rest] = parsed.pathname.split("/").filter(Boolean), base = name.replace(/\.git$/i, "");
  if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(base) || /^\.{1,2}$/.test(base)) return null;
  const repo = `${owner}/${base}`;
  if (!kind) return { kind: "repo", repo };
  if (kind === "commit" && /^[0-9a-f]{7,40}$/i.test(ref) && !rest.length) return { kind: "commit", repo, sha: ref.toLowerCase() };
  if ((kind === "issues" || kind === "pull") && /^\d{1,9}$/.test(ref) && (kind === "pull" || !rest.length)) return { kind: kind === "pull" ? "pull" : "issue", repo, number: Number(ref) };
  return null;
}
// One key per card in the device cache's index: "owner/name" in lower case, then "#<number>" or "@<sha>".
const cardKey = card => `${card.repo.toLowerCase()}${card.kind === "repo" ? "" : card.kind === "commit" ? `@${card.sha}` : `#${card.number}`}`;
// What a card shows of an answer, read as the address `at` (by default the answer's own html_url): summary()'s facts for
// an issue or a pull request; { repo, kind: "repo", title, text, stars, language } for a repository and { repo, kind:
// "commit", sha, title, author, updated } for a commit (the first line of the message, the author's login or name and
// date), which are the fields Orbit Cards draws for them. null for any other answer.
function cardSummary(body, at = parseCardUrl(body?.html_url)) {
  if (!at || !body || typeof body !== "object" || Array.isArray(body)) return null;
  if (at.kind === "repo") {
    return typeof body.full_name === "string" ? { repo: body.full_name, kind: "repo", title: body.full_name, text: String(body.description || ""),
      stars: Number(body.stargazers_count) || 0, language: String(body.language || "") } : null;
  }
  if (at.kind === "commit") {
    return /^[0-9a-f]{40}$/.test(String(body.sha)) ? { repo: at.repo, kind: "commit", sha: body.sha, title: String(body.commit?.message || "").split("\n")[0],
      author: String(body.author?.login || body.commit?.author?.name || ""), updated: String(body.commit?.author?.date || "") } : null;
  }
  return summary(body, at.repo);
}
// The latest review state per reviewer → "changes requested", "approved" or null. Comments and dismissed reviews do not count.
function reviewState(reviews) {
  const latest = new Map();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    const login = review?.user?.login;
    if (login && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) latest.set(login.toLowerCase(), review.state);
  }
  const states = [...latest.values()];
  return states.includes("CHANGES_REQUESTED") ? "changes requested" : states.includes("APPROVED") ? "approved" : null;
}
// Check runs → "failure", "pending", "success" or null (none).
function checksState(answer) {
  const runs = Array.isArray(answer?.check_runs) ? answer.check_runs : [];
  if (!runs.length) return null;
  if (runs.some(run => ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(run.conclusion))) return "failure";
  if (runs.some(run => run.status !== "completed")) return "pending";
  return "success";
}

// createClient({ request, apiBase, token, cache }) → the methods below. `token` may be null (public reads, never writes).
function createClient({ request, apiBase = DEFAULT_BASE, token = null, cache = null, onFetch = null, onAuthError = null, allowLoopbackHttp } = {}) {
  if (typeof request !== "function") throw new TypeError("createClient needs a request function.");
  const base = normalizeBase(apiBase, { allowLoopbackHttp });
  if (!base) throw new GitHubError("invalid");
  const { origin, pathname } = new URL(base), prefix = pathname.replace(/\/$/, "");
  // Whether an URL is on the base's origin and under its path (GitHub Enterprise serves the API under /api/v3).
  const own = url => { try { const parsed = new URL(url); return parsed.origin === origin && (!prefix || parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`)); } catch { return false; } };
  const headersFor = (accept, etag) => ({
    Accept: accept,
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": API_VERSION,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(etag ? { "If-None-Match": etag } : {}),
  });

  // One request to an URL on the base's origin. GET answers come from or go to the cache unless `fresh`. `pick` reduces
  // an answer to the part that is used before it is kept (the ETag still stands for the whole answer, so a 304 keeps
  // that part valid), under a key of its own. Redirects are refused so credentials never leave the validated host.
  async function send(method, url, { accept = JSON_TYPE, body, fresh = false, pick = null } = {}) {
    if (!own(url)) throw new GitHubError("invalid");
    if (method !== "GET" && !token) throw new GitHubError("auth", 401);
    const key = `${accept === FULL_TYPE ? "full " : ""}${pick ? "part " : ""}${url}`, cached = method === "GET" && !fresh && cache ? cache.get(key) : null;
    let answer;
    try {
      answer = await request({ url, method, headers: { ...headersFor(accept, cached?.etag), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
    } catch {
      // The request function's own error may quote the request; only its kind leaves this module.
      throw new GitHubError("offline");
    }
    const status = Number(answer?.status) || 0, headers = lower(answer?.headers);
    if (answer?.redirected || (status >= 300 && status < 400 && status !== 304) || (answer?.url && !own(answer.url))) {
      throw new GitHubError("invalid", status || 302);
    }
    onFetch?.({ method, status, cached: status === 304 });
    if (status === 304 && cached) { cache.touch(key); return { body: cached.body, headers }; }
    if (status >= 200 && status < 300) {
      let parsed = null;
      try { parsed = answer.text ? JSON.parse(answer.text) : null; } catch { throw new GitHubError("failed", status); }
      if (pick && parsed && typeof parsed === "object") parsed = pick(parsed);
      if (method === "GET" && cache && headers.etag && !fresh) cache.set(key, { etag: headers.etag, body: parsed, at: Date.now() });
      return { body: parsed, headers };
    }
    if (status === 401) {
      try { onAuthError?.({ status: 401, url, base }); } catch { /* Best-effort session invalidation. */ }
      throw new GitHubError("auth", status);
    }
    if (status === 403 && headers["x-github-sso"]) {
      throw new GitHubError("sso", status);
    }
    let errorBodyMsg = "";
    if (status === 403 && answer?.text) {
      try {
        const parsedErr = JSON.parse(answer.text);
        if (typeof parsedErr?.message === "string") errorBodyMsg = parsedErr.message;
      } catch { /* Non-JSON error body. */ }
    }
    const retryAfterSec = Number(headers["retry-after"]);
    const rateLimited = status === 429
      || (status === 403 && (headers["x-ratelimit-remaining"] === "0"
        || (Number.isFinite(retryAfterSec) && retryAfterSec > 0)
        || /secondary rate limit|abuse detection/i.test(errorBodyMsg)));
    if (rateLimited) {
      const reset = (Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 + Date.now() : 0)
        || Number(headers["x-ratelimit-reset"]) * 1000
        || 0;
      throw new GitHubError("rate", status, reset);
    }
    if (status === 403) {
      let isUserPath = false;
      try { isUserPath = new URL(url).pathname === `${prefix}/user`; } catch { isUserPath = false; }
      if (headers["x-accepted-github-permissions"] || isUserPath || /resource not accessible|insufficient|scope|administrative rules/i.test(errorBodyMsg)) {
        throw new GitHubError("permissions", status);
      }
      throw new GitHubError("access", status);
    }
    if (status === 404 || status === 410) throw new GitHubError("access", status);
    if (status === 422) throw new GitHubError("invalid", status);
    throw new GitHubError(status ? "failed" : "offline", status);
  }
  const url = (path, query = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
    const search = params.toString();
    return `${base}${path}${search ? `?${search}` : ""}`;
  };
  const get = async (path, query, options) => (await send("GET", url(path, query), options)).body;
  // Every page of a list, following `Link: rel="next"` on the same origin. When a filter is supplied (such as removing
  // pull requests from /issues), continue scanning until `maxItems` matched records are gathered or `maxPages` ends.
  async function list(path, query = {}, options = {}) {
    const { filter = null, maxItems = PAGE_SIZE * MAX_PAGES, maxPages = filter ? MAX_FILTER_PAGES : MAX_PAGES, ...sendOptions } = options;
    const items = [];
    let next = url(path, { per_page: PAGE_SIZE, ...query });
    for (let page = 0; next && page < maxPages && items.length < maxItems; page++) {
      const { body, headers } = await send("GET", next, sendOptions);
      if (Array.isArray(body)) {
        const matched = typeof filter === "function" ? body.filter(filter) : body;
        items.push(...matched);
      }
      const link = nextLink(headers.link);
      next = link && own(link) ? link : null;
    }
    return items.slice(0, maxItems);
  }
  const repoPath = repo => { const [owner, name] = splitRepo(repo); return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`; };
  const number = value => { if (!Number.isInteger(value) || value < 1) throw new GitHubError("invalid"); return value; };
  const absent = async work => { try { return await work(); } catch (error) { if (error?.code === "access" && (error.status === 404 || error.status === 410)) return null; throw error; } };

  return {
    base,
    viewer: () => get("/user", {}, { fresh: true }),
    repo: repo => get(repoPath(repo)),
    // Issues without pull requests (GitHub's issue list includes them; accumulate non-PR entries across PR-heavy pages).
    issues: (repo, { state = "open", since } = {}) => list(`${repoPath(repo)}/issues`, { state, since }, { filter: item => !item?.pull_request }),
    pulls: (repo, { state = "open" } = {}) => list(`${repoPath(repo)}/pulls`, { state }),
    issue: (repo, n) => get(`${repoPath(repo)}/issues/${number(n)}`, {}, { accept: FULL_TYPE }),
    pull: (repo, n) => get(`${repoPath(repo)}/pulls/${number(n)}`, {}, { accept: FULL_TYPE }),
    comments: (repo, n) => list(`${repoPath(repo)}/issues/${number(n)}/comments`, {}, { accept: FULL_TYPE }),
    reviews: (repo, n) => list(`${repoPath(repo)}/pulls/${number(n)}/reviews`, {}, { accept: FULL_TYPE }),
    files: (repo, n) => list(`${repoPath(repo)}/pulls/${number(n)}/files`),
    checks: (repo, sha) => { if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new GitHubError("invalid"); return get(`${repoPath(repo)}/commits/${sha}/check-runs`); },
    // A commit (a full or short SHA) without its changed files: a card needs the message, the author and the date, and
    // a large diff would crowd the cache.
    commit: async (repo, sha) => {
      if (!/^[0-9a-f]{7,40}$/.test(String(sha))) throw new GitHubError("invalid");
      return get(`${repoPath(repo)}/commits/${sha}`, {}, { pick: ({ files, ...commit }) => commit });
    },
    addComment: async (repo, n, body) => (await send("POST", url(`${repoPath(repo)}/issues/${number(n)}/comments`), { accept: FULL_TYPE, body: { body: String(body) } })).body,
    review: async (repo, n, { event, body = "" }) => {
      if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) throw new GitHubError("invalid");
      return (await send("POST", url(`${repoPath(repo)}/pulls/${number(n)}/reviews`), { accept: FULL_TYPE, body: { event, ...(body ? { body: String(body) } : {}) } })).body;
    },
    // Publishing. Branches and contents are read fresh: a cached answer could name a commit that moved.
    ref: (repo, branch) => absent(async () => (await get(`${repoPath(repo)}/git/ref/heads/${encodePath(branch)}`, {}, { fresh: true }))?.object?.sha || null),
    createRef: async (repo, branch, sha) => (await send("POST", url(`${repoPath(repo)}/git/refs`), { body: { ref: `refs/heads/${branch}`, sha } })).body,
    deleteRef: async (repo, branch) => (await send("DELETE", url(`${repoPath(repo)}/git/refs/heads/${encodePath(branch)}`))).body,
    getContent: (repo, path, ref) => absent(async () => {
      const body = await get(`${repoPath(repo)}/contents/${encodePath(path)}`, { ref }, { fresh: true });
      return body && typeof body.sha === "string" ? { sha: body.sha, text: body.encoding === "base64" ? base64Utf8(body.content) : null } : null;
    }),
    putContent: async (repo, path, { message, text, branch, sha }) => (await send("PUT", url(`${repoPath(repo)}/contents/${encodePath(path)}`), {
      body: { message: String(message), content: utf8Base64(String(text)), branch, ...(sha ? { sha } : {}) } })).body,
    createPull: async (repo, { title, head, base: into, body = "", draft = false }) => (await send("POST", url(`${repoPath(repo)}/pulls`), { body: { title, head, base: into, body, draft } })).body,
    // Open pull requests, optionally only those from `head` (a branch of this repository; checked here as well, because
    // the filter of the API takes "owner:branch").
    openPulls: async (repo, { head } = {}) => {
      const [owner] = splitRepo(repo);
      const pulls = await list(`${repoPath(repo)}/pulls`, { state: "open", ...(head ? { head: `${owner}:${head}` } : {}) }, { fresh: true });
      return head ? pulls.filter(pull => pull?.head?.ref === head) : pulls;
    },
  };
}

module.exports = { DEFAULT_BASE, USER_AGENT, JSON_TYPE, FULL_TYPE, MAX_PAGES, MAX_FILTER_PAGES, CACHE_ENTRIES, CACHE_BYTES, GitHubError,
  loopbackHttpAllowed, isLoopbackHost, normalizeBase, isGitHubCom, isCardBaseCompatible, createTransport, splitRepo,
  createCache, createClient, summary, parseCardUrl, cardKey, cardSummary, reviewState, checksState };
