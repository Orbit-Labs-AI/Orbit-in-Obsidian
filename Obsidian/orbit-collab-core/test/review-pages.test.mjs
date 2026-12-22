import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { homePage, namedPage } = require("../review-pages.js");

const BEGAN = Date.parse("2026-12-01T09:00:00.000Z"), HOUR = 3_600_000;
const decisionFor = page => ({ values: { rationale: `审阅 [[${page.replace(/\.md$/, "")}|title]] · @alice` }, history: [{ at: new Date(BEGAN).toISOString() }] });
const after = hours => BEGAN + hours * HOUR;

function movesOf(...hops) {
  const list = hops.map(([from, to, at]) => ({ from, to, at }));
  return {
    history(page) {
      const chain = [];
      for (let to = page, hop; (hop = list.findLast(entry => entry.to === to && !chain.includes(entry))); to = hop.from) chain.unshift(hop);
      return chain;
    },
    resolve: page => list.find(entry => entry.from === page)?.to ?? null,
  };
}
const lifecycleOf = events => ({
  status: page => { const last = (events[page] || []).at(-1); return last?.event === "deleted" ? { state: "deleted", ...last } : { state: "live" }; },
  history: page => events[page] || [],
});

describe("the page that a review decision belongs to", () => {
  it("is the page it names, and a copy with the same hook is not", () => {
    assert.equal(homePage(decisionFor("a.md"), ["a.md", "copy.md"]), "a.md");
    assert.equal(homePage(decisionFor("a.md"), ["copy.md", "a.md"]), "a.md");
  });

  it("follows the page when it is renamed, also when a new page takes its old name with a copy of its text", () => {
    const moves = movesOf(["a.md", "a of November.md", after(5)]);
    assert.equal(homePage(decisionFor("a.md"), ["a of November.md"], { moves }), "a of November.md");
    assert.equal(homePage(decisionFor("a.md"), ["a.md", "a of November.md"], { moves }), "a of November.md");
    const earlier = movesOf(["a.md", "older.md", after(-5)]);
    assert.equal(homePage(decisionFor("a.md"), ["a.md", "older.md"], { moves: { ...earlier, resolve: page => page } }), "a.md", "a rename from before the review moved another page");
  });

  it("stays with the only page that carries its hook when no rename is known, since Git misses a rename with many edits", () => {
    const rewritten = lifecycleOf({ "a.md": [{ event: "created", at: after(-9), commit: "c1" }, { event: "deleted", at: after(3), commit: "c3" }], "b.md": [{ event: "created", at: after(3), commit: "c3" }] });
    assert.equal(homePage(decisionFor("a.md"), ["b.md"], { lifecycle: rewritten }), "b.md");
    assert.equal(homePage(decisionFor("a.md"), ["b.md"]), "b.md");
  });

  it("is nobody's when only copies are left: one made before the page was deleted, or several", () => {
    const deleted = lifecycleOf({ "a.md": [{ event: "created", at: after(-9), commit: "c1" }, { event: "deleted", at: after(3), commit: "c3" }], "copy.md": [{ event: "created", at: after(1), commit: "c2" }] });
    assert.equal(homePage(decisionFor("a.md"), ["copy.md"], { lifecycle: deleted }), "");
    assert.equal(homePage(decisionFor("a.md"), ["copy.md", "copy 2.md"]), "");
  });

  it("a page without the hook takes the decision that names it, but not one of a page that was deleted before it", () => {
    assert.equal(namedPage(decisionFor("a.md")), "a.md");
    assert.equal(namedPage(decisionFor("a.md"), { moves: movesOf(["a.md", "b.md", after(1)]) }), "b.md");
    const again = lifecycleOf({ "a.md": [{ event: "created", at: after(-9), commit: "c1" }, { event: "deleted", at: after(3), commit: "c3" }, { event: "restored", at: after(8), commit: "c4" }] });
    assert.equal(namedPage(decisionFor("a.md"), { lifecycle: again }), "");
    assert.equal(namedPage({ values: { rationale: "no link" }, history: [] }), "");
  });
});
