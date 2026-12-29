import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { diffHunks } from "../../../src/shared/hunks.ts";
import { pickStands } from "../../../src/ui/rich-field/picks.ts";
import { mergePicks, remapAllPicks, remapPicks } from "../../../src/ui/rich-field/remap.ts";
import type { Picked } from "../../../src/ui/rich-field/types.ts";
import { standInMergeThree } from "./test-standins.ts";

function makePick(id: string, text: string, doc: string, trigger = "mention.name", value = `agent:${text.slice(1)}`): Picked {
  const from = doc.indexOf(text);
  assert.ok(from >= 0, `expected ${text} in ${doc}`);
  return { id, trigger, value, text, from, to: from + text.length };
}

test("diffHunks reconstructs target across empty, prefix, suffix, middle, multi-hunk and Unicode edits", () => {
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ["", ""],
    ["same", "same"],
    ["base @AlphainO", "PRE base @AlphainO"],
    ["base @AlphainO", "base @AlphainO POST"],
    ["hello @AlphainO world", "PRE hello @AlphainO world POST"],
    ["第一段\n@陈一 请看\n第三段", "改第一段\n@陈一 请看\n改第三段"],
    ["a\nb\nc\nd", "a1\nb\nc\nd1"],
    ["one two three four", "ONE two three FOUR"],
  ];
  for (const [before, after] of pairs) {
    const hunks = diffHunks(before, after);
    const applied = ChangeSet.of(hunks, before.length).apply(Text.of(before.split("\n"))).toString();
    assert.equal(applied, after, `${before} -> ${after}`);
  }
});

test("remapPicks fixes B2.5 by shifting saved picks across prepended text and keeping both sides", () => {
  const foundText = "base @AlphainO";
  const foundPick = makePick("p1", "@AlphainO", foundText);
  const merged = standInMergeThree("base", "PRE base", foundText);
  assert.equal(merged, "PRE base @AlphainO");

  const remapped = remapPicks(foundText, merged!, [foundPick]);
  assert.equal(remapped.length, 1);
  assert.equal(remapped[0]?.from, 9);
  assert.equal(remapped[0]?.to, 18);
  assert.equal(merged!.slice(remapped[0]!.from, remapped[0]!.to), "@AlphainO");

  const typedText = "@陈一 base";
  const typedPick = makePick("p2", "@陈一", typedText, "mention.name", "person:陈一");
  const bothMerged = standInMergeThree("base", typedText, foundText);
  assert.equal(bothMerged, "@陈一 base @AlphainO");
  const combined = mergePicks(
    remapPicks(foundText, bothMerged!, [foundPick]),
    remapPicks(typedText, bothMerged!, [typedPick]),
  );
  assert.deepEqual(
    combined.map(pick => [pick.id, bothMerged!.slice(pick.from, pick.to)]),
    [
      ["p2", "@陈一"],
      ["p1", "@AlphainO"],
    ],
  );
});

test("remapPicks keeps picks across edits on both sides and drops picks whose boundary or interior changed", () => {
  const before = "hello @AlphainO world";
  const pick = makePick("p1", "@AlphainO", before);

  const bothSides = "PRE hello @AlphainO world POST";
  const kept = remapPicks(before, bothSides, [pick]);
  assert.equal(kept.length, 1);
  assert.equal(bothSides.slice(kept[0]!.from, kept[0]!.to), "@AlphainO");

  const prefixedEmail = "hello foo@AlphainO world";
  assert.equal(remapPicks(before, prefixedEmail, [pick]).length, 0);
  const prefixedAll = remapAllPicks(before, prefixedEmail, [pick]);
  assert.equal(prefixedAll.picks.length, 0);
  assert.equal(prefixedAll.lapsed.length, 1);
  assert.equal(prefixedEmail.slice(prefixedAll.lapsed[0]!.from, prefixedAll.lapsed[0]!.to), "@AlphainO");

  const escaped = "hello \\@AlphainO world";
  const escapedAll = remapAllPicks(before, escaped, [pick]);
  assert.equal(escapedAll.picks.length, 0);
  assert.equal(escapedAll.lapsed.length, 1);
  assert.equal(escaped.slice(escapedAll.lapsed[0]!.from, escapedAll.lapsed[0]!.to), "@AlphainO");

  const suffixed = "hello @AlphainOx world";
  assert.equal(remapPicks(before, suffixed, [pick]).length, 0);
  const suffixedAll = remapAllPicks(before, suffixed, [pick]);
  assert.equal(suffixedAll.picks.length, 0);
  assert.equal(suffixedAll.lapsed.length, 1);

  const mutatedInterior = "hello @AlphaXino world";
  assert.equal(remapPicks(before, mutatedInterior, [pick]).length, 0);
  const mutatedAll = remapAllPicks(before, mutatedInterior, [pick]);
  assert.equal(mutatedAll.picks.length, 0);
  assert.equal(mutatedAll.lapsed.length, 0);
});

test("remapPicks preserves both sides across fallback newline concatenation", () => {
  const foundText = "earlier @AlphainO note";
  const typedText = "new @陈一 line";
  const merged = `${foundText}\n${typedText}`;
  const combined = mergePicks(
    remapPicks(foundText, merged, [makePick("p1", "@AlphainO", foundText)]),
    remapPicks(typedText, merged, [makePick("p2", "@陈一", typedText, "mention.name", "person:陈一")]),
  );
  assert.equal(combined.length, 2);
  assert.equal(merged.slice(combined[0]!.from, combined[0]!.to), "@AlphainO");
  assert.equal(merged.slice(combined[1]!.from, combined[1]!.to), "@陈一");
});

test("standInMergeThree handles B2.12 identity and EOF edits cleanly", { tags: ["editor.join-changes"] }, () => {
  assert.equal(standInMergeThree("hello", "hello", "hello world"), "hello world");
  assert.equal(standInMergeThree("hello", "hi", "hi"), "hi");
  assert.equal(standInMergeThree("hello", "hello world", "hello"), "hello world");
  assert.equal(standInMergeThree("a\nb\nc", "a1\nb\nc", "a\nb\nc1"), "a1\nb\nc1");
  assert.equal(standInMergeThree("same", "mine", "theirs"), null);
});

test("randomized 300-step pick remapping preserves valid untouched picks and never outputs invalid offsets", () => {
  let seed = 0x51a7f319;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const chunks = ["alpha ", "beta ", "中文 ", "\n", "123 ", "note ", "  "];
  for (let step = 0; step < 300; step++) {
    const left = chunks[next() % chunks.length]! + chunks[next() % chunks.length]!;
    const right = chunks[next() % chunks.length]! + chunks[next() % chunks.length]!;
    const before = `${left}@AlphainO ${right}`;
    const pick = makePick(`p-${step}`, "@AlphainO", before);
    const addLeft = chunks[next() % chunks.length]!;
    const addRight = chunks[next() % chunks.length]!;
    const after = `${addLeft}${left}@AlphainO ${right}${addRight}`;
    const remapped = remapPicks(before, after, [pick]);
    const doc = Text.of(after.split("\n"));
    for (const kept of remapped) {
      assert.equal(pickStands(doc, kept), true);
      assert.equal(after.slice(kept.from, kept.to), "@AlphainO");
    }
    assert.equal(remapped.length, 1);
  }
});
