"use strict";
const dns = require("node:dns");
const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal", "metadata.goog", "ip6-localhost", "ip6-loopback"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".onion", ".localdomain"];
function parseIpv4(raw) {
  const s = String(raw || "").trim(), m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (m) { const o = [+m[1], +m[2], +m[3], +m[4]]; return o.every(v => v >= 0 && v <= 255) ? o : null; }
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(s)) {
    const n = Number(s);
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
  return null;
}
function isBlockedIpv4(ip, { allowFakeIp = false } = {}) {
  const o = Array.isArray(ip) ? ip : parseIpv4(ip); if (!o) return false;
  const [a, b, c] = o;
  if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)) return true;
  if ((a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return true;
  return a === 198 && (b === 18 || b === 19) ? !allowFakeIp : false;
}
function isBlockedIp(raw, opts = {}) {
  const s = String(raw || "").trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase(); if (!s) return true;
  const v4 = parseIpv4(s); if (v4) return isBlockedIpv4(v4, opts);
  if (!s.includes(":")) return false;
  const md = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s); if (md) return isBlockedIpv4(md[1], opts);
  const mh = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
  if (mh) { const hi = parseInt(mh[1], 16), lo = parseInt(mh[2], 16);
  return isBlockedIpv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255], opts);
  }
  if (s === "::" || s === "::1" || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(s)) return true;
  const f = parseInt(s.split(":")[0] || "0", 16);
  return (f & 0xfe00) === 0xfc00 || (f & 0xffc0) === 0xfe80 || (f & 0xff00) === 0xff00 || s.startsWith("2001:db8:") || s.startsWith("2001:0db8:");
}
const isBlockedHost = hostname => {
  const h = String(hostname || "").trim().replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  return !h || BLOCKED_HOSTS.has(h) || BLOCKED_SUFFIXES.some(s => h.endsWith(s)) || (!h.includes(".") && !h.includes(":"));
  };
const ssrfError = msg => Object.assign(new Error(msg), { code: "SSRF_BLOCKED" });
function validateUrl(raw, opts = {}) {
  let u; try { u = new URL(String(raw || "").trim()); } catch { throw ssrfError("Invalid URL."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw ssrfError(`Blocked scheme: ${u.protocol}`);
  if (u.username || u.password) throw ssrfError("Blocked credentials in URL.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHost(host) || isBlockedIp(host, opts)) throw ssrfError(`Blocked host: ${host}`);
  return u;
}
async function assertSafeUrl(raw, opts = {}) {
  const u = validateUrl(raw, opts), host = u.hostname.replace(/^\[|\]$/g, "");
  if (parseIpv4(host) || host.includes(":")) return u;
  const records = await (opts.lookup || ((h, o) => dns.promises.lookup(h, o)))(host, { all: true });
  const list = Array.isArray(records) ? records : [records];
  if (!list.length) throw ssrfError(`Unresolved host: ${host}`);
  for (const r of list) {
    const a = typeof r === "string" ? r : r?.address;
    if (!a || isBlockedIp(a, opts)) throw ssrfError(`Blocked resolved IP: ${a || "empty"}`); }
  return u;
}
module.exports = { parseIpv4, isBlockedIpv4, isBlockedIp, isBlockedHost, validateUrl, assertSafeUrl };
