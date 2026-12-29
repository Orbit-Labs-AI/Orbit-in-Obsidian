import assert from "node:assert/strict";
import test from "node:test";
import { changes, labels, synchronize } from "./labels.mjs";

test("preview only lists changes; --apply writes only the missing label", () => {
  const missing = labels.find(label => label.name === "zone: talk");
  const calls = [];
  function gh(program, args, options) {
    assert.equal(program, "gh");
    calls.push(args);
    if (args.includes("--paginate")) return JSON.stringify([labels.filter(label => label !== missing)]);
    assert.deepEqual(JSON.parse(options.input), missing);
  }
  synchronize([], gh);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("--paginate"));
  assert.throws(() => synchronize(["--aply"], gh), /Usage/);
  synchronize(["--apply"], gh);
  assert.equal(calls.length, 3);
  assert.ok(calls[2].includes("POST"));
});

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
