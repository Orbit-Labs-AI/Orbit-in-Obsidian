import assert from "node:assert/strict";
import { test } from "node:test";
import { diffPassages, highlightChange, locateChangeInNow } from "../../../src/modules/history/place.ts";

test("highlights a historical change at its shifted position in the current note", { tags: ["history.highlight-diff"] }, async () => {
  const before = "# Plan\n\nAlpha line.\nBeta line.\n";
  const after = "# Plan\n\nAlpha line.\nGamma updated line.\n";
  const now = "# Plan\n\nAdded intro.\nMore intro.\n\nAlpha line.\nGamma updated line.\nTail line.\n";

  const passages = diffPassages(before, after);
  assert.equal(passages.length, 1);
  const located = locateChangeInNow(before, after, now, passages[0]!);
  assert.equal(located.is, "here");
  if (located.is !== "here") return;
  assert.equal(now.slice(located.span.from, located.span.to), "Gamma updated line.\n");

  const shown: { path: string; span: { from: number; to: number } | undefined; verified: boolean }[] = [];
  const res = await highlightChange(
    {
      async show(path, place, how) {
        const span = place && "from" in place && "to" in place ? place : place && "span" in place ? place.span : undefined;
        const check = typeof how === "function" ? how : how?.current;
        shown.push({ path, span, verified: check ? check(now) : false });
        return "shown" as const;
      },
    },
    "Projects/Plan.md",
    now,
    located,
  );
  assert.equal(res.highlighted, true);
  assert.equal(shown.length, 1);
  assert.equal(shown[0]!.path, "Projects/Plan.md");
  assert.equal(shown[0]!.verified, true);
  assert.deepEqual(shown[0]!.span, located.span);
});

test("explains why a removed or replaced passage cannot be highlighted and offers a restore span", { tags: ["history.highlight-diff"] }, async () => {
  const before = "One\nTwo\nThree\n";
  const after = "One\nSecond version\nThree\n";
  const now = "One\nCompletely rewritten\nThree\n";

  const passages = diffPassages(before, after);
  const located = locateChangeInNow(before, after, now, passages[0]!);
  assert.equal(located.is, "gone");
  if (located.is !== "gone") return;
  assert.equal(located.reason, "replaced");
  assert.equal(after.slice(located.restore.then.from, located.restore.then.to), "Second version\n");
  assert.equal(now.slice(located.restore.now.from, located.restore.now.to), "Completely rewritten\n");

  let called = false;
  const res = await highlightChange({ async show() { called = true; return "shown"; } }, "Note.md", now, located);
  assert.equal(res.highlighted, false);
  assert.equal(called, false);
});

test("explains deletion-only historical changes and points restore at the removed text", { tags: ["history.highlight-diff"] }, () => {
  const before = "Line A\nRemoved line\nLine C\n";
  const after = "Line A\nLine C\n";
  const now = "Line A\nLine C\n";

  const passages = diffPassages(before, after);
  const located = locateChangeInNow(before, after, now, passages[0]!);
  assert.equal(located.is, "gone");
  if (located.is !== "gone") return;
  assert.equal(located.reason, "deleted-in-version");
  assert.equal(before.slice(located.restore.then.from, located.restore.then.to), "Removed line\n");
  assert.equal(located.restore.now.from, located.restore.now.to);
});
