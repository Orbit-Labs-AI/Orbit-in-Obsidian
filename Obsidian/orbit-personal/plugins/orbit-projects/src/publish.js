"use strict";
const { splitFrontmatter } = require("../../../../orbit-core/markdown/frontmatter");
const { codeSpanEnd, lineClassifier } = require("../../../../orbit-core/markdown/fences");
const { parseParenTarget, unesc } = require("../../../../orbit-core/markdown/link-target");

const WEB_SCHEME = /^(?:https?|mailto|ftps?|sftp|ssh|git|tel|doi|ircs?|xmpp):/i;
const LOCAL_ADDRESS = /<(?:obsidian|file|app|vscode(?:-insiders)?|cursor):[^>\s]*>|\b(?:obsidian|file|app|vscode(?:-insiders)?|cursor):\/{1,3}[^\s)>\]]*/gi;
const PROPERTIES = /^\uFEFF?---\n(?:[^]*?\n)??---[ \t]*(?:\n|$)/;
const VAULT_BLOCK = /^(?:base|dataview(?:js)?|query|tasks|orbit-[a-z-]+)(?![\w-])/i;
const INLINE_MATH = /\$\$[^]*?\$\$|\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)/y;
const DEFINITION = /^ {0,3}\[(?!\^)(?:\\.|[^\\\]\n])+\]:[ \t]*(?:<([^>\n]*)>|(\S+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/;
const OPEN_DEFINITION = /^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*$/, QUOTE_MARKS = /^(?: {0,3}>[ \t]?)+/;
const HTML_LINK = /<a\b([^>]{0,2000})>([\s\S]{0,2000}?)<\/a\s*>/gi;
const HTML_MEDIA = /<(?:img|image|video|audio|source|iframe|embed|object)\b([^>]{0,2000})>/gi;
const TASK_MARK = /[ \t]+\^orbit-[0-9a-f-]{36}(?=[ \t]*$)/gm;
const PICTURE_SIZE = /^\d+(?:x\d+)?$/;
const PARAGRAPHS = /(\n[ \t]*\n)/;

const onWeb = target => WEB_SCHEME.test(target);
const inVault = target => Boolean(target?.trim()) && !target.trim().startsWith("#") && !onWeb(target.trim());

const isComment = open => open?.kind === "comment" || open?.kind === "html";
function visibleParts(body, stats) {
  const classify = lineClassifier(), parts = [];
  let hidden = false, isQuery = false;
  for (const line of body.split("\n")) {
    const { comments = [], inFence, inMath, mathEnd, open, fenceOpen, fenceClose } = classify(line);
    if (fenceOpen) {
      isQuery = open?.kind === "code" && VAULT_BLOCK.test(open.info);
      if (isQuery) stats.queries++;
    }
    if (isQuery && inFence) { isQuery = !fenceClose; continue; }
    isQuery = false;
    const code = inFence || (inMath && mathEnd === undefined), last = parts.at(-1);
    const text = comments.reduceRight((kept, [from, to]) => kept.slice(0, from) + kept.slice(to), line);
    stats.comments += comments.length - (hidden && comments.length ? 1 : 0);
    hidden = isComment(open);
    if (last?.code === code) last.lines.push(text);
    else parts.push({ code, lines: [text] });
  }
  return parts.map(({ code, lines }) => ({ code, text: lines.join("\n") }));
}

function withoutCode(text, change) {
  let mark = "\uE000";
  while (text.includes(mark)) mark += "\uE000";
  const kept = [];
  const masked = text.split(PARAGRAPHS).map(chunk => {
    let out = "";
    for (let at = 0; at < chunk.length;) {
      let end = at + (chunk[at] === "\\" ? 2 : 1), isKept = false;
      if (chunk[at] === "`") {
        const run = /^`+/.exec(chunk.slice(at))[0].length;
        end = codeSpanEnd(chunk, at);
        isKept = end > at + run;
      } else if (chunk[at] === "$") {
        INLINE_MATH.lastIndex = at;
        const math = INLINE_MATH.exec(chunk);
        if (math) { end = at + math[0].length; isKept = true; }
      }
      const piece = chunk.slice(at, end);
      out += isKept ? `${mark}${kept.push(piece) - 1}\uE001` : piece;
      at = end;
    }
    return out;
  }).join("");
  return change(masked).replace(new RegExp(`${mark}(\\d+)\uE001`, "g"), (_, index) => kept[Number(index)]);
}

function wikilinkText(inner, isEmbed, stats) {
  const [target, alias = ""] = inner.split(/\\?\|/).map(part => part.trim());
  stats.wikilinks++;
  if (isEmbed) {
    stats.embeds++;
    return PICTURE_SIZE.test(alias) ? "" : alias;
  }
  const [page, ...headings] = target.split("#").map(part => part.trim());
  return alias || [page.split("/").pop().replace(/\.md$/i, ""), ...headings].filter(Boolean).join(" > ");
}

function rewriteLinks(text, stats) {
  const ends = new Map(), opened = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "[") opened.push(i);
    else if (text[i] === "]" && opened.length) ends.set(opened.pop(), i);
  }
  let out = "";
  for (let at = 0; at < text.length;) {
    if (text[at] === "\\") { out += text.slice(at, at + 2); at += 2; continue; }
    const isImage = text[at] === "!" && text[at + 1] === "[", open = isImage ? at + 1 : at;
    if (text[open] !== "[") { out += text[at++]; continue; }
    if (text[open + 1] === "[") {
      const end = text.indexOf("]]", open + 2), inner = end < 0 ? "\n" : text.slice(open + 2, end);
      if (!inner.includes("\n")) { out += wikilinkText(inner, isImage, stats); at = end + 2; continue; }
    }
    const close = ends.get(open), link = close !== undefined && text[close + 1] === "(" ? parseParenTarget(text, close + 1) : null;
    if (!link) { out += text.slice(at, open + 1); at = open + 1; continue; }
    const label = isImage ? text.slice(open + 1, close) : rewriteLinks(text.slice(open + 1, close), stats);
    if (inVault(link.target)) {
      if (isImage) stats.embeds++; else stats.links++;
      out += isImage && PICTURE_SIZE.test(label.trim()) ? "" : label;
    } else if (link.title === "card" || link.title === "nocard") {
      stats.cards++;
      out += `[${label.replace(/(?<!\\)\|\d{2,4}$/, "").trim()}](${link.rawDest})`;
    } else out += `${text.slice(at, open)}[${label}${text.slice(close, link.end)}`;
    at = link.end;
  }
  return out;
}

const attributeOf = (attributes, name) => {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attributes);
  return found ? found[1] ?? found[2] ?? found[3] : "";
};
function withoutLocalDefinitions(text) {
  const lines = text.split("\n");
  return lines.filter((line, i) => {
    const own = line.replace(QUOTE_MARKS, ""), goesOn = OPEN_DEFINITION.test(own) && lines[i + 1] !== undefined;
    const found = DEFINITION.exec(goesOn ? `${own} ${lines[i + 1].replace(QUOTE_MARKS, "").trim()}` : own);
    if (!found || !inVault(unesc(found[1] ?? found[2]))) return true;
    if (goesOn) lines[i + 1] = "";
    return false;
  }).join("\n");
}
function withoutLocalHtml(text, stats) {
  return text
    .replace(HTML_LINK, (whole, attributes, inner) => (inVault(attributeOf(attributes, "href")) ? (stats.links++, inner) : whole))
    .replace(HTML_MEDIA, (whole, attributes) => {
      const sources = [...attributeOf(attributes, "srcset").split(",").map(source => source.trim().split(/\s+/)[0]), ...["src", "poster", "data", "href", "xlink:href"].map(name => attributeOf(attributes, name))];
      if (!sources.some(inVault)) return whole;
      stats.embeds++;
      return attributeOf(attributes, "alt");
    });
}
function publicProse(text, stats) {
  return withoutCode(text, masked => withoutLocalHtml(withoutLocalDefinitions(masked), stats)
    .split(PARAGRAPHS).map(paragraph => rewriteLinks(paragraph, stats)).join("")
    .replace(LOCAL_ADDRESS, "").replace(TASK_MARK, "").replace(/\n{3,}/g, "\n\n"));
}
function preparePublishPayload(rawMarkdown, fallbackTitle = "Untitled") {
  const stats = { frontmatter: 0, comments: 0, cards: 0, wikilinks: 0, links: 0, embeds: 0, queries: 0 };
  const text = String(rawMarkdown || "").replace(/\r\n/g, "\n"), properties = PROPERTIES.exec(text), rest = splitFrontmatter(text, null);
  const page = properties ? text.slice(properties[0].length) : rest.body;
  if (properties || rest.hasFrontmatter) stats.frontmatter = 1;
  const parts = visibleParts(page, stats).map(part => ({ code: part.code, text: part.code ? part.text : publicProse(part.text, stats) }));
  let title = "";
  for (const part of parts) {
    const heading = part.code ? null : /^#[ \t]+([^\n]+)\n?/m.exec(part.text);
    if (!heading) continue;
    title = heading[1].trim();
    part.text = part.text.slice(0, heading.index) + part.text.slice(heading.index + heading[0].length);
    break;
  }
  return {
    title: title || String(fallbackTitle || "Untitled").trim(),
    body: parts.map(part => part.text).join("\n").trim(),
    stripped: stats,
  };
}
module.exports = { preparePublishPayload };
