'use strict';

const LOCAL_NAME = /(^|\.)(localhost|local|lan|internal|home\.arpa)$/i;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function privateIPv4(a, b, c = 0) {
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 88 && c === 99)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113);
}

function parseIPv4(host) {
  const m = IPV4.exec(host);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((n) => n > 255)) return null;
  return parts;
}

function parseIPv6(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (!s || s.includes('%')) return null;

  const lastColon = s.lastIndexOf(':');
  if (lastColon === -1) return null;
  const tail = s.slice(lastColon + 1);
  let tailGroups = [];
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    tailGroups = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    s = s.slice(0, lastColon);
    if (s.endsWith(':')) s += ':';
  }

  const dbl = s.indexOf('::');
  if (dbl !== -1 && s.indexOf('::', dbl + 2) !== -1) return null;
  const parseSide = (part) => {
    if (!part) return [];
    const groups = part.split(':');
    const out = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  let hextets;
  if (dbl !== -1) {
    const left = parseSide(s.slice(0, dbl));
    const right = parseSide(s.slice(dbl + 2));
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length + tailGroups.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array(missing).fill(0), ...right, ...tailGroups];
  } else {
    const groups = parseSide(s);
    if (!groups) return null;
    hextets = [...groups, ...tailGroups];
  }
  return hextets.length === 8 ? hextets : null;
}

function isPublicIPv6(h) {
  if ((h[0] & 0xe000) !== 0x2000) return false;
  if (h[0] === 0x0064 && h[1] === 0xff9b) return false;
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && (h[5] === 0xffff || h[5] === 0)) return false;
  if (h[0] === 0x2002) return false;
  if (h[0] === 0x2001 && h[1] === 0x0000) return false;
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0x0000) return false;
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0010) return false;
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0020) return false;
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false;
  return true;
}

function isPublicIP(address) {
  if (typeof address !== 'string') return false;
  const host = address.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const v4 = parseIPv4(host);
  if (v4) return !privateIPv4(v4[0], v4[1], v4[2]);
  const v6 = parseIPv6(host);
  if (v6) return isPublicIPv6(v6);
  return false;
}

function fetchable(href) {
  let url;
  try { url = new URL(href); } catch (_) { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const v4 = parseIPv4(host);
  if (v4) return !privateIPv4(v4[0], v4[1], v4[2]);
  if (host.startsWith('[') || host.includes(':')) {
    const v6 = parseIPv6(host);
    return Boolean(v6 && isPublicIPv6(v6));
  }
  return host.includes('.') && !LOCAL_NAME.test(host);
}

module.exports = { fetchable, isPublicIP, privateIPv4, parseIPv6 };
