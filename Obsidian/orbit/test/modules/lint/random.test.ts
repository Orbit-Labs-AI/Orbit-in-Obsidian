import assert from "node:assert/strict";
import test from "node:test";
import { dice } from "../../shared/markdown/world.ts";
import { checkNote } from "../../../src/modules/lint/rules/structure.ts";
import { areSafeChanges } from "../../../src/shared/markdown/text.ts";

test("ten thousand malformed notes finish with ranges and repairs in the original text", { tags: ["lint.structure", "lint.links"] }, async () => {
  const d = dice(13081), mix = ["[[Wrong#bad]]", "## A", "# B", "#### C", "%%", "<!--", "----", "~~~~", "$$", "🙂", "[b](bad)", "^same", "![]()", "| a | b |\n| - |", "> list", "- [ ] read", "", "=======\n", "<<<<<<< a", ">>>>>>> b"];
  const around = { follow: () => null, near: () => [], write: (path: string) => path, places: async () => [] };
  let seen = 0;
  for (let i = 0; i < 10_000; i++) {
    const text = Array.from({ length: d.below(14) }, () => d.pick(mix)).join("\n");
    for (const item of await checkNote({ path: null, text }, around)) {
      seen++;
      assert.ok(item.from >= 0 && item.from <= item.to && item.to <= text.length, item.rule);
      for (const repair of item.repairs ?? []) if ("changes" in repair) assert.ok(areSafeChanges(text, repair.changes), item.rule);
    }
  }
  assert.ok(seen > 1_000);
});
