import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { apply } from "../../../src/shared/markdown/text.ts";
import { structure } from "../../../src/modules/lint/rules/structure.ts";

function repaired(text: string, rule: string, choice = 0) {
  const found = structure(parse(text)).find(f => f.rule === rule);
  assert.ok(found, rule);
  const repair = found.repairs?.[choice];
  assert.ok(repair && "changes" in repair);
  return apply(text, repair.changes);
}

test("a skipped level lifts the entire branch, not its next sibling", { tags: ["lint.structure"] }, () => {
  assert.equal(repaired("# A\n\n#### B\n\n##### Child\n\n## End\n", "lint.heading-skip"), "# A\n\n## B\n\n### Child\n\n## End\n");
  assert.deepEqual(structure(parse("## First\n\n### Second\n\n# End\n")), []);
});

test("choosing a conflict version never copies its base or changes a neighbour", { tags: ["lint.structure"] }, () => {
  const text = "Above\n\n<<<<<<< a\none\n||||||| base\nold\n=======\ntwo\n>>>>>>> b\n\nBelow";
  for (const [i, value] of ["one", "two", "one\ntwo"].entries()) assert.equal(repaired(text, "lint.conflict", i), "Above\n\n" + value + "\n\nBelow");
});

test("repair a table to its widest row and retain pipes in cells", { tags: ["lint.structure"] }, () => {
  const text = "| A | B |\n| :- | -: |\n| 1 | a\\|b | 3 |\n| 4 |\n";
  const result = repaired(text, "lint.table-cells");
  const table = parse(result).roots[0]!;
  assert.equal(table.kind, "table");
  assert.deepEqual(table.children.map(row => row.children.length), [3, 3, 3]);
  assert.ok(result.includes("a\\|b") && result.includes("| :- | -: |"));
  assert.deepEqual(structure(parse(result)), []);
});

test("repairs close the matching fence, formula or comment before resumed prose and also offer the end", { tags: ["lint.structure"] }, () => {
  for (const [open, end] of [["~~~~ts", "~~~~"], ["$$", "$$"], ["%%", "%%"], ["<!--", "-->"]] as const) {
    const raw = open + "\nvalue\n\n## Next\n\nText.\n";
    const early = repaired(raw, "lint.open-end"), late = repaired(raw, "lint.open-end", 1);
    assert.ok(early.includes("value\n" + end + "\n\n## Next"));
    assert.ok(late.endsWith(end + "\n"));
    assert.equal(parse(early).issues.length, 0);
    assert.equal(parse(late).issues.length, 0);
  }
});

test("only the second ID goes and code or comment examples never become repairs", { tags: ["lint.structure"] }, () => {
  const text = "A ^same\n\nB ^same\n\n~~~md\nC ^same\n![](bad)\n~~~\n\n%%\n### Heading\n%%\n";
  assert.deepEqual(structure(parse(text)).map(f => f.rule), ["lint.duplicate-id"]);
  assert.equal(repaired(text, "lint.duplicate-id"), text.replace("B ^same", "B"));
});
