'use strict';

const LOCAL_NAME = /(^|\.)(localhost|local|lan|internal|home\.arpa)$/i;

function privateIPv4(a, b, c = 0) {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 88 && c === 99)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
  );
}

function parseIPv4(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  return parts.some((n) => n > 255) ? null : parts;
}

function parseIPv6(raw) {
  if (typeof raw !== 'string') return null;
  let str = raw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!str || str.includes('%')) return null;
  const lastColon = str.lastIndexOf(':');
  if (lastColon < 0) return null;
  let tail = [];
  if (str.slice(lastColon + 1).includes('.')) {
    const v4 = parseIPv4(str.slice(lastColon + 1));
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    str = str.slice(0, lastColon);
    if (str.endsWith(':')) str += ':';
  }
  const dbl = str.indexOf('::');
  if (dbl >= 0 && str.indexOf('::', dbl + 2) >= 0) return null;
  const parsePart = (part) => {
    if (!part) return [];
    const out = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };
  let groups;
  if (dbl >= 0) {
    const left = parsePart(str.slice(0, dbl));
    const right = parsePart(str.slice(dbl + 2));
    const missing = left && right ? 8 - (left.length + right.length + tail.length) : 0;
    if (!left || !right || missing < 1) return null;
    groups = [...left, ...new Array(missing).fill(0), ...right, ...tail];
  } else {
    const parsed = parsePart(str);
    if (!parsed) return null;
    groups = [...parsed, ...tail];
  }
  return groups.length === 8 ? groups : null;
}

function isPublicIPv6(groups) {
  return (
    (groups[0] & 0xe000) === 0x2000
    && groups[0] !== 0x2002
    && !(
      groups[0] === 0x2001
      && (
        groups[1] === 0
        || (groups[1] === 2 && groups[2] === 0)
        || (groups[1] & 0xfff0) === 0x10
        || (groups[1] & 0xfff0) === 0x20
        || groups[1] === 0x0db8
      )
    )
  );
}

function isPublicIP(addr) {
  if (typeof addr !== 'string') return false;
  const host = addr.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const v4 = parseIPv4(host);
  if (v4) return !privateIPv4(v4[0], v4[1], v4[2]);
  const v6 = parseIPv6(host);
  return Boolean(v6 && isPublicIPv6(v6));
}

function fetchable(href) {
  let parsed;
  try {
    parsed = new URL(href);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const v4 = parseIPv4(host);
  if (v4) return !privateIPv4(v4[0], v4[1], v4[2]);
  if (host.startsWith('[') || host.includes(':')) {
    const v6 = parseIPv6(host);
    return Boolean(v6 && isPublicIPv6(v6));
  }
  return host.includes('.') && !LOCAL_NAME.test(host);
}

module.exports = { fetchable, isPublicIP };
