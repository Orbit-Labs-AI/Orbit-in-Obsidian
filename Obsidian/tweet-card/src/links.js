'use strict';

const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;
const LINE_PREFIX = String.raw`(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)`;
const PREFIX_RE = new RegExp(`^${LINE_PREFIX}`);
const LINK_LINE = new RegExp(String.raw`^${LINE_PREFIX}(<?)(https?:\/\/[^\s<>]+)(>?)\s*$`);
const LOCAL_NAME = /(^|\.)(localhost|local|lan|internal|home\.arpa)$/i;

const postIdOf = (url) => POST_URL.exec(String(url).trim())?.[1] || null;
const escapeLabel = (str) => String(str).replace(/[\\[\]`*|]/g, '\\$&');
const linkMarkdown = (label, url, title) => `[${label}](${/[\s()<>]/.test(url) ? `<${url}>` : url}${title ? ` "${title}"` : ''})`;

function splitWidth(label) {
  const m = /\|(\d{2,4})$/.exec(label);
  if (!m) return { name: label, width: null };
  let slashes = 0;
  for (let i = m.index - 1; i >= 0 && label[i] === '\\'; i -= 1) slashes += 1;
  if (slashes % 2) return { name: label, width: null };
  return { name: label.slice(0, m.index), width: Number(m[1]) };
}

function parseNamedAt(str, pos) {
  if (str[pos] !== '[') return null;
  let i = pos + 1;
  let depth = 1;
  while (i < str.length && depth > 0) {
    const ch = str[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '[') depth += 1;
    else if (ch === ']') depth -= 1;
    i += 1;
  }
  if (depth || str[i] !== '(') return null;
  const label = str.slice(pos + 1, i - 1);
  i += 1;
  let url = '';
  if (str[i] === '<') {
    const start = ++i;
    while (i < str.length && str[i] !== '>' && !/[\s<]/.test(str[i])) i += 1;
    if (str[i] !== '>') return null;
    url = str.slice(start, i++);
  } else {
    const start = i;
    let parens = 0;
    for (; i < str.length; i += 1) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < str.length) {
        i += 1;
        continue;
      }
      if (/[\s<>]/.test(ch) || (ch === ')' && !parens)) break;
      if (ch === '(') parens += 1;
      else if (ch === ')') parens -= 1;
    }
    if (parens) return null;
    url = str.slice(start, i);
  }
  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  let title = null;
  const ws = i;
  while (str[i] === ' ' || str[i] === '\t') i += 1;
  if (str[i] === '"' || str[i] === "'") {
    if (i === ws) return null;
    const q = str[i++];
    const start = i;
    while (i < str.length && str[i] !== q && str[i] !== '\n' && str[i] !== '\r') {
      i += str[i] === '\\' && i + 1 < str.length ? 2 : 1;
    }
    if (str[i] !== q) return null;
    title = str.slice(start, i++);
    while (str[i] === ' ' || str[i] === '\t') i += 1;
  }
  if (str[i] !== ')' || str.slice(++i).trim()) return null;
  return { end: i, label, url, title };
}

function parseLinkLine(text) {
  const bare = LINK_LINE.exec(text);
  if (bare) {
    if ((bare[2] === '<') !== (bare[4] === '>')) return null;
    const start = bare[1].length;
    const url = bare[3];
    const end = start + bare[2].length + url.length + bare[4].length;
    return { url, start, end, bare: true, label: null, name: null, width: null, title: null, id: postIdOf(url) };
  }
  const start = PREFIX_RE.exec(text)?.[1].length;
  const named = start !== undefined && parseNamedAt(text, start);
  if (!named) return null;
  return {
    url: named.url,
    start,
    end: named.end,
    bare: false,
    label: named.label,
    ...splitWidth(named.label),
    title: named.title,
    id: postIdOf(named.url),
  };
}

const isCard = (link, named) => Boolean(
  link && link.title !== 'nocard' && (link.title === 'card' || (link.id && (link.bare || named))),
);

function matchLinkLine(text, named) {
  if (typeof text !== 'string' || text.length < 12) return null;
  if (!/https?:\/\//i.test(text) || !/\/status|card/i.test(text)) return null;
  const link = parseLinkLine(text);
  return isCard(link, named) ? link : null;
}

function protectedLines(lines, count = lines.length) {
  const { fenceOpener, fenceCloses, fenceLeft, opensMathBlock, closesMathBlock, codeSpanEnd } = require('../../orbit-core/markdown/fences');
  const blocked = new Uint8Array(count);
  let frontmatter = false;
  let open = null;
  let comment = '';
  for (let i = 0; i < count; i += 1) {
    const raw = Array.isArray(lines) ? lines[i] : lines.getLine(i);
    const text = (i ? raw : raw.replace(/^\uFEFF/, '')).replace(/\r$/, '');
    if (!i && /^---\s*$/.test(text)) frontmatter = true;
    if (frontmatter) {
      if (i && /^(---|\.\.\.)\s*$/.test(text)) frontmatter = false;
      blocked[i] = 1;
      continue;
    }
    if (open && fenceLeft(open, text)) open = null;
    if (open) {
      if (open.math ? closesMathBlock(text) : fenceCloses(open, text)) open = null;
      blocked[i] = 1;
      continue;
    }
    if (!comment) {
      const prefix = PREFIX_RE.exec(text)[0];
      const rest = text.slice(prefix.length);
      const fence = fenceOpener(rest);
      if (fence || opensMathBlock(rest)) {
        open = { ...(fence || { math: true }), depth: (prefix.match(/>/g) || []).length };
        blocked[i] = 1;
        continue;
      }
      if (!text.includes('%%') && !text.includes('<!--')) continue;
    }
    if (comment) blocked[i] = 1;
    for (let j = 0; j < text.length;) {
      if (comment) {
        const end = text.indexOf(comment, j);
        if (end < 0) break;
        j = end + comment.length;
        comment = '';
      } else if (text[j] === '`') j = codeSpanEnd(text, j);
      else if (text[j] === '\\') j += 2;
      else if (text.startsWith('%%', j)) { comment = '%%'; j += 2; }
      else if (text.startsWith('<!--', j)) { comment = '-->'; j += 4; }
      else j += 1;
    }
    if (comment) blocked[i] = 1;
  }
  return blocked;
}

