import assert from "node:assert/strict";
import test from "node:test";
import loader from "../../orbit-testkit/loader.cjs";

const sandbox = loader.createSandbox(), { MAX_STEPS, moveSteps } = sandbox.source("orbit-sync/src/move-steps.js"), { nameKey } = sandbox.source("orbit-sync/src/new-records.js"), { Renames } = sandbox.source("orbit-sync/src/renames.js");
const EMPTY = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", file = (sha, mode = "100644") => (sha ? { mode, sha: sha.repeat(40).slice(0, 40) } : null);
const change = (path, was, now) => ({ path, was: file(was), now: file(now) }), everyName = name => name.length > 0;

function waysOf(reports) {
  const renames = new Renames();
  reports.forEach(([from, to, at], i) => (to ? renames.note([[from, to]], at ?? i) : renames.noteDeletion(from, at ?? i)));
  return renames.waysSince(renames.turn);
}
const recordsOf = records => records.map(([name, at, ...names]) => ({ at, names: new Set(names.map(nameKey)), files: [[name, file("r")]] }));
const plan = (entries, reports, { records = [], mayShow = everyName } = {}) => moveSteps(entries, waysOf(reports), { records: recordsOf(records), mayShow })
  .map(({ pairs }) => pairs.map(([path, entry]) => (!entry ? `-${path}` : entry.sha[0] === "r" ? `+${path}` : `${path}=${entry.sha[0]}`)).sort());

for (const [what, entries, reports, steps] of [
  ["a page that was renamed and changed moves first", [change("a.md", "a", ""), change("b.md", "", "x")], [["a.md", "b.md"]], [["-a.md", "b.md=a"]]],
  ["a page that was only renamed needs no commit of its own", [change("a.md", "a", ""), change("b.md", "", "a"), change("c.md", "c", "x")], [["a.md", "b.md"]], []],
  ["all renamed pages of a step move together, also those that did not change", [change("a.md", "a", ""), change("A/a.md", "", "x"), change("b.md", "b", ""), change("A/b.md", "", "b")], [["a.md", "A/a.md"], ["b.md", "A/b.md"]], [["-a.md", "-b.md", "A/a.md=a", "A/b.md=b"]]],
  ["a page whose old name the next page took moves first, also unchanged", [change("a.md", "a", "x"), change("b.md", "", "a")], [["a.md", "b.md"]], [["-a.md", "b.md=a"]]],
  ["a page that takes a name moves after the page that had it", [change("a.md", "a", "x"), change("old.md", "", "a"), change("draft.md", "d", "")], [["a.md", "old.md"], ["draft.md", "a.md"]], [["-a.md", "old.md=a"], ["-draft.md", "a.md=d"]]],
  ["a page that takes the name of a deleted one moves after its deletion", [change("a.md", "a", "x"), change("draft.md", "d", "")], [["a.md", ""], ["draft.md", "a.md"]], [["-a.md"], ["-draft.md", "a.md=d"]]],
  ["two pages that swap their names stay in the ordinary commit, the others still move", [change("a.md", "a", "b"), change("b.md", "b", "a"), change("c.md", "c", ""), change("d.md", "", "x")], [["a.md", "t.md"], ["b.md", "a.md"], ["t.md", "b.md"], ["c.md", "d.md"]], [["-c.md", "d.md=c"]]],
  ["a page that stays in the team under its old name has not moved", [change("b.md", "", "x")], [["a.md", "b.md"]], []],
  ["a page whose new place does not go out has not moved", [change("a.md", "a", "")], [["a.md", "b.md"]], []],
  ["a page that was renamed back and changed is an ordinary edit", [change("a.md", "a", "x")], [["a.md", "b.md"], ["b.md", "a.md"]], []],
  ["a new page has no old place", [change("b.md", "", "x"), change("a.md", "a", "")], [["Untitled.md", "b.md"], ["a.md", "c.md"]], []],
  ["records of the store and hidden files are no pages", [change("Collaboration/state/flags/a.json", "a", ""), change("Collaboration/state/flags/b.json", "", "x"), change(".obsidian/a.json", "c", ""), change("c.json", "", "x")], [["Collaboration/state/flags/a.json", "Collaboration/state/flags/b.json"], [".obsidian/a.json", "c.json"]], []],
]) test(what, () => assert.deepEqual(plan(entries, reports, { mayShow: () => false }), steps));

