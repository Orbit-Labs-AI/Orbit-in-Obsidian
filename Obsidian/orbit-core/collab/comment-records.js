"use strict";

const KINDS = Object.freeze(["frontmatter", "heading", "paragraph", "list", "item", "code", "math", "table", "callout", "quote", "embed", "rule", "footnote", "html", "comment"]);
const MAX_HEADINGS = 6, MAX_TITLE = 120, SIGNATURE_SIZE = 16;
const QUOTE_MAX = 1000, END_TEXT = 48, MAX_OFFSET = 1048576, COMMENT_FORMAT = 2;
const ORIGIN_STATES = Object.freeze(["range", "document", "detached"]);
const MODES = Object.freeze(["text", "structure"]);
const HASH = /^[0-9a-f]{64}$/, BLOB = /^[0-9a-f]{40}$/;
const ORIGIN_KEYS = "block,endLine,from,headings,length,line,quote,state,to,version";
const RANGE_KEYS = "anchor,end,length,mode,start,structure";
const END_KEYS = "block,context,inner,line,offset,quote";
const END_BLOCK_KEYS = "headings,index,kind,ordinal";
const STRUCTURE_KEYS = "count,head,headings,index,info,kind,level,lines,ordinal,signature,size,tail";
const BLOCKS = new Set([...KINDS, "document"]);
const FORMAT_FIELDS = Object.freeze(["authors", "agent", "origin", "range"]);

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const keysOf = value => Object.keys(value).sort().join(",");
const offset = value => Number.isInteger(value) && value >= 0 && value <= MAX_OFFSET;
const shortText = (value, max) => typeof value === "string" && value.length <= max && !value.includes("\0");
const headingList = value => Array.isArray(value) && value.length <= MAX_HEADINGS && value.every(item => shortText(item, MAX_TITLE));

function validateOrigin(value) {
  const fail = () => { throw new Error("Invalid comment origin."); };
  if (!plain(value) || keysOf(value) !== ORIGIN_KEYS || !plain(value.version) || keysOf(value.version) !== "blob,hash") fail();
  if (!HASH.test(value.version.hash) || !BLOB.test(value.version.blob) || !ORIGIN_STATES.includes(value.state)) fail();
  if (!shortText(value.quote, QUOTE_MAX + 2) || ![value.length, value.from, value.to, value.line, value.endLine].every(offset) || value.to < value.from || value.endLine < value.line) fail();
  if (!headingList(value.headings) || !BLOCKS.has(value.block)) fail();
  if (value.state === "range" ? !value.quote || value.length < 1 : value.quote || value.length || value.from || value.to) fail();
  return value;
}

function validEnd(value) {
  return plain(value) && keysOf(value) === END_KEYS && offset(value.offset) && offset(value.line) && offset(value.inner) && shortText(value.quote, END_TEXT) && shortText(value.context, END_TEXT)
    && plain(value.block) && keysOf(value.block) === END_BLOCK_KEYS && BLOCKS.has(value.block.kind) && headingList(value.block.headings) && offset(value.block.index) && offset(value.block.ordinal);
}

function validStructure(value) {
  return plain(value) && keysOf(value) === STRUCTURE_KEYS && KINDS.includes(value.kind) && headingList(value.headings) && [value.index, value.count, value.ordinal, value.level, value.size, value.lines].every(offset)
    && shortText(value.info, 40) && shortText(value.head, 64) && shortText(value.tail, 64) && Array.isArray(value.signature) && (value.signature.length === 0 || value.signature.length === SIGNATURE_SIZE)
    && value.signature.every(item => Number.isInteger(item) && item >= 0 && item <= 0xffffffff);
}

function validateRange(value) {
  if (!plain(value) || keysOf(value) !== RANGE_KEYS || !HASH.test(value.anchor) || !MODES.includes(value.mode) || !offset(value.length) || value.length < 1
    || !validEnd(value.start) || !validEnd(value.end) || value.end.offset - value.start.offset !== value.length
    || (value.mode === "structure" ? !validStructure(value.structure) : value.structure !== null)) throw new Error("Invalid comment range.");
  return value;
}

function commentFormatOf(values) {
  return values && Array.isArray(values.authors) && values.authors.length ? COMMENT_FORMAT : 1;
}

module.exports = { KINDS, MAX_HEADINGS, MAX_TITLE, SIGNATURE_SIZE, QUOTE_MAX, END_TEXT, MAX_OFFSET, COMMENT_FORMAT, FORMAT_FIELDS, ORIGIN_STATES, MODES, validateOrigin, validateRange, commentFormatOf };
