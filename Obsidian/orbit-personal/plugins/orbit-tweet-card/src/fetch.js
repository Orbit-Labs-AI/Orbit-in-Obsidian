"use strict";
const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");
const { assertSafeUrl, parseIpv4 } = require("./policy");
const { classifyUrl } = require("./links");
const TIMEOUT_MS = 12000;
const MAX_REDIRECTS = 5;
const MAX_HEAD = 131072;
const MAX_JSON = 524288;
const ENT = Object.freeze({
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": "\"",
  "&#39;": "'",
  "&#x27;": "'",
});
const safeCp = n => (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const decodeHtml = s => String(s || "").replace(/&(?:amp|lt|gt|quot|#x[0-9a-f]+|#\d+);/gi, m => {
  const low = m.toLowerCase();
  if (ENT[low]) return ENT[low];
  if (low.startsWith("&#x")) return safeCp(parseInt(low.slice(3, -1), 16)) || m;
  if (low.startsWith("&#")) return safeCp(Number(low.slice(2, -1))) || m;
  return m;
});
const stripScripts = html => String(html || "")
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
const syndicationToken = id => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
const decompress = res => {
  const e = String(res.headers?.["content-encoding"] || "").toLowerCase().trim();
  if (e === "br") return res.pipe(zlib.createBrotliDecompress());
  if (e === "gzip") return res.pipe(zlib.createGunzip());
  if (e === "deflate") return res.pipe(zlib.createInflate());
  return res;
};
function makePinnedLookup(address, family) {
  const fam = family || (address.includes(":") ? 6 : 4);
  return (_host, lookupOpts, cb) => {
    const fn = typeof lookupOpts === "function" ? lookupOpts : cb;
    const all = typeof lookupOpts === "object" && lookupOpts !== null && Boolean(lookupOpts.all);
    if (all) fn(null, [{ address, family: fam }]);
    else fn(null, address, fam);
  };
}
async function fetchSafeStream(rawUrl, opts = {}) {
  const maxBytes = opts.maxBytes ?? MAX_JSON;
  const stopHead = Boolean(opts.stopOnHeadEnd);
  const headers = {
    "User-Agent": "Orbit-Cards/0.0.10",
    "Accept-Encoding": "br, gzip, deflate",
    ...(opts.headers || {}),
  };
  let cur = String(rawUrl || "");
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = await assertSafeUrl(cur, opts);
    const transport = opts.requestImpl || (u.protocol === "https:" ? https.request : http.request);
    const rawHost = u.hostname.replace(/^\[|\]$/g, "");
    const reqOpts = {
      method: "GET",
      headers,
      timeout: opts.timeoutMs || TIMEOUT_MS,
    };
    if (u.resolvedAddress) reqOpts.lookup = makePinnedLookup(u.resolvedAddress, u.resolvedFamily);
    if (u.protocol === "https:" && !parseIpv4(rawHost) && !rawHost.includes(":")) {
      reqOpts.servername = rawHost;
    }
    const out = await new Promise((resolve, reject) => {
      let settled = false;
      const ok = v => {
        if (settled) return;
        settled = true;
        resolve(v);
      };
      const fail = err => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const req = transport(u, reqOpts, res => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers?.location) {
          res.resume();
          try {
            ok({ redirect: new URL(res.headers.location, u).href });
          } catch {
            fail(new Error("Invalid redirect URL"));
          }
          return;
        }
        const stream = decompress(res);
        const chunks = [];
        let bytes = 0;
        let abortedEarly = false;
        const finish = err => {
          if (err && !abortedEarly) fail(err);
          else ok({ status, headers: res.headers || {}, body: Buffer.concat(chunks).toString("utf8"), url: u.href, abortedEarly });
        };
        stream.on("error", err => finish(err));
        if (stream !== res) {
          res.on("error", err => {
            if (abortedEarly || settled) return;
            finish(err);
            stream.destroy?.();
          });
        }
        res.on("aborted", () => {
          if (abortedEarly || settled) return;
          finish(new Error("Response aborted"));
          if (stream !== res) stream.destroy?.();
        });
        stream.on("data", chunk => {
          if (settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buf.length;
          chunks.push(buf);
          const text = stopHead ? stripScripts(Buffer.concat(chunks).toString("utf8")) : "";
          const headDone = stopHead
            && !/<script\b[^>]*>(?![\s\S]*<\/script>)/i.test(text)
            && !/<!--(?![\s\S]*-->)/.test(text)
            && /<\/head>/i.test(text);
          if (headDone || bytes >= maxBytes) {
            abortedEarly = true;
            finish();
            req.destroy?.();
            stream.destroy?.();
          }
        });
        stream.on("end", () => finish());
      });
      req.on("timeout", () => {
        req.destroy?.();
        fail(new Error("Request timeout"));
      });
      req.on("error", fail);
      req.end();
    });
    if (out.redirect) {
      cur = out.redirect;
      continue;
    }
    return out;
  }
  throw new Error("Too many redirects");
}
function parseOgHtml(html, url) {
  const cleaned = stripScripts(html);
  const head = (/<head[^>]*>([\s\S]*?)<\/head>/i.exec(cleaned) || [, cleaned])[1];
  const meta = {};
  for (const m of head.matchAll(/<meta\s+([^>]+)>/gi)) {
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1]?.toLowerCase();
    const val = /content\s*=\s*["']([^"']*)["']/i.exec(m[1])?.[1];
    if (key && val !== undefined && !meta[key]) meta[key] = decodeHtml(val).trim();
  }
  const titleTag = decodeHtml(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] || "").trim();
  const host = new URL(url).hostname.replace(/^www\./, "");
  let image = meta["og:image"] || meta["twitter:image"] || "";
  if (image) {
    try {
      const iu = new URL(image, url);
      image = iu.protocol === "https:" || iu.protocol === "http:" ? iu.href : "";
    } catch {
      image = "";
    }
  }
  return {
    kind: "web",
    url,
    site: meta["og:site_name"] || host,
    title: meta["og:title"] || meta["twitter:title"] || titleTag || host,
    description: meta["og:description"] || meta.description || "",
    image,
  };
}
async function fetchXCard(info, opts = {}) {
  const syn = await fetchSafeStream(`https://cdn.syndication.twimg.com/tweet-result?id=${info.id}&lang=en&token=${syndicationToken(info.id)}`, opts);
  if (syn.status === 404) return { state: "gone" };
  let raw = null;
  try {
    raw = syn.status === 200 ? JSON.parse(syn.body) : null;
  } catch {}
  if (raw?.__typename === "TweetWithVisibilityResults" && raw.tweet) raw = raw.tweet;
  if (raw?.__typename === "TweetTombstone" || raw?.tombstone) return { state: "gone" };
  if (raw?.id_str && raw.user) {
    const handle = String(raw.user.screen_name || info.handle || "");
    const media = (raw.mediaDetails || [])
      .map(m => m.media_url_https)
      .filter(u => typeof u === "string" && u.startsWith("https://"))
      .slice(0, 4);
    return {
      state: "ok",
      card: {
        kind: "x",
        id: raw.id_str,
        url: `https://x.com/${handle || "i"}/status/${raw.id_str}`,
        poster: {
          name: String(raw.user.name || handle),
          handle,
          avatar: raw.user.profile_image_url_https || "",
        },
        text: decodeHtml(String(raw.text || "")),
        created: raw.created_at || "",
        media,
        replies: raw.conversation_count ?? null,
        likes: raw.favorite_count ?? null,
      },
    };
  }
  const oe = await fetchSafeStream(`https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(info.url)}`, opts);
  if (oe.status === 404) return { state: "gone" };
  if (oe.status === 200) {
    let d = null;
    try {
      d = JSON.parse(oe.body);
    } catch {
      throw new Error("X oEmbed invalid JSON");
    }
    if (!d || typeof d !== "object") throw new Error("X oEmbed invalid JSON");
    const para = decodeHtml(
      String(d.html || "")
        .replace(/<br\s*\/?>/gi, "\n")
        .match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1]
        ?.replace(/<[^>]+>/g, "") || "",
    ).trim();
    const handle = /\/([^/?#]+)\/?$/.exec(String(d.author_url || ""))?.[1] || info.handle || "";
    return {
      state: "ok",
      card: {
        kind: "x",
        id: info.id,
        url: info.url,
        poster: {
          name: String(d.author_name || handle),
          handle,
          avatar: "",
        },
        text: para,
        created: "",
        media: [],
        replies: null,
        likes: null,
      },
    };
  }
  throw new Error(`X fetch HTTP ${syn.status}`);
}
async function fetchGitHubCard(info, opts = {}) {
  const proj = opts.projectsApi;
  if (proj?.connected?.()) {
    const res = typeof proj.fetchCard === "function"
      ? await proj.fetchCard(info.url)
      : typeof proj.lookup === "function"
        ? await proj.lookup(info.url)
        : null;
    if (res) {
      return {
        state: "ok",
        card: {
          ...res,
          kind: "github",
          itemKind: res.itemKind || (res.kind === "pr" || res.kind === "issue" ? res.kind : info.itemKind),
          description: String(res.description || res.body || "").slice(0, 240),
          url: res.url || info.url,
        },
      };
    }
  }
  const p = info.number ? `/repos/${info.repo}/${info.itemKind === "pr" ? "pulls" : "issues"}/${info.number}` : `/repos/${info.repo}`;
  const res = await fetchSafeStream(`https://api.github.com${p}`, { ...opts, headers: { Accept: "application/vnd.github+json" } });
  if (res.status === 404) return { state: "gone" };
  if (res.status !== 200) throw new Error(`GitHub HTTP ${res.status}`);
  let d = null;
  try {
    d = JSON.parse(res.body);
  } catch {
    throw new Error(`GitHub invalid JSON (HTTP ${res.status})`);
  }
  if (!d || typeof d !== "object") throw new Error(`GitHub invalid JSON (HTTP ${res.status})`);
  return {
    state: "ok",
    card: {
      kind: "github",
      repo: info.repo,
      itemKind: info.itemKind,
      number: info.number,
      url: d.html_url || info.url,
      title: d.title || d.full_name || info.repo,
      description: String(d.description || d.body || "").slice(0, 240),
      state: d.merged ? "merged" : (d.state || "repo"),
      handle: d.user?.login || d.owner?.login || "",
      stars: d.stargazers_count ?? null,
      updatedAt: d.updated_at || "",
    },
  };
}
async function fetchCard(rawUrl, opts = {}) {
  const info = classifyUrl(rawUrl);
  if (!info) throw new Error("Unsupported URL");
  if (info.kind === "x") return fetchXCard(info, opts);
  if (info.kind === "github") return fetchGitHubCard(info, opts);
  const res = await fetchSafeStream(info.url, { ...opts, maxBytes: MAX_HEAD, stopOnHeadEnd: true });
  if (res.status === 404) return { state: "gone" };
  if (res.status < 200 || res.status >= 400) throw new Error(`Web HTTP ${res.status}`);
  return { state: "ok", card: parseOgHtml(res.body, res.url || info.url), abortedEarly: res.abortedEarly };
}
module.exports = {
  decodeHtml,
  fetchSafeStream,
  parseOgHtml,
  fetchXCard,
  fetchGitHubCard,
  fetchCard,
  syndicationToken,
};
