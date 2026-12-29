import assert from "node:assert/strict";
import { test } from "node:test";
import { createEntry, entries, forgetEntries, forgotten, memoryLimits, mergeEntries, renameSubject, replaceEntry, traceOf, updateEntry } from "../../../src/contracts/memory.ts";
import { createProject, updateProject } from "../../../src/contracts/project.ts";
import type { Day } from "../../../src/kernel/index.ts";
import * as days from "../../../src/shared/day.ts";
import { desk, forgetting, memory, refused } from "./fixture.ts";

const localDay = (at: number) => days.localDay(at) as Day, addDays = (day: Day, count: number) => days.addDays(day, count) as Day;
const lin = { text: "Lin is away until 4 January.", about: ["people/Lin"], until: "2027-01-04" as Day, sources: [{ at: "comment:c1", title: "Comment on Harbour plan", words: "I'm away until the 4th" }] };

test("a sentence is kept once and for its person alone, whatever its capitals and spaces; when it has ended it can be written anew", { tags: ["memory.write"] }, async () => {
  const { call, row, write, correct, world, close, common } = await desk(), today = localDay(world.now);
  const first = (await call(createEntry, { text: "  North Press\n prints  the labels. " })).out;
  assert.deepEqual([first.already, row(first.entry)!.text, row(first.entry)!.$.private, row(first.entry)!.since], [false, "North Press prints the labels.", true, null]);
  assert.deepEqual((await call(createEntry, { text: "north press prints the LABELS." })).out, { entry: first.entry, already: true });
  await correct(first.entry, { until: addDays(today, -1) });
  const again = (await call(createEntry, { text: "North Press prints the labels." })).out;
  assert.deepEqual([again.already, again.entry === first.entry], [false, false]);
  await write(lin);
  assert.ok(!/labels|Lin/.test(common()));
  assert.match(common("private/log/"), /Lin is away/);
  await close();
});

test("nothing is kept that is empty, ends before it begins, is for others while one is alone, or looks like a key", { tags: ["memory.write", "memory.correct"] }, async () => {
  const { call, write, correct, me, close, common } = await desk(), key = "sk-ant-" + "sample0001notakey".repeat(2);
  await assert.rejects(call(createEntry, { text: " \n " }), refused("empty"));
  await assert.rejects(call(createEntry, { text: "Lin is away.", since: "2027-01-05", until: "2027-01-04" }), refused("backwards"));
  await assert.rejects(call(createEntry, { text: "Lin is away.", shared: true }), refused("alone"));
  for (const input of [{ text: "The key is " + key }, { text: "The key.", details: "Use " + key }, { text: "The key.", sources: [{ at: "web:x", title: "Site", words: key }] }, { text: "The key.", sources: [{ at: "https://example.com/?token=abc123def", title: "Site" }] }])
    await assert.rejects(call(createEntry, input), refused("secret"));
  assert.equal([...me.all(entries)].length, 0);
  const entry = await write({ text: "Lin is away.", since: "2027-01-05" });
  await assert.rejects(correct(entry, { text: " " }), refused("empty"));
  await assert.rejects(correct(entry, { until: "2027-01-04" }), refused("backwards"));
  await assert.rejects(correct(entry, { details: key }), refused("secret"));
  await correct(entry, { since: null, until: "2027-01-04" });
  assert.ok(!(common("private/log/") + common()).includes(key));
  await close();
});

