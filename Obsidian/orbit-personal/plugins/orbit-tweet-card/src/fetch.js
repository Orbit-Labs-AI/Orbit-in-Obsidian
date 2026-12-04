"use strict";
const http = require("node:http"), https = require("node:https"), zlib = require("node:zlib");
const { assertSafeUrl } = require("./policy"), { classifyUrl } = require("./links");
const TIMEOUT_MS = 12000, MAX_REDIRECTS = 5, MAX_HEAD = 131072, MAX_JSON = 524288;
const ENT = Object.freeze({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&#x27;": "'" });
const safeCp = n => (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const decodeHtml = s => String(s || "")
  .replace(/&(?:amp|lt|gt|quot|#39|#x27);/gi, m => ENT[m.toLowerCase()] || m)
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeCp(parseInt(h, 16)) || m)
  .replace(/&#(\d+);/g, (m, n) => safeCp(Number(n)) || m);
const stripScripts = html => String(html || "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
const syndicationToken = id => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
const decompress = res => {
  const e = String(res.headers?.["content-encoding"] || "").toLowerCase().trim();
  return e === "br" ? res.pipe(zlib.createBrotliDecompress()) : e === "gzip" ? res.pipe(zlib.createGunzip()) : e === "deflate" ? res.pipe(zlib.createInflate()) : res;
  };
async function fetchSafeStream(rawUrl, opts = {}) {
  const maxBytes = opts.maxBytes ?? MAX_JSON, stopHead = Boolean(opts.stopOnHeadEnd), headers = {
    "User-Agent": "Orbit-Cards/0.0.10", "Accept-Encoding": "br, gzip, deflate", ...(opts.headers || {}) };
  let cur = String(rawUrl || "");
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = await assertSafeUrl(cur, opts), transport = opts.requestImpl || (u.protocol === "https:" ? https.request : http.request);
    const out = await new Promise((resolve, reject) => {
      const req = transport(u, { method: "GET", headers, timeout: opts.timeoutMs || TIMEOUT_MS }, res => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers?.location) {
          res.resume();
          resolve({ redirect: new URL(res.headers.location, u).href });
          return;
          }
        const stream = decompress(res), chunks = [];
        let bytes = 0, abortedEarly = false, done = false;
        const finish = err => {
          if (done) return;
          done = true;
          if (err && !abortedEarly) reject(err);
          else resolve({ status, headers: res.headers || {}, body: Buffer.concat(chunks).toString("utf8"), url: u.href, abortedEarly });
          };
        if (stream !== res) res.on("error", err => finish(err));
        stream.on("data", chunk => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); bytes += buf.length; chunks.push(buf);
          const text = stopHead ? stripScripts(Buffer.concat(chunks).toString("utf8")) : "";
          if ((stopHead && !/<script\b[^>]*>(?![\s\S]*<\/script>)/i.test(text) && /<\/head>/i.test(text)) || bytes >= maxBytes) {
            abortedEarly = true;
            req.destroy();
            stream.destroy();
            finish();
            }
        });
        stream.on("end", () => finish()); stream.on("error", err => finish(err));
      });
      req.on("timeout", () => { req.destroy(); reject(new Error("Request timeout")); });
      req.on("error", reject); req.end();
    });
    if (out.redirect) { cur = out.redirect; continue; }
    return out;
  }
  throw new Error("Too many redirects");
}
function parseOgHtml(html, url) {
  const cleaned = stripScripts(html);
  const head = (/<head[^>]*>([\s\S]*?)<\/head>/i.exec(cleaned) || [, cleaned])[1], meta = {};
  for (const m of head.matchAll(/<meta\s+([^>]+)>/gi)) {
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1]?.toLowerCase(), val = /content\s*=\s*["']([^"']*)["']/i.exec(m[1])?.[1];
    if (key && val !== undefined && !meta[key]) meta[key] = decodeHtml(val).trim();
  }
  const titleTag = decodeHtml(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] || "").trim(), host = new URL(url).hostname.replace(/^www\./, "");
  let image = meta["og:image"] || meta["twitter:image"] || "";
  if (image) {
    try {
      const iu = new URL(image, url);
      image = iu.protocol === "https:" || iu.protocol === "http:" ? iu.href : "";
    } catch {
      image = "";
    } }
  return { kind: "web", url, site: meta["og:site_name"] || host, title: meta["og:title"] || meta["twitter:title"] || titleTag || host,
    description: meta["og:description"] || meta.description || "", image };
}
async function fetchXCard(info, opts = {}) {
  const syn = await fetchSafeStream(`https://cdn.syndication.twimg.com/tweet-result?id=${info.id}&lang=en&token=${syndicationToken(info.id)}`, opts);
  if (syn.status === 404) return { state: "gone" };
  let raw = null; try { raw = syn.status === 200 ? JSON.parse(syn.body) : null; } catch {}
  if (raw?.__typename === "TweetWithVisibilityResults" && raw.tweet) raw = raw.tweet;
  if (raw?.__typename === "TweetTombstone" || raw?.tombstone) return { state: "gone" };
  if (raw?.id_str && raw.user) {
    const handle = String(raw.user.screen_name || info.handle || ""), media = (raw.mediaDetails
      || []).map(m => m.media_url_https).filter(u => typeof u === "string" && u.startsWith("https://")).slice(0, 4);
    return { state: "ok", card: {
      kind: "x", id: raw.id_str, url: `https://x.com/${handle || "i"}/status/${raw.id_str}`, poster: {
        name: String(raw.user.name || handle), handle, avatar: raw.user.profile_image_url_https || "" }, text: decodeHtml(String(raw.text || "")),
          created: raw.created_at || "", media, replies: raw.conversation_count ?? null, likes: raw.favorite_count ?? null
      } };
  }
  const oe = await fetchSafeStream(`https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(info.url)}`, opts);
  if (oe.status === 404) return { state: "gone" };
  if (oe.status === 200) {
    const d = JSON.parse(oe.body), para = decodeHtml(String(d.html || "").replace(/<br\s*\/?>/gi,
      "\n").match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1]?.replace(/<[^>]+>/g, "") || "").trim();
    const handle = /\/([^/?#]+)\/?$/.exec(String(d.author_url || ""))?.[1] || info.handle || "";
    return { state: "ok", card: {
      kind: "x", id: info.id, url: info.url, poster: {
        name: String(d.author_name || handle), handle, avatar: "" }, text: para, created: "", media: [], replies: null, likes: null
      } };
  }
  throw new Error(`X fetch HTTP ${syn.status}`);
}
async function fetchGitHubCard(info, opts = {}) {
  const proj = opts.projectsApi;
  if (proj?.connected?.()) {
    const res = typeof proj.fetchCard === "function" ? await proj.fetchCard(info.url) : typeof proj.lookup === "function" ? await proj.lookup(info.url) : null;
    if (res) return { state: "ok", card: { kind: "github", ...res, url: res.url || info.url } };
  }
  const p = info.number ? `/repos/${info.repo}/${info.itemKind === "pr" ? "pulls" : "issues"}/${info.number}` : `/repos/${info.repo}`;
  const res = await fetchSafeStream(`https://api.github.com${p}`, { ...opts, headers: { Accept: "application/vnd.github+json" } });
  if (res.status === 404) return { state: "gone" };
  if (res.status !== 200) throw new Error(`GitHub HTTP ${res.status}`);
  const d = JSON.parse(res.body);
  return { state: "ok", card: {
    kind: "github", repo: info.repo, itemKind: info.itemKind, number: info.number, url: d.html_url || info.url, title: d.title || d.full_name
      || info.repo, description: String(d.description || d.body || "").slice(0, 240), state: d.merged ? "merged" : (d.state || "repo"),
      handle: d.user?.login || d.owner?.login || "", stars: d.stargazers_count ?? null, updatedAt: d.updated_at || ""
  } };
}
async function fetchCard(rawUrl, opts = {}) {
  const info = classifyUrl(rawUrl); if (!info) throw new Error("Unsupported URL");
  if (info.kind === "x") return fetchXCard(info, opts);
  if (info.kind === "github") return fetchGitHubCard(info, opts);
  const res = await fetchSafeStream(info.url, { ...opts, maxBytes: MAX_HEAD, stopOnHeadEnd: true });
  if (res.status === 404) return { state: "gone" };
  if (res.status < 200 || res.status >= 400) throw new Error(`Web HTTP ${res.status}`);
  return { state: "ok", card: parseOgHtml(res.body, res.url || info.url), abortedEarly: res.abortedEarly };
}
module.exports = { fetchSafeStream, parseOgHtml, fetchXCard, fetchGitHubCard, fetchCard, syndicationToken };
