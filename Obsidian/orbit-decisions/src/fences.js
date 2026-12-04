"use strict";

const MAX_SCAN_LINE = 4096;
const DECISION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const coreFences = () => require("../../orbit-core/markdown/fences");
const coreTally = () => require("../../orbit-core/collab/decisions-tally");

const normalizeQuotePrefix = q => (!q ? "" : /[ \t]$/.test(q) ? q : `${q} `);
const quoteBlankLine = p => { const s = String(p || ""), at = s.lastIndexOf(">"); return at >= 0 ? s.slice(0, at + 1) : ""; };

function unquote(line) {
  const raw = String(line ?? "");
  let i = 0, depth = 0;
  while (i < raw.length) {
    let k = i, s = 0;
    while (k < raw.length && s < 3 && (raw[k] === " " || raw[k] === "\t")) { k++; s++; }
    if (raw[k] !== ">") break;
    depth++;
    i = k + 1 + (raw[k + 1] === " " || raw[k + 1] === "\t" ? 1 : 0);
  }
  return { depth, quote: raw.slice(0, i), rest: raw.slice(i) };
}

function splitLinePrefix(line) {
  const { depth, quote, rest } = unquote(line);
  const indent = /^[ \t]*/.exec(rest)[0];
  return { depth, rawQuote: quote, quote: normalizeQuotePrefix(quote), indent, body: rest.slice(indent.length) };
}

const hasFence = raw => Boolean(raw) && raw.length <= MAX_SCAN_LINE && (raw.includes("```") || raw.includes("~~~"));
const fenceOpener = line => { const raw = String(line ?? ""); return hasFence(raw) ? coreFences().fenceOpener(raw) : null; };
const fenceCloses = (open, line) => { const raw = String(line ?? ""); return Boolean(open) && hasFence(raw) && coreFences().fenceCloses(open, raw); };
const fenceLeft = (open, line) => unquote(line).depth < open.depth;
const fencedBlocks = text => coreFences().fencedBlocks(text);
const isDecisionFence = info => coreTally().isDecisionFence(info);
const decisionBlocks = text => coreTally().decisionBlocks(text);

module.exports = {
  MAX_SCAN_LINE, DECISION_ID, normalizeQuotePrefix, quoteBlankLine, unquote, splitLinePrefix,
  fenceOpener, fenceCloses, fenceLeft, fencedBlocks, decisionBlocks, isDecisionFence,
};
