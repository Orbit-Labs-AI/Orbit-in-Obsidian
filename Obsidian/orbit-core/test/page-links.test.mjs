import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { linkedPages, whenLinked, whenWritten } = createRequire(import.meta.url)("../collab/page-links.js");
const PLAN = "Notes/plan.md", LATER = "Notes/later.md", OLDER = "Notes/older.md", OTHER = "Notes/other.md";
const page = target => ({ kind: "page", target, relation: "link" }), at = hour => `2026-12-20T${String(hour).padStart(2, "0")}:00:00.000Z`;
const record = (...steps) => ({
  values: { links: steps.at(-1)[1].map(page) },
  history: steps.map(([number, targets, patch, hour = number], index) => ({ id: "step " + number, at: at(hour), parents: index ? ["step " + steps[index - 1][0]] : [], patch: patch || { links: targets.map(page) } })).sort((a, b) => a.at.localeCompare(b.at)),
});
const written = (number, hour = number) => ({ since: Date.parse(at(hour)), event: "step " + number });

function indexOf(...turns) {
  const placesAt = step => turns.findLast(([from]) => !step || from <= Number(step.event.slice(5)))[1];
  const resolve = (path, record) => { const named = placesAt(record?.event ? record : null)[path.normalize("NFC")], places = placesAt(record?.at); return Object.keys(places).find(place => places[place] === named) ?? null; };
  return { resolve };
}
const shown = (linking, index) => [...linkedPages(linking, index, (path, step) => index.resolve(path, step))];

describe("the pages that a record links", () => {
  it("are linked since the step from which the record has held the link without a break", () => {
    const kept = record([1, [PLAN]], [2, [PLAN], { title: "Other words" }], [3, [PLAN, OTHER]]), again = record([1, [PLAN]], [2, []], [3, [PLAN]]);
    assert.deepEqual([[...whenLinked(kept)], [...whenLinked(again)]], [[[PLAN, written(1)], [OTHER, written(3)]], [[PLAN, written(3)]]]);
    assert.deepEqual([{ values: { links: [page(PLAN)] } }, null].map(each => whenLinked(each).size), [0, 0]);
  });

  it("are named by the anchor of a thread since it was last set, whatever else changed after that", () => {
    const thread = record([1, [], { anchor: { path: PLAN }, text: "a" }], [2, [], { anchor: { path: OTHER } }], [3, [], { resolved: true }]);
    assert.deepEqual([thread, record([1, [], { text: "a reply" }]), null].map(each => whenWritten(each, "anchor")), [written(2), null, null]);
  });

  it("are asked for by that step, so a link goes with its page and not with its name", () => {
    const asked = [], places = linkedPages(record([1, [PLAN]], [3, [PLAN, OTHER]]), null, (path, step) => { asked.push([path, step]); return path === PLAN ? LATER : path; });
    assert.deepEqual([[...places], asked], [[[PLAN, LATER], [OTHER, OTHER]], [[PLAN, written(1)], [OTHER, written(3)]]]);
  });

  it("are its pages whichever Unicode form the record and the index write a name in", () => {
    const composed = "Notes/Überblick.md".normalize("NFC"), decomposed = composed.normalize("NFD"), index = indexOf([0, { [PLAN]: 1 }], [2, { [composed]: 1, [PLAN]: 2 }], [4, { [OLDER]: 1, [PLAN]: 2 }]);
    assert.deepEqual(shown(record([1, [PLAN]], [3, [decomposed, PLAN]]), index), [[decomposed, OLDER], [PLAN, PLAN]]);
  });

  const one = "the first page", two = "the second page", three = "the third page", other = "another page", A = "Moved/a.md", B = "Moved/b.md", C = "Moved/c.md";
  const renamed = [[0, { [PLAN]: one, [OTHER]: other }], [2, { [PLAN]: two, [LATER]: one, [OTHER]: other }]];
  const movedOn = [[0, { [PLAN]: two, [LATER]: one }], [2, { [PLAN]: three, [LATER]: two, [OLDER]: one }], [4, { [A]: one, [B]: two, [C]: three }]];
  const goneFirst = [[0, { [PLAN]: two, [LATER]: one }], [2, { [PLAN]: three, [LATER]: two }], [4, { [B]: two, [C]: three }]];
  for (const [what, turns, steps, expected] of [
    ["a page keeps its link when a writer repeats its old name, which another page has by then", renamed, [[1, [PLAN]], [3, [PLAN, OTHER]]], [[PLAN, LATER], [OTHER, OTHER]]],
    ["the next page of a name, linked beside the first one, keeps its link when the first one moves on", [...renamed, [4, { [PLAN]: two, [OLDER]: one }]], [[1, [PLAN]], [3, [LATER, PLAN]]], [[LATER, OLDER], [PLAN, PLAN]]],
    ["it keeps its link when the first one is gone", [...renamed, [4, { [PLAN]: two }]], [[1, [PLAN]], [3, [LATER, PLAN]]], [[LATER, null], [PLAN, PLAN]]],
    ["it keeps its link when the first one is taken out", [...renamed, [6, { [A]: one, [B]: two }]], [[1, [PLAN]], [3, [LATER, PLAN]], [5, [PLAN]]], [[PLAN, B]]],
    ["each page keeps its link when the names move on by one and the newest page is linked too", movedOn, [[1, [PLAN, LATER]], [3, [LATER, OLDER, PLAN]]], [[LATER, B], [OLDER, A], [PLAN, C]]],
    ["the younger page keeps its link when the names move on by one and the older page is taken out", movedOn, [[1, [PLAN, LATER]], [3, [LATER]]], [[LATER, B]]],
    ["neither page is taken for the other when a writer who follows no page repeats both names", movedOn, [[1, [PLAN, LATER]], [3, [PLAN, LATER, OTHER]]], [[PLAN, B], [LATER, A], [OTHER, null]]],
    ["the same names mean the younger two pages once the oldest is gone and the newest is linked", goneFirst, [[1, [LATER, PLAN]], [3, [LATER, PLAN]]], [[LATER, B], [PLAN, C]]],
    ["two pages that have swapped their names both keep their links", [[0, { [PLAN]: one, [LATER]: two }], [2, { [PLAN]: two, [LATER]: one }], [4, { [A]: one, [B]: two }]], [[1, [PLAN, LATER]], [3, [LATER, PLAN]]], [[LATER, A], [PLAN, B]]],
    ["the steps count in the order in which they were written, whatever the clocks of their writers say", [...renamed, [4, { [PLAN]: two, [OLDER]: one }]], [[1, [PLAN], null, 9], [3, [LATER, PLAN], null, 2]], [[LATER, OLDER], [PLAN, PLAN]]],
  ]) it("are its pages and not its names: " + what, () => assert.deepEqual(shown(record(...steps), indexOf(...turns)), expected));
});
