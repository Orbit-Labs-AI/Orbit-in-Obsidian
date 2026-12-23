import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const lines = what => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${what}.`).join("\n")}\n`;
const byAlice = text => text.replace("Line 9 ", "Line 9, as Alice wrote it, "), byBob = text => text.replace("Line 3 ", "Line 3, as Bob wrote it, ");
const PLAN = "notes/plan.md", ROAD = "notes/roadmap.md", TEXT = lines("the plan"), RECORD = ".git/orbit-sync/pull.json", MERGES = ".git/orbit-sync/held-merges.json";
const PAGES = Object.fromEntries(["notes/plan", "notes/week", "notes/day", "notes/draft", "trip/route", "trip/hotel"].map(name => [`${name}.md`, lines(name)]));
const MOMENTS = {
  "while Orbit Sync fetches": ["after", "git fetch"], "while it prepares the files of the pull": ["before", "git checkout-index"],
  "right before the files are replaced": ["after", "rename", { path: RECORD }], "right after they have been replaced": ["before", "rename", { path: ".git/index" }],
};

async function teamOf(t, files = { [PLAN]: TEXT }) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", "archive/README.md": "Old pages.\n", ...files } }), { lab } = team, [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  return {
    team, lab, alice, bob, text: p => lab.remoteText(p),
    pages: () => lab.remotePaths().filter(p => p.endsWith(".md") && !p.endsWith("README.md")).sort(),
    records: () => lab.remotePaths().filter(p => p.includes("/conflicts/")).map(p => JSON.parse(lab.remoteText(p))),
    rename(from, to, device = alice) {
      const within = device.paths().filter(p => p === from || p.startsWith(`${from}/`));
      device.rename(from, to);
      device.engine.noteRenames(within.map(p => [p, to + p.slice(from.length)]));
    },
    at([stage, op, filter = {}], act) { alice.faults[stage](op, filter, act); },
    async meet() { await team.run(["alice", "bob"]); await team.converged(); },
  };
}

for (const [when, moment] of Object.entries(MOMENTS)) {
  for (const own of [false, true]) test(`a page that is only renamed ${when} stays one page, with the words of the colleague (${own ? "and a commit of the member's own" : "nothing else to send"})`, async t => {
    const { alice, bob, text, pages, records, rename, at, meet } = await teamOf(t, { [PLAN]: TEXT, "notes/week.md": lines("the week") });
    bob.edit(PLAN, byBob);
    await bob.sync("change");
    if (own) alice.edit("notes/week.md", byAlice);
    at(moment, () => rename(PLAN, ROAD));
    await alice.sync("timer");
    await meet();
    assert.deepEqual([pages(), text(ROAD), records()], [[ROAD, "notes/week.md"], byBob(TEXT), []]);
  });

  test(`every page that Obsidian renames ${when} stays one page, with what each member wrote`, async t => {
    const { alice, bob, text, pages, records, rename, at, meet } = await teamOf(t, PAGES), next = lines("the next draft");
    for (const p of Object.keys(PAGES)) bob.edit(p, byBob);
    await bob.sync("change");
    at(moment, () => {
      rename(PLAN, ROAD);
      alice.edit("notes/week.md", byAlice);
      rename("notes/week.md", "archive/week.md");
      rename("notes/day.md", "notes/today.md");
      rename("notes/today.md", "archive/day.md");
      rename("notes/draft.md", "archive/draft.md");
      alice.write("notes/draft.md", next);
      rename("trip", "archive/trip");
    });
    await alice.sync("timer");
    await meet();
    const expected = { [ROAD]: "notes/plan", "archive/day.md": "notes/day", "archive/draft.md": "notes/draft", "archive/trip/route.md": "trip/route", "archive/trip/hotel.md": "trip/hotel" };
    assert.deepEqual(pages(), [...Object.keys(expected), "archive/week.md", "notes/draft.md"].sort());
    for (const [place, name] of Object.entries(expected)) assert.equal(text(place), byBob(lines(name)), place);
    assert.deepEqual([text("archive/week.md"), text("notes/draft.md"), records()], [byBob(byAlice(lines("notes/week"))), next, []]);
  });

  test(`a page that two members rename differently, or one deletes, ${when} of the other keeps every name it got, with a card`, async t => {
    const { alice, bob, text, pages, records, rename, at, meet } = await teamOf(t, { [PLAN]: TEXT, "notes/week.md": lines("the week") }), isLate = moment[2]?.path === ".git/index";
    rename(PLAN, "notes/scheme.md", bob);
    bob.remove("notes/week.md");
    await bob.sync("change");
    const refused = [];
    at(moment, () => { for (const [from, to] of [[PLAN, ROAD], ["notes/week.md", "archive/week.md"]]) try { rename(from, to); } catch { refused.push(from); } });
    await alice.sync("timer");
    await meet();
    if (isLate) return assert.deepEqual([refused, pages(), records()], [[PLAN, "notes/week.md"], ["notes/scheme.md"], []]);
    assert.deepEqual([refused, pages()], [[], ["archive/week.md", ROAD, "notes/scheme.md"].sort()]);
    assert.deepEqual([ROAD, "notes/scheme.md", "archive/week.md"].map(text), [TEXT, TEXT, lines("the week")]);
    const [week, plan] = records().sort((a, b) => (a.path < b.path ? -1 : 1));
    assert.deepEqual([week.path, week.kind, week.deletedBy, week.theirsLogin], ["archive/week.md", "deleted", "theirs", "bob"]);
    assert.deepEqual([plan.path, plan.kind, plan.base, plan.ours, plan.theirs, plan.theirsLogin], [ROAD, "special", PLAN, ROAD, "notes/scheme.md", "bob"]);
    assert.ok(alice.text(ROAD));
  });
}

