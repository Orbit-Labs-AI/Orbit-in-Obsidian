import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { linkedPages, whenLinked, whenWritten } = createRequire(import.meta.url)("../collab/page-links.js");
const PLAN = "Notes/plan.md", LATER = "Notes/later.md", OTHER = "Notes/other.md";
const page = target => ({ kind: "page", target, relation: "link" }), at = hour => `2026-12-20T${String(hour).padStart(2, "0")}:00:00.000Z`;
const record = (...steps) => ({ values: { links: steps.at(-1)[1].map(page) }, history: steps.map(([hour, targets, patch]) => ({ id: "step " + hour, at: at(hour), patch: patch || { links: targets.map(page) } })) }), written = hour => ({ since: Date.parse(at(hour)), event: "step " + hour });

describe("the pages that a record links", () => {
  it("are linked since the step from which the record has held the link without a break", () => {
    const kept = record([1, [PLAN]], [2, [PLAN], { title: "Other words" }], [3, [PLAN, OTHER]]), again = record([1, [PLAN]], [2, []], [3, [PLAN]]);
    assert.deepEqual([whenLinked(kept, PLAN), whenLinked(kept, OTHER), whenLinked(again, PLAN)], [1, 3, 3].map(written));
    assert.deepEqual([whenLinked(kept, LATER), whenLinked({ values: { links: [page(PLAN)] } }, PLAN), whenLinked(null, PLAN)], [null, null, null]);
  });

  it("are named by the anchor of a thread since it was last set, whatever else changed after that", () => {
    const thread = record([1, [], { anchor: { path: PLAN }, text: "a" }], [2, [], { anchor: { path: OTHER } }], [3, [], { resolved: true }]);
    assert.deepEqual([thread, record([1, [], { text: "a reply" }]), null].map(each => whenWritten(each, "anchor")), [written(2), null, null]);
  });

  it("are asked for by that step, so a link goes with its page and not with its name", () => {
    const asked = [], places = linkedPages(record([1, [PLAN]], [3, [PLAN, OTHER]]), (path, step) => { asked.push([path, step]); return path === PLAN ? LATER : path; });
    assert.deepEqual([[...places], asked], [[[PLAN, LATER], [OTHER, OTHER]], [[PLAN, written(1)], [OTHER, written(3)]]]);
  });

  it("are two pages when the record names both the place where its page went and the next page of the old name", () => {
    const places = linkedPages(record([1, [PLAN]], [3, [LATER, PLAN]]), (path, step) => (path === PLAN && step ? LATER : path));
    assert.deepEqual([...places], [[LATER, LATER], [PLAN, PLAN]]);
  });
});
