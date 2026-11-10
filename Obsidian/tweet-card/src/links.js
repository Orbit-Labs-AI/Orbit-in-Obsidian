'use strict';

// Which lines hold a link that becomes a card, how a card is switched on and off in the Markdown, and the URL checks
// every rendered link passes.
//
// Exactly two kinds of links are cards, so that no note changes its look and no reader's device requests a host
// because of what another member wrote in passing: an X post link alone on its line (bare, or named while the team
// setting `namedLinks` is on), and any link whose title is "card", alone on its line. A link titled "nocard" never is,
// and a link inside a sentence never is.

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

function postIdOf(url) {
  const match = POST_URL.exec(String(url).trim());
  return match ? match[1] : null;
}

// The link that stands alone on a line: { url, start, end, bare, label, title, id } (id for X posts), or null.
function parseLinkLine(text) {
  const bare = LINK_LINE.exec(text);
  if (bare) {
    if ((bare[2] === '<') !== (bare[4] === '>')) return null;
    const start = bare[1].length;
    return { url: bare[3], start, end: start + bare[2].length + bare[3].length + bare[4].length, bare: true, label: null, title: null, id: postIdOf(bare[3]) };
  }
  const named = NAMED_LINE.exec(text);
  if (!named) return null;
  const url = named[4] || named[5];
  const start = named[1].length;
  return { url, start, end: start + named[2].length, bare: false, label: named[3], title: named[6] ?? named[7] ?? null, id: postIdOf(url) };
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

// Markdown link text: brackets, backslashes, backticks and asterisks are escaped.
function escapeLabel(text) {
  return String(text).replace(/[\\[\]`*]/g, (char) => `\\${char}`);
}

// [label](url "title"), with the URL in angle brackets when it has spaces, parentheses or angle brackets.
function linkMarkdown(label, url, title) {
  const target = /[\s()<>]/.test(url) ? `<${url}>` : url;
  return `[${label}](${target}${title ? ` "${title}"` : ''})`;
}

// The edit that shows the link alone on `text` as a card (`on`) or as a link: { from, to, insert, url } in the line,
// or null. On: the title "card". Off: no title, or "nocard" where the link would still be a card without one (an X
// post). A bare link gets `short(url)` as its text.
function switchLink(text, on, named, short) {
  const link = parseLinkLine(text);
  if (!link) return null;
  const label = link.bare ? escapeLabel(short(link.url)) : link.label;
  const title = on ? 'card' : link.id && (link.bare || named) ? 'nocard' : '';
  return { from: link.start, to: link.end, insert: linkMarkdown(label, link.url, title), url: link.url };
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
  POST_URL, LINE_PREFIX, LINK_LINE, NAMED_LINE, postIdOf, parseLinkLine, isCard, matchLinkLine, escapeLabel,
  linkMarkdown, switchLink, sameUrl, safeUrl,
};