test("a name that Orbit knows becomes what it means, and another spelling becomes the one that is there", { tags: ["memory.dimensions", "memory.write"] }, async () => {
  const { call, row, write, correct, close } = await desk();
  const { project } = (await call(createProject, { name: "Atlas" })).out;
  const old = (await call(createProject, { name: "Harbor" })).out.project;
  await call(updateProject, { project: old, set: { name: "Harbour" } });
  const about = async (...given: string[]) => row(await write({ text: "About " + given.join(", "), about: given }))!.about;
  assert.deepEqual(await about("atlas"), [project]);
  assert.deepEqual(await about("Projects/ATLAS", "项目/harbor"), [project, old]);
  assert.deepEqual(await about("Suppliers/North Press", "People / Lin"), ["Suppliers/North Press", "people/Lin"]);
  assert.deepEqual(await about("suppliers / north  press", "人员/lin", "suppliers"), ["Suppliers/North Press", "people/Lin", "Suppliers"]);
  assert.deepEqual(await about("lin", "NORTH PRESS"), ["people/Lin", "Suppliers/North Press"]);
  assert.deepEqual(await about("suppliers/Lotus Print", "2026-12", "时间/2026-W52", "People/me"), ["Suppliers/Lotus Print", "time/2026-12", "time/2026-W52", "person:me"]);
  const entry = await write({ text: "Ann signs.", about: ["people/Ann"] });
  await correct(entry, { about: { add: ["PROJECTS/atlas"], remove: ["人员/ann"] } });
  assert.deepEqual(row(entry)!.about, [project]);
  await assert.rejects(call(createEntry, { text: "Nowhere.", about: [" / "] }), refused("no-name"));
  await assert.rejects(call(createEntry, { text: "Nowhere.", about: ["project:gone"] }), refused("no-project"));
  await assert.rejects(call(createEntry, { text: "Nowhere.", about: ["person:somebody"] }), refused("no-person"));
  await close();
});

test("when something has changed, the old entry ends the day before, the new one begins and is about the same; one press takes both steps back", { tags: ["memory.now"] }, async () => {
  const { call, row, write, read, replace, undo, revision, world, close } = await desk(), today = localDay(world.now);
  const old = await write({ text: "Lin leads Atlas.", about: ["people/Lin", "Work/Atlas"], since: "2026-03-01", details: "Since the spring.", always: true });
  const now = await replace(old, { text: "Ann leads Atlas.", since: "2027-01-01", sources: [{ at: "decision:d1", title: "Who leads Atlas" }] });
  assert.deepEqual([row(old)!.until, row(now.entry)!.since, row(now.entry)!.about, row(now.entry)!.always, row(now.entry)!.replaces, row(now.entry)!.$.private], ["2026-12-31", "2027-01-01", ["people/Lin", "Work/Atlas"], true, [old], true]);
  assert.deepEqual([(await read(now.entry)).before.map(one => one.text), (await read(old)).next, (await read(now.entry)).details], [["Lin leads Atlas."], [now.entry], ""]);
  await undo(now.act);
  assert.deepEqual([row(now.entry), row(old)!.until], [undefined, null]);
  const second = await replace(old, { text: "Ben leads Atlas.", about: ["people/Ben"] });
  assert.deepEqual([row(old)!.until, row(second.entry)!.since, row(second.entry)!.about], [addDays(today, -1), today, ["people/Ben"]]);
  const fresh = await write({ text: "Ann signs.", since: today });
  await assert.rejects(call(replaceEntry, { entry: fresh, text: "Ben signs." }, { expect: revision(fresh) }), refused("not-before"));
  assert.equal(row(await replace(await write("Nobody signs."), { text: "Cay signs." }).then(done => done.entry))!.since, today);
  await close();
});

test("what holds now and is remembered already isn't kept twice: it follows the old entry too", { tags: ["memory.now"] }, async () => {
  const { row, write, read, replace, list, close } = await desk();
  const old = await write("Lin leads Atlas."), there = await write("Ann leads Atlas.");
  const now = await replace(old, { text: "ann leads atlas.", about: ["people/Ann"], sources: [{ at: "decision:d1", title: "Who leads Atlas" }] });
  assert.deepEqual([now.entry, row(there)!.replaces, row(there)!.about, row(there)!.sources.length, (await list()).length], [there, [old], ["people/Ann"], 1, 1]);
  const third = await write("Cay leads Atlas."), more = await replace(there, { text: "Cay leads Atlas.", details: "From spring on." });
  assert.deepEqual([more.entry === third, row(more.entry)!.replaces, (await read(more.entry)).details], [false, [there], "From spring on."]);
  await close();
});