const RENAMED = [change("a.md", "a", ""), change("b.md", "", "x")], REUSED = [change("a.md", "a", "x"), change("b.md", "", "a"), change("d.md", "d", "")], TWICE = [change("a.md", "a", ""), change("b.md", "", "a")];
for (const [what, entries, reports, records, steps] of [
  ["written before the rename goes out with it, one written afterwards follows", RENAMED, [["a.md", "b.md", 10]], [["before", 9, "a.md"], ["after", 11, "b.md"]], [["+before", "-a.md", "b.md=a"]]],
  ["about a page whose name a new page gets at once goes out with the rename, one about the new page follows it", [change("a.md", "a", "n"), change("b.md", "", "a")], [["a.md", "b.md", 10]], [["before", 9, "a.md"], ["after", 11, "a.md"]], [["+before", "-a.md", "b.md=a"]]],
  ["written in the same moment as the rename is taken for the later one, because Obsidian reports a rename that is done", REUSED, [["a.md", "b.md", 10], ["d.md", "a.md", 10]], [["same", 10, "a.md"]], [["-a.md", "b.md=a"], ["-d.md", "a.md=d"]]],
  ["about another page, or about a page that stays, waits for the ordinary commit", RENAMED, [["a.md", "b.md", 10]], [["other", 9, "c.md"]], [["-a.md", "b.md=a"]]],
  ["about a page that was only renamed needs no commit of its own", TWICE, [["a.md", "b.md", 10]], [["before", 9, "a.md"], ["after", 11, "b.md"]], []],
  ["between two renames goes out between them, with the name the page had meanwhile", TWICE, [["a.md", "m.md", 10], ["m.md", "b.md", 20]], [["between", 15, "m.md"]], [["-a.md", "m.md=a"], ["+between", "-m.md", "b.md=a"]]],
  ["about each of two pages that had one name goes out while its page has it", [change("a.md", "a", ""), change("b.md", "", "a"), change("d.md", "d", ""), change("e.md", "", "d")], [["a.md", "b.md", 10], ["d.md", "a.md", 20], ["a.md", "e.md", 30]], [["first", 5, "a.md"], ["second", 25, "a.md"]], [["+first", "-a.md", "b.md=a"], ["-d.md", "a.md=d"], ["+second", "-a.md", "e.md=d"]]],
  ["about a page that was deleted goes out with the deletion, before the next page takes the name", [change("a.md", "a", "x"), change("d.md", "d", "")], [["a.md", "", 10], ["d.md", "a.md", 20]], [["before", 5, "a.md"], ["after", 25, "a.md"]], [["+before", "-a.md"], ["-d.md", "a.md=d"]]],
  ["about several pages goes out before the first of them moves on", [change("a.md", "a", ""), change("A/a.md", "", "x"), change("b.md", "b", ""), change("A/b.md", "", "b")], [["a.md", "A/a.md", 10], ["b.md", "A/b.md", 20]], [["both", 5, "a.md", "b.md"]], [["+both", "-a.md", "-b.md", "A/a.md=a", "A/b.md=b"]]],
  ["about two pages, one of them renamed before and one afterwards, goes out with both", [change("a.md", "a", ""), change("A/a.md", "", "x"), change("b.md", "b", ""), change("A/b.md", "", "b")], [["a.md", "A/a.md", 10], ["b.md", "A/b.md", 20]], [["both", 15, "A/a.md", "b.md"]], [["+both", "-a.md", "-b.md", "A/a.md=a", "A/b.md=b"]]],
  ["about the page that has a name now and about one that is renamed afterwards goes out after the page that had the name before, and with the other one", [change("a.md", "a", "d"), change("old.md", "", "a"), change("d.md", "d", ""), change("b.md", "b", ""), change("A/b.md", "", "b")], [["a.md", "old.md", 10], ["d.md", "a.md", 20], ["b.md", "A/b.md", 30]], [["both", 25, "a.md", "b.md"]], [["-a.md", "old.md=a"], ["+both", "-b.md", "-d.md", "A/b.md=b", "a.md=d"]]],
  ["about a new page shows the page under its first name before it is renamed", [change("b.md", "", "n")], [["Untitled.md", "b.md", 10]], [["before", 9, "Untitled.md"]], [["Untitled.md=n"], ["+before", "-Untitled.md", "b.md=n"]]],
  ["about a new page that nobody wrote about before the rename shows its last name only", [change("b.md", "", "n")], [["Untitled.md", "b.md", 10]], [["after", 11, "b.md"]], []],
  ["about a page that was named back for a while goes out when the page leaves its name for good", RENAMED, [["a.md", "m.md", 10], ["m.md", "a.md", 20], ["a.md", "b.md", 30]], [["back", 25, "a.md"]], [["+back", "-a.md", "b.md=a"]]],
  ["about a page that has its last name already, but not for good, waits for nothing", RENAMED, [["a.md", "b.md", 10], ["b.md", "m.md", 20], ["m.md", "b.md", 30]], [["early", 15, "b.md"]], [["-a.md", "b.md=a"]]],
  ["about a page before it swaps its name with another one stays in the ordinary commit, as the two pages do", [change("a.md", "a", "b"), change("b.md", "b", "a")], [["a.md", "t.md", 10], ["b.md", "a.md", 20], ["t.md", "b.md", 30]], [["before", 5, "a.md"]], []],
  ["about a page under a name that another page gets later does not show that name, because the settings of the other page would not know of it", [change("a.md", "a", ""), change("b.md", "", "a"), change("d.md", "d", ""), change("m.md", "", "d")], [["a.md", "m.md", 10], ["m.md", "b.md", 20], ["d.md", "m.md", 30]], [["between", 15, "m.md"]], []],
]) test(`a record ${what}`, () => assert.deepEqual(plan(entries, reports, { records }), steps));

