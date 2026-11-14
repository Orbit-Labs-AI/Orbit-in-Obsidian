'use strict';

// Which lines hold a link that becomes a card, how a card is switched on and off and resized in the Markdown, and the
// URL checks every rendered link passes.
//
// Exactly two kinds of links are cards, so that no note changes its look and no reader's device requests a host
// because of what another member wrote in passing: an X post link alone on its line (bare, or named while the team
// setting `namedLinks` is on), and any link whose title is "card", alone on its line. A link titled "nocard" never is,
// and a link inside a sentence never is.
//
// A card's own width is `|<pixels>` at the end of its link text, as Obsidian sizes an image (`![text|480](url)`):
// `[acme/widgets#3|480](url "card")`. The title stays exactly "card", so the previous build (0.1.0-dev.5), which knows
// only that title, still shows such a link as a card, at its default width; other editors show an ordinary link.

// Post URLs on x.com, twitter.com and the common embed-fix mirrors; IDs are ASCII digits.
const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(?:i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;

// Optional indent, quote markers and one list marker or task box before the link.
const LINE_PREFIX = String.raw`(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)`;
const PREFIX_RE = new RegExp(`^${LINE_PREFIX}`);
// A line holding nothing but a link, bare or in angle brackets.
const LINK_LINE = new RegExp(String.raw`^${LINE_PREFIX}(<?)(https?:\/\/[^\s<>]+)(>?)\s*$`);
// Cheap test before the patterns: every post link has /status in it, every forced card has the title "card".
const CARD_HINT = /\/status|card/i;

function postIdOf(url) {
  const match = POST_URL.exec(String(url).trim());
  return match ? match[1] : null;
}

// Link text as { name, width }: the text without its width, and the width in pixels or null.
// Only an unescaped `|` (preceded by an even number of backslashes) before 2-4 digits counts as a card width.
function splitWidth(label) {
  const match = /\|(\d{2,4})$/.exec(label);
  if (!match) return { name: label, width: null };
  let slashes = 0;
  for (let i = match.index - 1; i >= 0 && label[i] === '\\'; i -= 1) slashes += 1;
  if (slashes % 2 === 1) return { name: label, width: null };
  return { name: label.slice(0, match.index), width: Number(match[1]) };
}

// Parses a standalone Markdown link `[label](destination "title")` starting at `pos`,
// supporting balanced `[...]` inside link labels, balanced `(...)` inside unbracketed URLs, and quoted titles.
function parseNamedAt(text, pos) {
  if (text[pos] !== '[') return null;
  let i = pos + 1;
  let bracketDepth = 1;
  while (i < text.length && bracketDepth > 0) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth -= 1;
    i += 1;
  }
  if (bracketDepth !== 0 || text[i] !== '(') return null;
  const label = text.slice(pos + 1, i - 1);
  i += 1; // skip '('

  let url = '';
  if (text[i] === '<') {
    i += 1;
    const urlStart = i;
    while (i < text.length && text[i] !== '>' && !/[\s<]/.test(text[i])) i += 1;
    if (text[i] !== '>') return null;
    url = text.slice(urlStart, i);
    i += 1;
  } else {
    const urlStart = i;
    let parenDepth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\' && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (/[\s<>]/.test(ch)) break;
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      }
      i += 1;
    }
    if (parenDepth !== 0) return null;
    url = text.slice(urlStart, i);
  }
  if (!/^https?:\/\/\S+$/i.test(url)) return null;

  let title = null;
  const spaceStart = i;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i += 1;
  if (text[i] === '"' || text[i] === "'") {
    if (i === spaceStart) return null; // title requires whitespace separator after URL
    const quote = text[i];
    i += 1;
    const titleStart = i;
    while (i < text.length && text[i] !== quote && text[i] !== '\n' && text[i] !== '\r') {
      if (text[i] === '\\' && i + 1 < text.length) { i += 2; continue; }
      i += 1;
    }
    if (text[i] !== quote) return null;
    title = text.slice(titleStart, i);
    i += 1;
    while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i += 1;
  }

  if (text[i] !== ')') return null;
  i += 1;
  if (text.slice(i).trim()) return null;
  return { end: i, label, url, title };
}