test("merging keeps the first record with all subjects, sources and what goes along, the earliest beginning and an end only if all have one", { tags: ["memory.merge"] }, async () => {
  const { call, row, write, merge, undo, me, revision, close } = await desk();
  const a = await write({ text: "Lin reviews on Mondays.", about: ["people/Lin"], since: "2026-12-03", until: "2027-02-01", sources: [{ at: "comment:c1", title: "Comment", words: "on Mondays" }] });
  const b = await write({ text: "Lin answers by phone.", about: ["people/Lin", "Ways"], since: "2026-11-01", until: "2027-03-01", always: true, sources: [{ at: "comment:c1", title: "Comment", words: "ring me" }, { at: "file:Lin.md", title: "Lin" }] });
  const c = await write("Lin is quick.");
  await assert.rejects(call(mergeEntries, { entries: [a, b], text: "Lin." }), refused("unseen"));
  await assert.rejects(call(mergeEntries, { entries: [a, a], text: "Lin." }, { expect: revision(a) }), refused("not-several"));
  const both = await merge([a, b], { text: "Lin reviews on Mondays and answers by phone." }), one = row(a)!;
  assert.equal(both.entry, a);
  assert.deepEqual([one.about, one.since, one.until, one.always, one.merged], [["people/Lin", "Ways"], "2026-11-01", "2027-03-01", true, [b]]);
  assert.deepEqual(one.sources.map(({ at, words }) => [at, words ?? null]), [["comment:c1", "on Mondays"], ["comment:c1", "ring me"], ["file:Lin.md", null]]);
  assert.equal(me.fate(entries, b), "deleted");
  await undo(both.act);
  assert.deepEqual([row(a)!.text, row(a)!.since, row(a)!.sources.length, row(a)!.always, row(a)!.merged, row(b)!.text], ["Lin reviews on Mondays.", "2026-12-03", 1, false, [], "Lin answers by phone."]);
  await merge([a, b], { text: "Lin reviews on Mondays and answers by phone." });
  await merge([a, c], { text: "Lin reviews on Mondays, answers by phone and is quick." });
  assert.deepEqual([row(a)!.since, row(a)!.until, new Set(row(a)!.merged)], ["2026-11-01", null, new Set([b, c])]);
  await close();
});

test("merging loses nothing: more than one memory can hold is refused, never cut", { tags: ["memory.merge"] }, async () => {
  const { call, write, revision, me, close } = await desk();
  const wide = await Promise.all([0, 1].map(n => write({ text: "Wide " + n, about: Array.from({ length: 5 }, (_, i) => `Set ${n}/${i}`) })));
  const long = await Promise.all([0, 1].map(n => write({ text: "Long " + n, details: String(n).repeat(2_100) })));
  for (const keys of [wide, long]) await assert.rejects(call(mergeEntries, { entries: keys, text: "One." }, { expect: revision(...keys) }), refused("too-much"));
  assert.equal([...me.all(entries)].length, 4);
  await close();
});

test("a summary and a successor of a merged entry find the one that stands for it", { tags: ["memory.merge", "memory.look-up"] }, async () => {
  const { write, merge, replace, read, close } = await desk();
  const kept = await write("Lin is away in December."), gone = await write("Lin is away at Christmas.");
  const summary = await write({ text: "December in short.", sources: [{ at: gone, title: "Lin is away at Christmas." }] });
  const later = await replace(gone, { text: "Lin is back.", since: "2027-01-05" });
  await merge([kept, gone], { text: "Lin is away in December, also at Christmas." });
  const one = await read(kept);
  assert.deepEqual([one.after, one.next, (await read(later.entry)).before.map(({ entry }) => entry)], [[summary], [later.entry], [kept]]);
  await close();
});