for (const [when, moment] of Object.entries(MOMENTS)) {
  test(`a page that is renamed ${when} stays one page when the pull only brings a new letter case of its folder`, async t => {
    const { alice, bob, text, pages, records, rename, at, meet } = await teamOf(t, { [PLAN]: TEXT, "notes/week.md": lines("the week") });
    if (!alice.disk.ignoresCase) return t.skip("this disk tells letter case apart");
    rename("notes", "Notes", bob);
    await bob.sync("change");
    at(moment, () => { const folder = alice.paths().find(p => /week\.md$/.test(p)).split("/")[0]; rename(`${folder}/plan.md`, `${folder}/roadmap.md`); });
    await alice.sync("timer");
    await meet();
    assert.deepEqual([pages(), text("Notes/roadmap.md"), records()], [["Notes/roadmap.md", "Notes/week.md"], TEXT, []]);
  });
}

test("an edit that waits for the version of a pull goes along when its page is renamed, and renamed back, before both are merged", async t => {
  const { alice, bob, text, pages, records, rename, at, meet } = await teamOf(t, { [PLAN]: TEXT, "notes/week.md": lines("the week") });
  for (const p of [PLAN, "notes/week.md"]) bob.edit(p, byBob);
  await bob.sync("change");
  at(MOMENTS["while it prepares the files of the pull"], () => { for (const p of [PLAN, "notes/week.md"]) alice.edit(p, byAlice); rename("notes/week.md", "archive/week.md"); });
  at(["before", "git update-ref"], () => { rename(PLAN, ROAD); rename("archive/week.md", "notes/week.md"); });
  await alice.sync("timer");
  assert.deepEqual([alice.text(ROAD), alice.text("notes/week.md"), alice.disk.exists(MERGES)], [byBob(byAlice(TEXT)), byBob(byAlice(lines("the week"))), false]);
  await meet();
  assert.deepEqual([pages(), text(ROAD), text("notes/week.md"), records()], [[ROAD, "notes/week.md"], byBob(byAlice(TEXT)), byBob(byAlice(lines("the week"))), []]);
});

test("two pages that swap their names while the files of a pull arrive each keep what the other member wrote in them", async t => {
  const WEEK = "notes/week.md", { bob, text, pages, records, rename, at, meet, alice } = await teamOf(t, { [PLAN]: TEXT, [WEEK]: lines("the week") });
  for (const p of [PLAN, WEEK]) bob.edit(p, byBob);
  await bob.sync("change");
  at(MOMENTS["right before the files are replaced"], () => { rename(PLAN, "notes/a.md"); rename(WEEK, PLAN); rename("notes/a.md", WEEK); });
  await alice.sync("timer");
  await meet();
  assert.deepEqual([pages(), text(WEEK), text(PLAN), records()], [[PLAN, WEEK], byBob(TEXT), byBob(lines("the week")), []]);
});

test("what a pull brings for a page that waits under a name that is not synced goes into this page, and it stays one page when it gets a name that is", async t => {
  const { team, alice, bob, text, pages, records, rename, at, meet } = await teamOf(t), HALF = "notes/What next?.md";
  bob.edit(PLAN, byBob);
  await bob.sync("change");
  at(MOMENTS["right before the files are replaced"], () => rename(PLAN, HALF));
  await alice.sync("timer");
  assert.deepEqual([alice.text(HALF), alice.disk.exists(PLAN)], [byBob(TEXT), false]);
  await team.run(["alice", "bob"]);
  assert.deepEqual([pages(), text(PLAN)], [[PLAN], byBob(TEXT)]);
  bob.edit(PLAN, value => value.replace("Line 5 ", "Line 5, later on, "));
  await team.run(["bob", "alice"]);
  assert.deepEqual([alice.disk.exists(PLAN), alice.text(HALF)], [false, text(PLAN)]);
  rename(HALF, "notes/next.md");
  await meet();
  assert.deepEqual([pages(), text("notes/next.md"), records()], [["notes/next.md"], byBob(TEXT).replace("Line 5 ", "Line 5, later on, "), []]);
});

