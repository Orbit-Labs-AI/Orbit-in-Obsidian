"use strict";

/**
 * Pure reference-block insertion and removal helpers for `orbit-decision` fences (`V2-ARCH-02`, `S4-13`).
 */

const { fenceOpener, fenceCloses, fenceLeft } = require("../markdown/fences");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isDecisionFence = (info) => String(info || "").split(/\s+/)[0] === "orbit-decision";

function splitQuoteIndent(line) {
  const s = String(line || "");
  let i = 0, depth = 0, quoteEnd = 0;
  while (i < s.length) {
    let ws = i;
    let count = 0;
    while (ws < s.length && count < 3 && (s[ws] === " " || s[ws] === "\t")) { ws++; count++; }
    if (s[ws] !== ">") break;
    depth++;
    i = ws + 1;
    if (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
    quoteEnd = i;
  }
  let indentStart = quoteEnd;
  let indentEnd = quoteEnd;
  while (indentEnd < s.length && (s[indentEnd] === " " || s[indentEnd] === "\t")) indentEnd++;
  const rawQuote = s.slice(0, quoteEnd);
  const indent = s.slice(indentStart, indentEnd);
  const body = s.slice(indentEnd);
  let normalizedQuote = "";
  if (depth > 0) {
    const segs = [];
    for (let k = 0; k < rawQuote.length; k++) {
      if (rawQuote[k] === ">") segs.push(">");
    }
    normalizedQuote = `${segs.join(" ")} `;
  }
  return { depth, rawQuote, quote: normalizedQuote, indent, body };
}

function listMarkerWidth(body) {
  if (body.length < 2) return 0;
  const first = body[0];
  if ((first === "-" || first === "*" || first === "+") && (body[1] === " " || body[1] === "\t")) return 2;
  let i = 0;
  while (i < body.length && i < 9 && body[i] >= "0" && body[i] <= "9") i++;
  if (i > 0 && i < body.length - 1 && (body[i] === "." || body[i] === ")") && (body[i + 1] === " " || body[i + 1] === "\t")) return i + 2;
  return 0;
}

function quoteBlankOf(prefix) {
  if (!prefix || !prefix.includes(">")) return "";
  let last = prefix.length;
  while (last > 0 && (prefix[last - 1] === " " || prefix[last - 1] === "\t")) last--;
  return prefix.slice(0, last);
}

function insertionContext(lines, clamped) {
  const at = clamped - 1;
  const prev = at >= 0 ? splitQuoteIndent(lines[at]) : null;
  const next = clamped < lines.length ? splitQuoteIndent(lines[clamped]) : null;
  if (prev && prev.depth > 0) {
    const insideCallout = (() => {
      for (let i = at; i >= 0; i--) {
        const p = splitQuoteIndent(lines[i]);
        if (!p.depth) return false;
        if (/^\[![^\]]+\]/.test(p.body)) return true;
      }
      return false;
    })();
    const keepQuote = (next && next.depth > 0) || insideCallout || prev.body.trim().length > 0;
    if (keepQuote) {
      const targetDepth = next && next.depth > 0 ? Math.min(prev.depth, next.depth) : prev.depth;
      const quote = targetDepth === prev.depth ? prev.quote : `${Array(targetDepth).fill(">").join(" ")} `;
      const mw = listMarkerWidth(prev.body);
      const listIndent = mw > 0 ? `${prev.indent}${" ".repeat(mw)}` : (prev.indent.length > 0 && (!next || next.indent.length > 0 || prev.indent.length < 4) ? prev.indent : "");
      return `${quote}${listIndent}`;
    }
  }
  if (prev) {
    const mw = listMarkerWidth(prev.body);
    if (mw > 0) return `${prev.indent}${" ".repeat(mw)}`;
    if (prev.indent.length > 0 && ((next && next.indent.length > 0) || prev.indent.length < 4)) return prev.indent;
  }
  if (next && next.depth > 0 && clamped === 0) return next.quote;
  return "";
}

function blockText(id, eol = "\n", prefix = "") {
  if (!UUID_RE.test(id)) throw new Error("Invalid decision ID.");
  return [`${prefix}\`\`\`orbit-decision`, `${prefix}{ "id": "${id}" }`, `${prefix}\`\`\``].join(eol);
}

function openFenceBefore(lines, clamped) {
  let open = null;
  for (let i = 0; i < clamped; i++) {
    const line = lines[i];
    if (open) {
      if (fenceLeft(open, line)) open = null;
      else if (fenceCloses(open, line)) { open = null; continue; }
      else continue;
    }
    open = fenceOpener(line);
  }
  return open;
}

function insertBlock(raw, id, line) {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const clamped = Math.max(0, Math.min(lines.length, Number.isInteger(line) ? line : lines.length));
  const at = clamped - 1;
  const open = openFenceBefore(lines, clamped);
  if (open) throw new Error(`Cannot place a decision block inside an open ${open.marker[0] === "`" ? "code" : "tilde"} fence.`);
  const prefix = insertionContext(lines, clamped);
  const sep = quoteBlankOf(prefix);
  const hasBody = text => Boolean(splitQuoteIndent(text).body.trim());
  let before = clamped > 0 && hasBody(lines[at]);
  let after = clamped < lines.length && hasBody(lines[clamped]);
  if (!before && lines[at]?.startsWith("---") && lines.slice(0, at + 1).some((entry, idx) => idx < at && entry.startsWith("---"))) before = true;
  if (!after && /^#{1,6}\s/.test(splitQuoteIndent(lines[clamped] || "").body)) after = true;
  const insertion = [
    ...(before ? [sep] : []),
    ...blockText(id, eol, prefix).split(eol),
    ...(after ? [sep] : []),
  ];
  const trailing = raw.endsWith(eol);
  lines.splice(clamped, 0, ...insertion);
  const next = lines.join(eol);
  return trailing || next.endsWith(eol) ? next : `${next}${eol}`;
}

function removeBlock(raw, id) {
  if (!DECISION_UUID.test(String(id || ""))) return raw;
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const wanted = String(id).toLowerCase();
  let fence = null;
  let match = null;
  let body = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const open = fenceOpener(line);
      if (open) {
        fence = { ...open, start: i };
        body = [];
      }
      continue;
    }
    if (fenceLeft(fence, line)) {
      fence = null;
      i--;
      continue;
    }
    if (fenceCloses(fence, line)) {
      if (isDecisionFence(fence.info)) {
        try {
          if (String(JSON.parse(body.join("\n").trim())?.id || "").toLowerCase() === wanted) {
            match = { start: fence.start, end: i };
            break;
          }
        } catch { /* Not a reference block. */ }
      }
      fence = null;
      continue;
    }
    body.push(splitQuoteIndent(line).body ? line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, "").slice(Math.min(splitQuoteIndent(line).indent.length, fence.indent)) : "");
  }
  if (!match) return raw;
  let from = match.start;
  let count = match.end - match.start + 1;
  const lastContentIdx = raw.endsWith(eol) ? lines.length - 1 : lines.length;
  const isBlankOrQuoteBlank = idx => idx >= 0 && idx < lastContentIdx && !splitQuoteIndent(lines[idx]).body.trim();
  if (isBlankOrQuoteBlank(from + count)) count++;
  else if (isBlankOrQuoteBlank(from - 1)) {
    from--;
    count++;
  }
  lines.splice(from, count);
  return lines.join(eol);
}

module.exports = { blockText, insertBlock, removeBlock, fenceLeft, fenceOpener, fenceCloses, isDecisionFence };
