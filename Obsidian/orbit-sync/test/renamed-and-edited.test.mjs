import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const lines = (count, what) => `${Array.from({ length: count }, (_, i) => `Line ${i + 1} of ${what}.`).join("\n")}\n`;
const PLAN = "notes/plan.md", MOVED = "archive/plan of 2026.md", DRAFT = "notes/draft.md", OTHER = "notes/other.md", RECORD = ".git/orbit-sync/renames.json";
const TEXT = lines(12, "the plan"), DRAFTED = lines(12, "the draft"), byAlice = text => text.replace("Line 9 ", "Line 9, as Alice wrote it, "), byBob = text => text.replace("Line 3 ", "Line 3, as Bob wrote it, ");

async function teamOf(t, files = {}, options = {}) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", "archive/README.md": "Old pages.\n", [PLAN]: TEXT, [DRAFT]: DRAFTED, [OTHER]: "Other.\n", ...files }, ...options }), { lab } = team, [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  let seen = lab.tip();
  return {
    team, lab, alice, bob, text: p => lab.remoteText(p),
    pages: () => lab.remotePaths().filter(p => /^(?:notes|archive)\//.test(p) && !["archive/README.md", OTHER].includes(p)).sort(),
    records: () => lab.remotePaths().filter(p => p.includes("/conflicts/")).map(p => JSON.parse(lab.remoteText(p))).map(({ path, kind }) => [path, kind]),
    rename(from, to, device = alice) { device.rename(from, to); device.engine.noteRenames([[from, to]]); },
    remove(p) { alice.remove(p); alice.engine.noteDeletion(p); },
    news() {
      const log = alice.git("log", "--reverse", "--no-merges", "--topo-order", "--format=%x01", "-M", "--name-status", `${seen}..HEAD`, "--");
      seen = alice.head();
      return log.split("\x01").slice(1).map(part => part.split("\n").filter(Boolean).map(line => line.replaceAll("\t", " ")).sort());
    },
    async meet(...order) { await team.run(order); await team.converged(); },
  };
}

for (const order of [["alice", "bob"], ["bob", "alice"]]) {
  test(`a page that one member renames and changes within seconds stays one page when another changes it too (${order.join(", then ")})`, async t => {
    const { alice, bob, text, pages, records, rename, meet } = await teamOf(t);
    rename(PLAN, MOVED);
    alice.edit(MOVED, byAlice);
    bob.edit(PLAN, byBob);
    await meet(...order);
    assert.deepEqual([pages(), text(MOVED), records()], [[MOVED, DRAFT].sort(), byBob(byAlice(TEXT)), []]);
  });
}

test("a renamed page whose text is quite another goes out as a move of the old bytes and an edit after it, and the branch moves once", async t => {
  const { alice, bob, text, news, rename, meet } = await teamOf(t), steps = () => alice.git("reflog", "--format=%gs").trim().split("\n"), before = steps().length;
  rename(PLAN, MOVED);
  alice.write(MOVED, lines(30, "a new text"));
  alice.write("notes/new.md", "New.\n");
  await alice.sync("change");
  assert.deepEqual([news(), steps().length - before], [[[`R100 ${PLAN} ${MOVED}`], ["A notes/new.md", `M ${MOVED}`]], 1]);
  assert.match(alice.git("log", "-2", "--format=%s"), /^docs\(sync\): .* · 2 files\ndocs\(sync\): .* · 1 files\n$/);
  assert.equal(alice.status().ahead, 0);
  await meet("bob");
  assert.equal(bob.text(MOVED), text(MOVED));
});

test("one commit is enough for a page that was only renamed, only changed, or renamed back; a page renamed twice moves once", async t => {
  const { alice, news, rename, meet } = await teamOf(t);
  rename(PLAN, MOVED);
  await meet("alice");
  assert.deepEqual(news(), [[`R100 ${PLAN} ${MOVED}`]]);
  alice.edit(MOVED, byAlice);
  await meet("alice");
  assert.deepEqual(news(), [[`M ${MOVED}`]]);
  rename(MOVED, "notes/a.md");
  rename("notes/a.md", MOVED);
  alice.edit(MOVED, byBob);
  await meet("alice");
  assert.deepEqual(news(), [[`M ${MOVED}`]]);
  rename(DRAFT, "notes/a.md");
  rename("notes/a.md", "archive/b.md");
  alice.edit("archive/b.md", byAlice);
  await meet("alice");
  assert.deepEqual(news(), [[`R100 ${DRAFT} archive/b.md`], ["M archive/b.md"]]);
});