const insideBlock = (editor, line) => Boolean(protectedLines(editor, line + 1)[line]);

function sectionDigest(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${str.length}:${h1.toString(36)}:${h2.toString(36)}`;
}

function withoutWidth({ name }) {
  const prefix = splitWidth(name).name;
  return prefix === name ? name : prefix + '\\' + name.slice(prefix.length);
}

function switchLink(text, on, named, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const label = link.bare ? escapeLabel(short(link.url)) : on ? link.label : withoutWidth(link);
  const title = on ? 'card' : link.id && (link.bare || named) ? 'nocard' : '';
  return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, title), url: link.url };
}

function resizeLink(text, width, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const size = width ? `|${width}` : '';
  if (link.bare) {
    const insert = linkMarkdown(`${escapeLabel(short(link.url))}${size}`, link.url, 'card');
    return { from: link.start, to: link.end, insert, url: link.url };
  }
  return { from: link.start + 1, to: link.start + 1 + link.label.length, insert: size ? link.name + size : withoutWidth(link), url: link.url };
}

function sameUrl(a, b) {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

function safeUrl(value, hosts) {
  try {
    const u = new URL(value);
    const ok = hosts ? u.protocol === 'https:' && hosts.includes(u.hostname) : /^https?:$/.test(u.protocol);
    return ok ? u.href : null;
  } catch {
    return null;
  }
}

function parseIPv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return parts.some((n) => n > 255) ? null : parts;
}

function privateIPv4(a, b, c = 0) {
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
    || (a === 203 && b === 0 && c === 113);
}

function parseIPv6(raw) {
  let s = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/^\[|\]$/g, '') : '';
  if (!s || s.includes('%') || !s.includes(':') || s.split('::').length > 2) return null;
  const tail = [];
  const dot = s.lastIndexOf(':');
  if (s.slice(dot + 1).includes('.')) {
    const v4 = parseIPv4(s.slice(dot + 1));
    if (!v4) return null;
    tail.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    s = s.slice(0, dot) + (s[dot - 1] === ':' ? ':' : '');
  }
  const parse = (p) => (p ? p.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : -1)) : []);
  const [left, right] = s.split('::').map(parse);
  if (left.includes(-1) || right?.includes(-1)) return null;
  const gap = right ? 8 - left.length - right.length - tail.length : 0;
  if (right ? gap < 1 : left.length + tail.length !== 8) return null;
  return right ? [...left, ...Array(gap).fill(0), ...right, ...tail] : [...left, ...tail];
}

function isPublicIPv6(g) {
  return (g[0] & 0xe000) === 0x2000 && g[0] !== 0x2002 && !(
    g[0] === 0x2001 && (
      g[1] === 0 || (g[1] === 2 && g[2] === 0)
      || (g[1] & 0xfff0) === 0x10 || (g[1] & 0xfff0) === 0x20 || g[1] === 0x0db8
    )
  );
}

function ipFamily(host) {
  if (parseIPv4(host)) return 4;
  if (parseIPv6(host)) return 6;
  return 0;
}

function isPublicIP(addr) {
  const h = typeof addr === 'string' ? addr.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '') : '';
  const v4 = parseIPv4(h);
  if (v4) return !privateIPv4(v4[0], v4[1], v4[2]);
  const v6 = parseIPv6(h);
  return Boolean(v6 && isPublicIPv6(v6));
}

function fetchable(href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (parseIPv4(h) || h.includes(':')) return isPublicIP(h);
  return h.includes('.') && !LOCAL_NAME.test(h);
}

module.exports = {
  LINE_PREFIX, protectedLines, insideBlock, postIdOf, splitWidth, parseLinkLine, isCard, matchLinkLine, escapeLabel,
  linkMarkdown, switchLink, resizeLink, sameUrl, safeUrl, sectionDigest, ipFamily, isPublicIP, fetchable,
};
