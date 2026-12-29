import assert from "node:assert/strict";
import { test } from "node:test";
import { createEntry, entries, getEntry, listEntries, listSubjects, mergeEntries, renameSubject, updateEntry } from "../../../src/contracts/memory.ts";
import { createProject } from "../../../src/contracts/project.ts";
import type { Of } from "../../../src/kernel/index.ts";
import { assertLocalBudget } from "../../kit/timing.ts";
import { asking, desk, filling, memory, refused } from "./fixture.ts";

test("a short form is never enough to replace details that it doesn't show, not with a current revision either; everything else can be changed and the details stay", { tags: ["memory.correct"] }, async () => {
  const { agent, call, correct, list, read, revision, write, close } = await desk();
  const details = "Lin told Ann on the phone, the harbour confirmed it in writing.", entry = await write({ text: "Lin is away.", details }), plain = await write("Ann signs.");
  const [shown] = await list({ search: "lin" }), [other] = await list({ search: "signs" });
  assert.deepEqual([shown!.more, other!.more, "details" in shown!, JSON.stringify(shown).includes("harbour")], [true, false, false, false]);
  for (const words of ["Something else.", ""]) for (const who of [call, agent()])
    await assert.rejects(who(updateEntry, { entry, set: { details: words } }, { expect: shown!.revision }), refused("unread"));
  await assert.rejects(correct(entry, { text: "Lin is ill.", details: "Else." }), refused("unread"));
  assert.deepEqual([(await read(entry)).text, (await read(entry)).details], ["Lin is away.", details]);
  await agent()(updateEntry, { entry, set: { text: "Lin is away until 4 January.", until: "2027-01-04", about: { add: ["people/Lin"] }, always: true } }, { expect: shown!.revision });
  const whole = await read(entry);
  assert.deepEqual([whole.text, whole.until, whole.always, whole.details, whole.more], ["Lin is away until 4 January.", "2027-01-04", true, details, true]);
  await correct(entry, { details: "Said by phone." }, { detailsDigest: whole.detailsDigest });
  await assert.rejects(correct(entry, { details: "Said twice." }, { detailsDigest: whole.detailsDigest }), refused("details-changed"));
  assert.equal((await read(entry)).details, "Said by phone.");
  await agent()(updateEntry, { entry: plain, set: { details: "Since May." } }, { expect: other!.revision });
  assert.equal((await read(plain)).details, "Since May.");
  await assert.rejects(call(updateEntry, { entry: plain, set: { details: "Since June." } }, { expect: revision(plain) }), refused("unread"));
  await close();
});

test("merging keeps the details of all, and writes others only once those of each were read", { tags: ["memory.merge"] }, async () => {
  const { call, merge, read, undo, revision, write, close } = await desk();
  const a = await write({ text: "Lin is away.", details: "First." }), b = await write({ text: "Lin is on leave.", details: "Second." }), c = await write({ text: "Lin is gone.", details: "First." });
  const done = await merge([a, b, c], { text: "Lin is away on leave." });
  assert.equal((await read(a)).details, "First.\n\nSecond.");
  await undo(done.act);
  assert.deepEqual([(await read(a)).details, (await read(b)).details, (await read(c)).details], ["First.", "Second.", "First."]);
  const digests = [(await read(a)).detailsDigest, (await read(b)).detailsDigest], both = { entries: [a, b], text: "Lin is away on leave.", details: "Both in short." };
  await assert.rejects(call(mergeEntries, both, { expect: revision(a, b) }), refused("unread"));
  await assert.rejects(call(mergeEntries, { ...both, detailsDigests: digests.slice(0, 1) }, { expect: revision(a, b) }), refused("unread"));
  await assert.rejects(call(mergeEntries, { ...both, detailsDigests: [digests[0]!, "old"] }, { expect: revision(a, b) }), refused("details-changed"));
  await call(mergeEntries, { ...both, detailsDigests: digests }, { expect: revision(a, b) });
  assert.equal((await read(a)).details, "Both in short.");
  await close();
});

