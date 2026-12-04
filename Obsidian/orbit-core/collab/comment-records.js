"use strict";

const KINDS = Object.freeze(["frontmatter", "heading", "paragraph", "list", "item", "code", "math", "table", "callout", "quote", "embed", "rule", "footnote", "html", "comment"]);
const MAX_HEADINGS = 6, MAX_TITLE = 120, SIGNATURE_SIZE = 16, QUOTE_MAX = 1000, END_TEXT = 48, MAX_OFFSET = 1048576;
const ORIGIN_STATES = Object.freeze(["range", "document", "detached"]), MODES = Object.freeze(["text", "structure"]);
const AUTHORSHIP_FIELDS = Object.freeze(["authors", "agent"]), PLACEMENT_FIELDS = Object.freeze(["origin", "range"]);
const HASH = /^[0-9a-f]{64}$/, BLOB = /^[0-9a-f]{40}$/, BLOCKS = new Set([...KINDS, "document"]);

const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const hasKeys = (v, ks) => plain(v) && Object.keys(v).sort().join(",") === ks;
const offset = v => Number.isInteger(v) && v >= 0 && v <= MAX_OFFSET;
const shortText = (v, max) => typeof v === "string" && v.length <= max && !v.includes("\0");
const headingList = v => Array.isArray(v) && v.length <= MAX_HEADINGS && v.every(x => shortText(x, MAX_TITLE));

function validateOrigin(v) {
  if (!hasKeys(v, "block,endLine,from,headings,length,line,quote,state,to,version") || !hasKeys(v.version, "blob,hash")
    || !HASH.test(v.version.hash) || !BLOB.test(v.version.blob) || !ORIGIN_STATES.includes(v.state)
    || !shortText(v.quote, QUOTE_MAX + 2) || ![v.length, v.from, v.to, v.line, v.endLine].every(offset) || v.to < v.from || v.endLine < v.line
    || !headingList(v.headings) || !BLOCKS.has(v.block)
    || (v.state === "range" ? !v.quote || v.length < 1 : v.quote || v.length || v.from || v.to)) throw new Error("Invalid comment origin.");
  return v;
}

const validEnd = v => hasKeys(v, "block,context,inner,line,offset,quote") && offset(v.offset) && offset(v.line) && offset(v.inner)
  && shortText(v.quote, END_TEXT) && shortText(v.context, END_TEXT) && hasKeys(v.block, "headings,index,kind,ordinal")
  && BLOCKS.has(v.block.kind) && headingList(v.block.headings) && offset(v.block.index) && offset(v.block.ordinal);

const validStructure = v => hasKeys(v, "count,head,headings,index,info,kind,level,lines,ordinal,signature,size,tail")
  && KINDS.includes(v.kind) && headingList(v.headings) && [v.index, v.count, v.ordinal, v.level, v.size, v.lines].every(offset)
  && shortText(v.info, 40) && shortText(v.head, 64) && shortText(v.tail, 64) && Array.isArray(v.signature)
  && (v.signature.length === 0 || v.signature.length === SIGNATURE_SIZE) && v.signature.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff);

function validateRange(v) {
  if (!hasKeys(v, "anchor,end,length,mode,start,structure") || !HASH.test(v.anchor) || !MODES.includes(v.mode) || !offset(v.length) || v.length < 1
    || !validEnd(v.start) || !validEnd(v.end) || v.end.offset - v.start.offset !== v.length
    || (v.mode === "structure" ? !validStructure(v.structure) : v.structure !== null)) throw new Error("Invalid comment range.");
  return v;
}

module.exports = {
  KINDS, MAX_HEADINGS, MAX_TITLE, SIGNATURE_SIZE, QUOTE_MAX, END_TEXT, MAX_OFFSET,
  AUTHORSHIP_FIELDS, PLACEMENT_FIELDS, ORIGIN_STATES, MODES, validateOrigin, validateRange,
};
