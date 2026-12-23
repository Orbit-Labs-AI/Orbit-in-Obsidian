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

test("the place that a page of the team has now is told whatever the letter case of its name, also when it is back at its own, and never after its deletion", () => {
  const { renames, note } = reports([PLAN, OLD], [DRAFT, PLAN], [OLD, FINAL]);
  assert.deepEqual([PLAN, PLAN.toUpperCase(), DRAFT, FINAL, OLD].map(page => renames.placeOf(page)), [FINAL, FINAL, PLAN, "", ""]);
  note([FINAL, OLD]);
  note([PLAN, DRAFT]);
  note([OLD, PLAN]);
  assert.deepEqual([PLAN, DRAFT].map(page => renames.placeOf(page)), [PLAN, DRAFT]);
  renames.noteDeletion(PLAN, 9);
  assert.equal(renames.placeOf(PLAN), "");
});

for (const [what, pairs, expected] of [
  ["the page left under a spelling that Git does not have", [["Plan.md", "Archive/plan.md"], ["Archive/plan.md", "Archive/final.md"]], { "archive/final.md": PLAN }],
  ["the letter case changed in the same step", [[PLAN, "Plan.md"], ["Plan.md", FINAL]], { [FINAL]: PLAN }],
  ["only the letter case changed", [[PLAN, "Plan.md"]], { "Plan.md": PLAN }],
  ["a new page took the old name in the same step", [[PLAN, OLD], ["Untitled.md", "Plan.md"], ["Plan.md", "b.md"]], { [OLD]: PLAN, "b.md": NEW }],
  ["Git has no such page", [["Other.md", "b.md"]], { "b.md": "Other.md" }],
]) {
  test(`the reported names are taken as Git spells them, however often that is asked: ${what}`, () => {
    const { renames, pages, tracked } = reports(...pairs), lower = new Map([...tracked].map(name => [name.toLowerCase(), name]));
    for (let time = 0; time < 2; time++) renames.spell({ tracked, lower, spellFolders: name => name.replace("Archive/", "archive/") });
    assert.deepEqual(pages(), expected);
  });
}

test("a pull that changes only the letter case of a name is no deletion of the page, although Obsidian reports the old name as deleted: its next rename is still known", () => {
  const { renames, note, pages, tracked } = reports(), lower = new Map([...tracked].map(name => [name.toLowerCase(), name]));
  renames.noteDeletion("Plan.md", 1);
  note([PLAN, FINAL]);
  renames.spell({ tracked, lower, spellFolders: name => name });
  assert.deepEqual(pages(), { [FINAL]: PLAN });
});

for (const [what, pairs, expected] of [
  ["a page", [[PLAN, "Plan.md"]], ["plan.md > Plan.md"]],
  ["a page, by way of another name", [[PLAN, "tmp.md"], ["tmp.md", "Plan.md"]], ["plan.md > Plan.md"]],
  ["a folder whose page got another name afterwards", [["notes/a.md", "Notes/a.md"], ["Notes/a.md", "Notes/b.md"]], ["notes/a.md > Notes/a.md"]],
  ["a page that is back", [[PLAN, "Plan.md"], ["Plan.md", PLAN]], ["plan.md > Plan.md", "Plan.md > plan.md"]],
  ["nothing", [[PLAN, FINAL], [DRAFT, "Archive/draft.md"]], []],
]) {
  test(`every reported change of only the letter case is found, whatever happened to the page since: of ${what}`, () => {
    assert.deepEqual(reports(...pairs).renames.respellings().map(({ from, to }) => `${from} > ${to}`), expected);
  });
}

test("a change of only the letter case waits for the commit that gives Git the new name; another commit of the page does not count", () => {
  const { renames, commit, pages, tracked } = reports([PLAN, "Plan.md"], [DRAFT, OLD]);
  commit("1", { modified: [PLAN], added: [OLD], deleted: [DRAFT] });
  assert.deepEqual([pages("1"), pages()], [{ [OLD]: DRAFT }, { "Plan.md": PLAN }]);
  renames.tookSpelling({ commit: "2", moves: new Map([[PLAN, "Plan.md"]]), isWaiting: () => false }, renames.turn);
  assert.deepEqual([pages("2"), renames.isOpen, tracked.has(PLAN)], [{ "Plan.md": PLAN }, false, true]);
});

test("a change of only the letter case that no longer holds is forgotten, and one that may not go out yet is asked again", () => {
  const { renames } = reports([PLAN, "Plan.md"], [DRAFT, "Draft.md"]);
  renames.tookSpelling({ moves: new Map(), isWaiting: name => name === "Draft.md" }, renames.turn);
  assert.deepEqual(renames.respellings().map(({ to }) => to), ["Draft.md"]);
});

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
  commit("1", { added: [OLD], deleted: [DRAFT], waiting: ["what?.md", PLAN] });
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

