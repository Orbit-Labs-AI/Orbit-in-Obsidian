import assert from "node:assert/strict";
import test from "node:test";
import loader from "../../orbit-testkit/loader.cjs";

const { MAX_STEPS, moveSteps } = loader.createSandbox().source("orbit-sync/src/move-steps.js");
const EMPTY = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", file = (sha, mode = "100644") => (sha ? { mode, sha: sha.repeat(40).slice(0, 40) } : null);
const change = (path, was, now) => ({ path, was: file(was), now: file(now) });
const plan = (entries, pages) => moveSteps(entries, new Map(Object.entries(pages))).map(step => step.map(([path, entry]) => (entry ? `${path}=${entry.sha[0]}` : `-${path}`)).sort());

for (const [what, entries, pages, steps] of [
  ["a page that was renamed and changed moves first", [change("a.md", "a", ""), change("b.md", "", "x")], { "b.md": "a.md" }, [["-a.md", "b.md=a"]]],
  ["a page that was only renamed needs no commit of its own", [change("a.md", "a", ""), change("b.md", "", "a"), change("c.md", "c", "x")], { "b.md": "a.md" }, []],
  ["all renamed pages of a step move together, also those that did not change", [change("a.md", "a", ""), change("A/a.md", "", "x"), change("b.md", "b", ""), change("A/b.md", "", "b")], { "A/a.md": "a.md", "A/b.md": "b.md" }, [["-a.md", "-b.md", "A/a.md=a", "A/b.md=b"]]],
  ["a page whose old name the next page took moves first, also unchanged", [change("a.md", "a", "x"), change("b.md", "", "a")], { "b.md": "a.md", "a.md": "" }, [["-a.md", "b.md=a"]]],
  ["a page that takes a name moves after the page that had it", [change("a.md", "a", "x"), change("old.md", "", "a"), change("draft.md", "d", "")], { "old.md": "a.md", "a.md": "draft.md" }, [["-a.md", "old.md=a"], ["-draft.md", "a.md=d"]]],
  ["a page that takes the name of a deleted one moves after its deletion", [change("a.md", "a", "x"), change("draft.md", "d", "")], { "a.md": "draft.md" }, [["-a.md"], ["-draft.md", "a.md=d"]]],
  ["two pages that swap their names stay in the ordinary commit, the others still move", [change("a.md", "a", "b"), change("b.md", "b", "a"), change("c.md", "c", ""), change("d.md", "", "x")], { "a.md": "b.md", "b.md": "a.md", "d.md": "c.md" }, [["-c.md", "d.md=c"]]],
  ["a page that stays in the team under its old name has not moved", [change("b.md", "", "x")], { "b.md": "a.md" }, []],
  ["a page whose new place does not go out has not moved", [change("a.md", "a", "")], { "b.md": "a.md" }, []],
  ["a page that was renamed back and changed is an ordinary edit", [change("a.md", "a", "x")], { "a.md": "a.md" }, []],
  ["a new page has no old place", [change("b.md", "", "x"), change("a.md", "a", "")], { "b.md": "", "c.md": "a.md" }, []],
  ["records of the store and hidden files are no pages", [change("Collaboration/state/flags/a.json", "a", ""), change("Collaboration/state/flags/b.json", "", "x"), change(".obsidian/a.json", "c", ""), change("c.json", "", "x")], { "Collaboration/state/flags/b.json": "Collaboration/state/flags/a.json", "c.json": ".obsidian/a.json" }, []],
]) test(what, () => assert.deepEqual(plan(entries, pages), steps));

test("an empty page, a link and a submodule are no moves that others could know", () => {
  const pages = new Map([["b.md", "a.md"]]), to = change("b.md", "", "x");
  for (const was of [{ mode: "100644", sha: EMPTY }, file("a", "120000"), file("a", "160000")]) assert.deepEqual(moveSteps([{ path: "a.md", was, now: null }, to], pages), []);
  assert.deepEqual(moveSteps([change("a.md", "a", ""), { path: "b.md", was: null, now: file("x", "120000") }], pages), []);
});

test("a long row of pages that each take the next one's name needs no more than a few commits", () => {
  const count = 3 * MAX_STEPS, name = n => `chapter ${n}.md`, sha = n => String.fromCharCode(97 + n);
  const entries = Array.from({ length: count + 1 }, (_, n) => change(name(n), n < count ? sha(n) : "", n ? sha(n - 1) : "")), pages = Object.fromEntries(Array.from({ length: count }, (_, n) => [name(n + 1), name(n)]));
  const steps = plan(entries, pages);
  assert.deepEqual([steps.length, steps[0], steps[1]], [MAX_STEPS, [`-${name(count - 1)}`, `${name(count)}=${sha(count - 1)}`], [`-${name(count - 2)}`, `${name(count - 1)}=${sha(count - 2)}`]]);
});