// The link that stands alone on a line: { url, start, end, bare, label, name, width, title, id } (`name` is the label
// without the card's width, `id` the X post), or null.
function parseLinkLine(text) {
  const bare = LINK_LINE.exec(text);
  if (bare) {
    if ((bare[2] === '<') !== (bare[4] === '>')) return null;
    const start = bare[1].length;
    return { url: bare[3], start, end: start + bare[2].length + bare[3].length + bare[4].length, bare: true, label: null, name: null, width: null, title: null, id: postIdOf(bare[3]) };
  }
  const prefix = PREFIX_RE.exec(text);
  if (!prefix) return null;
  const start = prefix[1].length;
  const named = parseNamedAt(text, start);
  if (!named) return null;
  return { url: named.url, start, end: named.end, bare: false, label: named.label, ...splitWidth(named.label), title: named.title, id: postIdOf(named.url) };
}

function sectionDigest(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${text.length}:${h1.toString(36)}:${h2.toString(36)}`;
}

// The two kinds of card links; any title other than "card" and "nocard" follows the X rule.
function isCard(link, named) {
  if (!link || link.title === 'nocard') return false;
  return link.title === 'card' || Boolean(link.id && (link.bare || named));
}

const MATCH_CACHE = new Map();
const MATCH_CACHE_LIMIT = 512;

// The card link alone on this line, or null.
function matchLinkLine(text, named) {
  if (typeof text !== 'string' || text.length < 12) return null;
  if (text.indexOf('http') === -1 && (text.indexOf('://') === -1 || !/https?:\/\//i.test(text))) return null;
  if (!CARD_HINT.test(text)) return null;
  const cacheKey = text.length <= 512 ? `${named ? 1 : 0}\0${text}` : '';
  if (cacheKey) {
    const cached = MATCH_CACHE.get(cacheKey);
    if (cached !== undefined) return cached ? { ...cached } : null;
  }
  const link = parseLinkLine(text);
  const hit = isCard(link, named) ? link : null;
  if (cacheKey) {
    if (MATCH_CACHE.size >= MATCH_CACHE_LIMIT) MATCH_CACHE.delete(MATCH_CACHE.keys().next().value);
    MATCH_CACHE.set(cacheKey, hit || false);
  }
  return hit ? { ...hit } : null;
}

// Markdown link text: brackets, backslashes, backticks, asterisks and pipes are escaped (a pipe would read as a width).
function escapeLabel(text) {
  return String(text).replace(/[\\[\]`*|]/g, (char) => `\\${char}`);
}

// [label](url "title"), with the URL in angle brackets when it has spaces, parentheses or angle brackets.
function linkMarkdown(label, url, title) {
  const target = /[\s()<>]/.test(url) ? `<${url}>` : url;
  return `[${label}](${target}${title ? ` "${title}"` : ''})`;
}

// The edit that shows the link alone on `text` as a card (`on`) or as a link: { from, to, insert, url } in the line,
// or null. On: the title "card". Off: no title, or "nocard" where the link would still be a card without one (an X
// post), and no width. A bare link gets `short(url)` as its text.
function switchLink(text, on, named, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const label = link.bare ? escapeLabel(short(link.url)) : on ? link.label : link.name;
  const title = on ? 'card' : link.id && (link.bare || named) ? 'nocard' : '';
  return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, title), url: link.url };
}

// The edit that gives the link alone on `text` its own width in pixels (`width` null: the default width), or null.
// Only the link text changes, so the URL and the title stay as written; a bare link becomes
// [short text|width](url "card"), which the previous build also shows as a card.
function resizeLink(text, width, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const size = width ? `|${width}` : '';
  if (link.bare) return { from: link.start, to: link.end, insert: linkMarkdown(`${escapeLabel(short(link.url))}${size}`, link.url, 'card'), url: link.url };
  return { from: link.start + 1, to: link.start + 1 + link.label.length, insert: `${link.name}${size}`, url: link.url };
}

// Two spellings of one URL (as written and as the browser serialises it) compare equal.
function sameUrl(a, b) {
  try { return new URL(a).href === new URL(b).href; } catch (_) { return a === b; }
}

function safeUrl(value, hosts) {
  try {
    const url = new URL(value);
    if (hosts ? url.protocol !== 'https:' || !hosts.includes(url.hostname) : !/^https?:$/.test(url.protocol)) return null;
    return url.href;
  } catch (_) {
    return null;
  }
}

module.exports = {
  POST_URL, LINE_PREFIX, LINK_LINE, postIdOf, splitWidth, parseLinkLine, isCard, matchLinkLine, escapeLabel,
  linkMarkdown, switchLink, resizeLink, sameUrl, safeUrl, sectionDigest,
};
