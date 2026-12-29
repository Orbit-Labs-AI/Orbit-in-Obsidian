import assert from "node:assert/strict";
import test from "node:test";
import { asEdits } from "../../../src/modules/lint/edits.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { apply } from "../../../src/shared/markdown/text.ts";
import { cases, cut } from "../../shared/markdown/repairs.ts";
import { find, spanOf, type Place } from "../../../src/shared/markdown/place.ts";
import { DELTA, desk } from "../docmodel/desk.ts";



for (const [name, source, make] of cases) test("repair edits use exact places and only the requested words: " + name, { tags: ["lint.structure", "lint.links"] }, async t => {
  const one = await desk({ [DELTA]: source });
  t.after(() => one.close());
  const { version: since } = await one.read({ file: DELTA });
  const changes = make(source), expected = apply(source, changes);
  const tree = parse(source), edits = asEdits(tree, changes);
  assert.ok(edits?.length);
  if (tree.issues.length) {
    assert.equal(edits.length, 1);
    const edit = edits[0]!, target = find(tree, edit.at as Place, true);
    assert.ok("at" in target);
    const { from, to } = spanOf(tree, target.at);
    if (edit.do === "replace") {
      assert.equal(source.slice(0, from) + edit.text + source.slice(to).replace(/\n$/, ""), expected.replace(/\n$/, ""));
    } else {
      assert.ok(edit.do === "words" && edit.find);
      const body = source.slice(from, to);
      assert.equal(body.indexOf(edit.find), body.lastIndexOf(edit.find));
      assert.equal(source.slice(0, from) + body.replace(edit.find, edit.text!) + source.slice(to), expected);
    }
    return;
  }
  await one.patch({ file: DELTA, since, edits: [...edits] });
  assert.equal(one.pages.files.get(DELTA), expected);
});

test("incompatible repairs refuse the entire batch", { tags: ["lint.structure"] }, () => {
  const tree = parse("One line 🌊\n");
  assert.equal(asEdits(tree, [cut(tree.text, "One", ""), cut(tree.text, "One line", "Two")]), null);
  assert.equal(asEdits(tree, [{ from: 10, to: 10, insert: "inside the emoji" }]), null);
});