test("renaming a dimension or a name in it changes every entry, joins it with one that is there and leaves people, projects and time alone", { tags: ["memory.dimensions"] }, async () => {
  const { call, row, write, rename, undo, close } = await desk(), { project } = (await call(createProject, { name: "Atlas" })).out;
  const a = await write({ text: "A", about: ["Suppliers/North Press", "people/Lin"] }), b = await write({ text: "B", about: ["Suppliers"], until: "2026-01-01" }), c = await write({ text: "C", about: ["Printers/north press", "Suppliers/Lotus"] });
  const as = (dimension: string) => [a, b, c].map(key => row(key)!.about.filter(about => about.startsWith(dimension)).length), first = await call(renameSubject, { from: "suppliers", to: "Printers" });
  assert.deepEqual([first.out.entries, as("Suppliers"), as("Printers")], [3, [0, 0, 0], [1, 1, 2]]);
  await undo(first.act!);
  assert.deepEqual([as("Suppliers"), as("Printers")], [[1, 1, 1], [0, 0, 1]]);
  assert.equal(await rename("suppliers", "Printers"), 3);
  assert.deepEqual([a, b, c].map(key => row(key)!.about), [["Printers/north press", "people/Lin"], ["Printers"], ["Printers/north press", "Printers/Lotus"]]);
  assert.equal(await rename("Printers/north press", "Printers/North Press"), 2);
  assert.deepEqual(row(c)!.about, ["Printers/North Press", "Printers/Lotus"]);
  assert.equal(await rename("Printers/Lotus", "projects/atlas"), 1);
  assert.deepEqual(row(c)!.about, ["Printers/North Press", project]);
  await assert.rejects(rename("Atlas", "Globe"), refused("own-page"));
  await assert.rejects(rename("people", "Folk"), refused("own-name"));
  await assert.rejects(rename("Printers", "people/Lin"), refused("names-inside"));
  assert.equal(await rename("Nothing", "Something"), 0);
  await close();
});

test("an agent names its source with the exact words, keeps at most 5 with one answer and 20 in a day, and never writes again what was taken back or forgotten", { tags: ["memory.write"] }, async () => {
  const leaves = (row: { readonly text: string; readonly sources: readonly { readonly at: string; readonly words?: string | null }[] }) => [traceOf(row.text), ...row.sources.flatMap(({ at, words }) => words ? [traceOf(words, at)] : [])];
  const first = await desk({ of: [memory] }), { world, agent, row, undo } = first;
  const from = (n: number | string) => ({ text: `Fact ${n}.`, sources: [{ at: "comment:c" + n, title: "Comment", words: "fact " + n }] });
  await assert.rejects(agent("run:1")(createEntry, { text: "Lin is quick." }), refused("no-source"));
  await assert.rejects(agent("run:1")(createEntry, { text: "Lin is quick.", sources: [{ at: "comment:c1", title: "Comment" }] }), refused("no-source"));
  const made = await agent("run:1")(createEntry, from(1));
  assert.deepEqual([row(made.out.entry)!.$.private, row(made.out.entry)!.$.made.by!.agent!.id, (await agent("run:1")(createEntry, from(1))).out.already], [true, "alphaino", true]);
  await undo(made.act!);
  await assert.rejects(agent("run:2")(createEntry, { ...from(1), text: "FACT 1." }), refused("forgotten"));
  await assert.rejects(agent("run:2")(createEntry, { ...from(1), text: "The same in other words." }), refused("forgotten"));
  for (const n of [2, 3, 4, 5]) await agent("run:1")(createEntry, from(n));
  await assert.rejects(agent("run:1")(createEntry, from(6)), refused("enough"));
  for (let n = 6; n <= memoryLimits.day; n++) await agent("run:" + Math.ceil(n / 5))(createEntry, from(n));
  await assert.rejects(agent("run:9")(createEntry, from("x")), refused("enough"));
  assert.equal(row(await first.write("Fact 1."))!.text, "Fact 1.");
  const chosen = await first.write({ ...from("y"), text: "Forget me." });
  await first.close();
  const forgets = await desk({ world, device: Object.assign(first.device, { modules: first.device.modules.map(one => one === memory ? forgetting(leaves) : one) }) });
  await forgets.call(forgetEntries, { entries: [chosen] }, { expect: forgets.revision(chosen), press: forgets.orbit.press() });
  await forgets.close();
  world.now += 86_400_000;
  const second = await desk({ world, device: Object.assign(first.device, { modules: first.device.modules.map(one => one.of.id === "memory" ? memory : one) }) });
  await assert.rejects(second.agent("run:10")(createEntry, { ...from("y"), text: "forget ME." }), refused("forgotten"));
  await assert.rejects(second.agent("run:10")(createEntry, from("y")), refused("forgotten"));
  await second.write({ ...from("y"), text: "Forget me." });
  assert.deepEqual([...second.me.all(forgotten)].map(one => one.lifted), [true, true]);
  assert.equal((await second.agent("run:10")(createEntry, { ...from("y"), text: "Forget me." })).out.already, true);
  await second.agent("run:10")(createEntry, from("y"));
  await second.close();
});

