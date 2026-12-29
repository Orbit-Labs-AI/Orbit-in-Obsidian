import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  createPassageEngine,
  fileOfPlace,
  limits,
} from "../../../src/shared/passage/index.ts";
import type {
  Choice,
  FileKey,
  Found,
  HistoryAnswer,
  Kept,
  Moves,
  PassageDigest,
  PassageLocation,
  PassageLocator,
  PassageSpan,
  PassageTree,
  Spot,
  VersionTree,
  Wanted,
} from "../../../src/shared/passage/index.ts";

const digest: PassageDigest = {
  short: text => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16),
  full: text => createHash("sha256").update(text, "utf8").digest("hex"),
};

type TestBlock =
  | { readonly kind: "heading"; readonly level: number; readonly children: readonly TestBlock[]; readonly id: string | null; readonly from: number; readonly to: number }
  | { readonly kind: "paragraph"; readonly children: readonly TestBlock[]; readonly id: string | null; readonly from: number; readonly to: number };

interface TestTree extends PassageTree<TestBlock> {
  readonly allBlocks: readonly TestBlock[];
  named(id: string): readonly TestBlock[];
}

function normalizeRaw(raw: string): string {
  const withoutBom = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  return withoutBom.replace(/\r\n?/g, "\n");
}

function makeTree(raw: string): TestTree {
  const text = normalizeRaw(raw);
  const allBlocks: TestBlock[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    while (cursor < text.length && text[cursor] === "\n") cursor++;
    if (cursor >= text.length) break;
    const nextBreak = text.indexOf("\n\n", cursor);
    const to = nextBreak < 0 ? text.length : nextBreak;
    const rawBlock = text.slice(cursor, to);
    const trimmedTo = rawBlock.endsWith("\n") ? to - 1 : to;
    const blockText = text.slice(cursor, trimmedTo);
    const idMatch = /(?:^|\s)\^([a-zA-Z0-9_-]+)$/.exec(blockText);
    const id = idMatch ? idMatch[1]! : null;
    const headingMatch = /^(#{1,6})\s+/.exec(blockText);
    if (headingMatch) {
      allBlocks.push({ kind: "heading", level: headingMatch[1]!.length, children: [], id, from: cursor, to: trimmedTo });
    } else {
      allBlocks.push({ kind: "paragraph", children: [], id, from: cursor, to: trimmedTo });
    }
    cursor = nextBreak < 0 ? text.length : nextBreak + 2;
  }
  const locations = new Map<TestBlock, PassageLocation<TestBlock>>();
  allBlocks.forEach((block, index) => {
    locations.set(block, { from: block.from, to: block.to, parent: null, index });
  });
  return {
    text,
    allBlocks,
    locate(block) {
      const loc = locations.get(block);
      if (!loc) throw new Error("Unknown block");
      return loc;
    },
    *blocks(from = 0, to = text.length) {
      for (const block of allBlocks) {
        if (block.to > from && block.from < to) yield block;
      }
    },
    named(id) {
      return allBlocks.filter(block => block.id === id);
    },
  };
}

interface EncodedPlace {
  readonly file: FileKey;
  readonly id: string | null;
  readonly blockTexts: readonly string[];
  readonly wordText: string | null;
}

function encodePlace(tree: TestTree, file: FileKey, spot: Spot<TestBlock> | null): string {
  if (!spot) return file;
  const first = spot.blocks[0];
  const id = spot.blocks.length === 1 && !spot.section && first.id && tree.named(first.id).length === 1 ? first.id : null;
  const blockTexts = spot.blocks.map(block => tree.text.slice(block.from, block.to));
  const wordText = spot.words ? tree.text.slice(spot.words.from, spot.words.to) : null;
  const payload: EncodedPlace = { file, id, blockTexts, wordText };
  return `${file}/${JSON.stringify(payload)}`;
}

function decodePlace(place: string): EncodedPlace | null {
  const slash = place.indexOf("/");
  if (slash < 0) return null;
  try {
    return JSON.parse(place.slice(slash + 1)) as EncodedPlace;
  } catch {
    return null;
  }
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(a.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const tb = new Set(b.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const token of ta) if (tb.has(token)) shared++;
  return shared / Math.max(ta.size, tb.size);
}

function findWordHits(tree: TestTree, span: PassageSpan, wordText: string): PassageSpan[] {
  const hits: PassageSpan[] = [];
  for (let at = tree.text.indexOf(wordText, span.from); at >= 0 && at + wordText.length <= span.to; at = tree.text.indexOf(wordText, at + 1)) {
    hits.push({ from: at, to: at + wordText.length });
  }
  return hits;
}

function isWellFormedUtf16(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

const locator: PassageLocator<TestBlock, TestTree, string> = {
  placeOf: encodePlace,
  spotOf(blocks, section = false, words = null) {
    return { blocks: blocks as unknown as readonly [TestBlock, ...TestBlock[]], section, words };
  },
  spanOf(tree, spot) {
    if (spot.words) return spot.words;
    const first = spot.blocks[0];
    const last = spot.blocks[spot.blocks.length - 1]!;
    return { from: tree.locate(first).from, to: tree.locate(last).to };
  },
  find(tree, place): Found<TestBlock> {
    const parsed = decodePlace(place);
    if (!parsed || !parsed.blockTexts.length) return { state: "gone", near: null };
    let matchedBlocks: TestBlock[] | null = null;
    let by: "id" | "text" | "neighbours" = "text";
    let state: "same" | "changed" = "same";

    if (parsed.id) {
      const named = tree.named(parsed.id);
      if (named.length === 1) {
        matchedBlocks = [named[0]!];
        by = "id";
        state = tree.text.slice(named[0]!.from, named[0]!.to) === parsed.blockTexts[0] ? "same" : "changed";
      } else if (named.length > 1) {
        return { state: "unsure", candidates: named.map(b => locator.spotOf([b])) as unknown as readonly [Spot<TestBlock>, ...Spot<TestBlock>[]] };
      } else {
        return { state: "gone", near: null };
      }
    } else if (parsed.blockTexts.length === 1) {
      const target = parsed.blockTexts[0]!;
      const exact = tree.allBlocks.filter(b => tree.text.slice(b.from, b.to) === target);
      if (exact.length === 1) {
        matchedBlocks = [exact[0]!];
        by = "text";
        state = "same";
      } else if (exact.length > 1) {
        return { state: "unsure", candidates: exact.map(b => locator.spotOf([b])) as unknown as readonly [Spot<TestBlock>, ...Spot<TestBlock>[]] };
      } else {
        const ranked = tree.allBlocks
          .map(block => ({ block, score: tokenOverlap(target, tree.text.slice(block.from, block.to)) }))
          .filter(entry => entry.score >= 0.6)
          .sort((a, b) => b.score - a.score);
        if (ranked.length === 1 || (ranked.length > 1 && ranked[0]!.score - ranked[1]!.score >= 0.2)) {
          matchedBlocks = [ranked[0]!.block];
          by = "neighbours";
          state = "changed";
        } else if (ranked.length > 1) {
          return { state: "unsure", candidates: ranked.map(r => locator.spotOf([r.block])) as unknown as readonly [Spot<TestBlock>, ...Spot<TestBlock>[]] };
        } else {
          return { state: "gone", near: tree.allBlocks[0] ?? null };
        }
      }
    } else {
      const firstText = parsed.blockTexts[0]!;
      const lastText = parsed.blockTexts[parsed.blockTexts.length - 1]!;
      const firstHits = tree.allBlocks.filter(b => tree.text.slice(b.from, b.to) === firstText);
      const lastHits = tree.allBlocks.filter(b => tree.text.slice(b.from, b.to) === lastText);
      if (firstHits.length === 1 && lastHits.length === 1) {
        const a = tree.locate(firstHits[0]!).index;
        const b = tree.locate(lastHits[0]!).index;
        if (a <= b) {
          matchedBlocks = tree.allBlocks.slice(a, b + 1);
          const allSame = matchedBlocks.length === parsed.blockTexts.length
            && matchedBlocks.every((blk, i) => tree.text.slice(blk.from, blk.to) === parsed.blockTexts[i]);
          state = allSame ? "same" : "changed";
          by = allSame ? "text" : "neighbours";
        }
      }
      if (!matchedBlocks) return { state: "gone", near: null };
    }

    const baseSpot = locator.spotOf(matchedBlocks);
    if (!parsed.wordText) return { state, at: baseSpot, by };
    const hits = findWordHits(tree, locator.spanOf(tree, baseSpot), parsed.wordText);
    if (hits.length === 0) return { state: "gone", near: matchedBlocks[0]! };
    if (hits.length > 1) {
      return {
        state: "unsure",
        candidates: hits.map(hit => locator.spotOf(matchedBlocks!, false, hit)) as unknown as readonly [Spot<TestBlock>, ...Spot<TestBlock>[]],
      };
    }
    return { state, at: locator.spotOf(matchedBlocks, false, hits[0]!), by };
  },
  follow(before, after, spot, _moves: Moves | null): Found<TestBlock> {
    const place = encodePlace(before, "file:follow", spot);
    const direct = locator.find(after, place);
    if ("at" in direct) return direct;
    if (!spot.words) return direct;
    const blockPlace = encodePlace(before, "file:follow", locator.spotOf(spot.blocks, spot.section));
    const blockFound = locator.find(after, blockPlace);
    if (!("at" in blockFound)) return blockFound;
    const bSpan = locator.spanOf(before, locator.spotOf(spot.blocks, spot.section));
    const aSpan = locator.spanOf(after, blockFound.at);
    const aText = after.text.slice(aSpan.from, aSpan.to);
    const pre = before.text.slice(Math.max(bSpan.from, spot.words.from - 16), spot.words.from);
    const suf = before.text.slice(spot.words.to, Math.min(bSpan.to, spot.words.to + 16));
    const preAt = pre ? aText.indexOf(pre) : 0;
    const sufAt = suf ? aText.indexOf(suf, preAt >= 0 ? preAt + pre.length : 0) : aText.length;
    if (preAt >= 0 && sufAt > preAt + pre.length) {
      return {
        state: "changed",
        at: locator.spotOf(blockFound.at.blocks, false, { from: aSpan.from + preAt + pre.length, to: aSpan.from + sufAt }),
        by: blockFound.by,
      };
    }
    return { state: "unsure", candidates: [blockFound.at] };
  },
};

const engine = createPassageEngine({ ...locator, digest });
const FILE: FileKey = "file:harbour";
const OTHER_FILE: FileKey = "file:beacon";
const ALIAS_FILE: FileKey = "file:harbour-alias";
const versionOf = (tree: TestTree) => digest.short(tree.text);

function select(tree: TestTree, words: string, nth = 0): Spot<TestBlock> {
  let at = -1;
  for (let i = 0; i <= nth; i++) {
    at = tree.text.indexOf(words, at + 1);
    assert.ok(at >= 0, `Missing occurrence ${nth} of ${words}`);
  }
  const spot = engine.spotAt(tree, { from: at, to: at + words.length });
  assert.ok(spot);
  return spot;
}

function point(tree: TestTree, spot: Spot<TestBlock> | null, file: FileKey = FILE): Kept {
  return {
    read: engine.evidenceOf(tree, file, spot, versionOf(tree)),
    old: null,
    chosen: null,
    others: [],
    step: null,
    seen: null,
  };
}

function textOf(tree: TestTree, at: Spot<TestBlock> | null): string {
  assert.ok(at);
  const { from, to } = locator.spanOf(tree, at);
  return tree.text.slice(from, to);
}

const HEAD = "# Harbour\n\nThe pump team meets on Monday to compare flood levels with the storm forecast of last winter.\n\n";
const PAY = "We must not raise the fee above 40 crowns before the council has read the audit of the old harbour wall.";
const TAIL = "\n\n## Boats\n\nEvery skipper reports arrivals, cargo and crew before the northern gate opens in the morning.\n";

test("whole-page anchor stays proven after rewriting the entire note", () => {
  const old = makeTree(HEAD + PAY + TAIL);
  const now = makeTree("Completely replaced content.\n");
  const kept = point(old, null);
  const standing = engine.stand(now, versionOf(now), kept);
  assert.equal(standing.is, "here");
  assert.equal(standing.at, null);
  assert.equal(standing.proven, true);
  assert.equal(kept.read!.span, null);
  assert.equal(engine.targetOf(now, versionOf(now), FILE, standing)?.at, FILE);
  assert.equal(fileOfPlace(kept.read!.place), FILE);
});

test("contiguous range capture preserves exact original evidence, span, and headings across edits elsewhere", () => {
  const old = makeTree(HEAD + PAY + TAIL);
  const kept = point(old, select(old, "40 crowns"));
  const beforeRead = structuredClone(kept.read);
  const moved = makeTree("Inserted banner.\n\n" + old.text + "\nFootnote line.\n");
  const standing = engine.stand(moved, versionOf(moved), kept);
  assert.equal(standing.is, "here");
  assert.equal(standing.words, "same");
  assert.equal(standing.around, "same");
  assert.equal(standing.proven, true);
  assert.equal(textOf(moved, standing.at), "40 crowns");
  assert.deepEqual(kept.read!.span, { from: old.text.indexOf("40 crowns"), to: old.text.indexOf("40 crowns") + 9 });
  assert.deepEqual(kept.read!.headings, ["Harbour"]);
  assert.deepEqual(kept.read, beforeRead);
  assert.ok(engine.targetOf(moved, versionOf(moved), FILE, standing));
});

test("changed surrounding paragraph separates words same from around changed and blocks writing without edit-by-edit proof", () => {
  const old = makeTree(HEAD + PAY + TAIL);
  const now = makeTree(HEAD + PAY.replace("must not", "must") + TAIL);
  const kept = point(old, select(old, "40 crowns"));

  const unseen = engine.stand(now, versionOf(now), kept);
  assert.equal(unseen.is, "here");
  assert.equal(unseen.words, "same");
  assert.equal(unseen.around, "changed");
  assert.equal(unseen.proven, false);
  assert.equal(engine.targetOf(now, versionOf(now), FILE, unseen), null);

  const seenStep = engine.stepOf(now, FILE, versionOf(now), kept.read!, select(now, "40 crowns"), true);
  const seen = engine.stand(now, versionOf(now), { ...kept, seen: seenStep });
  assert.equal(seen.is, "here");
  assert.equal(seen.proven, true);
  assert.ok(engine.targetOf(now, versionOf(now), FILE, seen));

  const historyStep = engine.stepOf(now, FILE, versionOf(now), kept.read!, select(now, "40 crowns"), false);
  const byHistory = engine.stand(now, versionOf(now), { ...kept, seen: historyStep });
  assert.equal(byHistory.is, "here");
  assert.equal(byHistory.proven, false);
  assert.equal(engine.targetOf(now, versionOf(now), FILE, byHistory), null);
});

test("block ^id authorizes whole-block edits and unchanged blocks, never a moved word inside a changed block (#2122/#2141)", () => {
  const original = makeTree("# Budget\n\nRent is 40, food is 30. ^budget\n");
  const movedWord = makeTree("# Budget\n\nRent is 50, food is 40. ^budget\n");
  const editedElsewhere = makeTree("# Budget\n\nIntro note.\n\nRent is 40, food is 30. ^budget\n");

  const wordKept = point(original, select(original, "40"));
  const sameVer = engine.stand(original, versionOf(original), wordKept);
  assert.equal(sameVer.is, "here");
  assert.equal(sameVer.proven, true);
  assert.ok(engine.targetOf(original, versionOf(original), FILE, sameVer));

  const movedStanding = engine.stand(movedWord, versionOf(movedWord), wordKept);
  assert.equal(movedStanding.is, "here");
  assert.equal(movedStanding.words, "same");
  assert.equal(movedStanding.around, "changed");
  assert.equal(movedStanding.proven, false);
  assert.equal(engine.targetOf(movedWord, versionOf(movedWord), FILE, movedStanding), null);

  const unchangedBlock = engine.stand(editedElsewhere, versionOf(editedElsewhere), wordKept);
  assert.equal(unchangedBlock.is, "here");
  assert.equal(unchangedBlock.words, "same");
  assert.equal(unchangedBlock.around, "same");
  assert.equal(unchangedBlock.proven, true);
  assert.ok(engine.targetOf(editedElsewhere, versionOf(editedElsewhere), FILE, unchangedBlock));

  const wholeBlockKept = point(original, locator.spotOf([original.named("budget")[0]!]));
  const wholeChanged = engine.stand(movedWord, versionOf(movedWord), wholeBlockKept);
  assert.equal(wholeChanged.is, "here");
  assert.equal(wholeChanged.words, "changed");
  assert.equal(wholeChanged.proven, true);
  assert.ok(engine.targetOf(movedWord, versionOf(movedWord), FILE, wholeChanged));
});

test("identical words in one block preserve exact per-version span through capture and manual choice, and never authorize writing on ambiguity (#2122)", () => {
  const twins = makeTree("Rent is 40, food is 40.\n");
  const v = versionOf(twins);
  const firstEv = engine.evidenceOf(twins, FILE, select(twins, "40", 0), v);
  const secondEv = engine.evidenceOf(twins, FILE, select(twins, "40", 1), v);
  assert.equal(firstEv.place, secondEv.place);
  assert.deepEqual(firstEv.span, { from: 8, to: 10 });
  assert.deepEqual(secondEv.span, { from: 20, to: 22 });
  assert.notEqual(firstEv.rest, secondEv.rest);
  assert.notEqual(engine.nameOf(firstEv), engine.nameOf(secondEv));

  const firstKept: Kept = { read: firstEv, old: null, chosen: null, others: [], step: null, seen: null };
  const reopenedFirst = engine.stand(twins, v, firstKept);
  assert.equal(reopenedFirst.is, "here");
  assert.deepEqual(locator.spanOf(twins, reopenedFirst.at!), { from: 8, to: 10 });
  assert.equal(reopenedFirst.proven, false);
  assert.equal(engine.targetOf(twins, v, FILE, reopenedFirst), null);

  const manualSecond = engine.stand(twins, v, { ...firstKept, chosen: secondEv });
  assert.equal(manualSecond.is, "here");
  assert.deepEqual(locator.spanOf(twins, manualSecond.at!), { from: 20, to: 22 });
  assert.equal(manualSecond.proven, false);
  assert.equal(engine.targetOf(twins, v, FILE, manualSecond), null);

  const shifted = makeTree("Prefix line.\n\nRent is 40, food is 40.\n");
  const shiftedSecond = engine.stand(shifted, versionOf(shifted), { ...firstKept, chosen: secondEv });
  assert.equal(shiftedSecond.is, "here");
  assert.deepEqual(locator.spanOf(shifted, shiftedSecond.at!), { from: shifted.text.lastIndexOf("40"), to: shifted.text.lastIndexOf("40") + 2 });
  assert.equal(shiftedSecond.proven, false);
  assert.equal(engine.targetOf(shifted, versionOf(shifted), FILE, shiftedSecond), null);

  const withId = makeTree("Rent is 40, food is 40. ^budget\n");
  const firstIdKept = point(withId, select(withId, "40", 0));
  const editedId = makeTree("Rent is 50, food is 40. ^budget\n");
  const afterEdit = engine.stand(editedId, versionOf(editedId), firstIdKept);
  assert.equal(afterEdit.is, "here");
  assert.equal(afterEdit.around, "changed");
  assert.equal(afterEdit.proven, false);
  assert.equal(engine.targetOf(editedId, versionOf(editedId), FILE, afterEdit), null);
});

test("long selection detects middle change and Unicode clipping stays well-formed within schema limits", () => {
  const longParas = Array.from({ length: 100 }, (_, i) => `Paragraph ${i} tells how gauge number ${i * 7 + 3} behaved while the northern storm pushed water over the wall.`);
  const old = makeTree(HEAD + longParas.join("\n\n") + TAIL);
  const from = old.text.indexOf("tells how gauge number 3 ");
  const to = old.text.indexOf("over the wall.", old.text.indexOf("Paragraph 99")) + "over the wall.".length;
  const spot = engine.spotAt(old, { from, to })!;
  const kept = point(old, spot);
  assert.ok(kept.read!.length > 9_000);
  assert.equal(kept.read!.words.length + kept.read!.end.length, limits.whole);

  const now = makeTree(old.text.replace("number 318 behaved", "number 318 failed"));
  assert.equal(engine.stand(old, versionOf(old), kept).is, "here");
  const changed = engine.stand(now, versionOf(now), kept);
  assert.equal(changed.is, "rewritten");
  assert.equal(engine.targetOf(now, versionOf(now), FILE, changed), null);

  const endBoundary = makeTree("x".repeat(3_900) + "🛟" + "y".repeat(1_099));
  const endEv = engine.evidenceOf(endBoundary, FILE, locator.spotOf([endBoundary.allBlocks[0]!]), versionOf(endBoundary));
  assert.ok(isWellFormedUtf16(endEv.words));
  assert.ok(isWellFormedUtf16(endEv.end));
  assert.ok(endEv.words.length <= limits.head);
  assert.ok(endEv.end.length <= limits.tail);

  const headBoundary = makeTree("x".repeat(limits.head - 1) + "🛟" + "y".repeat(2_000));
  const headEv = engine.evidenceOf(headBoundary, FILE, locator.spotOf([headBoundary.allBlocks[0]!]), versionOf(headBoundary));
  assert.ok(isWellFormedUtf16(headEv.words));
  assert.ok(isWellFormedUtf16(headEv.end));
  assert.ok(headEv.words.length <= limits.head);
  assert.ok(headEv.end.length <= limits.tail);

  const leftBoundary = makeTree("A" + "🛟" + "x".repeat(199) + "MARK" + "y".repeat(199) + "🛟" + "Z");
  const leftEv = engine.evidenceOf(leftBoundary, FILE, select(leftBoundary, "MARK"), versionOf(leftBoundary));
  assert.ok(isWellFormedUtf16(leftEv.before));
  assert.ok(isWellFormedUtf16(leftEv.after));
  assert.ok(leftEv.before.length <= limits.beside);
  assert.ok(leftEv.after.length <= limits.beside);
});

test("duplicates, rewritten paragraph, lost source, and replacement candidates capped at 5", () => {
  const old = makeTree(HEAD + PAY + TAIL);
  const wordKept = point(old, select(old, "40 crowns"));

  const rewritten = makeTree(HEAD + PAY.replace("40 crowns", "55 crowns") + TAIL);
  const rewrittenStanding = engine.stand(rewritten, versionOf(rewritten), wordKept);
  assert.equal(rewrittenStanding.is, "rewritten");
  assert.equal(engine.targetOf(rewritten, versionOf(rewritten), FILE, rewrittenStanding), null);

  const dup = makeTree(old.text + "\n" + PAY + "\n");
  const dupStanding = engine.stand(dup, versionOf(dup), wordKept);
  assert.equal(dupStanding.is, "unsure");
  assert.equal(dupStanding.why, "alike");
  assert.equal(engine.targetOf(dup, versionOf(dup), FILE, dupStanding), null);

  const manyDups = makeTree(Array.from({ length: 8 }, () => PAY).join("\n\n"));
  const manyStanding = engine.stand(manyDups, versionOf(manyDups), wordKept);
  assert.equal(manyStanding.is, "unsure");
  assert.equal(manyStanding.among.length, limits.candidates);

  const goneTree = makeTree(HEAD + TAIL.trimStart());
  const goneStanding = engine.stand(goneTree, versionOf(goneTree), point(old, select(old, PAY)));
  assert.equal(goneStanding.is, "gone");
  assert.equal(engine.targetOf(goneTree, versionOf(goneTree), FILE, goneStanding), null);
});

test("same quote in a different note stays gone when cut from its note or checked across notes, while two keys for one file succeed", () => {
  const noteA = makeTree(HEAD + PAY + TAIL);
  const noteAAfterCut = makeTree(HEAD + TAIL.trimStart());
  const noteBWithSameQuote = makeTree("# Beacon\n\n" + PAY + "\n");
  const kept = point(noteA, select(noteA, PAY), FILE);

  assert.equal(engine.stand(noteAAfterCut, versionOf(noteAAfterCut), kept).is, "gone");

  const crossNote = engine.stand(noteBWithSameQuote, versionOf(noteBWithSameQuote), kept, {
    sameFile: placeFile => placeFile === OTHER_FILE,
  });
  assert.equal(crossNote.is, "gone");
  assert.equal(engine.targetOf(noteBWithSameQuote, versionOf(noteBWithSameQuote), OTHER_FILE, crossNote), null);

  const aliasedSameNote = engine.stand(noteA, versionOf(noteA), kept, {
    sameFile: placeFile => placeFile === FILE || placeFile === ALIAS_FILE,
  });
  assert.equal(aliasedSameNote.is, "here");
  assert.equal(aliasedSameNote.proven, true);
  assert.ok(engine.targetOf(noteA, versionOf(noteA), ALIAS_FILE, aliasedSameNote));
});

test("moved selection via chosen invalidates prior steps while preserving read, and conflicting choices including restore-to-original block writing symmetrically (#2136)", () => {
  const tree = makeTree(HEAD + PAY + TAIL);
  const v = versionOf(tree);
  const kept = point(tree, select(tree, "40 crowns"));
  const oldStep = engine.stepOf(tree, FILE, v, kept.read!, select(tree, "40 crowns"), true);
  const northern = engine.evidenceOf(tree, FILE, select(tree, "northern gate"), v);
  const pump = engine.evidenceOf(tree, FILE, select(tree, "pump team"), v);

  const moved = engine.stand(tree, v, { ...kept, step: oldStep, chosen: northern });
  assert.equal(moved.is, "here");
  assert.equal(textOf(tree, moved.at), "northern gate");
  assert.notEqual(oldStep.of, engine.nameOf(northern));

  const twoDifferent = engine.stand(tree, v, {
    ...kept,
    chosen: northern,
    others: [{ is: "evidence", evidence: pump }],
  });
  assert.equal(twoDifferent.is, "unsure");
  assert.equal(twoDifferent.why, "two-choices");
  assert.deepEqual(twoDifferent.among.map(one => textOf(tree, one)).sort(), ["northern gate", "pump team"]);
  assert.equal(engine.targetOf(tree, v, FILE, twoDifferent), null);

  const sameTwice = engine.stand(tree, v, {
    ...kept,
    chosen: northern,
    others: [{ is: "evidence", evidence: northern }],
  });
  assert.equal(sameTwice.is, "here");
  assert.equal(textOf(tree, sameTwice.at), "northern gate");
  assert.equal(sameTwice.proven, false);
  assert.equal(engine.targetOf(tree, v, FILE, sameTwice), null);

  const resetVsChoiceA = engine.stand(tree, v, {
    ...kept,
    chosen: northern,
    others: [{ is: "original" }],
  });
  assert.equal(resetVsChoiceA.is, "unsure");
  assert.equal(resetVsChoiceA.why, "two-choices");
  assert.deepEqual(resetVsChoiceA.among.map(one => textOf(tree, one)).sort(), ["40 crowns", "northern gate"]);
  assert.equal(engine.targetOf(tree, v, FILE, resetVsChoiceA), null);

  const resetVsChoiceB = engine.stand(tree, v, {
    ...kept,
    chosen: null,
    others: [{ is: "evidence", evidence: northern }],
  });
  assert.equal(resetVsChoiceB.is, "unsure");
  assert.equal(resetVsChoiceB.why, "two-choices");
  assert.deepEqual(resetVsChoiceB.among.map(one => textOf(tree, one)).sort(), ["40 crowns", "northern gate"]);
  assert.equal(engine.targetOf(tree, v, FILE, resetVsChoiceB), null);

  const bothReset = engine.stand(tree, v, {
    ...kept,
    chosen: null,
    others: [{ is: "original" }],
  });
  assert.equal(bothReset.is, "here");
  assert.equal(textOf(tree, bothReset.at), "40 crowns");
  assert.equal(bothReset.proven, false);
  assert.equal(engine.targetOf(tree, v, FILE, bothReset), null);

  const threeWay: readonly Choice[] = [{ is: "original" }, { is: "evidence", evidence: pump }];
  const triple = engine.stand(tree, v, { ...kept, chosen: northern, others: threeWay });
  assert.equal(triple.is, "unsure");
  assert.equal(triple.why, "two-choices");
  assert.equal(triple.among.length, 3);
  assert.equal(engine.targetOf(tree, v, FILE, triple), null);
});

test("open choice never proves or yields a write target even when all competing choices land on the same span (talk-10)", () => {
  const before = makeTree("Rent is 40, food is 40. ^budget\n");
  const after = makeTree("Rent is 50, food is 40. ^budget\n");
  const vBefore = versionOf(before);
  const vAfter = versionOf(after);
  const rent = engine.evidenceOf(before, FILE, select(before, "40", 0), vBefore);
  const food = engine.evidenceOf(after, FILE, select(after, "40", 0), vAfter);

  const chosenFoodVsOriginal = engine.stand(after, vAfter, {
    read: rent,
    old: null,
    chosen: food,
    others: [{ is: "original" }],
    step: null,
    seen: null,
  });
  assert.equal(chosenFoodVsOriginal.is, "here");
  assert.deepEqual(locator.spanOf(after, chosenFoodVsOriginal.at!), { from: 20, to: 22 });
  assert.equal(chosenFoodVsOriginal.proven, false);
  assert.equal(engine.targetOf(after, vAfter, FILE, chosenFoodVsOriginal), null);

  const originalVsChosenFood = engine.stand(after, vAfter, {
    read: rent,
    old: null,
    chosen: null,
    others: [{ is: "evidence", evidence: food }],
    step: null,
    seen: null,
  });
  assert.equal(originalVsChosenFood.is, "here");
  assert.deepEqual(locator.spanOf(after, originalVsChosenFood.at!), { from: 20, to: 22 });
  assert.equal(originalVsChosenFood.proven, false);
  assert.equal(engine.targetOf(after, vAfter, FILE, originalVsChosenFood), null);

  const wholeNoteOpen = engine.stand(after, vAfter, {
    ...point(before, null),
    others: [{ is: "original" }],
  });
  assert.equal(wholeNoteOpen.is, "here");
  assert.equal(wholeNoteOpen.at, null);
  assert.equal(wholeNoteOpen.proven, false);
  assert.equal(engine.targetOf(after, vAfter, FILE, wholeNoteOpen), null);
});

test("when one of two steps is lost, the surviving step proves only for the version it was recorded for (#2415)", () => {
  const copy = PAY.replace("40", "45");
  const rewritten = "Nobody likes this idea any more and it waits for spring with everything else that was planned.";
  const unrelated = "Tulips, cheese and windmills by the sea.";
  const t0 = makeTree(HEAD + PAY + TAIL);
  const t1 = makeTree(HEAD + copy + TAIL);
  const t2 = makeTree(HEAD + rewritten + TAIL + "\n" + copy + "\n");
  const t3 = makeTree(HEAD + unrelated + TAIL + "\n" + copy + "\n");
  const v3 = versionOf(t3);
  const kept = point(t0, select(t0, PAY));
  const basis = kept.read!;
  const olderStep = engine.stepOf(t1, FILE, versionOf(t1), basis, select(t1, copy), true);
  const lostStep = engine.stepOf(t2, FILE, versionOf(t2), basis, select(t2, rewritten), true);

  const seenLostOlderSurvives = engine.stand(t3, v3, { ...kept, step: olderStep, seen: lostStep });
  assert.equal(seenLostOlderSurvives.is, "here");
  assert.equal(textOf(t3, seenLostOlderSurvives.at), copy);
  assert.equal(seenLostOlderSurvives.proven, false);
  assert.equal(engine.targetOf(t3, v3, FILE, seenLostOlderSurvives), null);

  const stepLostOlderSurvives = engine.stand(t3, v3, { ...kept, seen: olderStep, step: lostStep });
  assert.equal(stepLostOlderSurvives.is, "here");
  assert.equal(textOf(t3, stepLostOlderSurvives.at), copy);
  assert.equal(stepLostOlderSurvives.proven, false);
  assert.equal(engine.targetOf(t3, v3, FILE, stepLostOlderSurvives), null);

  const currentStep = engine.stepOf(t3, FILE, v3, basis, select(t3, unrelated), true);
  const currentSeenSurvives = engine.stand(t3, v3, { ...kept, seen: currentStep, step: lostStep });
  assert.equal(currentSeenSurvives.is, "here");
  assert.equal(textOf(t3, currentSeenSurvives.at), unrelated);
  assert.equal(currentSeenSurvives.proven, true);
  assert.ok(engine.targetOf(t3, v3, FILE, currentSeenSurvives));

  const currentStepSurvives = engine.stand(t3, v3, { ...kept, step: currentStep, seen: lostStep });
  assert.equal(currentStepSurvives.is, "here");
  assert.equal(textOf(t3, currentStepSurvives.at), unrelated);
  assert.equal(currentStepSurvives.proven, true);
  assert.ok(engine.targetOf(t3, v3, FILE, currentStepSurvives));

  const unsureCurrentSurvives = engine.stand(t3, v3, { ...kept, seen: { ...currentStep, sure: false }, step: lostStep });
  assert.equal(unsureCurrentSurvives.is, "here");
  assert.equal(unsureCurrentSurvives.proven, false);
  assert.equal(engine.targetOf(t3, v3, FILE, unsureCurrentSurvives), null);

  const onlyOlderStep = engine.stand(t3, v3, { ...kept, step: olderStep });
  assert.equal(onlyOlderStep.is, "here");
  assert.equal(textOf(t3, onlyOlderStep.at), copy);
  assert.equal(onlyOlderStep.proven, false);
  assert.equal(engine.targetOf(t3, v3, FILE, onlyOlderStep), null);

  const onlyOlderLocal = engine.stand(t3, v3, { ...kept, seen: olderStep });
  assert.equal(onlyOlderLocal.is, "here");
  assert.equal(textOf(t3, onlyOlderLocal.at), copy);
  assert.equal(onlyOlderLocal.proven, true);
  assert.ok(engine.targetOf(t3, v3, FILE, onlyOlderLocal));
});

test("disagreeing steps become unsure, agreeing proven step upgrades unproven seen, and fallback to older basis never writes", () => {
  const tree = makeTree(HEAD + PAY + TAIL);
  const v = versionOf(tree);
  const kept = point(tree, select(tree, PAY));
  const stepPay = engine.stepOf(tree, FILE, v, kept.read!, select(tree, PAY), true);
  const stepSkipper = engine.stepOf(tree, FILE, v, kept.read!, select(tree, "Every skipper reports arrivals, cargo and crew before the northern gate opens in the morning."), true);

  const disagree = engine.stand(tree, v, { ...kept, seen: stepPay, step: stepSkipper });
  assert.equal(disagree.is, "unsure");
  assert.equal(disagree.why, "disagree");
  assert.equal(engine.targetOf(tree, v, FILE, disagree), null);

  const seenUnsureAgree = engine.stand(tree, v, { ...kept, seen: { ...stepPay, sure: false }, step: stepPay });
  assert.equal(seenUnsureAgree.is, "here");
  assert.equal(seenUnsureAgree.proven, true);
  assert.ok(engine.targetOf(tree, v, FILE, seenUnsureAgree));

  const ghostTree = makeTree(HEAD + "Unique vanished line that no longer appears in the current harbour document." + TAIL);
  const ghostStep = engine.stepOf(ghostTree, FILE, versionOf(ghostTree), kept.read!, select(ghostTree, "Unique vanished line that no longer appears in the current harbour document."), true);
  const fallback = engine.stand(tree, v, { ...kept, step: ghostStep });
  assert.equal(fallback.is, "here");
  assert.equal(fallback.proven, false);
  assert.equal(engine.targetOf(tree, v, FILE, fallback), null);
});

test("old records preserve exact normalized offsets across BOM, CRLF and non-BMP, and never write on quote-only fallback or late duplicates", () => {
  const raw = "\uFEFF" + (HEAD + "The 🛟 ring hangs beside the third gate. " + PAY + TAIL).replaceAll("\n", "\r\n");
  const normalized = normalizeRaw(raw);
  const tree = makeTree(raw);
  const from = normalized.indexOf(PAY);
  const old = {
    text: digest.full(normalized),
    from,
    to: from + PAY.length,
    length: PAY.length,
    quote: PAY,
    before: normalized.slice(from - 64, from),
    after: normalized.slice(from + PAY.length, from + PAY.length + 64),
  };
  const kept: Kept = { read: null, old, chosen: null, others: [], step: null, seen: null };

  const exact = engine.stand(tree, versionOf(tree), kept);
  assert.equal(exact.is, "here");
  assert.equal(exact.proven, true);
  assert.equal(textOf(tree, exact.at), PAY);
  assert.ok(engine.targetOf(tree, versionOf(tree), FILE, exact));

  const later = makeTree(normalized + "\nOne more paragraph.\n");
  const byQuote = engine.stand(later, versionOf(later), kept);
  assert.equal(byQuote.is, "here");
  assert.equal(byQuote.proven, false);
  assert.equal(textOf(later, byQuote.at), PAY);
  assert.equal(engine.targetOf(later, versionOf(later), FILE, byQuote), null);

  const dupNoContext = makeTree(normalized + "\n\n" + PAY + "\n");
  const dupStanding = engine.stand(dupNoContext, versionOf(dupNoContext), {
    ...kept,
    old: { ...old, before: "", after: "" },
  });
  assert.equal(dupStanding.is, "unsure");
  assert.equal(dupStanding.why, "alike");

  const truncated = engine.stand(later, versionOf(later), { ...kept, old: { ...old, length: 9_000 } });
  assert.equal(truncated.is, "gone");

  const shortQuote = "Only four short words";
  const shortTree = makeTree("# Note\n\n" + shortQuote + "\n");
  const shortOld: Kept = {
    read: null,
    old: { text: digest.full("other"), from: 0, to: shortQuote.length, length: shortQuote.length, quote: shortQuote, before: "", after: "" },
    chosen: null,
    others: [],
    step: null,
    seen: null,
  };
  const shortStanding = engine.stand(shortTree, versionOf(shortTree), shortOld);
  assert.equal(shortStanding.is, "unsure");
  assert.equal(shortStanding.why, "alike");

  const cjkQuote = "我们需要持续改进流程并每周回顾结果";
  const cjkTree = makeTree("# 周会\n\n" + cjkQuote + "\n");
  const cjkOld: Kept = {
    read: null,
    old: { text: digest.full("other"), from: 0, to: cjkQuote.length, length: cjkQuote.length, quote: cjkQuote, before: "", after: "" },
    chosen: null,
    others: [],
    step: null,
    seen: null,
  };
  const cjkStanding = engine.stand(cjkTree, versionOf(cjkTree), cjkOld);
  assert.equal(cjkStanding.is, "here");
  assert.equal(cjkStanding.proven, false);

  const repeated = "start:" + PAY + " " + (PAY + " ").repeat(520) + "end:" + PAY + "!";
  const lateTree = makeTree(repeated);
  const lateContextual: Kept = {
    read: null,
    old: { text: digest.full("other"), from: 0, to: PAY.length, length: PAY.length, quote: PAY, before: "end:", after: "!" },
    chosen: null,
    others: [],
    step: null,
    seen: null,
  };
  const lateFound = engine.stand(lateTree, versionOf(lateTree), lateContextual);
  assert.equal(lateFound.is, "here");
  assert.equal(lateFound.proven, false);
  assert.equal(locator.spanOf(lateTree, lateFound.at!).from, repeated.lastIndexOf(PAY));

  const badSurrogate = makeTree("A 🛟 B");
  assert.equal(engine.spotAt(badSurrogate, { from: 3, to: 5 }), null);
  assert.equal(engine.spotAt(badSurrogate, { from: 2, to: 3 }), null);
});

test("trail handles batched history thinning, partial history truncation, empty texts, and missing sources safely", async () => {
  const trees = Array.from({ length: 80 }, (_, v) =>
    makeTree(`# Log\n\nIntro block version ${v}.\n\n${v < 53 ? `Tracked harbour gauge reading ${v} crowns.` : "Completely unrelated replacement."}\n`)
  );
  const startEv = engine.evidenceOf(trees[0]!, FILE, select(trees[0]!, "Tracked harbour gauge reading 0 crowns."), versionOf(trees[0]!));
  const survivorEv = engine.evidenceOf(trees[0]!, FILE, select(trees[0]!, "Intro block version 0."), versionOf(trees[0]!));

  let calls = 0;
  const ask = async (wanted: readonly Wanted[]): Promise<readonly HistoryAnswer<TestTree>[]> => {
    calls++;
    return wanted.map(({ from, to, most }): HistoryAnswer<TestTree> => {
      const versions = trees.map(versionOf);
      const a = versions.indexOf(from);
      const b = versions.lastIndexOf(to);
      const run = trees.slice(a, b + 1);
      const last = run.length - 1;
      const n = Math.min(most, run.length);
      const picks = [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * last / Math.max(1, n - 1))))];
      return {
        is: "versions",
        texts: picks.map((idx, i): VersionTree<TestTree> => ({
          version: versionOf(run[idx]!),
          tree: run[idx]!,
          more: i < picks.length - 1 && picks[i + 1]! > idx + 1,
        })),
      };
    });
  };

  const results = await engine.trail(
    [
      { key: "lost", file: FILE, from: startEv, to: versionOf(trees.at(-1)!) },
      { key: "kept", file: FILE, from: survivorEv, to: versionOf(trees.at(-1)!) },
    ],
    ask,
  );
  assert.equal(calls, 2);
  assert.equal(results.get("kept")?.is, "here");
  const lostResult = results.get("lost");
  assert.equal(lostResult?.is, "ended");
  if (lostResult?.is === "ended") {
    assert.equal(lostResult.last, versionOf(trees[52]!));
    assert.equal(lostResult.lost, versionOf(trees[53]!));
    assert.ok(lostResult.at);
    assert.equal(textOf(trees[52]!, lostResult.at), "Tracked harbour gauge reading 52 crowns.");
  }

  const partial = await engine.trail(
    [{ key: "partial", file: FILE, from: survivorEv, to: versionOf(trees[79]!) }],
    async () => [{
      is: "versions",
      texts: [
        { version: versionOf(trees[0]!), tree: trees[0]!, more: false },
        { version: versionOf(trees[1]!), tree: trees[1]!, more: false },
      ],
    }],
  );
  const partialResult = partial.get("partial");
  assert.equal(partialResult?.is, "ended");
  if (partialResult?.is === "ended") {
    assert.equal(partialResult.last, versionOf(trees[1]!));
    assert.equal(partialResult.lost, versionOf(trees[79]!));
    assert.ok(partialResult.at);
    assert.equal(textOf(trees[1]!, partialResult.at), "Intro block version 1.");
  }

  const emptyTexts = await engine.trail(
    [{ key: "empty", file: FILE, from: survivorEv, to: versionOf(trees[79]!) }],
    async () => [{ is: "versions", texts: [] }],
  );
  assert.deepEqual(emptyTexts.get("empty"), { is: "unreadable" });

  for (const why of ["no-source", "not-here-yet", "unreadable"] as const) {
    const missing = await engine.trail(
      [{ key: "m", file: FILE, from: survivorEv, to: versionOf(trees[79]!) }],
      async () => [{ is: why }],
    );
    assert.deepEqual(missing.get("m"), { is: why });
  }

  let zeroCalls = 0;
  const emptyResult = await engine.trail([], async () => { zeroCalls++; return []; });
  assert.equal(zeroCalls, 0);
  assert.equal(emptyResult.size, 0);
});