test("entries are found by words in any spelling, by what they are about and by day; summaries come first, then what always goes along, then the latest", { tags: ["memory.look-up"] }, async () => {
  const { call, words, write, world, close } = await desk(), { project } = (await call(createProject, { name: "Atlas" })).out;
  const later = async (input: Parameters<typeof write>[0]) => { world.now += 60_000; return write(input); };
  const first = await later({ text: "North Press prints the labels.", about: [project, "Suppliers/North Press"], sources: [{ at: "file:Meeting.md", title: "Meeting 3 December", words: "Lotus Print can't" }] });
  await later({ text: "Lin reviews on Mondays.", about: ["people/Lin"], details: "By phone, never by post." });
  await later({ text: "Answer me briefly.", always: true });
  await later({ text: "The harbour opens at nine.", about: ["Suppliers/Harbour"], since: "2027-02-01" });
  await later({ text: "Lotus Print prints the labels.", about: ["Suppliers/Lotus Print"], since: "2026-01-01", until: "2026-06-30" });
  await later({ text: "December in short.", about: ["time/2026-12"], sources: [{ at: first, title: "North Press prints the labels." }] });
  assert.deepEqual(await words(), ["December in short.", "Answer me briefly.", "Lin reviews on Mondays.", "North Press prints the labels."]);
  assert.deepEqual(await words({ only: "ended" }), ["Lotus Print prints the labels."]);
  assert.deepEqual(await words({ only: "coming" }), ["The harbour opens at nine."]);
  assert.deepEqual(await words({ on: "2026-03-01", about: "suppliers" }), ["Lotus Print prints the labels.", "North Press prints the labels."]);
  assert.deepEqual(await words({ only: "all", about: "suppliers" }), ["Lotus Print prints the labels.", "The harbour opens at nine.", "North Press prints the labels."]);
  assert.deepEqual(await words({ about: "ATLAS" }), ["North Press prints the labels."]);
  assert.deepEqual(await words({ about: "Nobody" }), []);
  assert.deepEqual(await words({ search: "ＬＡＢＥＬＳ north" }), ["December in short.", "North Press prints the labels."]);
  for (const search of ["atlas labels", "meeting december", "lotus print can't"]) assert.deepEqual(await words({ search }), ["North Press prints the labels."], search);
  assert.deepEqual(await words({ search: "phone MONDAYS" }), ["Lin reviews on Mondays."]);
  assert.deepEqual(await words({ search: "phone labels" }), []);
  await close();
});

test("every answer goes on after the last entry of the one before, and nothing comes twice or is left out while entries are added", { tags: ["memory.look-up"] }, async () => {
  const { call, write, world, close } = await desk(), all: string[] = [], seen: string[] = [];
  for (let n = 0; n < 25; n++) { if (n % 4 === 0) world.now += 1000; all.push(await write({ text: "Fact " + n, always: n % 5 === 0 })); }
  for (let after: string | undefined, more: string | null = ""; more !== null; after = more ?? undefined) {
    const page: Of<typeof listEntries.output> = (await call(listEntries, { limit: 7, ...(after && { after }) })).out;
    seen.push(...page.entries.map(one => one.entry));
    if (seen.length === 7) { world.now += 1000; await write("Added meanwhile"); }
    more = page.more;
  }
  assert.deepEqual([...seen].sort(), [...all].sort());
  await assert.rejects(call(listEntries, { after: "nonsense" }), refused("invalid"));
  await close();
});

test("what memory is about is listed with names a person reads in his language: dimensions before what is in them, months with what began or ended then", { tags: ["memory.look-up", "memory.dimensions"] }, async () => {
  for (const language of ["en", "zh"] as const) {
    const { call, subjects, write, words, close } = await desk({ language }), { project } = (await call(createProject, { name: "Atlas" })).out;
    await write({ text: "A", about: [project, "people/Lin"], since: "2026-12-03" });
    await write({ text: "B", about: ["people/me", "Suppliers/North Press"], since: "2026-10-01", until: "2026-11-30" });
    await write({ text: "C", about: ["人员/Lin", "2026-W53", "2026-12-24"], since: "2027-02-01" });
    const { subjects: all, ...total } = await subjects(), say = (en: string, zh: string) => language === "en" ? en : zh;
    assert.deepEqual(total, { holds: 1, ended: 1, coming: 1, look: 0 });
    assert.deepEqual(all.map(({ about, name, holds, ended, coming }) => [about, name, holds, ended, coming]), [
      ["people", say("People", "人员"), 1, 1, 1], ["people/Lin", "Lin", 1, 0, 1], ["person:me", say("Me", "我"), 0, 1, 0], ["projects", say("Projects", "项目"), 1, 0, 0], [project, "Atlas", 1, 0, 0],
      ["Suppliers", "Suppliers", 0, 1, 0], ["Suppliers/North Press", "North Press", 0, 1, 0], ["time", say("Time", "时间"), 1, 1, 1], ["time/2027-02", say("February 2027", "2027年2月"), 0, 0, 1],
      ["time/2026-W53", say("Week 53, 2026", "2026年第53周"), 0, 0, 1], ["time/2026-12-24", say("Thu, Dec 24", "12月24日 周四"), 0, 0, 1], ["time/2026-12", say("December 2026", "2026年12月"), 1, 0, 0],
      ["time/2026-11", say("November 2026", "2026年11月"), 0, 1, 0], ["time/2026-10", say("October 2026", "2026年10月"), 0, 1, 0],
    ]);
    for (const [about, found] of [["2026-12", ["A", "C"]], ["time/2026-W53", ["C"]], ["2026-12-03", ["A"]], ["2026-11", ["B"]], ["time", ["A", "B", "C"]]] as const)
      assert.deepEqual((await words({ about, only: "all" })).sort(), found, about);
    await assert.rejects(call(updateEntry, { entry: (await call(listEntries, { search: "A" })).out.entries[0]!.entry, set: { about: { add: ["time/soon"] } } }), refused("no-time"));
    await close();
  }
});