test("a folder of many pages moves in one commit, and what changed in some of them follows in the next", async t => {
  const names = Array.from({ length: 40 }, (_, i) => `page ${i}.md`), { alice, bob, news, pages, records, text, meet } = await teamOf(t, Object.fromEntries(names.map(name => [`notes/2026/${name}`, lines(8, name)])));
  alice.rename("notes/2026", "archive/2026");
  alice.engine.noteRenames(names.map(name => [`notes/2026/${name}`, `archive/2026/${name}`]));
  for (const n of [3, 17]) alice.edit(`archive/2026/page ${n}.md`, page => page.replace("Line 7 ", "Line seven "));
  bob.edit("notes/2026/page 17.md", page => page.replace("Line 2 ", "Line two "));
  await alice.sync("change");
  assert.deepEqual(news(), [names.map(name => `R100 notes/2026/${name} archive/2026/${name}`).sort(), ["M archive/2026/page 17.md", "M archive/2026/page 3.md"]]);
  await meet("bob", "alice");
  assert.deepEqual([pages().filter(p => p.startsWith("notes/2026/")), text("archive/2026/page 17.md"), records()], [[], lines(8, "page 17.md").replace("Line 7 ", "Line seven ").replace("Line 2 ", "Line two "), []]);
});

test("a page that takes the name of a renamed one, or of a deleted one, moves after it, so an edit from another device never enters the page that has the name now", async t => {
  const FIRST = "notes/week 1.md", NEXT = "notes/week 2.md", { alice, bob, news, text, pages, rename, remove, meet } = await teamOf(t, { [FIRST]: lines(12, "week 1"), [NEXT]: lines(12, "week 2") });
  rename(PLAN, MOVED);
  rename(DRAFT, PLAN);
  alice.edit(PLAN, byAlice);
  remove(FIRST);
  rename(NEXT, FIRST);
  alice.edit(FIRST, byAlice);
  for (const p of [PLAN, DRAFT, NEXT]) bob.edit(p, byBob);
  await alice.sync("change");
  assert.deepEqual(news(), [[`D ${FIRST}`, `R100 ${PLAN} ${MOVED}`], [`R100 ${DRAFT} ${PLAN}`, `R100 ${NEXT} ${FIRST}`], [`M ${PLAN}`, `M ${FIRST}`]]);
  await meet("bob", "alice");
  assert.equal(text(MOVED), byBob(TEXT));
  assert.deepEqual([PLAN, FIRST].map(p => text(p).replace("as Bob wrote it, ", "").replace("Line 3, ", "Line 3 ")), [byAlice(DRAFTED), byAlice(lines(12, "week 2"))]);
  const all = pages().map(text).join("\n");
  for (const page of ["the plan", "the draft", "week 2"]) assert.ok(all.includes(`Line 3, as Bob wrote it, of ${page}.`), page);
});

for (const order of [["alice", "bob"], ["bob", "alice"]]) {
  test(`a page that gets its last change and its place in the archive while the next one is begun under its name takes another member's edit along, and the next one stays as it is (${order.join(", then ")})`, async t => {
    const { alice, bob, text, pages, records, rename, meet } = await teamOf(t), next = lines(12, "the next plan");
    rename(PLAN, MOVED);
    alice.edit(MOVED, byAlice);
    alice.write(PLAN, next);
    bob.edit(PLAN, byBob);
    await meet(...order);
    assert.deepEqual([pages(), text(MOVED), text(PLAN), records()], [[MOVED, DRAFT, PLAN].sort(), byBob(byAlice(TEXT)), next, []]);
  });
}

test("a rename still counts when Obsidian is closed before the page goes out, also after a second one, and is forgotten once the page has gone out", async t => {
  const { team, alice, bob, news, text, pages, records, rename, meet } = await teamOf(t);
  for (const [from, to] of [[PLAN, "notes/a.md"], ["notes/a.md", MOVED]]) {
    rename(from, to);
    alice.edit(to, byAlice);
    await team.clock.until(alice.engine.saveRenames());
    alice.restart();
    await team.clock.until(alice.engine.locate());
  }
  bob.edit(PLAN, byBob);
  await alice.sync("startup");
  assert.deepEqual([news(), alice.disk.exists(RECORD)], [[[`R100 ${PLAN} ${MOVED}`], [`M ${MOVED}`]], false]);
  await meet("bob", "alice");
  assert.deepEqual([pages(), text(MOVED), records()], [[MOVED, DRAFT].sort(), byBob(byAlice(TEXT)), []]);
});

const IN_THE_COMMIT = { "its first commit is made": ["git commit-tree", 1], "its second commit is made": ["git commit-tree", 2], "the branch has moved": ["git update-ref", 1], "the rename is forgotten": ["unlink", 1, RECORD] };
for (const [when, [op, count, path]] of Object.entries(IN_THE_COMMIT)) for (const stage of ["before", "after"]) {
  test(`Obsidian may end ${stage} ${when}: the page is still one page, and its rename is forgotten afterwards`, async t => {
    const { team, alice, bob, news, text, pages, records, rename, meet } = await teamOf(t);
    rename(PLAN, MOVED);
    alice.edit(MOVED, byAlice);
    let seen = 0;
    const ended = new Promise(resolve => alice.gate.program.endings.add(resolve));
    alice.gate.cutWith(entry => (entry.op === op && (!path || entry.path === path) && ++seen === count ? stage : null));
    void alice.engine.cycle("change").catch(() => {});
    await team.clock.until(ended);
    alice.gate.cutWith(null);
    alice.restart();
    bob.edit(PLAN, byBob);
    await team.clock.advance(65_000);
    await alice.sync("startup");
    assert.deepEqual([news(), alice.disk.exists(RECORD)], [[[`R100 ${PLAN} ${MOVED}`], [`M ${MOVED}`]], false]);
    await meet("bob", "alice");
    assert.deepEqual([pages(), text(MOVED), records()], [[MOVED, DRAFT].sort(), byBob(byAlice(TEXT)), []]);
  });
}

