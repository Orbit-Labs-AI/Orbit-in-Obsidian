import assert from "node:assert/strict";
import test from "node:test";
import loader from "../../orbit-testkit/loader.cjs";

const { Renames } = loader.createSandbox().source("orbit-sync/src/renames.js");
const [PLAN, DRAFT, OLD, FINAL, NEW] = ["plan.md", "draft.md", "plan old.md", "final.md", "Untitled.md"];

function reports(...pairs) {
  const renames = new Renames(), tracked = new Set([PLAN, DRAFT]);
  let parent = "0", at = 0;
  const pages = commit => Object.fromEntries([...renames.pages(commit)].filter(([, page]) => page));
  const note = (...list) => { for (const pair of list) renames.note([pair], ++at); };
  note(...pairs);
  return {
    renames, pages, note, tracked,
    commit(sha, { added = [], modified = [], deleted = [], waiting = [], during = [] } = {}) {
      const { turn } = renames;
      note(...during);
      renames.carriedOut({ commit: sha, added, modified, deleted }, { parent, turn, tracked, waits: name => waiting.includes(name) });
      for (const name of added) tracked.add(name);
      for (const name of deleted) tracked.delete(name);
      parent = sha || parent;
    },
  };
}

for (const [what, pairs, expected] of [
  ["a page renamed three times", [[PLAN, "a.md"], ["a.md", "b.md"], ["b.md", FINAL]], { [FINAL]: PLAN }],
  ["a name that two pages had one after the other", [[PLAN, OLD], [DRAFT, PLAN], [PLAN, FINAL]], { [OLD]: PLAN, [FINAL]: DRAFT }],
  ["two pages that had one new name one after the other", [[PLAN, "a.md"], ["a.md", OLD], [DRAFT, "a.md"]], { [OLD]: PLAN, "a.md": DRAFT }],
  ["two pages that swap their names", [[PLAN, "a.md"], [DRAFT, PLAN], ["a.md", DRAFT]], { [PLAN]: DRAFT, [DRAFT]: PLAN }],
  ["a page renamed and renamed back", [[PLAN, OLD], [OLD, PLAN]], { [PLAN]: PLAN }],
  ["a new page at a name that was left, renamed as well", [[PLAN, OLD], [PLAN, FINAL]], { [OLD]: PLAN }],
]) {
  test(`the reported renames, taken in their order, tell which page each name has now: ${what}`, () => assert.deepEqual(reports(...pairs).pages(), expected));
}

test("a report counts for the commit that carried it out and for no other, with every name in between", () => {
  const { commit, note, pages } = reports([PLAN, OLD], [DRAFT, "a.md"], ["a.md", PLAN]);
  commit("1", { added: [OLD], modified: [PLAN], deleted: [DRAFT] });
  assert.deepEqual([pages("1"), pages("2"), pages()], [{ [OLD]: PLAN, [PLAN]: DRAFT }, {}, {}]);
  note([PLAN, FINAL]);
  commit("2", { added: [FINAL, "a.md"], deleted: [PLAN] });
  assert.deepEqual([pages("1"), pages("2")], [{ [OLD]: PLAN, [PLAN]: DRAFT }, { [FINAL]: PLAN }]);
});

test("a rename that is held back stays news until its commit, also when the page is renamed again meanwhile", () => {
  const { commit, note, pages } = reports([PLAN, "what?.md"], [DRAFT, OLD]);
  commit("1", { added: [OLD], deleted: [DRAFT], waiting: ["what?.md"] });
  assert.deepEqual([pages("1"), pages()], [{ [OLD]: DRAFT }, { "what?.md": PLAN }]);
  note(["what?.md", FINAL]);
  commit("2", { added: [FINAL], deleted: [PLAN] });
  assert.deepEqual([pages("2"), pages()], [{ [FINAL]: PLAN }, {}]);
});

test("a rename reported while the commit is made belongs to it when the commit has the page, and to the next one when it has not", () => {
  const { commit, pages } = reports([PLAN, "a.md"]);
  commit("1", { added: ["a.md", FINAL], deleted: [PLAN, DRAFT], during: [["a.md", OLD], [DRAFT, FINAL]] });
  assert.deepEqual([pages("1"), pages("2")], [{ "a.md": PLAN, [FINAL]: DRAFT }, { [OLD]: "a.md" }]);
});

test("a rename is no news about a commit that was made before it, only about one that somebody makes by hand after it", () => {
  const { commit, note, pages } = reports();
  commit("1", { modified: [PLAN, DRAFT], during: [[DRAFT, PLAN]] });
  assert.deepEqual([pages("1"), pages("by hand")], [{}, { [PLAN]: DRAFT }]);
  commit("2", { modified: [PLAN], deleted: [DRAFT] });
  note([PLAN, OLD]);
  assert.deepEqual([pages("1"), pages("2"), pages("by hand")], [{}, { [PLAN]: DRAFT }, { [OLD]: PLAN }]);
});

test("a page that is back at its place, or gone, when a commit step ends without it leaves no news behind", () => {
  const { commit, note, pages } = reports([PLAN, "Guides/plan.md"], [NEW, "a.md"]);
  commit(undefined);
  note([PLAN, OLD]);
  commit("1", { added: [OLD], deleted: [PLAN] });
  assert.deepEqual([pages("0"), pages("1"), pages()], [{}, { [OLD]: PLAN }, {}]);
});

test("a waiting page whose old name was given to a new page in the meantime has no page left with the team", () => {
  const { commit, pages } = reports([PLAN, "what?.md"]);
  commit("1", { modified: [PLAN], waiting: ["what?.md"] });
  assert.deepEqual([pages("1"), pages()], [{ "what?.md": PLAN }, {}]);
});

test("a page that was deleted before any commit had it leaves its first name free for the next page", () => {
  const { commit, note, pages } = reports([NEW, "a.md"]);
  commit("1", { added: [NEW] });
  note([NEW, FINAL]);
  commit("2", { added: [FINAL], deleted: [NEW] });
  assert.deepEqual(pages("2"), { [FINAL]: NEW });
});

test("a rename that somebody committed by hand belongs to that commit, not to the next one of Orbit Sync", () => {
  const { commit, pages, tracked } = reports([PLAN, OLD]);
  tracked.add(OLD);
  tracked.delete(PLAN);
  commit("2", { modified: [OLD] });
  assert.deepEqual([pages("0"), pages("2")], [{ [OLD]: PLAN }, {}]);
});

test("the last report of each name is at hand for the rules on links, for as long as asked, and nothing that is no rename is kept", () => {
  const renames = new Renames();
  renames.note([[PLAN, OLD], { from: DRAFT, to: FINAL }, [PLAN, PLAN], ["", OLD], [PLAN], null], 10);
  renames.note([[NEW, OLD]], 20);
  assert.deepEqual([...renames.last()].map(([to, { from }]) => [to, from]), [[FINAL, DRAFT], [OLD, NEW]]);
  assert.deepEqual([...renames.last(15).keys()], [OLD]);
  renames.note(Array.from({ length: 6000 }, (_, i) => [`${i}.md`, `${i} moved.md`]), 30);
  assert.deepEqual([renames.list.length, renames.last().has(OLD), renames.turn], [5000, false, 6003]);
});
