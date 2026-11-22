"use strict";
const { t } = require("../../orbit-core/runtime/i18n");

const DEFAULT_BASE = "https://api.github.com";
const USER_AGENT = "Orbit-Projects/0.1.0";
const API_VERSION = "2022-11-28";
const JSON_TYPE = "application/vnd.github+json";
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
  } catch {}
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

function isCardBaseCompatible(base, options = {}) {
  const normalized = normalizeBase(base, options);
  if (!normalized) return false;
  if (normalized === DEFAULT_BASE) return true;
  if (loopbackHttpAllowed(options?.allowLoopbackHttp)) {
    try { return isLoopbackHost(new URL(normalized).hostname); } catch { return false; }
  }
  return false;
}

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

function splitRepo(repo) {
  const match = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(String(repo || ""));
  if (!match || /^\.{1,2}$/.test(match[2])) throw new GitHubError("invalid");
  return [match[1], match[2]];
}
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
    const saved = Object.entries(entries).filter(([key, value]) => typeof key === "string" && value && typeof value === "object" && typeof value.etag === "string");
    saved.sort((a, b) => (Number(a[1].at) || 0) - (Number(b[1].at) || 0));
    for (const [key, value] of saved) put(key, value);
    rebuilds = 1;
    journal.length = 0;
  }
  return {
    get(key) { const entry = map.get(key); return entry ? { etag: entry.etag, body: entry.body, at: entry.at } : null; },
    set(key, value) { if (put(key, value)) { version++; onChange?.(); } },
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
    oldest() { let min = 0; for (const entry of map.values()) if (!min || entry.at < min) min = entry.at; return min; },
  };
}

function summary(item, repo) {
  if (!item || typeof item !== "object" || !Number.isInteger(item.number)) return null;
  const pull = Boolean(item.pull_request) || /\/pull\/\d+$/.test(String(item.html_url || "")) || Boolean(item.head?.ref);
  const merged = Boolean(item.merged_at || item.merged || item.pull_request?.merged_at);
  return { repo, number: item.number, kind: pull ? "pull" : "issue", title: String(item.title || ""), state: merged ? "merged" : item.state === "closed" ? "closed" : "open",
    draft: Boolean(item.draft), author: String(item.user?.login || ""), updated: String(item.updated_at || "") };
}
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
const cardKey = card => `${card.repo.toLowerCase()}${card.kind === "repo" ? "" : card.kind === "commit" ? `@${card.sha}` : `#${card.number}`}`;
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
function reviewState(reviews) {
  const latest = new Map();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    const login = review?.user?.login;
    if (login && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) latest.set(login.toLowerCase(), review.state);
  }
  const states = [...latest.values()];
  return states.includes("CHANGES_REQUESTED") ? "changes requested" : states.includes("APPROVED") ? "approved" : null;
}
function checksState(answer) {
  const runs = Array.isArray(answer?.check_runs) ? answer.check_runs : [];
  if (!runs.length) return null;
  if (runs.some(run => ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(run.conclusion))) return "failure";
  if (runs.some(run => run.status !== "completed")) return "pending";
  return "success";
}

function createClient({ request, apiBase = DEFAULT_BASE, token = null, cache = null, onFetch = null, onAuthError = null, allowLoopbackHttp } = {}) {
  if (typeof request !== "function") throw new TypeError("createClient needs a request function.");
  const base = normalizeBase(apiBase, { allowLoopbackHttp });
  if (!base) throw new GitHubError("invalid");
  const { origin, pathname } = new URL(base), prefix = pathname.replace(/\/$/, "");
  const own = url => { try { const parsed = new URL(url); return parsed.origin === origin && (!prefix || parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`)); } catch { return false; } };
  const headersFor = (accept, etag) => ({
    Accept: accept,
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": API_VERSION,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(etag ? { "If-None-Match": etag } : {}),
  });

  async function send(method, url, { accept = JSON_TYPE, body, fresh = false, pick = null } = {}) {
    if (!own(url)) throw new GitHubError("invalid");
    if (method !== "GET" && !token) throw new GitHubError("auth", 401);
    const key = `${accept === FULL_TYPE ? "full " : ""}${pick ? "part " : ""}${url}`, cached = method === "GET" && !fresh && cache ? cache.get(key) : null;
    let answer;
    try {
      answer = await request({ url, method, headers: { ...headersFor(accept, cached?.etag), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
    } catch {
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
      try { onAuthError?.({ status: 401, url, base }); } catch {}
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
      } catch {}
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
    issues: (repo, { state = "open", since } = {}) => list(`${repoPath(repo)}/issues`, { state, since }, { filter: item => !item?.pull_request }),
    pulls: (repo, { state = "open" } = {}) => list(`${repoPath(repo)}/pulls`, { state }),
    issue: (repo, n) => get(`${repoPath(repo)}/issues/${number(n)}`, {}, { accept: FULL_TYPE }),
    pull: (repo, n) => get(`${repoPath(repo)}/pulls/${number(n)}`, {}, { accept: FULL_TYPE }),
    comments: (repo, n) => list(`${repoPath(repo)}/issues/${number(n)}/comments`, {}, { accept: FULL_TYPE }),
    reviews: (repo, n) => list(`${repoPath(repo)}/pulls/${number(n)}/reviews`, {}, { accept: FULL_TYPE }),
    files: (repo, n) => list(`${repoPath(repo)}/pulls/${number(n)}/files`),
    checks: (repo, sha) => { if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new GitHubError("invalid"); return get(`${repoPath(repo)}/commits/${sha}/check-runs`); },
    commit: async (repo, sha) => {
      if (!/^[0-9a-f]{7,40}$/.test(String(sha))) throw new GitHubError("invalid");
      return get(`${repoPath(repo)}/commits/${sha}`, {}, { pick: ({ files, ...commit }) => commit });
    },
    addComment: async (repo, n, body) => (await send("POST", url(`${repoPath(repo)}/issues/${number(n)}/comments`), { accept: FULL_TYPE, body: { body: String(body) } })).body,
    review: async (repo, n, { event, body = "" }) => {
      if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) throw new GitHubError("invalid");
      return (await send("POST", url(`${repoPath(repo)}/pulls/${number(n)}/reviews`), { accept: FULL_TYPE, body: { event, ...(body ? { body: String(body) } : {}) } })).body;
    },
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
