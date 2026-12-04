'use strict';

const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;
const LINE_PREFIX = String.raw`(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)`;
const PREFIX_RE = new RegExp(`^${LINE_PREFIX}`);
const LINK_LINE = new RegExp(String.raw`^${LINE_PREFIX}(<?)(https?:\/\/[^\s<>]+)(>?)\s*$`);
const MATCH_CACHE = new Map();

const postIdOf = (url) => POST_URL.exec(String(url).trim())?.[1] || null;

function splitWidth(label) {
  const match = /\|(\d{2,4})$/.exec(label);
  if (!match) return { name: label, width: null };
  let slashes = 0;
  for (let i = match.index - 1; i >= 0 && label[i] === '\\'; i -= 1) slashes += 1;
  if (slashes % 2) return { name: label, width: null };
  return { name: label.slice(0, match.index), width: Number(match[1]) };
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
    while (i < str.length) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < str.length) {
        i += 2;
        continue;
      }
      if (/[\s<>]/.test(ch)) break;
      if (ch === '(') {
        parens += 1;
      } else if (ch === ')') {
        if (!parens) break;
        parens -= 1;
      }
      i += 1;
    }
    if (parens) return null;
    url = str.slice(start, i);
  }
  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  let title = null;
  const spaceStart = i;
  while (i < str.length && (str[i] === ' ' || str[i] === '\t')) i += 1;
  if (str[i] === '"' || str[i] === "'") {
    if (i === spaceStart) return null;
    const quote = str[i++];
    const start = i;
    while (i < str.length && str[i] !== quote && str[i] !== '\n' && str[i] !== '\r') {
      i += str[i] === '\\' && i + 1 < str.length ? 2 : 1;
    }
    if (str[i] !== quote) return null;
    title = str.slice(start, i++);
    while (i < str.length && (str[i] === ' ' || str[i] === '\t')) i += 1;
  }
  if (str[i] !== ')' || str.slice(++i).trim()) return null;
  return { end: i, label, url, title };
}

function parseLinkLine(text) {
  const bare = LINK_LINE.exec(text);
  if (bare) {
    if ((bare[2] === '<') !== (bare[4] === '>')) return null;
    const start = bare[1].length;
    return {
      url: bare[3],
      start,
      end: start + bare[2].length + bare[3].length + bare[4].length,
      bare: true,
      label: null,
      name: null,
      width: null,
      title: null,
      id: postIdOf(bare[3]),
    };
  }
  const prefix = PREFIX_RE.exec(text);
  const start = prefix?.[1].length;
  const named = prefix && parseNamedAt(text, start);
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

const isCard = (link, named) => Boolean(
  link && link.title !== 'nocard' && (link.title === 'card' || (link.id && (link.bare || named))),
);

function matchLinkLine(text, named) {
  if (typeof text !== 'string' || text.length < 12) return null;
  if (text.indexOf('http') === -1 && !/https?:\/\//i.test(text)) return null;
  if (!/\/status|card/i.test(text)) return null;
  const key = text.length <= 512 ? `${named ? 1 : 0}\0${text}` : '';
  if (key) {
    const cached = MATCH_CACHE.get(key);
    if (cached !== undefined) return cached ? { ...cached } : null;
  }
  const link = parseLinkLine(text);
  const hit = isCard(link, named) ? link : null;
  if (key) {
    if (MATCH_CACHE.size >= 512) MATCH_CACHE.delete(MATCH_CACHE.keys().next().value);
    MATCH_CACHE.set(key, hit || false);
  }
  return hit ? { ...hit } : null;
}

const escapeLabel = (str) => String(str).replace(/[\\[\]`*|]/g, '\\$&');

const linkMarkdown = (label, url, title) => `[${label}](${/[\s()<>]/.test(url) ? `<${url}>` : url}${title ? ` "${title}"` : ''})`;

function switchLink(text, on, named, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const label = link.bare ? escapeLabel(short(link.url)) : on ? link.label : link.name;
  const title = on ? 'card' : link.id && (link.bare || named) ? 'nocard' : '';
  return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, title), url: link.url };
}

function resizeLink(text, width, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const size = width ? `|${width}` : '';
  if (link.bare) {
    return {
      from: link.start,
      to: link.end,
      insert: linkMarkdown(`${escapeLabel(short(link.url))}${size}`, link.url, 'card'),
      url: link.url,
    };
  }
  return {
    from: link.start + 1,
    to: link.start + 1 + link.label.length,
    insert: `${link.name}${size}`,
    url: link.url,
  };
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
    const parsed = new URL(value);
    const ok = hosts
      ? parsed.protocol === 'https:' && hosts.includes(parsed.hostname)
      : /^https?:$/.test(parsed.protocol);
    return ok ? parsed.href : null;
  } catch {
    return null;
  }
}

module.exports = {
  LINE_PREFIX,
  postIdOf,
  splitWidth,
  parseLinkLine,
  isCard,
  matchLinkLine,
  escapeLabel,
  linkMarkdown,
  switchLink,
  resizeLink,
  sameUrl,
  safeUrl,
  sectionDigest,
};
