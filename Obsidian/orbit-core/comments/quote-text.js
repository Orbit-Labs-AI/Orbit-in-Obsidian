"use strict";

const { quoteMarkdown, normalize } = require("../collab/excerpt");

const FOLDED_QUOTE_CHARS = 4000, FULL_QUOTE_CHARS = 200000, CUT_MARK = "\n…\n";

function sameQuote(slice, quote) {
  if (typeof slice !== "string" || typeof quote !== "string" || !quote) return false;
  if (slice === quote) return true;
  const cut = quote.indexOf(CUT_MARK);
  if (cut <= 0) return false;
  const head = quote.slice(0, cut), tail = quote.slice(cut + CUT_MARK.length);
  return slice.length >= head.length + tail.length && slice.startsWith(head) && slice.endsWith(tail);
}

function markdownOf(text, from, to) {
  const full = quoteMarkdown(text, from, to, { maxChars: FULL_QUOTE_CHARS });
  if (full.length <= FOLDED_QUOTE_CHARS) return { markdown: full, full: "" };
  return { markdown: quoteMarkdown(text, from, to, { maxChars: FOLDED_QUOTE_CHARS }), full };
}

function threadQuote(anchor, noteText = null) {
  const shown = anchor?.quote || anchor?.original || "";
  if (!anchor || anchor.mode === "document" || !shown) return { markdown: "", full: "", source: "none" };
  const { from, to } = anchor;
  const text = typeof noteText === "string" ? normalize(noteText) : null;
  if (text !== null && anchor.quote && Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to > from && to <= text.length && sameQuote(text.slice(from, to), anchor.quote)) {
    const found = markdownOf(text, from, to);
    if (found.markdown.trim()) return { ...found, source: "note" };
  }
  const found = markdownOf(shown, 0, shown.length);
  return { markdown: found.markdown.trim() ? found.markdown : shown, full: found.full, source: anchor.quote ? "quote" : "original" };
}

function anchorQuote(anchor, snapshot = null, location = null) {
  if (anchor?.kind !== "range" || typeof anchor.quote !== "string" || !anchor.quote) return { markdown: "", full: "", source: "none" };
  const text = typeof snapshot?.text === "string" ? normalize(snapshot.text) : null, inside = (from, to) => Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to > from && to <= text.length;
  if (text !== null && location?.status === "attached" && snapshot.hash && snapshot.hash === location.documentHash && inside(location.from, location.to)) {
    const found = markdownOf(text, location.from, location.to);
    if (found.markdown.trim()) return { ...found, source: "note" };
  }
  if (text !== null && snapshot.hash === anchor.documentHash && inside(anchor.from, anchor.to) && sameQuote(text.slice(anchor.from, anchor.to), anchor.quote)) {
    const found = markdownOf(text, anchor.from, anchor.to);
    if (found.markdown.trim()) return { ...found, source: "note" };
  }
  const found = markdownOf(anchor.quote, 0, anchor.quote.length);
  return { markdown: found.markdown.trim() ? found.markdown : anchor.quote, full: found.full, source: "quote" };
}

module.exports = { FOLDED_QUOTE_CHARS, FULL_QUOTE_CHARS, sameQuote, threadQuote, anchorQuote };
