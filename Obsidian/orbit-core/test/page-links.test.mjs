import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { anchoredSince, linkedPages, linkedSince } = createRequire(import.meta.url)("../collab/page-links.js");
const PLAN = "Notes/plan.md", LATER = "Notes/later.md", OTHER = "Notes/other.md";
const page = target => ({ kind: "page", target, relation: "link" }), at = hour => `2026-12-20T${String(hour).padStart(2, "0")}:00:00.000Z`;
const record = (...steps) => ({ values: { links: steps.at(-1)[1].map(page) }, history: steps.map(([hour, targets, patch]) => ({ at: at(hour), patch: patch || { links: targets.map(page) } })) });

describe("the pages that a record links", () => {
  it("are linked since the step from which the record has held the link without a break", () => {
    const kept = record([1, [PLAN]], [2, [PLAN], { title: "Other words" }], [3, [PLAN, OTHER]]), again = record([1, [PLAN]], [2, []], [3, [PLAN]]);
    assert.deepEqual([linkedSince(kept, PLAN), linkedSince(kept, OTHER), linkedSince(again, PLAN)], [1, 3, 3].map(hour => Date.parse(at(hour))));
    assert.deepEqual([linkedSince(kept, LATER), linkedSince({ values: { links: [page(PLAN)] } }, PLAN), linkedSince(null, PLAN)], [null, null, null]);
  });

  it("are named by the anchor of a thread since it was last set, whatever else changed after that", () => {
    const thread = { history: [{ at: at(1), patch: { anchor: { path: PLAN }, text: "a" } }, { at: at(2), patch: { anchor: { path: OTHER } } }, { at: at(3), patch: { resolved: true } }] };
    assert.deepEqual([thread, { history: [{ at: at(1), patch: { text: "a reply" } }] }, null].map(anchoredSince), [Date.parse(at(2)), null, null]);
  });

  it("are asked for by that time, so a link goes with its page and not with its name", () => {
    const asked = [], places = linkedPages(record([1, [PLAN]], [3, [PLAN, OTHER]]), (path, since) => { asked.push([path, since]); return path === PLAN ? LATER : path; });
    assert.deepEqual([[...places], asked], [[[PLAN, LATER], [OTHER, OTHER]], [[PLAN, Date.parse(at(1))], [OTHER, Date.parse(at(3))]]]);
  });

  it("are two pages when the record names both the place where its page went and the next page of the old name", () => {
    const places = linkedPages(record([1, [PLAN]], [3, [LATER, PLAN]]), (path, since) => (path === PLAN && since !== null ? LATER : path));
    assert.deepEqual([...places], [[LATER, LATER], [PLAN, PLAN]]);
  });
});
