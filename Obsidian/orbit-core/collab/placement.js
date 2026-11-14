"use strict";

/**
 * Pure reference-block insertion and removal helpers for `orbit-decision` fences (`V2-ARCH-02`).
 */

const { fenceOpener, fenceCloses, fenceLeft } = require("../markdown/fences");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isDecisionFence = (info) => String(info || "").split(/\s+/)[0] === "orbit-decision";

function blockText(id, eol = "\n") {
  if (!UUID_RE.test(id)) throw new Error("Invalid decision ID.");
  return ["```orbit-decision", `{ "id": "${id}" }`, "```"].join(eol);
}

function insertBlock(raw, id, line) {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const clamped = Math.max(0, Math.min(lines.length, Number.isInteger(line) ? line : lines.length));
  const at = clamped - 1;
  const open = fenceLeft(lines, clamped);
  if (open) throw new Error(`Cannot place a decision block inside an open ${open.char === "`" ? "code" : "tilde"} fence.`);
  let before = clamped > 0 && lines[at].trim() !== "";
  let after = clamped < lines.length && lines[clamped].trim() !== "";
  if (!before && lines[at]?.startsWith("---") && lines.slice(0, at + 1).some((entry, idx) => idx < at && entry.startsWith("---"))) before = true;
  if (!after && /^#{1,6}\s/.test(lines[clamped] || "")) after = true;
  const insertion = `${before ? eol : ""}${blockText(id, eol)}${after ? eol : ""}`.split(eol);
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
    if (fenceCloses(line, fence)) {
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
    body.push(line);
  }
  if (!match) return raw;
  let from = match.start;
  let count = match.end - match.start + 1;
  if (from + count < lines.length && lines[from + count].trim() === "") count++;
  else if (from > 0 && lines[from - 1].trim() === "") {
    from--;
    count++;
  }
  lines.splice(from, count);
  return lines.join(eol);
}

module.exports = { blockText, insertBlock, removeBlock, fenceLeft, fenceOpener, fenceCloses, isDecisionFence };