test("a page that is deleted after its rename, and the new page that gets its name, are two pages", async t => {
  const { alice, bob, news, text, pages, records, rename, remove, meet } = await teamOf(t);
  rename(PLAN, MOVED);
  remove(MOVED);
  alice.write(MOVED, "A new page.\n");
  remove(DRAFT);
  alice.write(DRAFT, "Another new page.\n");
  rename(DRAFT, "notes/new.md");
  for (const p of [PLAN, DRAFT]) bob.edit(p, byBob);
  await alice.sync("change");
  assert.equal(news().length, 1);
  await meet("bob", "alice");
  assert.deepEqual([pages(), text(MOVED), text("notes/new.md"), text(PLAN), text(DRAFT)], [[MOVED, DRAFT, "notes/new.md", PLAN].sort(), "A new page.\n", "Another new page.\n", byBob(TEXT), byBob(DRAFTED)]);
  assert.deepEqual(records().sort(), [[DRAFT, "deleted"], [PLAN, "deleted"]]);
});

for (const [what, before, from, to] of [
  ["the page", [PLAN, "notes/Plan.md"], "notes/Plan.md", "archive/Plan.md"],
  ["the folder it leaves", ["notes", "Notes"], "Notes/plan.md", "archive/plan.md"],
  ["the folder it goes to", ["archive", "Archive"], PLAN, "Archive/plan.md"],
]) {
  test(`a page that is renamed and changed within seconds stays one page where Git still has an older letter case of the name: of ${what}`, async t => {
    const { team, alice, bob, text, pages, records, news, rename } = await teamOf(t);
    if (alice.git("config", "--type=bool", "--default=false", "core.ignorecase").trim() !== "true") { t.skip("Git sees the new letter case on this disk"); return; }
    rename(...before);
    await team.run(["alice", "bob"]);
    assert.deepEqual([pages(), news()], [[DRAFT, PLAN], []], "the team keeps the old spelling");
    rename(from, to);
    alice.edit(to, byAlice);
    bob.edit(PLAN, byBob);
    await team.run(["alice", "bob"]);
    await team.settle();
    const NEW = to.replace("Archive/", "archive/");
    assert.deepEqual([pages(), text(NEW), records()], [[NEW, DRAFT].sort(), byBob(byAlice(TEXT)), []]);
  });
}

test("a page stays one page when the letter case of its folder and then of its own name changed, and it is later moved and edited", async t => {
  const { team, alice, bob, text, pages, records, rename } = await teamOf(t), NEW = "archive/Plan.md";
  if (alice.git("config", "--type=bool", "--default=false", "core.ignorecase").trim() !== "true") { t.skip("Git sees the new letter case on this disk"); return; }
  alice.rename("notes", "Notes");
  alice.engine.noteRenames([PLAN, DRAFT, OTHER].map(name => [name, name.replace("notes/", "Notes/")]));
  rename("Notes/plan.md", "Notes/Plan.md");
  await team.run(["alice", "bob"]);
  rename("Notes/Plan.md", NEW);
  alice.edit(NEW, byAlice);
  bob.edit(PLAN, byBob);
  await team.run(["alice", "bob"]);
  await team.settle();
  assert.deepEqual([pages(), text(NEW), records()], [[NEW, DRAFT].sort(), byBob(byAlice(TEXT)), []]);
});

test("a name that changes only in letter case leaves the page one page: Git on Mac and Windows keeps the old spelling until somebody stages the new one", async t => {
  const NEW = "notes/Plan.md", { alice, bob, text, pages, records, rename, meet } = await teamOf(t), ignoresCase = alice.git("config", "--type=bool", "--default=false", "core.ignorecase").trim() === "true";
  if (ignoresCase) rename(PLAN, NEW); else { alice.git("mv", PLAN, NEW); alice.engine.noteRenames([[PLAN, NEW]]); }
  alice.edit(NEW, byAlice);
  bob.edit(PLAN, byBob);
  await alice.sync("change");
  await alice.sync("change");
  if (ignoresCase) {
    assert.deepEqual(pages(), [DRAFT, PLAN]);
    alice.git("mv", "-f", PLAN, NEW);
    alice.edit(NEW, page => `${page}The end.\n`);
  }
  await meet("alice", "bob");
  assert.deepEqual([pages(), text(NEW).replace("The end.\n", ""), records()], [[NEW, DRAFT].sort(), byBob(byAlice(TEXT)), []]);
});
