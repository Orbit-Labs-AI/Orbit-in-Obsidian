import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileKey } from "../../../src/contracts/anchor.ts";
import { evidenceOf, spotAt, stand, stepOf, versionOf, worthSharing, type EngineKept } from "../../../src/modules/anchor/rules.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";

const file: FileKey = "file:harbour";
const original = parse("# Fees\n\nThe fee is 40 crowns for each boat that enters the harbour.\n");
const edited = parse("# Fees\n\nThe fee is 55 crowns for each boat that enters the harbour.\n\nThere are 89 places in the harbour.\n");
const version = versionOf(edited);
function select(tree: ReturnType<typeof parse>, words: string) {
  const from = tree.text.indexOf(words);
  return spotAt(tree, { from, to: from + words.length })!;
}
const read = evidenceOf(original, file, select(original, "40 crowns"), versionOf(original));
const first = stepOf(edited, file, version, read, select(edited, "55 crowns"), true);
const second = stepOf(edited, file, version, read, select(edited, "89 places"), true);
const kept: EngineKept = { read, seen: null, step: first, old: null, chosen: null, others: [] };

test("two independently followed places are a disagreement, not permission to move the passage again", { tags: ["anchor.share-step"] }, () => {
  const two = { ...kept, seen: second };
  const now = stand(edited, version, two);
  assert.equal(now.is, "unsure");
  if (now.is !== "unsure") return;
  assert.equal(now.why, "disagree");
  assert.deepEqual(now.among.map(at => at.words), [second.span, first.span]);
  assert.equal(worthSharing(edited, version, two), null);
  const chosen = evidenceOf(edited, file, select(edited, "89 places"), version);
  const manual = stand(edited, version, { ...two, chosen });
  assert.deepEqual(manual.is === "here" && manual.at?.words, second.span);
});

test("a device checks the span, block and version on a shared hint and does not promote stale hints", { tags: ["anchor.share-step"] }, () => {
  for (const step of [{ ...first, span: second.span }, { ...first, blocks: second.blocks }, { ...first, place: second.place }]) {
    const now = stand(edited, version, { ...kept, step });
    assert.equal(now.is, "rewritten");
  }
  const late = parse(edited.text + "\nA footnote that arrived separately.\n");
  const changed = stand(late, versionOf(late), kept);
  assert.equal(changed.is === "here" && changed.proven, false);
  assert.equal(worthSharing(edited, version, { ...kept, step: null, seen: { ...first, sure: false } }), null);
});