test("spotAt promotes lead paragraphs of list items and footnotes to their owning unit and promotes multi-cell selections to rows", () => {
  const text = "- [ ] Write tests\n\n[^1]: Note text\n\n| A | B |\n";
  type NestedBlock = { readonly kind: string; readonly children: readonly NestedBlock[]; readonly from: number; readonly to: number };
  const itemPara: NestedBlock = { kind: "paragraph", children: [], from: 6, to: 17 };
  const item: NestedBlock = { kind: "item", children: [itemPara], from: 0, to: 17 };
  const footPara: NestedBlock = { kind: "paragraph", children: [], from: 25, to: 34 };
  const foot: NestedBlock = { kind: "footnote", children: [footPara], from: 19, to: 34 };
  const cellA: NestedBlock = { kind: "cell", children: [], from: 38, to: 39 };
  const cellB: NestedBlock = { kind: "cell", children: [], from: 42, to: 43 };
  const row: NestedBlock = { kind: "row", children: [cellA, cellB], from: 36, to: 45 };
  const all = [item, itemPara, foot, footPara, row, cellA, cellB];
  const locs = new Map<NestedBlock, PassageLocation<NestedBlock>>([
    [item, { from: 0, to: 17, parent: null, index: 0 }],
    [itemPara, { from: 6, to: 17, parent: item, index: 0 }],
    [foot, { from: 19, to: 34, parent: null, index: 1 }],
    [footPara, { from: 25, to: 34, parent: foot, index: 0 }],
    [row, { from: 36, to: 45, parent: null, index: 2 }],
    [cellA, { from: 38, to: 39, parent: row, index: 0 }],
    [cellB, { from: 42, to: 43, parent: row, index: 1 }],
  ]);
  const nestedTree: PassageTree<NestedBlock> = {
    text,
    locate: b => locs.get(b)!,
    *blocks(from = 0, to = text.length) {
      for (const b of all) if (b.to > from && b.from < to) yield b;
    },
  };
  const nestedEngine = createPassageEngine({
    digest,
    placeOf: (_t, file) => file,
    find: () => ({ state: "gone", near: null }),
    follow: () => ({ state: "gone", near: null }),
    spanOf: (t, s) => s.words ?? { from: t.locate(s.blocks[0]).from, to: t.locate(s.blocks[s.blocks.length - 1]!).to },
    spotOf: (blocks, section = false, words = null) => ({ blocks: blocks as unknown as readonly [NestedBlock, ...NestedBlock[]], section, words }),
  });

  const itemSpot = nestedEngine.spotAt(nestedTree, { from: 6, to: 11 });
  assert.equal(itemSpot?.blocks[0], item);
  assert.deepEqual(itemSpot?.words, { from: 6, to: 11 });

  const fullItemSpot = nestedEngine.spotAt(nestedTree, { from: 0, to: 17 });
  assert.equal(fullItemSpot?.blocks[0], item);
  assert.equal(fullItemSpot?.words, null);

  const footSpot = nestedEngine.spotAt(nestedTree, { from: 25, to: 29 });
  assert.equal(footSpot?.blocks[0], foot);

  const singleCell = nestedEngine.spotAt(nestedTree, { from: 38, to: 39 });
  assert.equal(singleCell?.blocks[0], cellA);

  const multiCell = nestedEngine.spotAt(nestedTree, { from: 38, to: 43 });
  assert.equal(multiCell?.blocks[0], row);
});