test("a hundred pages of which each gets a comment and then its new name still go out in one step", () => {
  const pages = Array.from({ length: 100 }, (_, n) => `page ${n}.md`), entries = pages.flatMap((name, n) => [change(name, n % 2 ? "a" : "b", ""), change(`A/${name}`, "", "x")]);
  const steps = plan(entries, pages.map((name, n) => [name, `A/${name}`, 10 * n + 5]), { records: pages.map((name, n) => [`about ${name}`, 10 * n, name]) });
  assert.deepEqual([steps.length, steps[0].filter(line => line.startsWith("+")).length], [1, 100]);
});

test("a name that may not be shown to the team stays out of every step, and the record about it follows in the ordinary commit", () => {
  const reports = [["a.md", "Private/m.md", 10], ["Private/m.md", "b.md", 20]], records = [["between", 15, "Private/m.md"]], mayShow = name => !name.startsWith("Private/");
  assert.deepEqual([plan(TWICE, reports, { records, mayShow }), plan(RENAMED, reports, { records, mayShow })], [[], [["-a.md", "b.md=a"]]]);
});

test("a page of which nobody reported that it ever left a name in between is not taken out of the team for a moment", () => {
  const entries = [change("a.md", "a", ""), change("b.md", "", "a"), change("m.md", "m", "y")], reports = [["a.md", "m.md", 10], ["m.md", "b.md", 20]];
  assert.deepEqual(plan(entries, reports, { records: [["between", 15, "m.md"]] }), []);
});

test("a record never keeps a page from the place that it would have reached without it", () => {
  const swap = [change("a.md", "a", "b"), change("b.md", "b", "a")], others = [change("c.md", "c", ""), change("e.md", "", "x")], reports = [["a.md", "t.md", 10], ["b.md", "a.md", 20], ["t.md", "b.md", 30], ["c.md", "m.md", 40], ["m.md", "e.md", 50]];
  for (const records of [[], [["before", 5, "a.md"]], [["before", 5, "c.md"]], [["between", 25, "t.md"], ["after", 45, "m.md"]]]) {
    const steps = plan([...swap, ...others], reports, { records }), left = steps.flat().filter(line => line.startsWith("e.md="));
    assert.equal(left.length, 1, JSON.stringify(steps));
  }
});

test("the plan can be made again from the same reports, as after a signature that failed", () => {
  const ways = waysOf([["a.md", "m.md", 10], ["m.md", "b.md", 20]]), records = recordsOf([["between", 15, "m.md"]]), made = () => moveSteps(TWICE, ways, { records, mayShow: everyName }).map(({ pairs, reports }) => [pairs, reports.map(({ from, to }) => [from, to])]);
  const [first, second] = [made(), made()];
  assert.deepEqual(first, second);
  assert.deepEqual(first.map(([, reports]) => reports), [[["a.md", "m.md"]], [["m.md", "b.md"]]]);
});

test("an empty page, a link and a submodule are no moves that others could know", () => {
  const ways = waysOf([["a.md", "b.md"]]), to = change("b.md", "", "x");
  for (const was of [{ mode: "100644", sha: EMPTY }, file("a", "120000"), file("a", "160000")]) assert.deepEqual(moveSteps([{ path: "a.md", was, now: null }, to], ways), []);
  assert.deepEqual(moveSteps([change("a.md", "a", ""), { path: "b.md", was: null, now: file("x", "120000") }], ways), []);
});

test("a long row of pages that each take the next one's name needs no more than a few commits", () => {
  const count = 3 * MAX_STEPS, name = n => `chapter ${n}.md`, sha = n => String.fromCharCode(65 + n);
  const entries = Array.from({ length: count + 1 }, (_, n) => change(name(n), n < count ? sha(n) : "", n ? sha(n - 1) : "")), reports = Array.from({ length: count }, (_, n) => [name(count - 1 - n), name(count - n)]);
  const steps = plan(entries, reports);
  assert.deepEqual([steps.length, steps[0], steps[1]], [MAX_STEPS, [`-${name(count - 1)}`, `${name(count)}=${sha(count - 1)}`], [`-${name(count - 2)}`, `${name(count - 1)}=${sha(count - 2)}`]]);
});
