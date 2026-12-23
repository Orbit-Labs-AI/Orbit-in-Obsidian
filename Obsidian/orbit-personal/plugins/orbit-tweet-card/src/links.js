"use strict";
const { lineClassifier } = require("../../../../orbit-core/markdown/fences");
const { frontmatterLastLine } = require("../../../../orbit-core/markdown/frontmatter");
const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;
const GH_URL = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/(pull|issues)\/(\d+))?(?:[/?#]\S*)?$/i;
const GH_PAGES = /^(?:about|account|apps|codespaces|collections|customer-stories|enterprise|events|explore|features|issues|login|marketplace|new|notifications|orgs|organizations|pricing|pulls|search|security|settings|site|solutions|sponsors|stars|team|topics|trending|users)\//i;
const PLAIN_URL = /^https?:\/\/[^\s<>]+$/i;
const PREFIX = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?/;
const BARE_LINK = /^(<?)(https?:\/\/[^\s<>]+)(>?)\s*$/;
const MIN_W = 280, MAX_W = 900, clampWidth = w => Math.round(Math.min(MAX_W, Math.max(MIN_W, Number(w) || 520)));
const escapeLabel = text => String(text).replace(/[\\[\]`*|]/g, "\\$&");
const linkMarkdown = (label, url, title) => `[${label}](${/[()]/.test(url) ? `<${url}>` : url}${title ? ` "${title}"` : ""})`;
function classifyUrl(raw) {
  const url = String(raw || "").trim(), xm = POST_URL.exec(url);
  if (xm) return { kind: "x", handle: /^i(?:\/web)?$/i.test(xm[1]) ? "" : xm[1], id: xm[2], url };
  const gm = GH_URL.exec(url);
  if (gm && !GH_PAGES.test(gm[1])) return {
    kind: "github", repo: gm[1].replace(/\.git$/i, ""), itemKind: gm[2] ? (gm[2].toLowerCase() === "pull" ? "pr" : "issue") : "repo", number: gm[3] ? +gm[3] : null, url };
  try { const u = new URL(url);
  if (u.protocol === "http:" || u.protocol === "https:") return {
    kind: "web", host: u.hostname.replace(/^www\./, ""), url: u.href };
  } catch {}
  return null;
}
function shortLabel(raw) {
  const info = classifyUrl(raw); if (!info) return String(raw || "").trim();
  if (info.kind === "x") return info.handle ? `@${info.handle}/${info.id.slice(-6)}` : `x.com/status/${info.id}`;
  if (info.kind === "github") return info.number ? `${info.repo}#${info.number}` : info.repo;
  try { const u = new URL(info.url), seg = u.pathname.replace(/\/+$/, "").split("/").filter(Boolean).slice(0, 2).join("/"), s = seg
    ? `${info.host}/${seg}` : info.host; return s.length > 48 ? `${s.slice(0, 45)}...` : s; } catch { return info.host; }
}
function formatPastedUrl(raw, { emptyLine = false } = {}) {
  const text = String(raw || "").trim(); if (!PLAIN_URL.test(text) || !classifyUrl(text)) return null;
  return linkMarkdown(escapeLabel(shortLabel(text)), text, emptyLine ? "card" : "");
}
function isEscaped(text, at) {
  let slashes = 0;
  while (text[at - slashes - 1] === "\\") slashes++;
  return slashes % 2 === 1;
}
function splitLabelWidth(raw) {
  const text = String(raw || ""), m = /\|(\d{2,4})$/.exec(text);
  return !m || +m[1] > MAX_W || isEscaped(text, m.index) ? { label: text, width: null } : { label: text.slice(0, m.index), width: clampWidth(+m[1]) };
}
function labelEnd(text, from) {
  let depth = 1, i = from + 1;
  for (; i < text.length && depth; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "[") depth++;
    else if (text[i] === "]") depth--;
  }
  return depth ? -1 : i - 1;
}
function urlEnd(text, from) {
  let depth = 0, i = from;
  for (; i < text.length && !/[\s<>]/.test(text[i]); i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "(") depth++;
    else if (text[i] === ")" && !depth--) break;
  }
  return depth > 0 ? -1 : i;
}
function parseNamed(text, start) {
  if (text[start] !== "[") return null;
  const close = labelEnd(text, start);
  if (close < 0 || text[close + 1] !== "(") return null;
  const angled = text[close + 2] === "<", from = close + 2 + (angled ? 1 : 0), to = angled ? text.indexOf(">", from) : urlEnd(text, from);
  const url = to < 0 ? "" : text.slice(from, to), urlStop = to + (angled ? 1 : 0);
  if (!PLAIN_URL.test(url)) return null;
  const rest = /^(?:\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?\s*\)\s*$/.exec(text.slice(urlStop));
  if (!rest) return null;
  return { labelFrom: start + 1, labelTo: close, urlStop, url, title: rest[1] ?? rest[2] ?? "", end: text.trimEnd().length };
}
function parseCardLine(line) {
  const text = String(line || ""), prefix = PREFIX.exec(text)[0], start = prefix.length, bare = BARE_LINK.exec(text.slice(start));
  if (bare) {
    const info = (bare[1] === "<") === (bare[3] === ">") ? classifyUrl(bare[2]) : null;
    return info?.kind !== "x" ? null : { prefix, label: shortLabel(bare[2]), width: null, ...info, title: "", isCard: true, bare: true, start, end: text.trimEnd().length };
  }
  const link = parseNamed(text, start), info = link && classifyUrl(link.url);
  if (!info) return null;
  const { label, width } = splitLabelWidth(text.slice(link.labelFrom, link.labelTo)), title = link.title;
  return { ...link, prefix, name: label, label: label || shortLabel(link.url), width, ...info, title, isCard: title.toLowerCase() === "card", bare: false, start };
}
const isTaken = link => Boolean(link.title) && !link.isCard;
function asText(name, url) {
  if (!name) return escapeLabel(shortLabel(url));
  const cut = splitLabelWidth(name);
  return cut.width === null ? name : `${cut.label}\\${name.slice(cut.label.length)}`;
}
function writeLink(text, link, label, isCard) {
  if (link.bare) return `${text.slice(0, link.start)}${linkMarkdown(label, link.url, isCard ? "card" : "")}${text.slice(link.end)}`;
  const tail = isCard === link.isCard ? text.slice(link.urlStop) : `${isCard ? ' "card"' : ""})${text.slice(link.end)}`;
  return text.slice(0, link.labelFrom) + label + text.slice(link.labelTo, link.urlStop) + tail;
}
function switchLineMode(line, mode = null) {
  const text = String(line || ""), link = parseCardLine(text);
  if (!link) return null;
  const isCard = mode === "card" ? true : mode === "link" ? false : !link.isCard;
  if (isCard === link.isCard) return { line: text, mode: isCard ? "card" : "link", url: link.url };
  if (isTaken(link)) return { taken: true };
  const own = link.bare ? "" : isCard ? text.slice(link.labelFrom, link.labelTo) : link.name;
  return { line: writeLink(text, link, asText(own, link.url), isCard), mode: isCard ? "card" : "link", url: link.url };
}
function resizeCardLine(line, width) {
  const text = String(line || ""), link = parseCardLine(text);
  if (!link) return null;
  if (isTaken(link)) return { taken: true };
  const w = clampWidth(width), name = link.bare ? "" : link.name;
  return { line: writeLink(text, link, `${name || escapeLabel(shortLabel(link.url))}|${w}`, true), width: w, url: link.url };
}
function protectedLines(lines, count = lines.length) {
  const classify = lineClassifier(), last = frontmatterLastLine(lines), blocked = new Uint8Array(count);
  for (let i = 0; i < count; i++) if (i <= last || classify(i ? lines[i] : lines[i].replace(/^\uFEFF/, "")).protected) blocked[i] = 1;
  return blocked;
}
function linkLines(text) {
  const lines = String(text || "").split("\n"), found = [];
  let blocked = null;
  lines.forEach((line, index) => {
    const link = line.includes("://") ? parseCardLine(line) : null;
    if (link && !(blocked ||= protectedLines(lines))[index]) found.push({ index, link });
  });
  return found;
}
const linkAt = (text, index) => linkLines(text).find(found => found.index === index)?.link || null;
const cardUrls = text => [...new Set(linkLines(text).filter(({ link }) => link.isCard).map(({ link }) => link.url))];
function sameUrl(a, b) {
  try { return new URL(a).href === new URL(b).href; } catch { return a === b; }
}
module.exports = {
  MIN_W, MAX_W, clampWidth, classifyUrl, shortLabel, formatPastedUrl, splitLabelWidth, parseCardLine, switchLineMode, resizeCardLine,
  protectedLines, linkLines, linkAt, cardUrls, sameUrl };
