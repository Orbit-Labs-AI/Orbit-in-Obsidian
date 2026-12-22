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

describe("quote selectors on large notes", () => {
  const { resolveSelector } = require("../collab/comment-selector.js");
  const text = "start:X " + "X ".repeat(650) + "end:X!";
  it("a late match still makes a contextual quote ambiguous", () => {
    assert.throws(() => resolveSelector(text, { quote: "X", prefix: ":" }), { code: "ORBIT_COMMENT_SELECTOR_AMBIGUOUS", message: /occurs 2 times/ });
    assert.throws(() => resolveSelector(text, { quote: "X", suffix: "?" }), error => {
      assert.equal(error.code, "ORBIT_COMMENT_SELECTOR_NOT_FOUND");
      assert.match(error.message, /occurs 652 times/);
      assert.equal(JSON.parse(error.message.split("Candidates: ")[1]).length, 10);
      return true;
    });
  });

  it("a quote and either end of a range can match beyond the first five hundred hits", () => {
    const last = text.lastIndexOf("X");
    assert.equal(resolveSelector(text, { quote: "X", suffix: "!" }).from, last);
    const range = resolveSelector(text, { start: { quote: "X", occurrence: 600 }, end: { quote: "X", prefix: ":", occurrence: 2 } });
    assert.equal(range.from, text.indexOf("X") + 599 * 2);
    assert.equal(range.to, last + 1);
    assert.equal(resolveSelector("a".repeat(700), { quote: "aa", occurrence: 699 }).from, 698);
  });
});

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

describe("a fuzzy place needs the quote's own text as evidence", () => {
  const FRONT = "---\nadded: 2026-12-01\nOwner: maint\nTypes: []\n---\n";
  const capture = (raw, quote) => { const from = raw.indexOf(quote); return anchors.captureAnchor("Notes/e.md", raw, { from, to: from + quote.length }); };
  const placed = (anchor, raw) => { const result = anchors.resolveAnchor(anchor, raw); return result.status === "attached" ? raw.slice(result.from, result.to) : result.status; };

  it("a short quote of a few Chinese characters whose text is gone has no place, though the text around it is unchanged", () => {
    const raw = FRONT + "开头一句。\n\n我们需要持续改进流程，每周回顾一次结果。\n\n结尾一句。\n";
    const anchor = capture(raw, "持续改进");
    assert.equal(placed(anchor, raw.replace("持续改进流程", "把重点放在别处")), "detached");
    assert.equal(placed(anchor, raw), "持续改进");
  });

  it("a passage fully replaced while the front matter before it is unchanged has no place", () => {
    const raw = FRONT + "将被替换的一段话。\n";
    const anchor = capture(raw, "将被替换的一段话。");
    assert.equal(placed(anchor, FRONT + "完全不同的一段新内容，与原来没有任何共同之处。\n"), "detached");
    assert.equal(placed(anchor, FRONT + "Entirely new English text replaced the passage.\n"), "detached");
  });

  it("a rewritten sentence that keeps few of the quote's own characters has no place", () => {
    const raw = FRONT + "引言。\n\n工具一升级、流程一变，调好的配置往往要重做，成本很高。\n\n结语。\n";
    const anchor = capture(raw, "工具一升级、流程一变，调好的配置往往要重做");
    assert.equal(placed(anchor, raw.replace("工具一升级、流程一变，调好的配置往往要重做", "工具或流程，原来的配置还能不能用，也需要检查")), "detached");
  });

  it("lightly edited passages in the same spot keep their place: a word inserted, the first characters cut, punctuation and a few words changed", () => {
    const raw = FRONT + "背景。\n\n旧的做法越来越慢，需要替换。模型负责通用的能力，我们负责剩下的部分。越来越专业，分散在文档、论坛和群聊里，很难找到。\n\n结尾。\n";
    const inserted = capture(raw, "旧的做法越来越慢");
    assert.equal(placed(inserted, raw.replace("旧的做法越来越慢", "旧的那些做法越来越慢")), "旧的那些做法越来越慢");
    const cut = capture(raw, "模型负责通用的能力，我们负责剩下的部分。");
    assert.equal(placed(cut, raw.replace("模型负责通用的能力", "负责通用的能力")), "负责通用的能力，我们负责剩下的部分。");
    const reworded = capture(raw, "越来越专业，分散在文档、论坛和群聊里，");
    const found = placed(reworded, raw.replace("越来越专业，分散在文档、论坛和群聊里，", "越来越专业。它们常常分散在文档、论坛和群聊里，"));
    assert.ok(found !== "detached" && found.includes("分散在文档、论坛和群聊里"), found);
  });

  it("a thread that sits exactly on its stored text stays there, and its text found elsewhere is followed", () => {
    const raw = FRONT + "第一段。\n\n被评论的一句话在这里。\n\n第二段。\n";
    const anchor = capture(raw, "被评论的一句话在这里。");
    const same = anchors.resolveAnchor(anchor, raw);
    assert.equal(same.status, "attached"); assert.equal(same.exact, true);
    assert.equal(placed(anchor, raw.replace("第二段。", "第二段。\n\n新增的一段。")), "被评论的一句话在这里。");
    assert.equal(placed(anchor, FRONT + "新的开头。\n\n第一段。\n\n第二段。\n\n被评论的一句话在这里。\n"), "被评论的一句话在这里。");
  });

  it("the share of the quote's own characters counts Chinese characters one by one and other words as words", () => {
    assert.equal(anchors.ownShare("持续改进", "持续改进"), 1);
    assert.ok(anchors.ownShare("工具一升级、流程一变", "工具或流程") < anchors.OWN_SHARE);
    assert.ok(anchors.ownShare("the quick brown fox", "the quick brwn fox") >= anchors.OWN_SHARE);
  });
});
