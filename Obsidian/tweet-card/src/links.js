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
// A line holding nothing but a link, bare or in angle brackets.
const LINK_LINE = new RegExp(String.raw`^${LINE_PREFIX}(<?)(https?:\/\/[^\s<>]+)(>?)\s*$`);
// A line holding nothing but a Markdown link: [text](url) or [text](<url>), with an optional title in quotes.
// Groups: 2 the link, 3 its text, 4 or 5 the URL, 6 or 7 the title.
const NAMED_LINE = new RegExp(String.raw`^${LINE_PREFIX}(\[((?:\\.|[^\]\\\n])*)\]\((?:<(https?:\/\/[^\s<>]+)>|(https?:\/\/[^\s<>()]+))(?:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'))?[ \t]*\))\s*$`);
// Cheap test before the patterns: every post link has /status in it, every forced card has the title "card".
const CARD_HINT = /\/status|card/i;
// A card's own width at the end of its link text; an escaped pipe (`\|`) is text.
const WIDTH = /(^|[^\\])\|(\d{2,4})$/;

function postIdOf(url) {
  const match = POST_URL.exec(String(url).trim());
  return match ? match[1] : null;
}

// Link text as { name, width }: the text without its width, and the width in pixels or null.
function splitWidth(label) {
  const match = WIDTH.exec(label);
  return match ? { name: label.slice(0, match.index + match[1].length), width: Number(match[2]) } : { name: label, width: null };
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
  const named = NAMED_LINE.exec(text);
  if (!named) return null;
  const url = named[4] || named[5];
  const start = named[1].length;
  return { url, start, end: start + named[2].length, bare: false, label: named[3], ...splitWidth(named[3]), title: named[6] ?? named[7] ?? null, id: postIdOf(url) };
}

// The two kinds of card links; any title other than "card" and "nocard" follows the X rule.
function isCard(link, named) {
  if (!link || link.title === 'nocard') return false;
  return link.title === 'card' || Boolean(link.id && (link.bare || named));
}

// The card link alone on this line, or null.
function matchLinkLine(text, named) {
  if (!CARD_HINT.test(text)) return null;
  const link = parseLinkLine(text);
  return isCard(link, named) ? link : null;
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
  POST_URL, LINE_PREFIX, LINK_LINE, NAMED_LINE, postIdOf, splitWidth, parseLinkLine, isCard, matchLinkLine, escapeLabel,
  linkMarkdown, switchLink, resizeLink, sameUrl, safeUrl,
};