test("a comment on a value in a table cell notices when another cell in its row changes, without breaking legacy cell rest", () => {
  type CellBlock = { readonly kind: string; readonly tag: string; readonly from: number; readonly to: number; readonly children: readonly CellBlock[] };
  const buildTable = (owner: string, fee: string, other = "70") => {
    const rawLines = ["| Boat | Fee |", "| --- | --- |", `| ${owner} | ${fee} |`, `| Anna | ${other} |`];
    const text = rawLines.join("\n") + "\n";
    const starts: number[] = [];
    let cursor = 0;
    for (const line of rawLines) { starts.push(cursor); cursor += line.length + 1; }
    const rows: CellBlock[] = [], cells: CellBlock[] = [];
    const locs = new Map<CellBlock, { from: number; to: number; parent: CellBlock | null; index: number }>();
    rawLines.forEach((line, rowIndex) => {
      if (rowIndex === 1) return;
      const base = starts[rowIndex]!;
      const cellBlocks: CellBlock[] = [];
      let searchFrom = 0;
      for (const part of line.split("|").slice(1, -1)) {
        const trimmed = part.trim(), at = line.indexOf(trimmed, searchFrom);
        searchFrom = at + trimmed.length;
        const cell: CellBlock = { kind: "cell", tag: `r${rowIndex}c${cellBlocks.length}`, from: base + at, to: base + at + trimmed.length, children: [] };
        cellBlocks.push(cell);
        cells.push(cell);
      }
      const row: CellBlock = { kind: "row", tag: `r${rowIndex}`, from: base, to: base + line.length, children: cellBlocks };
      rows.push(row);
      locs.set(row, { from: row.from, to: row.to, parent: null, index: rows.length - 1 });
      cellBlocks.forEach((cell, index) => locs.set(cell, { from: cell.from, to: cell.to, parent: row, index }));
    });
    const table: CellBlock = { kind: "table", tag: "table", from: 0, to: text.length - 1, children: rows };
    locs.set(table, { from: 0, to: text.length - 1, parent: null, index: 0 });
    const tree: PassageTree<CellBlock> = {
      text,
      locate: block => locs.get(block)!,
      *blocks(from = 0, to = text.length) {
        for (const cell of cells) if (cell.to > from && cell.from < to) yield cell;
      },
    };
    return { text, tree, cells };
  };
  const engine = createPassageEngine<CellBlock, PassageTree<CellBlock>, string>({
    digest,
    placeOf: (tree, file, spot) => {
      if (!spot) return file;
      const first = spot.blocks[0], loc = tree.locate(first);
      return `${first.tag}:${spot.words ? encodeURIComponent(tree.text.slice(spot.words.from, spot.words.to)) : "all"}`;
    },
    find: (tree, place) => {
      const [tag, rel] = place.split(":") as [string, string];
      const all: CellBlock[] = [];
      for (const cell of tree.blocks()) all.push(cell);
      const block = all.find(one => one.tag === tag);
      if (!block) return { state: "gone", near: null };
      const loc = tree.locate(block);
      let words: { from: number; to: number } | null = null;
      if (rel !== "all") {
        const wanted = decodeURIComponent(rel!), at = tree.text.indexOf(wanted, loc.from);
        if (at < loc.from || at + wanted.length > loc.to) return { state: "gone", near: block };
        words = { from: at, to: at + wanted.length };
      }
      return { state: "same", at: { blocks: [block], section: false, words }, by: "text" };
    },
    follow: () => ({ state: "gone", near: null }),
    spanOf: (tree, spot) => spot.words ?? { from: tree.locate(spot.blocks[0]).from, to: tree.locate(spot.blocks[spot.blocks.length - 1]!).to },
    spotOf: (blocks, section = false, words = null) => ({ blocks: blocks as unknown as readonly [CellBlock, ...CellBlock[]], section, words }),
  });
  const FILE = "file:fees" as FileKey;
  const keptOf = (read: ReturnType<typeof engine.evidenceOf>) => ({ read, old: null, chosen: null, others: [], step: null, seen: null });

  const one = buildTable("Berta", "55"), two = buildTable("Berta not Anna", "55"), far = buildTable("Berta", "55", "71");
  const fromOne = one.text.indexOf("55");
  const wholeSpot = engine.spotAt(one.tree, { from: fromOne, to: fromOne + 2 })!;
  assert.equal(wholeSpot.blocks[0]!.kind, "cell");
  const wholeEv = engine.evidenceOf(one.tree, FILE, wholeSpot, "v1");
  assert.ok(wholeEv.rest.length > 0 && wholeEv.rest.length <= 16);
  const unchangedWhole = engine.stand(one.tree, "v1", keptOf(wholeEv));
  assert.ok(unchangedWhole.is === "here" && unchangedWhole.words === "same" && unchangedWhole.around === "same");
  const changedWhole = engine.stand(two.tree, "v2", keptOf(wholeEv));
  assert.ok(changedWhole.is === "here" && changedWhole.words === "same" && changedWhole.around === "changed", "another cell in the row changed");
  const farWhole = engine.stand(far.tree, "v2", keptOf(wholeEv));
  assert.ok(farWhole.is === "here" && farWhole.around === "same", "a different row changing leaves around the same");

  const pOne = buildTable("Berta", "pay 55 now"), pTwo = buildTable("Berta not Anna", "pay 55 now"), pOwn = buildTable("Berta", "pay only 55 now");
  const pAt = pOne.text.indexOf("55");
  const partSpot = engine.spotAt(pOne.tree, { from: pAt, to: pAt + 2 })!;
  assert.ok(partSpot.words);
  const partEv = engine.evidenceOf(pOne.tree, FILE, partSpot, "v1");
  assert.ok(partEv.rest.length <= 16);
  assert.ok((() => { const s = engine.stand(pTwo.tree, "v2", keptOf(partEv)); return s.is === "here" && s.words === "same" && s.around === "changed"; })());
  assert.ok((() => { const s = engine.stand(pOwn.tree, "v2", keptOf(partEv)); return s.is === "here" && s.words === "same" && s.around === "changed"; })());

  const legacyRest = digest.short("pay \0 now");
  assert.equal(legacyRest.length, 16);
  const legacyEv = { ...partEv, rest: legacyRest };
  const legacySame = engine.stand(pOne.tree, "v1", keptOf(legacyEv));
  assert.ok(legacySame.is === "here" && legacySame.around === "same", "legacy cell rest still matches unchanged cell");
  const legacyOther = engine.stand(pTwo.tree, "v2", keptOf(legacyEv));
  assert.ok(legacyOther.is === "here" && legacyOther.around === "same", "legacy cell rest is not compared against row rest");
  const legacyOwn = engine.stand(pOwn.tree, "v2", keptOf(legacyEv));
  assert.ok(legacyOwn.is === "here" && legacyOwn.around === "changed", "legacy cell rest still notices cell edits");
});