for (const [when, moment] of Object.entries(MOMENTS).slice(1, 3)) test(`a page that is moved ${when} into a folder that Git ignores stays with the team, with the words of the colleague`, async t => {
  const { team, alice, bob, text, pages, rename, at } = await teamOf(t, { [PLAN]: TEXT, ".gitignore": "scratch/\n" });
  bob.edit(PLAN, byBob);
  await bob.sync("change");
  at(moment, () => rename(PLAN, "scratch/plan.md"));
  await alice.sync("timer");
  await team.run(["alice", "bob"]);
  assert.deepEqual([pages(), text(PLAN), alice.text(PLAN), alice.text("scratch/plan.md")], [[PLAN], byBob(TEXT), byBob(TEXT), TEXT]);
});

test("a page whose new version had to wait for another program is still one page when it is renamed before the next sync", async t => {
  const { alice, bob, text, pages, records, rename, meet } = await teamOf(t);
  bob.edit(PLAN, byBob);
  await bob.sync("change");
  alice.faults.fail("rename", { path: PLAN, code: "EBUSY", times: 2 });
  await alice.sync("timer");
  assert.deepEqual([alice.head(), alice.text(PLAN), alice.disk.exists(RECORD)], [bob.head(), TEXT, true]);
  rename(PLAN, ROAD);
  alice.edit(ROAD, byAlice);
  await meet();
  assert.deepEqual([pages(), text(ROAD), records(), alice.disk.exists(RECORD)], [[ROAD], byBob(byAlice(TEXT)), [], false]);
});

for (const [when, op, filter] of [["what waits is written down", "rename", { path: MERGES }], ["the branch moves", "git update-ref", {}], ["both versions are merged", "rename", { path: ROAD }]]) for (const stage of ["before", "after"]) {
  test(`Obsidian may end ${stage} ${when}: a page renamed while the pull arrived is still one page`, async t => {
    const { team, alice, bob, text, pages, records, rename, at, meet } = await teamOf(t), fits = entry => entry.op === op && (!filter.path || [entry.path, entry.to].includes(filter.path));
    bob.edit(PLAN, byBob);
    await bob.sync("change");
    let isArmed = false;
    at(MOMENTS["right before the files are replaced"], async () => { rename(PLAN, ROAD); await alice.engine.saveRenames(); isArmed = true; });
    const ended = new Promise(resolve => alice.gate.program.endings.add(resolve));
    alice.gate.cutWith(entry => (isArmed && fits(entry) ? stage : null));
    void alice.engine.cycle("timer").catch(() => {});
    await team.clock.until(ended);
    alice.gate.cutWith(null);
    alice.restart();
    await team.clock.advance(65_000);
    await alice.sync("startup");
    await meet();
    assert.deepEqual([pages(), text(ROAD), records(), alice.disk.exists(MERGES)], [[ROAD], byBob(TEXT), [], false]);
  });
}

test("a page that another program renames, or a member deletes, while Orbit Sync fetches is treated as if that had come a moment earlier", async t => {
  const WEEK = "notes/week.md", { alice, bob, text, pages, records, at, meet } = await teamOf(t, { [PLAN]: TEXT, [WEEK]: lines("the week") });
  for (const p of [PLAN, WEEK]) bob.edit(p, byBob);
  await bob.sync("change");
  at(MOMENTS["while Orbit Sync fetches"], () => { alice.rename(PLAN, ROAD); alice.remove(WEEK); });
  await alice.sync("timer");
  await meet();
  assert.deepEqual([pages(), text(ROAD), text(WEEK)], [[ROAD, WEEK], byBob(TEXT), byBob(lines("the week"))]);
  assert.deepEqual(records().map(({ path, kind, deletedBy }) => [path, kind, deletedBy]), [[WEEK, "deleted", "ours"]]);
});

test("a page that gets the name of a page which the same pull brings leaves both whole", async t => {
  const { alice, bob, text, pages, rename, at, meet } = await teamOf(t), other = lines("the roadmap of Bob");
  bob.edit(PLAN, byBob);
  bob.write(ROAD, other);
  await bob.sync("change");
  at(MOMENTS["right before the files are replaced"], () => rename(PLAN, ROAD));
  await alice.sync("timer");
  await meet();
  const all = pages().map(text).join("\n");
  for (const line of [...byBob(TEXT).split("\n"), ...other.split("\n")]) assert.ok(all.includes(line) || JSON.stringify(alice.paths().map(p => alice.text(p))).includes(line), line);
});
