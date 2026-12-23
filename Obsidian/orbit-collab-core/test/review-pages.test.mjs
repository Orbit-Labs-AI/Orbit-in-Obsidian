import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { heirOf, pageOfReview, vacatedAt } = require("../review-pages.js");

const BEGAN = Date.parse("2026-12-01T09:00:00.000Z"), HOUR = 3_600_000;
const after = hours => BEGAN + hours * HOUR;
const reviewOf = (page, hours = 0) => ({ values: { rationale: `审阅 [[${page.replace(/\.md$/, "")}|title]] · @alice` }, history: [{ at: new Date(after(hours)).toISOString() }] });
const born = (path, hours, commit) => ({ event: "created", path, at: after(hours), commit });
const died = (path, hours, commit) => ({ event: "deleted", path, at: after(hours), commit });
const went = (from, to, hours, commit) => ({ event: "moved", path: from, to, at: after(hours), commit });

function vault(live, events = [], { isRead = true, reviews = {} } = {}) {
  const at = path => events.filter(event => [event.path, event.to].includes(path)), moves = events.filter(event => event.to).map(({ path, to, at: time, commit }) => ({ from: path, to, at: time, sha: commit }));
  const stepsTo = (path, until = events.length) => {
    const at = events.slice(0, until).findLastIndex(event => event.event !== "deleted" && (event.to || event.path) === path), last = events[at];
    return last?.to ? [...stepsTo(last.path, at), { from: last.path, to: last.to, at: last.at, sha: last.commit }] : [];
  };
  const follow = (path, since) => { const next = events.find(event => event.path === path && event.at >= since && (event.to || event.event === "deleted")); return next?.to ? follow(next.to, next.at + 1) : path; };
  return {
    moves: { ready: () => isRead, trail: (path, { since }) => [follow(path, since)], history: stepsTo, list: () => moves },
    lifecycle: { history: at, deletionsAt: (path, since = 0) => at(path).filter(event => event.event === "deleted" && event.at >= since) },
    locate: path => (live.includes(path) ? path : ""), reviewAt: path => reviews[path] || null,
  };
}
const placeOf = (...question) => { const { page, isSure } = pageOfReview(...question); return { page, isSure }; };
const pageOf = (review, holders, ...world) => pageOfReview(review, holders, vault(...world)).page;