test("a comment that is read again in another answer brings nothing back that was corrected, has ended or was merged; one answer may take two facts from one sentence", { tags: ["memory.write", "memory.correct"] }, async () => {
  const { agent, correct, replace, merge, write, words, me, close } = await desk();
  const from = (text: string, said: string, at = "comment:c1") => ({ text, sources: [{ at, title: "Comment", words: said }] }), first = agent("run:1"), next = agent("run:2");
  const until = (await first(createEntry, from("Lin is away until 4 January.", "away until the 4th, Ben covers"))).out.entry, covers = (await first(createEntry, from("Ben covers for Lin.", "away until the 4th, Ben covers"))).out;
  assert.equal(covers.already, false);
  await correct(until, { text: "Lin is away until 5 January." });
  assert.deepEqual((await next(createEntry, from("Lin is away until 4 January.", "away until the 4th, Ben covers"))).out, { entry: until, already: true });
  const leads = (await first(createEntry, from("Lin leads Atlas.", "I lead Atlas", "comment:c2"))).out.entry;
  await replace(leads, { text: "Ann leads Atlas.", since: "2026-12-01" });
  assert.deepEqual((await next(createEntry, from("Lin leads Atlas.", "I lead Atlas", "comment:c2"))).out, { entry: leads, already: true });
  const kept = await write("Lin is quick."), gone = await write("Lin answers at once.");
  await merge([kept, gone], { text: "Lin is quick and answers by phone." });
  assert.deepEqual((await next(createEntry, from("lin answers AT ONCE.", "at once", "comment:c3"))).out, { entry: kept, already: true });
  assert.equal(await write("Lin answers at once."), kept);
  assert.deepEqual([(await words()).length, [...me.all(entries)].length], [4, 5]);
  await close();
});

test("an agent changes a person's words only after it has seen them, and may follow a change with its source", { tags: ["memory.correct", "memory.now"] }, async () => {
  const { agent, write, revision, row, close } = await desk(), entry = await write("Lin leads Atlas.");
  await assert.rejects(agent()(updateEntry, { entry, set: { text: "Ann leads Atlas." } }), refused("unseen"));
  await agent()(updateEntry, { entry, set: { text: "Lin leads Atlas and Harbour." } }, { expect: revision(entry) });
  await assert.rejects(agent()(replaceEntry, { entry, text: "Ann leads both." }, { expect: revision(entry) }), refused("no-source"));
  const { out } = await agent()(replaceEntry, { entry, text: "Ann leads both.", sources: [{ at: "decision:d1", title: "Who leads", words: "Ann" }] }, { expect: revision(entry) });
  assert.deepEqual([row(out.entry)!.replaces, row(out.entry)!.$.private], [[entry], true]);
  await close();
});
