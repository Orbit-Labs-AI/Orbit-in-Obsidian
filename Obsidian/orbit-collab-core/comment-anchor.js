"use strict";

const { digest, safePath } = require("./markdown");
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const normalized = text => text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
function validateAnchor(anchor) {
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)
    || Object.keys(anchor).sort().join(",") !== "documentHash,documentKey,from,kind,path,prefix,quote,suffix,textHash,to"
    || !safePath(anchor.path) || !HASH.test(anchor.documentHash) || !HASH.test(anchor.textHash)
    || !(anchor.documentKey === "" || UUID.test(anchor.documentKey)) || !["document", "range"].includes(anchor.kind)
    || !Number.isInteger(anchor.from) || !Number.isInteger(anchor.to) || anchor.from < 0 || anchor.to < anchor.from || anchor.to > 1048576
    || ["quote", "prefix", "suffix"].some(key => typeof anchor[key] !== "string" || anchor[key].includes("\0"))
    || anchor.quote.length > 4000 || anchor.prefix.length > 64 || anchor.suffix.length > 64) throw new Error("Invalid document comment anchor.");
  if (anchor.kind === "document" ? anchor.from !== 0 || anchor.to !== 0 || anchor.quote || anchor.prefix || anchor.suffix
    : !anchor.quote.trim() || anchor.to - anchor.from !== anchor.quote.length) throw new Error("Invalid document comment range.");
  return anchor;
}
function captureAnchor(path, raw, { from = 0, to = 0, documentKey = "" } = {}) {
  const text = normalized(raw), kind = from === to ? "document" : "range";
  if (to > text.length) throw new Error("Selection is outside the saved document.");
  return validateAnchor({ kind, path, documentKey, documentHash: digest(raw), textHash: digest(text),
    from: kind === "range" ? from : 0, to: kind === "range" ? to : 0,
    quote: kind === "range" ? text.slice(from, to) : "", prefix: kind === "range" ? text.slice(Math.max(0, from - 64), from) : "",
    suffix: kind === "range" ? text.slice(to, to + 64) : "" });
}
function resolveAnchor(anchor, raw) {
  validateAnchor(anchor);
  const text = normalized(raw);
  if (anchor.kind === "document") return { status: "attached", from: 0, to: 0, line: 0 };
  if (digest(text) === anchor.textHash && text.slice(anchor.from, anchor.to) === anchor.quote) {
    return { status: "attached", from: anchor.from, to: anchor.to, line: text.slice(0, anchor.from).split("\n").length - 1 };
  }
  // Never pick the closest duplicate. Context must still match exactly after drift.
  const hits = []; let at = text.indexOf(anchor.quote);
  while (at !== -1 && hits.length < 2) { hits.push(at); at = text.indexOf(anchor.quote, at + 1); }
  if (hits.length > 1) return { status: "ambiguous" };
  if (!hits.length) return { status: "detached" };
  const from = hits[0], to = from + anchor.quote.length;
  if (text.slice(Math.max(0, from - anchor.prefix.length), from) !== anchor.prefix || text.slice(to, to + anchor.suffix.length) !== anchor.suffix) return { status: "detached" };
  return { status: "attached", from, to, line: text.slice(0, from).split("\n").length - 1 };
}
function commentTopic(values) {
  return values.documentId ? { kind: "document", id: values.documentId } : values.decisionId ? { kind: "decision", id: values.decisionId } : { kind: "task", id: values.taskId };
}
module.exports = { captureAnchor, resolveAnchor, validateAnchor, normalized, commentTopic };