test("one entry is read whole: its details, who wrote it, where it comes from, what held before and what was made from it", { tags: ["memory.look-up"] }, async () => {
  const { agent, call, read, replace, write, close } = await desk({ of: [memory, asking] });
  const old = await write({ text: "Lin leads.", about: ["people/Lin"], details: "Since spring." }), now = (await replace(old, { text: "Ann leads.", since: "2027-01-01" })).entry;
  const summary = await write({ text: "Who leads.", sources: [{ at: now, title: "Ann leads." }] }), whole = await read(old);
  assert.deepEqual([whole.details, whole.by, whole.agent, whole.shared, whole.next, whole.after, whole.until, whole.holds], ["Since spring.", "Me", false, false, [now], [], "2026-12-31", true]);
  assert.deepEqual([(await read(now)).before.map(({ entry, more }) => [entry, more]), (await read(now)).after, (await read(now)).holds], [[[old, true]], [summary], false]);
  const quoted = await write("I print");
  const own = await read((await agent("run:1")(createEntry, { text: "Ben prints.", sources: [{ at: quoted, title: "Comment", words: "I print" }] })).out.entry);
  assert.deepEqual([own.by, own.agent, own.sources], ["AlphainO", true, [{ at: quoted, title: "Comment", words: "I print", state: "same" }]]);
  await assert.rejects(call(getEntry, { entry: "memory:gone" }), refused("missing"));
  await close();
});

test("5,000 entries are listed, searched and counted in under 30 ms, and a dimension that most of them share is renamed in one step", { tags: ["memory.look-up", "memory.dimensions"], timeout: 60_000 }, async t => {
  const names = Array.from({ length: 60 }, (_, i) => ["people/Person " + i, "Suppliers/House " + i, "Places/Pier " + i][i % 3]!);
  const rows = Array.from({ length: 5_000 }, (_, i) => ({
    text: `Delivery ${i} goes to the harbour before noon.`, about: [names[i % 60]!, names[(i * 7 + 1) % 60]!], always: i % 500 === 0, lent: false, sources: [{ at: "file:Note " + i % 300 + ".md", title: "Note " + i % 300, words: "before noon " + i }],
    ...(i % 3 === 0 && { until: "2026-11-30" as const }), ...(i % 4 === 0 && { details: `Agreed by phone, reference ${i}.` }),
  }));
  const before = await desk({ of: [filling(rows)] }), fill = Object.values(before.device.modules.find(one => one.of.id === "memory")!.of.operations!)[0]!;
  await before.call(fill, {});
  await before.close();
  const { call, me, close } = await desk({ world: before.world, device: Object.assign(before.device, { modules: before.device.modules.map(one => one.of.id === "memory" ? memory : one) }) });
  assert.equal([...me.all(entries)].length, 5_000);
  const fastest = async (run: () => Promise<unknown>) => { let best = Infinity; for (let i = 0; i < 6; i++) { const began = performance.now(); await run(); best = Math.min(best, performance.now() - began); } return best; };
  const began = performance.now(), found = (await call(listEntries, { search: "reference 4324" })).out.entries;
  t.diagnostic(`the first search in the details took ${(performance.now() - began).toFixed(0)} ms`);
  assert.deepEqual(found.map(one => one.text), ["Delivery 4324 goes to the harbour before noon."]);
  for (const [label, run] of [
    ["memory.list", () => call(listEntries, {})], ["memory.list about a dimension", () => call(listEntries, { about: "Suppliers", only: "all" })],
    ["memory.list with a search", () => call(listEntries, { search: "delivery 4321" })], ["memory.list with a search in the details", () => call(listEntries, { search: "phone 4324" })], ["memory.list-subjects", () => call(listSubjects, {})],
  ] as const) { const took = await fastest(run); t.diagnostic(`${label}: ${took.toFixed(1)} ms`); assertLocalBudget(t, took, 30, label); }
  const renamed = await call(renameSubject, { from: "Suppliers", to: "Printers" });
  assert.ok(renamed.out.entries > 1_600, String(renamed.out.entries));
  assert.ok(![...me.all(entries)].some(row => row.about.some(about => about.startsWith("Suppliers"))));
  await close();
});
