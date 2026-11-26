import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const crypto = require("node:crypto");
const anchors = require("../collab/comment-anchor.js");
const { digest } = require("../markdown/markdown.js");

function measure(run) {
  const update = crypto.Hash.prototype.update;
  const indexOf = String.prototype.indexOf;
  const work = { fullHashes: 0, newlineScans: 0 };
  crypto.Hash.prototype.update = function (data, ...rest) {
    if (typeof data === "string" && data.length > 100000) work.fullHashes++;
    return update.call(this, data, ...rest);
  };
  String.prototype.indexOf = function (needle, ...rest) {
    if (needle === "\n") work.newlineScans++;
    return indexOf.call(this, needle, ...rest);
  };
  try {
    run();
  } finally {
    crypto.Hash.prototype.update = update;
    String.prototype.indexOf = indexOf;
  }
  return work;
}

function largeNote(seed, lines = 12000) {
  return Array.from({ length: lines }, (_, index) => `Line ${index} of note ${seed} with enough words to be long`).join("\n");
}

function rangeAnchor(text, line, path = "Notes/n.md") {
  const from = text.indexOf(`Line ${line} `);
  return anchors.captureAnchor(path, text, { from, to: from + 20 });
}

describe("comment anchors on large notes", () => {
  it("a document anchor attaches without hashing or reading the note", () => {
    const text = largeNote("doc");
    const anchor = anchors.captureAnchor("Notes/n.md", text, {});
    let result = null;
    const work = measure(() => { result = anchors.resolveAnchor(anchor, `${text}\nmore`); });
    assert.deepEqual(result, { status: "attached", from: 0, to: 0, line: 0, exact: true, quote: "", strong: true });
    assert.deepEqual(work, { fullHashes: 0, newlineScans: 0 });
  });

  it("threads of two large notes resolved in turn hash each note once and index its lines once", () => {
    const a = largeNote("a"), b = largeNote("b");
    const listA = Array.from({ length: 10 }, (_, index) => rangeAnchor(a, 100 + index * 900));
    const listB = Array.from({ length: 10 }, (_, index) => rangeAnchor(b, 100 + index * 900));
    const editedA = `New first line\n${a}`, editedB = `New first line\n${b}`;
    const lines = editedA.split("\n").length;
    const results = [];
    const work = measure(() => {
      for (let index = 0; index < 10; index++) results.push(anchors.resolveAnchor(listA[index], editedA), anchors.resolveAnchor(listB[index], editedB));
    });
    assert.equal(work.fullHashes, 2);
    assert.ok(work.newlineScans <= 2 * 2 * (lines + 1), `${work.newlineScans} newline scans for two notes of ${lines} lines`);
    assert.deepEqual(results.slice(0, 2).map(result => [result.status, result.line]), [["attached", 101], ["attached", 101]]);
  });

  it("a note's hash given by its caller is used when the note needs no normalization", () => {
    const text = largeNote("given");
    const anchor = rangeAnchor(text, 500);
    const edited = `Changed first line\n${text}`;
    const known = digest(edited);
    let result = null;
    const work = measure(() => { result = anchors.resolveAnchor(anchor, edited, [], { documentHash: known }); });
    assert.equal(work.fullHashes, 0);
    assert.equal(result.line, 501);
    const crlf = `Other first line\r\n${text}`;
    const crlfHash = digest(crlf);
    assert.equal(measure(() => anchors.resolveAnchor(anchor, crlf, [], { documentHash: crlfHash })).fullHashes, 1);
  });
});

describe("comment anchor caches", () => {
  it("the cached notes stay within DOC_CACHE_MAX_CHARS, so the oldest note is hashed again once the budget is spent", () => {
    const noteLength = 250000;
    const notes = Array.from({ length: Math.ceil(anchors.DOC_CACHE_MAX_CHARS / noteLength) + 1 }, (_, index) => `${String(index).padStart(6, "0")} ${"word ".repeat(noteLength / 5)}`.slice(0, noteLength));
    const anchor = text => anchors.captureAnchor("Notes/n.md", text, { from: 0, to: 12 });
    const list = notes.map(anchor);
    for (let index = 0; index < notes.length; index++) anchors.resolveAnchor(list[index], `${notes[index]} edited`);
    assert.equal(measure(() => anchors.resolveAnchor(list.at(-1), `${notes.at(-1)} edited`)).fullHashes, 0);
    assert.equal(measure(() => anchors.resolveAnchor(list[0], `${notes[0]} edited`)).fullHashes, 1);
  });
});

describe("anchor revisions", () => {
  it("an anchor's revision hash is computed once per anchor object, also for anchors never validated before", () => {
    const text = "Intro text before the passage that the member chose to discuss today.";
    const anchor = { ...anchors.captureAnchor("Notes/n.md", text, { from: 6, to: 30 }) };
    const update = crypto.Hash.prototype.update;
    let hashes = 0;
    crypto.Hash.prototype.update = function (...args) { hashes++; return update.apply(this, args); };
    let first, second;
    try {
      first = anchors.anchorHash(anchor);
      second = anchors.anchorHash(anchor);
    } finally {
      crypto.Hash.prototype.update = update;
    }
    assert.equal(first, second);
    assert.equal(hashes, 1);
    assert.equal(anchors.anchorHash({ ...anchor }), first);
  });

  it("a changed anchor object gets a new revision hash, and an invalid one is still hashed", () => {
    const text = "Intro text before the passage that the member chose to discuss today.";
    const anchor = { ...anchors.captureAnchor("Notes/n.md", text, { from: 6, to: 30 }) };
    const before = anchors.anchorHash(anchor);
    anchor.to = 31;
    anchor.quote = text.slice(6, 31);
    assert.notEqual(anchors.anchorHash(anchor), before);
    assert.match(anchors.anchorHash({ kind: "range" }), /^[0-9a-f]{64}$/);
  });
});
