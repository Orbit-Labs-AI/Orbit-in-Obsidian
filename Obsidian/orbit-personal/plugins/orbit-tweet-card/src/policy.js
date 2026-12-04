"use strict";
const dns = require("node:dns");
const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "ip6-localhost",
  "ip6-loopback",
]);
const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".onion",
  ".localdomain",
];
function parseIpv4(raw) {
  const s = String(raw || "").trim();
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (m) {
    const o = [+m[1], +m[2], +m[3], +m[4]];
    return o.every(v => v >= 0 && v <= 255) ? o : null;
  }
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(s)) {
    const n = Number(s);
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) {
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
  }
  return null;
}
function parseDottedIpv4(raw) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(raw || ""));
  if (!m) return null;
  const o = [+m[1], +m[2], +m[3], +m[4]];
  return o.every(v => v >= 0 && v <= 255) ? o : null;
}
function parseIpv6(raw) {
  let s = String(raw || "").trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!s || !s.includes(":")) return null;
  if (s.includes(".")) {
    const lastColon = s.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4 = parseDottedIpv4(s.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  let groups;
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill("0"), ...right];
  } else {
    groups = s.split(":");
    if (groups.length !== 8) return null;
  }
  if (groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map(g => parseInt(g, 16));
}
const ipv4FromWords = (hi, lo) => [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255];
function isBlockedIpv4(ip, { allowFakeIp = false } = {}) {
  const o = Array.isArray(ip) ? ip : parseIpv4(ip);
  if (!o) return false;
  const [a, b, c] = o;
  if (
    a === 0
    || a === 10
    || a === 127
    || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
  ) return true;
  if (
    (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
  ) return true;
  return a === 198 && (b === 18 || b === 19) ? !allowFakeIp : false;
}
function isBlockedIpv6(raw, opts = {}) {
  const g = Array.isArray(raw) ? raw : parseIpv6(raw);
  if (!g || g.length !== 8) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  const zeros4 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
  if (zeros4 && g4 === 0 && g5 === 0) return true;
  if (zeros4 && g4 === 0 && g5 === 0xffff) return isBlockedIpv4(ipv4FromWords(g6, g7), opts);
  if (zeros4 && g4 === 0xffff && g5 === 0) return isBlockedIpv4(ipv4FromWords(g6, g7), opts);
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return true;
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xffc0) === 0xfec0) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  if (g0 === 0x2001 && g1 === 0x0db8) return true;
  if (g0 === 0x2001 && g1 === 0x0000) return true;
  if (g0 === 0x2002) return isBlockedIpv4(ipv4FromWords(g1, g2), opts);
  return false;
}
function isBlockedIp(raw, opts = {}) {
  const s = String(raw || "").trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!s) return true;
  const v4 = parseIpv4(s);
  if (v4) return isBlockedIpv4(v4, opts);
  if (!s.includes(":")) return false;
  return isBlockedIpv6(s, opts);
}
const isBlockedHost = hostname => {
  const h = String(hostname || "").trim().replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  return !h || BLOCKED_HOSTS.has(h) || BLOCKED_SUFFIXES.some(s => h.endsWith(s)) || (!h.includes(".") && !h.includes(":"));
};
const ssrfError = msg => Object.assign(new Error(msg), { code: "SSRF_BLOCKED" });
function validateUrl(raw, opts = {}) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    throw ssrfError("Invalid URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw ssrfError(`Blocked scheme: ${u.protocol}`);
  if (u.username || u.password) throw ssrfError("Blocked credentials in URL.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHost(host) || isBlockedIp(host, opts)) throw ssrfError(`Blocked host: ${host}`);
  return u;
}
async function assertSafeUrl(raw, opts = {}) {
  const u = validateUrl(raw, opts);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const v4 = parseIpv4(host);
  if (v4) {
    u.resolvedAddress = v4.join(".");
    u.resolvedFamily = 4;
    return u;
  }
  if (host.includes(":")) {
    u.resolvedAddress = host;
    u.resolvedFamily = 6;
    return u;
  }
  const records = await (opts.lookup || ((h, o) => dns.promises.lookup(h, o)))(host, { all: true });
  const list = Array.isArray(records) ? records : [records];
  if (!list.length) throw ssrfError(`Unresolved host: ${host}`);
  let first = null;
  for (const r of list) {
    const a = typeof r === "string" ? r : r?.address;
    if (!a || isBlockedIp(a, opts)) throw ssrfError(`Blocked resolved IP: ${a || "empty"}`);
    if (!first) {
      const family = typeof r === "object" && (r.family === 4 || r.family === 6)
        ? r.family
        : (a.includes(":") ? 6 : 4);
      first = { address: a, family };
    }
  }
  u.resolvedAddress = first.address;
  u.resolvedFamily = first.family;
  return u;
}
module.exports = {
  parseIpv4,
  parseIpv6,
  isBlockedIpv4,
  isBlockedIpv6,
  isBlockedIp,
  isBlockedHost,
  validateUrl,
  assertSafeUrl,
};
