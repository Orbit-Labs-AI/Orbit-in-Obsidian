import assert from "node:assert/strict";
import test from "node:test";
import { changes, labels } from "./labels.mjs";

test("synchronizing never deletes other labels or rewrites matching ones", () => {
  assert.deepEqual(changes(labels, [{ name: "help wanted" }, ...labels]), []);
  assert.equal(changes(labels, []).length, labels.length);
});

test("one case-insensitive rename preserves the label and its issue links", () => {
  const label = { name: "size: XS", color: "D9D9D9", description: "Small" };
  assert.deepEqual(changes([label], [{ ...label, name: "size: xs" }]), [{
    method: "PATCH", path: "/size%3A%20xs",
    body: { new_name: label.name, color: label.color, description: label.description }
  }]);
  assert.deepEqual(changes([label], [{ ...label, color: "d9d9d9" }]), []);
  assert.throws(() => changes([label, { ...label, name: "size: xs" }], []), /duplicate/);
});