describe("the page that a review belongs to", () => {
  it("is the page that had the name when the review began, whether or not a copy or the page itself carries the line", () => {
    const events = [born("a.md", -9, "c1"), born("copy.md", 2, "c2")];
    for (const holders of [["a.md"], ["a.md", "copy.md"], ["copy.md", "a.md"], ["copy.md"], []]) assert.equal(pageOf(reviewOf("a.md"), holders, ["a.md", "copy.md"], events), "a.md");
  });

  it("goes with its renames and not with a rename from before the review, whatever is at the old name now", () => {
    const events = [born("a.md", -9, "c1"), went("a.md", "older.md", -5, "c2"), born("a.md", -4, "c3"), went("a.md", "b.md", 5, "c4"), went("b.md", "c.md", 6, "c5"), born("a.md", 7, "c6")];
    assert.equal(pageOf(reviewOf("a.md"), ["c.md", "a.md"], ["older.md", "c.md", "a.md"], events), "c.md");
    assert.equal(pageOf(reviewOf("a.md"), ["a.md"], ["older.md", "a.md"], events), "", "a page that is gone leaves its review to nobody");
  });

  it("is nobody's once the page was deleted after its approval: not that of a page written or moved to its place, nor of a copy", () => {
    const deleted = [born("a.md", -9, "c1"), born("copy.md", 1, "c2"), died("a.md", 3, "c3")];
    assert.equal(pageOf(reviewOf("a.md"), ["copy.md"], ["copy.md"], deleted), "");
    assert.equal(pageOf(reviewOf("a.md"), ["a.md"], ["a.md"], [...deleted, born("a.md", 4, "c4")]), "");
    assert.equal(pageOf(reviewOf("a.md"), [], ["a.md"], [...deleted, went("other.md", "a.md", 4, "c4")]), "");
  });

  it("is still the page at its name when a merge kept it although a commit deleted it, for sure once the review went on after that", () => {
    const kept = vault(["a.md"], [born("a.md", -9, "c1"), died("a.md", 3, "c3")]);
    assert.deepEqual(placeOf(reviewOf("a.md"), ["a.md"], kept), { page: "a.md", isSure: false });
    assert.deepEqual(placeOf(reviewOf("a.md"), ["a.md"], { ...kept, lastStepAt: () => after(4) }), { page: "a.md", isSure: true });
    assert.deepEqual(placeOf(reviewOf("a.md"), ["b.md"], { ...kept, locate: path => path, lastStepAt: () => after(4) }), { page: "b.md", isSure: false }, "not a page at the name without the line");
  });

  it("goes on while it is open, or once a step was taken after the deletion, with the next page at the name and its renames, and no longer once that page is deleted after its approval", () => {
    const events = [born("a.md", -9, "c1"), born("copy.md", 1, "c2"), went("a.md", "b.md", 2, "c3"), died("b.md", 3, "c4"), born("b.md", 4, "c5"), went("b.md", "c.md", 5, "c6")], later = [...events, died("c.md", 7, "c7"), born("c.md", 8, "c8")];
    const found = (known, holders, answers, live = ["b.md", "c.md", "copy.md"]) => { const { page, isSure, began } = pageOfReview(reviewOf("a.md"), holders, { ...vault(live, known), ...answers }); return [page, isSure, began]; };
    const open = { isApproved: () => false }, approved = hours => ({ lastStepAt: () => after(hours) }), from = hours => after(hours) + 1000;
    assert.deepEqual(found(events.slice(0, 5), ["b.md"], open), ["b.md", true, from(3)]);
    assert.deepEqual(found(events.slice(0, 5), [], open), ["b.md", true, from(3)], "the next page has a line of its own");
    assert.deepEqual(found(events, ["c.md"], open), ["c.md", true, from(3)]);
    assert.deepEqual(found(later, ["c.md"], open), ["c.md", true, from(7)]);
    assert.deepEqual(found(events, ["c.md"], approved(6)), ["c.md", true, from(3)], "approved after it went on");
    assert.deepEqual(found(events, ["c.md"], approved(2.5)), ["", true, BEGAN], "approved before the page was deleted");
    assert.deepEqual(found(later, ["c.md", "copy.md"], approved(6)), ["", true, BEGAN], "approved, and then this page was deleted as well");
  });

  it("goes on while it is open with the only page that got its line after the deletion, else with the next page at the name, whatever older copy has the line", () => {
    const events = [born("a.md", -9, "c1"), born("copy.md", 1, "c2"), died("a.md", 3, "c3"), born("a.md", 4, "c4")], open = { isApproved: () => false };
    const found = (live, holders, known, answers = open) => placeOf(reviewOf("a.md"), holders, { ...vault(live, known), ...answers });
    assert.deepEqual(found(["a.md", "copy.md"], ["copy.md"], events), { page: "a.md", isSure: true });
    assert.deepEqual(found(["a.md", "copy.md"], ["copy.md", "a.md"], events), { page: "a.md", isSure: true });
    assert.deepEqual(found(["a.md", "b.md"], ["a.md", "b.md"], [...events, born("b.md", 3, "c3")]), { page: "b.md", isSure: true }, "Git missed the rename to b.md");
    const moved = [...events.slice(0, 3), born("new.md", 4, "c4")];
    assert.deepEqual([found(["new.md"], ["new.md"], events.slice(0, 3)), found(["new.md"], ["new.md"], moved)], [{ page: "new.md", isSure: false }, { page: "new.md", isSure: true }]);
    assert.deepEqual(found(["new.md", "a.md"], ["new.md"], [...moved, born("a.md", 5, "c5")]), { page: "new.md", isSure: true }, "the line decides before the name");
    assert.deepEqual(found(["new.md", "b.md"], ["new.md", "b.md"], [...moved, born("b.md", 5, "c5")]), { page: "", isSure: true }, "two such pages leave it open which one is meant");
    assert.deepEqual(found(["new.md"], ["new.md"], moved, {}), { page: "", isSure: true }, "an approval ended with its page");
  });

  it("goes on in the page that began in the very commit that removed the named one, since Git misses a rename with many edits", () => {
    const events = [born("a.md", -9, "c1"), born("copy.md", 1, "c2"), died("a.md", 3, "c3"), born("b.md", 3, "c3")];
    assert.equal(pageOf(reviewOf("a.md"), ["b.md"], ["b.md"], events), "b.md");
    assert.equal(pageOf(reviewOf("a.md"), ["copy.md", "b.md"], ["copy.md", "b.md"], events), "b.md");
    assert.equal(pageOf(reviewOf("a.md"), ["b.md", "c.md"], ["b.md", "c.md"], [...events, born("c.md", 3, "c3")]), "", "two such pages leave it open which one is meant");
  });

  it("goes with the text that was read when one commit made another page with its line and changed the named page, for sure once that commit was read", () => {
    const events = [born("a.md", -9, "c1"), born("b.md", 3, "c3"), born("c.md", 3, "c3")], asked = [];
    const found = (answer, holders = ["b.md"]) => { const { page, isSure } = pageOfReview(reviewOf("a.md"), holders, { ...vault(["a.md", "b.md", "c.md"], events), wentOn: (...question) => { asked.push(question.join()); return answer; } }); return [page, isSure]; };
    for (const holders of [["b.md"], ["a.md", "b.md"]]) assert.deepEqual([found("new", holders), found("old", holders), found("neither", holders), found(null, holders)], [["b.md", true], ["a.md", true], ["", true], ["a.md", false]]);
    assert.deepEqual(new Set(asked), new Set(["a.md,c3,b.md"]));
    assert.deepEqual(found("new", ["b.md", "c.md"]), ["a.md", true], "two such pages leave it open which one is meant");
    asked.length = 0;
    assert.deepEqual([found("new", ["a.md"]), found("new", []), asked], [["a.md", true], ["a.md", true], []], "nothing is read without another page that has the line");
  });

  it("tells the text that was read from its copy by the lines that they kept, and says so when both kept as many", () => {
    const lines = (...numbers) => numbers.map(number => "line " + number).join("\n"), was = { hasLine: true, words: lines(1, 2, 3, 4, 5) }, page = (words, hasLine = true) => ({ hasLine, words });
    const ask = (is, there) => heirOf({ was, is, there });
    assert.deepEqual([ask(page(lines(9)), page(was.words)), ask(page(lines(1, 2, 3, 4, 6)), page(lines(8))), ask(page(was.words), page(was.words))], ["new", "old", "old"]);
    assert.deepEqual([ask(page(lines(9), false), page(lines(8))), ask(page(lines(1, 2, 3, 4)), page(lines(2, 3, 4, 5)))], ["new", "neither"]);
    assert.equal(heirOf({ was: page(was.words, false), is: page(lines(9)), there: page(was.words) }), "old", "the review was not on this page before");
  });

  it("is the next page at the name when one commit holds both the rename of the earlier page and the request for the next one", () => {
    for (const events of [[born("a.md", -9, "c1"), went("a.md", "old.md", 0.01, "c2"), born("a.md", 0.01, "c2")], [born("a.md", -9, "c1"), born("a.md", 0.01, "c2"), went("a.md", "old.md", 0.01, "c2")]]) {
      assert.equal(pageOf(reviewOf("a.md"), ["a.md"], ["old.md", "a.md"], events), "a.md");
      assert.equal(pageOf(reviewOf("a.md"), ["a.md", "old.md"], ["old.md", "a.md"], events), "old.md", "the earlier page carries the line itself");
    }
    const late = [born("a.md", -9, "c1"), went("a.md", "old.md", 5, "c2"), born("a.md", 5, "c2")];
    assert.equal(pageOf(reviewOf("a.md"), ["a.md"], ["old.md", "a.md"], late), "old.md", "the review is older than the last commit before the rename");
    assert.equal(pageOf(reviewOf("a.md"), ["a.md"], ["old.md", "a.md"], late, { reviews: { "old.md": reviewOf("a.md", -3) } }), "a.md", "the earlier page has an older review of its own");
  });

  it("is found through its rename when the clock of whoever asked was ahead of the commit", () => {
    const events = [born("a.md", -9, "c1"), born("copy.md", -2, "c2"), went("a.md", "b.md", -1, "c3")];
    assert.deepEqual(placeOf(reviewOf("a.md"), ["copy.md", "b.md"], vault(["copy.md", "b.md"], events)), { page: "b.md", isSure: true });
    assert.equal(pageOf(reviewOf("a.md"), ["copy.md"], ["copy.md", "b.md"], events), "");
  });

  it("is only a guess while the history is unread or a change is not committed, and then never one between two pages", () => {
    assert.deepEqual(placeOf(reviewOf("a.md"), ["b.md"], vault(["b.md"], [], { isRead: false })), { page: "b.md", isSure: false });
    assert.deepEqual(placeOf(reviewOf("a.md"), ["b.md"], vault(["b.md"], [born("a.md", -9, "c1")])), { page: "b.md", isSure: false });
    assert.equal(pageOf(reviewOf("a.md"), ["b.md", "c.md"], ["b.md", "c.md"], [born("a.md", -9, "c1")]), "");
    assert.deepEqual(placeOf(reviewOf("a.md"), ["a.md"], vault(["a.md"], [], { isRead: false })), { page: "a.md", isSure: false });
  });

  it("a review of a page can begin only after the pages that had its name before", () => {
    const events = [born("a.md", -9, "c1"), went("a.md", "b.md", -5, "c2"), born("a.md", -4, "c3"), died("a.md", -2, "c4"), born("a.md", -1, "c5")];
    assert.equal(vacatedAt("a.md", vault(["a.md", "b.md"], events)), after(-2) + 1000);
    assert.equal(vacatedAt("b.md", vault(["a.md", "b.md"], events)), 0);
  });
});
