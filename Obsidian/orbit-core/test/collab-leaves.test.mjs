import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function modulesLoadedBy(rel, name) {
  const probe = `const path = require("node:path"); const leaf = require(${JSON.stringify(path.join(coreRoot, rel))});
    process.stdout.write(JSON.stringify({ kind: typeof leaf[${JSON.stringify(name)}], loaded: Object.keys(require.cache).map(file => path.relative(${JSON.stringify(coreRoot)}, file)).sort() }));`;
  return JSON.parse(execFileSync(process.execPath, ["-e", probe], { encoding: "utf8" }));
}

describe("collab leaf modules", () => {
  it("the property order and the review wait rule load on their own, so Split View bundles neither the property model nor the mention scanner", () => {
    assert.deepEqual(modulesLoadedBy("collab/property-order.js", "ORDER"), { kind: "object", loaded: ["collab/property-order.js"] });
    assert.deepEqual(modulesLoadedBy("collab/review-waits.js", "waitsFor"), { kind: "function", loaded: ["collab/review-waits.js"] });
    assert.equal(require("../collab/properties.js").ORDER, require("../collab/property-order.js").ORDER);
    const review = { state: "pending", reviewers: ["rita"], authors: ["alice"] };
    assert.deepEqual(["rita", "alice"].map(actor => require("../collab/review-state.js").waitsFor(review, actor)), [true, false]);
  });

  it("keys added in 0.1.0 go last in the property order: a build that does not know them keeps unknown keys after every listed one, so two builds never reorder a note back and forth", () => {
    const { ORDER } = require("../collab/property-order.js");
    assert.deepEqual(ORDER.slice(-2), ["orbit_related", "orbit_published"]);
    assert.ok(Object.isFrozen(ORDER));
  });

  it("a review waits for its reviewers while pending or revised, and for its authors, or else its requester, while changes are requested", () => {
    const { waitsFor } = require("../collab/review-waits.js");
    const info = state => ({ state, reviewers: ["rita"], authors: ["alice"] });
    assert.equal(waitsFor(info("pending"), "rita"), true);
    assert.equal(waitsFor(info("revised"), "rita"), true);
    assert.equal(waitsFor(info("pending"), "alice"), false);
    assert.equal(waitsFor(info("changes-requested"), "alice"), true);
    assert.equal(waitsFor({ state: "changes-requested", reviewers: ["rita"], authors: [] }, "rex", "rex"), true);
    assert.equal(waitsFor({ state: "changes-requested", reviewers: ["rita"], authors: [] }, "rex", "sam"), false);
    assert.equal(waitsFor(info("approved"), "rita"), false);
    assert.equal(waitsFor(null, "rita"), false);
  });
});