test("a deletion counts in its turn: whatever gets the name afterwards is another page", () => {
  const { renames, note, pages } = reports([PLAN, OLD]);
  renames.noteDeletion(OLD, 5);
  assert.deepEqual(pages(), {});
  note([DRAFT, OLD]);
  assert.deepEqual(pages(), { [OLD]: DRAFT });
  renames.noteDeletion(PLAN, 6);
  renames.noteDeletion("Collaboration/state/flags/a.json", 7);
  note([PLAN, FINAL]);
  assert.deepEqual([pages(), renames.last().has("")], [{ [OLD]: DRAFT }, false]);
});

test("a page that moved in a commit of its own counts for that commit, and the edit that followed says nothing about it", () => {
  const { renames, pages, tracked } = reports([PLAN, OLD], [DRAFT, PLAN]);
  renames.carriedOut({ commit: "3", moved: new Map(renames.list.map((report, i) => [report, `${i + 1}`])), added: [OLD], modified: [PLAN], deleted: [DRAFT] }, { parent: "0", turn: renames.turn, tracked, waits: () => false });
  renames.note([["other.md", OLD]], 9);
  assert.deepEqual(["1", "2", "3"].map(pages), [{ [OLD]: PLAN }, { [PLAN]: DRAFT }, {}]);
});

test("a page that the team saw at a name in between counts for each commit with the names that this commit gave it", () => {
  const { renames, pages, tracked } = reports([PLAN, "a.md"], ["a.md", FINAL], [NEW, "b.md"]);
  renames.carriedOut({ commit: "4", moved: new Map(renames.list.map((report, i) => [report, `${i + 1}`])), added: [FINAL, "b.md"], deleted: [PLAN] }, { parent: "0", turn: renames.turn, tracked, waits: () => false });
  assert.deepEqual(["1", "2", "3", "4"].map(pages), [{ "a.md": PLAN }, { [FINAL]: "a.md" }, { "b.md": NEW }, {}]);
});

test("while a copy of a page waits, the page itself may be back at its place: then the copy is another page", () => {
  const { commit, pages } = reports([PLAN, "what?.md"]);
  commit(undefined, { waiting: ["what?.md"] });
  assert.deepEqual(pages(), {});
});

test("what is not committed yet is known after a restart, in its order, for every page that the team still has under its old name, or whose card still waits", async () => {
  let saved = null;
  const inHead = new Set([PLAN, DRAFT]), cards = new Map(), host = {
    heldConflicts: { load: async () => cards },
    openJson: async (rel, parse) => ({ value: saved && parse(JSON.parse(saved)) }), writeJson: async (rel, value) => { saved = JSON.stringify(value); }, removeJson: async () => { saved = null; },
    git: { run: async args => ({ code: 0, stderr: "", stdout: Buffer.from(args.slice(args.indexOf("--") + 1).filter(name => inHead.has(name)).map(name => `${name}\0`).join("")) }) },
  };
  const restarted = async () => { const renames = new Renames(); await renames.load(host); return renames; }, told = renames => Object.fromEntries([...renames.pages()].filter(([, page]) => page));
  const { renames } = reports([PLAN, OLD], [DRAFT, PLAN], [NEW, "a.md"], [PLAN, FINAL]);
  await Promise.all([renames.save(host), renames.save(host)]);
  const next = await restarted();
  assert.deepEqual(told(next), { [OLD]: PLAN, [FINAL]: DRAFT });
  next.note([[FINAL, "last.md"]], 20);
  await next.save(host);
  inHead.delete(PLAN);
  assert.deepEqual(told(await restarted()), { "last.md": DRAFT });
  inHead.delete(DRAFT);
  assert.deepEqual(told(await restarted()), {});
  cards.set(FINAL, ["card"]);
  assert.deepEqual(told(await restarted()), { "last.md": DRAFT });
  inHead.add(DRAFT);
  cards.clear();
  next.carriedOut({ commit: "1", added: [OLD, "last.md"], deleted: [PLAN, DRAFT] }, { parent: "0", turn: next.turn, tracked: inHead, waits: () => false });
  await next.save(host);
  assert.deepEqual([saved, told(await restarted())], [null, {}]);
});

test("the renames of a whole folder are gathered into one save, and one reported while that save is written gets the next", async () => {
  const { renames } = reports(), written = [], { open } = renames;
  let looks = 0, late;
  renames.open = (...args) => { looks++; return open.apply(renames, args); };
  const host = {
    openJson: async () => ({ value: null }), removeJson: async () => {},
    writeJson: async (rel, value) => {
      written.push(value.renames.length);
      if (written.length > 1) return;
      renames.note([[PLAN, OLD]], 2);
      late = renames.save(host);
    },
  };
  await Promise.all(Array.from({ length: 300 }, (_, i) => { renames.note([[`notes/${i}.md`, `archive/2026/${i}.md`]], 1); return renames.save(host); }));
  await late;
  assert.deepEqual([written, looks], [[300, 301], 2]);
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