test("worthSharing shares only edit-by-edit steps in the current version when others cannot already reach the same span", () => {
  const old = makeTree(HEAD + PAY + TAIL);
  const edited = makeTree(old.text.replace("40 crowns", "55 crowns"));
  const kept = point(old, select(old, "40 crowns"));
  const seen = engine.stepOf(edited, FILE, versionOf(edited), kept.read!, select(edited, "55 crowns"), true);

  assert.deepEqual(engine.worthSharing(edited, versionOf(edited), { ...kept, seen }), seen);
  assert.equal(engine.worthSharing(edited, versionOf(edited), { ...kept, seen: { ...seen, sure: false } }), null);
  assert.equal(engine.worthSharing(edited, versionOf(edited), { ...kept, seen, step: seen }), null);
  assert.equal(engine.worthSharing(edited, versionOf(old), { ...kept, seen }), null);
  assert.equal(engine.worthSharing(edited, versionOf(edited), { ...kept, seen, others: [{ is: "original" }] }), null);

  const above = makeTree("New first line.\n\n" + old.text);
  const redundant = engine.stepOf(above, FILE, versionOf(above), kept.read!, select(above, "40 crowns"), true);
  assert.equal(engine.worthSharing(above, versionOf(above), { ...kept, seen: redundant }), null);
});
